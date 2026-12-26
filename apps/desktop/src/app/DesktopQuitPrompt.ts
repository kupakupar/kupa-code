import type { DesktopAgentJobs } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { msg } from "gt-i18n";

import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { DesktopTelemetryPublisher } from "../telemetry/DesktopTelemetryPublisher.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopPause from "./DesktopPause.ts";
import * as DesktopQuitDialog from "./DesktopQuitDialog.ts";
import * as DesktopState from "./DesktopState.ts";

const NAMED_TASKS = 6;

function taskList(names: ReadonlyArray<string>): string {
  const lines = names.slice(0, NAMED_TASKS).map((name) => `• ${name}`);
  const more = names.length - lines.length;
  if (more > 0) lines.push(m(msg`More: ${{ more: String(more) }}`));
  return lines.join("\n");
}

const jobStatus = (report: Option.Option<DesktopAgentJobs>) => {
  const unavailable = m(msg("Local CLI status could not be verified."));
  if (Option.isNone(report) || report.value.groups.length === 0) return unavailable;
  const names = { codex: "Codex", claude: "Claude", acp: "ACP", other: m(msg("Other")) };
  const phases = {
    starting: m(msg("Starting")),
    running: m(msg("Active")),
    stopping: m(msg("Stopping")),
    stopped: m(msg("Stopped")),
    unverified: m(msg("Unverified")),
  };
  const groups = report.value.groups.map(({ agent, phase, count }) => {
    const state = `${names[agent]} · ${phases[phase]}`;
    // This covers every program that ended since launch, so a count would read as this quit's.
    return phase === "stopped" ? state : `${state} ×${count}`;
  });
  if (report.value.incomplete) groups.push(unavailable);
  return [m(msg("Tracked local CLI groups at this moment")), ...groups].join("\n");
};

export const pausePrimary = Effect.gen(function* () {
  const publisher = yield* Effect.serviceOption(DesktopTelemetryPublisher);
  if (Option.isNone(publisher)) return Option.none<DesktopAgentJobs>();
  return yield* publisher.value.pauseAgentJobs.pipe(Effect.catchCause(() => Effect.succeedNone));
});

export const showPauseResult = Effect.fn("DesktopQuitPrompt.showPauseResult")(function* (
  report: Option.Option<DesktopAgentJobs>,
) {
  const dialog = yield* ElectronDialog.ElectronDialog;
  const result = Option.getOrUndefined(report);
  const prepared = result?.preparedContinuations;
  const verified =
    result &&
    !result.incomplete &&
    prepared !== undefined &&
    result.groups.length > 0 &&
    result.groups.every(({ phase }) => phase === "stopped");
  const message = verified
    ? m(msg("Tracked CLI groups on the primary backend have stopped"))
    : m(msg("Exit could not be fully verified. Check before switching networks."));
  const detail = [
    jobStatus(report),
    prepared === undefined
      ? m(msg("Could not confirm that resume records were saved."))
      : m(msg`Eligible tasks with resume records: ${{ count: String(prepared) }}`),
    m(
      msg(
        "This check covers only tracked processes on the primary local backend. Remote work and other environments may still be running. Interrupted commands may need manual review.",
      ),
    ),
  ].join("\n\n");
  yield* dialog
    .showMessageBox({
      type: verified ? "info" : "warning",
      message,
      detail,
      buttons: [m(msg("Close"))],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    .pipe(Effect.catch(() => dialog.showErrorBox(message, detail)));
});

export const savePause = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  return yield* DesktopPause.request(environment.stateDir).pipe(
    Effect.as(environment.platform === "win32" ? ("pause" as const) : true),
    Effect.catch(() =>
      DesktopQuitDialog.show({ stage: "not-saved" }).pipe(
        Effect.flatMap((shown) =>
          Option.isSome(shown)
            ? Effect.void
            : electronDialog.showErrorBox(
                m(msg("Could not save the pause request")),
                m(msg("Kupa Code will stay open. Check the data directory and try again.")),
              ),
        ),
        Effect.as(false),
      ),
    ),
  );
});

/** The system's prompt, for when the page is gone, hung or not up yet. */
const askNatively = Effect.fn("DesktopQuitPrompt.askNatively")(function* (
  names: ReadonlyArray<string>,
  report: Option.Option<DesktopAgentJobs>,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const openWork = Option.getOrUndefined(report)?.openWork;
  const snapshot = environment.platform === "win32" ? jobStatus(report) : "";
  const window = Option.getOrUndefined(yield* electronWindow.currentMainOrFirst);
  const { response } = yield* electronDialog.showMessageBox(
    {
      type: "warning",
      message:
        !names.length && !openWork
          ? m(msg("Pause Kupa Code before quitting?"))
          : m(
              msg`Tasks still running: ${{ count: String(Math.max(names.length, openWork ?? 0)) }}`,
            ),
      detail: `${[taskList(names), snapshot].filter(Boolean).join("\n\n")}\n\n${m(
        msg(
          "Pausing requires your confirmation to resume next time. Commands may be interrupted. Quitting alone cannot confirm that all local agents have stopped or that remote work has paused.",
        ),
      )}`,
      buttons: [m(msg("Minimize and keep running")), m(msg("Pause and quit")), m(msg("Cancel"))],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    },
    window,
  );
  return (["minimize", "pause", "cancel"] as const)[response] ?? "cancel";
});

/** `isAsking` turns false when a signal or an update takes over the exit while the question is open. */
export const confirmQuit = Effect.fn("desktop.quitPrompt.confirm")(
  function* (isAsking: () => boolean) {
    const state = yield* DesktopState.DesktopState;
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (!DesktopState.needsQuitConfirmation(state, environment.platform)) return true;
    const publisher = yield* Effect.serviceOption(DesktopTelemetryPublisher);
    const report =
      environment.platform === "win32" && Option.isSome(publisher)
        ? yield* publisher.value.inspectAgentJobs
        : Option.none<DesktopAgentJobs>();
    const names = yield* Ref.get(state.runningTasks);
    const current = Option.getOrUndefined(report);
    if (
      names.length === 0 &&
      current?.openWork === 0 &&
      !current.incomplete &&
      current.groups.every(({ phase }) => phase === "running" || phase === "stopped")
    )
      return true;
    const shown = yield* DesktopQuitDialog.show({ stage: "ask" });
    if (!isAsking()) return false;
    const choice = Option.isSome(shown) ? shown.value : yield* askNatively(names, report);
    if (choice === "minimize") {
      const window = yield* (yield* ElectronWindow.ElectronWindow).currentMainOrFirst;
      if (Option.isSome(window)) window.value.minimize();
    }
    if (choice !== "pause") return false;
    return yield* savePause;
  },
  Effect.tapError((error) =>
    Effect.logError("Desktop quit confirmation failed", { error: error._tag }),
  ),
  Effect.orElseSucceed(() => false),
);
