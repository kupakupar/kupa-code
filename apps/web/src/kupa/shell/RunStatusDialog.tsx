import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useElapsed, workStartedAt } from "../chat/MemberWork";
import { GroupMemberAvatar, MEMBER_STATUS } from "../design/Avatar";
import { canCheckAgentPrograms, canPauseAndQuit } from "../gateway/agentPrograms";
import { useNameList } from "../gateway/useNameList";
import { useRunStatus } from "../gateway/useRunStatus";
import type { RunRow } from "../model/runStatus";
import { AgentPrograms, PauseAndQuit } from "./AgentPrograms";
import { usePlaceName } from "./useChatName";
import { setShowingRunStatus, useWorkbenchStore } from "./workbenchStore";

type RunStatus = ReturnType<typeof useRunStatus>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="kupa-label pb-1 text-muted-foreground">{title}</h3>
      <ul className="-mx-2">{children}</ul>
    </section>
  );
}

function Row({ row, status, showPlace }: { row: RunRow; status: RunStatus; showPlace: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const placeName = usePlaceName();
  const elapsed = useElapsed();
  const { chat, group, phase } = row;
  const { environmentId } = chat.threadRef;
  const queue = status.queues.get(chat.key);
  const time = elapsed(workStartedAt(chat));
  const tasks = chat.thread.pendingBackgroundTasks.length;
  const doing = {
    working: () => (time === null ? gt`Just started` : gt`Working for ${{ time }}`),
    background: () =>
      gt`${plural(
        { count: tasks },
        {
          one: part`${{ count: tasks }} background command still runs`,
          other: part`${{ count: tasks }} background commands still run`,
        },
      )}`,
    queued: () => gt`Waiting for its turn to start`,
    waiting: () => m(MEMBER_STATUS[chat.status].label),
    interrupted: () => gt`Cut off before it finished`,
    failed: () => gt`Failed`,
  }[phase]();
  const queued =
    queue === undefined
      ? null
      : queue.held
        ? gt`Queued: ${{ count: queue.count }}, paused`
        : gt`Queued: ${{ count: queue.count }}`;
  return (
    <li>
      <button
        type="button"
        className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => {
          setShowingRunStatus(false);
          if (group !== null) void navigate({ to: "/groups", search: { group: group.id } });
          else {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(chat.threadRef),
            });
          }
        }}
      >
        <GroupMemberAvatar member={chat} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-5">{placeName(row)}</span>
          <span className="kupa-label block text-muted-foreground wrap-anywhere">
            {[doing, queued].filter(Boolean).join(" · ")}
          </span>
        </span>
        {showPlace ? (
          <span className="kupa-meta max-w-2/5 shrink-0 truncate text-muted-foreground">
            {status.isLocal(environmentId) ? gt`This computer` : status.placeName(environmentId)}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function RunStatusDialog() {
  const gt = useGT();
  const nameList = useNameList();
  const status = useRunStatus();
  const { running, waiting, unfinished, subtasks, unknownEnvironmentIds } = status;
  const rows = [...running, ...waiting, ...unfinished];
  const onlyHere = rows.every(({ chat }) => status.isLocal(chat.threadRef.environmentId));
  const workKey = JSON.stringify([
    ...running.map(({ chat, phase }) => [chat.key, phase]),
    ...subtasks.map(({ id }) => id),
  ]);
  const list = (part: ReadonlyArray<RunRow>) =>
    part.map((row) => <Row key={row.chat.key} row={row} status={status} showPlace={!onlyHere} />);
  return (
    <Dialog open onOpenChange={(open) => !open && setShowingRunStatus(false)}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>What is running</T>
          </DialogTitle>
          <DialogDescription>
            {running.length + subtasks.length === 0
              ? unknownEnvironmentIds.length === 0
                ? gt`No task is running right now.`
                : gt`No task is running on the connected computers.`
              : onlyHere && subtasks.every(({ environmentId }) => status.isLocal(environmentId))
                ? gt`Everything here runs on this computer.`
                : gt`Tasks on other computers go on when you quit here.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {unknownEnvironmentIds.length === 0 ? null : (
            <p className="kupa-label flex gap-2 text-warning-foreground">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 wrap-anywhere">
                {gt`Cannot reach ${{ names: nameList(unknownEnvironmentIds.map(status.placeName)) }}, so it is unknown what runs there.`}
              </span>
            </p>
          )}
          {running.length === 0 ? null : <Section title={gt`Running`}>{list(running)}</Section>}
          {subtasks.length === 0 ? null : (
            <p className="kupa-label text-muted-foreground">
              {gt`${plural(
                { count: subtasks.length },
                {
                  one: part`${{ count: subtasks.length }} task handed to a subagent is running too.`,
                  other: part`${{ count: subtasks.length }} tasks handed to subagents are running too.`,
                },
              )}`}
            </p>
          )}
          {waiting.length === 0 ? null : <Section title={gt`Needs you`}>{list(waiting)}</Section>}
          {unfinished.length === 0 ? null : (
            <Section title={gt`Not finished`}>{list(unfinished)}</Section>
          )}
          {canCheckAgentPrograms() ? <AgentPrograms workKey={workKey} /> : null}
        </DialogPanel>
        {canPauseAndQuit() ? <PauseAndQuit /> : null}
      </DialogPopup>
    </Dialog>
  );
}

/** Mounted once at the root, so it stays while the list it was opened from closes. */
export function RunStatusDialogHost() {
  const showing = useWorkbenchStore((state) => state.showingRunStatus);
  return showing ? <RunStatusDialog /> : null;
}
