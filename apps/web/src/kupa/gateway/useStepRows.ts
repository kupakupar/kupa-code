import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";

import type { ExpandedImagePreview } from "~/components/chat/ExpandedImagePreview";
import type {
  TimelineRowActivityState,
  TimelineRowSharedState,
  WorkGroupViewState,
} from "~/components/chat/timelineRowContext";
import { useDiffPanelStore } from "~/diffPanelStore";
import { usePrimarySettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useServerConfigs } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { ChatFileAttachment } from "~/types";
import type { GroupChatMember } from "../model/types";
import { scopedThreadKey } from "./upstream";

const nothing = () => {};

/**
 * What the native step rows read from their chat, for the steps of one member in a group. Diffs
 * and subagents open in that member's workbench. Approvals are answered above the composer, so
 * the rows only show them.
 */
export function useStepRows(
  member: GroupChatMember,
  {
    view,
    onImageExpand,
    onFileOpen,
  }: {
    readonly view: WorkGroupViewState;
    readonly onImageExpand: (preview: ExpandedImagePreview) => void;
    readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  },
): { readonly row: TimelineRowSharedState; readonly activity: TimelineRowActivityState } {
  const { thread, threadRef, status } = member;
  const { environmentId } = threadRef;
  const navigate = useNavigate();
  const listRef = useRef(null);
  const { resolvedTheme } = useTheme();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const openPullRequest = useOpenPrLink(threadRef);
  const platform = useServerConfigs().get(environmentId)?.environment.platform.os;
  const projectRoot = useProjects().find(
    (project) => project.environmentId === environmentId && project.id === thread.projectId,
  )?.workspaceRoot;
  const folder = thread.worktreePath ?? projectRoot;
  return {
    row: {
      pendingApprovals: new Map(),
      respondingRequestIds: [],
      canOperateThread: false,
      onRespondToApproval: undefined,
      citationRequest: null,
      onReplyToResponse: undefined,
      listRef,
      timestampFormat,
      routeThreadKey: scopedThreadKey(threadRef),
      threadRef,
      markdownCwd: folder,
      resolvedTheme,
      workspaceRoot: folder,
      windowsHost: platform === "windows",
      skills: [],
      runs: [],
      activeThreadEnvironmentId: environmentId,
      onRevertToTurnCount: nothing,
      onUseArtifactTemplate: undefined,
      onSendAppMessage: undefined,
      onAppFullscreenChange: nothing,
      onRunShellCommand: undefined,
      findActive: false,
      onImageExpand,
      onOpenToolDiff: (target) => {
        useDiffPanelStore.getState().selectToolCall(threadRef, target);
        useRightPanelStore.getState().open(threadRef, "diff");
      },
      renderHtmlRender: undefined,
      turnItemSource: undefined,
      onOpenThread: (threadId, at = environmentId) => {
        if (at === environmentId) {
          useRightPanelStore.getState().openThread(threadRef, threadId);
          return;
        }
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams({ environmentId: at, threadId }),
        });
      },
      workflowOpening: null,
      onForkFromRun: undefined,
      onToggleTurnFold: nothing,
      onToggleAttemptFold: nothing,
      onFileOpen,
      onFileDownload: nothing,
      openPullRequest,
      onToggleWorkGroup: nothing,
      onToggleWorkEntry: nothing,
      onCancelWorktreeSetup: null,
      retryableWorkspacePreparationRunIds: new Set(),
      onRetryWorkspacePreparation: null,
      onWorktreeSetupWorkLocally: null,
      onOpenWorktreeSetupTerminal: null,
      workGroupViewState: view,
    },
    activity: {
      isWorking: status === "working",
      isCompacting: false,
      isRevertingCheckpoint: false,
      awaitingUser: status === "needs-approval" || status === "needs-input",
      isPreparingWorktree: false,
      providerStartingLabel: null,
      providerStarting: null,
      latestRunId: thread.latestRun?.runId ?? null,
      backgroundWorktreeSetup: null,
      liveAnswerPreview: null,
    },
  };
}
