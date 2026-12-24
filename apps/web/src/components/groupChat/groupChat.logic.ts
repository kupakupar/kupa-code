import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadGroups } from "@t3tools/client-runtime/state/thread-groups";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { type EnvironmentId, isListedThreadLineage, MessageId } from "@t3tools/contracts";

import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { ChatAttachment, ChatMessage } from "../../types";
import type {
  GroupChat,
  GroupChatMember,
  GroupMemberKey,
  GroupMemberStatus,
  GroupMessageDelivery,
  GroupMessagePreview,
  GroupMessageSender,
  GroupTimelineItem,
} from "./groupChat.types";

export const GROUP_MEMBER_TONE_COUNT = 8;

const GROUP_MESSAGE_ID = /^gm_([0-9a-f-]{36})\.\d+$/;

/**
 * The id a group message takes in one recipient's thread. Each recipient stores its own copy, and
 * the shared part is what joins the copies into one bubble again after a reload.
 */
export function groupMessageId(groupMessage: string, recipientIndex: number): MessageId {
  return MessageId.make(`gm_${groupMessage}.${recipientIndex}`);
}

function sharedGroupMessage(messageId: string): string | null {
  return GROUP_MESSAGE_ID.exec(messageId)?.[1] ?? null;
}

export function groupMemberStatus(
  thread: Pick<
    EnvironmentThreadShell,
    | "runtime"
    | "latestRun"
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
  >,
  connected: boolean,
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
  switch (thread.latestRun?.status) {
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
      return "stopped";
  }
  return "idle";
}

function toneHash(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return hash % GROUP_MEMBER_TONE_COUNT;
}

function groupMembers(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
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
      return { key, threadRef, name, tone, status: groupMemberStatus(thread, connected), thread };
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
): GroupChat[] {
  const listed = threads.filter((thread) => thread.archivedAt === null);
  return [...threadGroups(listed)]
    .map(([id, grouped]) => {
      const members = groupMembers(grouped, connectedEnvironmentIds);
      const group = (grouped.find((thread) => thread.group?.icon) ?? grouped[0]!).group!;
      return {
        id,
        name: group.name,
        group,
        members,
        workingCount: members.filter(({ status }) => status === "working").length,
        attentionCount: members.filter(
          ({ status }) => status === "needs-approval" || status === "needs-input",
        ).length,
        lastActivityAt: grouped.map(lastActivityAt).reduce((a, b) => (a > b ? a : b)),
      };
    })
    .toSorted(
      (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.id.localeCompare(b.id),
    );
}

/** One thread as a chat of its own, in the shape a group gives its members. */
export function directChat(
  thread: EnvironmentThreadShell,
  connectedEnvironmentIds: ReadonlyArray<EnvironmentId>,
): GroupChatMember {
  const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
  const key = threadKey(threadRef);
  return {
    key,
    threadRef,
    name: thread.title.trim(),
    tone: toneHash(key),
    status: groupMemberStatus(thread, connectedEnvironmentIds.includes(thread.environmentId)),
    thread,
  };
}

export type Conversation =
  | { readonly kind: "group"; readonly key: string; readonly at: string; readonly group: GroupChat }
  | {
      readonly kind: "direct";
      readonly key: string;
      readonly at: string;
      readonly chat: GroupChatMember;
    };

/**
 * Groups and the threads outside any group as one list, latest activity first. Snoozed threads,
 * subagents, and tasks shown under another thread stay in the project view.
 */
export function deriveConversations(
  groups: ReadonlyArray<GroupChat>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
    readonly delegatedUnderParent: ReadonlySet<string>;
    readonly now: string;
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
      const chat = directChat(thread, options.connectedEnvironmentIds);
      return { kind: "direct", key: chat.key, at: lastActivityAt(thread), chat };
    });
  return groups
    .map((group): Conversation => ({
      kind: "group",
      key: `group:${group.id}`,
      at: group.lastActivityAt,
      group,
    }))
    .concat(direct)
    .toSorted((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}

/** Conversations whose name, or for a group a member's name, contains `query`. */
export function filterConversations(
  conversations: ReadonlyArray<Conversation>,
  query: string,
): ReadonlyArray<Conversation> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return conversations;
  const matches = (name: string) => name.toLowerCase().includes(needle);
  return conversations.filter((conversation) =>
    conversation.kind === "direct"
      ? matches(conversation.chat.name)
      : matches(conversation.group.name) ||
        conversation.group.members.some((member) => matches(member.name)),
  );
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

/**
 * Who a message goes to: the members it @mentions, or everyone when it mentions nobody. The
 * longest name wins, so "@Claude 2" never also reaches "Claude".
 */
export function resolveRecipients(
  text: string,
  members: ReadonlyArray<GroupChatMember>,
): { readonly everyone: boolean; readonly members: ReadonlyArray<GroupChatMember> } {
  const targets = [
    ...members.map((member) => ({ name: member.name.toLowerCase(), key: member.key })),
    { name: EVERYONE_MENTION, key: null },
  ].toSorted((a, b) => b.name.length - a.name.length);
  const lower = text.toLowerCase();
  const mentioned = new Set<GroupMemberKey>();
  for (let at = lower.indexOf("@"); at >= 0; at = lower.indexOf("@", at + 1)) {
    if (at > 0 && BEFORE_EMAIL_AT.test(lower[at - 1]!)) continue;
    const target = targets.find(({ name }) => {
      if (name === "" || !lower.startsWith(name, at + 1)) return false;
      const next = lower[at + 1 + name.length];
      return next === undefined || !MENTION_WORD.test(next);
    });
    if (target === undefined) continue;
    if (target.key === null) return { everyone: true, members };
    mentioned.add(target.key);
  }
  return mentioned.size === 0
    ? { everyone: true, members }
    : { everyone: false, members: members.filter((member) => mentioned.has(member.key)) };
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
  readonly [K in "createdBy" | "senderThreadId" | "linkedSender" | "scheduledTaskId"]?:
    | ChatMessage[K]
    | undefined;
};

export interface GroupQueuedMessage {
  readonly messageId: MessageId;
  readonly createdAt: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly sender: MessageAttribution;
}

export interface GroupMemberTimeline {
  readonly member: GroupChatMember;
  readonly entries: ReadonlyArray<TimelineEntry>;
  /** Messages the member has not started on; its own timeline leaves them out. */
  readonly queued: ReadonlyArray<GroupQueuedMessage>;
}

interface PlacedItem {
  /** Never earlier than the member's previous item, so sorting keeps each thread's own order. */
  readonly sortAt: string;
  readonly item: GroupTimelineItem;
}

/**
 * The members' own timelines as one, in time order. Copies of one group message become a single
 * bubble, and a member's consecutive tool calls a single row.
 */
export function mergeGroupTimeline(
  timelines: ReadonlyArray<GroupMemberTimeline>,
): GroupTimelineItem[] {
  const memberKeys = new Set(timelines.map(({ member }) => member.key));
  const placed: PlacedItem[] = [];
  const messageIndex = new Map<string, number>();

  const senderOf = (member: GroupChatMember, message: MessageAttribution): GroupMessageSender => {
    if (message.senderThreadId !== undefined) {
      const memberKey = threadKey({
        environmentId: member.threadRef.environmentId,
        threadId: message.senderThreadId,
      });
      return memberKeys.has(memberKey) ? { kind: "member", memberKey } : { kind: "automation" };
    }
    const written = message.createdBy === undefined || message.createdBy === "user";
    return written && message.linkedSender === undefined && message.scheduledTaskId === undefined
      ? { kind: "you" }
      : { kind: "automation" };
  };

  const placeMessage = (
    sortAt: string,
    sender: GroupMessageSender,
    message: Pick<ChatMessage, "text" | "attachments" | "createdAt">,
    delivery: GroupMessageDelivery,
  ) => {
    const shared = sender.kind === "you" ? sharedGroupMessage(delivery.messageId) : null;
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
        deliveries: [delivery],
      },
    });
  };

  for (const { member, entries, queued } of timelines) {
    const memberKey = member.key;
    let sortAt = "";
    let work: WorkLogEntry[] | null = null;
    for (const entry of entries) {
      if (entry.createdAt > sortAt) sortAt = entry.createdAt;
      const { createdAt } = entry;
      const id = `${memberKey}:${entry.id}`;
      if (entry.kind === "work") {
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
      if (entry.kind !== "message") {
        placed.push({
          sortAt,
          item: { kind: "native", id, createdAt, memberKey, entryKind: entry.kind },
        });
        continue;
      }
      const { message } = entry;
      if (message.role === "user") {
        placeMessage(sortAt, senderOf(member, message), message, {
          memberKey,
          messageId: message.id,
          runId: message.runId,
          state: "delivered",
        });
        continue;
      }
      placed.push({
        sortAt,
        item: {
          kind: "reply",
          id,
          createdAt,
          memberKey,
          itemId: entry.projectedItem?.item.id,
          text: message.text,
          streaming: message.streaming,
          attachments: message.attachments ?? [],
        },
      });
    }
    for (const message of queued) {
      placeMessage(message.createdAt, senderOf(member, message.sender), message, {
        memberKey,
        messageId: message.messageId,
        runId: null,
        state: "queued",
      });
    }
  }
  return placed
    .toSorted((a, b) => (a.sortAt < b.sortAt ? -1 : a.sortAt > b.sortAt ? 1 : 0))
    .map(({ item }) => item);
}

/** The newest message or reply with something to show, as the group list previews it. */
export function latestGroupMessage(
  items: ReadonlyArray<GroupTimelineItem>,
): GroupMessagePreview | null {
  const item = items.findLast(
    (candidate): candidate is Extract<GroupTimelineItem, { kind: "message" | "reply" }> =>
      (candidate.kind === "message" || candidate.kind === "reply") &&
      (candidate.text.trim() !== "" || candidate.attachments.length > 0),
  );
  if (item === undefined) return null;
  return {
    sender: item.kind === "reply" ? { kind: "member", memberKey: item.memberKey } : item.sender,
    text: item.text.trim() || item.attachments.map((attachment) => attachment.name).join(", "),
    markdown: item.kind === "reply" && item.text.trim() !== "",
  };
}
