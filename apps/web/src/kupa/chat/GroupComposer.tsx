import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { AtSignIcon, ImageIcon, SendHorizontalIcon, SquareIcon, XIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { readFileAsDataUrl } from "~/lib/imageCompression";
import { cn, randomUUID } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { GroupMemberAvatar } from "../design/Avatar";
import { type ComposerDraft, EMPTY_DRAFT } from "../gateway/chatStore";
import { useSendPreferences } from "../gateway/useSendPreferences";
import { buildPeerReviewPrompt, canPeerReview } from "../model/peerReview";
import { withQuote } from "../model/quote";
import {
  activeMentionQuery,
  EVERYONE_MENTION,
  insertMention,
  resolveRecipients,
} from "../model/rooms";
import type { GroupChatMember, GroupMessageDraft, WhileWorking } from "../model/types";

export interface ComposerHandle {
  readonly focus: () => void;
  /** Adds an @mention at the end of the text. */
  readonly mention: (name: string) => void;
}

const otherWay: Record<WhileWorking, WhileWorking> = { steer: "queue", queue: "steer" };

export function GroupComposer({
  ref,
  members,
  operable,
  draft,
  onDraftChange,
  onSend,
  onStop,
}: {
  ref: Ref<ComposerHandle>;
  members: ReadonlyArray<GroupChatMember>;
  /** The members this connection may send to. */
  operable: ReadonlyArray<GroupChatMember>;
  draft: ComposerDraft;
  onDraftChange: (update: (draft: ComposerDraft) => ComposerDraft) => void;
  onSend: (message: Omit<GroupMessageDraft, "groupId" | "uncheckedQuoteFor">) => void;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
}) {
  const gt = useGT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  // The "@" whose suggestions Escape closed, until another mention starts.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  /** Set for the next message only, against the choice in Settings. */
  const [opposite, setOpposite] = useState(false);
  const { text, images, quote } = draft;
  const preferences = useSendPreferences(text);
  const whileWorking = opposite ? otherWay[preferences.whileWorking] : preferences.whileWorking;

  const canOperate = operable.length > 0;
  const recipients = resolveRecipients(text, members);
  const offline = recipients.members.filter((member) => member.status === "offline");
  const viewOnly = recipients.members.filter(
    (member) => member.status !== "offline" && !operable.includes(member),
  );
  const reachable = recipients.members.filter(
    (member) => !offline.includes(member) && !viewOnly.includes(member),
  );
  const peerReviewReady = offline.length + viewOnly.length === 0 && canPeerReview(reachable);
  const working = operable.filter(
    ({ status }) => status === "working" || status === "needs-approval" || status === "needs-input",
  );
  const reachesWorking = reachable.some((member) => working.includes(member));
  const tooLong = withQuote(quote, text).length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
  const canSend =
    canOperate &&
    reachable.length > 0 &&
    (text.trim() !== "" || images.length > 0) &&
    !tooLong &&
    (!draft.peerReview || (peerReviewReady && text.trim() !== ""));

  const mention = activeMentionQuery(text, caret);
  const everyoneLabel = gt`Everyone`;
  const suggestions =
    mention === null || mention.start === dismissedAt
      ? []
      : [
          { key: EVERYONE_MENTION, name: EVERYONE_MENTION, label: everyoneLabel, member: null },
          ...members.map((member) => ({
            key: member.key,
            name: member.name,
            label: member.name,
            member,
          })),
        ].filter(({ name, label }) => {
          const query = mention.query.toLowerCase();
          return name.toLowerCase().includes(query) || label.toLowerCase().includes(query);
        });
  const active = Math.min(picked, suggestions.length - 1);

  const placeMention = (name: string, start: number, end: number) => {
    const next = insertMention(text, start, end, name);
    onDraftChange((current) => ({ ...current, text: next.text }));
    setCaret(next.caret);
    setPicked(0);
    // The value lands with the next render, and the caret can only be set after it.
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const addImages = async (files: ReadonlyArray<File>) => {
    const accepted = files.filter(
      (file) =>
        isProviderSendTurnSupportedImageMimeType(file.type) &&
        file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
    );
    if (accepted.length < files.length) {
      toastManager.add({
        type: "error",
        title: gt`Some files were not added`,
        description: gt`Group messages take PNG, JPEG, GIF, and WebP images up to 10 MB. Attach other files in a member's original thread.`,
      });
    }
    const read = await Promise.allSettled(accepted.map(readFileAsDataUrl));
    const added = accepted.flatMap((file, index) => {
      const result = read[index];
      if (result?.status !== "fulfilled") return [];
      return [
        {
          key: randomUUID(),
          file: {
            type: "image" as const,
            name: file.name || "image.png",
            mimeType: file.type,
            sizeBytes: file.size,
            dataUrl: result.value,
          },
        },
      ];
    });
    if (added.length < accepted.length) {
      toastManager.add({ type: "error", title: gt`Could not read an image` });
    }
    onDraftChange((current) => ({ ...current, images: [...current.images, ...added] }));
  };

  useImperativeHandle(ref, () => ({
    focus: () => textareaRef.current?.focus(),
    mention: (name) => placeMention(name, text.length, text.length),
  }));

  const send = (how: WhileWorking = whileWorking) => {
    if (!canSend) return;
    const said = withQuote(quote, text.trim());
    const outgoing = draft.peerReview ? buildPeerReviewPrompt(said, reachable, randomUUID()) : said;
    if (outgoing === null || outgoing.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
      toastManager.add({
        type: "error",
        title: gt`Peer review task is too long or members are not ready`,
      });
      return;
    }
    onSend({
      text: outgoing,
      images: images.map((image) => image.file),
      recipients: reachable,
      whileWorking: how,
    });
    onDraftChange(() => EMPTY_DRAFT);
    setOpposite(false);
    setCaret(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter that confirms an input method's candidate must not send.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (mention !== null && suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setPicked((active + step + suggestions.length) % suggestions.length);
        return;
      }
      const suggestion = suggestions[active];
      if ((event.key === "Enter" || event.key === "Tab") && suggestion !== undefined) {
        event.preventDefault();
        placeMention(suggestion.name, mention.start, caret);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedAt(mention.start);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    const modified = event.ctrlKey || event.metaKey;
    if (preferences.enterBreaksLine && !modified) return;
    event.preventDefault();
    // As in every other chat, the modifier sends the other way when Enter alone already sends.
    send(modified && !preferences.enterBreaksLine ? otherWay[whileWorking] : whileWorking);
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  };

  return (
    <div
      onDragOver={(event) => {
        if (!canOperate || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        const files = [...event.dataTransfer.files];
        if (!canOperate || files.length === 0) return;
        event.preventDefault();
        void addImages(files);
      }}
      className={cn(
        "relative mx-3 mb-3 flex shrink-0 flex-col rounded-lg border bg-card focus-within:border-input sm:mx-4 sm:mb-4",
        dropping && "border-primary bg-accent",
      )}
    >
      {suggestions.length > 0 ? (
        <ul
          role="listbox"
          aria-label={gt`Mention a member`}
          className="absolute bottom-full left-0 z-10 mb-1 max-h-64 w-64 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.key}
              role="option"
              aria-selected={index === active}
              // Keeps the caret in the text while the mention is picked.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (mention !== null) placeMention(suggestion.name, mention.start, caret);
              }}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
                index === active && "bg-accent",
              )}
            >
              {suggestion.member === null ? (
                <AtSignIcon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
              ) : (
                <GroupMemberAvatar member={suggestion.member} size="sm" />
              )}
              <span className="min-w-0 truncate">{suggestion.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {quote === null ? null : (
        <div className="kupa-label mx-3 mt-3 flex items-start gap-2 rounded-md bg-secondary px-2.5 py-1.5 text-muted-foreground">
          <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" dir="auto">
            {quote.author}: {markdownPlainText(quote.text)}
          </span>
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Remove quote`}
            onClick={() => onDraftChange((current) => ({ ...current, quote: null }))}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {images.length > 0 ? (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto px-3 pt-3">
          {images.map(({ key, file }) => (
            <li key={key} className="relative">
              <img
                src={file.dataUrl}
                alt={file.name}
                className="size-16 rounded-md border object-cover"
              />
              <span className="absolute -top-1.5 -right-1.5">
                <Button
                  size="icon-micro"
                  variant="secondary"
                  aria-label={gt`Remove ${{ name: file.name }}`}
                  onClick={() =>
                    onDraftChange((current) => ({
                      ...current,
                      images: current.images.filter((image) => image.key !== key),
                    }))
                  }
                >
                  <XIcon />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {/* Grows with the text and then scrolls, so a long message does not push the chat away. */}
      <div className="pt-1 text-base sm:text-sm [&_textarea]:field-sizing-content [&_textarea]:max-h-52 [&_textarea]:min-h-20 [&_textarea]:resize-none [&_textarea]:leading-6">
        <Textarea
          ref={textareaRef}
          unstyled
          // Where the keyboard goes when the button it pressed disappears, as "Go to the latest" does.
          data-workspace-focus-default
          dir={textDirection(text)}
          aria-label={gt`Message the group`}
          placeholder={
            canOperate
              ? gt`Message the group. Type @ to pick who gets it.`
              : gt`You can read this group but not send to it.`
          }
          value={text}
          disabled={!canOperate}
          onChange={(event) => {
            const { value, selectionStart } = event.target;
            onDraftChange((current) => ({ ...current, text: value }));
            setCaret(selectionStart);
            setPicked(0);
            if (activeMentionQuery(value, selectionStart)?.start !== dismissedAt) {
              setDismissedAt(null);
            }
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
      </div>
      {draft.peerReview ? (
        <p className="kupa-label px-3 pt-1 text-muted-foreground">
          {peerReviewReady
            ? gt`Peer review: each member works independently, sends one native review request to the next member, and keeps approvals enabled.`
            : gt`Select at least two idle members in the same project, and make sure every selected member is online.`}
        </p>
      ) : null}
      {offline.length > 0 ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`Offline, will not get this message: ${{
            names: offline.map((member) => member.name).join(", "),
          }}`}
        </p>
      ) : null}
      {canOperate && viewOnly.length > 0 ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`View only, will not get this message: ${{
            names: viewOnly.map((member) => member.name).join(", "),
          }}`}
        </p>
      ) : null}
      {tooLong ? (
        <p role="alert" className="kupa-label px-3 pt-1 text-destructive-foreground">
          <T>This message is too long to send.</T>
        </p>
      ) : null}
      <div className="@container flex items-center gap-1 p-2">
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Mention a member`} />
                }
              />
            }
            label={gt`Mention a member`}
          >
            <AtSignIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="start" side="top">
            <MenuItem onClick={() => placeMention(EVERYONE_MENTION, caret, caret)}>
              {everyoneLabel}
            </MenuItem>
            {members.map((member) => (
              <MenuItem key={member.key} onClick={() => placeMention(member.name, caret, caret)}>
                {member.name}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Attach images`}
              disabled={!canOperate}
              onClick={() => fileInputRef.current?.click()}
            />
          }
          label={gt`Attach images`}
        >
          <ImageIcon />
        </SharedTooltipTrigger>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={gt`Attach images`}
          accept={PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.join(",")}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            void addImages(files);
          }}
        />
        {/* On a wrapper, so the tooltip also explains the button while it is disabled. */}
        <SharedTooltipTrigger
          render={<span className="inline-flex shrink-0" />}
          label={gt`At least two idle members in the same project. Each sends one native review request after working independently.`}
        >
          <Button
            size="xs"
            variant={draft.peerReview ? "default" : "outline"}
            aria-pressed={draft.peerReview === true}
            disabled={!canOperate || (!peerReviewReady && !draft.peerReview)}
            onClick={() =>
              onDraftChange((current) => ({ ...current, peerReview: !current.peerReview }))
            }
          >
            <T>Peer review</T>
          </Button>
        </SharedTooltipTrigger>
        {reachesWorking ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="xs"
                variant="outline"
                aria-pressed={whileWorking === "queue"}
                onClick={() => setOpposite(!opposite)}
              />
            }
            label={
              whileWorking === "queue"
                ? gt`Members at work read this after their current task. You can recall it until then. Click to have it read right away.`
                : gt`Members at work read this right away when their agent can, so it cannot be recalled. Click to queue it instead.`
            }
          >
            {whileWorking === "queue" ? (
              <T context="a message waits until the member finishes its current task">Queue</T>
            ) : (
              <T context="a message reaches a member in the middle of its task">Read now</T>
            )}
          </SharedTooltipTrigger>
        ) : null}
        <p className="kupa-label min-w-0 flex-1 truncate px-1 text-end text-muted-foreground">
          {recipients.everyone
            ? gt`To everyone`
            : gt`To ${{ names: recipients.members.map((member) => member.name).join(", ") }}`}
        </p>
        {working.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={gt({ context: "stops every group member's current run" })`Stop all`}
            onClick={() => onStop(working)}
          >
            <SquareIcon />
            {/* Beside an open preview the row is narrow, and who gets the message matters more. */}
            <span className="hidden @lg:inline">
              <T context="stops every group member's current run">Stop all</T>
            </span>
          </Button>
        ) : null}
        <Button size="sm" disabled={!canSend} onClick={() => send()}>
          <SendHorizontalIcon />
          <T context="sends the typed message">Send</T>
        </Button>
      </div>
    </div>
  );
}
