import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "../gateway/upstream";
import type { AgentTask, ChatTask, RequirementTask } from "./inbox";
import {
  deriveTodoNotificationItems,
  emptyTodoNotificationState,
  reconcileTodoNotifications,
  type TodoNotificationReconcileInput,
} from "./notifications";
import type { GroupChat, GroupChatMember } from "./types";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const PROJ_1 = ProjectId.make("proj-1");
const PROJ_2 = ProjectId.make("proj-2");

function makeMember(
  id: string,
  options: {
    environmentId?: EnvironmentId;
    projectId?: ProjectId;
    name?: string;
    requestId?: string | null;
    runId?: string;
    hasPendingApprovals?: boolean;
    hasPendingUserInput?: boolean;
  } = {},
): GroupChatMember {
  const environmentId = options.environmentId ?? ENV_A;
  const projectId = options.projectId ?? PROJ_1;
  const threadId = ThreadId.make(id);
  const runId = RunId.make(options.runId ?? `run-${id}`);
  const thread = {
    environmentId,
    id: threadId,
    projectId,
    title: options.name ?? id,
    hasPendingApprovals: options.hasPendingApprovals ?? false,
    hasPendingUserInput: options.hasPendingUserInput ?? false,
    pendingUserInputAt: "2026-12-27T01:00:00.000Z",
    updatedAt: "2026-12-27T01:00:00.000Z",
    latestRun: { runId, status: "running", completedAt: null },
    source: {
      pendingRuntimeRequest:
        options.requestId === undefined
          ? null
          : options.requestId === null
            ? null
            : { id: options.requestId },
    },
  } as unknown as EnvironmentThreadShell;

  return {
    key: `${environmentId}:${threadId}`,
    threadRef: { environmentId, threadId },
    name: options.name ?? id,
    tone: 0,
    status: options.hasPendingUserInput
      ? "needs-input"
      : options.hasPendingApprovals
        ? "needs-approval"
        : "idle",
    thread,
  };
}

function makeGroup(id: string, name: string, members: ReadonlyArray<GroupChatMember>): GroupChat {
  return {
    id,
    name,
    group: { id, name },
    members,
    workingCount: 0,
    attentionCount: 0,
    unreadCount: 0,
    lastActivityAt: "2026-12-27T01:00:00.000Z",
  };
}

const DEFAULT_SETTINGS: TodoNotificationReconcileInput["settings"] = {
  notificationMode: "notifications-and-sound",
  notificationCategories: DEFAULT_NOTIFICATION_CATEGORIES,
  notificationTaskbarFlash: true,
  mutedNotificationProjectKeys: [],
};

describe("todo notifications model", () => {
  it("suppresses startup backlog, notifies new unfocused items with exact targets, and deduplicates across restarts", () => {
    const memberA = makeMember("thread-a", {
      name: "Codex",
      hasPendingUserInput: true,
      requestId: "req-old",
    });
    const group = makeGroup("group-1", "Kupa Trio", [memberA]);
    const oldQuestion: ChatTask = {
      key: `${memberA.key}:question`,
      kind: "question",
      chat: memberA,
      group,
      at: "2026-12-27T01:00:00.000Z",
    };

    const initialItems = deriveTodoNotificationItems({
      chatTasks: [oldQuestion],
      requirementTasks: [],
      agentTasks: [],
      untitledLabel: "Untitled thread",
    });

    // Cold start seeds without popping a toast or flashing the taskbar, but tracks the badge count.
    const seeded = reconcileTodoNotifications(emptyTodoNotificationState(), {
      items: initialItems,
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(seeded.toNotify).toEqual([]);
    expect(seeded.badgeCount).toBe(1);
    expect(seeded.flashTaskbar).toBe(false);

    // A genuinely new question arrives while unfocused -> notifies once and flashes taskbar.
    const memberB = makeMember("thread-b", {
      name: "Claude",
      hasPendingUserInput: true,
      requestId: "req-new",
    });
    const groupWithTwo = makeGroup("group-1", "Kupa Trio", [memberA, memberB]);
    const newQuestion: ChatTask = {
      key: `${memberB.key}:question`,
      kind: "question",
      chat: memberB,
      group: groupWithTwo,
      at: "2026-12-27T01:05:00.000Z",
    };
    const nextItems = deriveTodoNotificationItems({
      chatTasks: [oldQuestion, newQuestion],
      requirementTasks: [],
      agentTasks: [],
      untitledLabel: "Untitled thread",
    });

    const arrived = reconcileTodoNotifications(seeded.nextState, {
      items: nextItems,
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(arrived.toNotify).toHaveLength(1);
    expect(arrived.toNotify[0]!).toMatchObject({
      kind: "question",
      sourceLabel: "Claude · Kupa Trio",
      target: {
        kind: "group",
        groupId: "group-1",
        focusMemberKey: memberB.key,
      },
    });
    expect(arrived.badgeCount).toBe(2);
    expect(arrived.flashTaskbar).toBe(true);

    // Simulated app restart with persisted seenEventIds never re-notifies the same events.
    const restarted = reconcileTodoNotifications(
      emptyTodoNotificationState(arrived.nextState.seenEventIds),
      {
        items: nextItems,
        connectedEnvironmentIds: new Set([ENV_A]),
        settledRequirementGroupIds: new Set(["group-1"]),
        settings: DEFAULT_SETTINGS,
        windowFocused: false,
      },
    );
    expect(restarted.toNotify).toEqual([]);
    expect(restarted.flashTaskbar).toBe(false);
    expect(restarted.badgeCount).toBe(2);
  });

  it("notifies coordinated deliverables only when complete and ready, without leaking raw prompt text", () => {
    const memberA = makeMember("thread-a", { environmentId: ENV_A, projectId: PROJ_1 });
    const memberB = makeMember("thread-b", { environmentId: ENV_B, projectId: PROJ_2 });
    const group = makeGroup("group-1", "Release Group", [memberA, memberB]);

    const incompleteReady: RequirementTask = {
      key: "req:group-1:msg-1",
      group,
      canOperate: false,
      requirement: {
        id: "msg-1",
        title: "PRIVATE_BODY_DO_NOT_EXPOSE",
        stage: "ready",
        createdAt: "2026-12-27T01:00:00.000Z",
        parts: [{ memberKey: memberA.key, status: "completed", fileCount: 3, files: ["a.ts"] }],
        copies: [{ environmentId: ENV_A, projectId: PROJ_1, revision: "rev-1" }],
        complete: false,
      },
    };
    const unfinished: RequirementTask = {
      key: "req:group-1:msg-2",
      group,
      canOperate: true,
      requirement: {
        id: "msg-2",
        title: "Failed delivery",
        stage: "unfinished",
        createdAt: "2026-12-27T01:01:00.000Z",
        parts: [{ memberKey: memberA.key, status: "failed", fileCount: 0, files: [] }],
        copies: [
          { environmentId: ENV_A, projectId: PROJ_1, revision: "rev-1" },
          { environmentId: ENV_B, projectId: PROJ_2, revision: "rev-1" },
        ],
        complete: true,
      },
    };
    const completeReady: RequirementTask = {
      key: "req:group-1:msg-3",
      group,
      canOperate: true,
      requirement: {
        id: "msg-3",
        title: "SECRET_PROMPT_CONTENT should never appear in OS toast",
        stage: "ready",
        createdAt: "2026-12-27T01:02:00.000Z",
        parts: [
          { memberKey: memberA.key, status: "completed", fileCount: 2, files: ["a.ts", "b.ts"] },
          { memberKey: memberB.key, status: "completed", fileCount: 1, files: ["c.ts"] },
        ],
        copies: [
          { environmentId: ENV_A, projectId: PROJ_1, revision: "rev-1" },
          { environmentId: ENV_B, projectId: PROJ_2, revision: "rev-2" },
        ],
        complete: true,
      },
    };

    const items = deriveTodoNotificationItems({
      chatTasks: [],
      requirementTasks: [incompleteReady, unfinished, completeReady],
      agentTasks: [],
      untitledLabel: "Untitled thread",
    });

    expect(items).toHaveLength(1);
    expect(items[0]!).toMatchObject({
      kind: "deliverable-ready",
      category: "deliverables",
      sourceLabel: "Release Group",
      fileCount: 3,
      target: { kind: "group", groupId: "group-1", panel: "results" },
    });
    expect(items[0]!.sourceLabel).not.toContain("SECRET_PROMPT_CONTENT");
  });

  it("preserves open alerts when an environment disconnects and closes them only on connected resolution", () => {
    const member = makeMember("thread-a", {
      environmentId: ENV_A,
      projectId: PROJ_1,
      name: "Codex",
      hasPendingApprovals: true,
      requestId: "approval-1",
    });
    const group = makeGroup("group-1", "Kupa Trio", [member]);
    const approval: ChatTask = {
      key: `${member.key}:approval`,
      kind: "approval",
      chat: member,
      group,
      at: "2026-12-27T01:00:00.000Z",
    };

    // Seed empty connected state first.
    const seeded = reconcileTodoNotifications(emptyTodoNotificationState(), {
      items: [],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });

    // Approval arrives -> shown.
    const items = deriveTodoNotificationItems({
      chatTasks: [approval],
      requirementTasks: [],
      agentTasks: [],
      untitledLabel: "Untitled thread",
    });
    const shown = reconcileTodoNotifications(seeded.nextState, {
      items,
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(shown.toNotify).toHaveLength(1);
    expect(shown.badgeCount).toBe(1);

    // Environment goes offline -> item temporarily disappears from snapshot, must NOT close or clear.
    const offline = reconcileTodoNotifications(shown.nextState, {
      items: [],
      connectedEnvironmentIds: new Set(),
      settledRequirementGroupIds: new Set(),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(offline.toCloseTags).toEqual([]);
    expect(offline.badgeCount).toBe(1);

    // Environment reconnects and confirms approval was handled -> closes toast & clears badge.
    const resolved = reconcileTodoNotifications(offline.nextState, {
      items: [],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(resolved.toCloseTags).toEqual([items[0]!.tag]);
    expect(resolved.badgeCount).toBe(0);
    expect(resolved.flashTaskbar).toBe(false);
  });

  it("honors per-project mute, category toggles, and recurring agent blockers after recovery", () => {
    const member = makeMember("thread-a", {
      environmentId: ENV_A,
      projectId: PROJ_1,
      name: "Claude",
      hasPendingApprovals: true,
      requestId: "approval-2",
    });
    const planTask: ChatTask = {
      key: `${member.key}:plan`,
      kind: "plan",
      chat: member,
      group: makeGroup("group-1", "Kupa Trio", [member]),
      at: "2026-12-27T01:00:00.000Z",
    };
    const agentLimit: AgentTask = {
      key: `${ENV_A}:codex:limit`,
      kind: "limit",
      environmentId: ENV_A,
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      name: "Codex",
      remainingPercent: 8,
      resetsAt: "2026-12-27T05:00:00.000Z",
    };

    const items = deriveTodoNotificationItems({
      chatTasks: [planTask],
      requirementTasks: [],
      agentTasks: [agentLimit],
      untitledLabel: "Untitled thread",
    });
    // Plans always route straight to the originating member thread.
    expect(items[0]!.target).toEqual({
      kind: "thread",
      environmentId: ENV_A,
      threadId: member.threadRef.threadId,
    });

    const seeded = reconcileTodoNotifications(emptyTodoNotificationState(), {
      items: [],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });

    // Muted project suppresses the plan alert, while the global agent limit still alerts.
    const mutedPlan = reconcileTodoNotifications(seeded.nextState, {
      items,
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: {
        ...DEFAULT_SETTINGS,
        mutedNotificationProjectKeys: [`${ENV_A}:${PROJ_1}`],
      },
      windowFocused: false,
    });
    expect(mutedPlan.toNotify.map((item) => item.kind)).toEqual(["agent-limit"]);
    expect(mutedPlan.badgeCount).toBe(1);

    // Agent recovers while connected -> closes and resets seen key so a future outage alerts again.
    const recovered = reconcileTodoNotifications(mutedPlan.nextState, {
      items: [],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(recovered.toCloseTags).toEqual([items[1]!.tag]);

    const limitAgain = reconcileTodoNotifications(recovered.nextState, {
      items: [items[1]!],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(["group-1"]),
      settings: DEFAULT_SETTINGS,
      windowFocused: false,
    });
    expect(limitAgain.toNotify.map((item) => item.kind)).toEqual(["agent-limit"]);
  });

  it("routes sound-only mode to playSoundOnly without OS toasts or taskbar flash", () => {
    const member = makeMember("thread-a", {
      name: "Gemini",
      hasPendingApprovals: true,
      requestId: "approval-3",
    });
    const items = deriveTodoNotificationItems({
      chatTasks: [
        {
          key: `${member.key}:approval`,
          kind: "approval",
          chat: member,
          group: null,
          at: "2026-12-27T01:00:00.000Z",
        },
      ],
      requirementTasks: [],
      agentTasks: [],
      untitledLabel: "Untitled thread",
    });
    const seeded = reconcileTodoNotifications(emptyTodoNotificationState(), {
      items: [],
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, notificationMode: "sound" },
      windowFocused: false,
    });
    const arrived = reconcileTodoNotifications(seeded.nextState, {
      items,
      connectedEnvironmentIds: new Set([ENV_A]),
      settledRequirementGroupIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, notificationMode: "sound" },
      windowFocused: false,
    });
    expect(arrived.toNotify).toEqual([]);
    expect(arrived.playSoundOnly).toBe(true);
    expect(arrived.badgeCount).toBe(0);
    expect(arrived.flashTaskbar).toBe(false);
  });
});
