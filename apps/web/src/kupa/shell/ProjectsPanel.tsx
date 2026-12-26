import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  BellIcon,
  BellOffIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GitBranchIcon,
  ListIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  SettingsIcon,
} from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { GroupChatAvatar, GroupMemberAvatar, GroupMemberStatusLabel } from "../design/Avatar";
import { useConversations } from "../gateway/useInbox";
import {
  projectNotificationKey,
  useMutedNotificationProjects,
  useProjectActions,
  useProjectList,
} from "../gateway/useProjectActions";
import { useProjectGit } from "../gateway/useProjectBranch";
import { type ProjectOverview, projectOverviews } from "../model/projects";
import { type Conversation, isUntitled } from "../model/rooms";
import { showWorkbenchView } from "./workbenchStore";

const SHOWN_CHATS = 6;
/** Below this the whole list fits, and a search box is one more thing to look past. */
const SEARCHABLE = 8;

/** The end of a path says which folder it is. The start is the same for all of them. */
function folderTail(path: string) {
  const steps = path.split(/[\\/]/u).filter(Boolean);
  return steps.length <= 3 ? path : `…/${steps.slice(-2).join("/")}`;
}

function RenameProjectDialog({
  title,
  onRename,
  onClose,
}: {
  title: string;
  onRename: (title: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(title);
  const [saving, setSaving] = useState(false);
  const wanted = name.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="sm:max-w-sm">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (wanted === "" || saving) return;
            setSaving(true);
            const saved = wanted === title || (await onRename(wanted));
            setSaving(false);
            if (saved) onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Rename project</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              autoFocus
              dir="auto"
              aria-label={gt`Project name`}
              value={name}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setName(event.target.value)}
            />
            <p className="kupa-label mt-2 text-muted-foreground">
              <T>Only the name shown here changes. The folder keeps its name.</T>
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={wanted === "" || saving}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function ChatLink({ conversation, onOpen }: { conversation: Conversation; onOpen: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const isGroup = conversation.kind === "group";
  const name = isGroup
    ? conversation.group.name
    : isUntitled(conversation.chat.name)
      ? gt`Untitled thread`
      : conversation.chat.name;
  const { workingCount: working, attentionCount: waiting } = isGroup
    ? conversation.group
    : { workingCount: 0, attentionCount: 0 };
  const className =
    "flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  const content = (
    <>
      {isGroup ? (
        <span className="-mx-1.5 scale-60">
          <GroupChatAvatar group={conversation.group} />
        </span>
      ) : (
        <GroupMemberAvatar member={conversation.chat} size="sm" />
      )}
      <span className="min-w-0 flex-1 truncate" dir={textDirection(name)}>
        {name}
      </span>
      {waiting > 0 ? (
        <span className="kupa-meta flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full bg-warning" />
          <T context="a chat waits for the user to answer or approve">Needs you</T>
        </span>
      ) : isGroup && working > 0 ? (
        <span className="kupa-meta shrink-0 text-muted-foreground">
          {gt`${plural(
            { count: working },
            {
              one: part`${{ count: working }} running`,
              other: part`${{ count: working }} running`,
            },
          )}`}
        </span>
      ) : !isGroup &&
        conversation.chat.status !== "idle" &&
        conversation.chat.status !== "stopped" ? (
        <GroupMemberStatusLabel status={conversation.chat.status} />
      ) : (
        <span className="kupa-meta shrink-0 text-muted-foreground tabular-nums">
          {formatRelativeTimeLabel(conversation.at, now, m)}
        </span>
      )}
    </>
  );
  return isGroup ? (
    <Link
      to="/groups"
      search={{ group: conversation.group.id }}
      className={className}
      onClick={onOpen}
    >
      {content}
    </Link>
  ) : (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(conversation.chat.threadRef)}
      className={className}
      onClick={onOpen}
    >
      {content}
    </Link>
  );
}

function ProjectWork({
  overview: { project, conversations },
  onOpen,
}: {
  overview: ProjectOverview;
  onOpen: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const git = useProjectGit(project);
  const actions = useProjectActions(project);
  const [all, setAll] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const shown = all ? conversations : conversations.slice(0, SHOWN_CHATS);
  const hidden = conversations.length - shown.length;
  return (
    <div className="flex flex-col gap-1.5 bg-sidebar-row-hover/40 px-2 pt-1 pb-2">
      <SharedTooltipTrigger
        label={project.workspaceRoot}
        side="right"
        variant="code"
        render={<p className="kupa-label truncate px-2 text-muted-foreground" />}
      >
        {folderTail(project.workspaceRoot)}
      </SharedTooltipTrigger>
      {git === null ? null : (
        <p className="kupa-label -mt-1 flex min-w-0 items-center gap-1.5 px-2 text-muted-foreground">
          <GitBranchIcon aria-hidden className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{git.branch ?? <T>No branch</T>}</span>
          {git.changed === 0 ? null : (
            <span className="shrink-0">
              {gt`${plural(
                { count: git.changed },
                {
                  one: part`${{ count: git.changed }} uncommitted file`,
                  other: part`${{ count: git.changed }} uncommitted files`,
                },
              )}`}
            </span>
          )}
        </p>
      )}
      <div className="flex items-center gap-1.5 px-2">
        <Button
          size="xs"
          variant="outline"
          disabled={!actions.canOperate}
          onClick={() => {
            onOpen();
            actions.startChat();
          }}
        >
          <MessageSquarePlusIcon />
          {gt`New thread`}
        </Button>
        {actions.openFolder === null ? null : (
          <Button size="xs" variant="outline" onClick={actions.openFolder}>
            <FolderOpenIcon />
            <T>Open folder</T>
          </Button>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                className="ms-auto"
                aria-label={gt`More for ${{ name: project.title }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={actions.toggleNotificationsMuted}>
              {actions.notificationsMuted ? <BellIcon /> : <BellOffIcon />}
              {actions.notificationsMuted ? <T>Unmute notifications</T> : <T>Mute notifications</T>}
            </MenuItem>
            <MenuItem disabled={!actions.canOperate} onClick={() => setRenaming(true)}>
              <PencilIcon />
              <T>Rename project</T>
            </MenuItem>
            <MenuItem onClick={actions.copyPath}>
              <CopyIcon />
              {gt`Copy path`}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onOpen();
                void navigate({
                  to: "/projects/$projectKey",
                  params: { projectKey: actions.settingsKey() },
                });
              }}
            >
              <SettingsIcon />
              {gt`Project settings`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {conversations.length === 0 ? (
        <p className="kupa-label px-2 py-1 text-muted-foreground">
          <T>Nothing has been started in this project yet.</T>
        </p>
      ) : (
        <ul aria-label={gt`Threads`} className="flex flex-col">
          {shown.map((conversation) => (
            <li key={conversation.key}>
              <ChatLink conversation={conversation} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 ? (
        <Button size="xs" variant="ghost-muted" className="self-start" onClick={() => setAll(true)}>
          {gt`${{ count: hidden }} more`}
        </Button>
      ) : null}
      {renaming ? (
        <RenameProjectDialog
          title={project.title}
          onRename={actions.rename}
          onClose={() => setRenaming(false)}
        />
      ) : null}
    </div>
  );
}

function ProjectRow({
  overview,
  muted,
  onOpen,
}: {
  overview: ProjectOverview;
  muted: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const { project, conversations, working, waiting, at } = overview;
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group flex h-16 w-full cursor-pointer items-center gap-2.5 ps-3 pe-3 text-start outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="kupa-corner flex size-9 shrink-0 items-center justify-center overflow-hidden bg-(--group-avatar)">
          <ProjectFavicon project={project} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm" dir={textDirection(project.title)}>
              {project.title}
            </span>
            {muted ? (
              <SharedTooltipTrigger
                label={gt`Notifications muted`}
                side="top"
                render={
                  <span
                    className="inline-flex shrink-0 self-center text-sidebar-muted-foreground"
                    aria-label={gt`Notifications muted`}
                  />
                }
              >
                <BellOffIcon aria-hidden className="size-3.5" />
              </SharedTooltipTrigger>
            ) : null}
            {at === null ? null : (
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                {formatRelativeTimeLabel(at, now, m)}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
              {working > 0
                ? gt`${plural(
                    { count: working },
                    {
                      one: part`${{ count: working }} running`,
                      other: part`${{ count: working }} running`,
                    },
                  )}`
                : gt`${plural(
                    { count: conversations.length },
                    {
                      one: part`${{ count: conversations.length }} chat`,
                      other: part`${{ count: conversations.length }} chats`,
                    },
                  )}`}
            </span>
            {waiting > 0 ? (
              <Badge
                size="sm"
                variant="destructive"
                aria-label={gt`${plural(
                  { count: waiting },
                  {
                    one: part`${{ count: waiting }} member needs you`,
                    other: part`${{ count: waiting }} members need you`,
                  },
                )}`}
              >
                {waiting}
              </Badge>
            ) : null}
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 shrink-0 text-sidebar-muted-foreground group-data-panel-open:rotate-90"
            />
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ProjectWork overview={overview} onOpen={onOpen} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The user's projects and what goes on in each. Removing one stays in its settings. */
export function ProjectsPanel() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { conversations } = useConversations();
  const overviews = projectOverviews(useProjectList(), conversations);
  const mutedProjects = useMutedNotificationProjects();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = overviews.filter(
    ({ project }) =>
      project.title.toLowerCase().includes(needle) ||
      project.workspaceRoot.toLowerCase().includes(needle),
  );
  const leave = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="kupa-slide-in flex min-h-0 flex-1 flex-col overflow-x-clip">
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3",
          isElectron && "drag-region",
        )}
      >
        {overviews.length >= SEARCHABLE || query !== "" ? (
          <Input
            type="search"
            size="sm"
            aria-label={gt`Find a project`}
            placeholder={gt`Find a project`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        ) : (
          <h2 className="kupa-title min-w-0 flex-1 truncate">{gt`Projects`}</h2>
        )}
        <SharedTooltipTrigger
          label={gt`Add project`}
          render={
            <Button
              size="icon-sm"
              variant="secondary"
              aria-label={gt`Add project`}
              onClick={() => {
                leave();
                openCommandPalette({ open: "add-project" });
              }}
            />
          }
        >
          <FolderPlusIcon />
        </SharedTooltipTrigger>
      </div>
      {shown.length === 0 ? (
        <p role="status" className="flex-1 px-3 py-6 text-center text-xs text-muted-foreground">
          {overviews.length === 0 ? (
            <T>Add a folder to work on, and its chats and tasks gather here.</T>
          ) : (
            <T>No project has that name or folder.</T>
          )}
        </p>
      ) : (
        <ul aria-label={gt`Projects`} className="min-h-0 flex-1 overflow-y-auto">
          {shown.map((overview) => {
            const key = projectNotificationKey(overview.project);
            return (
              <li key={key}>
                <ProjectRow overview={overview} muted={mutedProjects.has(key)} onOpen={leave} />
              </li>
            );
          })}
        </ul>
      )}
      <div className="shrink-0 border-t p-2">
        <Button
          size="sm"
          variant="ghost-muted"
          className="w-full justify-start"
          onClick={() => showWorkbenchView("threads")}
        >
          <ListIcon />
          <T context="opens the list of every thread, settled and snoozed ones too">All threads</T>
        </Button>
      </div>
    </div>
  );
}
