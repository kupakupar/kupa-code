import type { KupaThreadRule } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ruleGroups } from "./rules";

const rule = (path: string, change: Partial<KupaThreadRule> = {}): KupaThreadRule => ({
  scope: "global",
  origin: "native",
  path,
  exists: true,
  modifiedAt: "2026-12-26T00:00:00.000Z",
  status: "unknown",
  reportedAt: null,
  ...change,
});

describe("ruleGroups", () => {
  it("keeps a deleted file the session had loaded, and only names the ones never there", () => {
    const [group] = ruleGroups([
      rule("C:\\home\\.codex\\AGENTS.override.md", { exists: false }),
      rule("C:\\home\\.codex\\AGENTS.md", { exists: false, status: "pendingRestart" }),
    ]);
    expect(group?.folder).toBe("C:\\home\\.codex");
    expect(group?.files.map(({ name, presence }) => [name, presence])).toEqual([
      ["AGENTS.md", "deleted"],
    ]);
    expect(group?.missing).toEqual(["AGENTS.override.md"]);
  });

  it("tells the folder the agent reads from the one the user keeps", () => {
    const groups = ruleGroups([
      rule("/home/.kupa/profile/config/rules/a.md"),
      rule("/home/.kupa/profile/GEMINI.md", { exists: null }),
      rule("/home/.gemini/GEMINI.md", { origin: "source" }),
      rule("/work/.agents/rules/style.md", { scope: "project" }),
      rule("/work/AGENTS.md", { scope: "project", status: "loaded" }),
    ]);
    expect(
      groups.map(({ kind, folder, files }) => [kind, folder, files.map(({ name }) => name)]),
    ).toEqual([
      ["project", "/work", [".agents/rules/style.md", "AGENTS.md"]],
      ["global", "/home/.kupa/profile", ["config/rules/a.md", "GEMINI.md"]],
      ["source", "/home/.gemini", ["GEMINI.md"]],
    ]);
    expect(groups[1]?.files[1]?.presence).toBe("unreadable");
  });
});
