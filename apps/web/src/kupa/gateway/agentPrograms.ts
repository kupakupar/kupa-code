import type { DesktopAgentJobs } from "@t3tools/contracts";
import { useEffect, useState } from "react";

/** Undefined until the first answer, null when this computer could not be checked. */
type AgentPrograms = DesktopAgentJobs | null | undefined;

/** A browser tab cannot see or stop programs, and an older desktop app has no way to ask. */
export const canCheckAgentPrograms = () => window.desktopBridge?.inspectAgentJobs !== undefined;
export const canPauseAndQuit = () => window.desktopBridge?.pauseAndQuit !== undefined;

/** Call only once the user has confirmed. True means the app is now stopping, not that it stopped. */
export const pauseAndQuit = async () =>
  (await window.desktopBridge?.pauseAndQuit?.().catch(() => false)) ?? false;

const inspect = async (): Promise<DesktopAgentJobs | null> =>
  (await window.desktopBridge?.inspectAgentJobs?.().catch(() => null)) ?? null;

/** Asks again when `workKey` changes and on request, and never on a timer. */
export function useAgentPrograms(workKey: string): {
  readonly programs: AgentPrograms;
  readonly checking: boolean;
  readonly refresh: () => void;
} {
  const [programs, setPrograms] = useState<AgentPrograms>(undefined);
  const [asked, setAsked] = useState(0);
  const question = `${asked}:${workKey}`;
  const [answered, setAnswered] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the desktop app's process list, which React cannot see
  useEffect(() => {
    let isLive = true;
    void inspect().then((next) => {
      if (!isLive) return;
      setPrograms(next);
      setAnswered(question);
    });
    return () => {
      isLive = false;
    };
  }, [question]);
  return {
    programs,
    checking: answered !== question,
    refresh: () => setAsked((count) => count + 1),
  };
}
