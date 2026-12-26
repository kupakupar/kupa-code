import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_NOTIFICATION_BADGE_CHANNEL } from "../channels.ts";

const NotificationBadge = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
  image: Schema.NullOr(
    Schema.String.check(
      Schema.isMaxLength(16_384),
      Schema.isPattern(/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i),
    ),
  ),
  flash: Schema.optionalKey(Schema.Boolean),
  persistentCount: Schema.optionalKey(Schema.Boolean),
});

function setWindowsTaskbarFlash(platform: NodeJS.Platform, flash: boolean): void {
  if (platform !== "win32") return;
  try {
    for (const window of Electron.BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && typeof window.flashFrame === "function") {
        window.flashFrame(flash);
      }
    }
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not update taskbar flash", error));
  }
}

function applyNotificationBadge(
  platform: NodeJS.Platform,
  { count, image, flash, persistentCount }: typeof NotificationBadge.Type,
): void {
  try {
    const focused = Boolean(Electron.BrowserWindow.getFocusedWindow());
    if (focused && persistentCount !== true) count = 0;
    if (platform === "win32") {
      const overlay = count > 0 && image ? Electron.nativeImage.createFromDataURL(image) : null;
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.setOverlayIcon(
            overlay?.isEmpty() ? null : overlay,
            count > 0 ? `${count} items waiting on you` : "",
          );
          if (typeof window.flashFrame === "function") {
            if (count === 0 || focused || flash === false) {
              window.flashFrame(false);
            } else if (flash === true) {
              window.flashFrame(true);
            }
          }
        }
      }
    } else if (platform === "darwin" || platform === "linux") {
      Electron.app.setBadgeCount(count);
    }
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not update notification badge", error));
  }
}

export const installNotificationBadge = Effect.fn("desktop.ipc.installNotificationBadge")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const app = yield* ElectronApp.ElectronApp;
    const stateOption = yield* Effect.serviceOption(DesktopState.DesktopState);
    const platform = yield* HostProcess.Platform;
    let persistentCount = false;

    const clearAll = () => {
      persistentCount = false;
      applyNotificationBadge(platform, { count: 0, image: null, flash: false });
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
      }
    };

    const onBeforeQuit = () => {
      // Persistent todo badges stay intact if the user cancels quit or minimizes to keep running.
      if (!persistentCount) {
        clearAll();
        return;
      }
      if (Option.isSome(stateOption) && Ref.getUnsafe(stateOption.value.quitting)) {
        clearAll();
      }
    };

    const onWindowFocus = () => {
      // Returning to the window always stops taskbar flashing; persistent todo badges only clear
      // once the server confirms the waiting items are resolved.
      setWindowsTaskbarFlash(platform, false);
      if (!persistentCount) clearAll();
    };

    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SET_NOTIFICATION_BADGE_CHANNEL,
        payload: NotificationBadge,
        result: Schema.Void,
        handler: (badge) =>
          Effect.sync(() => {
            persistentCount = badge.persistentCount === true;
            if (!persistentCount && badge.count > 0 && Electron.BrowserWindow.getFocusedWindow()) {
              clearAll();
            } else {
              applyNotificationBadge(platform, badge);
            }
          }),
      }),
    );
    yield* app.on("browser-window-focus", onWindowFocus);
    yield* app.on("before-quit", onBeforeQuit);
    yield* app.on("will-quit", clearAll);
    yield* Effect.addFinalizer(() => Effect.sync(clearAll));
  },
);
