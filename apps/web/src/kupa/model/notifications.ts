import type {
  ClientSettings,
  DesktopNotificationTarget,
  EnvironmentId,
  NotificationMode,
} from "@t3tools/contracts";

import type { AgentTask, ChatTask, RequirementTask } from "./inbox";
import { requirementScopes } from "./requirements";
import { isUntitled } from "./rooms";

export type TodoNotificationCategory = "needsAction" | "blockers" | "deliverables";

export type TodoNotificationKind =
  | "approval"
  | "question"
  | "plan"
  | "paused-queue"
  | "interrupted"
  | "failed"
  | "deliverable-ready"
  | "agent-sign-in"
  | "agent-unavailable"
  | "agent-limit";

export interface TodoNotificationItem {
  readonly tag: string;
  readonly eventId: string;
  readonly kind: TodoNotificationKind;
  readonly category: TodoNotificationCategory;
  readonly urgency: "normal" | "critical";
  /** Privacy-safe display label (member, group, or agent name; never raw message body). */
  readonly sourceLabel: string;
  readonly fileCount?: number;
  readonly remainingPercent?: number | null;
  readonly projectKeys: ReadonlyArray<string>;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly groupId: string | null;
  readonly resetSeenOnResolve: boolean;
  readonly target: DesktopNotificationTarget;
}

export interface ActiveTodoNotification {
  readonly eventId: string;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly resetSeenOnResolve: boolean;
  readonly displayed: boolean;
}

export interface TodoNotificationState {
  readonly seenEventIds: ReadonlyArray<string>;
  readonly activeByTag: Readonly<Record<string, ActiveTodoNotification>>;
  readonly seededEnvironments: ReadonlyArray<EnvironmentId>;
  readonly seededRequirementGroups: ReadonlyArray<string>;
}

export interface TodoNotificationReconcileInput {
  readonly items: ReadonlyArray<TodoNotificationItem>;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly settledRequirementGroupIds: ReadonlySet<string>;
  readonly settings: Pick<
    ClientSettings,
    | "notificationMode"
    | "notificationCategories"
    | "notificationTaskbarFlash"
    | "mutedNotificationProjectKeys"
  >;
  readonly windowFocused: boolean;
}

export interface TodoNotificationPlan {
  readonly nextState: TodoNotificationState;
  readonly toNotify: ReadonlyArray<TodoNotificationItem>;
  readonly toCloseTags: ReadonlyArray<string>;
  /** True only for explicit sound-only mode when no native OS toast is shown. */
  readonly playSoundOnly: boolean;
  readonly badgeCount: number;
  /** True triggers taskbar highlight, false stops it, undefined keeps steady highlight while count > 0. */
  readonly flashTaskbar: boolean | undefined;
}

const MAX_SEEN_TODO_NOTIFICATION_IDS = 500;

export function emptyTodoNotificationState(
  persistedSeenEventIds: ReadonlyArray<string> = [],
): TodoNotificationState {
  return {
    seenEventIds: trimSeenEventIds(persistedSeenEventIds),
    activeByTag: {},
    seededEnvironments: [],
    seededRequirementGroups: [],
  };
}

function trimSeenEventIds(ids: ReadonlyArray<string>): ReadonlyArray<string> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    const id = ids[index];
    if (typeof id !== "string" || id === "" || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
    if (unique.length >= MAX_SEEN_TODO_NOTIFICATION_IDS) break;
  }
  unique.reverse();
  return unique;
}

function desktopNotificationsEnabled(mode: NotificationMode): boolean {
  return mode === "notifications" || mode === "notifications-and-sound";
}

function chatTaskEventId(task: ChatTask): string {
  const { thread } = task.chat;
  if (task.kind === "approval" || task.kind === "question") {
    const ownRequestId =
      (task.kind === "approval" && thread.hasPendingApprovals) ||
      (task.kind === "question" && thread.hasPendingUserInput)
        ? (thread.source.pendingRuntimeRequest?.id ?? null)
        : null;
    const nonce = ownRequestId ?? thread.pendingUserInputAt ?? thread.latestRun?.runId ?? task.at;
    return `chat:${task.chat.key}:${task.kind}:${nonce}`;
  }
  const nonce = thread.latestRun?.runId ?? task.at;
  return `chat:${task.chat.key}:${task.kind}:${nonce}`;
}

export function deriveTodoNotificationItems(input: {
  readonly chatTasks: ReadonlyArray<ChatTask>;
  readonly requirementTasks: ReadonlyArray<RequirementTask>;
  readonly agentTasks: ReadonlyArray<AgentTask>;
  readonly untitledLabel: string;
}): ReadonlyArray<TodoNotificationItem> {
  const items: TodoNotificationItem[] = [];

  for (const task of input.chatTasks) {
    const chatName = isUntitled(task.chat.name) ? input.untitledLabel : task.chat.name;
    const sourceLabel = task.group === null ? chatName : `${chatName} · ${task.group.name}`;
    const category: TodoNotificationCategory =
      task.kind === "approval" || task.kind === "question" || task.kind === "plan"
        ? "needsAction"
        : "blockers";
    const target: DesktopNotificationTarget =
      task.kind === "plan" || task.group === null
        ? {
            kind: "thread",
            environmentId: task.chat.threadRef.environmentId,
            threadId: task.chat.threadRef.threadId,
          }
        : {
            kind: "group",
            groupId: task.group.id,
            ...(task.kind === "question" ? { focusMemberKey: task.chat.key } : {}),
          };
    items.push({
      tag: `todo:chat:${task.key}`,
      eventId: chatTaskEventId(task),
      kind: task.kind,
      category,
      urgency: category === "needsAction" ? "critical" : "normal",
      sourceLabel,
      projectKeys: [`${task.chat.threadRef.environmentId}:${task.chat.thread.projectId}`],
      environmentIds: [task.chat.threadRef.environmentId],
      groupId: task.group?.id ?? null,
      resetSeenOnResolve: false,
      target,
    });
  }

  for (const task of input.requirementTasks) {
    // Only notify when every scope of the tracked group deliverable finished completely.
    if (task.requirement.stage !== "ready" || !task.requirement.complete) continue;
    const scopes =
      task.requirement.copies.length > 0
        ? task.requirement.copies
        : requirementScopes(task.group.members);
    const projectKeys = [
      ...new Set(scopes.map(({ environmentId, projectId }) => `${environmentId}:${projectId}`)),
    ];
    const environmentIds = [...new Set(scopes.map(({ environmentId }) => environmentId))];
    const revisions = task.requirement.copies
      .map(({ environmentId, projectId, revision }) => `${environmentId}:${projectId}:${revision}`)
      .toSorted()
      .join("|");
    const fileCount = task.requirement.parts.reduce((sum, part) => sum + part.fileCount, 0);
    items.push({
      tag: `todo:req:${task.group.id}:${task.requirement.id}`,
      eventId: `req:${task.group.id}:${task.requirement.id}:ready:${revisions}`,
      kind: "deliverable-ready",
      category: "deliverables",
      urgency: "normal",
      sourceLabel: task.group.name,
      fileCount,
      projectKeys,
      environmentIds,
      groupId: task.group.id,
      resetSeenOnResolve: false,
      target: {
        kind: "group",
        groupId: task.group.id,
        panel: "results",
      },
    });
  }

  for (const task of input.agentTasks) {
    const kind: TodoNotificationKind =
      task.kind === "sign-in"
        ? "agent-sign-in"
        : task.kind === "unavailable"
          ? "agent-unavailable"
          : "agent-limit";
    const eventId =
      task.kind === "limit"
        ? `agent:${task.key}:${task.resetsAt ?? "active"}`
        : `agent:${task.key}`;
    items.push({
      tag: `todo:agent:${task.key}`,
      eventId,
      kind,
      category: "blockers",
      urgency: "normal",
      sourceLabel: task.name,
      remainingPercent: task.remainingPercent,
      projectKeys: [],
      environmentIds: [task.environmentId],
      groupId: null,
      resetSeenOnResolve: true,
      target:
        task.kind === "limit"
          ? { kind: "usage" }
          : {
              kind: "agent-settings",
              environmentId: task.environmentId,
              instanceId: task.instanceId,
            },
    });
  }

  return items;
}

function isTodoNotificationAllowed(
  item: Pick<TodoNotificationItem, "category" | "projectKeys">,
  settings: Pick<ClientSettings, "notificationCategories" | "mutedNotificationProjectKeys">,
): boolean {
  if (!settings.notificationCategories[item.category]) return false;
  if (item.projectKeys.length === 0 || settings.mutedNotificationProjectKeys.length === 0) {
    return true;
  }
  const muted = new Set(settings.mutedNotificationProjectKeys);
  return !item.projectKeys.every((key) => muted.has(key));
}

export function reconcileTodoNotifications(
  state: TodoNotificationState,
  input: TodoNotificationReconcileInput,
): TodoNotificationPlan {
  const { notificationMode, notificationTaskbarFlash } = input.settings;
  const desktopEnabled = desktopNotificationsEnabled(notificationMode);
  const soundOnly = notificationMode === "sound";
  const anyEnabled = notificationMode !== "off";

  const seededEnvSet = new Set(state.seededEnvironments);
  const seededGroupSet = new Set(state.seededRequirementGroups);

  const isSourceSeeded = (item: TodoNotificationItem): boolean => {
    if (
      item.environmentIds.length === 0 ||
      !item.environmentIds.every((environmentId) => seededEnvSet.has(environmentId))
    ) {
      return false;
    }
    if (item.kind === "deliverable-ready") {
      return item.groupId !== null && seededGroupSet.has(item.groupId);
    }
    return true;
  };

  const rawByTag = new Map(input.items.map((item) => [item.tag, item]));
  const allowedItems = anyEnabled
    ? input.items.filter((item) => isTodoNotificationAllowed(item, input.settings))
    : [];
  const allowedByTag = new Map(allowedItems.map((item) => [item.tag, item]));

  const seenList = [...state.seenEventIds];
  const seenSet = new Set(seenList);
  const nextActiveByTag: Record<string, ActiveTodoNotification> = {};
  const toNotify: TodoNotificationItem[] = [];
  const toCloseTags: string[] = [];
  let playSoundOnly = false;

  for (const item of allowedItems) {
    const previous = state.activeByTag[item.tag];
    const isFreshEvent = !seenSet.has(item.eventId);
    let displayed = previous?.eventId === item.eventId ? previous.displayed : false;

    if (isFreshEvent) {
      seenSet.add(item.eventId);
      seenList.push(item.eventId);
      if (isSourceSeeded(item) && !input.windowFocused) {
        if (desktopEnabled) {
          toNotify.push(item);
          displayed = true;
        } else if (soundOnly) {
          playSoundOnly = true;
        }
      }
    }

    if (
      previous !== undefined &&
      previous.eventId !== item.eventId &&
      previous.displayed &&
      !displayed
    ) {
      toCloseTags.push(item.tag);
    }

    nextActiveByTag[item.tag] = {
      eventId: item.eventId,
      environmentIds: item.environmentIds,
      resetSeenOnResolve: item.resetSeenOnResolve,
      displayed,
    };
  }

  for (const [tag, previous] of Object.entries(state.activeByTag)) {
    if (allowedByTag.has(tag)) continue;

    // Turning notifications off, switching to sound-only, or muting this category/project
    // closes its OS toast immediately without erasing its seen history.
    if (!anyEnabled || rawByTag.has(tag)) {
      if (previous.displayed) toCloseTags.push(tag);
      continue;
    }

    // Never falsely clear an open notification while one of its environments is disconnected.
    const allConnected =
      previous.environmentIds.length > 0 &&
      previous.environmentIds.every((environmentId) =>
        input.connectedEnvironmentIds.has(environmentId),
      );
    if (!allConnected) {
      nextActiveByTag[tag] = previous;
      continue;
    }

    if (previous.displayed) toCloseTags.push(tag);
    if (previous.resetSeenOnResolve) {
      seenSet.delete(previous.eventId);
      const index = seenList.indexOf(previous.eventId);
      if (index !== -1) seenList.splice(index, 1);
    }
  }

  for (const environmentId of input.connectedEnvironmentIds) {
    seededEnvSet.add(environmentId);
  }
  for (const groupId of input.settledRequirementGroupIds) {
    seededGroupSet.add(groupId);
  }

  const badgeCount = desktopEnabled ? Object.keys(nextActiveByTag).length : 0;
  const hasDisplayedAlert = Object.values(nextActiveByTag).some((entry) => entry.displayed);
  const flashTaskbar =
    !desktopEnabled || !notificationTaskbarFlash || input.windowFocused || badgeCount === 0
      ? false
      : toNotify.length > 0
        ? true
        : hasDisplayedAlert
          ? undefined
          : false;

  return {
    nextState: {
      seenEventIds: trimSeenEventIds(seenList),
      activeByTag: nextActiveByTag,
      seededEnvironments: [...seededEnvSet],
      seededRequirementGroups: [...seededGroupSet],
    },
    toNotify,
    toCloseTags,
    playSoundOnly,
    badgeCount,
    flashTaskbar,
  };
}
