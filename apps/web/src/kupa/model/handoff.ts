import type { OrchestrationV2Run, RunId } from "@t3tools/contracts";

/** How far a member is with a message another member sent it. */
export type HandoffStage = "received" | "working" | "waiting" | "done" | "unfinished";

const continuedRun = (run: OrchestrationV2Run) =>
  run.restartContinuationOfRunId ??
  run.usageLimitContinuationOfRunId ??
  run.manualContinuationOfRunId;

/** Read from the run the message started, and from every later run that picked its work up again. */
export function handoffStage(
  runs: ReadonlyArray<OrchestrationV2Run>,
  runId: RunId | null,
): HandoffStage {
  let current = runs.find(({ id }) => id === runId);
  for (const run of runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    // One taken back from the queue before it started leaves the work where it was.
    if (run.status === "cancelled" && run.startedAt === null) continue;
    if (current !== undefined && continuedRun(run) === current.id) current = run;
  }
  switch (current?.status) {
    case undefined:
    case "queued":
      return "received";
    case "preparing":
    case "starting":
    case "running":
      return "working";
    case "waiting":
      return "waiting";
    case "completed":
      return "done";
    case "failed":
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "unfinished";
  }
}
