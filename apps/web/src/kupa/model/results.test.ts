import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import { deriveGroupResults, placeFile } from "./results";
import { deriveGroupChats } from "./rooms";
import type { GroupTimelineItem } from "./types";

const environmentId = EnvironmentId.make("local");
const at = "2026-01-01T00:00:00.000Z";

const group = deriveGroupChats(
  ["Claude", "Codex"].map((title, index) => {
    const thread = makeThreadFixture({
      environmentId,
      id: ThreadId.make(`thread-${index}`),
      title,
      group: { id: "group-1", name: "Launch" },
    });
    return {
      ...thread,
      latestRun: {
        runId: RunId.make(`run-${index}-latest`),
        status: "completed" as const,
        requestedAt: at,
        startedAt: at,
        completedAt: at,
        assistantMessageId: null,
      },
    };
  }),
  [environmentId],
)[0]!;

const edited = (member: number, run: string, ...changedFiles: string[]): GroupTimelineItem => ({
  kind: "activity",
  id: `${member}-${run}`,
  createdAt: at,
  memberKey: group.members[member]!.key,
  entries: [
    {
      id: `${member}-${run}`,
      createdAt: at,
      runId: RunId.make(`run-${member}-${run}`),
      label: "Edited",
      tone: "tool",
      changedFiles,
    },
  ],
});

describe("placeFile", () => {
  it("gives one Windows file one key, however an agent spells it", () => {
    const folder = "C:\\work\\app";
    const keys = [
      "src/a.ts",
      "./src/a.ts",
      "src\\lib\\..\\a.ts",
      "C:/work/app/src/a.ts",
      "c:\\Work\\app\\src\\a.ts",
    ].map((path) => placeFile(path, folder).key);
    expect(new Set(keys).size).toBe(1);
  });

  it("does not take a file beside the folder for one inside it", () => {
    for (const path of ["/work/app-old/a.ts", "../outside.ts", "/work/app/../outside.ts"]) {
      expect(placeFile(path, "/work/app")).toMatchObject({ inside: false });
    }
  });
});

describe("contested files", () => {
  const results = (items: ReadonlyArray<GroupTimelineItem>, folders = ["/work", "/work"]) =>
    deriveGroupResults(group, items, (member) => folders[group.members.indexOf(member)]);

  it("are the ones two members changed in their latest runs", () => {
    const { contested, files } = results([
      edited(0, "latest", "shared.ts", "own.ts"),
      edited(1, "latest", "/work/shared.ts"),
    ]);
    expect(contested.map(({ path }) => path)).toEqual(["shared.ts"]);
    expect(files).toHaveLength(2);
  });

  it("leave out earlier runs and separate worktrees", () => {
    expect(
      results([edited(0, "earlier", "shared.ts"), edited(1, "latest", "shared.ts")]).contested,
    ).toEqual([]);
    expect(
      results(
        [edited(0, "latest", "shared.ts"), edited(1, "latest", "shared.ts")],
        ["/work", "/other"],
      ).contested,
    ).toEqual([]);
  });
});
