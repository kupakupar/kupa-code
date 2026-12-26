import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

/** The branch, and how many files are not committed. Null outside Git and while it is read. */
export function useProjectGit(project: EnvironmentProject) {
  const status = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, includeRemote: false },
    }),
  ).data;
  return status?.isRepo === true
    ? {
        branch: status.refName,
        changed: status.workingTree.fileCount ?? status.workingTree.files.length,
      }
    : null;
}

/** The branch the project's folder is on, or null when a worktree cannot be started from it. */
export function useProjectBranch(project: EnvironmentProject): string | null {
  const status = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, includeRemote: false },
    }),
  );
  return status.data?.isRepo === true ? status.data.refName : null;
}
