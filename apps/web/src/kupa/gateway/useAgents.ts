import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { providersIgnoringCheckedAtAtom } from "~/state/server";

// Hooks cannot run once per environment, so one atom reads every environment's agents.
const agentsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    (JSON.parse(keys) as EnvironmentId[]).map((environmentId) => ({
      environmentId,
      providers: get(providersIgnoringCheckedAtAtom(environmentId)),
    })),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-kupa-agents")),
);

/** The agents set up on each of these environments. */
export const useAgents = (environmentIds: ReadonlyArray<EnvironmentId>) =>
  useAtomValue(agentsAtom(JSON.stringify(environmentIds)));
