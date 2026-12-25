import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { msg } from "gt-i18n";

import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopState from "./DesktopState.ts";

const NAMED_TASKS = 6;

function taskList(names: ReadonlyArray<string>): string {
  const lines = names.slice(0, NAMED_TASKS).map((name) => `• ${name}`);
  const more = names.length - lines.length;
  if (more > 0) lines.push(m(msg`More: ${{ more: String(more) }}`));
  return lines.join("\n");
}

/** Asks before a quit interrupts running tasks. True when the quit may go on. */
export const confirmQuit = Effect.gen(function* () {
  const names = yield* Ref.get((yield* DesktopState.DesktopState).runningTasks);
  if (names.length === 0) return true;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const window = Option.getOrUndefined(yield* electronWindow.currentMainOrFirst);
  const { response } = yield* electronDialog.showMessageBox(
    {
      type: "warning",
      message: m(msg`Tasks still running: ${{ count: String(names.length) }}`),
      detail: `${taskList(names)}\n\n${m(
        msg("Quitting stops them. What they have done so far is kept, and you can continue later."),
      )}`,
      buttons: [m(msg("Minimize and keep running")), m(msg("Quit anyway")), m(msg("Cancel"))],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    },
    window,
  );
  if (response === 0) window?.minimize();
  return response === 1;
}).pipe(
  // A prompt that cannot open must not leave the app impossible to quit.
  Effect.orElseSucceed(() => true),
  Effect.withSpan("desktop.quitPrompt.confirm"),
);
