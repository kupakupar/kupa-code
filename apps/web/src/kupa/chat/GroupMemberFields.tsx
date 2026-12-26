import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  type EnvironmentId,
  KUPA_ISOLATED_CODEX_INSTANCE_ID,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useManagedPolicy } from "~/state/managedPolicy";
import { runtimeModeLimitsTarget, useProviderRuntimeModeLimits } from "~/state/runtimeModeLimits";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
} from "~/components/chat/runtimeModeConfig";
import { TraitsPicker } from "~/components/chat/TraitsPicker";
import { attachesNewThreads } from "~/components/settings/CodexSetupSection.logic";
import { scheduledTaskDefaultModel } from "~/components/settings/scheduledTasksSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "~/components/settings/settingsLayout";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

/** The project's providers, and what a new member in it starts with. */
export function useMemberModelOptions(
  environmentId: EnvironmentId,
  project: EnvironmentProject | null,
) {
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const projectId = project?.id ?? null;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  // An agent whose CLI fails to run still lists its models, so its status has to rule it out.
  const working = entries.filter((entry) => entry.status !== "error");
  const startingChoice = (entry: (typeof entries)[number]) =>
    scheduledTaskDefaultModel(settings, project, [entry]);
  const isSeparateCodex = (entry: (typeof entries)[number]) =>
    entry.instanceId === KUPA_ISOLATED_CODEX_INSTANCE_ID;
  const isSharedCodex = (entry: (typeof entries)[number]) =>
    entry.driverKind === "codex" && entry.isDefault;
  // One Codex is enough: the shared one once it keeps new threads out of the Codex app's list, and
  // until then the separate one, which was set up for that.
  const spareCodex = working.some(
    (entry) =>
      isSharedCodex(entry) &&
      startingChoice(entry) !== null &&
      attachesNewThreads(settings.providerInstances?.[entry.instanceId]?.config),
  )
    ? isSeparateCodex
    : working.some((entry) => isSeparateCodex(entry) && startingChoice(entry) !== null)
      ? isSharedCodex
      : null;
  return {
    providers,
    settings,
    entries,
    defaultSelection: scheduledTaskDefaultModel(settings, project, working),
    /** One starting choice for every agent that is installed and signed in here. */
    readySelections: working
      .filter((entry) => !spareCodex?.(entry))
      .flatMap((entry) => startingChoice(entry) ?? []),
    /** Installed and turned on, but signed out, never checked, or failing to run. */
    unfinishedAgents: entries.filter(
      (entry) =>
        entry.enabled &&
        entry.installed &&
        (entry.status === "error" || startingChoice(entry) === null),
    ),
    defaultRuntimeMode: resolveProjectSettings(settings, projectId, project).settings
      .defaultRuntimeMode,
  };
}

export function MemberField({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Saves when focus leaves it. Key it by `value`, so a change made elsewhere shows. */
export function CommitInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const commit = async () => {
    const next = draft.trim();
    if (next === value) return;
    if (next === "" || !(await onCommit(next))) setDraft(value);
  };
  return (
    <Input
      size="sm"
      dir="auto"
      aria-label={label}
      maxLength={80}
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
    />
  );
}

/** Model, its own options, and permissions, exactly as the member's provider reports them. */
export function GroupMemberFields({
  environmentId,
  project,
  cwd,
  selection,
  runtimeMode,
  lockInstance = false,
  disabled,
  onSelectionChange,
  onRuntimeModeChange,
}: {
  environmentId: EnvironmentId;
  project: EnvironmentProject | null;
  cwd: string | null;
  selection: ModelSelection;
  runtimeMode: RuntimeMode;
  /** A session that has started keeps its provider. */
  lockInstance?: boolean;
  disabled: boolean;
  onSelectionChange: (selection: ModelSelection) => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { instanceId, model } = selection;
  const { providers, settings, entries } = useMemberModelOptions(environmentId, project);
  const managedPolicy = useManagedPolicy(environmentId);
  const limits = useProviderRuntimeModeLimits(
    runtimeModeLimitsTarget(environmentId, instanceId, cwd),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  const { mode, modes } = resolveCompatibleRuntimeMode(
    runtimeMode,
    entry?.snapshot.supportedRuntimeModes,
  );
  const modeOptions = resolveRuntimeModeOptions(modes, managedPolicy, m, limits);
  const current = modeOptions.find((option) => option.mode === mode);
  return (
    <>
      <MemberField label={<T>Model</T>}>
        <div className="flex min-w-0 flex-wrap gap-2">
          <ProviderModelPicker
            environmentId={environmentId}
            disabled={disabled}
            activeInstanceId={instanceId}
            model={model}
            lockedProvider={null}
            instanceEntries={
              lockInstance
                ? entries.filter((candidate) => candidate.instanceId === instanceId)
                : entries
            }
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              providers,
              instanceId,
              model,
            )}
            isComposerOwned={false}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onInstanceModelChange={(nextInstanceId, nextModel) => {
              if (nextInstanceId === instanceId && nextModel === model) return;
              onSelectionChange(createModelSelection(nextInstanceId, nextModel));
            }}
          />
          {entry === undefined ? null : (
            <TraitsPicker
              provider={entry.driverKind}
              models={entry.models}
              model={model}
              modelOptions={selection.options ?? []}
              allowPromptInjectedEffort={false}
              includePlanAgent={selectsPlanAgent(selection.options)}
              disabled={disabled}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onModelOptionsChange={(options) =>
                onSelectionChange(createModelSelection(instanceId, model, options))
              }
            />
          )}
        </div>
        {entry === undefined ? (
          <p className="text-xs text-warning">
            <T>This member's provider is not available right now.</T>
          </p>
        ) : null}
      </MemberField>
      <MemberField label={<T>Permissions</T>}>
        <Select
          value={mode}
          disabled={disabled}
          onValueChange={(next) => {
            if (next !== null && next !== runtimeMode) onRuntimeModeChange(next);
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Permissions`}>
            <SelectValue>{current?.label}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {modeOptions.map((option) => (
              <SelectItem
                key={option.mode}
                value={option.mode}
                disabled={option.disabledReason !== undefined}
              >
                <span className="flex flex-col">
                  <span>{option.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {option.disabledReason ?? option.description}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </MemberField>
    </>
  );
}
