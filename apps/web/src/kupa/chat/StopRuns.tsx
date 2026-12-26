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
import { activeRunOf } from "../model/rooms";
import type { GroupChatMember } from "../model/types";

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
  hint = label,
  button,
  onStop,
}: {
  members: ReadonlyArray<GroupChatMember>;
  disabled?: boolean;
  label: string;
  hint?: string;
  button: ReactElement<Record<string, unknown>>;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const [asked, setAsked] = useState<ReadonlyMap<string, RunId>>(new Map());
  const running = members.filter((member) => activeRunOf(member) !== null);
  const targets = running.filter((member) => asked.get(member.key) === activeRunOf(member));
  const names = nameList(targets.map(({ name }) => name));
  const nothingToStop = running.length === 0;
  const reason = gt`There is no running task to stop. Stop background work in the member's own chat.`;
  return (
    <Popover
      open={targets.length > 0}
      onOpenChange={(open) =>
        setAsked(
          new Map(
            open
              ? running.flatMap((member) => {
                  const runId = activeRunOf(member);
                  return runId === null ? [] : [[member.key, runId] as const];
                })
              : [],
          ),
        )
      }
    >
      <SharedTooltipTrigger
        label={nothingToStop ? reason : hint}
        render={
          <PopoverTrigger
            aria-label={label}
            disabled={disabled}
            // Not `disabled`: that takes the hover and the focus the reason is shown on.
            aria-disabled={nothingToStop || undefined}
            aria-description={nothingToStop ? reason : undefined}
            render={button}
          />
        }
      />
      <PopoverPopup side="top" sideOffset={8} width="sm">
        <PopoverTitle>{gt`Stop ${{ names }}?`}</PopoverTitle>
        <p className="kupa-label mt-1.5 text-muted-foreground">
          <T>
            This interrupts the current task and tells its commands to stop. What is done so far is
            kept, and queued messages wait.
          </T>
        </p>
        {members.length === 1 ? (
          <p className="kupa-label text-muted-foreground">
            <T>Other members are not affected.</T>
          </p>
        ) : null}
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
