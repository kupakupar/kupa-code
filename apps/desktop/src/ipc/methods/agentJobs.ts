import { DesktopAgentJobs } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopTelemetryPublisher from "../../telemetry/DesktopTelemetryPublisher.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const inspectAgentJobs = makeIpcMethod({
  channel: IpcChannels.INSPECT_AGENT_JOBS_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.NullOr(DesktopAgentJobs),
  handler: Effect.fn("desktop.ipc.agentJobs.inspect")(function* () {
    const publisher = yield* DesktopTelemetryPublisher.DesktopTelemetryPublisher;
    return Option.getOrNull(yield* publisher.inspectAgentJobs);
  }),
});

/** Ends every agent on this computer, so a thread popout may not ask for it. */
export const pauseAndQuit = makeIpcMethod({
  channel: IpcChannels.PAUSE_AND_QUIT_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.agentJobs.pauseAndQuit")(function* (_input, event) {
    const main = yield* (yield* ElectronWindow.ElectronWindow).main;
    if (Option.isNone(main) || main.value.webContents.id !== event?.sender.id) return false;
    return yield* DesktopLifecycle.pauseAndQuit;
  }),
});
