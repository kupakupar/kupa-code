import {
  type EnvironmentId,
  KUPA_ISOLATED_CODEX_HOME,
  KUPA_ISOLATED_CODEX_INSTANCE_ID,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getDefaultProviderInstanceModel } from "../../providerInstances";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { attachesNewThreads, canAttachThreads } from "./CodexSetupSection.logic";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Its folder is fixed: another one could hold sessions that belong to the Codex app. */
export const ISOLATED_CODEX_FIXED_FIELDS: ReadonlySet<string> = new Set([
  "homePath",
  "shadowHomePath",
]);

/**
 * Codex lists every session of its home folder as recent, whoever started it. New threads can be
 * kept out of that list without leaving the Codex the user is signed in to. A Codex with a folder
 * of its own, set up in an earlier version, still works.
 */
export function CodexSessionsSection({
  environmentId,
  instanceId,
  config,
  provider,
  readOnly,
  onChange,
  onShow,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly config: unknown;
  readonly provider: ServerProvider | undefined;
  readonly readOnly: boolean;
  readonly onChange: (config: Record<string, unknown>) => void;
  readonly onShow: () => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);

  if (instanceId !== KUPA_ISOLATED_CODEX_INSTANCE_ID) {
    const attached = attachesNewThreads(config);
    const supported = canAttachThreads(provider?.version);
    return (
      <SettingsSection title={gt`Sessions`}>
        <SettingsRow
          title={gt`Keep new threads out of the Codex app`}
          description={
            !supported && provider?.version
              ? gt`Needs Codex 0.180 or newer. This one is ${{ version: provider.version }}.`
              : attached
                ? gt`New threads show up only in Kupa Code, not in the recent list of the Codex app. They still use this Codex's sign-in, memory, skills, MCP servers, rules and permissions. If you turn this off, later threads show up there again.`
                : gt`Threads you start here also show up in the recent list of the Codex app. Turn this on to keep new ones out of it. They still use this Codex's sign-in, memory, skills, MCP servers, rules and permissions, and existing threads do not change.`
          }
          control={
            <Switch
              checked={attached}
              disabled={readOnly || (!supported && !attached)}
              aria-label={gt`Keep new threads out of the Codex app`}
              onCheckedChange={(checked) =>
                onChange({
                  ...(typeof config === "object" ? config : null),
                  attachNewThreads: checked,
                })
              }
            />
          }
        />
        {settings.providerInstances?.[KUPA_ISOLATED_CODEX_INSTANCE_ID] === undefined ? null : (
          <SettingsRow
            title={gt`Separate sessions`}
            description={gt`You also set up a separate Codex, with a sign-in and settings of its own. Its threads still work.`}
            control={
              <Button size="sm" variant="outline" onClick={onShow}>
                <T>Show</T>
              </Button>
            }
          />
        )}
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
