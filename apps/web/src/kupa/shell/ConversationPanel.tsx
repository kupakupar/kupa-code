import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { projectKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import type { ContextMenuSource } from "@t3tools/contracts";
import { splitQuote } from "@t3tools/shared/groupQuote";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  CircleGaugeIcon,
  FileSearchIcon,
  XIcon,
  FolderIcon,
  FolderPlusIcon,
  InboxIcon,
  MessageSquarePlusIcon,
  PinIcon,
  PlusIcon,
  SettingsIcon,
  SquarePenIcon,
  UsersIcon,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { isElectron } from "~/env";
import { openCommandPalette } from "~/commandPaletteBus";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { cn, isMacPlatform } from "~/lib/utils";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams, resolveActiveThreadRouteRef } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { ConversationSearch, FileSearch } from "./ConversationSearch";
import { hasUnseenCompletion } from "~/kupa/gateway/upstream";
import {
  type ConversationFilter,
  filterConversations,
  isUntitled,
  matchesChatScope,
} from "~/kupa/model/rooms";
import type { GroupChat, GroupChatMember, GroupMessagePreview } from "~/kupa/model/types";
import {
  GroupChatAvatar,
  GroupMemberAvatar,
  GroupMemberStatusLabel,
  useMemberProvider,
} from "~/kupa/design/Avatar";
import { useConversationMenus } from "~/kupa/gateway/useConversationMenus";
import { useGroupLatestMessage } from "~/kupa/gateway/useRooms";
import { useRunningTaskNames } from "~/kupa/gateway/runningTasks";
import { useConversations, useInboxCounts } from "~/kupa/gateway/useInbox";
import { AwayBanner } from "~/kupa/shell/InboxPanel";
import { RenameChatDialog } from "~/kupa/shell/RenameChatDialog";
import { useDraftTerminalLabels, useSidebarDrafts } from "~/components/sidebar/SidebarDraftBlock";
import { SidebarHostPressureWarning } from "~/components/sidebar/SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "~/components/sidebar/SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "~/components/sidebar/SidebarThreadUndoNotice";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdatePill,
} from "~/components/sidebar/SidebarUpdatePill";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SidebarMenu, useSidebarMobile } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import {
  setCreatingGroup,
  setShowingRunStatus,
  showWorkbenchView,
} from "~/kupa/shell/workbenchStore";
import { useNameList } from "~/kupa/gateway/useNameList";

/** Each preview follows one thread for as long as the list shows, so only the top groups have one. */
const PREVIEWED_GROUPS = 6;
const PREVIEW_CHARS = 120;
const PREVIEW_SOURCE_CHARS = 2_000;
const PAGE_SIZE = 60;

function previewText(group: GroupChat, preview: GroupMessagePreview): string {
  const { sender } = preview;
  // Cut after the Markdown is read: a link cut in half would show as its raw source.
  const start = splitQuote(preview.text.slice(0, PREVIEW_SOURCE_CHARS)).text;
  const text = (preview.markdown ? markdownPlainText(start) : start).slice(0, PREVIEW_CHARS);
  const name =
    sender.kind === "member"
      ? group.members.find((member) => member.key === sender.memberKey)?.name
      : sender.kind === "app"
        ? sender.name
        : undefined;
  return name === undefined ? text : `${name}: ${text}`;
}

type OpenRowMenu = (place: {
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
}) => void;

function ConversationRow({
  avatar,
  title,
  at,
  subtitle,
  badge,
  selected,
  nested = false,
  pinned = false,
  onSelect,
  onMenu,
}: {
  avatar: ReactNode;
  title: string;
  at?: string;
  subtitle: ReactNode;
  badge?: ReactNode;
  selected: boolean;
  /** A group member's own chat, shown under its group while it is open. */
  nested?: boolean;
  pinned?: boolean;
  onSelect: () => void;
  onMenu?: OpenRowMenu;
}) {
  const m = useMessages();
  const gt = useGT();
  const now = useNowMinute();
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      onClick={onSelect}
      {...(onMenu === undefined
        ? {}
        : {
            onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
              event.preventDefault();
              onMenu({
                position: { x: event.clientX, y: event.clientY },
                source: contextMenuSourceOf(event),
              });
            },
            onKeyDown: openContextMenuFromKeyboard,
          })}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2.5 pe-3 text-start transition-colors duration-100 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        nested ? "h-13 ps-8" : "h-16 ps-3",
        selected
          ? "bg-sidebar-row-active"
          : cn("hover:bg-sidebar-row-hover", pinned && "bg-sidebar-row-hover/60"),
      )}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm" dir={textDirection(title)}>
            {title}
          </span>
          {pinned ? (
            <PinIcon
              aria-label={gt`Pinned`}
              className="size-3 shrink-0 self-center text-sidebar-muted-foreground"
            />
          ) : null}
          {at === undefined ? null : (
            <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
              {formatRelativeTimeLabel(at, Date.parse(`${now}Z`), m)}
            </span>
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
            {subtitle}
          </span>
          {badge}
        </span>
      </span>
    </button>
  );
}

/** Finished replies the user has not seen. Red is kept for what waits on them. */
function UnreadBadge({ count }: { count: number }) {
  const gt = useGT();
  return (
    <Badge
      size="sm"
      aria-label={gt`${plural(
        { count },
        {
          one: part`${{ count }} unread reply`,
          other: part`${{ count }} unread replies`,
        },
      )}`}
    >
      {count}
    </Badge>
  );
}

/** The places the rail holds, for a window too narrow to show it. */
function NarrowNav({ onLeave }: { onLeave: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebarMobile();
  const { waiting } = useInboxCounts();
  const busy = useRunningTaskNames().length > 0;
  const showList = (view: "inbox" | "projects") => {
    showWorkbenchView(view);
    // Only the drawer holds these lists, and the group page shows the chat list outside it.
    setOpenMobile(true);
  };
  const todo = gt`To do`;
  const running = gt`What is running`;
  const usage = gt`Usage`;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-t p-2">
      <Button
        size="sm"
        variant="ghost"
        aria-label={waiting > 0 ? `${todo} (${waiting})` : todo}
        onClick={() => showList("inbox")}
      >
        <InboxIcon />
        {todo}
        {waiting > 0 ? (
          <Badge size="sm" variant="destructive">
            {waiting > 99 ? "99+" : waiting}
          </Badge>
        ) : null}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => showList("projects")}>
        <FolderIcon />
        {gt`Projects`}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          onLeave();
          void navigate({ to: "/settings" });
        }}
      >
        <SettingsIcon />
        {gt`Settings`}
      </Button>
      <div className="ms-auto flex items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={usage}
          title={usage}
          render={<Link to="/usage" onClick={onLeave} />}
        >
          <ChartNoAxesColumnIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={running}
          title={running}
          onClick={() => {
            onLeave();
            setShowingRunStatus(true);
          }}
        >
          <CircleGaugeIcon />
          {busy ? (
            <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-info" />
          ) : null}
        </Button>
      </div>
    </div>
  );
}

function GroupRow({
  group,
  selected,
  pinned,
  previewed,
  onSelect,
  onMenu,
}: {
  group: GroupChat;
  selected: boolean;
  pinned: boolean;
  previewed: boolean;
  onSelect: () => void;
  onMenu: OpenRowMenu;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const preview = useGroupLatestMessage(group, previewed);
  const { attentionCount, unreadCount, workingCount } = group;
  return (
    <ConversationRow
      avatar={<GroupChatAvatar group={group} />}
      title={group.name}
      at={group.lastActivityAt}
      selected={selected}
      pinned={pinned}
      onSelect={onSelect}
      onMenu={onMenu}
      subtitle={
        workingCount > 0
          ? gt`${plural(
              { count: workingCount },
              {
                one: part`${{ count: workingCount }} member working`,
                other: part`${{ count: workingCount }} members working`,
              },
            )}`
          : preview === null
            ? nameList(group.members.map((member) => member.name))
            : previewText(group, preview)
      }
      badge={
        attentionCount > 0 ? (
          <Badge
            size="sm"
            variant="destructive"
            aria-label={gt`${plural(
              { count: attentionCount },
              {
                one: part`${{ count: attentionCount }} member needs you`,
                other: part`${{ count: attentionCount }} members need you`,
              },
            )}`}
          >
            {attentionCount}
          </Badge>
        ) : unreadCount > 0 && !selected ? (
          <UnreadBadge count={unreadCount} />
        ) : null
      }
    />
  );
}

function DirectRow({
  chat,
  at,
  project,
  selected,
  nested = false,
  pinned = false,
  onSelect,
  onMenu,
}: {
  chat: GroupChatMember;
  at?: string;
  project: EnvironmentProject | undefined;
  selected: boolean;
  nested?: boolean;
  pinned?: boolean;
  onSelect: () => void;
  onMenu: ReturnType<typeof useConversationMenus>["openChatMenu"];
}) {
  const gt = useGT();
  const provider = useMemberProvider(chat);
  return (
    <ConversationRow
      avatar={<GroupMemberAvatar member={chat} />}
      title={isUntitled(chat.name) ? gt`Untitled thread` : chat.name}
      {...(at === undefined ? {} : { at })}
      selected={selected}
      nested={nested}
      pinned={pinned}
      onSelect={onSelect}
      onMenu={(place) =>
        onMenu(chat, project?.workspaceRoot ?? null, provider?.displayName ?? null, place)
      }
      subtitle={
        chat.status === "idle" || chat.status === "stopped" ? (
          [provider?.displayName, project?.isScratch ? undefined : project?.title]
            .filter(Boolean)
            .join(" · ")
        ) : (
          <span className="flex min-w-0 items-center gap-1.5">
            <GroupMemberStatusLabel status={chat.status} />
            {project && !project.isScratch && <span className="truncate">{project.title}</span>}
          </span>
        )
      }
      badge={!selected && hasUnseenCompletion(chat.thread) ? <UnreadBadge count={1} /> : null}
    />
  );
}

function DraftRow({
  title,
  selected,
  onSelect,
  onMenu,
}: {
  title: string;
  selected: boolean;
  onSelect: () => void;
  onMenu: OpenRowMenu;
}) {
  const gt = useGT();
  return (
    <ConversationRow
      avatar={
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center kupa-corner bg-(--group-avatar) text-muted-foreground"
        >
          <SquarePenIcon className="size-4.5" />
        </span>
      }
      title={title}
      subtitle={gt`Unsent draft`}
      selected={selected}
      onSelect={onSelect}
      onMenu={onMenu}
    />
  );
}

/** What the sidebar must always be able to show: undo, updates, and host trouble. */
function PanelNotices() {
  const { isMobile } = useSidebarMobile();
  return (
    <div className="@container flex shrink-0 flex-col gap-2 border-t p-2 [&:not(:has(li,button,a))]:hidden">
      <SidebarProviderUpdatePill />
      <SidebarUpdateArchitectureWarning />
      <SidebarMenu className="flex-row items-center">
        <SidebarThreadUndoNotice />
        <SidebarUpdatePill appOnRail={!isMobile} />
        <SidebarHostPressureWarning />
      </SidebarMenu>
    </div>
  );
}

/** Every conversation in one column: groups, sessions outside a group, and unsent drafts. */
export function ConversationPanel() {
  const gt = useGT();
  const navigate = useNavigate();
  const startThread = useNewThreadHandler();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const { groups, groupEnvironmentIds, conversations } = useConversations();
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [filter, setFilter] = useState<ConversationFilter>("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [renaming, setRenaming] = useState<GroupChatMember | null>(null);
  const menus = useConversationMenus({ onRename: setRenaming });

  // Settings and Usage open over a chat, which stays the selected one.
  const { shownTarget } = useShownThreadRouteTarget();
  const routeDraftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draftSessions = useComposerDraftStore((store) => store.draftThreadsByThreadKey);
  const routeDraft = routeDraftId === null ? undefined : draftSessions[routeDraftId];
  const { draftIds } = useSidebarDrafts(null, routeDraftId, useDraftTerminalLabels());
  const routeRef = resolveActiveThreadRouteRef(shownTarget, routeDraft ?? null);
  const openKey =
    routeRef === null ? null : threadKey(resolveListedAncestorThreadRef(routeRef, threads));
  const askedGroupId = useLocation({
    select: ({ pathname, search }) =>
      /^\/groups\/?$/.test(pathname) ? ((search as { group?: string }).group ?? "") : null,
  });
  // The group page opens the first group when none is asked for; phones show the list instead.
  const openGroupId = askedGroupId === "" ? (isMobile ? null : groups[0]?.id) : askedGroupId;

  const projectByKey = new Map(
    projects.map((project) => [
      projectKey(scopeProjectRef(project.environmentId, project.id)),
      project,
    ]),
  );
  const projectOf = ({ thread }: GroupChatMember) => projectByKey.get(projectKey(thread));
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const selected = scope === null ? null : projectByKey.get(scope);
  const missing = scope !== null && (!selected || selected.archivedAt != null);
  const term = query.trim();
  const matching =
    files || missing ? [] : filterConversations(conversations, term, filter, selected ?? null);
  const isOpen = (conversation: (typeof matching)[number]) =>
    conversation.kind === "direct"
      ? conversation.key === openKey
      : conversation.group.id === openGroupId ||
        conversation.group.members.some((member) => member.key === openKey);
  // The open conversation is always listed, however old it is.
  const shown = matching.filter((conversation, index) => index < limit || isOpen(conversation));
  const previewedGroups = new Set(groups.slice(0, PREVIEWED_GROUPS).map((group) => group.id));

  const listedDraftIds =
    routeDraftId !== null && routeDraft?.promotedTo == null && !draftIds.includes(routeDraftId)
      ? [routeDraftId, ...draftIds]
      : draftIds;
  const drafts = (!files && filter === "all" ? listedDraftIds : []).flatMap((draftId) => {
    const session = draftSessions[draftId];
    if (session === undefined) return [];
    const project = projectByKey.get(projectKey(session));
    if (scope !== null && project !== selected) return [];
    const title = project === undefined || project.isScratch ? gt`New thread` : project.title;
    const needle = query.trim().toLowerCase();
    return needle === "" || title.toLowerCase().includes(needle) ? [{ draftId, title }] : [];
  });

  const filters: ReadonlyArray<{ readonly value: ConversationFilter; readonly label: string }> = [
    { value: "all", label: gt({ context: "filter: every conversation" })`All` },
    { value: "unread", label: gt({ context: "filter: unread conversations" })`Unread` },
    { value: "waiting", label: gt({ context: "filter: conversations waiting on you" })`Needs me` },
    { value: "groups", label: gt({ context: "filter: group conversations" })`Groups` },
  ];

  const leavePanel = () => {
    if (isMobile) setOpenMobile(false);
  };
  const openChat = ({ thread }: GroupChatMember) => {
    leavePanel();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };
  const newChat = () => {
    leavePanel();
    const [only, ...others] = liveProjects;
    if (only !== undefined && others.length === 0) {
      void startThread(scopeProjectRef(only.environmentId, only.id));
    } else {
      openCommandPalette({ open: "new-thread-in" });
    }
  };

  const searchProps = {
    query: term,
    filter,
    project: selected ?? null,
    conversations,
    projectOf,
    openChat,
  };
  const list =
    drafts.length + shown.length === 0 ? (
      term ? null : (
        <p role="status" className="flex-1 px-3 py-6 text-center text-xs text-muted-foreground">
          {filter === "unread"
            ? gt`You have read everything`
            : filter === "waiting"
              ? gt`Nothing waits on you`
              : gt`No threads found`}
        </p>
      )
    ) : (
      <ul aria-label={gt`Threads`} className={term ? undefined : "min-h-0 flex-1 overflow-y-auto"}>
        {drafts.map(({ draftId, title }) => (
          <li key={`draft:${draftId}`}>
            <DraftRow
              title={title}
              selected={draftId === routeDraftId}
              onSelect={() => {
                leavePanel();
                void navigate({ to: "/draft/$draftId", params: { draftId } });
              }}
              onMenu={(place) => menus.openDraftMenu(draftId, place)}
            />
          </li>
        ))}
        {shown.map((conversation) => {
          if (conversation.kind === "direct") {
            const { chat } = conversation;
            return (
              <li key={conversation.key}>
                <DirectRow
                  chat={chat}
                  at={conversation.at}
                  project={projectOf(chat)}
                  selected={conversation.key === openKey}
                  pinned={conversation.pinned}
                  onSelect={() => openChat(chat)}
                  onMenu={menus.openChatMenu}
                />
              </li>
            );
          }
          const { group } = conversation;
          const openMember = term
            ? undefined
            : group.members.find(
                (member) =>
                  member.key === openKey && matchesChatScope(member, filter, selected ?? null),
              );
          return (
            <li key={conversation.key}>
              <GroupRow
                group={group}
                selected={group.id === openGroupId}
                pinned={conversation.pinned}
                previewed={previewedGroups.has(group.id)}
                onMenu={(place) => menus.openGroupMenu(group, place)}
                onSelect={() => {
                  leavePanel();
                  void navigate({ to: "/groups", search: { group: group.id } });
                }}
              />
              {openMember === undefined ? null : (
                <DirectRow
                  chat={openMember}
                  project={projectOf(openMember)}
                  selected
                  nested
                  onSelect={() => openChat(openMember)}
                  onMenu={menus.openChatMenu}
                />
              )}
            </li>
          );
        })}
        {matching.length > limit ? (
          <li className="flex justify-center py-2">
            <Button size="xs" variant="ghost-muted" onClick={() => setLimit(limit + PAGE_SIZE)}>
              {gt`Show more`}
            </Button>
          </li>
        ) : null}
      </ul>
    );
  return (
    <div className="kupa-slide-in flex min-h-0 flex-1 flex-col overflow-x-clip">
      {/* On macOS the window buttons and the sidebar toggle reach over this column. */}
      {isElectron && isMacPlatform(navigator.platform) ? (
        <div className="drag-region h-(--workspace-topbar-height) shrink-0" />
      ) : null}
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3 max-md:pl-(--workspace-titlebar-content-left)",
          isElectron && "drag-region",
        )}
      >
        <Input
          type="search"
          size="sm"
          aria-label={
            files ? gt`File name or path` : gt({ context: "search box placeholder" })`Search`
          }
          placeholder={files ? gt`File name or path` : gt`Chats, projects, tasks`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE_SIZE);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            if (query) setQuery("");
            else if (files) setFiles(false);
            else setScope(null);
          }}
        />
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="secondary" aria-label={gt`New thread`} />}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem
              disabled={groupEnvironmentIds.length === 0}
              onClick={() => {
                leavePanel();
                setCreatingGroup(true);
              }}
            >
              <UsersIcon />
              {gt`New group`}
            </MenuItem>
            <MenuItem onClick={() => setFiles(true)}>
              <FileSearchIcon />
              {gt`Search files`}
            </MenuItem>
            <MenuItem disabled={liveProjects.length === 0} onClick={newChat}>
              <MessageSquarePlusIcon />
              {gt`New thread`}
            </MenuItem>
            <MenuItem
              onClick={() => {
                leavePanel();
                openCommandPalette({ open: "add-project" });
              }}
            >
              <FolderPlusIcon />
              {gt`Add project`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      <div className="shrink-0 px-3 pb-2">
        {/* The column can be dragged narrower than these labels are in some languages. */}
        <ToggleGroup
          size="compact"
          className="w-full flex-wrap"
          aria-label={gt`Show conversations`}
          value={[filter]}
          onValueChange={(next) => {
            const picked = filters.find(({ value }) => value === next[0]);
            if (picked !== undefined) {
              setFilter(picked.value);
              setLimit(PAGE_SIZE);
            }
          }}
        >
          {filters.map(({ value, label }) => (
            <Toggle key={value} value={value} className="grow">
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      {term || files || scope !== null ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 px-3 pb-1">
          {scope !== null && (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => {
                setScope(null);
                setQuery("");
              }}
              aria-label={gt`Clear project filter`}
            >
              <span className="max-w-36 min-w-0 truncate">
                {selected?.title ?? gt`Project unavailable`}
              </span>
              <XIcon />
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              if (files) setQuery("");
              setFiles(!files);
            }}
          >
            <FileSearchIcon />
            {files ? gt`Back to chats` : gt`Search files`}
          </Button>
        </div>
      ) : (
        <AwayBanner onOpen={() => showWorkbenchView("inbox")} />
      )}
      {missing ? (
        <p role="status" className="px-3 py-3 text-xs">{gt`Project unavailable`}</p>
      ) : files ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <FileSearch key={JSON.stringify([scope, filter])} {...searchProps} />
        </div>
      ) : term ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ConversationSearch
            {...searchProps}
            projects={liveProjects}
            onProject={(project) => {
              setScope(projectKey(scopeProjectRef(project.environmentId, project.id)));
              setQuery("");
              setLimit(PAGE_SIZE);
            }}
          >
            {list}
          </ConversationSearch>
        </div>
      ) : (
        list
      )}
      {renaming === null ? null : (
        <RenameChatDialog chat={renaming} onClose={() => setRenaming(null)} />
      )}
      <PanelNotices />
      {isMobile ? <NarrowNav onLeave={leavePanel} /> : null}
    </div>
  );
}
