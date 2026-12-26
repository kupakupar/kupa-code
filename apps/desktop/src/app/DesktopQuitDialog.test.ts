import * as NodeEvents from "node:events";

import type { DesktopQuitStage } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopQuitDialog from "./DesktopQuitDialog.ts";
import * as DesktopState from "./DesktopState.ts";

const openWindow = () => {
  const sent: DesktopQuitStage[] = [];
  const attention: string[] = [];
  const contents = Object.assign(new NodeEvents.EventEmitter(), {
    isCrashed: () => false,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    send: (_channel: string, stage: DesktopQuitStage) => void sent.push(stage),
  });
  const window = Object.assign(new NodeEvents.EventEmitter(), {
    isDestroyed: () => false,
    isFocused: () => false,
    flashFrame: () => void attention.push("flash"),
    webContents: contents,
  });
  const provide = Effect.provideService(ElectronWindow.ElectronWindow, {
    main: Effect.succeedSome(window),
    reveal: () => Effect.sync(() => void attention.push("focus")),
  } as unknown as ElectronWindow.ElectronWindow["Service"]);
  return { attention, contents, provide, sent, window };
};

const answer = Effect.fn("test.answer")(function* (
  id: string,
  value: "seen" | "pause" | "cancel" | "close",
) {
  const open = yield* Ref.get((yield* DesktopState.DesktopState).quitDialog);
  return open?.answer({ id, answer: value }) ?? false;
});

it.effect("takes the answer from the page once the page has drawn the question", () =>
  Effect.gen(function* () {
    const page = openWindow();
    const asking = yield* Effect.forkChild(
      DesktopQuitDialog.show({ stage: "ask" }).pipe(page.provide),
    );
    yield* Effect.yieldNow;
    const id = page.sent[0]!.id;
    assert.isFalse(yield* answer(`${id}-older`, "pause"));
    assert.isTrue(yield* answer(id, "seen"));
    // A person may take far longer to decide than the page may take to draw.
    yield* TestClock.adjust("10 minutes");
    assert.isTrue(yield* answer(id, "pause"));
    assert.deepEqual(yield* Fiber.join(asking), Option.some("pause"));
    assert.isFalse(yield* answer(id, "cancel"));
  }).pipe(Effect.provide(DesktopState.layer)),
);

it.effect("takes the focus to ask, but not to report the outcome", () =>
  Effect.gen(function* () {
    for (const [stage, expected] of [
      [{ stage: "ask" }, "focus"],
      [{ stage: "result", jobs: null }, "flash"],
    ] as const) {
      const page = openWindow();
      const shown = yield* Effect.forkChild(DesktopQuitDialog.show(stage).pipe(page.provide));
      yield* Effect.yieldNow;
      yield* answer(page.sent[0]!.id, "seen");
      yield* answer(page.sent[0]!.id, "close");
      assert.deepEqual(yield* Fiber.join(shown), Option.some("close"));
      assert.deepEqual(page.attention, [expected]);
    }
  }).pipe(Effect.provide(DesktopState.layer)),
);

it.effect("gives up on a page that does not draw, or is lost before it answers", () =>
  Effect.gen(function* () {
    const hung = openWindow();
    const waiting = yield* Effect.forkChild(
      DesktopQuitDialog.show({ stage: "ask" }).pipe(hung.provide),
    );
    yield* Effect.yieldNow;
    yield* TestClock.adjust("2 seconds");
    assert.deepEqual(yield* Fiber.join(waiting), Option.none());

    const crashed = openWindow();
    const asking = yield* Effect.forkChild(
      DesktopQuitDialog.show({ stage: "ask" }).pipe(crashed.provide),
    );
    yield* Effect.yieldNow;
    assert.isTrue(yield* answer(crashed.sent[0]!.id, "seen"));
    crashed.contents.emit("render-process-gone");
    assert.deepEqual(yield* Fiber.join(asking), Option.none());
    assert.equal(crashed.contents.listenerCount("did-start-navigation"), 0);
  }).pipe(Effect.provide(DesktopState.layer)),
);
