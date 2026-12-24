import { useAtomValue } from "@effect/atom-react";
import type { EditorId, EnvironmentId, ResolvedKeybindingsConfig } from "@t3tools/contracts";

import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import type { GroupChatMember } from "../model/types";
import type { EnvironmentProject } from "./upstream";

export interface MemberWorkspace {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject | null;
  /** The folder the member works in: its own worktree, or the project's folder. */
  readonly folder: string | null;
  readonly editors: ReadonlyArray<EditorId>;
  readonly keybindings: ResolvedKeybindingsConfig;
  /** Changes when the member may have changed files, so an open preview reads them again. */
  readonly revision: string;
}

export function useMemberWorkspace(member: GroupChatMember): MemberWorkspace {
  const { thread } = member;
  const project =
    useProjects().find(
      (candidate) =>
        candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
    ) ?? null;
  const { environments } = useEnvironments();
  const environment = environments.find(
    (candidate) => candidate.environmentId === thread.environmentId,
  );
  return {
    environmentId: thread.environmentId,
    project,
    folder: thread.worktreePath ?? project?.workspaceRoot ?? null,
    editors: environment?.serverConfig?.availableEditors ?? [],
    keybindings: useAtomValue(primaryServerKeybindingsAtom),
    revision: `${thread.latestRun?.runId ?? ""}:${thread.latestRun?.completedAt ?? ""}`,
  };
}
