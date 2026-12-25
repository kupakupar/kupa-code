import { T, useGT } from "gt-react";
import { PlayIcon, SquareIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { GroupMemberAvatar } from "../design/Avatar";
import type { GroupChatMember } from "../model/types";
import { useNameList } from "../gateway/useNameList";

const MINUTE_MS = 60_000;

/** Who is working and for how long, and whose queue a stop or restart paused. Empty when all is quiet. */
export function WorkingMembers({
  members,
  heldMembers,
  operable,
  onStop,
  onResume,
}: {
  members: ReadonlyArray<GroupChatMember>;
  heldMembers: ReadonlyArray<GroupChatMember>;
  operable: ReadonlyArray<GroupChatMember>;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
  onResume: (members: ReadonlyArray<GroupChatMember>) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const now = Date.parse(`${useNowMinute()}Z`);
  const working = members.filter(({ status }) => status === "working");
  if (working.length === 0 && heldMembers.length === 0) return null;
  const elapsed = ({ thread }: GroupChatMember) => {
    const startedAt = thread.runtime?.activityStartedAt ?? thread.latestRun?.startedAt;
    if (!startedAt) return null;
    const minutes = Math.floor((now - Date.parse(startedAt)) / MINUTE_MS);
    if (minutes < 1) return null;
    return minutes < 60
      ? gt`${{ minutes }} min`
      : gt`${{ hours: Math.floor(minutes / 60) }} h ${{ minutes: minutes % 60 }} min`;
  };
  return (
    <ul
      aria-label={gt`Members at work`}
      className="flex shrink-0 flex-wrap gap-1.5 px-3 pb-2 sm:px-4"
    >
      {working.map((member) => {
        const time = elapsed(member);
        return (
          <li
            key={member.key}
            className="kupa-label flex h-7 max-w-full items-center gap-1.5 rounded-md bg-secondary ps-1.5 pe-0.5"
          >
            <GroupMemberAvatar member={member} size="sm" />
            <span className="min-w-0 truncate">
              {time === null
                ? gt`${{ name: member.name }} is working`
                : gt`${{ name: member.name }} has worked for ${{ time }}`}
            </span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!operable.includes(member)}
              aria-label={gt`Stop ${{ name: member.name }}`}
              title={gt`Stop ${{ name: member.name }}`}
              onClick={() => onStop([member])}
            >
              <SquareIcon className="fill-current" />
            </Button>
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
