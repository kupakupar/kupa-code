import { Link } from "@tanstack/react-router";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { workEntryDisplayLabel } from "~/components/chat/MessagesTimeline.logic";
import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { Button } from "~/components/ui/button";
import { PopoverClose, PopoverTitle } from "~/components/ui/popover";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { GroupMemberAvatar } from "../design/Avatar";
import { useTranslatedOpening } from "../gateway/processTranslation";
import { type WorkLogEntry, workEntryDisplayIndicatesToolFailure } from "../gateway/upstream";
import { useMemberFolders } from "../gateway/useMemberFolders";
import { useRunTaskList } from "../gateway/useMemberProgress";
import { type DoneWork, QUIET_MS, workProgress } from "../model/progress";
import type { GroupChatMember, GroupTimelineItem } from "../model/types";

const MINUTE_MS = 60_000;

/** When the member started on what it is doing. */
export const workStartedAt = ({ thread }: GroupChatMember) =>
  thread.runtime?.activityStartedAt ?? thread.latestRun?.startedAt ?? null;

/** Where its current run starts. A run that was woken shares its clock with the one before it. */
const runStartedAt = (member: GroupChatMember) => {
  const { latestRun, runtime } = member.thread;
  return latestRun !== null && latestRun.runId === runtime?.activeRunId
    ? latestRun.startedAt
    : workStartedAt(member);
};

/** "12 min", or null within the first minute. */
export function useElapsed() {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}Z`);
  return (since: string | null) => {
    if (since === null) return null;
    const minutes = Math.floor((now - Date.parse(since)) / MINUTE_MS);
    if (minutes < 1) return null;
    return minutes < 60
      ? gt`${{ minutes }} min`
      : gt`${{ hours: Math.floor(minutes / 60) }} h ${{ minutes: minutes % 60 }} min`;
  };
}

function Section({
  title,
  at,
  children,
}: {
  title: ReactNode;
  at?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="kupa-meta flex justify-between gap-3 text-muted-foreground">
        <span>{title}</span>
        <span className="shrink-0 tabular-nums">{at}</span>
      </h3>
      {children}
    </section>
  );
}

function useStepTitle(member: GroupChatMember) {
  const m = useMessages();
  const folder = useMemberFolders()(member);
  // The place it stands in already says whether the step still runs.
  return (entry: WorkLogEntry) =>
    workEntryDisplayLabel(
      entry.toolLifecycleStatus === "inProgress"
        ? { ...entry, toolLifecycleStatus: "completed" }
        : entry,
      folder,
      m,
    );
}

function DoneLine({
  work,
  titleOf,
  onReveal,
}: {
  work: DoneWork;
  titleOf: (entry: WorkLogEntry) => string;
  onReveal: (itemId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const latest = work.entries.at(-1)!;
  const failed = workEntryDisplayIndicatesToolFailure(latest);
  const files = new Set(work.entries.flatMap((entry) => entry.changedFiles ?? []));
  const lines = { added: 0, removed: 0 };
  for (const { structuredPayload: item } of work.entries) {
    if (item?.type !== "file_change") continue;
    lines.added += item.additions ?? 0;
    lines.removed += item.deletions ?? 0;
  }
  const isEdit = latest.structuredPayload?.type === "file_change";
  const [file = ""] = files;
  const edited =
    files.size === 1
      ? gt`Changed ${{ file: file.split(/[/\\]/u).at(-1) ?? file }}`
      : gt`${plural(
          { count: files.size },
          {
            one: part`Changed ${{ count: files.size }} file`,
            other: part`Changed ${{ count: files.size }} files`,
          },
        )}`;
  const title = !isEdit ? titleOf(latest) : failed ? gt`Failed · ${{ label: edited }}` : edited;
  const Icon = failed ? XIcon : CheckIcon;
  return (
    <li className="-mx-1.5">
      <PopoverClose
        render={
          <button
            type="button"
            className="kupa-label flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-sm px-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
        title={gt`Show it in the chat`}
        onClick={() => onReveal(work.itemId)}
      >
        <Icon
          aria-hidden
          className={cn("mt-0.5 size-3.5 shrink-0", failed ? "text-destructive" : "text-success")}
        />
        <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
          {title}
          {!isEdit && work.entries.length > 1 ? ` ×${work.entries.length}` : null}
          {lines.added + lines.removed > 0 ? (
            <span className="tabular-nums">
              <span className="ps-1.5 text-success-foreground">+{lines.added}</span>
              <span className="ps-1 text-destructive-foreground">−{lines.removed}</span>
            </span>
          ) : null}
        </span>
        <span className="kupa-meta shrink-0 text-muted-foreground tabular-nums">
          {formatRelativeTimeLabel(work.at, now, m)}
        </span>
      </PopoverClose>
    </li>
  );
}

/**
 * What one member is doing and has got done, from its steps, its own words and its task list.
 * Without new ones it says so. It never guesses how much is left, and never shows thoughts.
 */
export function MemberWork({
  member,
  items,
  onReveal,
}: {
  member: GroupChatMember;
  items: ReadonlyArray<GroupTimelineItem>;
  onReveal: (itemId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const elapsed = useElapsed();
  const titleOf = useStepTitle(member);
  const steps = useRunTaskList(member);
  const startedAt = workStartedAt(member);
  const since = runStartedAt(member);
  const progress = workProgress(items, member.key, since, titleOf);
  const { said } = progress;
  const translated = useTranslatedOpening(said?.text ?? "", false);
  const words = said === null ? "" : markdownPlainText((translated ?? said.text).slice(0, 1500));
  const runningStep = steps.find(({ status }) => status === "running");
  const stepsDone = steps.filter(({ status }) => status === "completed").length;
  const doing =
    progress.now === null
      ? null
      : progress.now.kind === "step"
        ? titleOf(progress.now.entry)
        : m(progress.now.kind === "thinking" ? msg("Thinking") : msg("Writing a reply"));
  const quietSince = progress.lastAt ?? since;
  const quiet =
    progress.now?.kind !== "step" && quietSince !== null && now - Date.parse(quietSince) >= QUIET_MS
      ? elapsed(quietSince)
      : null;
  const time = elapsed(startedAt);
  return (
    <div className="flex flex-col gap-3" data-member-work={member.name}>
      <div className="flex items-center gap-2">
        <GroupMemberAvatar member={member} size="sm" />
        <div className="min-w-0 flex-1 truncate">
          <PopoverTitle render={<span />}>{member.name}</PopoverTitle>
        </div>
        <span className="kupa-meta shrink-0 text-muted-foreground tabular-nums">
          {time === null ? <T>Just started</T> : gt`Working for ${{ time }}`}
        </span>
      </div>
      <Section
        title={<T context="what an agent is doing at this moment">Now</T>}
        at={progress.now?.kind === "step" ? elapsed(progress.now.since) : null}
      >
        <p className="line-clamp-2 text-sm wrap-anywhere">
          {quiet !== null
            ? gt`Nothing new for ${{ time: quiet }}`
            : (doing ?? <T>Between two steps</T>)}
        </p>
        {runningStep === undefined ? null : (
          <p className="kupa-label line-clamp-2 text-muted-foreground wrap-anywhere">
            {gt`Task ${{ current: Math.min(stepsDone + 1, steps.length) }} of ${{ total: steps.length }}: ${{ text: runningStep.text }}`}
          </p>
        )}
      </Section>
      {said === null || words === "" ? null : (
        <Section
          title={<T context="the newest progress message of an agent">Latest update</T>}
          at={formatRelativeTimeLabel(said.at, now, m)}
        >
          <PopoverClose
            render={
              <button
                type="button"
                className="kupa-label -mx-1.5 line-clamp-4 cursor-pointer rounded-sm px-1.5 text-start wrap-anywhere outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            }
            title={gt`Show it in the chat`}
            onClick={() => onReveal(said.id)}
          >
            {words}
          </PopoverClose>
        </Section>
      )}
      <Section title={<T context="work an agent finished a moment ago">Recently done</T>}>
        {progress.done.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {progress.done.map((work) => (
              <DoneLine key={work.id} work={work} titleOf={titleOf} onReveal={onReveal} />
            ))}
          </ul>
        ) : (
          <p className="kupa-label text-muted-foreground">
            {progress.looked ? (
              <T>It has been reading and searching, with nothing changed or run yet.</T>
            ) : (
              <T>Nothing yet in this task.</T>
            )}
          </p>
        )}
      </Section>
      <div className="-mb-1 border-t border-border pt-1">
        <Button
          size="xs"
          variant="ghost-muted"
          className="-ms-1.5"
          render={
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(member.threadRef)}
            />
          }
        >
          <T>All steps and output</T>
        </Button>
      </div>
    </div>
  );
}
