import { type EnvironmentId, isListedThreadLineage } from "@t3tools/contracts";

import { type EnvironmentThreadShell, hasUnseenCompletion } from "../gateway/upstream";
import type { ChatPlace } from "./inbox";
import { directChat, isThreadRunning, isUnseenCutOff, type ReadAgentTrouble } from "./rooms";
import type { GroupChat, GroupChatMember } from "./types";

export type RunPhase =
  | "working"
  /** Its turn is over, and commands it started still run. */
  | "background"
  | "queued"
  | "waiting"
  | "interrupted"
  | "failed";

export interface RunRow extends ChatPlace {
  readonly phase: RunPhase;
}

export interface RunOverview {
  readonly running: ReadonlyArray<RunRow>;
  readonly waiting: ReadonlyArray<RunRow>;
  readonly unfinished: ReadonlyArray<RunRow>;
  /** Tasks agents gave to others, which have no chat of their own in the list. */
  readonly subtasks: ReadonlyArray<EnvironmentThreadShell>;
  /** Servers out of reach. What runs there is not known, so it is not counted as stopped. */
  readonly unknownEnvironmentIds: ReadonlyArray<EnvironmentId>;
}

function phaseOf({ status, thread }: GroupChatMember): RunPhase | null {
  if (status === "needs-approval" || status === "needs-input" || status === "plan-ready") {
    return "waiting";
  }
  if (isThreadRunning(thread)) return "working";
  if (thread.pendingBackgroundTasks.length > 0) return "background";
  if (status === "queued") return "queued";
  // Opening the chat is what takes these off the list, the same as in To do.
  if (isUnseenCutOff(thread)) return "interrupted";
  return thread.latestRun?.status === "failed" && hasUnseenCompletion(thread) ? "failed" : null;
}

const startedAt = ({ chat: { thread } }: ChatPlace) =>
  thread.runtime?.activityStartedAt ?? thread.latestRun?.requestedAt ?? thread.updatedAt;

/**
 * What every agent is doing now, on every connected server. It starts from all threads, not from the
 * chat list: a snoozed chat can still be at work, and leaving it out would read as "stopped".
 */
export function deriveRunOverview(
  groups: ReadonlyArray<GroupChat>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly environmentIds: ReadonlyArray<EnvironmentId>;
    readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
    readonly readTrouble?: ReadAgentTrouble;
  },
): RunOverview {
  const { connectedEnvironmentIds } = options;
  const connected = new Set(connectedEnvironmentIds);
  const reachable = threads.filter(
    ({ archivedAt, environmentId }) => archivedAt === null && connected.has(environmentId),
  );
  const places: ReadonlyArray<ChatPlace> = [
    ...groups.flatMap((group) => group.members.map((chat) => ({ chat, group }))),
    ...reachable
      .filter(({ group, lineage }) => group == null && isListedThreadLineage(lineage))
      .map((thread) => ({
        chat: directChat(thread, connectedEnvironmentIds, options.readTrouble),
        group: null,
      })),
  ];
  const rows = places
    .filter(({ chat }) => chat.status !== "offline")
    .flatMap((place): RunRow[] => {
      const phase = phaseOf(place.chat);
      return phase === null ? [] : [{ ...place, phase }];
    })
    .toSorted((a, b) => startedAt(a).localeCompare(startedAt(b)));
  const inPhase = (...phases: ReadonlyArray<RunPhase>) =>
    phases.flatMap((phase) => rows.filter((row) => row.phase === phase));
  return {
    running: inPhase("working", "background", "queued"),
    waiting: inPhase("waiting"),
    unfinished: inPhase("interrupted", "failed"),
    subtasks: reachable.filter(
      (thread) => !isListedThreadLineage(thread.lineage) && isThreadRunning(thread),
    ),
    unknownEnvironmentIds: options.environmentIds.filter((id) => !connected.has(id)),
  };
}
