import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import type { AgentProgramCheck } from "../gateway/agentPrograms";
import { type AgentProgram, liveAgentPrograms } from "../model/agentPrograms";

export function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="kupa-label flex gap-2 text-warning-foreground">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="kupa-label pb-1 text-muted-foreground">{title}</h3>
      <ul className="-mx-2">{children}</ul>
    </section>
  );
}

export function ProgramList({ programs }: { programs: ReadonlyArray<AgentProgram> }) {
  const gt = useGT();
  const nameOf = ({ agent }: AgentProgram) =>
    agent === "codex" ? "Codex" : agent === "claude" ? "Claude Code" : gt`Other agents`;
  const stateOf = ({ running, stopping, stopped, unverified }: AgentProgram) =>
    [
      running === 0 ? null : gt`${{ count: running }} running`,
      stopping === 0 ? null : gt`${{ count: stopping }} stopping`,
      stopped === 0 ? null : gt`${{ count: stopped }} stopped`,
      unverified === 0 ? null : gt`${{ count: unverified }} could not be checked`,
    ]
      .filter(Boolean)
      .join(" · ");
  if (programs.length === 0) return null;
  return (
    <ul>
      {programs.map((program) => (
        <li key={program.agent} className="flex justify-between gap-3 py-0.5 text-sm">
          <span className="min-w-0 truncate">{nameOf(program)}</span>
          <span className="kupa-label shrink-0 text-muted-foreground tabular-nums">
            {stateOf(program)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The agent programs this app started here. It never claims to know about any other program. */
export function AgentPrograms({ jobs, checking, refresh }: AgentProgramCheck) {
  const gt = useGT();
  const live = jobs ? liveAgentPrograms(jobs) : [];
  const label = gt`Check again`;
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <h3 className="kupa-label text-muted-foreground">
          <T>Programs on this computer</T>
        </h3>
        <SharedTooltipTrigger
          label={label}
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={label}
              disabled={checking}
              onClick={refresh}
            />
          }
        >
          <RefreshIcon refreshing={checking} />
        </SharedTooltipTrigger>
      </div>
      <div className="space-y-1 pt-1">
        <ProgramList programs={live} />
        {checking ? (
          live.length === 0 ? (
            <p className="text-sm">
              <T>Checking…</T>
            </p>
          ) : null
        ) : jobs === null || jobs?.incomplete === true ? (
          <Warning>
            <T>Some programs could not be checked, so they may still be running.</T>
          </Warning>
        ) : live.length === 0 ? (
          <p className="text-sm">
            <T>No tracked agent program is running.</T>
          </p>
        ) : null}
        <p className="kupa-label text-muted-foreground">
          <T>
            Only agent programs started by this computer's main environment are counted, not
            terminals or other environments. A Codex or Claude Code you opened yourself is not
            listed here and is never stopped.
          </T>
        </p>
      </div>
    </section>
  );
}
