import * as NodeWorkerThreads from "node:worker_threads";
import { snapshotTasks } from "./windowsUpdateSafety.ts";

async function run() {
  const input: Parameters<typeof snapshotTasks> = NodeWorkerThreads.workerData;
  await snapshotTasks(...input);
  NodeWorkerThreads.parentPort?.postMessage("verified");
}
void run().catch(() => NodeWorkerThreads.parentPort?.postMessage("failed"));
