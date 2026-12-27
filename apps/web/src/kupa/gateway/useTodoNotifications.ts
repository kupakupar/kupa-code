import type { DesktopNotificationTarget } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { getClientSettings, useClientSettings } from "~/hooks/useSettings";
import { isWindowsPlatform } from "~/lib/utils";
import { revealThreadPopout } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  hashNotificationTag,
  noteGroupResultAlert,
  playNotificationSound,
  setActionableDesktopNotificationsOwned,
  setNotificationBadge,
  showDesktopNotification,
  unlockNotificationAudio,
} from "~/threadNotifications";
import {
  deriveTodoNotificationItems,
  emptyTodoNotificationState,
  reconcileTodoNotifications,
  type TodoNotificationItem,
  type TodoNotificationState,
} from "../model/notifications";
import { focusGroupQuestion, showGroupPanel } from "./chatStore";
import { useActionableInbox } from "./useInbox";

const SEEN_STORAGE_KEY = "kupa:todo-notifications:v1";

function readSeenEventIds(): ReadonlyArray<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function writeSeenEventIds(ids: ReadonlyArray<string>) {
  try {
    localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage quota failures must never interrupt notifications.
  }
}

function isWindowCurrentlyFocused(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

function navigateToNotificationTarget(router: AnyRouter, target: DesktopNotificationTarget) {
  switch (target.kind) {
    case "group": {
      if (target.panel === "results") {
        showGroupPanel(target.groupId, "results");
      } else if (target.focusMemberKey !== undefined) {
        focusGroupQuestion(target.groupId, target.focusMemberKey);
      }
      void router.navigate({ to: "/groups", search: { group: target.groupId } });
      return;
    }
    case "thread": {
      const ref = { environmentId: target.environmentId, threadId: target.threadId };
      if (revealThreadPopout(ref)) return;
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(ref),
      });
      return;
    }
    case "usage": {
      void router.navigate({ to: "/usage" });
      return;
    }
    case "agent-settings": {
      void router.navigate({
        to: "/settings/providers",
        search: { environmentId: target.environmentId, instanceId: target.instanceId },
      });
      return;
    }
    case "notification-settings": {
      void router.navigate({ to: "/settings/general" });
      return;
    }
  }
}

/**
 * Single-source notification bridge driven directly by `useActionableInbox()`.
 * Uses Electron main-process native OS toasts on desktop so Windows Notification Center,
 * Windows Focus Assist / DND sound rules, and taskbar highlight all stay in sync with
 * real server-confirmed todo state.
 */
export function useTodoNotifications(router: AnyRouter) {
  const gt = useGT();
  const { connectedIds, chatTasks, requirements, agentTasks } = useActionableInbox();
  const notificationMode = useClientSettings((settings) => settings.notificationMode);
  const notificationCategories = useClientSettings((settings) => settings.notificationCategories);
  const notificationTaskbarFlash = useClientSettings(
    (settings) => settings.notificationTaskbarFlash,
  );
  const mutedNotificationProjectKeys = useClientSettings(
    (settings) => settings.mutedNotificationProjectKeys,
  );

  const [windowFocused, setWindowFocused] = useState(isWindowCurrentlyFocused);
  const stateRef = useRef<TodoNotificationState | null>(null);
  const browserNotificationsRef = useRef(new Map<string, Notification>());
  const browserSequenceRef = useRef(0);
  const lastBadgeRef = useRef<{ count: number; flash: boolean | undefined } | null>(null);
  const lastSeenSerializedRef = useRef<string>("");

  const formatCopy = (item: TodoNotificationItem): { title: string; body: string } => {
    switch (item.kind) {
      case "approval":
        return { title: gt`Approval needed`, body: item.sourceLabel };
      case "question":
        return { title: gt`Question for you`, body: item.sourceLabel };
      case "plan":
        return { title: gt`Plan ready to review`, body: item.sourceLabel };
      case "paused-queue":
        return { title: gt`Queued messages paused`, body: item.sourceLabel };
      case "interrupted":
        return { title: gt`Cut off before it finished`, body: item.sourceLabel };
      case "failed":
        return { title: gt`Work failed`, body: item.sourceLabel };
      case "deliverable-ready": {
        const files = item.fileCount ?? 0;
        const body =
          files > 0
            ? `${item.sourceLabel} · ${gt`${plural(
                { count: files },
                {
                  one: part`${{ count: files }} changed file`,
                  other: part`${{ count: files }} changed files`,
                },
              )}`}`
            : item.sourceLabel;
        return { title: gt`Result ready to accept`, body };
      }
      case "agent-sign-in":
        return { title: gt`Agent sign-in needed`, body: item.sourceLabel };
      case "agent-unavailable":
        return { title: gt`Agent could not start`, body: item.sourceLabel };
      case "agent-limit":
        return {
          title: gt`Usage limit nearly reached`,
          body: gt`${{ name: item.sourceLabel }} · ${{ remaining: item.remainingPercent ?? 0 }}% left`,
        };
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to external window focus, desktop click IPC, and owns the OS badge while mounted.
  useEffect(() => {
    setActionableDesktopNotificationsOwned(true);
    const syncFocus = () => setWindowFocused(isWindowCurrentlyFocused());
    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", syncFocus);
    document.addEventListener("visibilitychange", syncFocus);
    const unsubscribeClick = window.desktopBridge?.onSystemNotificationClick?.((target) => {
      navigateToNotificationTarget(router, target);
    });
    return () => {
      setActionableDesktopNotificationsOwned(false);
      window.removeEventListener("focus", syncFocus);
      window.removeEventListener("blur", syncFocus);
      document.removeEventListener("visibilitychange", syncFocus);
      unsubscribeClick?.();
      for (const notification of browserNotificationsRef.current.values()) {
        notification.close();
      }
      browserNotificationsRef.current.clear();
      setNotificationBadge(0, { flash: false, persistentCount: false });
    };
  }, [router]);

  const items = deriveTodoNotificationItems({
    chatTasks,
    requirementTasks: requirements.items,
    agentTasks,
    untitledLabel: gt`Untitled thread`,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes derived todo items with external OS notifications, taskbar badge/flash, and localStorage deduplication.
  useEffect(() => {
    const currentState = stateRef.current ?? emptyTodoNotificationState(readSeenEventIds());
    const plan = reconcileTodoNotifications(currentState, {
      items,
      connectedEnvironmentIds: new Set(connectedIds),
      settledRequirementGroupIds: requirements.settledGroupIds,
      settings: {
        notificationMode,
        notificationCategories,
        notificationTaskbarFlash,
        mutedNotificationProjectKeys,
      },
      windowFocused,
    });
    stateRef.current = plan.nextState;

    const seenSerialized = JSON.stringify(plan.nextState.seenEventIds);
    if (seenSerialized !== lastSeenSerializedRef.current) {
      lastSeenSerializedRef.current = seenSerialized;
      writeSeenEventIds(plan.nextState.seenEventIds);
    }

    const desktopBridge = window.desktopBridge;
    for (const tag of plan.toCloseTags) {
      void desktopBridge?.closeSystemNotification?.(tag).catch(() => undefined);
      const fallback = browserNotificationsRef.current.get(tag);
      if (fallback !== undefined) {
        fallback.close();
        browserNotificationsRef.current.delete(tag);
      }
    }

    const soundEnabled = hasNotificationSound(notificationMode);
    if (plan.toNotify.length > 0 && hasDesktopNotifications(notificationMode)) {
      for (const item of plan.toNotify) {
        if (item.kind === "deliverable-ready" && item.groupId !== null) {
          noteGroupResultAlert(item.groupId);
        }
      }
      if (desktopBridge?.showSystemNotification !== undefined) {
        for (const item of plan.toNotify) {
          const { title, body } = formatCopy(item);
          // Native OS notification handles sound under Windows Focus Assist / DND settings.
          void showDesktopNotification({
            tag: item.tag,
            title,
            body,
            silent: !soundEnabled,
            urgency: item.urgency,
            target: item.target,
          });
        }
      } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        const windows = isWindowsPlatform(navigator.platform);
        for (const item of plan.toNotify) {
          const { title, body } = formatCopy(item);
          browserNotificationsRef.current.get(item.tag)?.close();
          try {
            const hash = hashNotificationTag(item.tag);
            const notification = new Notification(title, {
              body,
              tag: windows ? `${hash}-${(browserSequenceRef.current += 1)}` : hash,
              silent: true,
            });
            browserNotificationsRef.current.set(item.tag, notification);
            notification.addEventListener("close", () => {
              if (browserNotificationsRef.current.get(item.tag) === notification) {
                browserNotificationsRef.current.delete(item.tag);
              }
            });
            notification.addEventListener("click", () => {
              notification.close();
              window.focus();
              navigateToNotificationTarget(router, item.target);
            });
          } catch {
            // Some browsers expose Notification but reject presentation.
          }
        }
        if (soundEnabled) {
          unlockNotificationAudio();
          void playNotificationSound("input", () =>
            hasNotificationSound(getClientSettings().notificationMode),
          );
        }
      }
    } else if (plan.playSoundOnly) {
      unlockNotificationAudio();
      void playNotificationSound("input", () => getClientSettings().notificationMode === "sound");
    }

    const prevBadge = lastBadgeRef.current;
    if (
      prevBadge === null ||
      prevBadge.count !== plan.badgeCount ||
      (plan.flashTaskbar !== undefined && prevBadge.flash !== plan.flashTaskbar) ||
      plan.flashTaskbar === true
    ) {
      lastBadgeRef.current = { count: plan.badgeCount, flash: plan.flashTaskbar };
      setNotificationBadge(plan.badgeCount, {
        persistentCount: true,
        ...(plan.flashTaskbar === undefined ? {} : { flash: plan.flashTaskbar }),
      });
    }
  });
}
