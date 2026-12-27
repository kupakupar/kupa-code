import {
  type EnvironmentId,
  isCompactionCommandMessage,
  isListedThreadLineage,
  MessageId,
  type OrchestrationV2TurnItem,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import {
  GROUP_REPLY_ID,
  type Quote,
  quoteExcerpt,
  splitQuote,
  withQuote,
} from "@t3tools/shared/groupQuote";
import { resolveT3McpToolId } from "@t3tools/shared/kupaToolPresentation";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";

import type { ChatAttachment, ChatMessage } from "~/types";
import {
  effectiveSnoozed,
  type EnvironmentProject,
  type EnvironmentThreadShell,
  hasUnseenCompletion,
  threadGroups,
  threadKey,
  type TimelineEntry,
  userInputRequestQuestions,
  type WorkLogEntry,
} from "../gateway/upstream";
import { failureKind } from "./failures";
import { type MessageNote, plainNotes } from "./notes";
import { isUndelivered, outgoingFiles, type OutgoingMessage } from "./outbox";
import type {
  AgentTrouble,
  GroupChat,
  GroupChatMember,
  GroupMemberKey,
  GroupMemberStatus,
  GroupMessageDelivery,
  GroupMessagePreview,
  GroupMessageSender,
  GroupTimelineItem,
  SessionNotice,
} from "./types";

const GROUP_MEMBER_TONE_COUNT = 8;

const GROUP_MESSAGE_ID = /^gm_([0-9a-f-]{36})\.\d+$/;

/**
 * The id a group message takes in one recipient's thread. Each recipient stores its own copy, and
 * the shared part is what joins the copies into one bubble again after a reload.
 */
export function groupMessageId(groupMessage: string, recipientIndex: number): MessageId {
  return MessageId.make(`gm_${groupMessage}.${recipientIndex}`);
}

/** A readable branch for a member's own worktree, unique through the thread it belongs to. */
export function memberBranchName(name: string, threadId: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `kupa/${slug || "member"}-${threadId.replace(/[^a-z0-9]/gi, "").slice(-8)}`;
}

function sharedGroupMessage(messageId: string): string | null {
  return GROUP_MESSAGE_ID.exec(messageId)?.[1] ?? null;
}

/** The timeline id of a message in a member's thread. A quote carries it, so a click can go back. */
export const messageItemId = (memberKey: GroupMemberKey, messageId: string): string =>
  sharedGroupMessage(messageId) ?? `${memberKey}:${messageId}`;

/** The members whose history can hold an item: one for a member's own, all for a group message. */
export const holdersOf = (
  itemId: string,
  members: ReadonlyArray<GroupChatMember>,
): ReadonlyArray<GroupChatMember> => {
  const owner = members.find(({ key }) => itemId.startsWith(`${key}:`));
  return owner !== undefined ? [owner] : itemId.includes("\u0000") ? [] : members;
};

/** Whether a message was sent to the group, and not typed in one member's own chat. */
export const isSentToGroup = ({
  deliveries,
}: {
  deliveries: ReadonlyArray<GroupMessageDelivery>;
}) => deliveries.some(({ messageId }) => sharedGroupMessage(messageId) !== null);

function groupMemberStatus(
  thread: Pick<
    EnvironmentThreadShell,
    | "runtime"
    | "latestRun"
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "interactionMode"
    | "hasActionableProposedPlan"
  >,
  connected: boolean,
  trouble: AgentTrouble | null,
): GroupMemberStatus {
  if (!connected) return "offline";
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "needs-approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "needs-input";
  }
  switch (thread.runtime?.status) {
    case "queued":
      return "queued";
    case "preparing":
    case "starting":
    case "running":
    case "waiting":
      return "working";
  }
  if (trouble !== null) return trouble;
  switch (thread.latestRun?.status) {
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
      return "stopped";
  }
  return thread.interactionMode === "plan" && thread.hasActionableProposedPlan
    ? "plan-ready"
    : "idle";
}

const waitsOnUser = ({ status }: Pick<GroupChatMember, "status">) =>
  status === "needs-approval" || status === "needs-input" || status === "plan-ready";

const RUNNING: ReadonlySet<string | undefined> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

export const isThreadRunning = (
  thread: Pick<EnvironmentThreadShell, "runtime" | "pendingSubagentRequest">,
) => RUNNING.has(thread.runtime?.status) || Boolean(thread.pendingSubagentRequest);

/** Work a restart or a crash ended, not looked at yet. A stop the user asked for is not one. */
export function isUnseenCutOff({
  lastVisitedAt,
  latestRun,
  source,
}: Pick<EnvironmentThreadShell, "lastVisitedAt" | "latestRun" | "source">): boolean {
  if (latestRun?.status !== "interrupted" || source.latestRunStopRequested === true) return false;
  if (!latestRun.completedAt || !lastVisitedAt) return false;
  return Date.parse(latestRun.completedAt) > Date.parse(lastVisitedAt);
}

/**
 * Whether the member has a run to stop. Status cannot tell: a question outlives the run that asked
 * it, so a member can wait for an answer with nothing running.
 */
export const isMemberRunning = ({ status, thread }: Pick<GroupChatMember, "status" | "thread">) =>
  status !== "offline" && isThreadRunning(thread);

/** The run a stop is for. Without one the server would stop whatever the thread does next. */
export const activeRunOf = ({ thread }: Pick<GroupChatMember, "thread">) =>
  thread.runtime?.activeRunId ?? null;

function toneHash(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return hash % GROUP_MEMBER_TONE_COUNT;
}

/** Why the thread's agent cannot work, which its server only says once a message is sent. */
export type ReadAgentTrouble = (
  thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "modelSelection">,
) => AgentTrouble | null;

const noTrouble: ReadAgentTrouble = () => null;

function groupMembers(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
  readTrouble: ReadAgentTrouble,
): GroupChatMember[] {
  const usedNames = new Set<string>();
  const usedTones = new Set<number>();
  return threads
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((thread) => {
      const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
      const key = threadKey(threadRef);
      const title = thread.title.trim();
      let name = title;
      for (let copy = 2; usedNames.has(name.toLowerCase()); copy += 1) name = `${title} (${copy})`;
      usedNames.add(name.toLowerCase());
      let tone = toneHash(key);
      if (usedTones.size < GROUP_MEMBER_TONE_COUNT) {
        while (usedTones.has(tone)) tone = (tone + 1) % GROUP_MEMBER_TONE_COUNT;
      }
      usedTones.add(tone);
      const connected = connectedEnvironmentIds.includes(thread.environmentId);
      const status = groupMemberStatus(thread, connected, readTrouble(thread));
      return { key, threadRef, name, tone, status, thread };
    });
}

function lastActivityAt(thread: EnvironmentThreadShell): string {
  const completedAt = thread.latestRun?.completedAt ?? "";
  const messagedAt = thread.latestUserMessageAt ?? thread.createdAt;
  return completedAt > messagedAt ? completedAt : messagedAt;
}

/** Every group with a member the user can see, latest activity first. */
export function deriveGroupChats(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
  readTrouble: ReadAgentTrouble = noTrouble,
): GroupChat[] {
  const listed = threads.filter((thread) => thread.archivedAt === null);
  return [...threadGroups(listed)]
    .map(([id, grouped]) => {
      const members = groupMembers(grouped, connectedEnvironmentIds, readTrouble);
      const group = (grouped.find((thread) => thread.group?.icon) ?? grouped[0]!).group!;
      return {
        id,
        name: group.name,
        group,
        members,
        workingCount: members.filter(({ status }) => status === "working").length,
        attentionCount: members.filter(waitsOnUser).length,
        unreadCount: grouped.filter(hasUnseenCompletion).length,
        lastActivityAt: grouped.map(lastActivityAt).reduce((a, b) => (a > b ? a : b)),
      };
    })
    .toSorted(
      (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.id.localeCompare(b.id),
    );
}

/** The server stores this English title until a chat is named, whatever language the person reads. */
export const isUntitled = (title: string) => title.trim() === "New thread";

/** One thread as a chat of its own, in the shape a group gives its members. */
export function directChat(
  thread: EnvironmentThreadShell,
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
  readTrouble: ReadAgentTrouble = noTrouble,
): GroupChatMember {
  const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
  const key = threadKey(threadRef);
  return {
    key,
    threadRef,
    name: thread.title.trim(),
    tone: toneHash(key),
    status: groupMemberStatus(
      thread,
      connectedEnvironmentIds.includes(thread.environmentId),
      readTrouble(thread),
    ),
    thread,
  };
}

/** A group is pinned as a whole; a member pinned on its own in the project view does not count. */
export const isGroupPinned = ({ members }: Pick<GroupChat, "members">) =>
  members.every(({ thread }) => thread.pinnedAt != null);

interface ConversationPlace {
  readonly key: string;
  readonly at: string;
  readonly pinned: boolean;
}

export type Conversation = ConversationPlace &
  (
    | { readonly kind: "group"; readonly group: GroupChat }
    | { readonly kind: "direct"; readonly chat: GroupChatMember }
  );

/**
 * Groups and the threads outside any group as one list, pinned ones first and then by latest
 * activity. Snoozed threads, subagents, and tasks shown under another thread stay in the project
 * view.
 */
export function deriveConversations(
  groups: ReadonlyArray<GroupChat>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
    readonly delegatedUnderParent: ReadonlySet<string>;
    readonly now: string;
    readonly readTrouble?: ReadAgentTrouble;
  },
): Conversation[] {
  const direct = threads
    .filter(
      (thread) =>
        thread.archivedAt === null &&
        thread.group == null &&
        isListedThreadLineage(thread.lineage) &&
        !options.delegatedUnderParent.has(
          threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
        ) &&
        !effectiveSnoozed(thread, { now: options.now }),
    )
    .map((thread): Conversation => {
      const chat = directChat(thread, options.connectedEnvironmentIds, options.readTrouble);
      return {
        kind: "direct",
        key: chat.key,
        at: lastActivityAt(thread),
        pinned: thread.pinnedAt != null,
        chat,
      };
    });
  return groups
    .map((group): Conversation => ({
      kind: "group",
      key: `group:${group.id}`,
      at: group.lastActivityAt,
      pinned: isGroupPinned(group),
      group,
    }))
    .concat(direct)
    .toSorted(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.at.localeCompare(a.at) ||
        a.key.localeCompare(b.key),
    );
}

export type ConversationFilter = "all" | "unread" | "waiting" | "groups";

export type SearchProject = Pick<EnvironmentProject, "id" | "environmentId">;

export function matchesChatScope(
  chat: GroupChatMember,
  filter: ConversationFilter,
  project: SearchProject | null,
) {
  const { thread } = chat;
  if (
    project &&
    (thread.environmentId !== project.environmentId || thread.projectId !== project.id)
  )
    return false;
  if (filter === "waiting") return waitsOnUser(chat);
  if (filter === "unread") return hasUnseenCompletion(thread);
  return true;
}

/** Conversations whose name, or for a group a member's name, contains `query`. */
export function filterConversations(
  conversations: ReadonlyArray<Conversation>,
  query: string,
  filter: ConversationFilter = "all",
  project: SearchProject | null = null,
): ReadonlyArray<Conversation> {
  const needle = query.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  return conversations.filter((conversation) => {
    if (conversation.kind === "direct") {
      return (
        filter !== "groups" &&
        matchesChatScope(conversation.chat, filter, project) &&
        matches(conversation.chat.name)
      );
    }
    const { group } = conversation;
    const byGroup = matches(group.name);
    return group.members.some(
      (member) => matchesChatScope(member, filter, project) && (byGroup || matches(member.name)),
    );
  });
}

/** The member whose thread holds the group's newest message: the one active most recently. */
export function latestActiveMember(group: GroupChat): GroupChatMember | undefined {
  return group.members.reduce<GroupChatMember | undefined>(
    (latest, member) =>
      latest === undefined || lastActivityAt(member.thread) > lastActivityAt(latest.thread)
        ? member
        : latest,
    undefined,
  );
}

export const EVERYONE_MENTION = "all";

// ASCII only: Chinese text runs straight into a mention without a space on either side.
const MENTION_WORD = /[A-Za-z0-9_-]/;
const BEFORE_EMAIL_AT = /[A-Za-z0-9._%+-]/;

interface MentionTarget {
  readonly name: string;
  /** Null for everyone. */
  readonly key: GroupMemberKey | null;
}

/** The longest name comes first, so "@Claude 2" never also reaches "Claude". */
const mentionTargets = (members: ReadonlyArray<GroupChatMember>): ReadonlyArray<MentionTarget> =>
  [
    ...members.map((member) => ({ name: member.name.toLowerCase(), key: member.key })),
    { name: EVERYONE_MENTION, key: null },
  ].toSorted((a, b) => b.name.length - a.name.length);

const nameAt = (lower: string, start: number, targets: ReadonlyArray<MentionTarget>) =>
  targets.find(({ name }) => {
    if (name === "" || !lower.startsWith(name, start)) return false;
    const next = lower[start + name.length];
    return next === undefined || !MENTION_WORD.test(next);
  });

/** Who a message goes to: the members it @mentions, or everyone when it mentions nobody. */
export function resolveRecipients(
  text: string,
  members: ReadonlyArray<GroupChatMember>,
): { readonly everyone: boolean; readonly members: ReadonlyArray<GroupChatMember> } {
  const targets = mentionTargets(members);
  const lower = text.toLowerCase();
  const mentioned = new Set<GroupMemberKey>();
  for (let at = lower.indexOf("@"); at >= 0; at = lower.indexOf("@", at + 1)) {
    if (at > 0 && BEFORE_EMAIL_AT.test(lower[at - 1]!)) continue;
    const target = nameAt(lower, at + 1, targets);
    if (target === undefined) continue;
    if (target.key === null) return { everyone: true, members };
    mentioned.add(target.key);
  }
  return mentioned.size === 0
    ? { everyone: true, members }
    : { everyone: false, members: members.filter((member) => mentioned.has(member.key)) };
}

/** Where the message itself starts, after the mentions in front that only say who gets it. */
export function afterMentions(text: string, members: ReadonlyArray<GroupChatMember>): number {
  const targets = mentionTargets(members);
  const lower = text.toLowerCase();
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at]!)) at += 1;
    const target = lower[at] === "@" ? nameAt(lower, at + 1, targets) : undefined;
    if (target === undefined) return at;
    at += 1 + target.name.length;
  }
}

export interface MentionQuery {
  /** Index of the "@". */
  readonly start: number;
  readonly query: string;
}

/** The mention being typed at the caret, if any. */
export function activeMentionQuery(text: string, caret: number): MentionQuery | null {
  const query = /(?:^|[^A-Za-z0-9._%+-])@([^\s@]*)$/.exec(text.slice(0, caret))?.[1];
  return query === undefined ? null : { start: caret - query.length - 1, query };
}

/** `text` with `@name ` in place of what was typed from `start` to `end`, and the caret after it. */
export function insertMention(text: string, start: number, end: number, name: string) {
  // Without a space, "hi@name" would read as an email address and reach nobody by name.
  const gap = start > 0 && BEFORE_EMAIL_AT.test(text[start - 1]!) ? " " : "";
  const mention = `${gap}@${name} `;
  return {
    text: `${text.slice(0, start)}${mention}${text.slice(end).replace(/^ /, "")}`,
    caret: start + mention.length,
  };
}

type MessageAttribution = {
  readonly [
    K in "createdBy" | "senderThreadId" | "linkedSender" | "outsideSender" | "scheduledTaskId"
  ]?: ChatMessage[K] | undefined;
};

export interface GroupQueuedMessage {
  readonly messageId: MessageId;
  readonly runId: RunId;
  readonly held: boolean;
  readonly createdAt: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly context?: ChatMessage["context"];
  readonly sender: MessageAttribution;
}

export interface GroupMemberTimeline {
  readonly member: GroupChatMember;
  readonly entries: ReadonlyArray<TimelineEntry>;
  /** Messages the member has not started on; its own timeline leaves them out. */
  readonly queued: ReadonlyArray<GroupQueuedMessage>;
  /** Older entries exist that `entries` does not hold. */
  readonly partial?: boolean;
}

interface PlacedItem {
  /** Never earlier than the member's previous item, so sorting keeps each thread's own order. */
  readonly sortAt: string;
  readonly item: GroupTimelineItem;
}

/** A message the user took back. It exists only on this device: no server keeps a trace of it. */
export interface RecalledMessage {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string;
  readonly quote: Quote | null;
  readonly notes?: ReadonlyArray<MessageNote>;
  /** Whose copies were taken back. Absent when it was all of them. */
  readonly from?: ReadonlyArray<GroupMemberKey>;
  /** Someone kept a copy, or may have: not every copy was loaded when it was taken back. */
  readonly elsewhere?: boolean;
}

function sessionNotice(item: OrchestrationV2TurnItem): SessionNotice | null {
  switch (item.type) {
    case "compaction":
      // One that did not finish stays a step, which already says so.
      if (item.status === "failed" || item.status === "interrupted" || item.status === "cancelled")
        return null;
      return {
        type: "compaction",
        running: item.status === "running" || item.status === "pending",
        summary: item.summary?.trim() || null,
        tokensBefore: item.beforeTokenCount ?? null,
        tokensAfter: item.afterTokenCount ?? null,
      };
    case "run_interrupt_result":
      return { type: "stopped" };
    case "error":
      return {
        type: "error",
        failure: failureKind(item.failure.message, item.failure.class, item.failure.code),
        message: item.failure.message,
      };
    default:
      return null;
  }
}

/** What happened to the session rather than in it, so it is no step of the member's work. */
function workNotice(entry: WorkLogEntry): SessionNotice | null {
  const item = entry.structuredPayload;
  if (item?.type === "compaction") return sessionNotice(item);
  // One with details stays a step, which can be opened to read them.
  return item?.type === "notification" && item.source.kind === "system" && !item.detail?.trim()
    ? { type: "system", text: entry.label }
    : null;
}

function nativeKind(
  entry: Extract<TimelineEntry, { kind: "home-widget" | "sent-message" | "mcp-app" | "event" }>,
): Extract<GroupTimelineItem, { kind: "native" }>["entryKind"] {
  if (entry.kind !== "event") return entry.kind;
  const { type } = entry.projectedItem.item;
  switch (type) {
    case "fork":
    case "handoff":
    case "subagent":
      return type;
    case "secret_request":
    case "feedback_request":
    case "handoff_request":
    case "link_request":
      return "request";
    default:
      return "event";
  }
}

/** The replies a member went on working after, so they are not its answer. */
function progressReplies(entries: ReadonlyArray<TimelineEntry>): ReadonlySet<string> {
  const progress = new Set<string>();
  const latest = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind !== "message" || entry.message.role !== "assistant") continue;
    const item = entry.projectedItem?.item;
    const phase = item?.type === "assistant_message" ? item.phase : undefined;
    if (phase === "commentary") progress.add(entry.id);
    else if (phase === undefined && entry.message.runId) {
      const earlier = latest.get(entry.message.runId);
      if (earlier !== undefined) progress.add(earlier);
      latest.set(entry.message.runId, entry.id);
    }
  }
  return progress;
}

// Only an opening acknowledgement can choose between actual messages in this run.
// A name in the body, a list of addressees or quoted prose has no single reliable source.
function addressedPeer(text: string, targets: ReadonlyArray<MentionTarget>) {
  const head = text.slice(0, 256).trimStart().toLowerCase();
  if (head.startsWith("~~~") || head.startsWith("```")) return;
  const opening = head
    .replace(/^(?:#{1,6}\s+|[-+]\s+)?[*~`@\s]*/, "")
    .replace(
      /^(?:同意|按照?|根据|采纳|谢谢|感谢|收到|(?:agree with|per|thanks)\b)[,，:：\s*@~`]*/,
      "",
    );
  const first = nameAt(opening, 0, targets);
  if (!first?.key) return;
  const rest = opening
    .slice(first.name.length)
    .replace(/^[\s*~`]*(?:[、，,和与及跟&/+]|and\b)?[\s*@~`]*/, "");
  if (nameAt(rest, 0, targets) || /^[ \t]*>/m.test(text)) return;
  return first.key;
}

/** What one run has had from a peer so far: a message it was sent, what it read in their chat. */
interface HeardFrom {
  /** The last message it was sent. None after several at once: a reply can be to any of them. */
  readonly message?: ChatMessage | undefined;
  readonly deliveredAt?: number | undefined;
  /** When it last looked at the newest messages. */
  readonly lookedAt?: string | undefined;
  /** The items it has opened by id since then. */
  readonly opened?: ReadonlySet<string> | undefined;
}

/** The chat a step read, by its input alone: this runs for every step on every update. */
function readChat(item: WorkLogEntry["structuredPayload"], environmentId: EnvironmentId) {
  if (
    item?.type !== "dynamic_tool" ||
    item.status !== "completed" ||
    resolveT3McpToolId(item.toolName) !== "t3_thread_read"
  )
    return null;
  const input = Predicate.isObject(item.input) ? item.input : {};
  const args = "args" in input && Predicate.isObject(input.args) ? input.args : input;
  if (!("threadId" in args) || typeof args.threadId !== "string") return null;
  const elsewhere =
    "environmentId" in args && args.environmentId ? args.environmentId : environmentId;
  if (elsewhere !== environmentId) return null;
  return {
    key: threadKey({ environmentId, threadId: ThreadId.make(args.threadId.trim()) }),
    itemId: "itemId" in args && typeof args.itemId === "string" ? args.itemId : undefined,
    paged: "beforePosition" in args || "afterPosition" in args,
  };
}

/** Messages that waited together start one run, and then carry the same start time. */
function afterDelivery(
  earlier: HeardFrom | undefined,
  message: ChatMessage,
  { projectedItem }: Extract<TimelineEntry, { kind: "message" }>,
): HeardFrom {
  const startedAt = projectedItem?.item.startedAt;
  const deliveredAt = startedAt ? DateTime.toEpochMillis(startedAt) : undefined;
  const together = deliveredAt !== undefined && deliveredAt === earlier?.deliveredAt;
  return { message: together ? undefined : message, deliveredAt };
}

/** A page of older messages says nothing about which one a reply is to, so it ends the last look. */
function afterRead(
  earlier: HeardFrom | undefined,
  { itemId, paged }: { readonly itemId: string | undefined; readonly paged: boolean },
  at: string,
): HeardFrom {
  if (itemId !== undefined) return { opened: new Set(earlier?.opened).add(itemId) };
  return { lookedAt: paged ? undefined : at, opened: undefined };
}

const sharesRoom = (member: GroupChatMember, other: GroupChatMember | undefined) =>
  other !== undefined &&
  other.key !== member.key &&
  other.thread.group?.id !== undefined &&
  other.thread.group.id === member.thread.group?.id &&
  other.thread.projectId === member.thread.projectId;

function peerQuoteFor(
  reply: ChatMessage,
  recipient: GroupMemberKey,
  heard: ReadonlyMap<GroupMemberKey, HeardFrom>,
  targets: ReadonlyArray<MentionTarget>,
  timelines: ReadonlyMap<GroupMemberKey, GroupMemberTimeline>,
): Quote | undefined {
  const key = addressedPeer(reply.text, targets);
  const { message, lookedAt, opened } = (key !== undefined && heard.get(key)) || {};
  const peer = key === undefined ? undefined : timelines.get(key);
  if (peer === undefined) return;
  // One item opened by id is the one answered, however old. After several, any could be.
  // Otherwise a look at the peer's chat shows the last thing said by then.
  const seen =
    opened === undefined && lookedAt === undefined
      ? undefined
      : peer.entries.findLast(
          (entry) =>
            entry.kind === "message" &&
            entry.message.role === "assistant" &&
            entry.message.text !== "" &&
            (opened === undefined
              ? lookedAt !== undefined && entry.createdAt <= lookedAt
              : opened.size === 1 && opened.has(entry.projectedItem?.item.id ?? "")),
        );
  const said =
    seen?.kind === "message" &&
    (opened !== undefined || message === undefined || seen.createdAt > message.createdAt)
      ? { itemId: `${peer.member.key}:${seen.id}`, text: seen.message.text }
      : message && {
          itemId: messageItemId(recipient, message.id),
          // The peer's own words, not a nested quote they received from the server.
          text: message.id.startsWith(GROUP_REPLY_ID)
            ? splitQuote(message.text).text
            : message.text,
        };
  const text = said && quoteExcerpt(said.text);
  return text ? { itemId: said.itemId, author: peer.member.name, text } : undefined;
}

/**
 * The members' own timelines as one, in time order. Copies of one group message become a single
 * bubble, and a member's consecutive tool calls a single row.
 */
export function mergeGroupTimeline(
  timelines: ReadonlyArray<GroupMemberTimeline>,
  local: {
    readonly outgoing: ReadonlyArray<OutgoingMessage>;
    readonly recalled: ReadonlyArray<RecalledMessage>;
  } = { outgoing: [], recalled: [] },
): GroupTimelineItem[] {
  const members = new Map(timelines.map(({ member }) => [member.key, member]));
  const timelineOf = new Map(timelines.map((timeline) => [timeline.member.key, timeline]));
  const targets = mentionTargets([...members.values()]);
  const placed: PlacedItem[] = [];
  const messageIndex = new Map<string, number>();

  const senderOf = (member: GroupChatMember, message: MessageAttribution): GroupMessageSender => {
    if (message.senderThreadId !== undefined) {
      const memberKey = threadKey({
        environmentId: member.threadRef.environmentId,
        threadId: message.senderThreadId,
      });
      return members.has(memberKey) ? { kind: "member", memberKey } : { kind: "automation" };
    }
    const written = message.createdBy === undefined || message.createdBy === "user";
    if (!written && message.outsideSender !== undefined) {
      return { kind: "app", name: message.outsideSender.name };
    }
    return written && message.linkedSender === undefined && message.scheduledTaskId === undefined
      ? { kind: "you" }
      : { kind: "automation" };
  };

  const placeMessage = (
    sortAt: string,
    sender: GroupMessageSender,
    message: Pick<ChatMessage, "text" | "attachments" | "createdAt" | "context">,
    delivery: GroupMessageDelivery,
  ) => {
    const shared =
      sender.kind === "you" || sender.kind === "app"
        ? sharedGroupMessage(delivery.messageId)
        : null;
    const id = shared ?? `${delivery.memberKey}:${delivery.messageId}`;
    const index = messageIndex.get(id);
    const earlier = index === undefined ? undefined : placed[index];
    if (index !== undefined && earlier !== undefined && earlier.item.kind === "message") {
      placed[index] = {
        sortAt: sortAt < earlier.sortAt ? sortAt : earlier.sortAt,
        item: { ...earlier.item, deliveries: earlier.item.deliveries.concat(delivery) },
      };
      return;
    }
    messageIndex.set(id, placed.length);
    placed.push({
      sortAt,
      item: {
        kind: "message",
        id,
        createdAt: message.createdAt,
        sender,
        text: message.text,
        attachments: message.attachments ?? [],
        notes: message.context?.records ?? [],
        deliveries: [delivery],
        outgoing: [],
        localImages: [],
        imagesLost: false,
        recalledFrom: [],
      },
    });
  };

  for (const { member, entries, queued } of timelines) {
    const memberKey = member.key;
    const heard = new Map<RunId, Map<GroupMemberKey, HeardFrom>>();
    const hear = (runId: RunId, from: GroupMemberKey, what: HeardFrom) => {
      const peers = heard.get(runId) ?? new Map<GroupMemberKey, HeardFrom>();
      peers.set(from, { ...peers.get(from), ...what });
      heard.set(runId, peers);
    };
    const progress = progressReplies(entries);
    const latestPlan = entries.findLast((entry) => entry.kind === "proposed-plan");
    let sortAt = "";
    let work: WorkLogEntry[] | null = null;
    for (const entry of entries) {
      if (entry.createdAt > sortAt) sortAt = entry.createdAt;
      const { createdAt } = entry;
      const id = `${memberKey}:${entry.id}`;
      // A failed turn is the one step nobody should have to unfold to find.
      if (entry.kind === "work" && entry.entry.sourceActivityKind === "runtime.error") {
        work = null;
        const message = entry.entry.detail ?? entry.entry.label;
        const payload = entry.entry.structuredPayload;
        const failure = payload?.type === "error" ? payload.failure : null;
        placed.push({
          sortAt,
          item: {
            kind: "notice",
            id,
            createdAt,
            memberKey,
            runId: entry.entry.runId ?? null,
            notice: {
              type: "error",
              failure: failureKind(message, failure?.class, failure?.code),
              message,
            },
          },
        });
        continue;
      }
      const aside = entry.kind === "work" ? workNotice(entry.entry) : null;
      if (aside !== null) {
        work = null;
        placed.push({
          sortAt,
          item: { kind: "notice", id, createdAt, memberKey, runId: null, notice: aside },
        });
        continue;
      }
      if (entry.kind === "work" && entry.entry.questionAnswer !== undefined) {
        work = null;
        placed.push({
          sortAt,
          item: {
            kind: "answers",
            id,
            createdAt,
            memberKey,
            answer: entry.entry.questionAnswer,
            questions: userInputRequestQuestions(entry.entry.structuredPayload),
          },
        });
        continue;
      }
      if (entry.kind === "work") {
        const { runId, structuredPayload } = entry.entry;
        const read = runId ? readChat(structuredPayload, member.threadRef.environmentId) : null;
        if (runId && read !== null && sharesRoom(member, members.get(read.key)))
          hear(runId, read.key, afterRead(heard.get(runId)?.get(read.key), read, createdAt));
        if (work !== null) {
          work.push(entry.entry);
          continue;
        }
        work = [entry.entry];
        placed.push({
          sortAt,
          item: { kind: "activity", id, createdAt, memberKey, entries: work },
        });
        continue;
      }
      work = null;
      // The stop it led to is the line worth showing.
      if (entry.kind === "event" && entry.projectedItem.item.type === "run_interrupt_request")
        continue;
      if (entry.kind !== "message") {
        const common = { id, createdAt, memberKey };
        const notice = entry.kind === "event" ? sessionNotice(entry.projectedItem.item) : null;
        placed.push({
          sortAt,
          item:
            entry.kind === "html-render"
              ? { kind: "page", ...common, page: entry.htmlRender }
              : entry.kind === "proposed-plan"
                ? {
                    kind: "plan",
                    ...common,
                    planId: entry.proposedPlan.id,
                    unanswered: entry === latestPlan && entry.proposedPlan.status === "active",
                    markdown: entry.proposedPlan.planMarkdown,
                  }
                : notice !== null
                  ? {
                      kind: "notice",
                      ...common,
                      runId: entry.kind === "event" ? entry.projectedItem.item.runId : null,
                      notice,
                    }
                  : { kind: "native", ...common, entryKind: nativeKind(entry) },
        });
        continue;
      }
      const { message } = entry;
      // Typed in the member's own chat, it is a command. The divider it leads to says enough.
      if (isCompactionCommandMessage(message) && sharedGroupMessage(message.id) === null) continue;
      if (message.role === "user") {
        const sender = senderOf(member, message);
        const author = sender.kind === "member" ? members.get(sender.memberKey) : undefined;
        if (
          author !== undefined &&
          sharesRoom(member, author) &&
          message.runId !== null &&
          message.createdBy === "agent" &&
          message.scheduledTaskId === undefined &&
          message.outsideSender === undefined &&
          message.linkedSender === undefined
        )
          hear(
            message.runId,
            author.key,
            afterDelivery(heard.get(message.runId)?.get(author.key), message, entry),
          );
        placeMessage(sortAt, sender, message, {
          memberKey,
          messageId: message.id,
          runId: message.runId,
          queuedRunId: null,
          state: "delivered",
        });
        continue;
      }
      const peers =
        message.role === "assistant" && message.runId !== null
          ? heard.get(message.runId)
          : undefined;
      const peerQuote = peers && peerQuoteFor(message, memberKey, peers, targets, timelineOf);
      placed.push({
        sortAt,
        item: {
          kind: "reply",
          ...(peerQuote && { peerQuote }),
          id,
          createdAt,
          memberKey,
          itemId: entry.projectedItem?.item.id,
          text: message.text,
          streaming: message.streaming,
          isProgress: progress.has(entry.id),
          attachments: message.attachments ?? [],
        },
      });
    }
    for (const message of queued) {
      placeMessage(message.createdAt, senderOf(member, message.sender), message, {
        memberKey,
        messageId: message.messageId,
        runId: null,
        queuedRunId: message.runId,
        state: message.held ? "held" : "queued",
      });
    }
  }
  for (const message of local.outgoing) {
    const index = messageIndex.get(message.id);
    const arrived = index === undefined ? undefined : placed[index];
    if (index !== undefined && arrived?.item.kind === "message") {
      const reached = new Set(arrived.item.deliveries.map(({ memberKey }) => memberKey));
      // A copy whose answer was lost but whose message is here did arrive after all.
      const outgoing = message.deliveries.filter(
        (delivery) => delivery.state !== "sent" && !reached.has(delivery.memberKey),
      );
      placed[index] = {
        ...arrived,
        item: { ...arrived.item, outgoing, imagesLost: message.imagesLost === true },
      };
      continue;
    }
    messageIndex.set(message.id, placed.length);
    placed.push({
      sortAt: message.createdAt,
      item: {
        kind: "message",
        id: message.id,
        createdAt: message.createdAt,
        sender: { kind: "you" },
        text: message.text,
        attachments: outgoingFiles(message),
        notes: message.notes ?? [],
        deliveries: [],
        outgoing: message.deliveries,
        localImages: message.images,
        imagesLost: message.imagesLost === true,
        recalledFrom: [],
      },
    });
  }
  const unloaded = timelines.flatMap(({ member, entries, partial }) =>
    partial === true ? [{ memberKey: member.key, until: entries[0]?.createdAt }] : [],
  );
  /** Whether a member outside `known` may have a copy from `sentAt` in history that is not here. */
  const mayHoldCopy = (sentAt: string, known: ReadonlyArray<GroupMemberKey>) =>
    unloaded.some(
      ({ memberKey, until }) =>
        (until === undefined || sentAt < until) && !known.includes(memberKey),
    );
  for (const message of local.recalled) {
    const { id, createdAt, text, quote, notes = [], from } = message;
    const recalled: PlacedItem = {
      sortAt: createdAt,
      item: { kind: "recalled", id: `recalled:${id}`, createdAt, text, quote, notes },
    };
    const index = messageIndex.get(id);
    const kept = index === undefined ? undefined : placed[index];
    if (index === undefined || kept?.item.kind !== "message") {
      placed.push(
        from !== undefined && message.elsewhere === true && mayHoldCopy(createdAt, from)
          ? {
              sortAt: createdAt,
              item: {
                kind: "message",
                id,
                createdAt,
                sender: { kind: "you" },
                text: withQuote(quote, text),
                attachments: [],
                notes,
                deliveries: [],
                outgoing: [],
                localImages: [],
                imagesLost: false,
                recalledFrom: from,
              },
            }
          : recalled,
      );
      continue;
    }
    // Someone else still has it, so it stays a message and says whom it was taken back from.
    const takenBack = new Set(from ?? kept.item.deliveries.map(({ memberKey }) => memberKey));
    const deliveries = kept.item.deliveries.filter(({ memberKey }) => !takenBack.has(memberKey));
    placed[index] =
      deliveries.length === 0
        ? recalled
        : { ...kept, item: { ...kept.item, deliveries, recalledFrom: [...takenBack] } };
  }
  return placed
    .toSorted((a, b) => (a.sortAt < b.sortAt ? -1 : a.sortAt > b.sortAt ? 1 : 0))
    .map(({ sortAt, item }) =>
      item.kind === "message" &&
      isSentToGroup(item) &&
      mayHoldCopy(
        sortAt,
        item.deliveries.map(({ memberKey }) => memberKey),
      )
        ? { ...item, moreCopies: true }
        : item,
    );
}

/** The newest message, reply or plan with something to show, as the group list previews it. */
export function latestGroupMessage(
  items: ReadonlyArray<GroupTimelineItem>,
): GroupMessagePreview | null {
  const item = items.findLast(
    (candidate): candidate is Extract<GroupTimelineItem, { kind: "message" | "reply" | "plan" }> =>
      candidate.kind === "plan" ||
      ((candidate.kind === "message" || candidate.kind === "reply") &&
        (candidate.text.trim() !== "" || candidate.attachments.length > 0)),
  );
  if (item === undefined) return null;
  if (item.kind === "plan") {
    return {
      sender: { kind: "member", memberKey: item.memberKey },
      text: item.markdown,
      markdown: true,
    };
  }
  return {
    sender: item.kind === "reply" ? { kind: "member", memberKey: item.memberKey } : item.sender,
    text:
      plainNotes(item.text).trim() ||
      item.attachments.map((attachment) => attachment.name).join(", "),
    markdown: item.kind === "reply" && item.text.trim() !== "",
  };
}

/**
 * Whether `recipient`'s server can compare a quote of `item` with the original. It needs a copy in
 * the same project on that server, and words that no longer change.
 */
export function canCheckQuote(
  item: GroupTimelineItem | undefined,
  members: ReadonlyArray<GroupChatMember>,
  recipient: GroupChatMember,
): boolean {
  const holders =
    item?.kind === "message"
      ? item.deliveries.map(({ memberKey }) => memberKey)
      : item?.kind === "reply" && !item.streaming
        ? [item.memberKey]
        : [];
  return members.some(
    (member) =>
      holders.includes(member.key) &&
      member.threadRef.environmentId === recipient.threadRef.environmentId &&
      member.thread.projectId === recipient.thread.projectId,
  );
}

/**
 * What a message quotes, and its words without that. An agent can type the same opening to put
 * words in someone's mouth, so only one this app or its server wrote counts as a quote.
 */
export function quoteOf(item: GroupTimelineItem): ReturnType<typeof splitQuote> {
  const text = itemText(item) ?? "";
  const vouched =
    item.kind === "message" &&
    (item.sender.kind === "you" ||
      item.deliveries.some(({ messageId }) => messageId.startsWith(GROUP_REPLY_ID)));
  return vouched ? splitQuote(text) : { quote: null, text };
}

/** What an item says, for copying and quoting; null when it is not a message. */
function itemText(item: GroupTimelineItem): string | null {
  switch (item.kind) {
    case "message":
    case "reply":
      return item.text;
    case "plan":
      return item.markdown;
    default:
      return null;
  }
}

/** The items the user would call messages, which is what "3 new messages" counts. */
export function isMessageLike(item: GroupTimelineItem): boolean {
  return (
    item.kind === "reply" || item.kind === "message" || item.kind === "page" || item.kind === "plan"
  );
}

export const hasUndelivered = (item: GroupTimelineItem) =>
  item.kind === "message" && item.outgoing.some(isUndelivered);

/** Items whose text contains `query`, newest first. */
export function searchTimeline(
  items: ReadonlyArray<GroupTimelineItem>,
  query: string,
): ReadonlyArray<GroupTimelineItem> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return items
    .filter((item) => itemText(item)?.toLowerCase().includes(needle) === true)
    .toReversed();
}
