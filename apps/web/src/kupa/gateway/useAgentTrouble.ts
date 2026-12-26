import { useAtomValue } from "@effect/atom-react";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts";

import { useServerConfigs } from "~/state/entities";
import { providersByEnvironmentIgnoringCheckedAtAtom } from "~/state/server";
import { agentTrouble } from "../model/agentTrouble";
import type { ReadAgentTrouble } from "../model/rooms";

/** Why an agent cannot take on work, by what its server applies and last reported. */
export function useAgentTrouble(): ReadAgentTrouble {
  const configs = useServerConfigs();
  const providers = useAtomValue(providersByEnvironmentIgnoringCheckedAtAtom);
  return ({ environmentId, projectId, modelSelection: { instanceId } }) => {
    const settings = configs.get(environmentId)?.settings;
    if (
      settings !== undefined &&
      !resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)
    ) {
      return "turned-off";
    }
    return agentTrouble(
      providers.get(environmentId)?.find((provider) => provider.instanceId === instanceId),
    );
  };
}
