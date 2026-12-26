import { useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  ListChecksIcon,
  MessagesSquareIcon,
  UserRoundIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { ThreadSearchMatchExcerpt } from "~/components/ThreadSearchMatch";
import { getProjectFilePickerMatches } from "~/components/files/ProjectFilePicker.logic";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { MEMBER_STATUS } from "../design/Avatar";
import {
  useEnvironmentIdentities,
  useMessageSearch,
  useProjectPathSearch,
} from "../gateway/useMessageSearch";
import { openMemberFile } from "../gateway/useRoomAccess";
import { type EnvironmentProject, hasUnseenCompletion } from "../gateway/upstream";
import { type ChatPlace, chatsOf } from "../model/inbox";
import { type Conversation, type ConversationFilter, matchesChatScope } from "../model/rooms";
import type { GroupChatMember } from "../model/types";

function Hit({
  icon,
  title,
  detail,
  path,
  context,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  detail?: ReactNode;
  path?: string;
  context?: string;
  onOpen: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" onClick={onOpen} />}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-start outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="shrink-0 text-sidebar-muted-foreground [&>svg]:size-4">
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm" dir="auto">
            {title}
          </span>
          {context ? (
            <span
              className="line-clamp-2 text-2xs wrap-anywhere text-sidebar-muted-foreground"
              dir="auto"
            >
              {context}
            </span>
          ) : null}
          {path && (
            <span className="truncate text-left text-xs text-sidebar-muted-foreground" dir="rtl">
              <bdi dir="ltr">{path}</bdi>
            </span>
          )}
          {detail && (
            <span
              className="line-clamp-2 text-xs wrap-anywhere text-sidebar-muted-foreground"
              dir="auto"
            >
              {detail}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipPopup>
        {[title, context].filter(Boolean).join(" · ")}
        {(path || detail) && <div className="wrap-anywhere">{path ?? detail}</div>}
      </TooltipPopup>
    </Tooltip>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="px-3 py-2 text-xs wrap-anywhere text-sidebar-muted-foreground">
      {children}
    </p>
  );
}

function Section<T>({
  label,
  rows,
  render,
}: {
  label: string;
  rows: ReadonlyArray<T>;
  render: (row: T) => ReactNode;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(5);
  if (rows.length === 0) return null;
  return (
    <section aria-label={label}>
      <h3 className="kupa-label px-3 pt-3 pb-1 text-sidebar-muted-foreground">
        {label} · {rows.length}
      </h3>
      {rows.slice(0, limit).map(render)}
      {rows.length > limit ? (
        <div className="px-3">
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => setLimit(limit + 20)}
          >{gt`Show more`}</Button>
        </div>
      ) : null}
    </section>
  );
}

type SearchScope = {
  readonly query: string;
  readonly filter: ConversationFilter;
  readonly project: EnvironmentProject | null;
  readonly conversations: ReadonlyArray<Conversation>;
  readonly projectOf: (chat: GroupChatMember) => EnvironmentProject | undefined;
  readonly openChat: (chat: GroupChatMember) => void;
};

function useSearchPlaces({ conversations, project, filter, projectOf }: SearchScope) {
  const environments = useEnvironmentIdentities();
  const labels = new Map(environments.map(({ environmentId, label }) => [environmentId, label]));
  const places = chatsOf(conversations).filter(
    ({ chat, group }) =>
      (group !== null || filter !== "groups") && matchesChatScope(chat, filter, project),
  );
  const contextOf = ({ chat, group }: ChatPlace) =>
    [
      group?.name,
      projectOf(chat)?.title,
      environments.length > 1 ? labels.get(chat.threadRef.environmentId) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return { places, contextOf, labels };
}

export function ConversationSearch(
  props: SearchScope & {
    projects: ReadonlyArray<EnvironmentProject>;
    onProject: (project: EnvironmentProject) => void;
    children: ReactNode;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { query, filter, project, projects, onProject, projectOf, openChat } = props;
  const { places, contextOf, labels } = useSearchPlaces(props);
  const messages = useMessageSearch(query, places, project);
  const needle = query.toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(needle);
  const available = new Set(places.map(({ chat }) => projectOf(chat)));
  const folders = project
    ? []
    : projects.filter(
        (item) =>
          !item.isScratch &&
          (filter === "all" || available.has(item)) &&
          (matches(item.title) || matches(item.workspaceRoot)),
      );
  const members = places.filter(({ group, chat }) => group && matches(chat.name));
  const requests = {
    "needs-approval": gt`Pending approval`,
    "needs-input": gt`Waiting for your answer`,
    "plan-ready": gt`Plan for review`,
  };
  const tasks = places.flatMap((place) => {
    const { chat, group } = place;
    const byName = matches(chat.name) || (group !== null && matches(group.name));
    const state = chat.status;
    const request =
      state === "needs-approval" || state === "needs-input" || state === "plan-ready"
        ? requests[state]
        : null;
    const background = chat.thread.pendingBackgroundTasks.flatMap(({ taskId, description }) =>
      description && (byName || matches(description))
        ? [{ ...place, title: description, key: JSON.stringify([chat.key, taskId]) }]
        : [],
    );
    const showRun =
      state === "working" ||
      state === "queued" ||
      (state === "failed" && hasUnseenCompletion(chat.thread));
    if (!request && (background.length > 0 || !showRun)) return background;
    const status = m(MEMBER_STATUS[state].label);
    if (!byName && !matches(status) && !(request && matches(request))) return background;
    return [{ ...place, title: request ?? status, key: chat.key }, ...background];
  });
  const problem = messages.offline
    ? gt`No connected environment to search.`
    : messages.failed
      ? gt`Could not search messages`
      : messages.partialFailure
        ? gt`Some environments could not search messages.`
        : messages.someOffline
          ? gt`Offline environments are excluded from message search.`
          : null;
  return (
    <>
      <Section
        label={gt`Search within a project`}
        rows={folders}
        render={(item) => (
          <Hit
            key={JSON.stringify([item.environmentId, item.id])}
            icon={<FolderIcon />}
            title={item.title}
            path={item.workspaceRoot}
            context={labels.get(item.environmentId) ?? ""}
            onOpen={() => onProject(item)}
          />
        )}
      />
      {props.children}
      <Section
        label={gt`Member chats`}
        rows={members}
        render={(place) => (
          <Hit
            key={place.chat.key}
            icon={<UserRoundIcon />}
            title={place.chat.name}
            detail={contextOf(place)}
            onOpen={() => openChat(place.chat)}
          />
        )}
      />
      <Section
        label={gt`Tasks in chats`}
        rows={tasks}
        render={(place) => (
          <Hit
            key={place.key}
            icon={<ListChecksIcon />}
            title={place.title}
            detail={[place.chat.name, contextOf(place)].filter(Boolean).join(" · ")}
            onOpen={() => openChat(place.chat)}
          />
        )}
      />
      <section aria-label={gt`Chat history`}>
        <h3 className="kupa-label px-3 pt-3 pb-1 text-sidebar-muted-foreground">{gt`Chat history`}</h3>
        {messages.tooShort ? (
          <Hint>{gt`Use two Chinese characters or a word of at least three letters to search messages.`}</Hint>
        ) : (
          <>
            {problem && (
              <Hint>
                {problem}{" "}
                {(messages.failed || messages.partialFailure) && (
                  <Button size="xs" variant="link" onClick={messages.retry}>{gt`Retry`}</Button>
                )}
              </Hint>
            )}
            {messages.pending ? (
              <Hint>{gt`Searching messages…`}</Hint>
            ) : messages.matches.length === 0 && !messages.offline && !messages.failed ? (
              <Hint>{gt`No matching user messages or agent replies in the selected chats.`}</Hint>
            ) : null}
            {messages.matches.length > 0 && (
              <Hint>{gt`One match per chat from your messages and agent replies. Select a result to jump to it.`}</Hint>
            )}
            {messages.matches.map((match) => (
              <Hit
                key={match.key}
                icon={<MessagesSquareIcon />}
                title={match.chat.name}
                context={contextOf(match)}
                detail={<ThreadSearchMatchExcerpt match={match} />}
                onOpen={() => {
                  openChat(match.chat);
                  match.find();
                }}
              />
            ))}
            {messages.truncated && (
              <Hint>{gt`Showing the first 20 chats. Narrow your search.`}</Hint>
            )}
          </>
        )}
      </section>
    </>
  );
}

function FileMatches({
  chat,
  cwd,
  query,
  openChat,
}: Pick<SearchScope, "openChat" | "query"> & { chat: GroupChatMember; cwd: string }) {
  const gt = useGT();
  const search = useProjectPathSearch(
    { environmentId: chat.threadRef.environmentId, cwd, query, kind: "file" },
    80,
  );
  if (search.isPending) return <Hint>{gt`Searching files…`}</Hint>;
  if (search.error)
    return (
      <Hint>
        {search.error}{" "}
        <Button size="xs" variant="link" onClick={search.refresh}>{gt`Retry`}</Button>
      </Hint>
    );
  if (search.searchedQuery !== query) return null;
  const files = getProjectFilePickerMatches(search.entries, query, 80);
  return (
    <>
      {files.length === 0 && <Hint>{gt`No matching files`}</Hint>}
      {files.map(({ path, name }) => (
        <Hit
          key={path}
          icon={<FileIcon />}
          title={name}
          detail={path === name ? null : path}
          onOpen={() => {
            openChat(chat);
            openMemberFile(chat, path);
          }}
        />
      ))}
      {search.truncated && <Hint>{gt`More files match. Narrow your search.`}</Hint>}
    </>
  );
}

export function FileSearch(props: SearchScope) {
  const gt = useGT();
  const { query, projectOf, openChat } = props;
  const { places, contextOf } = useSearchPlaces(props);
  const [chosen, setChosen] = useState<string | null>(null);
  const targets = places.flatMap((place) => {
    const { chat } = place;
    const project = projectOf(chat);
    const cwd = chat.thread.worktreePath ?? project?.workspaceRoot;
    if (!project || project.archivedAt != null || !cwd || chat.status === "offline") return [];
    return [{ ...place, cwd, key: JSON.stringify([chat.key, project.id, cwd]) }];
  });
  const target = targets.find(({ key }) => key === chosen);
  if (!target)
    return (
      <>
        <Hint>{gt`Choose one chat to search file names in its working directory.`}</Hint>
        {targets.length === 0 && <Hint>{gt`No connected working directories in this view.`}</Hint>}
        <Section
          label={gt`Working directories`}
          rows={targets}
          render={(item) => (
            <Hit
              key={item.key}
              icon={<FolderIcon />}
              title={item.chat.name}
              context={contextOf(item)}
              path={item.cwd}
              onOpen={() => setChosen(item.key)}
            />
          )}
        />
      </>
    );
  return (
    <>
      <Hit
        icon={<ChevronRightIcon />}
        title={gt`Change folder`}
        context={[target.chat.name, contextOf(target)].filter(Boolean).join(" · ")}
        path={target.cwd}
        onOpen={() => setChosen(null)}
      />
      {query ? (
        <FileMatches
          key={target.key}
          chat={target.chat}
          cwd={target.cwd}
          query={query}
          openChat={openChat}
        />
      ) : (
        <Hint>{gt`Type a file name or path.`}</Hint>
      )}
    </>
  );
}
