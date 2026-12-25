import { useAtomValue } from "@effect/atom-react";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";
import { AuthPreviewOperateScope } from "@t3tools/contracts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { useState } from "react";

import { useRightPanelActions } from "~/components/chat/useRightPanelActions";
import { threadPullRequestPanelTarget } from "~/components/pullRequest/pullRequestDetail.logic";
import { useOpenSurfaceInMainView } from "~/hooks/useOpenSurfaceInMainView";
import { useRightPanelSurfaceClose } from "~/hooks/useRightPanelSurfaceClose";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isElectron } from "~/env";
import type { ShortcutMatchContext } from "~/keybindings";
import { isEditableFocused } from "~/lib/editableFocus";
import { isPreviewFocused } from "~/lib/previewFocus";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { isPreviewSupportedInRuntime } from "~/previewStateStore";
import {
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import {
  useEnvironmentSupportsServerBrowser,
  useProjects,
  useQuietThreadVisibleTurnItems,
  useServerConfigs,
  useThreadCheckpointSummaries,
  useThreadHasSubagents,
} from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { vcsEnvironment } from "~/state/vcs";
import type { GroupChatMember } from "../model/types";
import { scopedThreadKey } from "./upstream";
import { useMemberTerminals } from "./useMemberTerminals";

const NO_PENDING: ReadonlySet<string> = new Set();

/**
 * A member's own right panel: the tabs, what each one needs, and everything the tab bar can do.
 * The panel state is the thread's, so a tab opened here is there in the member's own chat too.
 */
export function useMemberWorkbench(member: GroupChatMember) {
  const { thread, threadRef } = member;
  const { environmentId } = threadRef;
  const threadKey = scopedThreadKey(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const serverConfig = useServerConfigs().get(environmentId) ?? null;
  const project =
    useProjects().find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === thread.projectId,
    ) ?? null;
  const folder = thread.worktreePath ?? project?.workspaceRoot ?? null;

  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  const active = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, threadRef),
  );
  const [pendingFiles, setPendingFiles] = useState(NO_PENDING);

  const checkpoints = useThreadCheckpointSummaries(threadRef);
  const mutationId = deriveWorkspaceMutationId(
    useQuietThreadVisibleTurnItems(threadRef),
    checkpoints.at(-1)?.completedAt ?? null,
  );
  const git = useEnvironmentQuery(
    folder === null ? null : vcsEnvironment.status({ environmentId, input: { cwd: folder } }),
  ).data;
  const head = git?.headSha ?? git?.refName ?? null;
  const diffAvailable =
    git?.isRepo !== false ||
    (project?.trackedFolders?.length ?? 0) > 0 ||
    checkpoints.some((summary) => summary.repositories !== undefined);

  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const serverBrowser = useEnvironmentSupportsServerBrowser(environmentId);
  const browserAvailable = isPreviewSupportedInRuntime() || serverBrowser;
  const subagentsAvailable = useThreadHasSubagents(threadRef);

  const pullRequests = visibleThreadPullRequests(thread.pullRequests ?? []);
  const linkedItemsAvailable = pullRequests.length > 0 || (thread.issues?.length ?? 0) > 0;
  const pullRequestTarget = threadPullRequestPanelTarget({
    projectId: thread.projectId,
    pullRequests,
    linkedPullRequest: thread.linkedPullRequest,
    branchPullRequest: thread.branchPullRequest,
  });

  const terminals = useMemberTerminals(threadRef, active, keybindings);
  const closing = useRightPanelSurfaceClose({ threadRef, terminalLabelsById: terminals.labels });
  const actions = useRightPanelActions({
    activeThreadRef: threadRef,
    activeProject: project,
    activeRightPanelSurface: panel.isOpen ? active : null,
    serverSettings: serverConfig?.settings ?? null,
    pullRequestPanelTarget: pullRequestTarget,
    threadPanelPresentation: "popover",
    isServerThread: true,
    embedded: false,
    diffAvailable,
    browserAvailable,
    canOperatePreview,
    diffOpen: panel.isOpen && active?.kind === "diff",
    previewPanelOpen: panel.isOpen && active?.kind === "preview" && browserAvailable,
    rightPanelOpen: panel.isOpen,
    canMaximizeRightPanel: panel.isOpen,
    rightPanelMaximized: panel.maximized === true,
    supportsPullRequests: serverConfig !== null,
    pullRequestsSurfaceAvailable: linkedItemsAvailable,
    subagentsSurfaceAvailable: subagentsAvailable,
    gitCwd: folder,
    activeProjectCwd: project?.workspaceRoot ?? null,
    onDiffPanelOpen: undefined,
  });
  const openInMainView = useOpenSurfaceInMainView(threadRef);

  const getShortcutContext = useStableCallback((): ShortcutMatchContext => ({
    terminalFocus: isTerminalFocused(document),
    terminalOpen: false,
    previewFocus: isPreviewFocused(document),
    previewOpen: panel.isOpen && active?.kind === "preview",
    rightPanelOpen: panel.isOpen,
    editableFocus: isEditableFocused(document.activeElement),
    isWeb: !isElectron,
    isDesktop: isElectron,
  }));
  const setFilePending = useStableCallback((path: string, pending: boolean) => {
    const id = `file:${path}`;
    setPendingFiles((current) => {
      if (current.has(id) === pending) return current;
      const next = new Set(current);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  });

  return {
    threadRef,
    threadKey,
    environmentId,
    keybindings,
    project,
    folder,
    editors: serverConfig?.availableEditors ?? [],
    serverReported: serverConfig !== null,
    issuesSupported: serverConfig?.environment.capabilities.issues === true,
    open: panel.isOpen,
    maximized: panel.maximized === true,
    surfaces: panel.surfaces,
    active,
    pendingFiles,
    setFilePending,
    /** Changes when the member may have changed files, so open files and diffs are read again. */
    mutationId,
    filesMutationId: head === null ? mutationId : `${mutationId ?? ""}:${head}`,
    pullRequests,
    available: {
      browser: canOperatePreview && browserAvailable,
      terminal: project !== null && terminals.canOperate,
      diff: diffAvailable,
      files: project !== null,
      pullRequest: serverConfig !== null && pullRequestTarget !== null,
      linkedItems: linkedItemsAvailable,
      subagents: subagentsAvailable,
    },
    terminals,
    closing,
    actions,
    openInMainView,
    getShortcutContext,
    renameDevice: (surfaceId: string, title: string, fallback: string) =>
      useRightPanelStore.getState().renameDevice(threadRef, surfaceId, title, fallback),
  };
}

export type MemberWorkbenchState = ReturnType<typeof useMemberWorkbench>;
