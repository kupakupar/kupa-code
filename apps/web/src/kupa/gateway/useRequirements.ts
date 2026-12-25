import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { KupaRequirementError, type UpdateKupaRequirementInput } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useServerConfigs } from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  mergeRequirements,
  type Requirement,
  type RequirementScope,
  requirementScopes,
  requirementTitle,
} from "../model/requirements";
import type { GroupChat, GroupChatMember } from "../model/types";

const isRequirementError = Schema.is(KupaRequirementError);

const listAtom = ({ environmentId, projectId }: RequirementScope, groupId: string) =>
  orchestrationEnvironment.kupaRequirements({ environmentId, input: { projectId, groupId } });

// Hooks cannot run once per project, so one atom reads every project the group works in.
const listsAtom = Atom.family((key: string) => {
  const asked = JSON.parse(key) as ReadonlyArray<{
    groupId: string;
    scopes: ReadonlyArray<RequirementScope>;
  }>;
  return Atom.make((get) =>
    asked.map(({ groupId, scopes }) =>
      scopes.map((scope) => ({
        scope,
        requirements: AsyncResult.getOrElse(get(listAtom(scope, groupId)), () => []),
      })),
    ),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-requirements"));
});

// The files of a run are recorded just after it ends, which moves the thread once more.
const progressOf = (group: GroupChat) =>
  group.members
    .map(({ key, thread: { latestRun, updatedAt } }) =>
      [key, latestRun?.runId, latestRun?.status, latestRun?.completedAt ? updatedAt : ""].join(),
    )
    .join("|");

/** Every group's lists, in the order of the groups, read again when a member's run moves on. */
function useRequirementLists(groups: ReadonlyArray<GroupChat>) {
  const configs = useServerConfigs();
  const supported = ({ environmentId }: RequirementScope) =>
    configs.get(environmentId)?.environment.capabilities.kupaRequirements === true;
  const asked = groups.map((group) => ({
    groupId: group.id,
    scopes: requirementScopes(group.members).filter(supported),
  }));
  const lists = useAtomValue(listsAtom(JSON.stringify(asked)));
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
  return { lists, refresh, supported };
}

export interface ReadyRequirement {
  readonly group: GroupChat;
  readonly requirement: Requirement;
}

/** Finished work in any group that still waits for the user to accept it, newest first. */
export function useReadyRequirements(
  groups: ReadonlyArray<GroupChat>,
): ReadonlyArray<ReadyRequirement> {
  // Groups move with every message; a steady order keeps the lists that are already loaded.
  const steady = groups.toSorted((a, b) => a.id.localeCompare(b.id));
  const { lists } = useRequirementLists(steady);
  return steady
    .flatMap((group, index) =>
      mergeRequirements(group, lists[index] ?? [])
        .filter(({ stage }) => stage === "ready")
        .map((requirement) => ({ group, requirement })),
    )
    .toSorted((a, b) => b.requirement.createdAt.localeCompare(a.requirement.createdAt));
}

export interface GroupRequirements {
  readonly requirements: ReadonlyArray<Requirement>;
  /** Whether every server these members run on can keep requirements. */
  readonly canTrack: (members: ReadonlyArray<GroupChatMember>) => boolean;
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
  const gt = useGT();
  const update = useAtomCommand(orchestrationEnvironment.updateKupaRequirement, {
    reportFailure: false,
  });
  const { lists, refresh, supported } = useRequirementLists([group]);

  const send = async (inputs: ReadonlyArray<RequirementScope & UpdateKupaRequirementInput>) => {
    const results = await Promise.all(
      inputs.map(({ environmentId, ...input }) => update({ environmentId, input })),
    );
    refresh(group.id);
    const failed = results.find((result) => result._tag === "Failure");
    if (failed?._tag !== "Failure") return;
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
  };

  return {
    requirements: mergeRequirements(group, lists[0] ?? []),
    canTrack: (members) => members.length > 0 && requirementScopes(members).every(supported),
    track: (id, text, members) =>
      send(
        requirementScopes(members).map((scope) => ({
          ...scope,
          groupId: group.id,
          id,
          title: requirementTitle(text),
          status: "open",
          expectedRevision: null,
        })),
      ),
    change: ({ id, title, copies }, status) =>
      send(
        copies.map(({ revision, ...scope }) => ({
          ...scope,
          groupId: group.id,
          id,
          title,
          status,
          expectedRevision: revision,
        })),
      ),
  };
}
