import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  FileDiffIcon,
  FileIcon,
  FolderIcon,
  GlobeIcon,
  type LucideIcon,
  MessageSquareIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { type CSSProperties, lazy, Suspense, useState } from "react";

import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { cn } from "~/lib/utils";
import type { RightPanelSurface } from "~/rightPanelStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { MemberPanel } from "../gateway/useMemberPanel";
import { useMemberWorkspace } from "../gateway/useMemberWorkspace";

const FilePreviewPanel = lazy(() => import("~/components/files/FilePreviewPanel"));
const DiffPanel = lazy(() => import("~/components/DiffPanel"));
const PreviewPanel = lazy(() =>
  import("~/components/preview/PreviewPanel").then((module) => ({ default: module.PreviewPanel })),
);

const NO_PENDING: ReadonlySet<string> = new Set();
const MIN_WIDTH = 360;
const MAX_WIDTH = 1_100;

const SURFACE_ICON: Partial<Record<RightPanelSurface["kind"], LucideIcon>> = {
  file: FileIcon,
  files: FolderIcon,
  preview: GlobeIcon,
  diff: FileDiffIcon,
};

const fileName = (path: string) => path.split(/[\\/]/).findLast((part) => part !== "") ?? path;

function useSurfaceLabel() {
  const gt = useGT();
  return (surface: RightPanelSurface) => {
    switch (surface.kind) {
      case "file":
        return surface.attachment?.name ?? fileName(surface.relativePath);
      case "files":
        return gt`Files`;
      case "diff":
        return gt`Changes`;
      default:
        return gt`Browser`;
    }
  };
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Spinner size="md" />
    </div>
  );
}

/**
 * Files, pages and changes a member produced, beside the conversation about them. Pages run in the
 * viewers' own sandboxed frames; this panel only decides what is open.
 */
export function MemberPreviewPanel({ panel }: { panel: MemberPanel }) {
  const gt = useGT();
  const label = useSurfaceLabel();
  const { member, active, surfaces } = panel;
  const { threadRef } = member;
  const workspace = useMemberWorkspace(member);
  const [refreshes, setRefreshes] = useState(0);
  const { width, handlers } = useResizableWidth({
    storageKey: "kupa:preview-width",
    defaultWidth: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, window.innerWidth * 0.42))),
    minWidth: MIN_WIDTH,
    maxWidth: MAX_WIDTH,
    edge: "left",
  });
  const revision = `${workspace.revision}:${refreshes}`;

  const content = () => {
    switch (active.kind) {
      case "preview":
        return (
          <PreviewPanel mode="embedded" threadRef={threadRef} tabId={active.resourceId} visible />
        );
      case "diff":
        return (
          <DiffPanel
            mode="embedded"
            threadRef={threadRef}
            composerDraftTarget={threadRef}
            workspaceMutationId={revision}
            visible
          />
        );
      case "files":
      case "file": {
        const attachment = active.kind === "file" ? active.attachment : undefined;
        if (attachment === undefined && workspace.folder === null) {
          return (
            <p className="kupa-label p-6 text-center text-muted-foreground">
              <T>This member's folder is not available, so its files cannot be shown.</T>
            </p>
          );
        }
        const store = useRightPanelStore.getState();
        return (
          <FilePreviewPanel
            key={`${member.key}:${attachment?.id ?? workspace.folder}`}
            environmentId={workspace.environmentId}
            cwd={workspace.folder ?? ""}
            projectName={workspace.project?.title ?? ""}
            projectId={workspace.project?.id}
            threadRef={threadRef}
            composerDraftTarget={threadRef}
            keybindings={workspace.keybindings}
            availableEditors={workspace.editors}
            openInShortcutEnabled
            relativePath={active.kind === "file" ? active.relativePath : null}
            {...(attachment === undefined ? {} : { attachment })}
            revealLine={active.kind === "file" ? active.revealLine : null}
            revealRequestId={active.kind === "file" ? active.revealRequestId : 0}
            onOpenFile={(path, tabMode) => store.openFile(threadRef, path, undefined, tabMode)}
            onNavigateFolder={(path, trail, keepSource) =>
              store.navigateFolder(threadRef, active.id, path, trail, keepSource)
            }
            folderTrail={active.folderTrail}
            onPendingChange={() => {}}
            selectedFilePending={NO_PENDING.has(active.id)}
            workspaceMutationId={revision}
          />
        );
      }
      default:
        return null;
    }
  };

  return (
    <aside
      aria-label={gt`Preview`}
      style={
        {
          [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
          "--kupa-preview-width": `var(${RESIZABLE_WIDTH_PROPERTY})`,
        } as CSSProperties
      }
      className="absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l bg-background md:w-(--kupa-preview-width) md:max-w-[calc(100%-4rem)] lg:relative lg:inset-auto lg:z-auto lg:max-w-[calc(100%-22rem)] lg:shrink-0"
    >
      <RightPanelResizeHandle handlers={handlers} label={gt`Resize preview`} />
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 border-b ps-3 pe-2 max-md:pl-(--workspace-titlebar-content-left) wco:pr-(--workspace-native-controls-inset)",
          isElectron && "drag-region",
        )}
      >
        <div
          role="tablist"
          aria-label={gt`Open previews`}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {surfaces.map((surface) => {
            const Icon = SURFACE_ICON[surface.kind] ?? FileIcon;
            const selected = surface.id === active.id;
            const name = label(surface);
            return (
              <span
                key={surface.id}
                className={cn(
                  "flex h-7 max-w-52 shrink-0 items-center rounded-md ps-2 pe-0.5 [-webkit-app-region:no-drag]",
                  selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent",
                )}
              >
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => panel.activate(surface)}
                      className="kupa-label flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    />
                  }
                  label={surface.kind === "file" ? surface.relativePath : name}
                  side="bottom"
                >
                  <Icon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{name}</span>
                </SharedTooltipTrigger>
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Close ${{ name }}`}
                  onClick={() => panel.closeSurface(surface)}
                >
                  <XIcon />
                </Button>
              </span>
            );
          })}
        </div>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Reload preview`}
              onClick={() => setRefreshes(refreshes + 1)}
            />
          }
          label={gt`Reload preview`}
          side="bottom"
        >
          <RotateCwIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Open ${{ name: member.name }}'s chat`}
              render={
                <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />
              }
            />
          }
          label={gt`Open ${{ name: member.name }}'s chat`}
          side="bottom"
        >
          <MessageSquareIcon />
        </SharedTooltipTrigger>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close preview`}
          onClick={panel.close}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Suspense fallback={<Loading />}>{content()}</Suspense>
      </div>
    </aside>
  );
}
