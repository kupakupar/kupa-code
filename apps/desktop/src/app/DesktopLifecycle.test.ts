import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as FileSystem from "effect/FileSystem";
import { DesktopTelemetryPublisher } from "../telemetry/DesktopTelemetryPublisher.ts";
import * as DesktopPause from "./DesktopPause.ts";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as HostProcess from "@t3tools/shared/HostProcess";

import type * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import * as DesktopShutdown from "./DesktopShutdown.ts";
import * as DesktopState from "./DesktopState.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";

function layerElectronApp(
  appListeners: Map<string, (...args: readonly unknown[]) => void>,
  quit: Effect.Effect<void> = Effect.void,
  exit: (code: number) => Effect.Effect<void> = () => Effect.void,
  relaunch: (options: Electron.RelaunchOptions) => Effect.Effect<void> = () => Effect.void,
) {
  const registerListener = (eventName: string, listener: (...args: readonly unknown[]) => void) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        appListeners.set(eventName, listener);
      }),
      () =>
        Effect.sync(() => {
          appListeners.delete(eventName);
        }),
    ).pipe(Effect.asVoid);

  return Layer.succeed(ElectronApp.ElectronApp, {
    metadata: Effect.die("unexpected metadata read"),
    name: Effect.succeed("Kupa Code"),
    systemLocale: Effect.succeed("en-US"),
    preferredSystemLanguages: Effect.succeed(["en-US"]),
    whenReady: Effect.void,
    requestSingleInstanceLock: () => Effect.succeed(true),
    quit,
    exit,
    relaunch,
    setPath: () => Effect.void,
    setName: () => Effect.void,
    setAboutPanelOptions: () => Effect.void,
    setAppUserModelId: () => Effect.void,
    getAppMetrics: Effect.succeed([]),
    setAsDefaultProtocolClient: () => Effect.succeed(true),
    setDesktopName: () => Effect.void,
    setDockIcon: () => Effect.void,
    appendCommandLineSwitch: () => Effect.void,
    removeCommandLineSwitch: () => Effect.void,
    onBeforeQuitForUpdate: (listener) => registerListener("before-quit-for-update", listener),
    on: (eventName, listener) =>
      registerListener(eventName, listener as unknown as (...args: readonly unknown[]) => void),
  } satisfies ElectronApp.ElectronApp["Service"]);
}

const layerElectronTheme = Layer.succeed(ElectronTheme.ElectronTheme, {
  shouldUseDarkColors: Effect.succeed(false),
  setSource: () => Effect.void,
  onUpdated: () => Effect.void,
});

function layerElectronDialog(
  ask: (options: Electron.MessageBoxOptions) => Effect.Effect<number> = () =>
    Effect.die("unexpected message box"),
) {
  return Layer.succeed(ElectronDialog.ElectronDialog, {
    pickFolder: () => Effect.die("unexpected folder picker"),
    pickFiles: () => Effect.die("unexpected file picker"),
    showMessageBox: (options) =>
      ask(options).pipe(Effect.map((response) => ({ response, checkboxChecked: false }))),
    showMessageBoxSync: () => Effect.die("unexpected message box"),
    showErrorBox: () => Effect.die("unexpected error box"),
  });
}

function layerElectronWindow(destroyAll: Effect.Effect<void> = Effect.void) {
  return Layer.succeed(ElectronWindow.ElectronWindow, {
    create: () => Effect.die("unexpected window creation"),
    main: Effect.die("unexpected main window read"),
    currentMainOrFirst: Effect.succeedNone,
    focusedMainOrFirst: Effect.die("unexpected focused window read"),
    setMain: () => Effect.void,
    clearMain: () => Effect.void,
    prepareReveal: () => Effect.succeed(false),
    reveal: () => Effect.void,
    sendAll: () => Effect.void,
    destroyAll,
    syncAllAppearance: () => Effect.void,
  });
}

function layerDesktopWindow(
  input: {
    readonly activate?: Effect.Effect<void>;
    readonly flushMainWindowBounds?: Effect.Effect<void>;
  } = {},
) {
  return Layer.succeed(DesktopWindow.DesktopWindow, {
    createMain: Effect.die("unexpected window creation"),
    ensureMain: Effect.die("unexpected window creation"),
    revealOrCreateMain: Effect.die("unexpected window creation"),
    activate: input.activate ?? Effect.void,
    createMainIfBackendReady: Effect.void,
    showConnectingSplash: Effect.void,
    handleBackendReady: () => Effect.void,
    handleBackendNotReady: Effect.void,
    flushMainWindowBounds: input.flushMainWindowBounds ?? Effect.void,
    prepareCaptureReveal: Effect.void,
    dispatchMenuAction: () => Effect.void,
    dispatchSnapShotEvent: () => Effect.void,
    zoomMain: () => Effect.void,
    allowThreadPopout: () => Effect.void,
    revealThreadPopout: () => Effect.void,
    threadPopout: () => Effect.succeedNone,
    runMainContentsCommand: () => Effect.void,
    syncAppearance: Effect.void,
  });
}

describe("DesktopLifecycle", () => {
  it.effect.each(["darwin"] satisfies ReadonlyArray<NodeJS.Platform>)(
    "lets the updater's quit event proceed on %s",
    (platform) => {
      const appListeners = new Map<string, (...args: readonly unknown[]) => void>();
      let windowsDestroyed = false;
      const layerEnvironment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform,
        isDevelopment: false,
        appImagePath: Option.none(),
      } as DesktopEnvironment.DesktopEnvironment["Service"]);

      const layer = DesktopLifecycle.layer.pipe(
        Layer.provideMerge(layerElectronApp(appListeners)),
        Layer.provideMerge(layerElectronTheme),
        Layer.provideMerge(layerElectronDialog()),
        Layer.provideMerge(
          layerElectronWindow(
            Effect.sync(() => {
              windowsDestroyed = true;
            }),
          ),
        ),
        Layer.provideMerge(layerDesktopWindow()),
        Layer.provideMerge(layerEnvironment),
        Layer.provideMerge(DesktopShutdown.layer),
        Layer.provideMerge(
          Layer.mergeAll(DesktopState.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      );

      return Effect.scoped(
        Effect.gen(function* () {
          const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
          yield* lifecycle.register;

          appListeners.get("before-quit-for-update")?.();
          yield* Effect.yieldNow;

          let prevented = false;
          const event = {
            preventDefault: () => {
              prevented = true;
            },
          } as Electron.Event;
          appListeners.get("before-quit")?.(event);

          assert.isFalse(
            prevented,
            "cancelling this event prevents the updater from completing its relaunch",
          );
          assert.isTrue(windowsDestroyed);

          const state = yield* DesktopState.DesktopState;
          assert.isTrue(yield* Ref.get(state.quitting));
          assert.isFalse(yield* Ref.get(state.quitClosedWindows));
        }),
      ).pipe(Effect.provide(layer));
    },
  );

  it.effect("destroys windows before waiting for backend shutdown", () =>
    Effect.gen(function* () {
      const appListeners = new Map<string, (...args: readonly unknown[]) => void>();
      const shutdownRequested = yield* Deferred.make<void>();
      const allowShutdown = yield* Deferred.make<void>();
      const quitRequested = yield* Deferred.make<void>();
      const events: string[] = [];

      const quit = Effect.sync(() => {
        events.push("quit");
      }).pipe(Effect.andThen(Deferred.succeed(quitRequested, undefined)), Effect.asVoid);
      const destroyAll = Effect.sync(() => {
        events.push("destroy");
      });
      const flushMainWindowBounds = Effect.sync(() => {
        events.push("flush");
      });

      const layerDesktopShutdown = Layer.succeed(DesktopShutdown.DesktopShutdown, {
        request: Effect.sync(() => {
          events.push("request");
        }).pipe(Effect.andThen(Deferred.succeed(shutdownRequested, undefined)), Effect.asVoid),
        awaitRequest: Deferred.await(shutdownRequested),
        markComplete: Deferred.succeed(allowShutdown, undefined).pipe(Effect.asVoid),
        awaitComplete: Deferred.await(allowShutdown),
        isComplete: Deferred.isDone(allowShutdown),
      });

      const layerEnvironment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform: "darwin",
        isDevelopment: false,
      } as DesktopEnvironment.DesktopEnvironment["Service"]);

      const layer = DesktopLifecycle.layer.pipe(
        Layer.provideMerge(layerElectronApp(appListeners, quit)),
        Layer.provideMerge(layerElectronTheme),
        Layer.provideMerge(layerElectronDialog()),
        Layer.provideMerge(layerElectronWindow(destroyAll)),
        Layer.provideMerge(layerDesktopWindow({ flushMainWindowBounds })),
        Layer.provideMerge(layerEnvironment),
        Layer.provideMerge(layerDesktopShutdown),
        Layer.provideMerge(
          Layer.mergeAll(DesktopState.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
          yield* lifecycle.register;

          const event = { preventDefault: () => undefined } as Electron.Event;
          appListeners.get("before-quit")?.(event);

          yield* Deferred.await(shutdownRequested);
          const eventsBeforeCleanup = [...events];
          yield* Deferred.succeed(allowShutdown, undefined);
          yield* Deferred.await(quitRequested);

          assert.deepEqual(eventsBeforeCleanup, ["flush", "destroy", "request"]);
          assert.isTrue(yield* Ref.get((yield* DesktopState.DesktopState).quitClosedWindows));
          assert.deepEqual(events, ["flush", "destroy", "request", "quit"]);
        }),
      ).pipe(Effect.provide(layer));
    }),
  );

  it.effect("relaunches without the app link that launched it", () =>
    Effect.gen(function* () {
      const relaunched = yield* Deferred.make<Electron.RelaunchOptions>();
      const layerEnvironment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform: "linux",
        isDevelopment: false,
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      const layer = DesktopLifecycle.layer.pipe(
        Layer.provideMerge(
          layerElectronApp(
            new Map(),
            Effect.void,
            () => Effect.void,
            (options) => Deferred.succeed(relaunched, options).pipe(Effect.asVoid),
          ),
        ),
        Layer.provideMerge(layerElectronTheme),
        Layer.provideMerge(layerElectronDialog()),
        Layer.provideMerge(layerElectronWindow()),
        Layer.provideMerge(layerDesktopWindow()),
        Layer.provideMerge(layerEnvironment),
        Layer.provideMerge(DesktopShutdown.layer),
        Layer.provideMerge(
          Layer.mergeAll(DesktopState.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      );

      const options = yield* Effect.gen(function* () {
        const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
        yield* (yield* DesktopShutdown.DesktopShutdown).markComplete;
        yield* lifecycle.relaunch("network access changed");
        return yield* Deferred.await(relaunched);
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(HostProcess.ExecutablePath, "/opt/Kupa Code/t3code"),
        Effect.provideService(HostProcess.Arguments, [
          "/opt/Kupa Code/t3code",
          "--no-sandbox",
          "KUPACODE://pair?token=spent",
          "kupacode://new?prompt=hello",
        ]),
      );

      assert.deepEqual(options, { execPath: "/opt/Kupa Code/t3code", args: ["--no-sandbox"] });
    }),
  );

  it.effect("exits on a repeated quit only once shutdown has stalled", () =>
    Effect.gen(function* () {
      const appListeners = new Map<string, (...args: readonly unknown[]) => void>();
      const exitCodes: number[] = [];
      const exit = (code: number) =>
        Effect.sync(() => {
          exitCodes.push(code);
        });
      const layerEnvironment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        platform: "darwin",
        isDevelopment: false,
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      const layer = DesktopLifecycle.layer.pipe(
        Layer.provideMerge(layerElectronApp(appListeners, Effect.void, exit)),
        Layer.provideMerge(layerElectronTheme),
        Layer.provideMerge(layerElectronDialog()),
        Layer.provideMerge(layerElectronWindow()),
        Layer.provideMerge(layerDesktopWindow()),
        Layer.provideMerge(layerEnvironment),
        // Nothing marks this shutdown complete, so it stays pending.
        Layer.provideMerge(DesktopShutdown.layer),
        Layer.provideMerge(
          Layer.mergeAll(DesktopState.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
          yield* lifecycle.register;

          let prevented = 0;
          const event = {
            preventDefault: () => {
              prevented += 1;
            },
          } as Electron.Event;
          appListeners.get("before-quit")?.(event);
          appListeners.get("before-quit")?.(event);
          yield* TestClock.adjust("9999 millis");
          appListeners.get("before-quit")?.(event);
          assert.deepEqual(
            exitCodes,
            [],
            "a repeat before the threshold must not cut shutdown short",
          );

          yield* TestClock.adjust("1 millis");
          appListeners.get("before-quit")?.(event);

          assert.deepEqual(exitCodes, [0]);
          assert.equal(prevented, 4);
        }),
      ).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each(["busy", "idle", "confirmed", "no-reply"])(
    "handles a Windows quit with %s backend evidence",
    (scenario) =>
      Effect.gen(function* () {
        const appListeners = new Map<string, (...args: readonly unknown[]) => void>();
        const quitRequested = yield* Deferred.make<void>();
        const answers = [yield* Deferred.make<number>(), yield* Deferred.make<number>()];
        const asked: Electron.MessageBoxOptions[] = [];
        const fs = yield* FileSystem.FileSystem;
        const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "kupa-exit-" });
        let destroyed = 0;
        const layerEnvironment = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
          stateDir,
          platform: "win32",
          isDevelopment: false,
        } as DesktopEnvironment.DesktopEnvironment["Service"]);
        const layer = DesktopLifecycle.layer.pipe(
          Layer.provideMerge(
            layerElectronApp(
              appListeners,
              Deferred.succeed(quitRequested, undefined).pipe(Effect.asVoid),
            ),
          ),
          Layer.provideMerge(layerElectronTheme),
          Layer.provideMerge(
            Layer.mock(DesktopTelemetryPublisher, {
              pauseAgentJobs:
                scenario === "no-reply"
                  ? Effect.succeedNone
                  : Effect.succeedSome({
                      version: 1,
                      type: "agentJobs",
                      requestId: "after",
                      incomplete: false,
                      preparedContinuations: 1,
                      groups: [{ agent: "claude", phase: "stopped", count: 2 }],
                    } as const),
              inspectAgentJobs:
                scenario === "no-reply"
                  ? Effect.succeedNone
                  : Effect.succeedSome({
                      version: 1,
                      type: "agentJobs",
                      requestId: "example",
                      openWork: scenario === "idle" ? 0 : 2,
                      incomplete: false,
                      groups: [{ agent: "codex", phase: "running", count: 1 }],
                    } as const),
            }),
          ),
          Layer.provideMerge(
            layerElectronDialog((options) => {
              const index = asked.push(options) - 1;
              if (scenario !== "busy") return Effect.succeed(options.buttons?.length === 3 ? 1 : 0);
              const answer = answers[index];
              return answer ? Deferred.await(answer) : Effect.succeed(0);
            }),
          ),
          Layer.provideMerge(
            layerElectronWindow(
              Effect.sync(() => {
                destroyed += 1;
              }),
            ),
          ),
          Layer.provideMerge(layerDesktopWindow()),
          Layer.provideMerge(layerEnvironment),
          Layer.provideMerge(DesktopShutdown.layer),
          Layer.provideMerge(
            Layer.mergeAll(DesktopState.layer, NodeServices.layer, NodeCrypto.layer),
          ),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const state = yield* DesktopState.DesktopState;
            yield* (yield* DesktopShutdown.DesktopShutdown).markComplete;
            yield* (yield* DesktopLifecycle.DesktopLifecycle).register;
            const event = { preventDefault: () => undefined } as Electron.Event;
            yield* SubscriptionRef.set(state.primaryBackendStartup, { _tag: "Ready" });
            if (scenario !== "busy") {
              if (scenario === "confirmed") {
                assert.isTrue(yield* DesktopLifecycle.pauseAndQuit);
                assert.isFalse(yield* DesktopLifecycle.pauseAndQuit);
              } else appListeners.get("before-quit")?.(event);
              yield* Deferred.await(quitRequested);
              assert.equal(destroyed, 1);
              assert.equal(
                asked.length,
                scenario === "idle" ? 0 : scenario === "confirmed" ? 1 : 2,
              );
              if (scenario === "confirmed") assert.equal(asked[0]?.type, "info");
              if (scenario === "no-reply") {
                assert.include(asked[0]?.detail, "could not be verified");
                assert.include(asked[1]?.message, "could not be fully verified");
              }
              assert.equal(
                yield* DesktopPause.allowStartup(stateDir, Effect.succeed(false)),
                scenario === "idle",
              );
              return;
            }
            yield* Ref.set(state.runningTasks, ["Refactor · Codex", "Tests"]);
            appListeners.get("before-quit")?.(event);
            appListeners.get("before-quit")?.(event);
            assert.equal(asked.length, 1, "a repeated quit must not stack a second question");
            assert.include(asked[0]?.detail, "Refactor · Codex");
            assert.include(asked[0]?.detail, "Codex · Active ×1");
            assert.equal(asked[0]?.defaultId, asked[0]?.cancelId);
            yield* Deferred.succeed(answers[0]!, asked[0]!.cancelId!);
            yield* Effect.promise(() => Promise.resolve());
            assert.isFalse(yield* Ref.get(state.quitting));
            assert.equal(destroyed, 0);
            assert.isTrue(yield* DesktopPause.allowStartup(stateDir, Effect.succeed(false)));

            yield* Ref.set(state.runningTasks, []);
            appListeners.get("before-quit")?.(event);
            assert.equal(asked.length, 2);
            assert.include(asked[1]?.detail, "Codex · Active ×1");
            assert.include(asked[1]?.message, "2");
            assert.isFalse(yield* DesktopLifecycle.pauseAndQuit);
            yield* Deferred.succeed(answers[1]!, 1);
            yield* Deferred.await(quitRequested);
            assert.equal(destroyed, 1);
            assert.equal(asked.length, 3);
            assert.include(asked[2]?.detail, "Claude · Stopped ×2");
            assert.include(asked[2]?.detail, "Eligible tasks with resume records: 1");
            assert.isFalse(yield* DesktopPause.allowStartup(stateDir, Effect.succeed(false)));
          }),
        ).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
