import type { DesktopAgentJobs } from "@t3tools/contracts";

type Jobs = Pick<DesktopAgentJobs, "groups" | "incomplete" | "preparedContinuations">;
type Phase = DesktopAgentJobs["groups"][number]["phase"];

export interface AgentProgram {
  readonly agent: "codex" | "claude" | "other";
  readonly running: number;
  readonly stopping: number;
  readonly stopped: number;
  /** Started by this app, and Windows could not say whether it has ended. */
  readonly unverified: number;
}

const AGENTS = ["codex", "claude", "other"] as const;

function countPrograms(groups: Jobs["groups"]): ReadonlyArray<AgentProgram> {
  return AGENTS.map((agent) => {
    const count = (...phases: ReadonlyArray<Phase>) =>
      groups
        .filter(
          (group) =>
            phases.includes(group.phase) &&
            (group.agent === agent || (agent === "other" && group.agent === "acp")),
        )
        .reduce((total, group) => total + group.count, 0);
    return {
      agent,
      running: count("starting", "running"),
      stopping: count("stopping"),
      stopped: count("stopped"),
      unverified: count("unverified"),
    };
  });
}

/** The programs that may still run, per agent. One that has ended is history and says nothing. */
export const liveAgentPrograms = ({ groups }: Pick<Jobs, "groups">): ReadonlyArray<AgentProgram> =>
  countPrograms(groups).filter(
    ({ running, stopping, unverified }) => running + stopping + unverified > 0,
  );

export interface PauseOutcome {
  /** Every program this app started was seen to end. Anything less must not read as a clean stop. */
  readonly verified: boolean;
  readonly programs: ReadonlyArray<AgentProgram>;
  /** Tasks that will go on by themselves once resumed. Null when that could not be confirmed. */
  readonly resumable: number | null;
}

/**
 * `before` is what still ran when the pause began. The app also reports every program that ended
 * earlier, so its own count of stopped ones grows all day and says nothing about this pause.
 */
export function pauseOutcome(
  jobs: Jobs | null,
  before: ReadonlyArray<AgentProgram> = [],
): PauseOutcome {
  if (jobs === null) return { verified: false, programs: [], resumable: null };
  const { groups, incomplete, preparedContinuations } = jobs;
  return {
    verified:
      !incomplete &&
      preparedContinuations !== undefined &&
      groups.length > 0 &&
      groups.every(({ phase }) => phase === "stopped"),
    programs: countPrograms(groups)
      .map((program) => {
        const left = program.running + program.stopping + program.unverified;
        const then = before.find(({ agent }) => agent === program.agent);
        const ran = then ? then.running + then.stopping + then.unverified : 0;
        return { ...program, stopped: Math.max(0, ran - left) };
      })
      .filter(
        ({ running, stopping, stopped, unverified }) =>
          running + stopping + stopped + unverified > 0,
      ),
    resumable: preparedContinuations ?? null,
  };
}
