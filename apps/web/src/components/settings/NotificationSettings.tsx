import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_NOTIFICATION_CATEGORIES, type NotificationCategories } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BellOffIcon } from "lucide-react";
import { useState } from "react";

import { isWindowsPlatform } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const categories = useScopedSettings((settings) => settings.notificationCategories);
  const taskbarFlash = useScopedSettings((settings) => settings.notificationTaskbarFlash);
  const mutedProjectKeys = useScopedSettings((settings) => settings.mutedNotificationProjectKeys);
  const updateSettings = useUpdateScopedSettings();
  const projects = useProjects();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const hasNativeDesktopNotifications = window.desktopBridge?.showSystemNotification !== undefined;
  const isWindowsDesktop =
    hasNativeDesktopNotifications &&
    (window.desktopBridge?.getClientPlatform() === "win32" ||
      isWindowsPlatform(navigator.platform));
  const needsBrowserPermission =
    !hasNativeDesktopNotifications &&
    hasDesktopNotifications(mode) &&
    typeof Notification !== "undefined" &&
    Notification.permission !== "granted";

  const requestBrowserPermission = async (): Promise<boolean> => {
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setPermissionMessage(
        gt`Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.`,
      );
      return false;
    }
    setRequesting(true);
    const permission = await settlePromise(() => Notification.requestPermission());
    setRequesting(false);
    if (permission._tag === "Failure") {
      setPermissionMessage(
        gt`Notifications are unavailable in this browser. Sound only is still available.`,
      );
      return false;
    }
    if (permission.value !== "granted") {
      setPermissionMessage(
        gt`Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.`,
      );
      return false;
    }
    setPermissionMessage(null);
    return true;
  };

  const updateCategory = (key: keyof NotificationCategories, checked: boolean) => {
    updateSettings({
      notificationCategories: {
        ...DEFAULT_NOTIFICATION_CATEGORIES,
        ...categories,
        [key]: checked,
      },
    });
  };

  const projectNamesByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );

  const unmuteProject = (key: string) => {
    updateSettings({
      mutedNotificationProjectKeys: mutedProjectKeys.filter((entry) => entry !== key),
    });
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("thread-notifications")}
        description={
          permissionMessage ??
          (hasNativeDesktopNotifications
            ? gt`Native system alerts for items waiting on you while Kupa Code is running. Sound follows your system notification and Do Not Disturb settings.`
            : needsBrowserPermission
              ? gt`Browser notification permission is not granted yet. Allow notifications below or use the desktop app.`
              : gt`System alerts for items waiting on you while Kupa Code is open.`)
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {needsBrowserPermission ? (
              <Button
                size="sm"
                variant="outline"
                disabled={requesting}
                onClick={() => void requestBrowserPermission()}
              >
                <T>Allow in browser</T>
              </Button>
            ) : null}
            <Select
              value={mode}
              disabled={requesting}
              onValueChange={async (value) => {
                if (
                  value !== "off" &&
                  value !== "notifications" &&
                  value !== "sound" &&
                  value !== "notifications-and-sound"
                )
                  return;
                setPermissionMessage(null);
                if (hasNotificationSound(value) && !hasNativeDesktopNotifications) {
                  unlockNotificationAudio();
                } else if (value === "sound") {
                  unlockNotificationAudio();
                }
                if (hasDesktopNotifications(value) && !hasNativeDesktopNotifications) {
                  const granted = await requestBrowserPermission();
                  if (!granted) return;
                }
                updateSettings({ notificationMode: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`Thread notifications`}
              >
                <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} hideIndicator value={value}>
                    {m(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        }
      />

      <SettingsRow
        {...searchableSetting("notification-category-needs-action")}
        description={<T>Alert when an agent asks a question, needs approval, or submits a plan.</T>}
        control={
          <Switch
            checked={categories.needsAction}
            onCheckedChange={(checked) => updateCategory("needsAction", checked)}
            aria-label={gt`Approvals, questions, and plans`}
          />
        }
      />

      <SettingsRow
        {...searchableSetting("notification-category-blockers")}
        description={
          <T>
            Alert when work fails, a queue pauses, or an agent needs sign-in or nears a usage limit.
          </T>
        }
        control={
          <Switch
            checked={categories.blockers}
            onCheckedChange={(checked) => updateCategory("blockers", checked)}
            aria-label={gt`Blockers and limits`}
          />
        }
      />

      <SettingsRow
        {...searchableSetting("notification-category-deliverables")}
        description={
          <T>Send one alert when a tracked group result finishes across every member.</T>
        }
        control={
          <Switch
            checked={categories.deliverables}
            onCheckedChange={(checked) => updateCategory("deliverables", checked)}
            aria-label={gt`Tracked results ready to accept`}
          />
        }
      />

      <SettingsRow
        {...searchableSetting("notification-category-completions")}
        description={
          <T>
            Alert when a single chat finishes replying. Individual replies in a group chat never
            alert.
          </T>
        }
        control={
          <Switch
            checked={categories.completions}
            onCheckedChange={(checked) => updateCategory("completions", checked)}
            aria-label={gt`Direct chat replies`}
          />
        }
      />

      {isWindowsDesktop ? (
        <SettingsRow
          {...searchableSetting("notification-taskbar-flash")}
          description={
            <T>
              Highlight the taskbar icon when something needs you while the window is in the
              background. Stops when you return or handle it.
            </T>
          }
          control={
            <Switch
              checked={taskbarFlash}
              onCheckedChange={(checked) => updateSettings({ notificationTaskbarFlash: checked })}
              aria-label={gt`Taskbar highlight`}
            />
          }
        />
      ) : null}

      <SettingsRow
        {...searchableSetting("muted-notification-projects")}
        description={
          mutedProjectKeys.length === 0 ? (
            <T>
              Mute individual projects from the Projects list to keep their background alerts quiet.
            </T>
          ) : (
            <T>Muted projects still appear in To do, without desktop alerts or taskbar flashes.</T>
          )
        }
      >
        {mutedProjectKeys.length === 0 ? null : (
          <ul aria-label={gt`Muted projects`} className="flex flex-wrap gap-1.5 pt-2">
            {mutedProjectKeys.map((key) => {
              const label =
                projectNamesByKey.get(key) ?? (key.split(":").slice(1).join(":") || key);
              return (
                <li
                  key={key}
                  className="flex items-center gap-1.5 rounded-md border bg-muted/40 py-0.5 ps-2 pe-1 text-xs"
                >
                  <BellOffIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                  <span className="max-w-48 truncate font-medium">{label}</span>
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => unmuteProject(key)}
                    aria-label={gt`Unmute notifications for ${{ name: label }}`}
                  >
                    <T>Unmute</T>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </SettingsRow>
    </>
  );
}
