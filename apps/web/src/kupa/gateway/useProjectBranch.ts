import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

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
