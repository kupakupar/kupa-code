import type { DesktopAgentJobs, DesktopQuitAnswer, DesktopQuitStage } from "@t3tools/contracts";
import { useEffect, useState } from "react";

/** A browser tab cannot see or stop programs, and an older desktop app has no way to ask. */
export const canCheckAgentPrograms = () => window.desktopBridge?.inspectAgentJobs !== undefined;
export const canPauseAndQuit = () => window.desktopBridge?.pauseAndQuit !== undefined;

/** Call only once the user has confirmed. True means the app is now stopping, not that it stopped. */
export const pauseAndQuit = async () =>
  (await window.desktopBridge?.pauseAndQuit?.().catch(() => false)) ?? false;

/** False when the app has stopped waiting for this stage, so it must come off the screen. */
export const answerQuitStage = async (answer: DesktopQuitAnswer) =>
  (await window.desktopBridge?.answerQuitStage?.(answer).catch(() => false)) ?? false;

/** Quitting starts outside the page, so the app sends each stage here to be shown. */
export function useQuitStage(show: (stage: DesktopQuitStage) => void): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the desktop app until unmount
  useEffect(() => window.desktopBridge?.onQuitStage?.(show), [show]);
}

export interface AgentProgramCheck {
  /** Undefined until the first answer, null when this computer could not be checked. */
  readonly jobs: DesktopAgentJobs | null | undefined;
  /** An answer is on its way, so `jobs` is from before and must not be read as "stopped". */
  readonly checking: boolean;
  readonly refresh: () => void;
}

const inspect = async (): Promise<DesktopAgentJobs | null> =>
  (await window.desktopBridge?.inspectAgentJobs?.().catch(() => null)) ?? null;

/** Asks again when `workKey` changes and on request, and never on a timer. */
export function useAgentPrograms(workKey: string): AgentProgramCheck {
  // Each question has its own number. Work that starts and ends before the answer arrives brings
  // back the same key, and the answer to the first question must not count for the last one.
  const [question, setQuestion] = useState({ workKey, number: 1 });
  if (question.workKey !== workKey) setQuestion({ workKey, number: question.number + 1 });
  const [answer, setAnswer] = useState<{
    readonly number: number;
    readonly jobs: DesktopAgentJobs | null;
  } | null>(null);
  const { number } = question;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the desktop app's process list, which React cannot see
  useEffect(() => {
    if (!canCheckAgentPrograms()) return;
    let isLive = true;
    void inspect().then((jobs) => {
      if (isLive) setAnswer({ number, jobs });
    });
    return () => {
      isLive = false;
    };
  }, [number]);
  return {
    jobs: answer?.jobs,
    checking: answer?.number !== number,
    refresh: () => setQuestion((current) => ({ ...current, number: current.number + 1 })),
  };
}
