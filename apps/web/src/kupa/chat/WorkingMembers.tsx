import { T, useGT } from "gt-react";
import { ChevronUpIcon, PlayIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { GroupMemberAvatar } from "../design/Avatar";
import { useNameList } from "../gateway/useNameList";
import type { GroupChatMember, GroupTimelineItem } from "../model/types";
import { MemberWork, useElapsed, workStartedAt } from "./MemberWork";
import { StopGlyph, StopRuns } from "./StopRuns";

/** Who is working and for how long, and whose queue a stop or restart paused. Empty when all is quiet. */
export function WorkingMembers({
  members,
  items,
  heldMembers,
  operable,
  onStop,
  onResume,
  onReveal,
}: {
  members: ReadonlyArray<GroupChatMember>;
  items: ReadonlyArray<GroupTimelineItem>;
  heldMembers: ReadonlyArray<GroupChatMember>;
  operable: ReadonlyArray<GroupChatMember>;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
  onResume: (members: ReadonlyArray<GroupChatMember>) => void;
  onReveal: (itemId: string) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const elapsed = useElapsed();
  const working = members.filter(({ status }) => status === "working");
  if (working.length === 0 && heldMembers.length === 0) return null;
  return (
    <ul
      aria-label={gt`Members at work`}
      className="flex shrink-0 flex-wrap gap-1.5 px-3 pb-2 sm:px-4"
    >
      {working.map((member) => {
        const time = elapsed(workStartedAt(member));
        return (
          <li
            key={member.key}
            className="kupa-label flex h-7 max-w-full items-center rounded-md bg-secondary"
          >
            <Popover>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    className="group flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent"
                  />
                }
                title={gt`See what ${{ name: member.name }} is doing`}
              >
                <GroupMemberAvatar member={member} size="sm" />
                <span className="min-w-0 truncate">
                  {time === null
                    ? gt`${{ name: member.name }} is working`
                    : gt`${{ name: member.name }} has worked for ${{ time }}`}
                </span>
                <ChevronUpIcon
                  aria-hidden
                  className="size-3 shrink-0 text-muted-foreground group-data-popup-open:rotate-180"
                />
              </PopoverTrigger>
              <PopoverPopup side="top" align="start" sideOffset={8} width="md">
                <MemberWork member={member} items={items} onReveal={onReveal} />
              </PopoverPopup>
            </Popover>
            <span aria-hidden className="mx-1.5 h-3.5 w-px bg-border" />
            <StopRuns
              members={[member]}
              disabled={!operable.includes(member)}
              label={gt`Stop ${{ name: member.name }}`}
              button={
                <Button size="icon-sm" variant="ghost-destructive">
                  <StopGlyph />
                </Button>
              }
              onStop={onStop}
            />
          </li>
        );
      })}
      {heldMembers.length === 0 ? null : (
        <li className="kupa-label flex min-h-7 max-w-full items-center gap-1.5 rounded-md bg-(--warning-surface) ps-2 pe-0.5 text-warning-foreground">
          <span className="min-w-0 wrap-anywhere">
            {gt`Queued messages for ${{ names: nameList(heldMembers.map(({ name }) => name)) }} are paused. They run after you continue.`}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={!heldMembers.every((member) => operable.includes(member))}
            onClick={() => onResume(heldMembers)}
          >
            <PlayIcon />
            <T>Continue</T>
          </Button>
        </li>
      )}
    </ul>
  );
}
