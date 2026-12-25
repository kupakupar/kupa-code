import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  FolderIcon,
  GitBranchIcon,
  TerminalIcon,
} from "lucide-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { MemberField } from "./GroupMemberFields";
import { type MemberProgress as Progress, useMemberProgress } from "../gateway/useMemberProgress";
import { openMemberChanges, openMemberFile } from "../gateway/useRoomAccess";
import type { GroupChatMember } from "../model/types";

const STEP = {
  completed: { Icon: CheckIcon, tone: "text-success", label: msg("Completed") },
  running: { Icon: CircleDotIcon, tone: "text-primary", label: msg("Running") },
  pending: {
    Icon: CircleIcon,
    tone: "text-muted-foreground",
    label: msg({ context: "task step that has not started" })`Pending`,
  },
} as const;

function TaskSteps({ steps }: { steps: Progress["steps"] }) {
  const m = useMessages();
  return (
    <ol className="flex max-h-56 flex-col gap-1 overflow-y-auto">
      {steps.map(({ id, status, text }) => {
        const { Icon, tone, label } = STEP[status];
        return (
          <li key={id} className="kupa-label flex min-w-0 items-start gap-2">
            <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", tone)} />
            <span
              className={cn(
                "min-w-0 wrap-anywhere",
                status === "running" ? "font-medium" : "text-muted-foreground",
              )}
            >
              <span className="sr-only">{m(label)}: </span>
              {text}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const CODE_ROW =
  "kupa-corner -mx-2 flex min-w-0 cursor-pointer items-center gap-2 px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function MemberCode({
  member,
  code,
}: {
  member: GroupChatMember;
  code: NonNullable<Progress["code"]>;
}) {
  const gt = useGT();
  const { folder, worktree, git } = code;
  return (
    <MemberField
      label={
        worktree ? (
          <T context="where a group member's agent works">Code, in its own worktree</T>
        ) : (
          <T context="where a group member's agent works">Code, in the project folder</T>
        )
      }
    >
      <div className="flex min-w-0 flex-col">
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              className={CODE_ROW}
              onClick={() => openMemberFile(member, ".")}
            />
          }
          label={folder}
          side="left"
          variant="code"
        >
          <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{folder.split(/[/\\]/).at(-1)}</span>
          <span className="kupa-label shrink-0 text-muted-foreground">
            <T context="opens the files of a folder">Files</T>
          </span>
        </SharedTooltipTrigger>
        {git === null ? null : (
          <button type="button" className={CODE_ROW} onClick={() => openMemberChanges(member)}>
            <GitBranchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{git.branch ?? <T>No branch</T>}</span>
            <span className="kupa-label shrink-0 text-muted-foreground tabular-nums">
              {git.files === 0 ? (
                <T context="nothing to commit in a Git folder">No changes</T>
              ) : (
                <>
                  {gt`${plural(
                    { count: git.files },
                    {
                      one: part`${{ count: git.files }} file`,
                      other: part`${{ count: git.files }} files`,
                    },
                  )}`}
                  <span className="ps-1.5 text-success-foreground">+{git.added}</span>
                  <span className="ps-1 text-destructive-foreground">−{git.removed}</span>
                </>
              )}
            </span>
          </button>
        )}
      </div>
    </MemberField>
  );
}

/** Where a member's work stands, and the way into it. */
export function MemberProgress({ member }: { member: GroupChatMember }) {
  const gt = useGT();
  const { steps, background, code } = useMemberProgress(member);
  const done = steps.filter(({ status }) => status === "completed").length;
  return (
    <>
      {steps.length === 0 ? null : (
        <MemberField label={gt`Tasks (${{ done }} of ${{ total: steps.length }} done)`}>
          <TaskSteps steps={steps} />
        </MemberField>
      )}
      {background.length === 0 ? null : (
        <MemberField label={<T>Still running in the background</T>}>
          <ul className="flex flex-col gap-1">
            {background.map(({ id, text }) => (
              <li key={id} className="kupa-label flex min-w-0 items-center gap-2">
                <TerminalIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <SharedTooltipTrigger
                  render={<span className="min-w-0 truncate" />}
                  label={text}
                  side="left"
                  variant="code"
                  disabled={text === null}
                >
                  {text ?? <T>Background task</T>}
                </SharedTooltipTrigger>
              </li>
            ))}
          </ul>
        </MemberField>
      )}
      {code === null ? null : <MemberCode member={member} code={code} />}
    </>
  );
}
