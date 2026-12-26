import { describe, expect, it } from "vite-plus/test";

import { pauseOutcome } from "./agentPrograms";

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
});
