import {
  EnvironmentId,
  type KupaRequirement,
  type KupaRequirementDelivery,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import { mergeRequirements, requirementTitle } from "./requirements";
import { deriveGroupChats } from "./rooms";

const environmentId = EnvironmentId.make("local");
const group = deriveGroupChats(
  [0, 1].map((index) =>
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(`thread-${index}`),
      title: `Member ${index}`,
      group: { id: "group-1", name: "Launch" },
    }),
  ),
  [environmentId],
)[0]!;
const scope = (projectId: string) => ({ environmentId, projectId: ProjectId.make(projectId) });

const requirement = (
  status: KupaRequirement["status"],
  runs: ReadonlyArray<KupaRequirementDelivery["status"]>,
  firstThread = 0,
): KupaRequirement => ({
  id: "7841bdad-21d1-49e9-a40c-8224ad5932a4",
  title: "Fix the queue",
  status,
  revision: "7841bdad-21d1-49e9-a40c-8224ad5932a5",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deliveries: runs.map((run, index) => ({
    threadId: ThreadId.make(`thread-${firstThread + index}`),
    messageId: MessageId.make(`message-${index}`),
    runId: null,
    status: run,
    held: false,
    files: [],
    fileCount: 0,
  })),
});

const stage = (...requirements: ReadonlyArray<KupaRequirement>) =>
  mergeRequirements(
    group,
    requirements.map((entry, index) => ({ scope: scope(`p${index}`), requirements: [entry] })),
  )[0]?.stage;

describe("mergeRequirements", () => {
  it("asks for the user before anything else, and never accepts work by itself", () => {
    expect(stage(requirement("open", ["running", "waiting"]))).toBe("waiting");
    expect(stage(requirement("open", ["completed", "running"]))).toBe("working");
    expect(stage(requirement("open", ["completed", "queued"]))).toBe("working");
    expect(stage(requirement("open", ["queued", null]))).toBe("queued");
    expect(stage(requirement("open", ["completed", "failed"]))).toBe("unfinished");
    expect(stage(requirement("open", ["completed", "cancelled"]))).toBe("unfinished");
    expect(stage(requirement("open", ["completed", "completed"]))).toBe("ready");
  });

  it("shows a message sent across projects once, and accepted only when every project says so", () => {
    const [first, second] = [
      requirement("accepted", ["completed"]),
      requirement("open", ["completed"], 1),
    ];
    const merged = mergeRequirements(group, [
      { scope: scope("p1"), requirements: [first] },
      { scope: scope("p2"), requirements: [second] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ stage: "ready", copies: [{}, {}], parts: [{}, {}] });
  });

  it("does not call work accepted or ready while one server cannot be read", () => {
    const stageWithUnread = (entry: KupaRequirement) =>
      mergeRequirements(group, [
        { scope: scope("p1"), requirements: [entry] },
        { scope: scope("p2"), requirements: null },
      ])[0];
    expect(stageWithUnread(requirement("accepted", ["completed"]))).toMatchObject({
      stage: "unknown",
      complete: false,
    });
    expect(stageWithUnread(requirement("open", ["completed"]))?.stage).toBe("unknown");
    expect(stageWithUnread(requirement("open", ["waiting"]))?.stage).toBe("waiting");
  });

  it("does not take a thread with the same id on another server for the member", () => {
    const elsewhere = { ...scope("p1"), environmentId: EnvironmentId.make("other") };
    const merged = mergeRequirements(group, [
      { scope: elsewhere, requirements: [requirement("open", ["completed"])] },
    ]);
    expect(merged[0]?.parts).toEqual([]);
  });

  it("marks requirements incomplete when an expected cross-environment scope is missing or outdated", () => {
    const scopeA = { environmentId: EnvironmentId.make("env-a"), projectId: ProjectId.make("p1") };
    const scopeB = { environmentId: EnvironmentId.make("env-b"), projectId: ProjectId.make("p2") };
    const merged = mergeRequirements(
      group,
      [{ scope: scopeA, requirements: [requirement("open", ["completed"])] }],
      [scopeA, scopeB],
    );
    expect(merged[0]).toMatchObject({
      stage: "unknown",
      complete: false,
    });

    const acceptedMissingScope = mergeRequirements(
      group,
      [{ scope: scopeA, requirements: [requirement("accepted", ["completed"])] }],
      [scopeA, scopeB],
    );
    expect(acceptedMissingScope[0]).toMatchObject({
      stage: "unknown",
      complete: false,
    });
  });

  it("keeps cached stale scopes visible read-only while marking complete false and stage unknown", () => {
    const scopeA = { environmentId: EnvironmentId.make("env-a"), projectId: ProjectId.make("p1") };
    const scopeB = { environmentId: EnvironmentId.make("env-b"), projectId: ProjectId.make("p2") };
    const merged = mergeRequirements(
      group,
      [
        { scope: scopeA, requirements: [requirement("open", ["completed"])], fresh: true },
        { scope: scopeB, requirements: [requirement("open", ["completed"], 1)], fresh: false },
      ],
      [scopeA, scopeB],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      stage: "unknown",
      complete: false,
      copies: [{}, {}],
    });
  });

  it("never marks an empty scope list as complete", () => {
    expect(mergeRequirements(group, [])).toEqual([]);
  });
});

it("keeps a title the server accepts from any message", () => {
  const title = requirementTitle(`  Fix\n\tthe\u0007 queue ${"x".repeat(200)}`);
  expect(title.startsWith("Fix the queue")).toBe(true);
  expect(title.length).toBeLessThanOrEqual(160);
  expect(title).not.toMatch(/\p{Cc}/u);
});
