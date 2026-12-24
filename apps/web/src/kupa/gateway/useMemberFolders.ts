import { useProjects } from "~/state/entities";
import type { GroupChatMember } from "../model/types";

/** Finds the folder a member works in, which file links in its messages are relative to. */
export function useMemberFolders() {
  const projects = useProjects();
  return ({ thread }: GroupChatMember): string | undefined =>
    thread.worktreePath ??
    projects.find(
      (project) =>
        project.environmentId === thread.environmentId && project.id === thread.projectId,
    )?.workspaceRoot;
}
