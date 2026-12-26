import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useProjectGroupUpdate } from "~/hooks/useProjectGroupUpdate";
import { useRemoteOpenState } from "~/remoteOpen";
import { useAtomCommand } from "~/state/use-atom-command";
import { useProjects } from "~/state/entities";
import { buildPhysicalToLogicalProjectKeyMap } from "~/sidebarProjectGrouping";
import {
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useEnvironmentScope } from "~/state/session";
import { shellEnvironment } from "~/state/shell";
import type { EnvironmentProject } from "./upstream";

export const useProjectList = useProjects;

export const projectNotificationKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
  `${project.environmentId}:${project.id}`;

export function useMutedNotificationProjects(): ReadonlySet<string> {
  const keys = useClientSettings((settings) => settings.mutedNotificationProjectKeys);
  return new Set(keys);
}

/** What can be done with a project from its row. Nothing here touches its files or stops work. */
export function useProjectActions(project: EnvironmentProject) {
  const gt = useGT();
  const { environmentId, id, workspaceRoot } = project;
  const projects = useProjects();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const mutedProjectKeys = useClientSettings((settings) => settings.mutedNotificationProjectKeys);
  const startThread = useNewThreadHandler();
  const { updateProjectGroup } = useProjectGroupUpdate();
  const { copyToClipboard } = useCopyToClipboard();
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, "open project folder");
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // The folder opens on the computer it is on, so only from that computer.
  const isHere = useRemoteOpenState(environmentId).mode === "local-exec";
  const notificationKey = projectNotificationKey(project);
  const notificationsMuted = mutedProjectKeys.includes(notificationKey);
  return {
    canOperate,
    notificationsMuted,
    toggleNotificationsMuted: () => {
      void updateClientSettings({
        mutedNotificationProjectKeys: notificationsMuted
          ? mutedProjectKeys.filter((entry) => entry !== notificationKey)
          : [...mutedProjectKeys, notificationKey],
      });
    },
    /** Folder copies on several computers share one page of settings. */
    settingsKey: () =>
      buildPhysicalToLogicalProjectKeyMap({
        projects,
        settings: grouping,
        primaryEnvironmentId: null,
      }).get(derivePhysicalProjectKey(project)) ?? derivePhysicalProjectKey(project),
    startChat: () => void startThread(scopeProjectRef(environmentId, id)),
    openFolder:
      isHere && canOperate
        ? () =>
            void openInEditor({
              environmentId,
              input: { cwd: workspaceRoot, editor: "file-manager", position: {} },
            })
        : null,
    copyPath: () => copyToClipboard(workspaceRoot),
    rename: async (title: string) =>
      (
        await updateProjectGroup(
          [{ environmentId, id, environmentLabel: null }],
          { title },
          gt`Could not rename the project`,
        )
      )._tag === "Success",
  };
}
