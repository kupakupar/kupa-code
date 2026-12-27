import * as HostProcess from "@t3tools/shared/HostProcess";
import { it } from "@effect/vitest";
import type * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect, vi } from "vite-plus/test";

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
import {
  installSystemNotifications,
  type SystemNotificationFactory,
  type SystemNotificationInstance,
} from "./systemNotifications.ts";

type NotificationEvent = "click" | "close" | "show" | "failed";

class FakeNotification implements SystemNotificationInstance {
  readonly options: Electron.NotificationConstructorOptions;
  readonly listeners = new Map<NotificationEvent, Array<(...args: Array<any>) => void>>();
  readonly show = vi.fn(() =>
    this.options.body === "refused" ? this.emit("failed", {}, "disabled") : this.emit("show"),
  );
  readonly close = vi.fn(() => this.emit("close"));

  constructor(options: Electron.NotificationConstructorOptions) {
    this.options = options;
  }

  emit(event: NotificationEvent, ...args: ReadonlyArray<unknown>) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }

  on(event: NotificationEvent, listener: (...args: Array<any>) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  removeAllListeners(event?: "click" | "close") {
    if (event === undefined) this.listeners.clear();
    else this.listeners.delete(event);
    return this;
  }
}

function makeHarness(platform: NodeJS.Platform = "win32", supported = true) {
  const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
  const appListeners = new Map<string, Array<() => void>>();
  const created: FakeNotification[] = [];
  const flashFrame = vi.fn();
  const send = vi.fn();
  const reveal = vi.fn((_window: Electron.BrowserWindow) => Effect.void);

  const mainWindow = {
    isDestroyed: () => false,
    flashFrame,
    webContents: { send },
  } as unknown as Electron.BrowserWindow;

  const factory: SystemNotificationFactory = {
    isSupported: () => supported,
    create: (options) => {
      const instance = new FakeNotification(options);
      created.push(instance);
      return instance;
    },
  };

  const electronAppLayer = Layer.succeed(
    ElectronApp.ElectronApp,
    ElectronApp.ElectronApp.of({
      on: (event: string, listener: (...args: readonly unknown[]) => void) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            appListeners.set(event, [...(appListeners.get(event) ?? []), listener as () => void]);
          }),
          () =>
            Effect.sync(() => {
              appListeners.set(
                event,
                (appListeners.get(event) ?? []).filter((entry) => entry !== listener),
              );
            }),
        ),
    } as unknown as ElectronApp.ElectronApp["Service"]),
  );

  const electronWindowLayer = Layer.succeed(
    ElectronWindow.ElectronWindow,
    ElectronWindow.ElectronWindow.of({
      currentMainOrFirst: Effect.succeedSome(mainWindow),
      reveal: (window: Electron.BrowserWindow) => reveal(window),
    } as unknown as ElectronWindow.ElectronWindow["Service"]),
  );

  const assetsLayer = Layer.succeed(
    DesktopAssets.DesktopAssets,
    DesktopAssets.DesktopAssets.of({
      iconPaths: Effect.succeed({
        ico: Option.none(),
        icns: Option.none(),
        png: Option.some("/fake/kupa-1024.png"),
      }),
      resolveResourcePath: () => Effect.succeedNone,
    }),
  );

  const ipcLayer = DesktopIpc.layerTest({
    handle: (channel, handler) => {
      handlers.set(channel, handler);
    },
    removeHandler: (channel) => {
      handlers.delete(channel);
    },
    on: vi.fn(),
    removeAllListeners: vi.fn(),
  });

  return {
    handlers,
    appListeners,
    created,
    flashFrame,
    send,
    reveal,
    factory,
    layers: Layer.mergeAll(
      Layer.succeed(HostProcess.Platform, platform),
      electronAppLayer,
      electronWindowLayer,
      assetsLayer,
      ipcLayer,
    ),
  };
}

it.effect(
  "shows native Windows toast without stealing focus, forwards click target, replaces same tag, and closes on resolve/quit",
  () =>
    Effect.gen(function* () {
      const harness = makeHarness("win32", true);
      const event = { sender: { id: 1 } };

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* installSystemNotifications(harness.factory);
          const show = harness.handlers.get(SHOW_SYSTEM_NOTIFICATION_CHANNEL)!;
          const close = harness.handlers.get(CLOSE_SYSTEM_NOTIFICATION_CHANNEL)!;

          // Invalid payloads are rejected by schema validation.
          yield* Effect.promise(() =>
            expect(
              show(event, {
                tag: "",
                title: "x",
                body: "",
                silent: true,
                target: { kind: "usage" },
              }),
            ).rejects.toBeDefined(),
          );

          // Showing a toast passes silent cleanly (so OS Focus Assist governs sound) and never reveals window.
          const firstResult = yield* Effect.promise(() =>
            Promise.resolve(
              show(event, {
                tag: "todo:chat:env:thread:question",
                title: "Question for you",
                body: "Codex · Kupa Group",
                silent: false,
                target: {
                  kind: "group",
                  groupId: "group-1",
                  focusMemberKey: "env:thread",
                },
              }),
            ),
          );
          expect(firstResult).toEqual({ shown: true });
          expect(harness.created).toHaveLength(1);
          expect(harness.created[0]!.options).toMatchObject({
            title: "Question for you",
            body: "Codex · Kupa Group",
            silent: false,
            icon: "/fake/kupa-1024.png",
            timeoutType: "default",
          });
          expect(harness.created[0]!.show).toHaveBeenCalledTimes(1);
          expect(harness.reveal).not.toHaveBeenCalled();

          // Reusing the same tag closes the prior notification cleanly before showing the replacement.
          yield* Effect.promise(() =>
            Promise.resolve(
              show(event, {
                tag: "todo:chat:env:thread:question",
                title: "Question for you",
                body: "Codex · Kupa Group",
                silent: true,
                target: {
                  kind: "group",
                  groupId: "group-1",
                  focusMemberKey: "env:thread",
                },
              }),
            ),
          );
          expect(harness.created[0]!.close).toHaveBeenCalledTimes(1);
          expect(harness.created).toHaveLength(2);
          expect(harness.created[1]!.options.silent).toBe(true);

          // Clicking the toast reveals the window, stops taskbar flash, and sends exact deep-link target.
          harness.created[1]!.emit("click");
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1)),
          );
          expect(harness.flashFrame).toHaveBeenCalledWith(false);
          expect(harness.reveal).toHaveBeenCalledTimes(1);
          expect(harness.send).toHaveBeenCalledWith(SYSTEM_NOTIFICATION_CLICK_CHANNEL, {
            kind: "group",
            groupId: "group-1",
            focusMemberKey: "env:thread",
          });

          // A toast that timed out sits in the notification center until its item is dealt with.
          yield* Effect.promise(() =>
            Promise.resolve(
              show(event, {
                tag: "todo:req:group-1:req-1",
                title: "Result ready to accept",
                body: "Kupa Group",
                silent: true,
                target: { kind: "group", groupId: "group-1", panel: "results" },
              }),
            ),
          );
          harness.created[2]!.emit("close", { reason: "timedOut" });
          yield* Effect.promise(() => Promise.resolve(close(event, "todo:req:group-1:req-1")));
          expect(harness.created[2]!.close).toHaveBeenCalledTimes(1);

          // Another active notification survives cancellable before-quit and closes on will-quit.
          yield* Effect.promise(() =>
            Promise.resolve(
              show(event, {
                tag: "todo:agent:env:codex:limit",
                title: "Usage limit nearly reached",
                body: "Codex",
                silent: true,
                target: { kind: "usage" },
              }),
            ),
          );
          for (const listener of harness.appListeners.get("before-quit") ?? []) {
            listener();
          }
          expect(harness.created[3]!.close).not.toHaveBeenCalled();
          for (const listener of harness.appListeners.get("will-quit") ?? []) {
            listener();
          }
          expect(harness.created[3]!.close).toHaveBeenCalledTimes(1);
        }),
      ).pipe(Effect.provide(harness.layers));

      expect(harness.handlers.size).toBe(0);
    }),
);

it.effect("ignores toast clicks once desktop shutdown has started", () =>
  Effect.gen(function* () {
    const harness = makeHarness("win32", true);
    const event = { sender: { id: 1 } };

    yield* Effect.scoped(
      Effect.gen(function* () {
        const state = yield* DesktopState.DesktopState;
        yield* installSystemNotifications(harness.factory);
        const show = harness.handlers.get(SHOW_SYSTEM_NOTIFICATION_CHANNEL)!;
        yield* Effect.promise(() =>
          Promise.resolve(
            show(event, {
              tag: "todo:chat:env:thread:approval",
              title: "Approval needed",
              body: "Codex · Kupa Trio",
              silent: true,
              target: { kind: "group", groupId: "group-1" },
            }),
          ),
        );
        yield* Ref.set(state.quitting, true);
        harness.created[0]!.emit("click");
        yield* Effect.yieldNow;
        expect(harness.reveal).not.toHaveBeenCalled();
        expect(harness.send).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(Layer.mergeAll(harness.layers, DesktopState.layer)));
  }),
);

it.effect.each([
  { label: "are unsupported", supported: false },
  { label: "were refused by the system", supported: true },
])("returns shown: false when OS notifications $label", ({ supported }) =>
  Effect.gen(function* () {
    const harness = makeHarness("win32", supported);
    const event = { sender: { id: 1 } };

    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installSystemNotifications(harness.factory);
        const show = harness.handlers.get(SHOW_SYSTEM_NOTIFICATION_CHANNEL)!;
        const result = yield* Effect.promise(() =>
          Promise.resolve(
            show(event, {
              tag: "todo:agent:env:codex:limit",
              title: "Usage limit",
              body: "refused",
              silent: true,
              target: { kind: "usage" },
            }),
          ),
        );
        expect(result).toEqual({ shown: false });
        expect(harness.created).toHaveLength(supported ? 1 : 0);
      }),
    ).pipe(Effect.provide(harness.layers));
  }),
);
