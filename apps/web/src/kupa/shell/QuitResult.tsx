import type { DesktopAgentJobs } from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";

import {
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { type AgentProgram, pauseOutcome } from "../model/agentPrograms";
import { ProgramList, Section, Warning } from "./AgentPrograms";

export interface BeforePause {
  /** The tasks that were still going. */
  readonly tasks: ReadonlyArray<{ readonly key: string; readonly name: string }>;
  readonly programs: ReadonlyArray<AgentProgram>;
}

/** What the app could confirm after a pause. A stop nobody saw happen is never called a stop. */
export function QuitResult({
  jobs,
  before,
  leaving,
  onQuit,
}: {
  jobs: DesktopAgentJobs | null;
  before: BeforePause;
  leaving: boolean;
  onQuit: () => void;
}) {
  const gt = useGT();
  const { verified, programs, resumable } = pauseOutcome(jobs, before.programs);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {verified ? gt`Confirmed stopped` : gt`Not everything is confirmed stopped`}
        </DialogTitle>
        <DialogDescription>
          {verified
            ? gt`The agent programs this computer's main environment started have ended.`
            : gt`Something may still be running. Check before you switch networks.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {before.tasks.length === 0 ? null : (
          <Section title={gt`Stopped midway`}>
            {before.tasks.map(({ key, name }) => (
              <li key={key} className="px-2 py-0.5 text-sm wrap-anywhere">
                {name}
              </li>
            ))}
          </Section>
        )}
        {programs.length === 0 ? null : (
          <section>
            <h3 className="kupa-label text-muted-foreground">
              <T>Programs on this computer</T>
            </h3>
            <ProgramList programs={programs} />
          </section>
        )}
        {jobs === null ? (
          <Warning>
            <T>Kupa Code got no answer about what has stopped.</T>
          </Warning>
        ) : null}
        {resumable === null ? null : (
          <p className="text-sm">
            {resumable === 0
              ? gt`No task will go on by itself next time.`
              : gt`${plural(
                  { count: resumable },
                  {
                    one: part`${{ count: resumable }} task goes on once you resume next time.`,
                    other: part`${{ count: resumable }} tasks go on once you resume next time.`,
                  },
                )}`}
          </p>
        )}
        {resumable === null ? (
          <Warning>
            <T>It is not confirmed that unfinished tasks were saved. Check To do next time.</T>
          </Warning>
        ) : null}
        <p className="kupa-label text-muted-foreground">
          <T>
            A command that was cut off may be half done, so look before you run it again. Terminals,
            other environments and tasks on other computers were not checked, so something may still
            use the network.
          </T>
        </p>
      </DialogPanel>
      <DialogFooter>
        <DialogAction autoFocus disabled={leaving} onClick={onQuit}>
          {leaving ? <Spinner /> : null}
          {gt({ context: "closes the app" })`Quit`}
        </DialogAction>
      </DialogFooter>
    </>
  );
}
