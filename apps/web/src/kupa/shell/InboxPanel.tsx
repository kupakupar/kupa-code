import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  EllipsisIcon,
  InboxIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PackageOpenIcon,
  PauseCircleIcon,
  PlayIcon,
  SettingsIcon,
  ShieldQuestionIcon,
  SquareCheckIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { GroupChatAvatar, GroupMemberAvatar } from "../design/Avatar";
import { type ContextMenuAction, ContextMenuRegion } from "../design/ContextMenu";
import { useFailureCopy } from "../design/Failure";
import { dismissAway } from "../gateway/awayStore";
import { showGroupPanel } from "../gateway/chatStore";
import { useInbox } from "../gateway/useInbox";
import { failureKind } from "../model/failures";
import type { AgentTask, AwayDigest, ChatPlace, ChatTask, RequirementTask } from "../model/inbox";
import { isUntitled } from "../model/rooms";

interface RowPrimaryAction {
  readonly label: string;
  readonly variant?: "default" | "outline";
  readonly disabled?: boolean | undefined;
  readonly unavailable?: string | undefined;
  readonly onClick: () => void;
}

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
  "paused-queue": PauseCircleIcon,
  failed: CircleAlertIcon,
};

/**
 * Default two-line todo row: line 1 states who needs what; line 2 states source and time.
 * Clicking the row body only navigates to the source; state changes happen via explicit actions.
 */
function TodoRow({
  rowKey,
  avatar,
  Icon,
  tone,
  primaryLine,
  secondaryLine,
  timeLabel,
  onOpen,
  primaryAction,
  menuActions,
}: {
  rowKey: string;
  avatar: ReactNode;
  Icon: LucideIcon;
  tone: string;
  primaryLine: string;
  secondaryLine: string;
  timeLabel?: string;
  onOpen: () => void;
  primaryAction?: RowPrimaryAction;
  menuActions: ReadonlyArray<ContextMenuAction>;
}) {
  const gt = useGT();
  return (
    <li
      data-todo-key={rowKey}
      className="group/todo flex min-w-0 items-center gap-2 px-3 py-2 hover:bg-sidebar-row-hover"
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5 text-sm leading-5">
            <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />
            <span className="min-w-0 truncate">{primaryLine}</span>
          </span>
          <span className="kupa-label mt-0.5 flex min-w-0 items-center gap-1.5 text-sidebar-muted-foreground">
            <span className="min-w-0 truncate">{secondaryLine}</span>
            {timeLabel === undefined ? null : (
              <>
                <span aria-hidden className="shrink-0">
                  ·
                </span>
                <span className="shrink-0 tabular-nums">{timeLabel}</span>
              </>
            )}
          </span>
        </span>
      </button>
      {primaryAction === undefined && menuActions.length === 0 ? null : (
        <span className="flex shrink-0 items-center gap-1">
          {primaryAction === undefined ? null : primaryAction.unavailable === undefined ? (
            <Button
              size="xs"
              variant={primaryAction.variant ?? "outline"}
              disabled={primaryAction.disabled}
              onClick={primaryAction.onClick}
            >
              {primaryAction.label}
            </Button>
          ) : (
            <SharedTooltipTrigger
              label={primaryAction.unavailable}
              side="top"
              render={<span className="inline-flex" />}
            >
              <Button
                size="xs"
                variant={primaryAction.variant ?? "outline"}
                disabled={primaryAction.disabled}
                onClick={primaryAction.onClick}
              >
                {primaryAction.label}
              </Button>
            </SharedTooltipTrigger>
          )}
          {menuActions.length === 0 ? null : (
            <span className="opacity-70 transition-opacity group-focus-within/todo:opacity-100 group-hover/todo:opacity-100">
              <Menu>
                <MenuTrigger
                  render={
                    <Button size="icon-xs" variant="ghost-muted" aria-label={gt`More actions`} />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  {menuActions.map((action) => (
                    <MenuItem
                      key={action.key}
                      disabled={action.unavailable !== undefined}
                      variant={action.destructive ? "destructive" : "default"}
                      onClick={action.onSelect}
                    >
                      <action.icon />
                      <span className="min-w-0">
                        <span className="block">{action.label}</span>
                        {action.unavailable === undefined ? null : (
                          <span className="kupa-meta block text-muted-foreground">
                            {action.unavailable}
                          </span>
                        )}
                      </span>
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            </span>
          )}
        </span>
      )}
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
  const { digest, actionableCount } = useInbox();
  if (digest === null) return null;
  const counts = [
    digest.finished.length > 0 ? gt`${{ count: digest.finished.length }} finished` : null,
    digest.failed.length > 0 ? gt`${{ count: digest.failed.length }} failed` : null,
    actionableCount > 0 ? gt`${{ count: actionableCount }} need you` : null,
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

export interface InboxPanelData {
  readonly chatTasks: ReadonlyArray<ChatTask>;
  readonly requirementTasks: ReadonlyArray<RequirementTask>;
  readonly incompleteRequirements: number;
  readonly agentTasks: ReadonlyArray<AgentTask>;
  readonly actionableCount: number;
  readonly digest: AwayDigest | null;
  readonly canOperateChat: (chat: ChatPlace["chat"]) => boolean;
  readonly resumePausedQueue: (chat: ChatPlace["chat"], label: string) => Promise<boolean>;
  readonly dismissFailedTask: (chat: ChatPlace["chat"], label: string) => void;
  readonly acceptRequirement: (task: RequirementTask) => Promise<boolean>;
  readonly removeRequirement: (task: RequirementTask) => Promise<boolean>;
}

/** Everything that waits on the user, across chats, groups, tracked results and agents. */
export function InboxPanel() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const inbox = useInbox();

  const openChatThread = (chat: ChatPlace["chat"]) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(chat.threadRef),
    });
  };

  const openGroup = (groupId: string, panel?: "results") => {
    if (isMobile) setOpenMobile(false);
    if (panel === "results") showGroupPanel(groupId, "results");
    void navigate({ to: "/groups", search: { group: groupId } });
  };

  const openAgentTask = (task: AgentTask) => {
    if (isMobile) setOpenMobile(false);
    if (task.kind === "limit") {
      void navigate({ to: "/usage" });
      return;
    }
    void navigate({
      to: "/settings/providers",
      search: { environmentId: task.environmentId, instanceId: task.instanceId },
    });
  };

  return (
    <InboxPanelView
      inbox={inbox}
      onOpenChatThread={openChatThread}
      onOpenGroup={openGroup}
      onOpenAgentTask={openAgentTask}
      onDismissAway={dismissAway}
    />
  );
}

export function InboxPanelView({
  inbox,
  onOpenChatThread,
  onOpenGroup,
  onOpenAgentTask,
  onDismissAway,
}: {
  inbox: InboxPanelData;
  onOpenChatThread: (chat: ChatPlace["chat"]) => void;
  onOpenGroup: (groupId: string, panel?: "results") => void;
  onOpenAgentTask: (task: AgentTask) => void;
  onDismissAway: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const failure = useFailureCopy();
  const nameOf = useChatName();
  const awayTime = useAwayTime();
  const now = Date.parse(`${useNowMinute()}Z`);
  const {
    chatTasks,
    requirementTasks,
    incompleteRequirements,
    agentTasks,
    actionableCount,
    digest,
    canOperateChat,
    resumePausedQueue,
    dismissFailedTask,
    acceptRequirement,
    removeRequirement,
  } = inbox;
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [contextKey, setContextKey] = useState<string | null>(null);

  const runBusy = async (key: string, work: () => Promise<unknown>) => {
    if (busyKeys.has(key)) return;
    setBusyKeys((current) => {
      const next = new Set(current);
      next.add(key);
      return next;
    });
    await work();
    setBusyKeys((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  };

  /**
   * Plans always open on the originating member thread so the native proposed-plan card is
   * immediately visible; opening never marks a plan or request handled.
   */
  const openChatTask = (task: ChatTask) => {
    if (task.kind === "plan" || task.group === null) {
      onOpenChatThread(task.chat);
      return;
    }
    onOpenGroup(task.group.id);
  };

  const openDigestEntry = (entry: ChatPlace) => {
    if (entry.group === null) onOpenChatThread(entry.chat);
    else onOpenGroup(entry.group.id);
  };

  const readOnlyReason = gt`You only have view access on this server.`;
  const menuActionsByKey = new Map<string, ReadonlyArray<ContextMenuAction>>();

  const buildChatTaskMenu = (task: ChatTask, label: string): ReadonlyArray<ContextMenuAction> => {
    const operable = canOperateChat(task.chat);
    const actions: ContextMenuAction[] = [];
    if (task.kind === "paused-queue") {
      actions.push({
        key: "continue",
        label: gt`Continue queued messages`,
        icon: PlayIcon,
        unavailable: operable ? undefined : readOnlyReason,
        onSelect: () => void runBusy(task.key, () => resumePausedQueue(task.chat, label)),
      });
    }
    if (task.kind === "failed") {
      actions.push({
        key: "dismiss",
        label: gt`Dismiss reminder`,
        icon: CheckIcon,
        onSelect: () => dismissFailedTask(task.chat, label),
      });
    }
    if (task.group !== null) {
      const groupId = task.group.id;
      actions.push({
        key: "open-group",
        label: gt`Open group`,
        icon: MessagesSquareIcon,
        onSelect: () => onOpenGroup(groupId),
      });
      actions.push({
        key: "open-member",
        label: gt`Open member chat`,
        icon: MessageSquareIcon,
        onSelect: () => onOpenChatThread(task.chat),
      });
    } else {
      actions.push({
        key: "open-chat",
        label: gt`Open chat`,
        icon: MessageSquareIcon,
        onSelect: () => onOpenChatThread(task.chat),
      });
    }
    return actions;
  };

  const buildRequirementMenu = (task: RequirementTask): ReadonlyArray<ContextMenuAction> => {
    const unavailable = !task.requirement.complete
      ? gt`A server in this group could not be reached.`
      : task.canOperate
        ? undefined
        : readOnlyReason;
    return [
      {
        key: "accept",
        label:
          task.requirement.stage === "ready"
            ? gt({ context: "approves the result of a requirement" })`Accept`
            : gt`Accept as it is`,
        icon: CheckIcon,
        unavailable,
        onSelect: () => void runBusy(task.key, () => acceptRequirement(task)),
      },
      {
        key: "open-results",
        label: gt`Open results`,
        icon: PackageOpenIcon,
        onSelect: () => onOpenGroup(task.group.id, "results"),
      },
      {
        key: "remove",
        label: gt`Stop tracking`,
        icon: Trash2Icon,
        destructive: true,
        unavailable,
        onSelect: () => void runBusy(task.key, () => removeRequirement(task)),
      },
    ];
  };

  const buildAgentMenu = (task: AgentTask): ReadonlyArray<ContextMenuAction> => [
    {
      key: "open-agent",
      label: task.kind === "limit" ? gt`View usage` : gt`Open agent settings`,
      icon: SettingsIcon,
      onSelect: () => onOpenAgentTask(task),
    },
  ];

  for (const task of chatTasks) {
    menuActionsByKey.set(task.key, buildChatTaskMenu(task, nameOf(task)));
  }
  for (const task of requirementTasks) {
    menuActionsByKey.set(task.key, buildRequirementMenu(task));
  }
  for (const task of agentTasks) {
    menuActionsByKey.set(task.key, buildAgentMenu(task));
  }

  const chatActionText = (task: ChatTask, label: string) => {
    const { runtime } = task.chat.thread;
    switch (task.kind) {
      case "approval":
        return gt`Needs your approval`;
      case "question":
        return gt`Has a question for you`;
      case "plan":
        return gt`Has a plan for you to approve`;
      case "paused-queue":
        return gt`Queued messages paused`;
      case "failed":
        return failure(
          failureKind(runtime?.lastError ?? "", runtime?.lastErrorClass, runtime?.lastErrorCode),
          label,
        ).title;
    }
  };

  const agentActionText = (task: AgentTask) =>
    task.kind === "sign-in"
      ? gt`Not signed in`
      : task.kind === "unavailable"
        ? gt`Could not start`
        : gt`Only ${{ remaining: task.remainingPercent ?? 0 }}% of a usage limit left`;

  const quiet = actionableCount === 0 && incompleteRequirements === 0 && digest === null;
  const contextActions = contextKey === null ? [] : (menuActionsByKey.get(contextKey) ?? []);

  return (
    <div className="kupa-slide-in flex min-h-0 flex-1 flex-col overflow-x-clip">
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3 max-md:pl-(--workspace-titlebar-content-left)",
          isElectron && "drag-region",
        )}
      >
        <h2 className="kupa-title min-w-0 truncate">{gt`To do`}</h2>
        {actionableCount > 0 ? (
          <span className="kupa-meta shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-muted-foreground tabular-nums">
            {actionableCount > 99 ? "99+" : actionableCount}
          </span>
        ) : null}
      </div>
      {quiet ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`Nothing waits on you`}</EmptyTitle>
            <EmptyDescription>
              {gt`Approvals, questions, paused queues, results to accept, failed work and sign-ins show up here.`}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ContextMenuRegion
          actions={contextActions}
          onTarget={(target) => {
            const key = target.closest<HTMLElement>("[data-todo-key]")?.dataset.todoKey ?? null;
            setContextKey(key);
            return key !== null && (menuActionsByKey.get(key)?.length ?? 0) > 0;
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            {chatTasks.length === 0 ? null : (
              <Section title={gt`Needs you`}>
                {chatTasks.map((task) => {
                  const label = nameOf(task);
                  const menuActions = menuActionsByKey.get(task.key) ?? [];
                  const busy = busyKeys.has(task.key);
                  const operable = canOperateChat(task.chat);
                  const primaryAction: RowPrimaryAction | undefined =
                    task.kind === "paused-queue"
                      ? {
                          label: gt`Continue`,
                          variant: "outline",
                          disabled: busy || !operable,
                          unavailable: operable ? undefined : readOnlyReason,
                          onClick: () =>
                            void runBusy(task.key, () => resumePausedQueue(task.chat, label)),
                        }
                      : task.kind === "failed"
                        ? {
                            label: gt`Dismiss`,
                            variant: "outline",
                            disabled: busy,
                            onClick: () => dismissFailedTask(task.chat, label),
                          }
                        : undefined;
                  return (
                    <TodoRow
                      key={task.key}
                      rowKey={task.key}
                      avatar={<GroupMemberAvatar member={task.chat} />}
                      Icon={TASK_ICON[task.kind]}
                      tone={task.kind === "failed" ? "text-destructive" : "text-warning"}
                      primaryLine={
                        task.kind === "failed"
                          ? chatActionText(task, label)
                          : `${label} · ${chatActionText(task, label)}`
                      }
                      secondaryLine={task.group === null ? gt`Single chat` : task.group.name}
                      timeLabel={formatRelativeTimeLabel(task.at, now, m)}
                      onOpen={() => openChatTask(task)}
                      {...(primaryAction === undefined ? {} : { primaryAction })}
                      menuActions={menuActions}
                    />
                  );
                })}
              </Section>
            )}
            {requirementTasks.length === 0 ? null : (
              <Section title={gt`Results to accept`}>
                {requirementTasks.map((task) => {
                  const { group, requirement } = task;
                  const ready = requirement.stage === "ready";
                  const busy = busyKeys.has(task.key);
                  const menuActions = menuActionsByKey.get(task.key) ?? [];
                  const unavailable = !requirement.complete
                    ? gt`A server in this group could not be reached.`
                    : task.canOperate
                      ? undefined
                      : readOnlyReason;
                  const primaryAction: RowPrimaryAction | undefined = ready
                    ? {
                        label: gt({ context: "approves the result of a requirement" })`Accept`,
                        variant: "default",
                        disabled: busy || !task.canOperate,
                        unavailable,
                        onClick: () => void runBusy(task.key, () => acceptRequirement(task)),
                      }
                    : undefined;
                  return (
                    <TodoRow
                      key={task.key}
                      rowKey={task.key}
                      avatar={<GroupChatAvatar group={group} />}
                      Icon={ready ? SquareCheckIcon : TriangleAlertIcon}
                      tone={ready ? "text-primary" : "text-destructive"}
                      primaryLine={
                        ready
                          ? requirement.title
                          : `${gt({
                              context: "a tracked requirement whose work failed or was stopped",
                            })`Did not finish`} · ${requirement.title}`
                      }
                      secondaryLine={group.name}
                      timeLabel={formatRelativeTimeLabel(requirement.createdAt, now, m)}
                      onOpen={() => onOpenGroup(group.id, "results")}
                      {...(primaryAction === undefined ? {} : { primaryAction })}
                      menuActions={menuActions}
                    />
                  );
                })}
              </Section>
            )}
            {agentTasks.length === 0 ? null : (
              <Section title={gt`Accounts and limits`}>
                {agentTasks.map((task) => (
                  <TodoRow
                    key={task.key}
                    rowKey={task.key}
                    avatar={
                      <ProviderInstanceIcon
                        driverKind={task.driver}
                        displayName={task.name}
                        className="kupa-corner size-9 bg-(--group-avatar)"
                        iconClassName="size-5"
                      />
                    }
                    Icon={task.kind === "limit" ? TriangleAlertIcon : CircleAlertIcon}
                    tone={task.kind === "limit" ? "text-warning" : "text-destructive"}
                    primaryLine={`${task.name} · ${agentActionText(task)}`}
                    secondaryLine={task.kind === "limit" ? gt`Usage` : gt`Settings`}
                    onOpen={() => onOpenAgentTask(task)}
                    menuActions={menuActionsByKey.get(task.key) ?? []}
                  />
                ))}
              </Section>
            )}
            {incompleteRequirements === 0 ? null : (
              <p
                role="status"
                className="kupa-label mx-3 mt-3 rounded-md bg-(--warning-surface) px-2.5 py-2 text-warning-foreground"
              >
                {gt`Some servers are offline or need an update, so results from those groups cannot be accepted yet.`}
              </p>
            )}
            {digest === null ? null : (
              <div className="mt-3 border-t">
                <Section title={gt`Finished while you were away (${{ time: awayTime(digest) }})`}>
                  {digest.failed.map((entry) => {
                    const label = nameOf(entry);
                    const at =
                      entry.chat.thread.latestRun?.completedAt ?? entry.chat.thread.updatedAt;
                    return (
                      <TodoRow
                        key={`away-failed:${entry.chat.key}`}
                        rowKey={`away-failed:${entry.chat.key}`}
                        avatar={<GroupMemberAvatar member={entry.chat} />}
                        Icon={CircleAlertIcon}
                        tone="text-destructive"
                        primaryLine={`${label} · ${gt`Failed`}`}
                        secondaryLine={entry.group === null ? gt`Single chat` : entry.group.name}
                        timeLabel={formatRelativeTimeLabel(at, now, m)}
                        onOpen={() => openDigestEntry(entry)}
                        menuActions={[]}
                      />
                    );
                  })}
                  {digest.finished.map((entry) => {
                    const label = nameOf(entry);
                    const at =
                      entry.chat.thread.latestRun?.completedAt ?? entry.chat.thread.updatedAt;
                    return (
                      <TodoRow
                        key={`away-finished:${entry.chat.key}`}
                        rowKey={`away-finished:${entry.chat.key}`}
                        avatar={<GroupMemberAvatar member={entry.chat} />}
                        Icon={CircleCheckIcon}
                        tone="text-success"
                        primaryLine={`${label} · ${gt`Finished`}`}
                        secondaryLine={entry.group === null ? gt`Single chat` : entry.group.name}
                        timeLabel={formatRelativeTimeLabel(at, now, m)}
                        onOpen={() => openDigestEntry(entry)}
                        menuActions={[]}
                      />
                    );
                  })}
                </Section>
                <div className="px-3 pt-1 pb-2">
                  <Button size="xs" variant="outline" onClick={onDismissAway}>
                    {gt`Got it`}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </ContextMenuRegion>
      )}
    </div>
  );
}
