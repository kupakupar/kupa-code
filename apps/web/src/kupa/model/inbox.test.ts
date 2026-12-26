import {
  EnvironmentId,
  type KupaRequirement,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import {
  countActionableTodos,
  deriveActionableRequirements,
  deriveAwayDigest,
  deriveChatTasks,
  filterAwayDigest,
  heldQueueCandidateKeys,
} from "./inbox";
import { deriveConversations, deriveGroupChats } from "./rooms";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const PROJECT_A = ProjectId.make("proj-a");
const PROJECT_B = ProjectId.make("proj-b");
const NOW = "2026-12-27T02:00:00.000Z";

function makeRequirement(
  id: string,
  title: string,
  status: KupaRequirement["status"],
  runs: ReadonlyArray<KupaRequirement["deliveries"][number]["status"]>,
  threadId = "thread-1",
): KupaRequirement {
  return {
    id,
    title,
    status,
    revision: `${id}-rev-1`,
    createdAt: "2026-12-27T01:00:00.000Z",
    updatedAt: "2026-12-27T01:05:00.000Z",
    deliveries: runs.map((run, index) => ({
      threadId: ThreadId.make(index === 0 ? threadId : `${threadId}-${index}`),
      messageId: MessageId.make(`gm_${id}.${index}`),
      runId: null,
      status: run,
      held: false,
      files: [],
      fileCount: 0,
    })),
  };
}

describe("inbox model", () => {
  it("lists paused queues as actionable while excluding purely running work", () => {
    const runningBase = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-running"),
      title: "Claude",
      group: { id: "group-1", name: "Core" },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-running"),
        providerInstanceId: "claudeAgent" as never,
        providerName: "Claude",
        lastError: null,
        updatedAt: NOW,
      },
    });
    const runningThread = {
      ...runningBase,
      source: { ...runningBase.source, handoffBlocked: true as const },
    };
    const heldBase = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-held"),
      title: "Codex",
      group: { id: "group-1", name: "Core" },
      latestRun: {
        runId: RunId.make("run-stopped"),
        status: "interrupted",
        requestedAt: "2026-12-27T01:00:00.000Z",
        startedAt: "2026-12-27T01:00:01.000Z",
        completedAt: "2026-12-27T01:05:00.000Z",
        assistantMessageId: null,
      },
      runtime: {
        status: "interrupted",
        activeRunId: null,
        providerInstanceId: "codex" as never,
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-27T01:05:00.000Z",
      },
    });
    const heldThread = {
      ...heldBase,
      source: { ...heldBase.source, handoffBlocked: true as const },
    };
    const groups = deriveGroupChats([runningThread, heldThread], [ENV_A]);
    const conversations = deriveConversations(groups, [runningThread, heldThread], {
      connectedEnvironmentIds: [ENV_A],
      delegatedUnderParent: new Set(),
      now: NOW,
    });

    const candidates = heldQueueCandidateKeys(conversations);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toContain("thread-held");

    const tasks = deriveChatTasks(conversations, new Set(candidates));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.kind).toBe("paused-queue");
    expect(tasks[0]?.chat.name).toBe("Codex");
  });

  it("never deduplicates identical requirement ids across different groups", () => {
    const sharedId = "11111111-1111-4111-8111-111111111111";
    const t1 = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-g1"),
      title: "Codex",
      group: { id: "group-a", name: "Group A" },
    });
    const t2 = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-g2"),
      title: "Claude",
      group: { id: "group-b", name: "Group B" },
    });
    const groups = deriveGroupChats([t1, t2], [ENV_A]);
    const reqTasks = deriveActionableRequirements(
      groups,
      [
        [
          {
            scope: { environmentId: ENV_A, projectId: PROJECT_A },
            requirements: [
              makeRequirement(sharedId, "Ship fix", "open", ["completed"], "thread-g1"),
            ],
          },
        ],
        [
          {
            scope: { environmentId: ENV_A, projectId: PROJECT_A },
            requirements: [
              makeRequirement(sharedId, "Ship fix", "open", ["completed"], "thread-g2"),
            ],
          },
        ],
      ],
      () => true,
    );

    expect(reqTasks).toHaveLength(2);
    expect(new Set(reqTasks.map((task) => task.key))).toEqual(
      new Set([`req:group-a:${sharedId}`, `req:group-b:${sharedId}`]),
    );
  });

  it("keeps both a member's new question and an older tracked requirement visible", () => {
    const reqId = "22222222-2222-4222-8222-222222222222";
    const askingThread = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-ask"),
      title: "Claude",
      group: { id: "group-1", name: "Core" },
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-12-27T01:55:00.000Z",
    });
    const groups = deriveGroupChats([askingThread], [ENV_A]);
    const conversations = deriveConversations(groups, [askingThread], {
      connectedEnvironmentIds: [ENV_A],
      delegatedUnderParent: new Set(),
      now: NOW,
    });

    const chatTasks = deriveChatTasks(conversations);
    const requirementTasks = deriveActionableRequirements(
      groups,
      [
        [
          {
            scope: { environmentId: ENV_A, projectId: PROJECT_A },
            requirements: [
              makeRequirement(reqId, "Old tracked task", "open", ["completed"], "thread-ask"),
            ],
          },
        ],
      ],
      () => true,
    );

    expect(chatTasks).toHaveLength(1);
    expect(chatTasks[0]?.kind).toBe("question");
    expect(requirementTasks).toHaveLength(1);
    expect(requirementTasks[0]?.requirement.stage).toBe("ready");
    expect(countActionableTodos({ chatTasks, requirementTasks, agentTasks: [] })).toBe(2);
  });

  it("blocks cross-environment acceptance when one scope is offline, outdated, or read-only", () => {
    const reqId = "33333333-3333-4333-8333-333333333333";
    const memberA = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-a"),
      title: "Codex",
      group: { id: "group-cross", name: "Cross Env" },
    });
    const memberB = makeThreadFixture({
      environmentId: ENV_B,
      projectId: PROJECT_B,
      id: ThreadId.make("thread-b"),
      title: "Claude",
      group: { id: "group-cross", name: "Cross Env" },
    });
    const groups = deriveGroupChats([memberA, memberB], [ENV_A, ENV_B]);

    // Env B outdated / unreachable -> requirements: null -> stage becomes unknown (not actionable).
    const partial = deriveActionableRequirements(
      groups,
      [
        [
          {
            scope: { environmentId: ENV_A, projectId: PROJECT_A },
            requirements: [makeRequirement(reqId, "Cross task", "open", ["completed"], "thread-a")],
          },
          {
            scope: { environmentId: ENV_B, projectId: PROJECT_B },
            requirements: null,
          },
        ],
      ],
      () => true,
    );
    expect(partial).toEqual([]);

    // Both scopes read, but Env B is read-only -> visible as ready yet cannot operate.
    const partialPerms = deriveActionableRequirements(
      groups,
      [
        [
          {
            scope: { environmentId: ENV_A, projectId: PROJECT_A },
            requirements: [makeRequirement(reqId, "Cross task", "open", ["completed"], "thread-a")],
          },
          {
            scope: { environmentId: ENV_B, projectId: PROJECT_B },
            requirements: [makeRequirement(reqId, "Cross task", "open", ["completed"], "thread-b")],
          },
        ],
      ],
      ({ environmentId }) => environmentId === ENV_A,
    );
    expect(partialPerms).toHaveLength(1);
    expect(partialPerms[0]?.canOperate).toBe(false);
  });

  it("deduplicates unseen failed chats out of the away digest while keeping finished items", () => {
    const failedThread = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-fail"),
      title: "Codex",
      lastVisitedAt: "2026-12-27T01:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-fail"),
        status: "failed",
        requestedAt: "2026-12-27T01:10:00.000Z",
        startedAt: "2026-12-27T01:10:01.000Z",
        completedAt: "2026-12-27T01:20:00.000Z",
        assistantMessageId: null,
      },
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "codex" as never,
        providerName: "Codex",
        lastError: "Timed out",
        updatedAt: "2026-12-27T01:20:00.000Z",
      },
    });
    const finishedThread = makeThreadFixture({
      environmentId: ENV_A,
      projectId: PROJECT_A,
      id: ThreadId.make("thread-ok"),
      title: "Claude",
      lastVisitedAt: "2026-12-27T01:00:00.000Z",
      latestRun: {
        runId: RunId.make("run-ok"),
        status: "completed",
        requestedAt: "2026-12-27T01:10:00.000Z",
        startedAt: "2026-12-27T01:10:01.000Z",
        completedAt: "2026-12-27T01:25:00.000Z",
        assistantMessageId: null,
      },
    });
    const conversations = deriveConversations([], [failedThread, finishedThread], {
      connectedEnvironmentIds: [ENV_A],
      delegatedUnderParent: new Set(),
      now: NOW,
    });
    const chatTasks = deriveChatTasks(conversations);
    expect(chatTasks).toHaveLength(1);
    expect(chatTasks[0]?.kind).toBe("failed");

    const digest = deriveAwayDigest(conversations, {
      since: "2026-12-27T01:05:00.000Z",
      until: "2026-12-27T01:50:00.000Z",
    });
    const filtered = filterAwayDigest(digest, chatTasks);
    expect(filtered?.failed).toEqual([]);
    expect(filtered?.finished).toHaveLength(1);
    expect(filtered?.finished[0]?.chat.name).toBe("Claude");
  });
});
