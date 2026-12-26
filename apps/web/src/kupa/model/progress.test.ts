import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { WorkLogEntry } from "../gateway/upstream";
import { workProgress } from "./progress";
import type { GroupTimelineItem } from "./types";

const at = (minute: number) => `2026-12-27T10:${String(minute).padStart(2, "0")}:00.000Z`;

function step(
  id: string,
  minute: number,
  item: Partial<OrchestrationV2TurnItem> & { type: OrchestrationV2TurnItem["type"] },
  status: WorkLogEntry["toolLifecycleStatus"] = "completed",
): WorkLogEntry {
  return {
    id,
    createdAt: at(minute),
    label: id,
    tone: item.type === "reasoning" ? "thinking" : "tool",
    itemType: item.type,
    toolLifecycleStatus: status,
    structuredPayload: {
      completedAt: status === "completed" ? DateTime.makeUnsafe(at(minute + 1)) : null,
      ...item,
    } as OrchestrationV2TurnItem,
  } as WorkLogEntry;
}

const command = (id: string, minute: number, input: string, status?: "inProgress") =>
  step(id, minute, { type: "command_execution", input }, status);

const activity = (entries: WorkLogEntry[], memberKey = "codex"): GroupTimelineItem => ({
  kind: "activity",
  id: entries[0]!.id,
  createdAt: entries[0]!.createdAt,
  memberKey,
  entries,
});

const reply = (id: string, minute: number, text: string): GroupTimelineItem => ({
  kind: "reply",
  id,
  createdAt: at(minute),
  memberKey: "codex",
  itemId: undefined,
  text,
  streaming: false,
  isProgress: true,
  attachments: [],
});

const titleOf = (entry: WorkLogEntry) =>
  entry.structuredPayload?.type === "command_execution" ? entry.structuredPayload.input : entry.id;
const read = (items: GroupTimelineItem[]) => workProgress(items, "codex", at(10), titleOf);

describe("workProgress", () => {
  it("reports only this member's current run", () => {
    const { done, said, lastAt } = read([
      reply("old", 5, "last run"),
      activity([command("old-test", 6, "npm test")]),
      activity([command("other", 12, "npm test")], "claude"),
    ]);
    expect({ done, said, lastAt }).toEqual({ done: [], said: null, lastAt: null });

    const starting = workProgress([reply("old", 5, "last run")], "codex", null, titleOf);
    expect({ said: starting.said, lastAt: starting.lastAt }).toEqual({ said: null, lastAt: null });
  });

  it("shows the running step, the newest words and finished work, newest first", () => {
    const progress = read([
      reply("said", 11, "Reviewing the change"),
      activity([
        command("status", 12, "git status"),
        step("a.ts", 13, { type: "file_change" }),
        step("b.ts", 14, { type: "file_change" }),
        command("test-1", 15, "npm test"),
        command("test-2", 17, "npm test"),
        command("push", 20, "git push", "inProgress"),
      ]),
    ]);
    expect(progress.now).toMatchObject({ kind: "step", entry: { id: "push" }, since: at(20) });
    expect(progress.said?.id).toBe("said");
    expect(progress.done.map(({ entries }) => entries.map(({ id }) => id))).toEqual([
      ["test-1", "test-2"],
      ["a.ts", "b.ts"],
    ]);
    expect(progress.looked).toBe(true);
    expect(progress.lastAt).toBe(at(20));
  });

  it("keeps a failure apart from the same step that worked", () => {
    const run = (id: string, minute: number, exitCode: number) =>
      step(id, minute, { type: "command_execution", input: "npm test", exitCode });
    const { done } = read([activity([run("bad", 11, 1), run("good", 13, 0), run("again", 15, 0)])]);
    expect(done.map(({ entries }) => entries.map(({ id }) => id))).toEqual([
      ["good", "again"],
      ["bad"],
    ]);
  });

  it("says that it thinks, and never what", () => {
    const { now, done, said } = read([
      activity([step("secret plan", 12, { type: "reasoning" }, "inProgress")]),
    ]);
    expect(now).toEqual({ kind: "thinking" });
    expect({ done, said }).toEqual({ done: [], said: null });
  });
});
