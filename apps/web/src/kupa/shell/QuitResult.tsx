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
import { useNameList } from "../gateway/useNameList";
import { pauseOutcome } from "../model/agentPrograms";
import { ProgramList, Warning } from "./AgentPrograms";

/** What the app could confirm after a pause. A stop nobody saw happen is never called a stop. */
export function QuitResult({
  jobs,
  cutOff,
  leaving,
  onQuit,
}: {
  jobs: DesktopAgentJobs | null;
  /** The tasks that were still going when the pause began. */
  cutOff: ReadonlyArray<string>;
  leaving: boolean;
  onQuit: () => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const { verified, programs, resumable } = pauseOutcome(jobs);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {verified ? gt`Confirmed stopped` : gt`Not everything is confirmed stopped`}
        </DialogTitle>
        <DialogDescription>
          {verified
            ? gt`Every program Kupa Code started on this computer has ended.`
            : gt`Something may still be running. Check before you switch networks.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <ProgramList programs={programs} />
        {jobs === null ? (
          <Warning>
            <T>Kupa Code got no answer about what has stopped.</T>
          </Warning>
        ) : null}
        <div className="space-y-1 text-sm">
          {cutOff.length === 0 ? null : (
            <p className="wrap-anywhere">{gt`Stopped midway: ${{ names: nameList(cutOff) }}`}</p>
          )}
          {resumable === null ? null : resumable === 0 ? (
            <p>
              <T>No task will go on by itself next time.</T>
            </p>
          ) : (
            <p>
              {gt`${plural(
                { count: resumable },
                {
                  one: part`${{ count: resumable }} task goes on once you resume next time.`,
                  other: part`${{ count: resumable }} tasks go on once you resume next time.`,
                },
              )}`}
            </p>
          )}
        </div>
        {resumable === null ? (
          <Warning>
            <T>It is not confirmed that unfinished tasks were saved. Check To do next time.</T>
          </Warning>
        ) : null}
        <p className="kupa-label text-muted-foreground">
          <T>
            A command that was cut off may be half done, so look before you run it again. Tasks on
            other computers are not stopped by this.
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
