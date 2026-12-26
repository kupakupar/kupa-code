import type { DesktopQuitAnswer, DesktopQuitStage } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopState from "./DesktopState.ts";

type Answer = Exclude<DesktopQuitAnswer["answer"], "seen">;
type Stage<S = DesktopQuitStage> = S extends unknown ? Omit<S, "id"> : never;

// The page answers once it has drawn the stage, so a slower one is as good as hung.
const DRAW_BUDGET = "2 seconds";
let stages = 0;

/**
 * Shows one stage of a quit in the app's own window and waits for the answer. None means the page
 * did not draw it, or was lost before it answered, and the caller has to ask another way.
 */
export const show = Effect.fn("DesktopQuitDialog.show")(
  function* (stage: Stage) {
    const state = yield* DesktopState.DesktopState;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const window = Option.getOrUndefined(yield* electronWindow.main);
    if (window === undefined || window.isDestroyed()) return Option.none<Answer>();
    const contents = window.webContents;
    if (contents.isCrashed() || contents.isLoadingMainFrame()) return Option.none<Answer>();

    const id = String(++stages);
    const seen = yield* Deferred.make<void>();
    const answered = yield* Deferred.make<Option.Option<Answer>>();
    const settle = (answer: Option.Option<Answer>) =>
      void Deferred.doneUnsafe(answered, Effect.succeed(answer));
    const lost = () => settle(Option.none());
    // Closing the window over the outcome is how some people close the outcome.
    const closed = () => settle(stage.stage === "ask" ? Option.none() : Option.some("close"));
    const navigated = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => details.isMainFrame && !details.isSameDocument && lost();

    return yield* Effect.acquireUseRelease(
      Effect.gen(function* () {
        yield* Ref.set(state.quitDialog, {
          close: () => settle(Option.some("close")),
          answer: (input) => {
            if (input.id !== id) return false;
            if (input.answer === "seen") Deferred.doneUnsafe(seen, Effect.void);
            else settle(Option.some(input.answer));
            return true;
          },
        });
        window.once("closed", closed);
        window.once("unresponsive", lost);
        contents.once("render-process-gone", lost);
        contents.on("did-start-navigation", navigated);
      }),
      () =>
        Effect.gen(function* () {
          contents.send(IpcChannels.QUIT_STAGE_CHANNEL, {
            ...stage,
            id,
          } satisfies DesktopQuitStage);
          // Stopping takes a while. Someone who has moved on to another app keeps their focus.
          if (stage.stage === "ask") yield* electronWindow.reveal(window);
          else if (!window.isFocused()) window.flashFrame(true);
          const drawn = yield* Effect.raceFirst(
            Effect.as(Deferred.await(seen), true),
            Effect.as(Deferred.await(answered), false),
          ).pipe(Effect.timeoutOption(DRAW_BUDGET));
          if (!Option.getOrElse(drawn, () => false)) return Option.none<Answer>();
          return yield* Deferred.await(answered);
        }),
      () =>
        Effect.gen(function* () {
          yield* Ref.set(state.quitDialog, undefined);
          window.removeListener("closed", closed);
          window.removeListener("unresponsive", lost);
          if (contents.isDestroyed()) return;
          contents.removeListener("render-process-gone", lost);
          contents.removeListener("did-start-navigation", navigated);
        }),
    );
  },
  Effect.catchCause(() => Effect.succeed(Option.none<Answer>())),
);
