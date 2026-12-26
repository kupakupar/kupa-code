import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { DialogFooter } from "~/components/ui/dialog";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { pauseAndQuit, useAgentPrograms } from "../gateway/agentPrograms";
import { type AgentProgram, liveAgentPrograms } from "../model/agentPrograms";

/** The agent programs this app started here. It never claims to know about any other program. */
export function AgentPrograms({ workKey }: { workKey: string }) {
  const gt = useGT();
  const { programs, checking, refresh } = useAgentPrograms(workKey);
  const live = programs ? liveAgentPrograms(programs) : [];
  const unknown = programs === null || programs?.incomplete === true;
  const nameOf = ({ agent }: AgentProgram) =>
    agent === "codex" ? "Codex" : agent === "claude" ? "Claude Code" : gt`Other agents`;
  const stateOf = ({ running, stopping, unverified }: AgentProgram) =>
    [
      running === 0 ? null : gt`${{ count: running }} running`,
      stopping === 0 ? null : gt`${{ count: stopping }} stopping`,
      unverified === 0 ? null : gt`${{ count: unverified }} could not be checked`,
    ]
      .filter(Boolean)
      .join(" · ");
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
      {live.length === 0 ? null : (
        <ul className="pt-1">
          {live.map((program) => (
            <li key={program.agent} className="flex justify-between gap-3 py-0.5 text-sm">
              <span className="min-w-0 truncate">{nameOf(program)}</span>
              <span className="kupa-label shrink-0 text-muted-foreground tabular-nums">
                {stateOf(program)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {programs && live.length === 0 && !unknown ? (
        <p className="pt-1 text-sm">
          <T>None of the programs Kupa Code started is running.</T>
        </p>
      ) : null}
      {unknown ? (
        <p className="kupa-label flex gap-2 pt-1 text-warning-foreground">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <T>Some programs could not be checked, so they may still be running.</T>
        </p>
      ) : null}
      <p className="kupa-label pt-1 text-muted-foreground">
        <T>
          Only programs Kupa Code started are counted. A Codex or Claude Code you opened yourself is
          not listed here and is never stopped.
        </T>
      </p>
    </section>
  );
}

/** Asks in place before it stops anything. What really stopped is reported after the app has quit. */
export function PauseAndQuit() {
  const [step, setStep] = useState<"idle" | "asking" | "stopping" | "refused">("idle");
  const asking = step === "asking" || step === "stopping";
  return (
    <DialogFooter>
      {step === "idle" ? null : (
        <p role="status" className="kupa-label w-full text-muted-foreground">
          {step === "refused" ? (
            <T>Kupa Code is busy and did not start stopping. Try again.</T>
          ) : step === "stopping" ? (
            <T>Saving and stopping. The result shows once the window has closed.</T>
          ) : (
            <T>
              Work on this computer is cut off where it is. Kupa Code saves what it can continue,
              stops the programs it started and quits. Next time it asks before going on.
            </T>
          )}
        </p>
      )}
      {asking ? (
        <Button variant="ghost" disabled={step === "stopping"} onClick={() => setStep("idle")}>
          <T>Cancel</T>
        </Button>
      ) : null}
      <Button
        variant={asking ? "destructive" : "outline"}
        disabled={step === "stopping"}
        onClick={async () => {
          if (!asking) {
            setStep("asking");
            return;
          }
          setStep("stopping");
          if (!(await pauseAndQuit())) setStep("refused");
        }}
      >
        {step === "stopping" ? <Spinner /> : null}
        <T>Pause and quit</T>
      </Button>
    </DialogFooter>
  );
}
