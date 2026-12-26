import { deriveThreadPendingBackgroundTasks } from "@t3tools/client-runtime/state/thread-execution";
import type { OrchestrationV2PlanStep } from "@t3tools/contracts";

import { findLatestTaskList } from "~/session-logic";
import { useQuietThreadProjection } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";
import type { GroupChatMember } from "../model/types";
import { useMemberFolders } from "./useMemberFolders";

export interface MemberProgress {
  /** The agent's own task list, newest first to be reported. */
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
  readonly background: ReadonlyArray<{ readonly id: string; readonly text: string | null }>;
  readonly code: {
    readonly folder: string;
    /** Its own checkout, so nobody else's changes are in it. */
    readonly worktree: boolean;
    /** Null while it is read, and when the folder is not in Git. */
    readonly git: {
      readonly branch: string | null;
      readonly files: number;
      readonly added: number;
      readonly removed: number;
    } | null;
  } | null;
}

/** The task list the agent reported in its current run. A list left from an earlier run is none. */
export function useRunTaskList({
  thread,
  threadRef,
}: GroupChatMember): ReadonlyArray<OrchestrationV2PlanStep> {
  const list = findLatestTaskList(useQuietThreadProjection(threadRef)?.projection ?? null);
  const runId = thread.runtime?.activeRunId ?? null;
  return list !== null && runId !== null && (list.reportedByRunId ?? list.runId) === runId
    ? list.steps
    : [];
}

/** The last task list. A step that an earlier run left running is not running now. */
function lastSteps(
  projection: Parameters<typeof findLatestTaskList>[0],
  activeRunId: string | null,
): ReadonlyArray<OrchestrationV2PlanStep> {
  const list = findLatestTaskList(projection);
  if (list === null) return [];
  return activeRunId === null || (list.reportedByRunId ?? list.runId) === activeRunId
    ? list.steps
    : list.steps.map((step) => (step.status === "running" ? { ...step, status: "pending" } : step));
}

/** What a member is in the middle of: its task list, what still runs, and the code it changed. */
export function useMemberProgress(member: GroupChatMember): MemberProgress {
  const { thread, threadRef } = member;
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const folder = useMemberFolders()(member);
  const status = useEnvironmentQuery(
    folder === undefined
      ? null
      : vcsEnvironment.status({
          environmentId: threadRef.environmentId,
          input: { cwd: folder, includeRemote: false },
        }),
  ).data;
  return {
    steps: lastSteps(projection, thread.runtime?.activeRunId ?? null),
    background: deriveThreadPendingBackgroundTasks(projection, thread).map((task) => ({
      id: task.taskId,
      text: task.description?.trim() || task.command?.trim() || null,
    })),
    code:
      folder === undefined
        ? null
        : {
            folder,
            worktree: Boolean(thread.worktreePath),
            git:
              status === null || !status.isRepo
                ? null
                : {
                    branch: status.refName,
                    files: status.workingTree.fileCount ?? status.workingTree.files.length,
                    added: status.workingTree.insertions,
                    removed: status.workingTree.deletions,
                  },
          },
  };
}
