import {
  canResumeThread,
  deriveResumableRunId,
  deriveThreadStructureRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import { AuthOrchestrationOperateScope, type RunId } from "@t3tools/contracts";
import { unsentManualContinuationSource } from "@t3tools/shared/orchestrationV2ManualContinuation";

import { useQuietThreadProjection } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { type HandoffStage, handoffStage } from "../model/handoff";
import type { GroupChatMember, UnfinishedRun } from "../model/types";

export function useHandoffStage(member: GroupChatMember, runId: RunId | null): HandoffStage {
  return handoffStage(useQuietThreadProjection(member.threadRef)?.projection.runs ?? [], runId);
}

/** What of the member's work can be picked up again, by the rules the single chat goes by. */
export function useUnfinishedRun(member: GroupChatMember): UnfinishedRun | null {
  const { threadRef, status } = member;
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  if (projection === undefined || !canOperate || status === "offline" || status === "turned-off") {
    return null;
  }
  const runId = deriveResumableRunId(projection, deriveThreadStructureRuntime(projection));
  if (runId === null || !canResumeThread(projection, runId, false)) return null;
  return {
    runId,
    unsent:
      unsentManualContinuationSource({ manualContinuationOfRunId: runId }, projection) !==
      undefined,
    queueHeld: projection.runs.some((run) => run.status === "queued" && run.queueHeld === true),
  };
}
