import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts";

import { useServerConfigs } from "~/state/entities";
import type { IsTurnedOff } from "../model/rooms";

/** Whether an agent is off, by the rule its server applies when a message arrives. */
export function useIsTurnedOff(): IsTurnedOff {
  const configs = useServerConfigs();
  return ({ environmentId, projectId, modelSelection }) => {
    const settings = configs.get(environmentId)?.settings;
    return (
      settings !== undefined &&
      !resolveProjectProviderInstanceEnabled(settings, projectId, modelSelection.instanceId)
    );
  };
}
