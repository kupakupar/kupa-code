import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  type EnvironmentId,
  type KupaRequirement,
  KupaRequirementError,
  type UpdateKupaRequirementInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { createContext, useContext, useEffect } from "react";

import { toastManager } from "~/components/ui/toast";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { environmentSessionStatesAtom, sessionHasScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { deriveActionableRequirements, type RequirementTask } from "../model/inbox";
import {
  mergeRequirements,
  type Requirement,
  type RequirementList,
  type RequirementScope,
  requirementScopes,
  requirementTitle,
} from "../model/requirements";
import type { GroupChat, GroupChatMember } from "../model/types";

const isRequirementError = Schema.is(KupaRequirementError);

type RequirementListAtomResult = AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>;

interface RequirementServerConfig {
  readonly environment: {
    readonly capabilities: { readonly kupaRequirements?: boolean };
  };
}

export interface RequirementsGateway {
  readonly listAtom: (
    scope: RequirementScope,
    groupId: string,
  ) => Atom.Atom<RequirementListAtomResult>;
  readonly connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly serverConfigsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, RequirementServerConfig>>;
  readonly sessionStatesAtom: (
    idsKey: string,
  ) => Atom.Atom<ReadonlyArray<AsyncResult.AsyncResult<AuthSessionState, unknown>>>;
  readonly updateRequirement?: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: UpdateKupaRequirementInput;
  }) => Promise<AtomCommandResult<void, unknown>>;
}

const defaultRequirementsGateway: RequirementsGateway = {
  listAtom: ({ environmentId, projectId }, groupId) =>
    orchestrationEnvironment.kupaRequirements({ environmentId, input: { projectId, groupId } }),
  connectedEnvironmentIdsAtom: environmentSummaries.connectedEnvironmentIdsAtom,
  serverConfigsAtom: environmentPresentations.serverConfigsAtom,
  sessionStatesAtom: environmentSessionStatesAtom,
};

export const RequirementsGatewayContext = createContext<RequirementsGateway>(
  defaultRequirementsGateway,
);

interface ScopedRequirementEntry extends RequirementList {
  readonly fresh: boolean;
  readonly failed: boolean;
  readonly waiting: boolean;
  readonly outdated: boolean;
  readonly initial: boolean;
}

const listsAtomByGateway = new WeakMap<
  RequirementsGateway,
  ReturnType<typeof createListsAtomFamily>
>();

function createListsAtomFamily(gateway: RequirementsGateway) {
  // Hooks cannot run once per project, so one atom reads every project the group works in.
  return Atom.family((key: string) => {
    const asked = JSON.parse(key) as ReadonlyArray<{
      groupId: string;
      scopes: ReadonlyArray<RequirementScope>;
    }>;
    return Atom.make((get) =>
      asked.map(({ groupId, scopes }) =>
        scopes.map((scope): ScopedRequirementEntry => {
          const result = get(gateway.listAtom(scope, groupId));
          const requirements = Option.getOrNull(AsyncResult.value(result));
          const waiting = AsyncResult.isWaiting(result);
          const failed = AsyncResult.isFailure(result);
          const initial = AsyncResult.isInitial(result);
          // Only a live, non-waiting Success counts as fresh for completeness and write safety;
          // stale previousSuccess on Failure or waiting stays visible read-only.
          const fresh = AsyncResult.isSuccess(result) && !waiting;
          return {
            scope,
            requirements,
            fresh,
            failed,
            waiting,
            outdated: false,
            initial,
          };
        }),
      ),
    ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-requirements"));
  });
}

function getListsAtom(gateway: RequirementsGateway, key: string) {
  let family = listsAtomByGateway.get(gateway);
  if (family === undefined) {
    family = createListsAtomFamily(gateway);
    listsAtomByGateway.set(gateway, family);
  }
  return family(key);
}

const scopeKey = ({ environmentId, projectId }: RequirementScope) =>
  `${environmentId}:${projectId}`;

function dedupeScopes(scopes: ReadonlyArray<RequirementScope>): ReadonlyArray<RequirementScope> {
  const byKey = new Map<string, RequirementScope>();
  for (const scope of scopes) {
    byKey.set(scopeKey(scope), scope);
  }
  return [...byKey.values()];
}

function isOutdatedScope(
  configs: ReadonlyMap<EnvironmentId, RequirementServerConfig>,
  { environmentId }: RequirementScope,
): boolean {
  const config = configs.get(environmentId);
  return config != null && config.environment.capabilities.kupaRequirements !== true;
}

function isGroupListIncomplete(groupLists: ReadonlyArray<ScopedRequirementEntry>): boolean {
  return (
    groupLists.some(
      ({ fresh, outdated, initial, failed }) => !fresh && !outdated && (!initial || failed),
    ) ||
    (groupLists.some(({ outdated }) => outdated) && groupLists.some(({ outdated }) => !outdated))
  );
}

/** Shared operate-permission lookup across all environments referenced by these groups. */
function useOperableRequirementEnvironments(
  groups: ReadonlyArray<GroupChat>,
  gateway: RequirementsGateway,
): ReadonlySet<EnvironmentId> {
  const environmentIds = [
    ...new Set(
      groups.flatMap((group) => group.members.map(({ threadRef }) => threadRef.environmentId)),
    ),
  ];
  const sessions = useAtomValue(gateway.sessionStatesAtom(environmentIdsKey(environmentIds)));
  return new Set<EnvironmentId>(
    environmentIds.filter((_, index) => {
      const session = sessions[index];
      return session !== undefined && sessionHasScope(session, AuthOrchestrationOperateScope);
    }),
  );
}

function canOperateAllScopes(
  scopes: ReadonlyArray<RequirementScope>,
  operableEnvironments: ReadonlySet<EnvironmentId>,
): boolean {
  return (
    scopes.length > 0 &&
    scopes.every(({ environmentId }) => operableEnvironments.has(environmentId))
  );
}

/**
 * Re-checks live registry state right before sending any mutation so partial cross-environment
 * writes cannot fire if a scope lost permission, disconnected, failed refresh, or is waiting.
 */
function canSubmitToScopes(
  registry: AtomRegistry.AtomRegistry,
  gateway: RequirementsGateway,
  groupId: string,
  scopes: ReadonlyArray<RequirementScope>,
): boolean {
  const uniqueScopes = dedupeScopes(scopes);
  if (uniqueScopes.length === 0) return false;
  const connected = new Set(registry.get(gateway.connectedEnvironmentIdsAtom));
  const configs = registry.get(gateway.serverConfigsAtom);
  const environmentIds = [...new Set(uniqueScopes.map(({ environmentId }) => environmentId))];
  const sessions = registry.get(gateway.sessionStatesAtom(environmentIdsKey(environmentIds)));
  const operable = new Set<EnvironmentId>(
    environmentIds.filter((_, index) => {
      const session = sessions[index];
      return session !== undefined && sessionHasScope(session, AuthOrchestrationOperateScope);
    }),
  );

  for (const scope of uniqueScopes) {
    if (!connected.has(scope.environmentId)) return false;
    if (isOutdatedScope(configs, scope)) return false;
    if (!operable.has(scope.environmentId)) return false;
    const result = registry.get(gateway.listAtom(scope, groupId));
    if (!AsyncResult.isSuccess(result) || AsyncResult.isWaiting(result)) return false;
  }
  return true;
}

interface ScopeProgressEntry {
  progress: string | undefined;
  subscribers: number;
}

const progressByRegistry = new WeakMap<
  AtomRegistry.AtomRegistry,
  WeakMap<RequirementsGateway, Map<string, ScopeProgressEntry>>
>();

function getProgressMap(
  registry: AtomRegistry.AtomRegistry,
  gateway: RequirementsGateway,
): Map<string, ScopeProgressEntry> {
  let byGateway = progressByRegistry.get(registry);
  if (byGateway === undefined) {
    byGateway = new WeakMap();
    progressByRegistry.set(registry, byGateway);
  }
  let map = byGateway.get(gateway);
  if (map === undefined) {
    map = new Map();
    byGateway.set(gateway, map);
  }
  return map;
}

const groupScopeKey = (groupId: string, scope: RequirementScope) =>
  `${groupId}\0${scopeKey(scope)}`;

// The files of a run are recorded just after it ends, which moves the thread once more.
const progressOf = (group: GroupChat) =>
  group.members
    .map(({ key, thread: { latestRun, updatedAt } }) =>
      [key, latestRun?.runId, latestRun?.status, latestRun?.completedAt ? updatedAt : ""].join(),
    )
    .toSorted()
    .join("|");

/**
 * Every group's lists, in the order of the groups, read again when a member's run moves on.
 * Disconnected, failed, waiting, or outdated scopes stay read-only (`fresh: false`) so
 * cross-environment merges never treat stale or partial reads as complete.
 */
function useRequirementLists(groups: ReadonlyArray<GroupChat>) {
  const registry = useContext(RegistryContext);
  const gateway = useContext(RequirementsGatewayContext);
  const configs = useAtomValue(gateway.serverConfigsAtom);
  const connectedSet = new Set(useAtomValue(gateway.connectedEnvironmentIdsAtom));
  // A server that never connected has no config yet, so whether it keeps any is not known.
  const outdated = (scope: RequirementScope) => isOutdatedScope(configs, scope);
  const allByGroup = groups.map((group) => ({
    groupId: group.id,
    allScopes: requirementScopes(group.members),
  }));
  const asked = allByGroup.map(({ groupId, allScopes }) => ({
    groupId,
    scopes: allScopes.filter((scope) => !outdated(scope)),
  }));
  const queried = useAtomValue(getListsAtom(gateway, JSON.stringify(asked)));
  const lists: ReadonlyArray<ReadonlyArray<ScopedRequirementEntry>> = allByGroup.map(
    ({ allScopes }, groupIndex) => {
      const entries = queried[groupIndex] ?? [];
      const byScope = new Map(entries.map((entry) => [scopeKey(entry.scope), entry]));
      return allScopes.map((scope): ScopedRequirementEntry => {
        const entry = byScope.get(scopeKey(scope));
        const isOutdated = outdated(scope);
        const connected = connectedSet.has(scope.environmentId);
        if (entry === undefined) {
          return {
            scope,
            requirements: null,
            fresh: false,
            failed: !isOutdated,
            waiting: false,
            outdated: isOutdated,
            initial: false,
          };
        }
        return {
          ...entry,
          fresh: connected && !isOutdated && entry.fresh,
          failed: !connected || entry.failed,
          outdated: isOutdated,
        };
      });
    },
  );
  const refresh = (groupId: string, extraScopes: ReadonlyArray<RequirementScope> = []) => {
    const groupScopes = asked.find((entry) => entry.groupId === groupId)?.scopes ?? [];
    for (const scope of dedupeScopes([...groupScopes, ...extraScopes])) {
      registry.refresh(gateway.listAtom(scope, groupId));
    }
  };

  const askedScopeKeysSignature = [
    ...new Set(
      asked.flatMap(({ groupId, scopes }) => scopes.map((scope) => groupScopeKey(groupId, scope))),
    ),
  ]
    .toSorted()
    .join("\n");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shared per-(registry, gateway) refcount clears cached progress once the last reader unmounts
  useEffect(() => {
    const progressMap = getProgressMap(registry, gateway);
    const keys = askedScopeKeysSignature === "" ? [] : askedScopeKeysSignature.split("\n");
    for (const key of keys) {
      const existing = progressMap.get(key);
      if (existing === undefined) {
        progressMap.set(key, { progress: undefined, subscribers: 1 });
      } else {
        existing.subscribers += 1;
      }
    }
    return () => {
      for (const key of keys) {
        const existing = progressMap.get(key);
        if (existing === undefined) continue;
        existing.subscribers -= 1;
        if (existing.subscribers <= 0) progressMap.delete(key);
      }
    };
  }, [registry, gateway, askedScopeKeysSignature]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server does not push requirement changes, so a member's progress is what asks for them again
  useEffect(() => {
    const progressMap = getProgressMap(registry, gateway);
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index]!;
      const now = progressOf(group);
      const scopes = asked[index]?.scopes ?? [];
      for (const scope of scopes) {
        if (!connectedSet.has(scope.environmentId)) continue;
        const key = groupScopeKey(group.id, scope);
        const entry = progressMap.get(key);
        if (entry === undefined) continue;
        if (entry.progress === undefined) {
          entry.progress = now;
        } else if (entry.progress !== now) {
          entry.progress = now;
          registry.refresh(gateway.listAtom(scope, group.id));
        }
      }
    }
  });
  return { registry, gateway, lists, refresh, outdated };
}

function useRequirementSender() {
  const gt = useGT();
  const gateway = useContext(RequirementsGatewayContext);
  const defaultUpdate = useAtomCommand(orchestrationEnvironment.updateKupaRequirement, {
    reportFailure: false,
  });
  const update = gateway.updateRequirement ?? defaultUpdate;

  return async (
    inputs: ReadonlyArray<RequirementScope & UpdateKupaRequirementInput>,
    onAfter: () => void,
  ): Promise<boolean> => {
    const results = await Promise.all(
      inputs.map(({ environmentId, ...input }) => update({ environmentId, input })),
    );
    onAfter();
    const failed = results.find((result) => result._tag === "Failure");
    if (failed?._tag !== "Failure") return true;
    const error = squashAtomCommandFailure(failed);
    const reason = isRequirementError(error) ? error.reason : "storage";
    toastManager.add({
      type: "error",
      title: gt`Could not update the requirement`,
      description: {
        sourceUnavailable: gt`The original message was recalled, or no member still has it.`,
        conflict: gt`It was changed somewhere else. The list is up to date now, so try again.`,
        limit: gt`This group already tracks 128 requirements. Remove an old one first.`,
        storage: gt`Check the connection and try again.`,
      }[reason],
    });
    return false;
  };
}

export interface ActionableRequirements {
  readonly items: ReadonlyArray<RequirementTask>;
  /** Number of groups where an offline, failed, waiting, or outdated server prevents fresh reads. */
  readonly incompleteGroups: number;
  /** Group ids whose requirement queries have finished their initial read. */
  readonly settledGroupIds: ReadonlySet<string>;
  readonly accept: (task: RequirementTask) => Promise<boolean>;
  /**
   * Reopens an acceptance only when `verifiedRevisions` proves the exact revision produced by
   * our own write for every copy. Never guesses from a later list read.
   */
  readonly reopenAccepted: (
    task: RequirementTask,
    verifiedRevisions?: ReadonlyMap<string, string>,
  ) => Promise<boolean>;
  readonly remove: (task: RequirementTask) => Promise<boolean>;
  readonly restoreRemoved: (task: RequirementTask) => Promise<boolean>;
}

/**
 * Tracked requirements waiting for user action (ready to accept or unfinished), plus mutations
 * gated on complete fresh cross-environment reads and full operate permission.
 */
export function useActionableRequirements(
  groups: ReadonlyArray<GroupChat>,
): ActionableRequirements {
  const gt = useGT();
  // Groups move with every message; a steady order keeps the lists that are already loaded.
  const steady = groups.toSorted((a, b) => a.id.localeCompare(b.id));
  const { registry, gateway, lists, refresh } = useRequirementLists(steady);
  const send = useRequirementSender();
  const operableEnvironments = useOperableRequirementEnvironments(steady, gateway);

  const items = deriveActionableRequirements(steady, lists, ({ environmentId }) =>
    operableEnvironments.has(environmentId),
  );
  const incompleteGroups = lists.filter(isGroupListIncomplete).length;
  const settledGroupIds = new Set(
    steady
      .filter((_, index) => (lists[index] ?? []).every(({ initial }) => !initial))
      .map((group) => group.id),
  );

  const refreshCopies = (groupId: string, copies: Requirement["copies"]) => {
    refresh(groupId, copies);
  };

  const requiredScopesOf = (group: GroupChat, copies: Requirement["copies"]) =>
    dedupeScopes([...requirementScopes(group.members), ...copies]);

  return {
    items,
    incompleteGroups,
    settledGroupIds,
    accept: async (task) => {
      const { group, requirement } = task;
      if (
        !task.canOperate ||
        !requirement.complete ||
        !canSubmitToScopes(registry, gateway, group.id, requiredScopesOf(group, requirement.copies))
      ) {
        return false;
      }
      return send(
        requirement.copies.map(({ revision, ...scope }) => ({
          ...scope,
          groupId: group.id,
          id: requirement.id,
          title: requirement.title,
          status: "accepted",
          expectedRevision: revision,
        })),
        () => refreshCopies(group.id, requirement.copies),
      );
    },
    reopenAccepted: async (task, verifiedRevisions) => {
      const { group, requirement } = task;
      const expectedRevisions = requirement.copies.map((copy) => ({
        scope: { environmentId: copy.environmentId, projectId: copy.projectId },
        revision: verifiedRevisions?.get(scopeKey(copy)) ?? null,
      }));
      if (
        expectedRevisions.length === 0 ||
        expectedRevisions.some((entry) => entry.revision === null)
      ) {
        refreshCopies(group.id, requirement.copies);
        toastManager.add({
          type: "error",
          title: gt`Could not undo the change`,
          description: gt`Could not verify the version to undo. The list has been refreshed; reopen it from Results if needed.`,
        });
        return false;
      }
      if (
        !canSubmitToScopes(registry, gateway, group.id, requiredScopesOf(group, requirement.copies))
      ) {
        refreshCopies(group.id, requirement.copies);
        toastManager.add({
          type: "error",
          title: gt`Could not undo the change`,
          description: gt`Check the connection and try again.`,
        });
        return false;
      }
      return send(
        expectedRevisions.map(({ scope, revision }) => ({
          ...scope,
          groupId: group.id,
          id: requirement.id,
          title: requirement.title,
          status: "open",
          expectedRevision: revision,
        })),
        () => refreshCopies(group.id, requirement.copies),
      );
    },
    remove: async (task) => {
      const { group, requirement } = task;
      if (
        !task.canOperate ||
        !requirement.complete ||
        !canSubmitToScopes(registry, gateway, group.id, requiredScopesOf(group, requirement.copies))
      ) {
        return false;
      }
      return send(
        requirement.copies.map(({ revision, ...scope }) => ({
          ...scope,
          groupId: group.id,
          id: requirement.id,
          title: requirement.title,
          status: "removed",
          expectedRevision: revision,
        })),
        () => refreshCopies(group.id, requirement.copies),
      );
    },
    restoreRemoved: async (task) => {
      const { group, requirement } = task;
      if (
        !canSubmitToScopes(registry, gateway, group.id, requiredScopesOf(group, requirement.copies))
      ) {
        refreshCopies(group.id, requirement.copies);
        toastManager.add({
          type: "error",
          title: gt`Could not undo the change`,
          description: gt`Check the connection and try again.`,
        });
        return false;
      }
      return send(
        requirement.copies.map((copy) => ({
          environmentId: copy.environmentId,
          projectId: copy.projectId,
          groupId: group.id,
          id: requirement.id,
          title: requirement.title,
          status: "open",
          expectedRevision: null,
        })),
        () => refreshCopies(group.id, requirement.copies),
      );
    },
  };
}

export interface GroupRequirements {
  readonly requirements: ReadonlyArray<Requirement>;
  /** Whether part of the group could not be read freshly, so something may be missing or stale here. */
  readonly incomplete: boolean;
  /** True only when the requirement is freshly read across all scopes and every scope is writable. */
  readonly canOperateRequirement: (requirement: Requirement) => boolean;
  /** Why these members' servers cannot keep a requirement now, or null when they can. */
  readonly blocked: (members: ReadonlyArray<GroupChatMember>) => "outdated" | "unreachable" | null;
  readonly track: (
    id: string,
    text: string,
    members: ReadonlyArray<GroupChatMember>,
  ) => Promise<void>;
  readonly change: (
    requirement: Requirement,
    status: UpdateKupaRequirementInput["status"],
  ) => Promise<void>;
}

/** The group messages the user tracks, with the state of the runs they started. */
export function useRequirements(group: GroupChat): GroupRequirements {
  const send = useRequirementSender();
  const { registry, gateway, lists, refresh, outdated } = useRequirementLists([group]);
  const operableEnvironments = useOperableRequirementEnvironments([group], gateway);
  const read = lists[0] ?? [];
  const expectedScopes = requirementScopes(group.members);
  const groupOperable = canOperateAllScopes(expectedScopes, operableEnvironments);

  const canOperateRequirement = (requirement: Requirement) =>
    requirement.complete &&
    groupOperable &&
    canOperateAllScopes(requirement.copies, operableEnvironments);

  return {
    requirements: mergeRequirements(group, read, expectedScopes),
    incomplete: isGroupListIncomplete(read),
    canOperateRequirement,
    blocked: (members) => {
      const scopes = requirementScopes(members);
      if (scopes.some(outdated)) return "outdated";
      return scopes.every(({ environmentId, projectId }) =>
        read.some(
          ({ scope, requirements, fresh }) =>
            requirements !== null &&
            fresh &&
            scope.environmentId === environmentId &&
            scope.projectId === projectId,
        ),
      )
        ? null
        : "unreachable";
    },
    track: async (id, text, members) => {
      const scopes = requirementScopes(members);
      if (!canSubmitToScopes(registry, gateway, group.id, expectedScopes)) return;
      await send(
        scopes.map((scope) => ({
          ...scope,
          groupId: group.id,
          id,
          title: requirementTitle(text),
          status: "open",
          expectedRevision: null,
        })),
        () => refresh(group.id),
      );
    },
    change: async (requirement, status) => {
      const { id, title, copies } = requirement;
      const requiredScopes = dedupeScopes([...expectedScopes, ...copies]);
      if (
        !canOperateRequirement(requirement) ||
        !canSubmitToScopes(registry, gateway, group.id, requiredScopes)
      ) {
        return;
      }
      await send(
        copies.map(({ revision, ...scope }) => ({
          ...scope,
          groupId: group.id,
          id,
          title,
          status,
          expectedRevision: revision,
        })),
        () => {
          refresh(group.id, copies);
        },
      );
    },
  };
}
