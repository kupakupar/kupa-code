import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";

import { useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentThreadDetails } from "~/state/threads";
import { deriveRunOverview, type RunOverview } from "../model/runStatus";
import { useLocalEnvironmentIds } from "./runningTasks";
import { useAgentTrouble } from "./useAgentTrouble";
import { useGroupChats } from "./useRooms";
import { parseThreadKey } from "./upstream";

export interface MemberQueue {
  readonly count: number;
  /** A stop or a restart paused it, and only a person can continue it. */
  readonly held: boolean;
  /** When the message that has waited longest was sent. */
  readonly since: string;
}

const queuesAtom = Atom.family((keysJson: string) => {
  const keys = JSON.parse(keysJson) as ReadonlyArray<string>;
  return Atom.make((get): ReadonlyMap<string, MemberQueue> => {
    const queues = new Map<string, MemberQueue>();
    for (const key of keys) {
      const queue = get(environmentThreadDetails.queueWorkflowAtom(parseThreadKey(key)));
      if (queue && queue.queuedRuns.length > 0) {
        const since = queue.queuedRuns
          .map(({ run }) => DateTime.formatIso(run.requestedAt))
          .reduce((oldest, at) => (at < oldest ? at : oldest));
        queues.set(key, { count: queue.queuedRuns.length, held: queue.isHeld, since });
      }
    }
    return queues;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("kupa-run-status-queues"));
});

/**
 * What every agent is doing, and where. Queue lengths come from each listed thread's own detail
 * stream, so read this only while it is on screen.
 */
export function useRunStatus(): RunOverview & {
  readonly queues: ReadonlyMap<string, MemberQueue>;
  readonly isLocal: (environmentId: EnvironmentId) => boolean;
  readonly placeName: (environmentId: EnvironmentId) => string;
} {
  const { groups } = useGroupChats();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const readTrouble = useAgentTrouble();
  const localIds = useLocalEnvironmentIds();
  const overview = deriveRunOverview(groups, threads, {
    environmentIds: environments.map(({ environmentId }) => environmentId),
    connectedEnvironmentIds,
    readTrouble,
  });
  const keys = [...overview.running, ...overview.waiting, ...overview.unfinished]
    .filter(({ chat }) => chat.thread.source.handoffBlocked === true)
    .map(({ chat }) => chat.key)
    .toSorted();
  return {
    ...overview,
    queues: useAtomValue(queuesAtom(JSON.stringify(keys))),
    isLocal: (environmentId) => localIds.includes(environmentId),
    placeName: (environmentId) =>
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      environmentId,
  };
}
