import type { DesktopAgentJobs } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { liveAgentPrograms, pauseOutcome } from "./agentPrograms";

const stopped = { agent: "codex", phase: "stopped", count: 2 } as const;

describe("pause outcome", () => {
  it("calls it stopped only when every program was seen to end", () => {
    const clean = { groups: [stopped], incomplete: false, preparedContinuations: 1 };
    expect(pauseOutcome(clean)).toMatchObject({ verified: true, resumable: 1 });
    expect(pauseOutcome(null).verified).toBe(false);
    expect(pauseOutcome({ ...clean, incomplete: true }).verified).toBe(false);
    expect(pauseOutcome({ ...clean, groups: [] }).verified).toBe(false);
    expect(pauseOutcome({ groups: [stopped], incomplete: false }).verified).toBe(false);
    const unsure = { agent: "acp", phase: "unverified", count: 1 } as const;
    expect(pauseOutcome({ ...clean, groups: [stopped, unsure] }).verified).toBe(false);
  });

  it("counts only what this pause stopped, not everything that ended since launch", () => {
    const before = liveAgentPrograms({ groups: [{ agent: "codex", phase: "running", count: 2 }] });
    const pausedWith = (groups: DesktopAgentJobs["groups"]) =>
      pauseOutcome({ groups, incomplete: false, preparedContinuations: 0 }, before).programs;
    const history = [
      { agent: "codex", phase: "stopped", count: 57 },
      { agent: "acp", phase: "stopped", count: 4 },
    ] as const;
    expect(pausedWith(history)).toMatchObject([{ agent: "codex", stopped: 2, unverified: 0 }]);
    const unsure = { agent: "codex", phase: "unverified", count: 1 } as const;
    expect(pausedWith([...history, unsure])).toMatchObject([
      { agent: "codex", stopped: 1, unverified: 1 },
    ]);
  });
});
