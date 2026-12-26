import { RunPageInput, RunPageResult, RunPageStatus } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as RunPageHost from "../../runPage/RunPageHost.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const openRunPage = makeIpcMethod({
  channel: IpcChannels.OPEN_RUN_PAGE_CHANNEL,
  payload: RunPageInput,
  result: RunPageResult,
  handler: (input) => Effect.promise(() => RunPageHost.openRunPage(input)),
});

export const canRunPageOnline = makeIpcMethod({
  channel: IpcChannels.CAN_RUN_PAGE_ONLINE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: () => Effect.promise(() => RunPageHost.canRunPageOnline()),
});

export const readRunPage = makeIpcMethod({
  channel: IpcChannels.READ_RUN_PAGE_CHANNEL,
  payload: Schema.String,
  result: RunPageStatus,
  handler: (id) => Effect.sync(() => RunPageHost.readRunPage(id)),
});

export const closeRunPage = makeIpcMethod({
  channel: IpcChannels.CLOSE_RUN_PAGE_CHANNEL,
  payload: Schema.String,
  result: Schema.Void,
  handler: (id) => Effect.promise(() => RunPageHost.closeRunPage(id)),
});
