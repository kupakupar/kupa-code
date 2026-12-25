import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DesktopState from "../../app/DesktopState.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const setRunningTasks = makeIpcMethod({
  channel: IpcChannels.SET_RUNNING_TASKS_CHANNEL,
  payload: Schema.Array(Schema.String),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.runningTasks.set")(function* (names) {
    yield* Ref.set((yield* DesktopState.DesktopState).runningTasks, names);
  }),
});
