import { type Msg, msg, part, plural, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleIcon,
  EllipsisIcon,
  type LucideIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { GroupMemberAvatar } from "../design/Avatar";
import type { GroupRequirements } from "../gateway/useRequirements";
import { openMemberChanges, openMemberFile } from "../gateway/useRoomAccess";
import type { Requirement, RequirementPart, RequirementStage } from "../model/requirements";
import type { GroupChat } from "../model/types";

const STAGES: Record<RequirementStage, { label: string | Msg; Icon: LucideIcon; tone: string }> = {
  queued: {
    label: msg({ context: "a tracked requirement nobody has started" })`Not started`,
    Icon: CircleDashedIcon,
    tone: "text-muted-foreground",
  },
  working: {
    label: msg({ context: "a tracked requirement" })`In progress`,
    Icon: CircleDotIcon,
    tone: "text-info-foreground",
  },
  waiting: {
    label: msg({ context: "a tracked requirement that needs an answer or approval" })`Waits on you`,
    Icon: TriangleAlertIcon,
    tone: "text-warning-foreground",
  },
  unfinished: {
    label: msg({
      context: "a tracked requirement whose work failed or was stopped",
    })`Did not finish`,
    Icon: TriangleAlertIcon,
    tone: "text-destructive-foreground",
  },
  ready: {
    label: msg({ context: "a tracked requirement whose work ended" })`Ready for you to check`,
    Icon: CircleIcon,
    tone: "text-primary",
  },
  accepted: {
    label: msg({ context: "a tracked requirement the user approved" })`Accepted`,
    Icon: CircleCheckIcon,
    tone: "text-success-foreground",
  },
  unknown: {
    label: msg({
      context: "a tracked requirement, when a server that holds part of it cannot be reached",
    })`Not fully known`,
    Icon: CircleDashedIcon,
    tone: "text-muted-foreground",
  },
};

/** Under a tracked message: how far the work it started has come. */
export function RequirementTag({
  requirement,
  onOpen,
}: {
  requirement: Requirement;
  onOpen: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { label, Icon, tone } = STAGES[requirement.stage];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="kupa-label flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <Icon aria-hidden className={cn("size-3.5", tone)} />
      {gt`Requirement: ${{ stage: m(label) }}`}
    </button>
  );
}

/** What one member changed for the requirement, over every run it took. */
function PartFiles({
  group,
  part: { memberKey, files, fileCount },
  named,
}: {
  group: GroupChat;
  part: RequirementPart;
  named: boolean;
}) {
  const gt = useGT();
  const member = group.members.find(({ key }) => key === memberKey);
  if (member === undefined || fileCount === 0) return null;
  const more = fileCount - files.length;
  return (
    <section className="min-w-0">
      {named ? <h4 className="kupa-meta truncate text-muted-foreground">{member.name}</h4> : null}
      <ul>
        {files.map((path) => (
          <li key={path}>
            <button
              type="button"
              onClick={() => openMemberFile(member, path)}
              className="kupa-label block w-full cursor-pointer truncate rounded-sm py-0.5 text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {path}
            </button>
          </li>
        ))}
      </ul>
      <p className="kupa-label flex items-center gap-2 text-muted-foreground">
        {more > 0 ? gt({ context: "files left out of a list" })`${{ count: more }} more` : null}
        <Button size="xs" variant="link" onClick={() => openMemberChanges(member)}>
          {gt`See the changes`}
        </Button>
      </p>
    </section>
  );
}

export function RequirementRow({
  group,
  requirement,
  canOperate,
  onChange,
  onReveal,
}: {
  group: GroupChat;
  requirement: Requirement;
  canOperate: boolean;
  onChange: GroupRequirements["change"];
  onReveal: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { stage, title, parts } = requirement;
  const { label, Icon, tone } = STAGES[stage];
  const files = parts.reduce((total, { fileCount }) => total + fileCount, 0);
  const [showsFiles, setShowsFiles] = useState(false);
  const filesId = useId();
  return (
    <li className="flex items-start gap-2.5 px-4 py-2">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onReveal}
          className="line-clamp-2 w-full cursor-pointer rounded-sm text-start text-sm outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {title}
        </button>
        <div className="kupa-label mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground">
          <span className={cn("shrink-0", tone)}>{m(label)}</span>
          {files === 0 ? null : (
            <button
              type="button"
              aria-expanded={showsFiles}
              aria-controls={filesId}
              onClick={() => setShowsFiles(!showsFiles)}
              className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span>
                {gt`${plural(
                  { count: files },
                  {
                    one: part`${{ count: files }} file changed`,
                    other: part`${{ count: files }} files changed`,
                  },
                )}`}
              </span>
              <ChevronRightIcon
                aria-hidden
                className={cn("size-3 shrink-0", showsFiles && "rotate-90")}
              />
            </button>
          )}
          <span className="flex shrink-0 items-center gap-0.5">
            {parts.map(({ memberKey }) => {
              const member = group.members.find(({ key }) => key === memberKey);
              return member === undefined ? null : (
                <SharedTooltipTrigger
                  key={memberKey}
                  render={<span role="img" aria-label={member.name} />}
                  label={member.name}
                >
                  <GroupMemberAvatar member={member} size="sm" />
                </SharedTooltipTrigger>
              );
            })}
          </span>
        </div>
        {showsFiles && files > 0 ? (
          <div id={filesId} className="mt-1 flex min-w-0 flex-col gap-1">
            {parts.map((part) => (
              <PartFiles key={part.memberKey} group={group} part={part} named={parts.length > 1} />
            ))}
          </div>
        ) : null}
      </div>
      {!canOperate || !requirement.complete ? null : (
        <span className="flex shrink-0 items-center gap-0.5">
          {stage === "ready" ? (
            <Button size="xs" onClick={() => void onChange(requirement, "accepted")}>
              <CheckIcon />
              {gt({ context: "approves the result of a requirement" })`Accept`}
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Requirement actions`} />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {stage === "accepted" ? (
                <MenuItem onClick={() => void onChange(requirement, "open")}>
                  <RotateCcwIcon />
                  {gt({ context: "takes back the approval of a requirement" })`Reopen`}
                </MenuItem>
              ) : stage === "ready" ? null : (
                <MenuItem onClick={() => void onChange(requirement, "accepted")}>
                  <CheckIcon />
                  {gt`Accept as it is`}
                </MenuItem>
              )}
              <MenuItem onClick={() => void onChange(requirement, "removed")}>
                {gt`Stop tracking`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        </span>
      )}
    </li>
  );
}
