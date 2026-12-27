import { type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownIcon,
  BotIcon,
  CheckCheckIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDotIcon,
  CircleStopIcon,
  EllipsisIcon,
  FoldVerticalIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleQuestionMarkIcon,
  PencilIcon,
  PlugIcon,
  RotateCwIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { filePreviewKind } from "@t3tools/shared/filePreview";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import type { Quote } from "@t3tools/shared/groupQuote";
import { useAssetUrlRefresh, useAssetUrls, useAssetUrlState } from "~/assets/assetUrls";
import ChatMarkdown from "~/components/ChatMarkdown";
import { ExpandedImageDialog } from "~/components/chat/ExpandedImageDialog";
import {
  buildAttachmentVideoAsset,
  buildAttachmentVideoPreview,
  type ExpandedImagePreview,
} from "~/components/chat/ExpandedImagePreview";
import { HtmlRenderFrame } from "~/components/chat/HtmlRenderFrame";
import { PlanAnswer } from "~/components/chat/planMode";
import { workEntryDisplayLabel } from "~/components/chat/MessagesTimeline.logic";
import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { TimelineRowActivityCtx, TimelineRowCtx } from "~/components/chat/timelineRowContext";
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { WorkGroupSection } from "~/components/chat/TimelineWorkGroupRows";
import { UserMessageContextReferenceChip } from "~/components/chat/UserMessageContextChips";
import { InlineAudioPreview } from "~/components/files/InlineAudioPreview";
import { MediaVideoPlayer } from "~/components/media/MediaVideoPlayer";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { usePrimarySettings } from "~/hooks/useSettings";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { asKnownContextRecord } from "~/lib/composerContextRecords";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatDateTimeTimestamp, formatShortTimestamp } from "~/timestampFormat";
import {
  type ChatAttachment,
  type ChatFileAttachment,
  isFileAttachment,
  isImageAttachment,
  isVideoAttachment,
} from "~/types";
import { GroupMemberAvatar, OwnAvatar } from "../design/Avatar";
import { ChatBubble } from "../design/Bubble";
import { ContextMenuRegion } from "../design/ContextMenu";
import { FailureNotice } from "../design/Failure";
import { Foldable } from "../design/Foldable";
import { createNearbyObserver, isInUse, NEAR_PX, type ObserveNearby } from "../design/nearby";
import {
  getQuestionAnswerHistory,
  workEntryDisplayIndicatesToolFailure,
} from "../gateway/upstream";
import { useHandoffStage } from "../gateway/useMemberRuns";
import { useStepRows } from "../gateway/useStepRows";
import { useStreamedReply } from "../gateway/useStreamedReply";
import type { useGroupTimeline } from "../gateway/useRooms";
import { useMemberFolders } from "../gateway/useMemberFolders";
import type { FailureKind } from "../model/failures";
import type { HandoffStage } from "../model/handoff";
import { isUndelivered } from "../model/outbox";
import { plainNotes, splitNotes } from "../model/notes";
import { splitPeerReviewDisplay } from "../model/peerReview";
import { quotesUser } from "../model/quote";
import type { Requirement } from "../model/requirements";
import { holdersOf, isMemberRunning, isMessageLike, quoteOf } from "../model/rooms";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
  GroupMessageDelivery,
  GroupTimelineItem,
  LoadBackResult,
  SessionNotice,
} from "../model/types";
import { AgentSettingsLink } from "./AgentSettingsLink";
import { ContinueRun } from "./ContinueRun";
import { RequirementTag } from "./GroupRequirements";
import { ProcessText } from "./ProcessText";
import { leaveTimeline, type TimelineView, timelineView } from "./timelineView";
import { type MessageCommands, useMessageActions } from "./useMessageActions";
import { useNameList } from "../gateway/useNameList";

type ItemOf<Kind extends GroupTimelineItem["kind"]> = Extract<GroupTimelineItem, { kind: Kind }>;
type Members = ReadonlyMap<GroupMemberKey, GroupChatMember>;

const TIME_GAP_MS = 5 * 60 * 1_000;
/** Rows drawn at once. A day of three agents working is thousands of rows, mostly tool calls. */
const PAGE = 80;
const NEAR_EDGE_PX = 120;
/** The height of a row that has not been drawn yet, until it comes near the window. */
const ROW_GUESS_PX = 96;
/** Rows drawn at once around a message that is brought into view. */
const AROUND = 8;

const NATIVE_LABEL: Record<ItemOf<"native">["entryKind"], string> = {
  "home-widget": msg("Updated a home widget"),
  "sent-message": msg("Sent a message to another thread"),
  "mcp-app": msg("Opened an interactive app"),
  fork: msg("Forked the chat"),
  handoff: msg("Handed its context to another agent"),
  subagent: msg("Started a subagent"),
  request: msg("Asked you for something in its own chat"),
  event: msg("Did something only its own chat can show"),
};

export interface TimelineHandle {
  readonly toLatest: () => void;
  /** Brings an item into view and marks it for a moment. */
  readonly reveal: (itemId: string) => void;
}

interface TimelineCommands {
  readonly openMember: (key: GroupMemberKey) => void;
  readonly reveal: (itemId: string) => void;
  /** The item a click asked for while older messages are read to find it. */
  readonly lookingFor: string | null;
  readonly expandImages: (preview: ExpandedImagePreview) => void;
  readonly retry: (messageId: string) => void;
  readonly continueRun: GroupChatController["continueRun"];
  /** The members this connection may direct. */
  readonly operable: ReadonlyArray<GroupChatMember>;
  readonly carryOutPlan: GroupChatController["carryOutPlan"];
  readonly reedit: (item: ItemOf<"recalled">) => void;
  readonly rewrite: (item: ItemOf<"message">) => void;
  /** Why a quoted message must not show its words any more. */
  readonly withdrawn: (itemId: string) => "recalled" | "hidden" | null;
  readonly openAttachment: (member: GroupChatMember, attachment: ChatAttachment) => void;
  readonly requirementOf: (itemId: string) => Requirement | undefined;
  readonly openRequirements: () => void;
  readonly unfolded: TimelineView["unfolded"];
  readonly steps: TimelineView["steps"];
}

const CommandsContext = createContext<TimelineCommands | null>(null);
const useCommands = () => use(CommandsContext)!;

function TimeLabel({ at }: { at: string }) {
  const now = useNowMinute();
  const locale = useFormattingLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const today = new Date(`${now}Z`).toDateString() === new Date(at).toDateString();
  return (
    <time dateTime={at} className="kupa-meta self-center text-muted-foreground">
      {today
        ? formatShortTimestamp(at, timestampFormat, locale)
        : formatDateTimeTimestamp(at, timestampFormat)}
    </time>
  );
}

interface AttachmentsProps {
  readonly member: GroupChatMember;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** Sent by the user, so they line up on the right under the message. */
  readonly own?: boolean;
}

function Attachments(props: AttachmentsProps) {
  return props.attachments.length === 0 ? null : <AttachmentList {...props} />;
}

const isPlayableVideo = (attachment: ChatAttachment): attachment is ChatFileAttachment =>
  isFileAttachment(attachment) &&
  attachment.downloadable !== false &&
  isVideoAttachment(attachment);

function AttachmentList({ member, attachments, own }: AttachmentsProps) {
  const gt = useGT();
  const { expandImages, openAttachment } = useCommands();
  const environmentId: EnvironmentId = member.threadRef.environmentId;
  const images = attachments.filter(isImageAttachment);
  const videos = attachments.filter(isPlayableVideo);
  const files = attachments.filter(
    (attachment) => !isImageAttachment(attachment) && !isPlayableVideo(attachment),
  );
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
  const expand = (index: number) =>
    expandImages({
      images: images.map((image, at) => ({
        src: urls[at] ?? null,
        name: image.name,
        mimeType: image.mimeType,
      })),
      index,
    });
  return (
    <div className={cn("flex max-w-full flex-wrap items-end gap-2", own && "justify-end")}>
      {images.map((image, index) => {
        const url = urls[index];
        return url ? (
          <button
            key={image.id}
            type="button"
            aria-label={gt`Enlarge ${{ name: image.name }}`}
            onClick={() => expand(index)}
            className="cursor-zoom-in overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <img src={url} alt={image.name} className="max-h-60 max-w-full object-contain" />
          </button>
        ) : (
          <FileChip key={image.id} name={image.name} />
        );
      })}
      {videos.map((file) => (
        <VideoAttachment key={file.id} environmentId={environmentId} file={file} />
      ))}
      {images.length + videos.length > 0 && files.length > 0 ? (
        <span aria-hidden className="basis-full" />
      ) : null}
      {files.map((file) => {
        if (!isFileAttachment(file)) return <FileChip key={file.id} name={file.name} />;
        const open = () => openAttachment(member, file);
        if (file.downloadable === false || filePreviewKind(file) !== "audio") {
          return <FileChip key={file.id} name={file.name} onOpen={open} />;
        }
        return (
          <span key={file.id} className={ATTACHMENT_CHIP}>
            <InlineAudioPreview
              name={file.name}
              voiceDuration={voiceMessageDuration(file)}
              environmentId={environmentId}
              resource={{
                _tag: "attachment",
                attachmentId: file.id,
                fileName: file.name,
                mimeType: file.mimeType,
                disposition: "inline",
              }}
              onOpen={open}
            />
          </span>
        );
      })}
    </div>
  );
}

function VideoAttachment({
  environmentId,
  file,
}: {
  environmentId: EnvironmentId;
  file: ChatFileAttachment;
}) {
  const { expandImages } = useCommands();
  // Row updates rebuild the attachment, so the URL follows only the fields it is made from.
  const { id, mimeType, name } = file;
  const asset = buildAttachmentVideoAsset(environmentId, { id, mimeType, name });
  const { resource } = asset;
  const url = useAssetUrlState(environmentId, resource);
  const refresh = useAssetUrlRefresh(environmentId, resource);
  const src = url._tag === "Success" ? url.url : null;
  return (
    <MediaVideoPlayer
      src={src}
      sourceFailed={url._tag === "Failure"}
      label={name}
      preload="visible"
      onOpen={() => {
        const preview = buildAttachmentVideoPreview(environmentId, file);
        if (preview) expandImages(preview);
      }}
      className="block aspect-video w-80 max-w-full overflow-hidden rounded-md"
      videoClassName="aspect-auto size-full"
      stateClassName="aspect-auto min-h-full bg-black text-white"
      onRetry={refresh}
      actionsSource={{ kind: "video", name, src, asset }}
    />
  );
}

const ATTACHMENT_CHIP =
  "kupa-label inline-flex max-w-full items-center gap-2 rounded-md border bg-card px-3 py-2 text-card-foreground";

function FileChip({ name, onOpen }: { name: string; onOpen?: (() => void) | undefined }) {
  const { resolvedTheme } = useTheme();
  const content = (
    <>
      <PierreEntryIcon pathValue={name} kind="file" theme={resolvedTheme} className="size-4" />
      <span className="truncate">{name}</span>
    </>
  );
  return onOpen === undefined ? (
    <span className={ATTACHMENT_CHIP}>{content}</span>
  ) : (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        ATTACHMENT_CHIP,
        "cursor-pointer outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      )}
    >
      {content}
    </button>
  );
}

/** Opens the same menu as a right click, for keyboards, touch, and people who do not right-click. */
function MoreButton() {
  const gt = useGT();
  return (
    <span className="shrink-0 self-start opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Message actions`}
        aria-haspopup="menu"
        onClick={(event) => {
          const { left, bottom } = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: left,
              clientY: bottom,
            }),
          );
        }}
      >
        <EllipsisIcon />
      </Button>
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
    <div className="group/message flex items-start gap-3 pe-4 sm:pe-6">
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <span className="kupa-label max-w-full truncate text-muted-foreground">{name}</span>
        <div className="flex w-full min-w-0 items-start gap-1">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">{children}</div>
          <MoreButton />
        </div>
      </div>
    </div>
  );
}

function MemberRow({ member, children }: { member: GroupChatMember; children: ReactNode }) {
  const { openMember } = useCommands();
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
          className="cursor-pointer rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {member.name}
        </button>
      }
    >
      {children}
    </SenderRow>
  );
}

function MemberMarkdown({
  member,
  text,
  streamingId,
  isStreaming = false,
}: {
  member: GroupChatMember;
  text: string;
  streamingId?: string;
  isStreaming?: boolean;
}) {
  const { expandImages } = useCommands();
  const folder = useMemberFolders()(member);
  return (
    <ChatMarkdown
      text={text}
      cwd={folder}
      threadRef={member.threadRef}
      environmentId={member.threadRef.environmentId}
      isStreaming={isStreaming}
      streamingId={streamingId}
      onImageExpand={expandImages}
    />
  );
}

function Reply({
  item,
  member,
  newest,
}: {
  item: ItemOf<"reply">;
  member: GroupChatMember;
  newest: boolean;
}) {
  const { unfolded } = useCommands();
  const live = useStreamedReply(item.streaming ? member.threadRef : null, item.itemId);
  const text = live ?? item.text;
  return (
    <MemberRow member={member}>
      {text === "" ? null : (
        <ChatBubble>
          <ProcessText
            id={item.id}
            text={text}
            isStreaming={item.streaming}
            automatic={item.isProgress}
          >
            {(shown) => (
              <Foldable
                startOpen={unfolded.get(item.id) ?? (newest || item.streaming)}
                onOpenChange={(open) => unfolded.set(item.id, open)}
              >
                <MemberMarkdown
                  member={member}
                  text={shown}
                  isStreaming={item.streaming}
                  streamingId={item.id}
                />
              </Foldable>
            )}
          </ProcessText>
        </ChatBubble>
      )}
      {item.peerQuote === undefined ? null : <QuotedMessage quote={item.peerQuote} />}
      <Attachments member={member} attachments={item.attachments} />
    </MemberRow>
  );
}

function Plan({
  item,
  member,
  newest,
}: {
  item: ItemOf<"plan">;
  member: GroupChatMember;
  newest: boolean;
}) {
  const { unfolded, operable, carryOutPlan } = useCommands();
  const answerable =
    operable.includes(member) &&
    item.unanswered &&
    member.thread.interactionMode === "plan" &&
    !isMemberRunning(member);
  return (
    <MemberRow member={member}>
      <ChatBubble>
        <p className="kupa-label mb-1 flex items-center gap-1.5 text-muted-foreground">
          <ListChecksIcon aria-hidden className="size-3.5" />
          <T>Proposed plan</T>
        </p>
        <Foldable
          startOpen={unfolded.get(item.id) ?? newest}
          onOpenChange={(open) => unfolded.set(item.id, open)}
        >
          <MemberMarkdown member={member} text={item.markdown} />
        </Foldable>
        {answerable ? (
          <PlanAnswer onCarryOut={() => void carryOutPlan(member, item.planId)} />
        ) : null}
      </ChatBubble>
    </MemberRow>
  );
}

/** What the member asked and what its server took as the answer, wherever it was given. */
function Answers({ item, member }: { item: ItemOf<"answers">; member: GroupChatMember }) {
  const gt = useGT();
  const { entries } = getQuestionAnswerHistory(item.answer, item.questions, useMessages());
  return (
    <MemberRow member={member}>
      <ChatBubble>
        <p className="kupa-label mb-1 flex items-center gap-1.5 text-muted-foreground">
          <MessageCircleQuestionMarkIcon aria-hidden className="size-3.5" />
          <T>Question, answered</T>
        </p>
        <dl className="flex flex-col gap-2">
          {entries.map((entry) => (
            <div key={entry.id}>
              <dt className="text-muted-foreground">
                <MemberMarkdown member={member} text={entry.question ?? ""} />
              </dt>
              <dd className="whitespace-pre-wrap">
                {entry.text || (entry.attachments.length === 0 ? gt`Empty answer` : null)}
                {entry.attachments.map((file) => (
                  <span key={file.id} className="kupa-label block text-muted-foreground">
                    {file.name}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </ChatBubble>
    </MemberRow>
  );
}

function Page({ item, member }: { item: ItemOf<"page">; member: GroupChatMember }) {
  return (
    <MemberRow member={member}>
      <ChatBubble wide>
        <HtmlRenderFrame
          environmentId={member.threadRef.environmentId}
          htmlRender={item.page}
          threadRef={member.threadRef}
        />
      </ChatBubble>
    </MemberRow>
  );
}

/** The steps as the member's own chat shows them: thoughts, commands, output, diffs, errors. */
function Steps({ item, member }: { item: ItemOf<"activity">; member: GroupChatMember }) {
  const { expandImages, openAttachment, steps } = useCommands();
  const { row, activity } = useStepRows(member, {
    view: steps,
    onImageExpand: expandImages,
    onFileOpen: (attachment) => openAttachment(member, attachment),
  });
  return (
    <TimelineRowCtx value={row}>
      <TimelineRowActivityCtx value={activity}>
        <WorkGroupSection
          anchorKey={item.id}
          groupedEntries={[...item.entries]}
          isExpandedToolGroup
        />
      </TimelineRowActivityCtx>
    </TimelineRowCtx>
  );
}

function Activity({ item, member }: { item: ItemOf<"activity">; member: GroupChatMember }) {
  const gt = useGT();
  const m = useMessages();
  const { unfolded } = useCommands();
  const { entries } = item;
  // The step a request is about says more than the request. Steps that ended only count: their
  // words are one click away, and a thought is often long and in another language.
  const current = entries.findLast(
    ({ itemType, toolLifecycleStatus }) =>
      toolLifecycleStatus === "inProgress" && itemType !== "approval_request",
  );
  const failed = entries.filter(
    (entry) => entry.tone === "error" || workEntryDisplayIndicatesToolFailure(entry),
  ).length;
  const folder = useMemberFolders()(member);
  return (
    <Collapsible
      defaultOpen={unfolded.get(item.id) ?? false}
      onOpenChange={(open) => unfolded.set(item.id, open)}
      className="ms-12 me-4 min-w-0 sm:me-12"
    >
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
        {current === undefined ? null : (
          <span className="max-w-80 min-w-0 truncate">
            {current.itemType === "reasoning"
              ? gt`Thinking`
              : workEntryDisplayLabel(current, folder, m)}
          </span>
        )}
        {failed > 0 ? (
          <span className="shrink-0 text-destructive">{gt`${{ count: failed }} failed`}</span>
        ) : null}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="mt-1.5 max-w-[min(100%,46rem)]">
          <Steps item={item} member={member} />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function OpenThread({ member, children }: { member: GroupChatMember; children: ReactNode }) {
  return (
    <Button
      size="xs"
      variant="link"
      render={
        <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(member.threadRef)} />
      }
    >
      {children}
    </Button>
  );
}

/** What a message answers, small and under it. A click goes back to the original. */
function QuotedMessage({ quote }: { quote: Quote }) {
  const gt = useGT();
  const { reveal, lookingFor, withdrawn } = useCommands();
  const gone = withdrawn(quote.itemId);
  if (gone !== null) {
    return (
      <p className="kupa-label max-w-[min(100%,46rem)] rounded-md bg-secondary px-2.5 py-1.5 text-muted-foreground">
        {gone === "recalled" ? (
          <T>The quoted message was recalled</T>
        ) : (
          <T>The quoted message is hidden on this device</T>
        )}
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={() => reveal(quote.itemId)}
      className="kupa-label max-w-[min(100%,46rem)] cursor-pointer rounded-md bg-secondary px-2.5 py-1.5 text-start text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="line-clamp-2 wrap-anywhere" dir="auto">
        {quotesUser(quote) ? gt`User` : quote.author}: {markdownPlainText(quote.text)}
      </span>
      {lookingFor === quote.itemId ? (
        <span role="status" className="mt-1 flex items-center gap-1.5">
          <Spinner size="sm" />
          <T>Looking for the original…</T>
        </span>
      ) : null}
    </button>
  );
}

function DeliveryStatus({ item, members }: { item: ItemOf<"message">; members: Members }) {
  const gt = useGT();
  const nameList = useNameList();
  const { retry, rewrite } = useCommands();
  const nameOf = (key: GroupMemberKey) => members.get(key)?.name ?? gt`a former member`;
  const names = (keys: ReadonlyArray<GroupMemberKey>) => nameList(keys.map(nameOf));
  const queued = item.deliveries.filter(({ state }) => state === "queued");
  const held = item.deliveries.filter(({ state }) => state === "held");
  const failed = item.outgoing.filter(isUndelivered);
  const reason = failed.find(({ error }) => error !== null)?.error ?? undefined;
  const sending = item.outgoing.some(({ state }) => state === "sending");
  const reached = [...item.deliveries, ...item.outgoing].map(({ memberKey }) => memberKey);
  return (
    <>
      {item.moreCopies !== true && reached.length > 0 && reached.length < members.size ? (
        <span className="kupa-meta text-muted-foreground">{gt`To ${{ names: names(reached) }}`}</span>
      ) : null}
      {queued.length > 0 ? (
        <span className="kupa-meta text-muted-foreground">
          {gt`Queued for ${{ names: names(queued.map(({ memberKey }) => memberKey)) }}`}
        </span>
      ) : null}
      {held.length > 0 ? (
        <span className="kupa-meta text-warning-foreground">
          {gt`Paused for ${{ names: names(held.map(({ memberKey }) => memberKey)) }}`}
        </span>
      ) : null}
      {item.recalledFrom.length > 0 ? (
        <span className="kupa-meta text-muted-foreground">
          {gt`Recalled from ${{ names: names(item.recalledFrom) }}`}
        </span>
      ) : null}
      {sending ? (
        <span
          role="status"
          className="kupa-meta inline-flex items-center gap-1 text-muted-foreground"
        >
          <Spinner size="sm" />
          <T>Sending…</T>
        </span>
      ) : null}
      {failed.length > 0 ? (
        <div className="kupa-label flex max-w-full flex-wrap items-center justify-end gap-x-2 text-destructive-foreground">
          <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">
            {gt`Not delivered to ${{ names: names(failed.map(({ memberKey }) => memberKey)) }}`}
            {item.imagesLost
              ? ` (${gt`its images were too large to keep after a restart`})`
              : reason === undefined
                ? null
                : ` (${reason})`}
          </span>
          {item.imagesLost ? (
            <Button size="xs" variant="outline" onClick={() => rewrite(item)}>
              <PencilIcon />
              <T>Edit again</T>
            </Button>
          ) : (
            <Button size="xs" variant="outline" onClick={() => retry(item.id)}>
              <RotateCwIcon />
              <T>Send again</T>
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
}

const HANDOFF_ICON: Record<HandoffStage, { Icon: LucideIcon; tone: string }> = {
  received: { Icon: CheckIcon, tone: "" },
  working: { Icon: CircleDotIcon, tone: "text-info-foreground" },
  waiting: { Icon: CircleAlertIcon, tone: "text-warning-foreground" },
  done: { Icon: CheckCheckIcon, tone: "text-success-foreground" },
  unfinished: { Icon: CircleAlertIcon, tone: "text-destructive-foreground" },
};

function HandoffProgress({
  delivery,
  member,
}: {
  delivery: GroupMessageDelivery;
  member: GroupChatMember;
}) {
  const gt = useGT();
  const stage = useHandoffStage(member, delivery.runId);
  const { Icon, tone } = HANDOFF_ICON[stage];
  const { name } = member;
  const text = {
    received: gt`${{ name }} received it`,
    working: gt`${{ name }} is working on it`,
    waiting: gt`${{ name }} is waiting for you`,
    done: gt`${{ name }} finished it`,
    unfinished: gt`${{ name }} did not finish it`,
  }[stage];
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Icon aria-hidden className={cn("size-3 shrink-0", tone)} />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}

/** Under a message one member sent others: who has it, and how far each of them is. */
function HandoffStatus({ item, members }: { item: ItemOf<"message">; members: Members }) {
  const gt = useGT();
  return (
    <div className="kupa-meta flex max-w-full flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground">
      {item.deliveries.map((delivery) => {
        const member = members.get(delivery.memberKey);
        if (member === undefined) return null;
        const { name } = member;
        return delivery.state === "delivered" ? (
          <HandoffProgress key={delivery.memberKey} delivery={delivery} member={member} />
        ) : (
          <span
            key={delivery.memberKey}
            className={delivery.state === "held" ? "text-warning-foreground" : undefined}
          >
            {delivery.state === "held"
              ? gt`Paused for ${{ names: name }}`
              : gt`Queued for ${{ names: name }}`}
          </span>
        );
      })}
    </div>
  );
}

/** The words with each note in its place, which opens to what it says. */
function NotedText({
  text,
  notes,
  member,
}: {
  text: string;
  notes: ItemOf<"message">["notes"];
  member: GroupChatMember;
}) {
  const { expandImages, openAttachment, steps } = useCommands();
  const open = (attachment: ChatAttachment) => openAttachment(member, attachment);
  const { row, activity } = useStepRows(member, {
    view: steps,
    onImageExpand: expandImages,
    onFileOpen: open,
  });
  return (
    <TimelineRowCtx value={row}>
      <TimelineRowActivityCtx value={activity}>
        {splitNotes(text).map((piece) =>
          typeof piece === "string" ? (
            piece
          ) : (
            <UserMessageContextReferenceChip
              key={piece.start}
              reference={piece}
              record={asKnownContextRecord(
                notes.find(({ contextId }) => contextId === piece.contextId),
              )}
              annotationImage={null}
              attachment={null}
              onExpandImage={open}
              onExpandVideo={open}
              onOpenFile={open}
            />
          ),
        )}
      </TimelineRowActivityCtx>
    </TimelineRowCtx>
  );
}

function Message({
  item,
  members,
  newest,
}: {
  item: ItemOf<"message">;
  members: Members;
  newest: boolean;
}) {
  const { quote, text } = quoteOf(item);
  const recipient = members.get(item.deliveries[0]?.memberKey ?? "");
  const gt = useGT();
  const own = item.sender.kind === "you";
  const { requirementOf, openRequirements, unfolded } = useCommands();
  const requirement = requirementOf(item.id);
  const review = own ? splitPeerReviewDisplay(text) : null;
  const shown = review?.task ?? text;
  const content = (
    <>
      {shown === "" ? null : (
        <ChatBubble own={own}>
          <Foldable
            startOpen={unfolded.get(item.id) ?? newest}
            onOpenChange={(open) => unfolded.set(item.id, open)}
          >
            <div className="whitespace-pre-wrap" dir={textDirection(plainNotes(shown))}>
              {recipient === undefined || item.notes.length === 0 ? (
                plainNotes(shown)
              ) : (
                <NotedText text={shown} notes={item.notes} member={recipient} />
              )}
            </div>
          </Foldable>
          {review === null ? null : (
            <details className="kupa-label mt-2 opacity-90">
              <summary className="cursor-pointer font-medium">
                <T>Peer review</T>
              </summary>
              <p className="mt-1 whitespace-pre-wrap" dir={textDirection(review.instructions)}>
                {review.instructions}
              </p>
            </details>
          )}
        </ChatBubble>
      )}
      {quote === null ? null : <QuotedMessage quote={quote} />}
      {recipient === undefined ? null : (
        <Attachments own member={recipient} attachments={item.attachments} />
      )}
      {item.localImages.length === 0 ? null : (
        <div className="flex max-w-full flex-wrap justify-end gap-2 opacity-70">
          {item.localImages.map((image) => (
            <img
              key={image.dataUrl}
              src={image.dataUrl}
              alt={image.name}
              className="max-h-60 max-w-full rounded-md object-contain"
            />
          ))}
        </div>
      )}
      {own ? (
        <DeliveryStatus item={item} members={members} />
      ) : (
        <HandoffStatus item={item} members={members} />
      )}
      {requirement === undefined ? null : (
        <RequirementTag requirement={requirement} onOpen={openRequirements} />
      )}
    </>
  );
  if (own) {
    return (
      <div className="group/message flex items-start justify-end gap-3 ps-4 sm:ps-12">
        <div className="flex min-w-0 flex-1 items-start justify-end gap-1">
          <MoreButton />
          <div className="flex min-w-0 flex-col items-end gap-1.5">{content}</div>
        </div>
        <OwnAvatar beside="message" />
      </div>
    );
  }
  const sender = item.sender.kind === "member" ? members.get(item.sender.memberKey) : undefined;
  if (sender !== undefined) return <MemberRow member={sender}>{content}</MemberRow>;
  const app = item.sender.kind === "app" ? item.sender.name : null;
  const Icon = app === null ? BotIcon : PlugIcon;
  return (
    <SenderRow
      avatar={
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center kupa-corner bg-(--group-avatar)"
        >
          <Icon className="size-5 text-muted-foreground" />
        </span>
      }
      name={
        app === null ? (
          <T context="sender of a message no person wrote">Automation</T>
        ) : (
          gt({ context: "sender of a message from another program" })`${{ app }} · outside app`
        )
      }
    >
      {content}
    </SenderRow>
  );
}

function CompactionNotice({
  notice,
  name,
}: {
  notice: Extract<SessionNotice, { type: "compaction" }>;
  name: string;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { running, summary, tokensBefore, tokensAfter } = notice;
  const count = (tokens: number) =>
    new Intl.NumberFormat(locale, { notation: "compact" }).format(tokens);
  const label = running
    ? gt`${{ name }} is compacting its context…`
    : tokensBefore !== null && tokensAfter !== null
      ? gt`${{ name }} compacted its context: ${{ before: count(tokensBefore) }} → ${{ after: count(tokensAfter) }} tokens`
      : gt`${{ name }} compacted its context`;
  const line = (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <FoldVerticalIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </span>
  );
  if (summary === null) return line;
  return (
    <details className="min-w-0 max-w-[min(100%,46rem)]">
      <summary className="cursor-pointer list-none text-center hover:text-foreground">
        {line}
      </summary>
      <p className="mt-2 max-h-72 overflow-y-auto rounded-md bg-card p-3 text-start whitespace-pre-wrap wrap-anywhere text-card-foreground">
        {summary}
      </p>
    </details>
  );
}

/** What only the agent's own settings can put right. */
const SETTINGS_HELP: ReadonlySet<FailureKind> = new Set([
  "unsent",
  "start",
  "sign-in",
  "unanswered",
]);

function Notice({ item, member }: { item: ItemOf<"notice">; member: GroupChatMember }) {
  const { notice, runId } = item;
  const gt = useGT();
  const { continueRun, openMember } = useCommands();
  const again =
    runId === null ? null : <ContinueRun member={member} runId={runId} onContinue={continueRun} />;
  if (notice.type === "error") {
    return (
      <div className="ms-12 me-4 max-w-[46rem] sm:me-12">
        <FailureNotice
          kind={notice.failure}
          name={member.name}
          detail={notice.message}
          actions={
            <>
              {again}
              {SETTINGS_HELP.has(notice.failure) ? <AgentSettingsLink member={member} /> : null}
              {notice.failure === "limit" ? (
                <Button size="xs" variant="outline" render={<Link to="/usage" />}>
                  <T>View usage</T>
                </Button>
              ) : null}
              {notice.failure === "permission" ? (
                <Button size="xs" variant="outline" onClick={() => openMember(member.key)}>
                  <T>Check permissions</T>
                </Button>
              ) : null}
            </>
          }
        />
      </div>
    );
  }
  return (
    <div className="kupa-label flex max-w-full justify-center self-center px-4 text-muted-foreground">
      {notice.type === "compaction" ? (
        <CompactionNotice notice={notice} name={member.name} />
      ) : notice.type === "system" ? (
        <span className="min-w-0 wrap-anywhere">
          {member.name} · {notice.text}
        </span>
      ) : (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <CircleStopIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{gt`${{ name: member.name }} was stopped`}</span>
          {again}
        </span>
      )}
    </div>
  );
}

function Recalled({ item }: { item: ItemOf<"recalled"> }) {
  const { reedit } = useCommands();
  return (
    <p className="kupa-label flex items-center gap-1 self-center text-muted-foreground">
      <T>You recalled a message</T>
      <Button size="xs" variant="link" onClick={() => reedit(item)}>
        <T>Edit again</T>
      </Button>
    </p>
  );
}

function NativeEntry({ item, member }: { item: ItemOf<"native">; member: GroupChatMember }) {
  const m = useMessages();
  return (
    <div className="kupa-label ms-12 flex min-w-0 flex-wrap items-center gap-x-2 text-muted-foreground">
      <span className="min-w-0 truncate">
        {member.name}: {m(NATIVE_LABEL[item.entryKind])}
      </span>
      <OpenThread member={member}>
        <T>Open chat</T>
      </OpenThread>
    </div>
  );
}

function Row({
  item,
  members,
  newest,
}: {
  item: GroupTimelineItem;
  members: Members;
  newest: boolean;
}) {
  if (item.kind === "message") return <Message item={item} members={members} newest={newest} />;
  if (item.kind === "recalled") return <Recalled item={item} />;
  const member = members.get(item.memberKey);
  if (member === undefined) return null;
  switch (item.kind) {
    case "reply":
      return <Reply item={item} member={member} newest={newest} />;
    case "plan":
      return <Plan item={item} member={member} newest={newest} />;
    case "answers":
      return <Answers item={item} member={member} />;
    case "page":
      return <Page item={item} member={member} />;
    case "activity":
      return <Activity item={item} member={member} />;
    case "notice":
      return <Notice item={item} member={member} />;
    case "native":
      return <NativeEntry item={item} member={member} />;
  }
}

/** Longer ago than this, the row is history being drawn rather than a message coming in. */
const ARRIVAL_MS = 3000;

/**
 * One row, drawn only while it is near the window. Further away an empty box of the same height
 * stands in, so a history of thousands of messages scrolls and updates like a short one.
 */
function TimelineRow({
  id,
  at,
  live,
  startDrawn,
  scrollerRef,
  observeNearby,
  flashing,
  onFlashed,
  children,
}: {
  id: string;
  at: string;
  /** Its height still changes, so no box can stand in for it. */
  live: boolean;
  startDrawn: boolean;
  scrollerRef: RefObject<HTMLElement | null>;
  observeNearby: ObserveNearby;
  flashing: boolean;
  onFlashed: () => void;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [arriving, setArriving] = useState(() => Date.now() - Date.parse(at) < ARRIVAL_MS);
  /** The height of the box, or null while the row is drawn. */
  const [boxHeight, setBoxHeight] = useState(startDrawn ? null : ROW_GUESS_PX);
  const onNearby = useEffectEvent((near: boolean, height: number) => {
    // Hidden behind a full-size workbench it has no height, and its row must stay as it was.
    if (height === 0) return;
    if (near) setBoxHeight(null);
    else if (!live && rowRef.current !== null && !isInUse(rowRef.current)) setBoxHeight(height);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the browser knows which rows are near the window
  useEffect(() => {
    const row = rowRef.current;
    if (row === null) return;
    return observeNearby(row, scrollerRef.current, (near, height) => onNearby(near, height));
  }, [observeNearby, scrollerRef]);
  return (
    <div
      ref={rowRef}
      data-item-id={id}
      style={boxHeight === null ? undefined : { height: boxHeight }}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        setArriving(false);
        onFlashed();
      }}
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-lg",
        flashing ? "kupa-flash" : arriving && "kupa-arrive",
      )}
    >
      {boxHeight === null ? children : null}
    </div>
  );
}

// Compared one by one: the id of a member's message holds a NUL, which no selector can match.
const rowsOf = (scroller: Element) => [...scroller.querySelectorAll("[data-item-id]")];
const findRow = (scroller: Element, itemId: string) =>
  rowsOf(scroller).find((row) => row.getAttribute("data-item-id") === itemId);
const topWithin = (scroller: Element, row: Element) =>
  row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

export function GroupTimeline({
  ref,
  group,
  timeline,
  commands,
  onLoadEarlier,
  onLoadBackTo,
  onOpenMember,
  onOpenAttachment,
  onRetry,
  onContinueRun,
  operable,
  onCarryOutPlan,
  onReedit,
  requirements,
  onOpenRequirements,
}: {
  ref: Ref<TimelineHandle>;
  group: GroupChat;
  timeline: ReturnType<typeof useGroupTimeline>;
  commands: MessageCommands;
  onLoadEarlier: () => void;
  onLoadBackTo: (itemId: string, signal: AbortSignal) => Promise<LoadBackResult>;
  onOpenMember: (key: GroupMemberKey) => void;
  onOpenAttachment: (member: GroupChatMember, attachment: ChatAttachment) => void;
  onRetry: (messageId: string) => void;
  onContinueRun: GroupChatController["continueRun"];
  operable: ReadonlyArray<GroupChatMember>;
  onCarryOutPlan: GroupChatController["carryOutPlan"];
  onReedit: (message: Pick<ItemOf<"recalled">, "text" | "quote" | "notes">) => void;
  requirements: ReadonlyArray<Requirement>;
  onOpenRequirements: () => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [observeNearby] = useState(createNearbyObserver);
  const [view] = useState(() => timelineView(group.id));
  /** Where the user was reading last time, until the chat is back there. */
  const [returnTo, setReturnTo] = useState(view.place);
  const [limit, setLimit] = useState(returnTo?.limit ?? PAGE);
  const [flashing, setFlashing] = useState<string | null>(null);
  /** What to jump to, once its row is on the page. */
  const [sought, setSought] = useState<string | null>(null);
  const [lookingFor, setLookingFor] = useState<string | null>(null);
  const lookup = useRef<AbortController | null>(null);
  const furtherToast = useRef<string | null>(null);
  // The last item seen before the user scrolled away from the end; null while they are there.
  const [leftAt, setLeftAt] = useState<string | null>(returnTo?.leftAt ?? null);
  const [expanded, setExpanded] = useState<ExpandedImagePreview | null>(null);
  const members = new Map(group.members.map((member) => [member.key, member]));
  const { items, hiddenIds, loading, earlierMembers, unavailableMembers } = timeline;
  const recalledIds = new Set(items.flatMap((item) => (item.kind === "recalled" ? [item.id] : [])));
  const soughtIndex = sought === null ? -1 : items.findIndex((item) => item.id === sought);
  const arrivedId = soughtIndex < 0 ? null : sought;
  // The row may be further back than what is drawn, and it can only be scrolled to once it is.
  const drawn = soughtIndex < 0 ? limit : Math.max(limit, items.length - soughtIndex + 10);
  const shown = items.slice(-drawn);
  const lastId = items.at(-1)?.id ?? null;
  const newestReplyId = items.findLast(isMessageLike)?.id;
  const wantedId = returnTo?.itemId ?? sought ?? flashing;
  const wantedIndex = shown.findIndex((item) => item.id === wantedId);
  const leftIndex = leftAt === null ? -1 : items.findIndex((item) => item.id === leftAt);
  const missed = leftIndex < 0 ? 0 : items.slice(leftIndex + 1).filter(isMessageLike).length;
  const menu = useMessageActions({ items, members, commands });

  const dropLookup = () => {
    lookup.current?.abort();
    if (furtherToast.current !== null) toastManager.close(furtherToast.current);
    furtherToast.current = null;
  };
  const stopLooking = () => {
    dropLookup();
    setLookingFor(null);
    setSought(null);
  };
  const toLatest = () => {
    stopLooking();
    scrollerRef.current?.scrollTo({ top: 0 });
    setLeftAt(null);
  };
  const lookFor = async (itemId: string) => {
    const search = new AbortController();
    lookup.current = search;
    setLookingFor(itemId);
    const result = await onLoadBackTo(itemId, search.signal);
    if (search.signal.aborted) return;
    setLookingFor(null);
    if (result === "found") return;
    setSought(null);
    if (result === "failed") return;
    if (result === "unread") {
      toastManager.add({
        type: "info",
        title: gt`The original message cannot be loaded right now`,
        description: gt`Not all of this group's history could be read. Try again once every member is connected.`,
      });
      return;
    }
    if (result === "absent") {
      toastManager.add({
        type: "info",
        title: gt`The original message is not here`,
        description:
          holdersOf(itemId, group.members).length === 0
            ? gt`It belongs to a member who is no longer in this group.`
            : gt`It is not in the history of this group any more.`,
      });
      return;
    }
    furtherToast.current = toastManager.add(
      stackedThreadToast({
        type: "info",
        title: gt`The original message is further back`,
        description: gt`It is not in the messages loaded so far.`,
        actionProps: { children: gt`Keep looking`, onClick: () => reveal(itemId) },
        actionVariant: "outline",
      }),
    );
  };
  const reveal = (itemId: string) => {
    stopLooking();
    setSought(itemId);
    if (!items.some(({ id }) => id === itemId)) void lookFor(itemId);
  };
  useImperativeHandle(ref, () => ({ toLatest, reveal }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the row can only be scrolled to once it is drawn
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (arrivedId === null || scroller === null) return;
    const row = findRow(scroller, arrivedId);
    if (row === undefined) return;
    // The middle of a report longer than the window says nothing about which message it is.
    row.scrollIntoView({ block: row.clientHeight > scroller.clientHeight ? "start" : "center" });
    setLimit(drawn);
    setFlashing(arrivedId);
    setLeftAt(lastId);
    setSought(null);
  }, [arrivedId, drawn, lastId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the row can only be scrolled to once it is drawn
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (returnTo === null || scroller === null || wantedIndex < 0) return;
    const row = findRow(scroller, returnTo.itemId);
    if (row === undefined) return;
    scroller.scrollTop += topWithin(scroller, row) - returnTo.offset;
    setReturnTo(null);
  }, [returnTo, wantedIndex]);
  const onLeave = useEffectEvent(() => {
    const scroller = scrollerRef.current;
    const top =
      leftAt === null || scroller === null
        ? undefined
        : rowsOf(scroller).find((row) => topWithin(scroller, row) + row.clientHeight > 0);
    const itemId = top?.getAttribute("data-item-id");
    leaveTimeline(
      group.id,
      leftAt === null || !scroller || !top || !itemId
        ? null
        : { itemId, offset: topWithin(scroller, top), limit, leftAt },
    );
    dropLookup();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads where the rows are while they are still on the page
  useLayoutEffect(
    () => () => {
      onLeave();
    },
    [],
  );

  return (
    <CommandsContext
      value={{
        openMember: onOpenMember,
        reveal,
        lookingFor,
        expandImages: setExpanded,
        retry: onRetry,
        continueRun: onContinueRun,
        operable,
        carryOutPlan: onCarryOutPlan,
        reedit: onReedit,
        rewrite: commands.rewrite,
        withdrawn: (itemId) =>
          recalledIds.has(`recalled:${itemId}`)
            ? "recalled"
            : hiddenIds.has(itemId)
              ? "hidden"
              : null,
        openAttachment: onOpenAttachment,
        requirementOf: (itemId) => requirements.find(({ id }) => id === itemId),
        openRequirements: onOpenRequirements,
        unfolded: view.unfolded,
        steps: view.steps,
      }}
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ContextMenuRegion actions={menu.actions} onTarget={menu.target}>
          {/* Reversed, so the browser itself keeps the newest message in view as replies grow. */}
          <div
            ref={scrollerRef}
            onScroll={(event) => {
              const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
              const fromEnd = -scrollTop;
              if (fromEnd < NEAR_EDGE_PX) setLeftAt(null);
              else if (leftAt === null) setLeftAt(lastId);
              if (scrollHeight - clientHeight - fromEnd < NEAR_PX && limit < items.length) {
                setLimit(limit + PAGE);
              }
            }}
            className="flex min-h-0 flex-1 flex-col-reverse overflow-x-hidden overflow-y-auto scrollbar-gutter-stable"
          >
            <div
              role="log"
              aria-label={gt`Group messages`}
              className="mb-auto flex w-full min-w-0 flex-col gap-4 px-3 py-4 sm:px-5"
            >
              {limit >= items.length && earlierMembers.length > 0 ? (
                <div className="self-center">
                  <Button size="xs" variant="ghost-muted" onClick={onLoadEarlier}>
                    <T>Load earlier messages</T>
                  </Button>
                </div>
              ) : null}
              {unavailableMembers.length > 0 ? (
                <p role="alert" className="kupa-label self-center text-warning-foreground">
                  <T>
                    Could not load messages from{" "}
                    <Var>{nameList(unavailableMembers.map((member) => member.name))}</Var>
                  </T>
                </p>
              ) : null}
              {loading ? (
                <p
                  role="status"
                  className="kupa-label flex items-center gap-2 self-center text-muted-foreground"
                >
                  <Spinner size="sm" />
                  <T>Loading messages…</T>
                </p>
              ) : null}
              {items.length === 0 && !loading ? (
                <p className="kupa-body self-center py-12 text-muted-foreground">
                  <T>Say something to start the group.</T>
                </p>
              ) : null}
              {shown.map((item, index) => {
                const previous = shown[index - 1];
                const showTime =
                  previous === undefined ||
                  Date.parse(item.createdAt) - Date.parse(previous.createdAt) > TIME_GAP_MS;
                return (
                  <TimelineRow
                    key={item.id}
                    id={item.id}
                    at={item.createdAt}
                    live={item.id === newestReplyId || (item.kind === "reply" && item.streaming)}
                    startDrawn={
                      shown.length - index <= PAGE ||
                      (wantedIndex >= 0 && Math.abs(index - wantedIndex) <= AROUND)
                    }
                    scrollerRef={scrollerRef}
                    observeNearby={observeNearby}
                    flashing={flashing === item.id}
                    onFlashed={() => setFlashing(null)}
                  >
                    {showTime ? <TimeLabel at={item.createdAt} /> : null}
                    <Row item={item} members={members} newest={item.id === newestReplyId} />
                  </TimelineRow>
                );
              })}
            </div>
          </div>
        </ContextMenuRegion>
        {leftAt === null ? null : (
          <div className="absolute end-5 bottom-3 z-10">
            <SharedTooltipTrigger
              render={
                <Button
                  size={missed > 0 ? "sm-pill" : "icon-sm-pill"}
                  variant="outline"
                  aria-label={gt`Go to the latest message`}
                  onClick={toLatest}
                />
              }
              label={gt`Go to the latest message`}
              side="left"
            >
              <ArrowDownIcon />
              {missed > 0
                ? gt`${plural(
                    { count: missed },
                    {
                      one: part`${{ count: missed }} new message`,
                      other: part`${{ count: missed }} new messages`,
                    },
                  )}`
                : null}
            </SharedTooltipTrigger>
          </div>
        )}
      </div>
      {expanded === null ? null : (
        <ExpandedImageDialog preview={expanded} onClose={() => setExpanded(null)} />
      )}
    </CommandsContext>
  );
}
