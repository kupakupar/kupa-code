import {
  isDeliveredProviderTurn,
  SESSION_OPEN_UNSENT_CODE,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";

import { latestRootProviderFailureItem } from "./orchestrationV2ThreadError.ts";

export function unsentSessionOpenFailure(
  run: OrchestrationV2Run,
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns"> & {
    readonly turnItems: Parameters<typeof latestRootProviderFailureItem>[1];
  },
) {
  const item = latestRootProviderFailureItem(run, projection.turnItems);
  if (
    item?.failure.code !== SESSION_OPEN_UNSENT_CODE ||
    item.failure.class !== "provider_error" ||
    item.failure.retryable === false ||
    item.threadId !== run.threadId ||
    item.providerTurnId !== null ||
    run.activeAttemptId === null ||
    run.rootNodeId === null
  )
    return undefined;
  const attempt = projection.attempts.find((a) => a.id === run.activeAttemptId);
  if (
    attempt?.runId !== run.id ||
    attempt.rootNodeId !== run.rootNodeId ||
    attempt.status !== "failed" ||
    attempt.providerTurnId !== null ||
    projection.providerTurns.some((t) => t.runAttemptId === attempt.id)
  )
    return undefined;
  const source = unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, projection);
  return source?.threadId === run.threadId ? source : undefined;
}

export function unsentManualContinuationSource(
  run: Pick<OrchestrationV2Run, "manualContinuationOfRunId"> | undefined,
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns">,
) {
  let sourceId = run?.manualContinuationOfRunId;
  if (sourceId === undefined) return undefined;
  const runs = new Map(projection.runs.map((source) => [source.id, source]));
  const acceptedAttempts = new Set(
    projection.providerTurns.filter(isDeliveredProviderTurn).map((turn) => turn.runAttemptId),
  );
  const latestAttempt = (
    runId: OrchestrationV2Run["id"],
    matches: (attempt: (typeof projection.attempts)[number]) => boolean,
  ) =>
    Math.max(
      0,
      ...projection.attempts
        .filter((attempt) => attempt.runId === runId && matches(attempt))
        .map((attempt) => attempt.attemptOrdinal),
    );
  const visited = new Set<OrchestrationV2Run["id"]>();
  while (sourceId !== undefined && !visited.has(sourceId)) {
    visited.add(sourceId);
    const source = runs.get(sourceId);
    if (source === undefined) return undefined;
    const accepted = latestAttempt(sourceId, (attempt) => acceptedAttempts.has(attempt.id));
    // An accepted attempt delivered everything before it; only a later steering restart's message is unsent.
    const restarted = latestAttempt(sourceId, (attempt) => attempt.reason === "steering_restart");
    if (restarted > accepted) return source;
    if (accepted > 0) return undefined;
    if (source.manualContinuationOfRunId === undefined) return source;
    sourceId = source.manualContinuationOfRunId;
  }
  return undefined;
}
