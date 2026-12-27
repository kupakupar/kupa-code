import type { DesktopQuitStage } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useElapsed, workStartedAt } from "../chat/MemberWork";
import { GroupMemberAvatar, MEMBER_STATUS } from "../design/Avatar";
import {
  answerQuitStage,
  canCheckAgentPrograms,
  canPauseAndQuit,
  pauseAndQuit,
  useAgentPrograms,
  useQuitStage,
} from "../gateway/agentPrograms";
import { useNameList } from "../gateway/useNameList";
import { useRunStatus } from "../gateway/useRunStatus";
import { liveAgentPrograms } from "../model/agentPrograms";
import { isMemberRunning } from "../model/rooms";
import type { RunRow } from "../model/runStatus";
import { AgentPrograms, Section, Warning } from "./AgentPrograms";
import { type BeforePause, QuitResult } from "./QuitResult";
import { usePlaceName } from "./useChatName";
import {
  endQuitStage,
  setShowingRunStatus,
  showQuitStage,
  useWorkbenchStore,
} from "./workbenchStore";

type RunStatus = ReturnType<typeof useRunStatus>;

function Row({
  row,
  status,
  showPlace,
  onOpen,
}: {
  row: RunRow;
  status: RunStatus;
  showPlace: boolean;
  onOpen: () => void;
}) {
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
  const longest = queue === undefined ? null : elapsed(queue.since);
  const waited = longest === null ? null : gt`longest wait ${{ time: longest }}`;
  return (
    <li>
      <button
        type="button"
        className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => {
          onOpen();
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
            {[doing, queued, waited].filter(Boolean).join(" · ")}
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

/** What stops, and the ways out. "Keep running" is offered only when the app was asked to quit. */
function PauseFooter({
  step,
  onStep,
  onPause,
  onCancel,
  onMinimize,
}: {
  step: "idle" | "asking" | "stopping" | "refused";
  onStep: (step: "idle" | "asking") => void;
  onPause: () => void;
  onCancel: () => void;
  onMinimize?: (() => void) | undefined;
}) {
  const asking = step === "asking" || step === "stopping";
  const stopping = step === "stopping";
  return (
    <DialogFooter>
      {step === "idle" ? null : (
        <p role="status" className="kupa-label w-full text-muted-foreground max-sm:order-last">
          {step === "refused" ? (
            <T>Kupa Code is busy and did not start stopping. Try again.</T>
          ) : stopping ? (
            <T>Saving and stopping. This takes a few seconds.</T>
          ) : (
            <T>
              Pausing cuts off the work on this computer where it is. Kupa Code saves what it can
              continue, stops the programs it started and quits. Next time it asks before going on.
            </T>
          )}
        </p>
      )}
      {asking ? (
        <DialogAction autoFocus variant="ghost" disabled={stopping} onClick={onCancel}>
          <T>Cancel</T>
        </DialogAction>
      ) : null}
      {onMinimize === undefined ? null : (
        <Button variant="outline" disabled={stopping} onClick={onMinimize}>
          <T>Minimize and keep running</T>
        </Button>
      )}
      <Button
        variant={asking ? "destructive" : "outline"}
        disabled={stopping}
        onClick={(event) => {
          // The same spot asks first and stops next, so a double click would skip the question.
          if (event.detail > 1) return;
          if (asking) onPause();
          else onStep("asking");
        }}
      >
        {stopping ? <Spinner /> : null}
        <T>Pause and quit</T>
      </Button>
    </DialogFooter>
  );
}

function RunStatusDialog({ stage }: { stage: DesktopQuitStage | null }) {
  const gt = useGT();
  const nameList = useNameList();
  const placeName = usePlaceName();
  const status = useRunStatus();
  const { running, waiting, unfinished, subtasks, unknownEnvironmentIds } = status;
  const [step, setStep] = useState<"idle" | "asking" | "stopping" | "refused">("idle");
  const [before, setBefore] = useState<BeforePause>({ tasks: [], programs: [] });
  const [leaving, setLeaving] = useState(false);
  const quitting = stage?.stage === "ask";
  const stopping = step === "stopping" && (stage === null || quitting);
  const stageId = stage?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the desktop app this stage is on screen, or it falls back to a system prompt
  useEffect(() => {
    if (stageId === undefined) return;
    void answerQuitStage({ id: stageId, answer: "seen" }).then((isAwaited) => {
      if (!isAwaited) endQuitStage(stageId);
    });
  }, [stageId]);

  const isHere = ({ chat }: RunRow) => status.isLocal(chat.threadRef.environmentId);
  // A question whose turn is over survives a quit, so only work with a live turn is at stake.
  const atStake = [...running, ...waiting.filter(({ chat }) => isMemberRunning(chat))].filter(
    isHere,
  );
  const subtasksHere = subtasks.filter(({ environmentId }) => status.isLocal(environmentId));
  const programs = useAgentPrograms(
    JSON.stringify([
      ...running.map(({ chat, phase }) => [chat.key, phase]),
      ...subtasks.map(({ id }) => id),
    ]),
  );
  const unfinishedHere = Math.max(
    atStake.length + subtasksHere.length,
    programs.jobs?.openWork ?? 0,
  );

  const close = () => {
    if (stopping || leaving) return;
    if (stage?.stage === "result") {
      setLeaving(true);
      void answerQuitStage({ id: stage.id, answer: "close" });
      return;
    }
    setShowingRunStatus(false);
    if (stage === null) return;
    void answerQuitStage({ id: stage.id, answer: quitting ? "cancel" : "close" });
    endQuitStage(stage.id);
  };
  const pause = async () => {
    setBefore({
      tasks: atStake.map((row) => ({ key: row.chat.key, name: placeName(row) })),
      programs: programs.jobs ? liveAgentPrograms(programs.jobs) : [],
    });
    setStep("stopping");
    if (stage === null) {
      if (!(await pauseAndQuit())) setStep("refused");
    } else if (!(await answerQuitStage({ id: stage.id, answer: "pause" }))) {
      endQuitStage(stage.id);
    }
  };

  const shown = [...running, ...waiting, ...(quitting ? [] : unfinished)];
  const onlyHere = shown.every(isHere);
  const list = (part: ReadonlyArray<RunRow>) =>
    part.map((row) => (
      <Row key={row.chat.key} row={row} status={status} showPlace={!onlyHere} onOpen={close} />
    ));
  const summary = () => {
    if (quitting) {
      if (unfinishedHere > 0) {
        return gt`${plural(
          { count: unfinishedHere },
          {
            one: part`${{ count: unfinishedHere }} task on this computer is not done.`,
            other: part`${{ count: unfinishedHere }} tasks on this computer are not done.`,
          },
        )}`;
      }
      return programs.checking
        ? gt`Checking what still runs on this computer…`
        : gt`It could not be confirmed that nothing runs on this computer.`;
    }
    if (running.length + subtasks.length > 0) {
      return onlyHere && subtasksHere.length === subtasks.length
        ? gt`Everything here runs on this computer.`
        : gt`Tasks on other computers go on when you quit here.`;
    }
    if (waiting.length > 0) return gt`Nothing is running, and some tasks wait for you.`;
    return unknownEnvironmentIds.length === 0
      ? gt`No task is running right now.`
      : gt`No task is running on the connected computers.`;
  };

  return (
    <Dialog
      open
      onOpenChange={(open, { reason }) => {
        // Closing the outcome quits, which a stray click beside it must not do.
        if (!open && !(stage?.stage === "result" && reason === "outside-press")) close();
      }}
    >
      <DialogPopup className="sm:max-w-md" showCloseButton={!stopping && !leaving}>
        {stage?.stage === "result" ? (
          <QuitResult jobs={stage.jobs} before={before} leaving={leaving} onQuit={close} />
        ) : stage?.stage === "not-saved" ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <T>Kupa Code did not quit</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  The pause could not be saved, so nothing was stopped. Check that the disk has room
                  and the data folder can be written to, then try again.
                </T>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogAction autoFocus onClick={close}>
                <T>Got it</T>
              </DialogAction>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{quitting ? gt`Quit Kupa Code?` : gt`What is running`}</DialogTitle>
              <DialogDescription>{summary()}</DialogDescription>
            </DialogHeader>
            <DialogPanel inert={stopping}>
              {unknownEnvironmentIds.length === 0 ? null : (
                <Warning>
                  {gt`Cannot reach ${{ names: nameList(unknownEnvironmentIds.map(status.placeName)) }}, so it is unknown what runs there.`}
                </Warning>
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
              {waiting.length === 0 ? null : (
                <Section title={gt`Needs you`}>{list(waiting)}</Section>
              )}
              {quitting || unfinished.length === 0 ? null : (
                <Section title={gt`Not finished`}>{list(unfinished)}</Section>
              )}
              {canCheckAgentPrograms() ? <AgentPrograms {...programs} /> : null}
            </DialogPanel>
            {quitting ? (
              <PauseFooter
                step={stopping ? "stopping" : "asking"}
                onStep={setStep}
                onPause={() => void pause()}
                onCancel={close}
                onMinimize={() => {
                  void answerQuitStage({ id: stage.id, answer: "minimize" });
                  setShowingRunStatus(false);
                  endQuitStage(stage.id);
                }}
              />
            ) : canPauseAndQuit() ? (
              <PauseFooter
                step={step}
                onStep={setStep}
                onPause={() => void pause()}
                onCancel={() => setStep("idle")}
              />
            ) : null}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

/** Mounted once at the root, so it stays while the list it was opened from closes. */
export function RunStatusDialogHost() {
  const showing = useWorkbenchStore((state) => state.showingRunStatus);
  const stage = useWorkbenchStore((state) => state.quitStage);
  useQuitStage(showQuitStage);
  return showing || stage !== null ? <RunStatusDialog stage={stage} /> : null;
}
