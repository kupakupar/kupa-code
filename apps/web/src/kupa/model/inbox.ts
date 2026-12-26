import type { EnvironmentId, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";

import {
  type EnvironmentThreadShell,
  hasUnseenCompletion,
  providersWithLimits,
  remainingPercent,
} from "../gateway/upstream";
import { isAgentTrouble } from "./agentTrouble";
import {
  mergeRequirements,
  type Requirement,
  type RequirementList,
  type RequirementScope,
  requirementScopes,
} from "./requirements";
import { type Conversation, isThreadRunning, isUnseenCutOff } from "./rooms";
import type { GroupChat, GroupChatMember } from "./types";

/** A chat that cannot go on, or did not end well, until the user looks at it. */
export interface ChatTask {
  readonly key: string;
  readonly kind: "approval" | "question" | "plan" | "paused-queue" | "interrupted" | "failed";
  readonly chat: GroupChatMember;
  /** The group it happened in, or null for a chat of its own. */
  readonly group: GroupChat | null;
  readonly at: string;
}

/** A tracked requirement waiting for the user to accept or resolve it. */
export interface RequirementTask {
  /** Keyed by both group and requirement id so identical ids across groups stay distinct. */
  readonly key: string;
  readonly group: GroupChat;
  readonly requirement: Requirement;
  /** True only when every scope was read and every scope permits orchestration mutations. */
  readonly canOperate: boolean;
}

/** An agent the user has turned on that cannot work, or soon cannot. */
export interface AgentTask {
  readonly key: string;
  readonly kind: "sign-in" | "unavailable" | "limit";
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ServerProvider["driver"];
  readonly name: string;
  readonly remainingPercent: number | null;
  readonly resetsAt: string | null;
}

const KIND_ORDER = {
  approval: 0,
  question: 1,
  plan: 2,
  "paused-queue": 3,
  interrupted: 4,
  failed: 5,
} as const;
const REQUIREMENT_STAGE_ORDER = { ready: 0, unfinished: 1 } as const;
/** Below this, the next long task may not finish. */
const LOW_LIMIT_PERCENT = 10;

export type ChatPlace = Pick<ChatTask, "chat" | "group">;

export const chatsOf = (conversations: ReadonlyArray<Conversation>): ReadonlyArray<ChatPlace> =>
  conversations.flatMap((conversation): ReadonlyArray<ChatPlace> =>
    conversation.kind === "direct"
      ? [{ chat: conversation.chat, group: null }]
      : conversation.group.members.map((chat) => ({ chat, group: conversation.group })),
  );

/**
 * Threads whose shell indicates a blocking run while nothing is active or unheld-queued.
 * Only these few candidates need a detail queue check to confirm `queueHeld === true`.
 */
export function heldQueueCandidateKeys(
  conversations: ReadonlyArray<Conversation>,
): ReadonlyArray<string> {
  return chatsOf(conversations)
    .flatMap(({ chat }) => {
      const { status, thread } = chat;
      if (status === "offline") return [];
      if (thread.source.handoffBlocked !== true) return [];
      if (isThreadRunning(thread) || thread.runtime?.status === "queued") return [];
      return [chat.key];
    })
    .toSorted();
}

function chatTaskKind(
  { key, status, thread }: GroupChatMember,
  heldThreadKeys?: ReadonlySet<string>,
): ChatTask["kind"] | null {
  if (status === "needs-approval") return "approval";
  if (status === "needs-input") return "question";
  if (status === "plan-ready") return "plan";
  if (status !== "offline" && heldThreadKeys?.has(key) === true) return "paused-queue";
  if (status !== "offline" && isUnseenCutOff(thread)) return "interrupted";
  // Opening or dismissing the chat marks the failure as seen, which is what takes it off the list.
  const failed =
    status === "failed" || (isAgentTrouble(status) && thread.latestRun?.status === "failed");
  return failed && hasUnseenCompletion(thread) ? "failed" : null;
}

/** Everything that waits on the user, most urgent first and then newest first. */
export function deriveChatTasks(
  conversations: ReadonlyArray<Conversation>,
  heldThreadKeys?: ReadonlySet<string>,
): ReadonlyArray<ChatTask> {
  return chatsOf(conversations)
    .flatMap(({ chat, group }): ChatTask[] => {
      const kind = chatTaskKind(chat, heldThreadKeys);
      if (kind === null) return [];
      const { thread } = chat;
      const at =
        kind === "failed" || kind === "interrupted"
          ? (thread.latestRun?.completedAt ?? thread.updatedAt)
          : kind === "paused-queue"
            ? thread.updatedAt
            : (thread.pendingUserInputAt ?? thread.updatedAt);
      return [{ key: `${chat.key}:${kind}`, kind, chat, group, at }];
    })
    .toSorted((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.at.localeCompare(a.at));
}

/**
 * Requirements that wait on user action (`ready` or `unfinished`). Kept independent from
 * per-thread ChatTasks so a member with both a new question and an older tracked requirement
 * keeps both visible.
 */
export function deriveActionableRequirements(
  groups: ReadonlyArray<GroupChat>,
  listsByGroup: ReadonlyArray<ReadonlyArray<RequirementList>>,
  canOperateScope: (scope: RequirementScope) => boolean,
): ReadonlyArray<RequirementTask> {
  return groups
    .flatMap((group, index): RequirementTask[] => {
      const scopes = requirementScopes(group.members);
      const groupOperable = scopes.length > 0 && scopes.every(canOperateScope);
      return mergeRequirements(group, listsByGroup[index] ?? [], scopes)
        .filter(
          (requirement): requirement is Requirement & { readonly stage: "ready" | "unfinished" } =>
            requirement.stage === "ready" || requirement.stage === "unfinished",
        )
        .map((requirement) => ({
          key: `req:${group.id}:${requirement.id}`,
          group,
          requirement,
          canOperate:
            requirement.complete && groupOperable && requirement.copies.every(canOperateScope),
        }));
    })
    .toSorted(
      (a, b) =>
        REQUIREMENT_STAGE_ORDER[a.requirement.stage as "ready" | "unfinished"] -
          REQUIREMENT_STAGE_ORDER[b.requirement.stage as "ready" | "unfinished"] ||
        b.requirement.createdAt.localeCompare(a.requirement.createdAt) ||
        a.key.localeCompare(b.key),
    );
}

/** Single count shared by the navigation rail badge and the To do panel header. */
export function countActionableTodos(input: {
  readonly chatTasks: ReadonlyArray<ChatTask>;
  readonly requirementTasks: ReadonlyArray<RequirementTask>;
  readonly agentTasks: ReadonlyArray<AgentTask>;
}): number {
  return input.chatTasks.length + input.requirementTasks.length + input.agentTasks.length;
}

export function deriveAgentTasks(
  environmentId: EnvironmentId,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ReadonlyArray<AgentTask> {
  const limited = new Set(providersWithLimits(providers).map(({ instanceId }) => instanceId));
  return providers.flatMap((provider): AgentTask[] => {
    const { instanceId, driver, auth, status, usageLimits } = provider;
    if (!provider.enabled || !provider.installed) return [];
    const task = (kind: AgentTask["kind"], more: Partial<AgentTask> = {}): AgentTask => ({
      key: `${environmentId}:${instanceId}:${kind}`,
      kind,
      environmentId,
      instanceId,
      driver,
      name: provider.displayName?.trim() || String(driver),
      remainingPercent: null,
      resetsAt: null,
      ...more,
    });
    if (auth.status === "unauthenticated") return [task("sign-in")];
    if (status === "error") return [task("unavailable")];
    if (!limited.has(instanceId)) return [];
    const low = (usageLimits?.windows ?? [])
      .filter(
        (window) =>
          remainingPercent(window) <= LOW_LIMIT_PERCENT &&
          // Read before its reset, it says nothing about what is left now.
          (window.resetsAt === undefined || Date.parse(window.resetsAt) > now),
      )
      .toSorted((a, b) => remainingPercent(a) - remainingPercent(b))[0];
    return low === undefined
      ? []
      : [
          task("limit", {
            remainingPercent: remainingPercent(low),
            resetsAt: low.resetsAt ?? null,
          }),
        ];
  });
}

export interface AwayDigest {
  readonly since: string;
  readonly until: string;
  readonly finished: ReadonlyArray<ChatPlace>;
  readonly failed: ReadonlyArray<ChatPlace>;
}

/** What ended between two moments. A chat counts once, by its last run. */
export function deriveAwayDigest(
  conversations: ReadonlyArray<Conversation>,
  away: { readonly since: string; readonly until: string },
): AwayDigest {
  const from = Date.parse(away.since);
  const to = Date.parse(away.until);
  const ended = (status: NonNullable<EnvironmentThreadShell["latestRun"]>["status"]) =>
    chatsOf(conversations)
      .filter(({ chat }) => {
        const run = chat.thread.latestRun;
        const at = Date.parse(run?.completedAt ?? "");
        return run?.status === status && at > from && at <= to;
      })
      .toSorted((a, b) =>
        (b.chat.thread.latestRun?.completedAt ?? "").localeCompare(
          a.chat.thread.latestRun?.completedAt ?? "",
        ),
      );
  return { ...away, finished: ended("completed"), failed: ended("failed") };
}

/** Drops failures already listed as actionable tasks so the panel does not show them twice. */
export function filterAwayDigest(
  digest: AwayDigest | null,
  chatTasks: ReadonlyArray<ChatTask>,
): AwayDigest | null {
  if (digest === null) return null;
  const listedFailed = new Set(
    chatTasks.filter((task) => task.kind === "failed").map((task) => task.chat.key),
  );
  const failed = digest.failed.filter(({ chat }) => !listedFailed.has(chat.key));
  if (digest.finished.length + failed.length === 0) return null;
  return { ...digest, failed };
}
