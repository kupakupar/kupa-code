import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  InboxIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
  SquareCheckIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useFailureCopy } from "../design/Failure";
import { GroupChatAvatar, GroupMemberAvatar } from "../design/Avatar";
import { dismissAway } from "../gateway/awayStore";
import { showGroupPanel } from "../gateway/chatStore";
import { useInbox } from "../gateway/useInbox";
import { type ReadyRequirement, useReadyRequirements } from "../gateway/useRequirements";
import { useGroupChats } from "../gateway/useRooms";
import { failureKind } from "../model/failures";
import type { AgentTask, AwayDigest, ChatTask } from "../model/inbox";
import { isUntitled } from "../model/rooms";

const ROW =
  "flex w-full min-w-0 cursor-pointer items-center gap-2.5 px-3 py-2 text-start outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="kupa-label px-3 pt-3 pb-1 text-sidebar-muted-foreground">{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

function useChatName() {
  const gt = useGT();
  return ({ chat }: Pick<ChatTask, "chat">) =>
    isUntitled(chat.name) ? gt`Untitled thread` : chat.name;
}

const TASK_ICON: Record<ChatTask["kind"], LucideIcon> = {
  approval: ShieldQuestionIcon,
  question: MessageCircleQuestionIcon,
  plan: ListChecksIcon,
  failed: CircleAlertIcon,
};

/** Opens where the request can be answered: the group when it came from one, else its own chat. */
function ChatRow({
  entry,
  text,
  at,
  Icon,
  tone,
}: {
  entry: Pick<ChatTask, "chat" | "group">;
  text: string;
  at: string;
  Icon: LucideIcon;
  tone: string;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const nameOf = useChatName();
  const now = Date.parse(`${useNowMinute()}Z`);
  const { chat, group } = entry;
  return (
    <li>
      <button
        type="button"
        className={ROW}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          if (group === null) {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(chat.threadRef),
            });
          } else {
            void navigate({ to: "/groups", search: { group: group.id } });
          }
        }}
      >
        <GroupMemberAvatar member={chat} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm">
              {group === null ? nameOf(entry) : `${nameOf(entry)} · ${group.name}`}
            </span>
            <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
              {formatRelativeTimeLabel(at, now, m)}
            </span>
          </span>
          <span className="kupa-label flex min-w-0 items-center gap-1 text-sidebar-muted-foreground">
            <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />
            <span className="min-w-0 truncate">{text}</span>
          </span>
        </span>
      </button>
    </li>
  );
}

function TaskRow({ task }: { task: ChatTask }) {
  const gt = useGT();
  const failure = useFailureCopy();
  const nameOf = useChatName();
  const { chat, kind } = task;
  const { runtime } = chat.thread;
  const text =
    kind === "approval"
      ? gt`Needs your approval`
      : kind === "question"
        ? gt`Has a question for you`
        : kind === "plan"
          ? gt`Has a plan for you to approve`
          : failure(
              failureKind(
                runtime?.lastError ?? "",
                runtime?.lastErrorClass,
                runtime?.lastErrorCode,
              ),
              nameOf(task),
            ).title;
  return (
    <ChatRow
      entry={task}
      text={text}
      at={task.at}
      Icon={TASK_ICON[kind]}
      tone={kind === "failed" ? "text-destructive" : "text-warning"}
    />
  );
}

/** Opens the group on its results, where the work can be read and accepted. */
function ReadyRow({ entry: { group, requirement } }: { entry: ReadyRequirement }) {
  const m = useMessages();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const now = Date.parse(`${useNowMinute()}Z`);
  return (
    <li>
      <Link
        to="/groups"
        search={{ group: group.id }}
        className={ROW}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          showGroupPanel(group.id, "results");
        }}
      >
        <GroupChatAvatar group={group} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm">{requirement.title}</span>
            <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
              {formatRelativeTimeLabel(requirement.createdAt, now, m)}
            </span>
          </span>
          <span className="kupa-label flex min-w-0 items-center gap-1 text-sidebar-muted-foreground">
            <SquareCheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
            <span className="min-w-0 truncate">{group.name}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function AgentRow({ task }: { task: AgentTask }) {
  const gt = useGT();
  const text =
    task.kind === "sign-in"
      ? gt`Not signed in`
      : task.kind === "unavailable"
        ? gt`Could not start. Open its settings to see why.`
        : gt`Only ${{ remaining: task.remainingPercent ?? 0 }}% of a usage limit left`;
  return (
    <li>
      <Link
        {...(task.kind === "limit"
          ? { to: "/usage" as const }
          : {
              to: "/settings/providers" as const,
              search: { environmentId: task.environmentId, instanceId: task.instanceId },
            })}
        className={ROW}
      >
        <ProviderInstanceIcon
          driverKind={task.driver}
          displayName={task.name}
          className="kupa-corner size-9 bg-(--group-avatar)"
          iconClassName="size-5"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{task.name}</span>
          <span className="kupa-label line-clamp-2 text-sidebar-muted-foreground">{text}</span>
        </span>
      </Link>
    </li>
  );
}

function useAwayTime() {
  const gt = useGT();
  return ({ since, until }: Pick<AwayDigest, "since" | "until">) => {
    const minutes = Math.round((Date.parse(until) - Date.parse(since)) / 60_000);
    const hours = Math.floor(minutes / 60);
    if (hours >= 24) {
      return gt`${plural(
        { count: Math.floor(hours / 24) },
        {
          one: part`${{ count: Math.floor(hours / 24) }} day`,
          other: part`${{ count: Math.floor(hours / 24) }} days`,
        },
      )}`;
    }
    return hours === 0
      ? gt`${{ minutes }} min`
      : gt`${{ hours }} h ${{ minutes: minutes % 60 }} min`;
  };
}

/** One line above the conversations after a break. It leads to the full list. */
export function AwayBanner({ onOpen }: { onOpen: () => void }) {
  const gt = useGT();
  const awayTime = useAwayTime();
  const { digest, chatTasks } = useInbox();
  if (digest === null) return null;
  const counts = [
    digest.finished.length > 0 ? gt`${{ count: digest.finished.length }} finished` : null,
    digest.failed.length > 0 ? gt`${{ count: digest.failed.length }} failed` : null,
    chatTasks.length > 0 ? gt`${{ count: chatTasks.length }} need you` : null,
  ];
  return (
    <div className="mx-2 mb-2 flex shrink-0 items-center gap-1 rounded-lg bg-(--group-avatar) ps-3 pe-1">
      <button
        type="button"
        className="kupa-label min-w-0 flex-1 cursor-pointer rounded-sm py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={onOpen}
      >
        <span className="block truncate text-sidebar-muted-foreground">
          {gt`While you were away for ${{ time: awayTime(digest) }}`}
        </span>
        <span className="block truncate">{counts.filter(Boolean).join(" · ")}</span>
      </button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Dismiss the summary`}
        onClick={dismissAway}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function Digest({ digest }: { digest: AwayDigest }) {
  const gt = useGT();
  const awayTime = useAwayTime();
  const endedAt = ({ chat }: Pick<ChatTask, "chat">) =>
    chat.thread.latestRun?.completedAt ?? chat.thread.updatedAt;
  return (
    <>
      <Section title={gt`While you were away for ${{ time: awayTime(digest) }}`}>
        {digest.failed.map((entry) => (
          <ChatRow
            key={entry.chat.key}
            entry={entry}
            text={gt`Failed`}
            at={endedAt(entry)}
            Icon={CircleAlertIcon}
            tone="text-destructive"
          />
        ))}
        {digest.finished.map((entry) => (
          <ChatRow
            key={entry.chat.key}
            entry={entry}
            text={gt`Finished`}
            at={endedAt(entry)}
            Icon={CircleCheckIcon}
            tone="text-success"
          />
        ))}
      </Section>
      <div className="px-3 pt-1 pb-2">
        <Button size="xs" variant="outline" onClick={dismissAway}>
          <CheckIcon />
          {gt`Got it`}
        </Button>
      </div>
    </>
  );
}

/** Everything that waits on the user, across chats, groups and agents. */
export function InboxPanel() {
  const gt = useGT();
  const { chatTasks, agentTasks, digest } = useInbox();
  const ready = useReadyRequirements(useGroupChats().groups);
  const quiet = chatTasks.length + agentTasks.length + ready.length === 0 && digest === null;
  return (
    <div className="kupa-slide-in flex min-h-0 flex-1 flex-col overflow-x-clip">
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center px-3 max-md:pl-(--workspace-titlebar-content-left)",
          isElectron && "drag-region",
        )}
      >
        <h2 className="kupa-title truncate">{gt`To do`}</h2>
      </div>
      {quiet ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`Nothing waits on you`}</EmptyTitle>
            <EmptyDescription>
              {gt`Approvals, questions, results to check, failed work and sign-ins show up here.`}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          {chatTasks.length === 0 ? null : (
            <Section title={gt`Needs you`}>
              {chatTasks.map((task) => (
                <TaskRow key={task.key} task={task} />
              ))}
            </Section>
          )}
          {ready.length === 0 ? null : (
            <Section title={gt`Results to check`}>
              {ready.map((entry) => (
                <ReadyRow key={`${entry.group.id}:${entry.requirement.id}`} entry={entry} />
              ))}
            </Section>
          )}
          {agentTasks.length === 0 ? null : (
            <Section title={gt`Accounts and limits`}>
              {agentTasks.map((task) => (
                <AgentRow key={task.key} task={task} />
              ))}
            </Section>
          )}
          {digest === null ? null : <Digest digest={digest} />}
        </div>
      )}
    </div>
  );
}
