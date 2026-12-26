import type { DesktopAgentJobs } from "@t3tools/contracts";

export interface AgentProgram {
  readonly agent: "codex" | "claude" | "other";
  readonly running: number;
  readonly stopping: number;
  /** Started by this app, and Windows could not say whether it has ended. */
  readonly unverified: number;
}

const AGENTS = ["codex", "claude", "other"] as const;

/** The programs that may still run, per agent. One that has ended is history and says nothing. */
export function liveAgentPrograms({
  groups,
}: Pick<DesktopAgentJobs, "groups">): ReadonlyArray<AgentProgram> {
  return AGENTS.flatMap((agent): AgentProgram[] => {
    const count = (...phases: ReadonlyArray<DesktopAgentJobs["groups"][number]["phase"]>) =>
      groups
        .filter(
          (group) =>
            phases.includes(group.phase) &&
            (group.agent === agent || (agent === "other" && group.agent === "acp")),
        )
        .reduce((total, group) => total + group.count, 0);
    const program = {
      agent,
      running: count("starting", "running"),
      stopping: count("stopping"),
      unverified: count("unverified"),
    };
    return program.running + program.stopping + program.unverified === 0 ? [] : [program];
  });
}
