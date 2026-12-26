import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { makeThreadFixture } from "~/test-fixtures";
import { render } from "../../../test/render";
import type { RequirementTask } from "../model/inbox";
import { deriveGroupChats } from "../model/rooms";
import { type InboxPanelData, InboxPanelView } from "./InboxPanel";

const ENV_A = EnvironmentId.make("env-a");
const PROJECT_A = ProjectId.make("proj-a");

function makeFixture(overrides: Partial<InboxPanelData> = {}) {
  const planThread = makeThreadFixture({
    environmentId: ENV_A,
    projectId: PROJECT_A,
    id: ThreadId.make("thread-plan"),
    title: "Gemini",
    group: { id: "group-1", name: "Core Workbench" },
    interactionMode: "plan",
    hasActionableProposedPlan: true,
    updatedAt: "2026-12-27T01:55:00.000Z",
  });
  const heldThread = makeThreadFixture({
    environmentId: ENV_A,
    projectId: PROJECT_A,
    id: ThreadId.make("thread-held"),
    title: "Codex",
    group: { id: "group-1", name: "Core Workbench" },
    updatedAt: "2026-12-27T01:54:00.000Z",
  });
  const failedThread = makeThreadFixture({
    environmentId: ENV_A,
    projectId: PROJECT_A,
    id: ThreadId.make("thread-fail"),
    title: "Claude",
    group: { id: "group-1", name: "Core Workbench" },
    lastVisitedAt: "2026-12-27T01:00:00.000Z",
    latestRun: {
      runId: RunId.make("run-fail"),
      status: "failed",
      requestedAt: "2026-12-27T01:40:00.000Z",
      startedAt: "2026-12-27T01:40:01.000Z",
      completedAt: "2026-12-27T01:50:00.000Z",
      assistantMessageId: null,
    },
    runtime: {
      status: "failed",
      activeRunId: null,
      providerInstanceId: "claudeAgent" as never,
      providerName: "Claude",
      lastError: "Connection lost",
      updatedAt: "2026-12-27T01:50:00.000Z",
    },
  });

  const group = deriveGroupChats([planThread, heldThread, failedThread], [ENV_A])[0]!;
  const planMember = group.members.find((m) => m.threadRef.threadId === "thread-plan")!;
  const heldMember = group.members.find((m) => m.threadRef.threadId === "thread-held")!;
  const failedMember = group.members.find((m) => m.threadRef.threadId === "thread-fail")!;

  const reqTask: RequirementTask = {
    key: "req:group-1:req-1",
    group,
    canOperate: true,
    requirement: {
      id: "req-1",
      title: "Fix queue retry",
      stage: "ready",
      createdAt: "2026-12-27T01:45:00.000Z",
      parts: [],
      copies: [{ environmentId: ENV_A, projectId: PROJECT_A, revision: "rev-1" }],
      complete: true,
    },
  };

  const spies = {
    onOpenChatThread: vi.fn(),
    onOpenGroup: vi.fn(),
    onOpenAgentTask: vi.fn(),
    onDismissAway: vi.fn(),
    resumePausedQueue: vi.fn(async () => true),
    dismissFailedTask: vi.fn(),
    acceptRequirement: vi.fn(async () => true),
    removeRequirement: vi.fn(async () => true),
  };

  const inbox: InboxPanelData = {
    chatTasks: [
      {
        key: `${planMember.key}:plan`,
        kind: "plan",
        chat: planMember,
        group,
        at: "2026-12-27T01:55:00.000Z",
      },
      {
        key: `${heldMember.key}:paused-queue`,
        kind: "paused-queue",
        chat: heldMember,
        group,
        at: "2026-12-27T01:54:00.000Z",
      },
      {
        key: `${failedMember.key}:failed`,
        kind: "failed",
        chat: failedMember,
        group,
        at: "2026-12-27T01:50:00.000Z",
      },
    ],
    requirementTasks: [reqTask],
    incompleteRequirements: 0,
    agentTasks: [],
    actionableCount: 4,
    digest: null,
    canOperateChat: () => true,
    resumePausedQueue: spies.resumePausedQueue,
    dismissFailedTask: spies.dismissFailedTask,
    acceptRequirement: spies.acceptRequirement,
    removeRequirement: spies.removeRequirement,
    ...overrides,
  };

  return { inbox, spies, reqTask };
}

describe("InboxPanelView", () => {
  it("navigates on row click without mutating and executes explicit buttons and overflow menu actions", async () => {
    const { inbox, spies } = makeFixture();
    await using screen = await render(
      <div style={{ width: 320, height: 600 }} className="flex flex-col">
        <InboxPanelView
          inbox={inbox}
          onOpenChatThread={spies.onOpenChatThread}
          onOpenGroup={spies.onOpenGroup}
          onOpenAgentTask={spies.onOpenAgentTask}
          onDismissAway={spies.onDismissAway}
        />
      </div>,
    );

    // Header count pill matches actionableCount.
    await expect.element(screen.getByText("4", { exact: true })).toBeVisible();

    // Clicking plan row opens the originating member threadRef directly without mutating.
    await screen.getByRole("button", { name: /^Gemini .*Has a plan for you to approve/ }).click();
    expect(spies.onOpenChatThread).toHaveBeenCalledTimes(1);
    expect(spies.onOpenChatThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadRef: expect.objectContaining({ threadId: "thread-plan" }),
      }),
    );

    // Clicking requirement row opens Results panel without accepting.
    await screen.getByRole("button", { name: /Fix queue retry/ }).click();
    expect(spies.onOpenGroup).toHaveBeenCalledWith("group-1", "results");
    expect(spies.acceptRequirement).not.toHaveBeenCalled();

    // Failed row includes member name once, without duplicating "Claude · Claude ...".
    await expect.element(screen.getByText("Claude ran into a problem")).toBeVisible();

    // Explicit text buttons run state mutations.
    await screen.getByRole("button", { name: "Accept", exact: true }).click();
    expect(spies.acceptRequirement).toHaveBeenCalledTimes(1);

    await screen.getByRole("button", { name: "Continue", exact: true }).click();
    expect(spies.resumePausedQueue).toHaveBeenCalledTimes(1);

    await screen.getByRole("button", { name: "Dismiss", exact: true }).click();
    expect(spies.dismissFailedTask).toHaveBeenCalledTimes(1);

    // Overflow "..." menu exposes secondary actions such as Stop tracking.
    const moreButtons = screen.getByRole("button", { name: "More actions" });
    await moreButtons.nth(3).click();
    await page.getByRole("menuitem", { name: "Stop tracking" }).click();
    expect(spies.removeRequirement).toHaveBeenCalledTimes(1);
  });

  it("disables Accept and Continue when read-only and reports incomplete servers without inflating count", async () => {
    const base = makeFixture();
    const { inbox, spies } = makeFixture({
      canOperateChat: () => false,
      incompleteRequirements: 1,
      requirementTasks: [{ ...base.reqTask, canOperate: false }],
    });

    await using screen = await render(
      <div style={{ width: 320, height: 600 }} className="flex flex-col">
        <InboxPanelView
          inbox={inbox}
          onOpenChatThread={spies.onOpenChatThread}
          onOpenGroup={spies.onOpenGroup}
          onOpenAgentTask={spies.onOpenAgentTask}
          onDismissAway={spies.onDismissAway}
        />
      </div>,
    );

    await expect
      .element(screen.getByRole("button", { name: "Accept", exact: true }))
      .toBeDisabled();
    await expect
      .element(screen.getByRole("button", { name: "Continue", exact: true }))
      .toBeDisabled();
    await expect
      .element(
        screen.getByText(
          "Some servers are offline or need an update, so results from those groups cannot be accepted yet.",
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByText("4", { exact: true })).toBeVisible();
  });
});
