import {
  isDeliveredProviderTurn,
  SESSION_OPEN_UNSENT_CODE,
  type RunId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";

import {
  latestRootProviderFailureItem,
  latestExecutedRun,
  latestRootProviderFailure,
} from "./orchestrationV2ThreadError.ts";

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

/** The run a manual continuation resumes; the server holds the queue until it does. */
export function deriveResumableRunId(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "runs" | "attempts" | "providerTurns" | "providerThreads" | "providerSessions"
  > & { readonly turnItems: Parameters<typeof latestRootProviderFailureItem>[1] },
  runtime: Pick<OrchestrationV2ThreadShell, "lastErrorClass"> | null,
): RunId | null {
  const run = latestExecutedRun(projection.runs);
  const resumable =
    run?.status === "interrupted" ||
    (run?.status === "failed" &&
      ((runtime?.lastErrorClass === "usage_limit" &&
        latestRootProviderFailure(run, projection.turnItems)?.class === "usage_limit") ||
        unsentSessionOpenFailure(run, projection) !== undefined));
  if (!resumable) return null;
  // Without native resume the server can only resend a message the provider never received.
  if (
    runProviderSession(projection, run)?.capabilities.turns.supportsNativeResume === false &&
    unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, projection) === undefined
  ) {
    return null;
  }
  return run.id;
}

function runProviderSession(
  projection: Pick<OrchestrationV2ThreadProjection, "providerThreads" | "providerSessions">,
  run: OrchestrationV2ThreadProjection["runs"][number],
) {
  const sessionId = projection.providerThreads.find(
    (thread) => thread.id === run.providerThreadId,
  )?.providerSessionId;
  return sessionId == null
    ? projection.providerSessions.findLast(
        (session) => session.providerInstanceId === run.providerInstanceId,
      )
    : projection.providerSessions.find((session) => session.id === sessionId);
}

/**
 * Whether Resume can start: the run's continuation, else the held queue. The server refuses that
 * continuation while any request is pending, so the queue must not be released in its place.
 */
export function canResumeThread(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests">,
  resumableRunId: RunId | null,
  queueHeld: boolean,
): boolean {
  if (resumableRunId === null) return queueHeld;
  return !projection.runtimeRequests.some((request) => request.status === "pending");
}
