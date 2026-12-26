import * as NodeEvents from "node:events";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopResumePrompt from "./DesktopResumePrompt.ts";

const ORIGIN = "https://resume-prompt.invalid";

const openPrompt = (nativeAnswer?: number) => {
  const app = new NodeEvents.EventEmitter();
  const contents = Object.assign(new NodeEvents.EventEmitter(), {
    setWindowOpenHandler: () => undefined,
  });
  const window = Object.assign(new NodeEvents.EventEmitter(), {
    webContents: contents,
    state: "open",
    loadURL: () => Promise.resolve(),
    isDestroyed: () => window.state === "destroyed",
    hide: () => void (window.state = "hidden"),
    destroy: () => void (window.state = "destroyed"),
  });
  const answer = DesktopResumePrompt.confirm.pipe(
    Effect.provideService(ElectronWindow.ElectronWindow, {
      create: () => Effect.succeed(window),
    } as unknown as ElectronWindow.ElectronWindow["Service"]),
    Effect.provideService(ElectronTheme.ElectronTheme, {
      shouldUseDarkColors: Effect.succeed(true),
    } as unknown as ElectronTheme.ElectronTheme["Service"]),
    Effect.provideService(ElectronApp.ElectronApp, {
      on: (name: string, listener: () => void) => Effect.sync(() => void app.on(name, listener)),
    } as unknown as ElectronApp.ElectronApp["Service"]),
    Effect.provideService(ElectronDialog.ElectronDialog, {
      showMessageBox: () =>
        nativeAnswer === undefined
          ? Effect.die("unexpected native prompt")
          : Effect.succeed({ response: nativeAnswer }),
    } as unknown as ElectronDialog.ElectronDialog["Service"]),
  );
  return { answer, app, contents, window };
};

it.effect("resumes only through its button, and stays until the app has another window", () =>
  Effect.gen(function* () {
    const leave = { preventDefault: () => undefined };
    const cases = [
      [
        "resume",
        true,
        ({ contents }) => contents.emit("will-navigate", leave, `${ORIGIN}/resume?`),
      ],
      ["stay", false, ({ contents }) => contents.emit("will-navigate", leave, `${ORIGIN}/stay?`)],
      [
        "Escape",
        false,
        ({ contents }) => contents.emit("before-input-event", {}, { key: "Escape" }),
      ],
      ["closing", false, ({ window }) => window.emit("close", leave)],
    ] satisfies ReadonlyArray<
      [string, boolean, (prompt: ReturnType<typeof openPrompt>) => unknown]
    >;
    for (const [name, expected, act] of cases) {
      const prompt = openPrompt();
      const asking = yield* Effect.forkChild(prompt.answer);
      yield* Effect.yieldNow;
      act(prompt);
      assert.equal(yield* Fiber.join(asking), expected, name);
      // Electron quits the app when its last window goes, and the main one does not exist yet.
      assert.equal(prompt.window.state, "hidden", name);
      prompt.app.emit("browser-window-created", {}, {});
      assert.equal(prompt.window.state, "destroyed", name);
    }
  }).pipe(Effect.scoped),
);

it.effect("asks with the system's prompt when its own window is lost", () =>
  Effect.gen(function* () {
    const prompt = openPrompt(1);
    const asking = yield* Effect.forkChild(prompt.answer);
    yield* Effect.yieldNow;
    prompt.contents.emit("render-process-gone");
    assert.isTrue(yield* Fiber.join(asking));
  }).pipe(Effect.scoped),
);
