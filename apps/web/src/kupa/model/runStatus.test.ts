import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import { deriveChatTasks } from "./inbox";
import { deriveConversations } from "./rooms";
import { deriveRunOverview } from "./runStatus";

const HERE = EnvironmentId.make("env-here");
const AWAY = EnvironmentId.make("env-away");
const NOW = "2026-12-27T02:00:00.000Z";

type Shell = ReturnType<typeof makeThreadFixture>;

function thread(id: string, environmentId = HERE, over: Partial<Shell> = {}): Shell {
  const base = makeThreadFixture({
    environmentId,
    projectId: ProjectId.make("proj"),
    id: ThreadId.make(id),
    title: id,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return { ...base, ...over };
}

const running = (base: Shell): Shell => ({
  ...base,
  runtime: {
    status: "running",
    activeRunId: RunId.make(`run-${base.id}`),
    activityStartedAt: NOW,
  } as Shell["runtime"],
});

const ended = (base: Shell, status: string, stopRequested = false): Shell => ({
  ...base,
  lastVisitedAt: "2026-12-27T01:00:00.000Z",
  latestRun: {
    runId: RunId.make(`run-${base.id}`),
    status,
    requestedAt: "2026-12-27T01:30:00.000Z",
    startedAt: "2026-12-27T01:30:00.000Z",
    completedAt: NOW,
  } as Shell["latestRun"],
  source: { ...base.source, latestRunStopRequested: stopRequested } as Shell["source"],
});

const overviewOf = (threads: ReadonlyArray<Shell>) =>
  deriveRunOverview([], threads, {
    environmentIds: [HERE, AWAY],
    connectedEnvironmentIds: [HERE],
  });

describe("run overview", () => {
  it("counts a snoozed chat that is still at work", () => {
    const snoozed = running(
      thread("snoozed", HERE, { snoozedUntil: "2027-01-01T00:00:00.000Z" } as Partial<Shell>),
    );
    expect(overviewOf([snoozed]).running.map(({ chat }) => chat.name)).toEqual(["snoozed"]);
  });

  it("says a server out of reach is unknown instead of showing its last known work", () => {
    const { running: rows, unknownEnvironmentIds } = overviewOf([running(thread("far", AWAY))]);
    expect(rows).toEqual([]);
    expect(unknownEnvironmentIds).toEqual([AWAY]);
  });

  it("lists work a restart cut off, and not work the user stopped", () => {
    const cut = ended(thread("cut"), "interrupted");
    const stopped = ended(thread("stopped"), "interrupted", true);
    expect(overviewOf([cut, stopped]).unfinished.map(({ chat }) => chat.name)).toEqual(["cut"]);
    const conversations = deriveConversations([], [cut, stopped], {
      connectedEnvironmentIds: [HERE],
      delegatedUnderParent: new Set(),
      now: NOW,
    });
    expect(deriveChatTasks(conversations).map(({ kind, chat }) => [kind, chat.name])).toEqual([
      ["interrupted", "cut"],
    ]);
  });
});
