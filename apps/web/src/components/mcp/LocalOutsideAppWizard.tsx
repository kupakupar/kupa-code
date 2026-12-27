import {
  type AuthMcpClientAccess,
  type AuthPairingCredentialResult,
  KUPA_OUTSIDE_PROJECTS_MAX,
  type KupaOutsideAction,
  type KupaOutsideGrant,
  parseKupaOutsideCode,
  type ProjectId,
  type RuntimeMode,
} from "@t3tools/contracts";
import type { OutsideAppCodeRequest } from "@t3tools/client-runtime/state/peerPairingCode";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import * as Result from "effect/Result";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { AlertTriangleIcon, CheckIcon, CopyIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import type { EnvironmentPresentation } from "~/state/environments";
import { mintOutsideAppCodeOn } from "~/state/peerPairingCode";
import { useEnvironmentShellStatus } from "~/state/shell";
import { isThreadRouteSnapshotAuthoritative } from "~/threadRoutes";
import { AccessOption, accessConfig } from "../auth/ConnectAgentSurface";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardSteps } from "../ui/wizard";
import {
  defaultSelectedProjectIds,
  eligibleOutsideProjects,
  findUnreachableGroupMembers,
  formatOutsideAppActionsSummary,
  joinOutsideNames,
  KUPA_OUTSIDE_ACTION_ITEMS,
  OUTSIDE_APP_NAME_MAX_LENGTH,
  OUTSIDE_WRITE_LEVELS,
  resolveOutsideAppAccess,
  toggleOutsideActionSelection,
  toggleOutsideProjectSelection,
} from "./localOutsideApp.logic";
import { closeUseInAnotherApp } from "./useInAnotherAppDialogStore";
import { CopyRow, ManageAccessButton, useGrantableLevels } from "./mcpWizardParts";

const LOCAL_STEPS = [
  msg({ context: "wizard step: name the app and choose projects" })`App & projects`,
  msg({ context: "wizard step: choose the access level" })`Access`,
  msg({ context: "wizard step: copy address and code to connect the app" })`Connect`,
] as const;

const MAX_SHOWN_UNREACHABLE_MEMBERS = 6;

interface MintedOutsideCode {
  readonly credential: string;
  readonly expiresAt: number;
  readonly label: string;
  readonly access: AuthMcpClientAccess;
  readonly grant: KupaOutsideGrant;
  readonly projectNames: ReadonlyArray<string>;
}

export type LocalOutsideAppMint = (
  request: OutsideAppCodeRequest,
) => Promise<Result.Result<AuthPairingCredentialResult, unknown>>;

export function LocalOutsideAppWizard({
  environment,
  mcpUrl,
  title,
  onBackToCloud,
}: {
  readonly environment: EnvironmentPresentation;
  readonly mcpUrl: string;
  readonly title: string;
  readonly onBackToCloud?: (() => void) | undefined;
}) {
  const levels = useGrantableLevels(environment);
  const allProjects = useProjects();
  const allThreads = useQuietThreadShells();
  const shellStatus = useEnvironmentShellStatus(environment.environmentId);
  const shellLive = isThreadRouteSnapshotAuthoritative(shellStatus);

  return (
    <LocalOutsideAppWizardView
      environment={environment}
      mcpUrl={mcpUrl}
      title={title}
      onBackToCloud={onBackToCloud}
      levels={levels}
      allProjects={allProjects}
      allThreads={allThreads}
      shellLive={shellLive}
      onMint={(request) => mintOutsideAppCodeOn(environment.environmentId, request)}
    />
  );
}

export function LocalOutsideAppWizardView({
  environment,
  mcpUrl,
  title,
  onBackToCloud,
  levels,
  allProjects,
  allThreads,
  shellLive,
  onMint,
}: {
  readonly environment: EnvironmentPresentation;
  readonly mcpUrl: string;
  readonly title: string;
  readonly onBackToCloud?: (() => void) | undefined;
  readonly levels: ReadonlyMap<AuthMcpClientAccess, string>;
  readonly allProjects: ReadonlyArray<EnvironmentProject>;
  readonly allThreads: ReadonlyArray<
    Pick<
      EnvironmentThreadShell,
      | "environmentId"
      | "id"
      | "projectId"
      | "title"
      | "runtimeMode"
      | "archivedAt"
      | "deletedAt"
      | "group"
    >
  >;
  readonly shellLive: boolean;
  readonly onMint: LocalOutsideAppMint;
}) {
  const gt = useGT();
  const m = useMessages();
  const nameInputId = useId();
  const projects = eligibleOutsideProjects(allProjects, environment.environmentId);

  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [appName, setAppName] = useState("");
  const [pickedProjectIds, setPickedProjectIds] = useState<ReadonlyArray<ProjectId> | null>(null);
  const [actions, setActions] = useState<ReadonlyArray<KupaOutsideAction>>([]);
  const [pickedWriteLevel, setPickedWriteLevel] = useState<RuntimeMode | null>(null);
  const [minting, setMinting] = useState(false);
  const [mintError, setMintError] = useState<string | null>(null);
  const [minted, setMinted] = useState<MintedOutsideCode | null>(null);

  const invalidateMinted = () => {
    setMinted(null);
    setMintError(null);
  };

  const availableProjectIds = new Set(projects.map((project) => project.id));
  const selectedProjectIds =
    pickedProjectIds === null
      ? defaultSelectedProjectIds(projects)
      : pickedProjectIds.filter((id) => availableProjectIds.has(id));
  const selectedProjectSet = new Set(selectedProjectIds);
  const atProjectLimit = selectedProjectIds.length >= KUPA_OUTSIDE_PROJECTS_MAX;

  const access = resolveOutsideAppAccess({
    actions,
    pickedWriteLevel,
    disabledLevels: levels,
  });

  const unreachableAt = (level: AuthMcpClientAccess | null) =>
    findUnreachableGroupMembers({
      threads: allThreads,
      environmentId: environment.environmentId,
      selectedProjectIds,
      actions,
      access: level,
    });
  const unreachableMembers = unreachableAt(access);

  const trimmedName = appName.trim();
  const readOnlyDenial = levels.get("read-only");
  const accessDenial =
    access === null
      ? (readOnlyDenial ??
        OUTSIDE_WRITE_LEVELS.map((level) => levels.get(level)).find(
          (reason): reason is string => reason !== undefined,
        ) ??
        gt`This device cannot issue a sign-in code for ${{ environment: environment.label }}.`)
      : null;

  const canContinueToAccess = trimmedName.length > 0 && selectedProjectIds.length > 0;
  const canMint = !minting && canContinueToAccess && access !== null;

  // Leaving the first step settles the projects, so a preselected one cannot turn into another.
  const goTo = (next: 0 | 1 | 2) => {
    if (step === 0) setPickedProjectIds(selectedProjectIds);
    setStep(next);
  };

  const runMint = async () => {
    if (!canMint || access === null) return;
    setMinting(true);
    setMintError(null);
    const grant: KupaOutsideGrant = {
      projectIds: selectedProjectIds,
      actions,
    };
    const result = await onMint({
      label: trimmedName,
      access,
      grant,
    });
    setMinting(false);
    if (
      Result.isSuccess(result) &&
      result.success.grant !== undefined &&
      parseKupaOutsideCode(result.success.credential) !== undefined
    ) {
      const nameById = new Map(projects.map((project) => [project.id, project.title]));
      setMinted({
        credential: result.success.credential,
        expiresAt: result.success.expiresAt.epochMilliseconds,
        label: trimmedName,
        access,
        grant: result.success.grant,
        projectNames: result.success.grant.projectIds.map(
          (id) => nameById.get(id) ?? gt`Removed project`,
        ),
      });
      setStep(2);
      return;
    }
    setMintError(
      gt`Could not create a project-limited code on ${{ environment: environment.label }}. Nothing was issued. Try again.`,
    );
  };

  return (
    <>
      <WizardHeader title={title}>
        <WizardSteps
          steps={LOCAL_STEPS.map((label) => m(label))}
          currentStep={step}
          isStepDisabled={(index) =>
            (index === 1 && !canContinueToAccess) || (index === 2 && minted === null)
          }
          onStepChange={(index) => goTo(index as 0 | 1 | 2)}
        />
      </WizardHeader>
      <WizardPanel>
        {step === 0 ? (
          <form
            id="local-outside-app-projects-form"
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (canContinueToAccess) goTo(1);
            }}
          >
            <div className="space-y-1.5">
              <label htmlFor={nameInputId} className="block text-sm font-medium text-foreground">
                <T>App name</T>
              </label>
              <Input
                id={nameInputId}
                nativeInput
                autoFocus
                maxLength={OUTSIDE_APP_NAME_MAX_LENGTH}
                value={appName}
                onChange={(event) => {
                  setAppName(event.currentTarget.value);
                  invalidateMinted();
                }}
                placeholder={gt`e.g. Local assistant`}
                disabled={minting}
              />
              <p className="text-xs text-muted-foreground">
                <T>Shown on messages this app sends and in Sharing & access.</T>
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-foreground">
                  <T>Projects</T>
                </span>
                {projects.length > 1 ? (
                  <span className="text-xs text-muted-foreground">
                    {gt`${{ count: selectedProjectIds.length }} / ${{ max: KUPA_OUTSIDE_PROJECTS_MAX }} selected`}
                  </span>
                ) : null}
              </div>
              {projects.length === 0 ? (
                !shellLive ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                  >
                    <Spinner size="xs" tone="muted" />
                    <T>Loading projects…</T>
                  </p>
                ) : (
                  <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                    <T>Add a project on this computer before connecting an outside app.</T>
                  </p>
                )
              ) : (
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border/70 bg-card/40 p-2">
                  {projects.map((project) => {
                    const checked = selectedProjectSet.has(project.id);
                    const disabled = minting || (!checked && atProjectLimit);
                    return (
                      <label
                        key={project.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50",
                          disabled && "cursor-not-allowed opacity-50",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(next) => {
                            setPickedProjectIds(
                              toggleOutsideProjectSelection(
                                selectedProjectIds,
                                project.id,
                                next === true,
                              ),
                            );
                            invalidateMinted();
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate text-foreground">
                          {project.title}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {atProjectLimit ? (
                  <T>
                    Up to <Var>{KUPA_OUTSIDE_PROJECTS_MAX}</Var> projects can be selected.
                  </T>
                ) : (
                  <T>Only selected projects are shared; projects added later stay off-limits.</T>
                )}
              </p>
            </div>
          </form>
        ) : step === 1 ? (
          <form
            id="local-outside-app-access-form"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void runMint();
            }}
          >
            <div className="space-y-2">
              <div>
                <span className="block text-sm font-medium text-foreground">
                  <T>What it may do</T>
                </span>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Read only by default: can view groups, members, public progress, approval cards,
                    and results.
                  </T>
                </p>
              </div>
              <div className="space-y-1.5">
                {KUPA_OUTSIDE_ACTION_ITEMS.map((item) => {
                  const checked = actions.includes(item.action);
                  return (
                    <label
                      key={item.action}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/70 bg-card/40 px-3 py-2 hover:bg-muted/40"
                    >
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        disabled={minting}
                        onCheckedChange={(next) => {
                          setActions((current) =>
                            toggleOutsideActionSelection(current, item.action, next === true),
                          );
                          invalidateMinted();
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground">
                          {m(item.label)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {m(item.description)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {actions.length > 0 ? (
              <div className="space-y-2">
                <div>
                  <span
                    id="local-outside-member-level-label"
                    className="block text-sm font-medium text-foreground"
                  >
                    <T>Highest member permission it may reach</T>
                  </span>
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Group members running above this level cannot be messaged or controlled by
                      this app.
                    </T>
                  </p>
                </div>
                <RadioGroup
                  aria-labelledby="local-outside-member-level-label"
                  value={access === "read-only" ? null : access}
                  onValueChange={(value) => {
                    setPickedWriteLevel(value as RuntimeMode);
                    invalidateMinted();
                  }}
                >
                  {OUTSIDE_WRITE_LEVELS.map((level) => {
                    const missed = unreachableAt(level).length;
                    return (
                      <AccessOption
                        key={level}
                        access={level}
                        selected={level === access}
                        disabledReason={levels.get(level)}
                        description={
                          level === "full-access"
                            ? gt`Runs commands and edits files without asking`
                            : missed > 0
                              ? gt`Group members out of reach: ${{ count: missed }}`
                              : null
                        }
                      />
                    );
                  })}
                </RadioGroup>

                {unreachableMembers.length > 0 ? (
                  <Alert variant="warning" size="compact">
                    <AlertTriangleIcon className="size-4 shrink-0" />
                    <AlertTitle>
                      <T>Some group members cannot be reached</T>
                    </AlertTitle>
                    <AlertDescription>
                      <p>
                        <T>
                          These members run above the chosen level, so this app will not be able to
                          message or control them:
                        </T>
                      </p>
                      <ul className="mt-1 list-disc space-y-0.5 ps-4">
                        {unreachableMembers
                          .slice(0, MAX_SHOWN_UNREACHABLE_MEMBERS)
                          .map((member) => (
                            <li key={member.threadId}>
                              {gt`${{ group: member.groupName }} · ${{ member: member.title }} (${{ level: m(accessConfig[member.runtimeMode].label) }})`}
                            </li>
                          ))}
                      </ul>
                      {unreachableMembers.length > MAX_SHOWN_UNREACHABLE_MEMBERS ? (
                        <p className="mt-1">
                          {gt`And ${{ count: unreachableMembers.length - MAX_SHOWN_UNREACHABLE_MEMBERS }} more.`}
                        </p>
                      ) : null}
                    </AlertDescription>
                  </Alert>
                ) : null}
              </div>
            ) : null}

            {accessDenial !== null ? (
              <Alert variant="error" size="compact">
                <AlertDescription>{accessDenial}</AlertDescription>
              </Alert>
            ) : null}

            {mintError !== null ? (
              <Alert variant="error" size="compact">
                <AlertDescription>{mintError}</AlertDescription>
              </Alert>
            ) : null}
          </form>
        ) : minted !== null ? (
          <LocalOutsideConnectStep
            mcpUrl={mcpUrl}
            minted={minted}
            minting={minting}
            mintError={mintError}
            onReissue={() => void runMint()}
          />
        ) : null}
      </WizardPanel>
      <WizardFooter
        leading={
          step === 2 ? (
            <ManageAccessButton environment={environment} />
          ) : step === 0 && onBackToCloud !== undefined ? (
            <Button variant="ghost" onClick={onBackToCloud}>
              <T>Cloud apps</T>
            </Button>
          ) : undefined
        }
      >
        {step === 0 ? (
          <Button
            type="submit"
            form="local-outside-app-projects-form"
            disabled={!canContinueToAccess}
          >
            <T>Next</T>
          </Button>
        ) : step === 1 ? (
          <>
            <Button variant="outline" onClick={() => setStep(0)}>
              <T>Back</T>
            </Button>
            <Button type="submit" form="local-outside-app-access-form" disabled={!canMint}>
              {minting ? gt`Getting code…` : gt`Get code`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => setStep(1)}>
              <T>Back</T>
            </Button>
            <Button onClick={closeUseInAnotherApp}>
              <T>Done</T>
            </Button>
          </>
        )}
      </WizardFooter>
    </>
  );
}

function LocalOutsideConnectStep({
  mcpUrl,
  minted,
  minting,
  mintError,
  onReissue,
}: {
  readonly mcpUrl: string;
  readonly minted: MintedOutsideCode;
  readonly minting: boolean;
  readonly mintError: string | null;
  readonly onReissue: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: namedClipboardTarget(gt`setup note`),
  });
  const now = useNowSecond();
  const live = now < minted.expiresAt;
  const left = Math.max(0, Math.floor((minted.expiresAt - now) / 1000));
  const actionsSummary = formatOutsideAppActionsSummary(
    { access: minted.access, grant: minted.grant, locale },
    m,
  );
  const setupNote = [
    gt`Connect to Kupa Code over MCP (HTTP, OAuth sign-in).`,
    gt`Address: ${{ address: mcpUrl }}`,
    gt`Sign-in code: ${{ code: minted.credential }} (one use, expires in a few minutes)`,
    gt`Enter the code on the sign-in page that opens and approve. Then call kupa_projects to see what you may do.`,
  ].join("\n");

  return (
    <section className="space-y-4">
      <div className="space-y-1 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 text-xs">
        <p className="font-medium text-foreground">{minted.label}</p>
        <p className="text-muted-foreground">
          {gt`Projects: ${{ projects: joinOutsideNames(minted.projectNames, locale) }}`}
        </p>
        <p className="text-muted-foreground">{gt`Access: ${{ access: actionsSummary }}`}</p>
      </div>

      <CopyRow label={gt`Local address`} value={mcpUrl} />

      <div className="space-y-1.5">
        {live ? (
          <>
            <CopyRow label={gt({ context: "approval code" })`Code`} value={minted.credential} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {gt`Expires ${{ time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` }} · one use`}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyToClipboard(setupNote, undefined)}
              >
                {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                <T>Copy setup note</T>
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              <T>The code expired.</T>
            </p>
            <Button size="sm" variant="outline" disabled={minting} onClick={onReissue}>
              {minting ? gt`Getting code…` : gt`New code`}
            </Button>
          </div>
        )}
        {mintError !== null ? (
          <p className="text-xs text-destructive-foreground">{mintError}</p>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground">
        <T>
          Add this address as an OAuth MCP server in your app, or paste the setup note to an AI
          assistant. When the sign-in page opens in your browser, enter the code to approve.
        </T>
      </p>
    </section>
  );
}
