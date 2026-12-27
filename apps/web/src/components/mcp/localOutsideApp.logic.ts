import {
  type AuthMcpClientAccess,
  type EnvironmentId,
  isRuntimeModeAbove,
  KUPA_OUTSIDE_PROJECTS_MAX,
  type KupaOutsideAction,
  type KupaOutsideGrant,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { localEnvironmentMcpUrl } from "@t3tools/client-runtime/connection";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { mSource, msg, type Msg } from "gt-react";

import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import type { MessageResolver } from "~/i18n/messages";
import type { EnvironmentPresentation } from "~/state/environments";
import { accessConfig } from "../auth/ConnectAgentSurface";

export const OUTSIDE_APP_NAME_MAX_LENGTH = 100;

/** Ordered write actions an outside app can request on top of read-only access. */
export const KUPA_OUTSIDE_ACTION_ITEMS: ReadonlyArray<{
  readonly action: KupaOutsideAction;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    action: "organize",
    label: msg("Create groups and invite members"),
    description: msg("Start new groups and add members in the selected projects."),
  },
  {
    action: "send",
    label: msg("Send messages"),
    description: msg("Send tasks to one member or broadcast to a group."),
  },
  {
    action: "control",
    label: msg("Pause and resume"),
    description: msg("Pause a running task, then continue it from where it stopped."),
  },
];

/** Write permission tiers ordered from lowest to highest. */
export const OUTSIDE_WRITE_LEVELS: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export function isLocalMachineEnvironment(input: {
  readonly environment: EnvironmentPresentation;
  readonly primaryEnvironmentId: EnvironmentId | null;
}): boolean {
  return (
    input.environment.environmentId === input.primaryEnvironmentId ||
    isDesktopLocalConnectionTarget(input.environment.entry.target)
  );
}

/**
 * Local outside-app onboarding is offered only for this computer, once connected, when the server
 * advertises `outsideProjectGrants`, has groups on and exposes a loopback MCP URL.
 */
export function canOfferLocalOutsideApp(input: {
  readonly environment: EnvironmentPresentation | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
}): { readonly mcpUrl: string } | null {
  const { environment, primaryEnvironmentId } = input;
  if (environment === null) return null;
  if (!isLocalMachineEnvironment({ environment, primaryEnvironmentId })) return null;
  if (environment.connection.phase !== "connected") return null;
  if (environment.serverConfig?.environment.capabilities.outsideProjectGrants !== true) return null;
  // With groups off the server hides every tool this grant opens.
  if (!environment.serverConfig.settings.threadGroupsEnabled) return null;
  const mcpUrl = localEnvironmentMcpUrl({ entry: environment.entry });
  if (mcpUrl === null) return null;
  try {
    return isLoopbackHost(new URL(mcpUrl).hostname) ? { mcpUrl } : null;
  } catch {
    return null;
  }
}

export function eligibleOutsideProjects(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): ReadonlyArray<EnvironmentProject> {
  return projects
    .filter(
      (project) =>
        project.environmentId === environmentId && project.archivedAt == null && !project.isScratch,
    )
    .toSorted((left, right) => left.title.localeCompare(right.title));
}

export function defaultSelectedProjectIds(
  projects: ReadonlyArray<Pick<EnvironmentProject, "id">>,
): ReadonlyArray<ProjectId> {
  return projects.length === 1 ? [projects[0]!.id] : [];
}

export function toggleOutsideProjectSelection(
  current: ReadonlyArray<ProjectId>,
  projectId: ProjectId,
  checked: boolean,
): ReadonlyArray<ProjectId> {
  if (!checked) {
    return current.filter((id) => id !== projectId);
  }
  if (current.includes(projectId) || current.length >= KUPA_OUTSIDE_PROJECTS_MAX) {
    return current;
  }
  return [...current, projectId];
}

export function toggleOutsideActionSelection(
  current: ReadonlyArray<KupaOutsideAction>,
  action: KupaOutsideAction,
  checked: boolean,
): ReadonlyArray<KupaOutsideAction> {
  const set = new Set(current);
  if (checked) set.add(action);
  else set.delete(action);
  return KUPA_OUTSIDE_ACTION_ITEMS.map((item) => item.action).filter((candidate) =>
    set.has(candidate),
  );
}

/**
 * Resolves the effective access level for an outside app grant:
 * - No actions checked -> always `"read-only"`.
 * - Any action checked -> picked write level if grantable, else lowest grantable write level.
 */
export function resolveOutsideAppAccess(input: {
  readonly actions: ReadonlyArray<KupaOutsideAction>;
  readonly pickedWriteLevel: RuntimeMode | null;
  readonly disabledLevels: ReadonlyMap<AuthMcpClientAccess, string>;
}): AuthMcpClientAccess | null {
  if (input.actions.length === 0) {
    return input.disabledLevels.has("read-only") ? null : "read-only";
  }
  if (input.pickedWriteLevel !== null && !input.disabledLevels.has(input.pickedWriteLevel)) {
    return input.pickedWriteLevel;
  }
  return OUTSIDE_WRITE_LEVELS.find((level) => !input.disabledLevels.has(level)) ?? null;
}

export interface UnreachableGroupMember {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly groupName: string;
  readonly runtimeMode: RuntimeMode;
}

/**
 * Group members in the selected projects whose permission mode exceeds the chosen write cap, so
 * the user sees upfront who this app will not be able to reach.
 */
export function findUnreachableGroupMembers(input: {
  readonly threads: ReadonlyArray<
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
  readonly environmentId: EnvironmentId;
  readonly selectedProjectIds: ReadonlyArray<ProjectId>;
  readonly actions: ReadonlyArray<KupaOutsideAction>;
  readonly access: AuthMcpClientAccess | null;
}): ReadonlyArray<UnreachableGroupMember> {
  if (input.actions.length === 0 || input.access === null || input.access === "read-only") {
    return [];
  }
  const selected = new Set(input.selectedProjectIds);
  if (selected.size === 0) return [];
  const cap = input.access;
  return input.threads
    .filter(
      (thread) =>
        thread.environmentId === input.environmentId &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        thread.group != null &&
        selected.has(thread.projectId) &&
        isRuntimeModeAbove(thread.runtimeMode, cap),
    )
    .map((thread) => ({
      threadId: thread.id,
      title: thread.title,
      groupName: thread.group!.name,
      runtimeMode: thread.runtimeMode,
    }))
    .toSorted(
      (left, right) =>
        left.groupName.localeCompare(right.groupName) || left.title.localeCompare(right.title),
    );
}

export const joinOutsideNames = (names: ReadonlyArray<string>, locale: string | undefined) =>
  new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(names);

export function formatOutsideAppActionsSummary(
  input: {
    readonly locale: string | undefined;
    readonly access: AuthMcpClientAccess;
    readonly grant?: KupaOutsideGrant | undefined;
  },
  resolve: MessageResolver = mSource,
): string {
  const { access, grant, locale } = input;
  const levelLabel = resolve(accessConfig[access].label);
  if (grant === undefined) {
    return levelLabel;
  }
  if (grant.actions.length === 0) {
    return resolve(msg("Read only"));
  }
  const actionLabels = KUPA_OUTSIDE_ACTION_ITEMS.filter((item) =>
    grant.actions.includes(item.action),
  ).map((item) => resolve(item.label));
  const joined = joinOutsideNames(actionLabels, locale);
  return resolve(msg`${{ actions: joined }} · up to ${{ level: levelLabel }}`);
}

export function formatOutsideAppProjectsSummary(
  input: {
    readonly grant?: KupaOutsideGrant | undefined;
    readonly projectNamesById: ReadonlyMap<ProjectId, string>;
    readonly projectsLoaded: boolean;
    readonly locale: string | undefined;
  },
  resolve: MessageResolver = mSource,
): { readonly text: string; readonly fullList: string | null } {
  const { grant, projectNamesById, projectsLoaded, locale } = input;
  if (grant === undefined) {
    return { text: resolve(msg("Entire Kupa Code")), fullList: null };
  }
  const count = grant.projectIds.length;
  if (!projectsLoaded) {
    const text = count === 1 ? resolve(msg("1 project")) : resolve(msg`${{ count }} projects`);
    return { text, fullList: null };
  }
  const names = grant.projectIds.map(
    (projectId) => projectNamesById.get(projectId) ?? resolve(msg("Removed project")),
  );
  if (names.length <= 2) {
    return { text: joinOutsideNames(names, locale), fullList: null };
  }
  const shown = joinOutsideNames(names.slice(0, 2), locale);
  const rest = names.length - 2;
  return {
    text: resolve(msg`${{ names: shown }} +${{ count: rest }}`),
    fullList: joinOutsideNames(names, locale),
  };
}
