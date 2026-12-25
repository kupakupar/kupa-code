import { useAtomMount } from "@effect/atom-react";

import { useReportRunningTasks } from "~/kupa/gateway/runningTasks";

import { runningThreadKeepAliveAtom } from "../../state/threads";

export function RunningThreadKeepAlive() {
  useAtomMount(runningThreadKeepAliveAtom);
  useReportRunningTasks();
  return null;
}
