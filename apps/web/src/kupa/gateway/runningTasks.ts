import { useAtomValue } from "@effect/atom-react";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import { isListedThreadLineage } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { createLocalKeepAliveEnvironmentIdsAtom, environmentThreadShells } from "~/state/threads";

const WORKING: ReadonlySet<string> = new Set(["preparing", "starting", "running", "waiting"]);

const localEnvironmentIdsAtom = createLocalKeepAliveEnvironmentIdsAtom(
  environmentCatalog.catalogValueAtom,
);

/** What quitting this app would interrupt, by name: the work of the servers it runs itself. */
const runningTaskNamesAtom = (() => {
  let previous: ReadonlyArray<string> = [];
  return Atom.make((get): ReadonlyArray<string> => {
    const next = get(localEnvironmentIdsAtom).flatMap((environmentId) =>
      get(environmentThreadShells.environmentThreadsAtom(environmentId))
        .filter(
          ({ status, lineage, pendingBackgroundTasks }) =>
            (WORKING.has(status) || (pendingBackgroundTasks?.length ?? 0) > 0) &&
            isListedThreadLineage(lineage),
        )
        .map(({ group, title }) => (group ? `${group.name} · ${title}` : title)),
    );
    if (!arrayElementsEqual(previous, next)) previous = next;
    return previous;
  }).pipe(Atom.withLabel("kupa-running-task-names"));
})();

/** The servers this app runs itself. A browser has none, and what it shows runs elsewhere. */
export const useLocalEnvironmentIds = () => useAtomValue(localEnvironmentIdsAtom);

export const useRunningTaskNames = (): ReadonlyArray<string> => useAtomValue(runningTaskNamesAtom);

/** Keeps the desktop app told what it would interrupt, so it can ask before it quits. */
export function useReportRunningTasks(): void {
  const names = useAtomValue(runningTaskNamesAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the list into the desktop process, which reads it when the user quits
  useEffect(() => {
    void window.desktopBridge?.setRunningTasks?.(names);
  }, [names]);
}
