import { splitPeerReviewDisplay } from "./groupPeerReview";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, type Msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import { BotIcon, ChevronRightIcon, FileIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { useNowMinute } from "../../hooks/useNowMinute";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useAssistantMessageText, useProjects } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatDateTimeTimestamp, formatShortTimestamp } from "../../timestampFormat";
import { type ChatAttachment, isImageAttachment } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Spinner } from "../ui/spinner";
import { ChatBubble } from "../workbench/ChatBubble";
import type {
  GroupChat,
  GroupChatMember,
  GroupMemberKey,
  GroupTimelineItem,
} from "./groupChat.types";
import { GroupMemberAvatar, OwnAvatar } from "./GroupMemberAvatar";
import type { useGroupTimeline } from "./useGroupChatController";

type ItemOf<Kind extends GroupTimelineItem["kind"]> = Extract<GroupTimelineItem, { kind: Kind }>;

const TIME_GAP_MS = 5 * 60 * 1_000;

const NATIVE_LABEL: Record<ItemOf<"native">["entryKind"], string | Msg> = {
  "proposed-plan": msg("Proposed a plan"),
  "html-render": msg("Rendered a page"),
  "home-widget": msg("Updated a home widget"),
  "sent-message": msg("Sent a message to another thread"),
  "mcp-app": msg("Opened an interactive app"),
  event: msg("Recorded a thread event"),
};

function TimeLabel({ at }: { at: string }) {
  const now = useNowMinute();
  const locale = useFormattingLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const today = new Date(`${now}Z`).toDateString() === new Date(at).toDateString();
  return (
    <time dateTime={at} className="self-center text-xs text-muted-foreground">
      {today
        ? formatShortTimestamp(at, timestampFormat, locale)
        : formatDateTimeTimestamp(at, timestampFormat)}
    </time>
  );
}

function Attachments({
  environmentId,
  attachments,
}: {
  environmentId: EnvironmentId;
  attachments: ReadonlyArray<ChatAttachment>;
}) {
  const images = attachments.filter(isImageAttachment);
  const files = attachments.filter((attachment) => !isImageAttachment(attachment));
  const urls = useAssetUrls(
    environmentId,
    images.map((image) => ({
      _tag: "attachment" as const,
      attachmentId: image.id,
      fileName: image.name,
      mimeType: image.mimeType,
      disposition: "inline" as const,
    })),
  );
  if (attachments.length === 0) return null;
  return (
    <div className="flex max-w-full flex-wrap gap-2">
      {images.map((image, index) => {
        const url = urls[index];
        return url ? (
          <a key={image.id} href={url} target="_blank" rel="noreferrer">
            <img src={url} alt={image.name} className="max-h-60 max-w-full rounded-md" />
          </a>
        ) : (
          <FileChip key={image.id} name={image.name} />
        );
      })}
      {files.map((file) => (
        <FileChip key={file.id} name={file.name} />
      ))}
    </div>
  );
}

function FileChip({ name }: { name: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-md bg-card px-3 py-2 text-xs">
      <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A row on the left: who it is from, over what they said or did. */
function SenderRow({
  avatar,
  name,
  children,
}: {
  avatar: ReactNode;
  name: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 pe-12">
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <span className="max-w-full truncate text-xs text-muted-foreground">{name}</span>
        {children}
      </div>
    </div>
  );
}

/** Opens a member's card in the group's side panel, as tapping an avatar does in a chat app. */
const OpenMemberContext = createContext<(key: GroupMemberKey) => void>(() => {});

function MemberRow({ member, children }: { member: GroupChatMember; children: ReactNode }) {
  const openMember = use(OpenMemberContext);
  const open = () => openMember(member.key);
  return (
    <SenderRow
      avatar={
        // The name beside it is the same control, so the picture is left out of the tab order.
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          onClick={open}
          className="shrink-0 cursor-pointer rounded-md"
        >
          <GroupMemberAvatar member={member} />
        </button>
      }
      name={
        <button
          type="button"
          onClick={open}
          className="cursor-pointer rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {member.name}
        </button>
      }
    >
      {children}
    </SenderRow>
  );
}

function Reply({
  item,
  member,
  cwd,
}: {
  item: ItemOf<"reply">;
  member: GroupChatMember;
  cwd: string | undefined;
}) {
  const live = useAssistantMessageText(item.streaming ? member.threadRef : null, item.itemId);
  const text = live ?? item.text;
  return (
    <MemberRow member={member}>
      {text === "" ? null : (
        <ChatBubble>
          <ChatMarkdown
            text={text}
            cwd={cwd}
            threadRef={member.threadRef}
            environmentId={member.threadRef.environmentId}
            isStreaming={item.streaming}
            streamingId={item.id}
          />
        </ChatBubble>
      )}
      <Attachments environmentId={member.threadRef.environmentId} attachments={item.attachments} />
    </MemberRow>
  );
}

function Activity({ item, member }: { item: ItemOf<"activity">; member: GroupChatMember }) {
  const gt = useGT();
  const { entries } = item;
  const latest = entries.at(-1);
  const failed = entries.filter((entry) => entry.tone === "error").length;
  return (
    <Collapsible className="ms-12 me-12 min-w-0">
      <CollapsibleTrigger className="group flex max-w-full cursor-pointer items-center gap-1.5 text-start text-xs text-muted-foreground hover:text-foreground">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 group-data-panel-open:rotate-90"
        />
        <span className="shrink-0">
          {gt`${plural(
            { count: entries.length },
            {
              one: part`${{ name: member.name }}: ${{ count: entries.length }} step`,
              other: part`${{ name: member.name }}: ${{ count: entries.length }} steps`,
            },
          )}`}
        </span>
        <span className="min-w-0 truncate">{latest?.toolTitle ?? latest?.label}</span>
        {failed > 0 ? (
          <span className="shrink-0 text-destructive">{gt`${{ count: failed }} failed`}</span>
        ) : null}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ol className="mt-1.5 flex max-h-72 max-w-[min(100%,44rem)] flex-col gap-1.5 overflow-y-auto rounded-md bg-card p-3 text-xs">
          {entries.map((entry) => {
            const detail = entry.command ?? entry.detail;
            return (
              <li key={entry.id} className="min-w-0">
                <p className={cn(entry.tone === "error" && "text-destructive")}>
                  {entry.toolTitle ?? entry.label}
                </p>
                {detail ? (
                  <p className="truncate font-mono text-muted-foreground">{detail}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
        <OpenThread member={member} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

function OpenThread({ member }: { member: GroupChatMember }) {
  return (
    <Button
      size="xs"
      variant="link"
      render={
        <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(member.threadRef)} />
      }
    >
      <T>Open chat</T>
    </Button>
  );
}

function Message({
  item,
  members,
}: {
  item: ItemOf<"message">;
  members: ReadonlyMap<GroupMemberKey, GroupChatMember>;
}) {
  const gt = useGT();
  const namesOf = (state?: "queued") =>
    item.deliveries
      .filter((delivery) => state === undefined || delivery.state === state)
      .flatMap((delivery) => members.get(delivery.memberKey)?.name ?? [])
      .join(", ");
  const queuedNames = namesOf("queued");
  const recipientNames = namesOf();
  const recipient = members.get(item.deliveries[0]?.memberKey ?? "");
  const own = item.sender.kind === "you";
  const review = own ? splitPeerReviewDisplay(item.text) : null;
  const messageText = review?.task ?? item.text;
  const reviewInstructions = review?.instructions ?? null;
  const content = (
    <>
      {item.text === "" ? null : (
        <ChatBubble own={own}>
          <p className="whitespace-pre-wrap" dir={textDirection(messageText)}>
            {messageText}
          </p>
          {reviewInstructions ? (
            <details className="mt-2 text-xs opacity-90">
              <summary className="cursor-pointer font-medium">
                <T>Peer review</T>
              </summary>
              <p
                className="mt-1 whitespace-pre-wrap wrap-anywhere"
                dir={textDirection(reviewInstructions)}
              >
                {reviewInstructions}
              </p>
            </details>
          ) : null}
        </ChatBubble>
      )}
      {recipient === undefined ? null : (
        <Attachments
          environmentId={recipient.threadRef.environmentId}
          attachments={item.attachments}
        />
      )}
      {item.deliveries.length < members.size ? (
        <span className="text-xs text-muted-foreground">{gt`To ${{ names: recipientNames }}`}</span>
      ) : null}
      {queuedNames === "" ? null : (
        <span className="text-xs text-muted-foreground">
          {gt`Queued for ${{ names: queuedNames }}`}
        </span>
      )}
    </>
  );
  if (own) {
    return (
      <div className="flex items-start justify-end gap-3 ps-12">
        <div className="flex min-w-0 flex-1 flex-col items-end gap-1">{content}</div>
        <OwnAvatar />
      </div>
    );
  }
  const sender = item.sender.kind === "member" ? members.get(item.sender.memberKey) : undefined;
  if (sender !== undefined) return <MemberRow member={sender}>{content}</MemberRow>;
  return (
    <SenderRow
      avatar={
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--group-avatar)"
        >
          <BotIcon className="size-5 text-muted-foreground" />
        </span>
      }
      name={<T context="sender of a message no person wrote">Automation</T>}
    >
      {content}
    </SenderRow>
  );
}

function NativeEntry({ item, member }: { item: ItemOf<"native">; member: GroupChatMember }) {
  const m = useMessages();
  return (
    <div className="ms-12 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">
        {member.name}: {m(NATIVE_LABEL[item.entryKind])}
      </span>
      <OpenThread member={member} />
    </div>
  );
}

export function GroupTimeline({
  group,
  timeline,
  onLoadEarlier,
  onOpenMember,
}: {
  group: GroupChat;
  timeline: ReturnType<typeof useGroupTimeline>;
  onLoadEarlier: () => void;
  onOpenMember: (key: GroupMemberKey) => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const members = new Map(group.members.map((member) => [member.key, member]));
  const { items, loading, earlierMembers, unavailableMembers } = timeline;
  const cwdOf = ({ thread }: GroupChatMember) =>
    thread.worktreePath ??
    projects.find(
      (project) =>
        project.environmentId === thread.environmentId && project.id === thread.projectId,
    )?.workspaceRoot;

  const renderItem = (item: GroupTimelineItem) => {
    if (item.kind === "message") return <Message item={item} members={members} />;
    const member = members.get(item.memberKey);
    if (member === undefined) return null;
    if (item.kind === "reply") return <Reply item={item} member={member} cwd={cwdOf(member)} />;
    if (item.kind === "activity") return <Activity item={item} member={member} />;
    return <NativeEntry item={item} member={member} />;
  };

  return (
    // Reversed, so the browser itself keeps the newest message in view as replies grow.
    <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto scrollbar-gutter-stable">
      <div
        role="log"
        aria-label={gt`Group messages`}
        className="mb-auto flex w-full flex-col gap-3 px-3 py-4 sm:px-5"
      >
        {earlierMembers.length > 0 ? (
          <div className="self-center">
            <Button size="xs" variant="ghost-muted" onClick={onLoadEarlier}>
              <T>Load earlier messages</T>
            </Button>
          </div>
        ) : null}
        {unavailableMembers.length > 0 ? (
          <p role="alert" className="self-center text-xs text-warning-foreground">
            <T>
              Could not load messages from{" "}
              <Var>{unavailableMembers.map((member) => member.name).join(", ")}</Var>
            </T>
          </p>
        ) : null}
        {loading ? (
          <p
            role="status"
            className="flex items-center gap-2 self-center text-xs text-muted-foreground"
          >
            <Spinner size="sm" />
            <T>Loading messages…</T>
          </p>
        ) : null}
        {items.length === 0 && !loading ? (
          <p className="self-center py-12 text-sm text-muted-foreground">
            <T>Say something to start the group.</T>
          </p>
        ) : null}
        {items.map((item, index) => {
          const previous = items[index - 1];
          const showTime =
            previous === undefined ||
            Date.parse(item.createdAt) - Date.parse(previous.createdAt) > TIME_GAP_MS;
          return (
            <div key={item.id} className="flex min-w-0 flex-col gap-3">
              {showTime ? <TimeLabel at={item.createdAt} /> : null}
              <OpenMemberContext value={onOpenMember}>{renderItem(item)}</OpenMemberContext>
            </div>
          );
        })}
      </div>
    </div>
  );
}
