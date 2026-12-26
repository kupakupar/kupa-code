import type { RunId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { type ReactElement, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverClose,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useNameList } from "../gateway/useNameList";
import type { GroupChatMember } from "../model/types";

const activeRun = ({ thread }: GroupChatMember) => thread.runtime?.activeRunId ?? null;

/** Filled, and round: a bare square was taken for a checkbox. */
export function StopGlyph() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0">
      <circle cx="8" cy="8" r="8" fill="currentColor" />
      <rect x="4.75" y="4.75" width="6.5" height="6.5" rx="1" className="fill-background" />
    </svg>
  );
}

/**
 * Asks before it stops. The answer counts only for the runs that were going when it was asked:
 * one that ended meanwhile, and whatever that member started next, is left alone.
 */
export function StopRuns({
  members,
  disabled = false,
  label,
  button,
  onStop,
}: {
  members: ReadonlyArray<GroupChatMember>;
  disabled?: boolean;
  label: string;
  button: ReactElement<Record<string, unknown>>;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const [asked, setAsked] = useState<ReadonlyMap<string, RunId>>(new Map());
  const running = members.filter((member) => activeRun(member) !== null);
  const targets = running.filter((member) => asked.get(member.key) === activeRun(member));
  const names = nameList(targets.map(({ name }) => name));
  return (
    <Popover
      open={targets.length > 0}
      onOpenChange={(open) =>
        setAsked(
          new Map(
            open
              ? running.flatMap((member) => {
                  const runId = activeRun(member);
                  return runId === null ? [] : [[member.key, runId] as const];
                })
              : [],
          ),
        )
      }
    >
      <SharedTooltipTrigger
        label={
          running.length > 0
            ? label
            : gt`Only background work is left. Stop it in the member's own chat.`
        }
        render={
          <PopoverTrigger
            aria-label={label}
            disabled={disabled || running.length === 0}
            render={button}
          />
        }
      />
      <PopoverPopup side="top" align="end" sideOffset={8} width="sm">
        <PopoverTitle>{gt`Stop ${{ names }}?`}</PopoverTitle>
        <p className="kupa-label mt-1.5 text-muted-foreground">
          <T>
            The current task and its background commands stop. What is done so far is kept, queued
            messages wait, and nobody else is affected.
          </T>
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <PopoverClose render={<Button size="sm" variant="ghost" />}>
            <T context="leaves a running task alone">Keep running</T>
          </PopoverClose>
          <PopoverClose
            render={<Button size="sm" variant="destructive" />}
            onClick={() => onStop(targets)}
          >
            <T context="ends a running task">Stop</T>
          </PopoverClose>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
