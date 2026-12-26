import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { pauseAndQuit } from "./agentJobs.ts";

it.effect("pauses and quits only for the main window", () =>
  Effect.gen(function* () {
    let requests = 0;
    const state = yield* DesktopState.DesktopState;
    yield* Ref.set(state.confirmedPause, () => {
      requests += 1;
      return true;
    });
    const run = (sender: number) =>
      pauseAndQuit.handler(undefined, { sender: { id: sender } }).pipe(
        Effect.provideService(ElectronWindow.ElectronWindow, {
          main: Effect.succeedSome({ webContents: { id: 1 } }),
        } as unknown as ElectronWindow.ElectronWindow["Service"]),
      );
    assert.isFalse(yield* run(2));
    assert.strictEqual(requests, 0);
    assert.isTrue(yield* run(1));
    assert.strictEqual(requests, 1);
  }).pipe(Effect.provide(DesktopState.layer)),
);
