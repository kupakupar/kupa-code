import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { CLI_RELEASES_PAGE_URL } from "@t3tools/shared/cliRelease";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CircleArrowUpIcon, TriangleAlertIcon } from "lucide-react";

import {
  canCheckForUpdate,
  getDesktopUpdateHold,
  getDesktopUpdateHoldText,
  getDesktopUpdateStatusText,
  resolveDesktopUpdateButtonAction,
} from "~/components/desktopUpdate.logic";
import { checkForLocalUpdate } from "~/components/sidebar/SidebarUpdatePill";
import { ReleaseLink, ReleaseNoteList } from "~/components/sidebar/SidebarUpdateReleaseNotes";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { isElectron } from "~/env";
import { useRunningTaskNames } from "~/kupa/gateway/runningTasks";
import { cn } from "~/lib/utils";
import { useDesktopUpdateState } from "~/state/desktopUpdate";
import { formatRelativeTimeLabel } from "~/timestampFormat";

const NAMED_TASKS = 6;
const RING = 2 * Math.PI * 14;

function progressOf(state: DesktopUpdateState): number {
  return Math.min(100, Math.max(0, Math.floor(state.downloadPercent ?? 0)));
}

/** The rail's own entry to updates: always there, and it shows a download or a waiting install. */
export function RailUpdateItem({ className }: { className: string }) {
  const state = useDesktopUpdateState();
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const bridge = isElectron ? window.desktopBridge : undefined;
  if (!bridge || !state) return null;

  const action = resolveDesktopUpdateButtonAction(state);
  const downloading = state.status === "downloading";
  const failed = state.errorContext !== null;
  const status = getDesktopUpdateStatusText(state, null, m);
  const label =
    status !== null && (failed || downloading || action !== "none")
      ? status
      : gt`Check for updates`;
  return (
    <SharedTooltipTrigger
      label={label}
      side="right"
      render={
        <button
          type="button"
          aria-label={label}
          className={className}
          onClick={() => {
            if (action === "none" && canCheckForUpdate(state)) void checkForLocalUpdate(bridge);
            if (pathname !== "/settings/about") {
              void navigate({ to: "/settings/about", replace: pathname.startsWith("/settings") });
            }
          }}
        />
      }
    >
      <CircleArrowUpIcon className="size-5.5" />
      {downloading ? (
        <svg
          aria-hidden
          viewBox="0 0 32 32"
          className="pointer-events-none absolute inset-1 -rotate-90 text-primary"
        >
          <circle cx="16" cy="16" r="14" fill="none" className="stroke-border" strokeWidth="2" />
          <circle
            cx="16"
            cy="16"
            r="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={RING}
            strokeDashoffset={RING * (1 - progressOf(state) / 100)}
          />
        </svg>
      ) : failed || action !== "none" ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-1.5 right-1.5 size-2 rounded-full",
            failed ? "bg-warning" : "bg-primary",
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

function RunningTasks({ names }: { names: ReadonlyArray<string> }) {
  const gt = useGT();
  const more = names.length - NAMED_TASKS;
  return (
    <ul className="list-disc space-y-0.5 pl-4">
      {names.slice(0, NAMED_TASKS).map((name, index) => (
        // Two tasks can share a name, and the list is replaced as a whole.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="break-words">
          {name}
        </li>
      ))}
      {more > 0 ? <li>{gt`More: ${{ more }}`}</li> : null}
    </ul>
  );
}

/** Everything about this app's update that needs more than its one-line status. */
export function AppUpdateDetails({
  state,
  shell,
}: {
  state: DesktopUpdateState;
  shell: Pick<DesktopBridge, "openExternal"> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const runningTasks = useRunningTaskNames();
  const action = resolveDesktopUpdateButtonAction(state);
  const hold = getDesktopUpdateHold(state, runningTasks);
  const last = state.lastInstall;
  const percent = progressOf(state);
  const showsNotes = state.status === "downloading" || action !== "none";
  return (
    <div className="flex flex-col gap-3 pt-3 text-xs leading-5 text-muted-foreground empty:hidden">
      {state.status === "downloading" ? (
        <div
          role="progressbar"
          aria-label={gt`Download progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      {state.errorContext !== null && state.message ? (
        <p className="break-words">{state.message}</p>
      ) : null}
      {last && last.outcome !== "applied" && action === "none" ? (
        <p>
          {gt`Version ${{ next: last.toVersion }} was not installed. ${{ current: last.fromVersion }} was kept.`}
        </p>
      ) : null}
      {last?.outcome === "applied" && action === "none" ? (
        <p>{gt`Updated from ${{ previous: last.fromVersion }} to ${{ current: last.toVersion }}.`}</p>
      ) : null}
      {hold ? (
        <div role="status" className="flex gap-2 rounded-lg bg-muted/60 p-3 text-foreground">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="flex min-w-0 flex-col gap-1">
            <p>{getDesktopUpdateHoldText(hold, m)}</p>
            {hold.tasks?.length ? <RunningTasks names={hold.tasks} /> : null}
            {state.installWhenIdle ? (
              <p className="font-medium">
                <T>Kupa Code will ask you to install when they finish.</T>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {action === "install" ? (
        <p>
          <T>
            Installing backs up your conversations, closes the app for about a minute, and opens it
            again. If it fails, the current version is kept.
          </T>{" "}
          {state.packageSignature === "unsigned" ? (
            <T>
              This installer has no code signature, so Windows cannot confirm who published it. Its
              size and SHA-512 checksum match the release.
            </T>
          ) : null}
        </p>
      ) : null}
      {showsNotes && state.releaseNotes.length > 0 ? (
        <div className="max-h-80 overflow-y-auto">
          <ReleaseNoteList shell={shell} state={state} />
        </div>
      ) : (
        <div>
          <ReleaseLink shell={shell} releaseUrl={CLI_RELEASES_PAGE_URL}>
            {gt`All versions and changes on GitHub`}
          </ReleaseLink>
        </div>
      )}
    </div>
  );
}

/** The settings row's own line, which the details above expand on. */
export function useAppUpdateStatus(state: DesktopUpdateState | null): string | null {
  const m = useMessages();
  if (!state) return null;
  const checkedAt = state.checkedAt && formatRelativeTimeLabel(state.checkedAt, undefined, m);
  return getDesktopUpdateStatusText(state, checkedAt || null, m);
}
