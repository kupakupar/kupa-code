import {
  type EnvironmentId,
  KUPA_ISOLATED_CODEX_HOME,
  KUPA_ISOLATED_CODEX_INSTANCE_ID,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getDefaultProviderInstanceModel } from "../../providerInstances";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Its folder is fixed: another one could hold sessions that belong to the Codex app. */
export const ISOLATED_CODEX_FIXED_FIELDS: ReadonlySet<string> = new Set([
  "homePath",
  "shadowHomePath",
]);

const isolatedConfig = (displayName: string, binaryPath: string): ProviderInstanceConfig => ({
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  displayName,
  config: { homePath: KUPA_ISOLATED_CODEX_HOME, ...(binaryPath === "" ? {} : { binaryPath }) },
});

/**
 * Codex lists every session of its home folder as recent, whoever started it. A separate Codex
 * keeps new threads out of that list; what exists stays with the Codex that holds it.
 */
export function CodexSessionsSection({
  environmentId,
  instanceId,
  binaryPath,
  provider,
  readOnly,
  onCreate,
  onShow,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly provider: ServerProvider | undefined;
  readonly readOnly: boolean;
  readonly onCreate: (instance: ProviderInstanceConfig) => void;
  readonly onShow: () => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const isolated = settings.providerInstances?.[KUPA_ISOLATED_CODEX_INSTANCE_ID];

  if (instanceId !== KUPA_ISOLATED_CODEX_INSTANCE_ID) {
    return (
      <SettingsSection title={gt`Sessions`}>
        <SettingsRow
          title={gt`Separate sessions`}
          description={
            isolated === undefined
              ? gt`Threads that use this Codex are saved with those of the Codex app, so they show up in its recent list. Set up a separate Codex to keep new threads out of it. Existing threads stay here and still work.`
              : gt`Threads that use this Codex still show up in the Codex app. The separate Codex keeps new threads out of it. Existing threads stay here and still work.`
          }
          control={
            isolated === undefined ? (
              <Button
                size="sm"
                variant="outline"
                disabled={readOnly}
                onClick={() => onCreate(isolatedConfig(gt`Codex (separate)`, binaryPath))}
              >
                <T>Set up</T>
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={onShow}>
                <T>Show</T>
              </Button>
            )
          }
        />
      </SettingsSection>
    );
  }

  const signedIn = provider?.auth.status === "authenticated";
  const chosen = settings.defaultModelSelection;
  const isDefault = chosen?.instanceId === KUPA_ISOLATED_CODEX_INSTANCE_ID;
  const model =
    provider?.models.find(({ slug }) => slug === chosen?.model)?.slug ??
    (provider && getDefaultProviderInstanceModel([provider], instanceId));
  return (
    <SettingsSection title={gt`Sessions`}>
      <SettingsRow
        title={gt`Separate sessions`}
        description={
          <T>
            Sessions, their index and the sign-in are kept in{" "}
            <code className="text-foreground">
              <Var>{KUPA_ISOLATED_CODEX_HOME}</Var>
            </code>
            , apart from the Codex app. MCP servers, skills and your own rules are set up here
            separately. Rules in a project still apply.
          </T>
        }
      />
      <SettingsRow
        title={gt`Use for new threads`}
        description={
          signedIn || isDefault
            ? gt`New threads start with this Codex unless a project chooses another model. Existing threads keep theirs.`
            : gt`Sign in to this Codex first. Its sign-in is separate from the one of the Codex app.`
        }
        control={
          <Switch
            checked={isDefault}
            disabled={readOnly || (!isDefault && (!signedIn || model === undefined))}
            aria-label={gt`Use for new threads`}
            onCheckedChange={(checked) =>
              updateSettings({
                defaultModelSelection:
                  checked && model !== undefined ? { instanceId, model } : null,
              })
            }
          />
        }
      />
    </SettingsSection>
  );
}
