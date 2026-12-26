import type { EnvironmentId, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";

import {
  type EnvironmentThreadShell,
  hasUnseenCompletion,
  providersWithLimits,
  remainingPercent,
} from "../gateway/upstream";
import { isAgentTrouble } from "./agentTrouble";
import type { Conversation } from "./rooms";
import type { GroupChat, GroupChatMember } from "./types";

/** A chat that cannot go on, or did not end well, until the user looks at it. */
export interface ChatTask {
  readonly key: string;
  readonly kind: "approval" | "question" | "plan" | "failed";
  readonly chat: GroupChatMember;
  /** The group it happened in, or null for a chat of its own. */
  readonly group: GroupChat | null;
  readonly at: string;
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

const KIND_ORDER = { approval: 0, question: 1, plan: 2, failed: 3 } as const;
/** Below this, the next long task may not finish. */
const LOW_LIMIT_PERCENT = 10;

export type ChatPlace = Pick<ChatTask, "chat" | "group">;

export const chatsOf = (conversations: ReadonlyArray<Conversation>): ReadonlyArray<ChatPlace> =>
  conversations.flatMap((conversation): ReadonlyArray<ChatPlace> =>
    conversation.kind === "direct"
      ? [{ chat: conversation.chat, group: null }]
      : conversation.group.members.map((chat) => ({ chat, group: conversation.group })),
  );

function chatTaskKind({ status, thread }: GroupChatMember): ChatTask["kind"] | null {
  if (status === "needs-approval") return "approval";
  if (status === "needs-input") return "question";
  if (status === "plan-ready") return "plan";
  // Opening the chat marks the failure as seen, which is what takes it off the list.
  const failed =
    status === "failed" || (isAgentTrouble(status) && thread.latestRun?.status === "failed");
  return failed && hasUnseenCompletion(thread) ? "failed" : null;
}

/** Everything that waits on the user, most urgent first and then newest first. */
export function deriveChatTasks(
  conversations: ReadonlyArray<Conversation>,
): ReadonlyArray<ChatTask> {
  return chatsOf(conversations)
    .flatMap(({ chat, group }): ChatTask[] => {
      const kind = chatTaskKind(chat);
      if (kind === null) return [];
      const { thread } = chat;
      const at =
        kind === "failed"
          ? (thread.latestRun?.completedAt ?? thread.updatedAt)
          : (thread.pendingUserInputAt ?? thread.updatedAt);
      return [{ key: `${chat.key}:${kind}`, kind, chat, group, at }];
    })
    .toSorted((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.at.localeCompare(a.at));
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
