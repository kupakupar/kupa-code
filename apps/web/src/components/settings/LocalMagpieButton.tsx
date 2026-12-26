import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  KUPA_MAGPIE_QUOTAS_URL,
} from "@t3tools/contracts";
import { T } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { sourceIdFromUrl } from "./AddUsageLimitSourceDialog.logic";

const MAGPIE_NAME = "Magpie";

/** Adds the limits Magpie reports on the environment's own machine. It needs no address or key. */
export function LocalMagpieButton({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const sources = useEnvironmentSettings(environmentId, (settings) => settings.usageLimitSources);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  if (!permitted || Object.values(sources).some(({ url }) => url === KUPA_MAGPIE_QUOTAS_URL)) {
    return null;
  }
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() =>
        updateSettings({
          usageLimitSources: {
            [sourceIdFromUrl(KUPA_MAGPIE_QUOTAS_URL, sources, "http")]: {
              kind: "http",
              label: MAGPIE_NAME,
              url: KUPA_MAGPIE_QUOTAS_URL,
              managementKey: "",
              enabled: true,
            },
          },
        })
      }
    >
      <T>Show Magpie limits</T>
    </Button>
  );
}
