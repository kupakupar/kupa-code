import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type KupaRequirement,
  KupaRequirementError,
  type UpdateKupaRequirementInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useServerConfigs } from "~/state/entities";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { orchestrationEnvironment } from "~/state/orchestration";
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
const FRESH_REVISION_TIMEOUT_MS = 5_000;

const listAtom = ({ environmentId, projectId }: RequirementScope, groupId: string) =>
  orchestrationEnvironment.kupaRequirements({ environmentId, input: { projectId, groupId } });

interface ScopedRequirementEntry extends RequirementList {
  readonly failed: boolean;
  readonly outdated: boolean;
  readonly initial: boolean;
}

// Hooks cannot run once per project, so one atom reads every project the group works in.
const listsAtom = Atom.family((key: string) => {
  const asked = JSON.parse(key) as ReadonlyArray<{
    groupId: string;
    scopes: ReadonlyArray<RequirementScope>;
  }>;
  return Atom.make((get) =>
    asked.map(({ groupId, scopes }) =>
      scopes.map((scope): ScopedRequirementEntry => {
        const result = get(listAtom(scope, groupId));
        const requirements = Option.getOrNull(AsyncResult.value(result));
        return {
          scope,
          requirements,
          failed: requirements === null && !AsyncResult.isInitial(result),
          outdated: false,
          initial: requirements === null && AsyncResult.isInitial(result),
        };
      }),
    ),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-requirements"));
});

const scopeKey = ({ environmentId, projectId }: RequirementScope) =>
  `${environmentId}:${projectId}`;

// The files of a run are recorded just after it ends, which moves the thread once more.
const progressOf = (group: GroupChat) =>
  group.members
    .map(({ key, thread: { latestRun, updatedAt } }) =>
      [key, latestRun?.runId, latestRun?.status, latestRun?.completedAt ? updatedAt : ""].join(),
    )
    .join("|");

/**
 * Every group's lists, in the order of the groups, read again when a member's run moves on.
 * Outdated scopes stay in the returned list as `requirements: null` so cross-environment merges
 * never treat a partial read as complete.
 */
function useRequirementLists(groups: ReadonlyArray<GroupChat>) {
  const configs = useServerConfigs();
  // A server that never connected has no config yet, so whether it keeps any is not known.
  const outdated = ({ environmentId }: RequirementScope) => {
    const config = configs.get(environmentId);
    return config != null && config.environment.capabilities.kupaRequirements !== true;
  };
  const allByGroup = groups.map((group) => ({
    groupId: group.id,
    allScopes: requirementScopes(group.members),
  }));
  const asked = allByGroup.map(({ groupId, allScopes }) => ({
    groupId,
    scopes: allScopes.filter((scope) => !outdated(scope)),
  }));
  const queried = useAtomValue(listsAtom(JSON.stringify(asked)));
  const lists: ReadonlyArray<ReadonlyArray<ScopedRequirementEntry>> = allByGroup.map(
    ({ allScopes }, groupIndex) => {
      const entries = queried[groupIndex] ?? [];
      const byScope = new Map(entries.map((entry) => [scopeKey(entry.scope), entry]));
      return allScopes.map(
        (scope): ScopedRequirementEntry =>
          byScope.get(scopeKey(scope)) ?? {
            scope,
            requirements: null,
            failed: true,
            outdated: outdated(scope),
            initial: false,
          },
      );
    },
  );
  const refresh = (groupId: string) => {
    for (const scope of asked.find((entry) => entry.groupId === groupId)?.scopes ?? []) {
      appAtomRegistry.refresh(listAtom(scope, groupId));
    }
  };

  const seen = useRef<Readonly<Record<string, string>>>({});
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server does not push requirement changes, so a member's progress is what asks for them again
  useEffect(() => {
    const progress = Object.fromEntries(groups.map((group) => [group.id, progressOf(group)]));
    for (const [groupId, now] of Object.entries(progress)) {
      const before = seen.current[groupId];
      if (before !== undefined && before !== now) refresh(groupId);
    }
    seen.current = progress;
  });
  return { lists, refresh, outdated };
}

function readFreshRequirementRevision(
  scope: RequirementScope,
  groupId: string,
  requirementId: string,
  previousRevision: string,
): Promise<string | null> {
  const atom = listAtom(scope, groupId);
  const findRevision = (
    result: AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>,
  ): string | null => {
    const list = Option.getOrNull(AsyncResult.value(result));
    return list?.find((item) => item.id === requirementId)?.revision ?? null;
  };
  const current = appAtomRegistry.get(atom);
  const initialRevision = findRevision(current);
  if (
    !AsyncResult.isWaiting(current) &&
    initialRevision !== null &&
    initialRevision !== previousRevision
  ) {
    return Promise.resolve(initialRevision);
  }
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    const finish = (revision: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve(revision);
    };
    const timer = setTimeout(() => {
      finish(findRevision(appAtomRegistry.get(atom)));
    }, FRESH_REVISION_TIMEOUT_MS);
    unsubscribe = appAtomRegistry.subscribe(atom, (next) => {
      if (AsyncResult.isWaiting(next)) return;
      finish(findRevision(next));
    });
    if (!AsyncResult.isWaiting(current)) {
      appAtomRegistry.refresh(atom);
    }
  });
}

function useRequirementSender() {
  const gt = useGT();
  const update = useAtomCommand(orchestrationEnvironment.updateKupaRequirement, {
    reportFailure: false,
  });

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
  /** Number of groups where an offline or outdated server prevents reading all requirements. */
  readonly incompleteGroups: number;
  /** Group ids whose requirement queries have finished their initial read. */
  readonly settledGroupIds: ReadonlySet<string>;
  readonly accept: (task: RequirementTask) => Promise<boolean>;
  readonly reopenAccepted: (task: RequirementTask) => Promise<boolean>;
  readonly remove: (task: RequirementTask) => Promise<boolean>;
  readonly restoreRemoved: (task: RequirementTask) => Promise<boolean>;
}

/**
 * Tracked requirements waiting for user action (ready to accept or unfinished), plus mutations
 * gated on complete cross-environment reads and full operate permission.
 */
export function useActionableRequirements(
  groups: ReadonlyArray<GroupChat>,
): ActionableRequirements {
  const gt = useGT();
  // Groups move with every message; a steady order keeps the lists that are already loaded.
  const steady = groups.toSorted((a, b) => a.id.localeCompare(b.id));
  const { lists, refresh } = useRequirementLists(steady);
  const send = useRequirementSender();

  const environmentIds = [
    ...new Set(
      steady.flatMap((group) => group.members.map(({ threadRef }) => threadRef.environmentId)),
    ),
  ];
  const sessions = useAtomValue(environmentSessionStatesAtom(environmentIdsKey(environmentIds)));
  const operableEnvironments = new Set<EnvironmentId>(
    environmentIds.filter((_, index) => {
      const session = sessions[index];
      return session !== undefined && sessionHasScope(session, AuthOrchestrationOperateScope);
    }),
  );

  const items = deriveActionableRequirements(steady, lists, ({ environmentId }) =>
    operableEnvironments.has(environmentId),
  );
  const incompleteGroups = lists.filter(
    (groupLists) =>
      groupLists.some(({ failed, outdated }) => failed && !outdated) ||
      (groupLists.some(({ outdated }) => outdated) && groupLists.some(({ outdated }) => !outdated)),
  ).length;
  const settledGroupIds = new Set(
    steady
      .filter((_, index) => (lists[index] ?? []).every(({ initial }) => !initial))
      .map((group) => group.id),
  );

  const refreshCopies = (groupId: string, copies: Requirement["copies"]) => {
    refresh(groupId);
    for (const copy of copies) {
      appAtomRegistry.refresh(listAtom(copy, groupId));
    }
  };

  return {
    items,
    incompleteGroups,
    settledGroupIds,
    accept: async (task) => {
      if (!task.canOperate || !task.requirement.complete) return false;
      const { group, requirement } = task;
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
    reopenAccepted: async (task) => {
      const { group, requirement } = task;
      const freshRevisions = await Promise.all(
        requirement.copies.map(async (copy) => ({
          scope: { environmentId: copy.environmentId, projectId: copy.projectId },
          revision: await readFreshRequirementRevision(
            copy,
            group.id,
            requirement.id,
            copy.revision,
          ),
        })),
      );
      if (freshRevisions.some((entry) => entry.revision === null)) {
        toastManager.add({
          type: "error",
          title: gt`Could not undo the change`,
          description: gt`It was changed somewhere else. The list is up to date now, so try again.`,
        });
        refreshCopies(group.id, requirement.copies);
        return false;
      }
      return send(
        freshRevisions.map(({ scope, revision }) => ({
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
      if (!task.canOperate || !task.requirement.complete) return false;
      const { group, requirement } = task;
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
  /** Whether part of the group could not be read, so something may be missing here. */
  readonly incomplete: boolean;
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
  const { lists, refresh, outdated } = useRequirementLists([group]);
  const read = lists[0] ?? [];
  const expectedScopes = requirementScopes(group.members);

  return {
    requirements: mergeRequirements(group, read, expectedScopes),
    incomplete: read.some(({ failed }) => failed),
    blocked: (members) => {
      const scopes = requirementScopes(members);
      if (scopes.some(outdated)) return "outdated";
      return scopes.every(({ environmentId, projectId }) =>
        read.some(
          ({ scope, requirements }) =>
            requirements !== null &&
            scope.environmentId === environmentId &&
            scope.projectId === projectId,
        ),
      )
        ? null
        : "unreachable";
    },
    track: async (id, text, members) => {
      await send(
        requirementScopes(members).map((scope) => ({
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
    change: async ({ id, title, copies }, status) => {
      await send(
        copies.map(({ revision, ...scope }) => ({
          ...scope,
          groupId: group.id,
          id,
          title,
          status,
          expectedRevision: revision,
        })),
        () => refresh(group.id),
      );
    },
  };
}
