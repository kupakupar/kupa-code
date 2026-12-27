import {
  DesktopSystemNotificationRequestSchema,
  DesktopSystemNotificationResultSchema,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DesktopAssets from "../../app/DesktopAssets.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import {
  CLOSE_SYSTEM_NOTIFICATION_CHANNEL,
  SHOW_SYSTEM_NOTIFICATION_CHANNEL,
  SYSTEM_NOTIFICATION_CLICK_CHANNEL,
} from "../channels.ts";

export interface SystemNotificationInstance {
  on(event: "click" | "show", listener: () => void): unknown;
  on(
    event: "close",
    listener: (details?: { readonly reason?: string | undefined }) => void,
  ): unknown;
  on(event: "failed", listener: (event: unknown, error: string) => void): unknown;
  removeAllListeners(event?: "click" | "close"): unknown;
  show(): void;
  close(): void;
}

export interface SystemNotificationFactory {
  readonly isSupported: () => boolean;
  readonly create: (options: Electron.NotificationConstructorOptions) => SystemNotificationInstance;
}

const defaultSystemNotificationFactory: SystemNotificationFactory = {
  isSupported: () => Electron.Notification.isSupported(),
  create: (options) => new Electron.Notification(options),
};

/** Electron reports `show` or `failed` right away; this only bounds a system that reports neither. */
const SHOW_REPORT_TIMEOUT = "3 seconds";

const CloseTagSchema = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

export const installSystemNotifications = Effect.fn("desktop.ipc.installSystemNotifications")(
  function* (factory: SystemNotificationFactory = defaultSystemNotificationFactory) {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const app = yield* ElectronApp.ElectronApp;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const assetsOption = yield* Effect.serviceOption(DesktopAssets.DesktopAssets);
    const stateOption = yield* Effect.serviceOption(DesktopState.DesktopState);
    const platform = yield* HostProcess.Platform;
    const iconPaths = Option.isSome(assetsOption) ? yield* assetsOption.value.iconPaths : undefined;
    const icon =
      platform !== "darwin" && iconPaths !== undefined
        ? Option.getOrUndefined(iconPaths.png)
        : undefined;
    const active = new Map<string, SystemNotificationInstance>();
    const context = yield* Effect.context<never>();
    const runReveal = Effect.runForkWith(context);
    const runLog = Effect.runSyncWith(context);

    const closeOne = (tag: string) => {
      const existing = active.get(tag);
      if (existing === undefined) return;
      active.delete(tag);
      try {
        existing.removeAllListeners("click");
        existing.removeAllListeners("close");
        existing.close();
      } catch (error) {
        runLog(Effect.logWarning("Could not close system notification", error));
      }
    };

    const closeAll = () => {
      for (const tag of active.keys()) {
        closeOne(tag);
      }
    };

    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SHOW_SYSTEM_NOTIFICATION_CHANNEL,
        payload: DesktopSystemNotificationRequestSchema,
        result: DesktopSystemNotificationResultSchema,
        handler: (request) =>
          Effect.callback<{ readonly shown: boolean }>((resume) => {
            const report = (shown: boolean) => resume(Effect.succeed({ shown }));
            if (!factory.isSupported()) {
              report(false);
              return;
            }
            closeOne(request.tag);
            const options: Electron.NotificationConstructorOptions = {
              title: request.title,
              body: request.body,
              silent: request.silent,
              ...(icon === undefined ? {} : { icon }),
              ...(platform === "linux" && request.urgency !== undefined
                ? { urgency: request.urgency }
                : {}),
              ...(platform === "win32" ? { timeoutType: "default" as const } : {}),
            };
            try {
              const notification = factory.create(options);
              active.set(request.tag, notification);
              notification.on("show", () => report(true));
              notification.on("failed", (_event, error) => {
                if (active.get(request.tag) === notification) {
                  active.delete(request.tag);
                }
                runLog(Effect.logWarning("Could not show system notification", error));
                report(false);
              });
              notification.on("close", (details) => {
                // Timing out only moves it to the Windows notification center, where it must
                // still answer a click and still be removed once it is dealt with.
                if (details?.reason === "timedOut") return;
                if (active.get(request.tag) === notification) {
                  active.delete(request.tag);
                }
              });
              notification.on("click", () => {
                if (active.get(request.tag) === notification) {
                  active.delete(request.tag);
                }
                runReveal(
                  Effect.gen(function* () {
                    if (
                      Option.isSome(stateOption) &&
                      (yield* Ref.get(stateOption.value.quitting))
                    ) {
                      return;
                    }
                    const main = yield* electronWindow.currentMainOrFirst;
                    if (Option.isNone(main) || main.value.isDestroyed()) return;
                    if (platform === "win32" && typeof main.value.flashFrame === "function") {
                      main.value.flashFrame(false);
                    }
                    yield* electronWindow.reveal(main.value);
                    if (!main.value.isDestroyed()) {
                      main.value.webContents.send(
                        SYSTEM_NOTIFICATION_CLICK_CHANNEL,
                        request.target,
                      );
                    }
                  }).pipe(Effect.ignore),
                );
              });
              notification.show();
            } catch (error) {
              active.delete(request.tag);
              runLog(Effect.logWarning("Could not show system notification", error));
              report(false);
            }
          }).pipe(
            Effect.timeoutOrElse({
              duration: SHOW_REPORT_TIMEOUT,
              orElse: () => Effect.succeed({ shown: false }),
            }),
          ),
      }),
    );

    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: CLOSE_SYSTEM_NOTIFICATION_CHANNEL,
        payload: CloseTagSchema,
        result: Schema.Void,
        handler: (tag) => Effect.sync(() => closeOne(tag)),
      }),
    );

    // Use `will-quit` (not `before-quit`) so cancelling a quit dialog or choosing
    // "Minimize and keep running" never wipes open Windows notifications.
    yield* app.on("will-quit", closeAll);
    yield* Effect.addFinalizer(() => Effect.sync(closeAll));
  },
);
