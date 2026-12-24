import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { AtSignIcon, ImageIcon, SendHorizontalIcon, SquareIcon, XIcon } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, useRef, useState } from "react";

import { readFileAsDataUrl } from "../../lib/imageCompression";
import { cn, randomUUID } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  activeMentionQuery,
  EVERYONE_MENTION,
  insertMention,
  resolveRecipients,
} from "./groupChat.logic";
import type { GroupChatController, GroupChatMember } from "./groupChat.types";
import { GroupMemberAvatar } from "./GroupMemberAvatar";
import { buildPeerReviewPrompt, canPeerReview } from "./groupPeerReview";

export interface GroupComposerDraft {
  readonly text: string;
  readonly peerReview?: boolean;
  readonly images: ReadonlyArray<{
    readonly key: string;
    readonly file: UploadChatImageAttachment;
  }>;
}

export const EMPTY_GROUP_DRAFT: GroupComposerDraft = { text: "", images: [] };

export function GroupComposer({
  members,
  draft,
  canOperate,
  onDraftChange,
  onSend,
  onStop,
}: {
  members: ReadonlyArray<GroupChatMember>;
  draft: GroupComposerDraft;
  canOperate: boolean;
  onDraftChange: (update: (draft: GroupComposerDraft) => GroupComposerDraft) => void;
  onSend: GroupChatController["send"];
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
}) {
  const gt = useGT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  // The "@" whose suggestions Escape closed, until another mention starts.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const { text, images } = draft;

  const recipients = resolveRecipients(text, members);
  const reachable = recipients.members.filter((member) => member.status !== "offline");
  const offline = recipients.members.filter((member) => member.status === "offline");
  const peerReviewReady = offline.length === 0 && canPeerReview(reachable);
  const working = members.filter(
    ({ status }) => status === "working" || status === "needs-approval" || status === "needs-input",
  );
  const canSend =
    canOperate &&
    !sending &&
    reachable.length > 0 &&
    (text.trim() !== "" || images.length > 0) &&
    text.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS &&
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

  const send = async () => {
    if (!canSend) return;
    const outgoing = draft.peerReview
      ? buildPeerReviewPrompt(text, reachable, randomUUID())
      : text.trim();
    if (outgoing === null || outgoing.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
      toastManager.add({
        type: "error",
        title: gt`Peer review task is too long or members are not ready`,
      });
      return;
    }
    setSending(true);
    const sent = await onSend({
      text: outgoing,
      images: images.map((image) => image.file),
      recipients: reachable,
    });
    setSending(false);
    if (sent) onDraftChange(() => EMPTY_GROUP_DRAFT);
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
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  };

  return (
    <div className="relative mx-3 mb-3 flex shrink-0 flex-col rounded-xl border bg-card focus-within:border-input sm:mx-4 sm:mb-4">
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
      {/* Holds six lines and then scrolls, so a long message does not push the conversation away. */}
      <div className="pt-1 text-base sm:text-sm [&_textarea]:max-h-34">
        <Textarea
          ref={textareaRef}
          unstyled
          rows={6}
          dir={textDirection(text)}
          aria-label={gt`Message the group`}
          placeholder={
            canOperate
              ? gt`Message the group. Type @ to pick who gets it.`
              : gt`You can read this group but not send to it.`
          }
          value={text}
          disabled={!canOperate}
          readOnly={sending}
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
        <p className="px-3 pt-1 text-xs text-muted-foreground">
          {peerReviewReady
            ? gt`Peer review: each member works independently, sends one native review request to the next member, and keeps approvals enabled.`
            : gt`Select at least two idle members in the same project, and make sure every selected member is online.`}
        </p>
      ) : null}
      {offline.length > 0 ? (
        <p className="px-3 pt-1 text-xs text-warning-foreground">
          {gt`Offline, will not get this message: ${{
            names: offline.map((member) => member.name).join(", "),
          }}`}
        </p>
      ) : null}
      {text.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS ? (
        <p role="alert" className="px-3 pt-1 text-xs text-destructive-foreground">
          <T>This message is too long to send.</T>
        </p>
      ) : null}
      <div className="flex items-center gap-1 p-2">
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
            disabled={!canOperate || sending || (!peerReviewReady && !draft.peerReview)}
            onClick={() =>
              onDraftChange((current) => ({ ...current, peerReview: !current.peerReview }))
            }
          >
            <T>Peer review</T>
          </Button>
        </SharedTooltipTrigger>
        <p className="min-w-0 flex-1 truncate px-1 text-end text-xs text-muted-foreground">
          {recipients.everyone
            ? gt`To everyone`
            : gt`To ${{ names: recipients.members.map((member) => member.name).join(", ") }}`}
        </p>
        {working.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!canOperate}
            onClick={() => onStop(working)}
          >
            <SquareIcon />
            <T context="stops every group member's current run">Stop all</T>
          </Button>
        ) : null}
        <Button size="sm" disabled={!canSend} onClick={() => void send()}>
          <SendHorizontalIcon />
          <T context="sends the typed message">Send</T>
        </Button>
      </div>
    </div>
  );
}
