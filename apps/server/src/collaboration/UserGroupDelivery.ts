import type {
  AssistantCitation,
  MessageId,
  ThreadId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  ProjectId,
  TurnItemId,
} from "@t3tools/contracts";
import {
  collectAssistantCitations,
  hasAssistantCitationLink,
} from "@t3tools/shared/assistantCitations";
import { quoteExcerpt, splitQuote, withQuote } from "@t3tools/shared/groupQuote";
import { searchableMessageSegments } from "@t3tools/shared/threadFindText";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import { type GroupReply, isActiveGroupMember } from "../orchestration-v2/threadGroups.ts";

const batchPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const groupMessage = /^gm_([0-9a-f-]{36})\.\d+$/;

export function batchId(id: string): string | undefined {
  const batch = groupMessage.exec(id)?.[1];
  return batch && batchPattern.test(batch) ? batch : undefined;
}

// This is the desktop timeline's quote envelope. A pasted blockquote never grants a file read.
function readQuote(text: string) {
  if (!text.startsWith("> 引用 ")) return undefined;
  const parts = /^> 引用 .+?（#([^\s（）]+)）\n((?:>[^\n]*(?:\n|$))*)/.exec(text);
  if (parts === null || parts[1]!.length > 4096) return null;
  const excerpt = parts[2]!.replace(/^> ?/gm, "").trim();
  if (!excerpt || excerpt.length > 601) return null;
  try {
    return { id: decodeURIComponent(parts[1]!), excerpt };
  } catch {
    return null;
  }
}

const matchesExcerpt = (source: string, excerpt: string) => {
  const normalized = source.replace(/\n{3,}/g, "\n\n");
  return (
    normalized.includes(excerpt) ||
    (excerpt.endsWith("…") && excerpt.length > 1 && normalized.includes(excerpt.slice(0, -1)))
  );
};

const permitsBatch = Effect.fn("UserGroupDelivery.permitsBatch")(function* (
  sql: SqlClient.SqlClient,
  message: OrchestrationV2ConversationMessage,
  commandId: string,
) {
  const batch = batchId(message.id);
  const group = message.groupId;
  // Clients' own commands are always the user's, so only the server can name an outside app here.
  const written =
    message.outsideSender === undefined
      ? message.createdBy === "user"
      : message.createdBy === "agent" &&
        message.creationSource === "mcp" &&
        !message.senderThreadId &&
        !message.linkedSender;
  if (!group || !batch || !written || message.role !== "user") return false;

  // An attempt can change after a refusal. A successful delivery survives recall and projection cleanup.
  const prefix = `gm_${batch}.`;
  const existing = yield* sql`
    SELECT 1 FROM orchestration_command_receipts
    WHERE command_id >= ${prefix} AND command_id < ${`gm_${batch}/`}
      AND command_id <> ${commandId} AND command_type = 'message.dispatch' AND status = 'accepted'
      AND (aggregate_id = ${message.threadId} OR command_id GLOB ${message.id + ".*"})
    UNION ALL
    SELECT 1 FROM orchestration_v2_projection_messages
    WHERE message_id >= ${prefix} AND message_id < ${`gm_${batch}/`}
      AND (thread_id = ${message.threadId} OR message_id = ${message.id}
        OR json_extract(payload_json, '$.groupId') IS NOT ${group})
    LIMIT 1
  `;
  return existing.length === 0;
});

type Reference = { readonly citation: AssistantCitation; readonly itemId?: TurnItemId };

const permitsReferences = Effect.fn("UserGroupDelivery.permitsReferences")(function* (
  sql: SqlClient.SqlClient,
  store: ProjectionStoreV2Shape,
  projectId: ProjectId,
  group: string,
  references: ReadonlyArray<Reference>,
) {
  const environment = yield* Effect.serviceOption(ServerEnvironment);
  if (Option.isNone(environment)) return false;
  const environmentId = yield* environment.value.getEnvironmentId;
  const byMessage = new Map<AssistantCitation["messageId"], Reference[]>();
  for (const ref of references) {
    if (ref.citation.environmentId !== environmentId) return false;
    const id = ref.citation.messageId;
    const existing = byMessage.get(id);
    if (existing) existing.push(ref);
    else byMessage.set(id, [ref]);
  }
  const rows = yield* sql<{
    readonly thread_id: AssistantCitation["threadId"];
    readonly message_id: AssistantCitation["messageId"];
    readonly text: string;
  }>`
    SELECT m.thread_id, m.message_id, json_extract(m.payload_json, '$.text') AS text
    FROM orchestration_v2_projection_messages m
    JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id AND r.thread_id = m.thread_id
    WHERE m.message_id IN ${sql.in([...byMessage.keys()])} AND m.role = 'assistant'
      AND COALESCE(json_extract(m.payload_json, '$.groupId'), ${group}) = ${group}
      AND r.status NOT IN ('cancelled', 'rolled_back')
  `;
  if (rows.length !== byMessage.size) return false;
  const checked = new Set<AssistantCitation["threadId"]>();
  for (const row of rows) {
    if (!checked.has(row.thread_id)) {
      const owner = yield* store.findThread(row.thread_id);
      if (!owner || !isActiveGroupMember(owner, projectId, group)) return false;
      checked.add(row.thread_id);
    }
    const raw = row.text.replace(/\s+/g, " ");
    let displayed: string | undefined;
    for (const { citation, itemId } of byMessage.get(row.message_id)!) {
      if (citation.threadId !== row.thread_id) return false;
      if (itemId !== undefined) {
        const item = yield* store.getTurnItem({ threadId: row.thread_id, itemId });
        if (item?.type !== "assistant_message" || item.messageId !== row.message_id) return false;
      }
      // Selection offsets refer to rendered text and can span Markdown emphasis or links.
      const excerpt = citation.text.replace(/\s+/g, " ").trim();
      if (raw.includes(excerpt)) continue;
      displayed ??=
        searchableMessageSegments({ role: "assistant", text: row.text, streaming: false })
          ?.join(" ")
          .replace(/\s+/g, " ") ?? "";
      if (!displayed.includes(excerpt)) return false;
    }
  }
  return true;
});

const quotedMessages = (sql: SqlClient.SqlClient, source: Statement.Fragment) =>
  sql<{ readonly thread_id: ThreadId; readonly message_id: MessageId }>`
    SELECT m.thread_id, m.message_id FROM orchestration_v2_projection_messages m
    JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id AND r.thread_id = m.thread_id
    WHERE ${source} AND m.role IN ('user', 'assistant')
      AND r.status NOT IN ('cancelled', 'rolled_back')
    ORDER BY m.message_id LIMIT 128
  `;

export const groupReplyText = Effect.fn("UserGroupDelivery.groupReplyText")(function* (
  sql: SqlClient.SqlClient,
  store: ProjectionStoreV2Shape,
  projectId: ProjectId,
  group: string,
  { messageId, environmentId }: GroupReply,
  body: string,
) {
  const [row] = yield* quotedMessages(sql, sql`m.message_id = ${messageId}`);
  if (!row) return undefined;
  const owner = yield* store.findThread(row.thread_id);
  if (!owner || !isActiveGroupMember(owner, projectId, group)) return undefined;
  const original = (yield* store.getMessagesById(row.thread_id, [messageId])).get(messageId);
  if (!original || (original.groupId !== undefined && original.groupId !== group)) return undefined;

  const sender = original.senderThreadId
    ? yield* store.findThread(original.senderThreadId)
    : undefined;
  const user =
    original.role === "user" &&
    original.createdBy === "user" &&
    !original.senderThreadId &&
    !original.linkedSender &&
    !original.scheduledTaskId;
  const author =
    original.role === "assistant"
      ? owner.title
      : sender && isActiveGroupMember(sender, projectId, group)
        ? sender.title
        : user
          ? "用户"
          : (original.outsideSender?.name ?? "自动消息");
  const batch = user || original.outsideSender ? batchId(messageId) : undefined;
  const itemId = batch ?? `${environmentId}\u0000${row.thread_id}:${messageId}`;
  const text = quoteExcerpt(splitQuote(original.text).text, 200);
  if (!text || !itemId.isWellFormed()) return undefined;
  return withQuote({ itemId, author, text }, body);
});

export const permitsDelivery = Effect.fn("UserGroupDelivery.permitsDelivery")(function* (
  sql: SqlClient.SqlClient,
  store: ProjectionStoreV2Shape,
  message: OrchestrationV2ConversationMessage,
  batchCommandId: string | undefined,
) {
  const references: Reference[] = hasAssistantCitationLink(message.text)
    ? collectAssistantCitations(message.text)
    : [];
  for (const record of message.context?.records ?? []) {
    if (record.kind === "response" && "citation" in record) references.push(record);
  }
  if (!batchCommandId && !message.groupId && !references.length) return true;
  const target = yield* store.getThread(message.threadId);
  const group = message.groupId ?? target.group?.id;
  if (!group) return batchCommandId === undefined;
  if (!isActiveGroupMember(target, target.projectId, group)) return false;
  if (batchCommandId && !(yield* permitsBatch(sql, message, batchCommandId))) return false;
  if (
    references.length &&
    !(yield* permitsReferences(sql, store, target.projectId, group, references))
  )
    return false;
  if (!message.groupId) return true;

  const quote = readQuote(message.text);
  if (quote === undefined) return true;
  if (quote === null) return false;
  const shared = batchPattern.test(quote.id);
  let ref = quote.id;
  if (!shared) {
    const environment = yield* Effect.serviceOption(ServerEnvironment);
    if (Option.isNone(environment)) return false;
    const scope = `${yield* environment.value.getEnvironmentId}\u0000`;
    if (!ref.startsWith(scope)) return false;
    ref = ref.slice(scope.length);
  }
  // Both thread and message IDs can contain colons. Match their exact pair, never a guessed suffix.
  const parts = ref.split(":");
  if (!shared && (parts.length < 2 || parts.length > 64)) return false;
  const ids = parts.slice(1).map((_, index) => parts.slice(index + 1).join(":"));
  const source = shared
    ? sql`m.message_id >= ${`gm_${ref}.`} AND m.message_id < ${`gm_${ref}/`}
          AND json_extract(m.payload_json, '$.groupId') = ${group}`
    : sql`m.message_id IN ${sql.in(ids)} AND m.thread_id || ':' || m.message_id = ${ref}`;
  const rows = yield* quotedMessages(sql, source);
  for (const row of rows) {
    const owner = yield* store.findThread(row.thread_id);
    if (!owner || !isActiveGroupMember(owner, target.projectId, group)) continue;
    const original = (yield* store.getMessagesById(row.thread_id, [row.message_id])).get(
      row.message_id,
    );
    if (
      original &&
      (original.groupId === undefined || original.groupId === group) &&
      matchesExcerpt(original.text, quote.excerpt)
    )
      return true;
  }
  return false;
});

export const allowsReplay = (
  command: {
    readonly messageId: string;
    readonly text: string;
    readonly groupId?: string | undefined;
    readonly attachments: OrchestrationV2ConversationMessage["attachments"];
  },
  events: ReadonlyArray<{ readonly event: OrchestrationV2DomainEvent }>,
) =>
  events.some(
    ({ event }) =>
      event.type === "message.updated" &&
      event.payload.id === command.messageId &&
      event.payload.text === command.text &&
      event.payload.groupId === command.groupId &&
      event.payload.role === "user" &&
      event.payload.attachments.length === command.attachments.length &&
      event.payload.attachments.every(
        (attachment, index) => attachment.id === command.attachments[index]?.id,
      ),
  );
