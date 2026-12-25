import { msg, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useRef } from "react";

import { DeviceSetupDialogHost } from "~/components/chat/ChatOverlayHosts";
import { ChatRightPanel } from "~/components/chat/ChatRightPanel";
import { RightPanelMaximizeControl } from "~/components/chat/PanelLayoutControls";
import { RightPanelSurfaceContent } from "~/components/chat/RightPanelSurfaceContent";
import { RightPanelTerminalReconciler } from "~/components/PersistentThreadTerminals";
import type { RightPanelTabsHandle } from "~/components/RightPanelTabs";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { shortcutLabelForCommand } from "~/keybindings";
import { useMemberWorkbench } from "../gateway/useMemberWorkbench";
import { useMemberWorkbenchShortcuts } from "../gateway/useWorkbenchShortcuts";
import type { GroupChatMember, GroupMemberKey } from "../model/types";
import { MemberSwitcher } from "./MemberSwitcher";

const WIDTH_KEY = "kupa:workbench-width";

/**
 * A member's files, changes, terminals, browser and linked items beside the group. These are the
 * panels a single chat has, on the member's own thread, so nothing here is a second version of them.
 */
export function MemberWorkbench({
  member,
  members,
  sheet,
  layoutElement,
  onSwitch,
  onClose,
}: {
  member: GroupChatMember;
  members: ReadonlyArray<GroupChatMember>;
  sheet: boolean;
  layoutElement: HTMLElement | null;
  onSwitch: (key: GroupMemberKey) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tabsRef = useRef<RightPanelTabsHandle>(null);
  const state = useMemberWorkbench(member);
  const { thread } = member;
  const { threadRef, environmentId, project, active, available, terminals, closing, actions } =
    state;
  useMemberWorkbenchShortcuts(state, {
    onClose,
    closeSelectedTabs: () => tabsRef.current?.closeSelectedTabs() ?? false,
  });

  return (
    <>
      <DeviceSetupDialogHost threadKey={state.threadKey} threadRef={threadRef} />
      <RightPanelTerminalReconciler threadRef={threadRef} />
      <ChatRightPanel
        ref={tabsRef}
        threadRef={threadRef}
        sheet={sheet}
        workspaceLayoutElement={layoutElement}
        widthStorageKey={WIDTH_KEY}
        sheetAnimationDurationMs={0}
        onCloseSheet={onClose}
        open={state.open}
        keybindings={state.keybindings}
        getShortcutContext={state.getShortcutContext}
        maximized={state.maximized}
        controlsInTabBar
        layoutControls={
          <div className="flex items-center gap-0.5 [-webkit-app-region:no-drag]">
            <MemberSwitcher member={member} members={members} onSwitch={onSwitch} />
            {sheet ? null : (
              <RightPanelMaximizeControl
                maximized={state.maximized}
                onToggle={actions.toggleRightPanelMaximizedStable}
                shortcutLabel={shortcutLabelForCommand(
                  state.keybindings,
                  "rightPanel.toggleMaximized",
                )}
              />
            )}
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Back to the group chat`}
                  onClick={onClose}
                />
              }
              label={gt`Back to the group chat`}
              side="bottom"
            >
              <XIcon />
            </SharedTooltipTrigger>
          </div>
        }
        surfaces={state.surfaces}
        selectionScope={state.threadKey}
        environmentId={environmentId}
        activeSurfaceId={active?.id ?? null}
        pendingSurfaceIds={state.pendingFiles}
        terminalLabelsById={terminals.labels}
        onActivate={actions.activateRightPanelSurfaceStable}
        onKeepFile={actions.keepFileSurfaceStable}
        onCloseSurface={closing.closeSurface}
        onCloseSelectedSurfaces={closing.closeSelectedSurfaces}
        onCloseOtherSurfaces={closing.closeOtherSurfaces}
        onCloseSurfacesToRight={closing.closeSurfacesToRight}
        onCloseAllSurfaces={closing.closeAllSurfaces}
        onOpenInMainView={state.openInMainView}
        onRenameDevice={(surfaceId, title) =>
          state.renameDevice(
            surfaceId,
            title,
            m(msg({ context: "a simulator or emulator" })`Device`),
          )
        }
        onMoveSurfaces={actions.moveRightPanelSurfacesStable}
        onCopyFilePath={actions.copyRightPanelFilePathStable}
        onAddBrowser={() => actions.createBrowserSurface()}
        onAddBrowserInProfile={actions.createBrowserSurfaceStable}
        onDuplicateBrowser={actions.duplicateBrowserSurfaceStable}
        onAddTerminal={terminals.add}
        onAddDiff={actions.addDiffSurfaceStable}
        onAddFiles={actions.addFilesSurfaceStable}
        onAddPullRequest={actions.addPullRequestSurfaceStable}
        onAddPullRequests={actions.addPullRequestsSurfaceStable}
        onAddDevice={actions.addDeviceSurfaceStable}
        onAddSubagents={actions.addSubagentsSurfaceStable}
        browserAvailable={available.browser}
        terminalAvailable={available.terminal}
        diffAvailable={available.diff}
        filesAvailable={available.files}
        pullRequestAvailable={available.pullRequest}
        pullRequestsAvailable={available.linkedItems}
        deviceAvailable
        subagentsAvailable={available.subagents}
        subagentsStatus={(thread.runningSubagentCount ?? 0) > 0 ? "running" : null}
      >
        <RightPanelSurfaceContent
          surface={active}
          activeSurfaceId={active?.id ?? null}
          threadRef={threadRef}
          serverThreadRef={threadRef}
          environmentId={environmentId}
          visible={state.open}
          composerDraftTarget={threadRef}
          keybindings={state.keybindings}
          previewScripts={project?.scripts}
          workspaceMutationId={state.filesMutationId}
          workspaceRevision={state.mutationId}
          getShortcutContext={state.getShortcutContext}
          onCloseSurface={closing.closeSurface}
          onBackToSubagents={available.subagents ? actions.addSubagentsSurfaceStable : undefined}
          onOpenInMainView={state.openInMainView}
          sideChatParentPanel={{
            hostRef: threadRef,
            openToolDiff: actions.onOpenToolDiffStable,
            runShellCommand: terminals.run,
          }}
          terminal={terminals.panel}
          pullRequest={{
            capabilityKnown: state.serverReported,
            supported: state.serverReported,
            projectId: thread.projectId,
            pullRequests: state.pullRequests,
            linkedPullRequest: thread.linkedPullRequest ?? null,
            branchPullRequest: thread.branchPullRequest,
            onBack:
              state.pullRequests.length > 1 ? actions.addPullRequestsSurfaceStable : undefined,
          }}
          issuesSupported={state.issuesSupported}
          files={{
            projectId: project?.id,
            projectName: project?.title ?? null,
            workspaceRoot: state.folder ?? undefined,
            availableEditors: state.editors,
            pendingSurfaceIds: state.pendingFiles,
            onOpenFile: actions.openFileSurfaceStable,
            onPendingChange: state.setFilePending,
          }}
        />
      </ChatRightPanel>
    </>
  );
}
