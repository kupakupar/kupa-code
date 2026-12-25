import type { OrchestrationV2Run } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { handoffStage } from "./handoff";

const run = (ordinal: number, more: Partial<Record<keyof OrchestrationV2Run, unknown>>) =>
  ({
    id: `run-${ordinal}`,
    ordinal,
    startedAt: "started",
    ...more,
  }) as unknown as OrchestrationV2Run;
const stage = (...runs: ReadonlyArray<OrchestrationV2Run>) => handoffStage(runs, run(1, {}).id);

describe("a message one member hands to another", () => {
  it("is only received until its run is known to have started", () => {
    expect(handoffStage([], null)).toBe("received");
    expect(stage(run(1, { status: "queued", startedAt: null }))).toBe("received");
    expect(stage(run(1, { status: "running" }))).toBe("working");
  });

  it("follows the runs that picked the work up again, in any order", () => {
    const stopped = run(1, { status: "interrupted" });
    const failed = run(2, { status: "failed", restartContinuationOfRunId: "run-1" });
    const finished = run(4, { status: "completed", manualContinuationOfRunId: "run-2" });
    expect(stage(stopped, run(3, { status: "completed" }))).toBe("unfinished");
    expect(stage(stopped, failed)).toBe("unfinished");
    expect(stage(finished, failed, stopped)).toBe("done");
  });

  it("ignores a continuation that was taken back before it started", () => {
    const failed = run(1, { status: "failed" });
    const withdrawn = run(2, {
      status: "cancelled",
      startedAt: null,
      manualContinuationOfRunId: "run-1",
    });
    expect(stage(failed, withdrawn)).toBe("unfinished");
    expect(stage(run(1, { status: "completed" }), withdrawn)).toBe("done");
  });
});
