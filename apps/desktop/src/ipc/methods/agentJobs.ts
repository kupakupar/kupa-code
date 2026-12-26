import { DesktopAgentJobs, DesktopQuitAnswer } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopTelemetryPublisher from "../../telemetry/DesktopTelemetryPublisher.ts";
import * as IpcChannels from "../channels.ts";
import { type DesktopIpcInvokeEvent, makeIpcMethod } from "../DesktopIpc.ts";

/** Only the main window may end the agents on this computer. A thread popout may not. */
const isMainWindow = Effect.fn("desktop.ipc.agentJobs.isMainWindow")(function* (
  event: DesktopIpcInvokeEvent | undefined,
) {
  const main = yield* (yield* ElectronWindow.ElectronWindow).main;
  return Option.isSome(main) && main.value.webContents.id === event?.sender.id;
});

export const inspectAgentJobs = makeIpcMethod({
  channel: IpcChannels.INSPECT_AGENT_JOBS_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.NullOr(DesktopAgentJobs),
  handler: Effect.fn("desktop.ipc.agentJobs.inspect")(function* () {
    const publisher = yield* DesktopTelemetryPublisher.DesktopTelemetryPublisher;
    return Option.getOrNull(yield* publisher.inspectAgentJobs);
  }),
});

export const pauseAndQuit = makeIpcMethod({
  channel: IpcChannels.PAUSE_AND_QUIT_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.agentJobs.pauseAndQuit")(function* (_input, event) {
    return (yield* isMainWindow(event)) && (yield* DesktopLifecycle.pauseAndQuit);
  }),
});

export const answerQuitStage = makeIpcMethod({
  channel: IpcChannels.ANSWER_QUIT_STAGE_CHANNEL,
  payload: DesktopQuitAnswer,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.agentJobs.answerQuitStage")(function* (answer, event) {
    if (!(yield* isMainWindow(event))) return false;
    return (yield* Ref.get((yield* DesktopState.DesktopState).quitDialog))?.answer(answer) ?? false;
  }),
});
