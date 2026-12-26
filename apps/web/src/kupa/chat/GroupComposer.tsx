import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts";
import { withQuote } from "@t3tools/shared/groupQuote";
import { T, useGT, useMessages } from "gt-react";
import {
  AtSignIcon,
  ChevronDownIcon,
  FileIcon,
  MessageSquareQuoteIcon,
  PaperclipIcon,
  RotateCwIcon,
  SendHorizontalIcon,
  SlidersHorizontalIcon,
  UsersRoundIcon,
  XIcon,
} from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { classifyComposerAttachmentFile } from "~/components/chat/composerAttachmentFiles";
import { formatBytes } from "~/lib/formatBytes";
import { prepareImageForAttachment, readFileAsDataUrl } from "~/lib/imageCompression";
import { cn, randomUUID } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { markdownPlainText } from "~/components/chat/timelineMinimapItems";
import { Button, InlineButton } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { GroupMemberAvatar } from "../design/Avatar";
import { type ComposerDraft, EMPTY_DRAFT } from "../gateway/chatStore";
import {
  dropStagedFile,
  releaseStagedFiles,
  retryStagedFile,
  stageFiles,
} from "../gateway/stageFiles";
import { type MemberNotes, noteLabel, noteLink, noteScreenshots } from "../gateway/useMemberNotes";
import { useMemberCommands } from "../gateway/useMemberCommands";
import { useSendPreferences } from "../gateway/useSendPreferences";
import { isAgentTrouble } from "../model/agentTrouble";
import { activeCommandQuery, addressTo, isOwnChatCommand, writtenCommand } from "../model/commands";
import { type MessageNote, withNotes } from "../model/notes";
import {
  activeMentionQuery,
  EVERYONE_MENTION,
  insertMention,
  isMemberRunning,
  resolveRecipients,
} from "../model/rooms";
import {
  buildTeamworkPrompt,
  canUseTeamwork,
  TEAMWORK_MODES,
  type TeamworkMode,
} from "../model/teamwork";
import type { GroupChatMember, GroupMessageDraft, WhileWorking } from "../model/types";
import { useNameList } from "../gateway/useNameList";
import { commandSuggestions, FreshCommands } from "./commandSuggestions";
import { ComposerSuggestions, type Suggestion, suggestionRowId } from "./ComposerSuggestions";
import { StopGlyph, StopRuns } from "./StopRuns";

export interface ComposerHandle {
  readonly focus: () => void;
  /** Adds an @mention at the end of the text. */
  readonly mention: (name: string) => void;
}

const otherWay: Record<WhileWorking, WhileWorking> = { steer: "queue", queue: "steer" };

function useTeamworkCopy(): Record<TeamworkMode, { name: string; description: string }> {
  const gt = useGT();
  return {
    review: {
      name: gt`Peer review`,
      description: gt`Everyone works alone, then checks one other member's result.`,
    },
    split: {
      name: gt`Split the work`,
      description: gt`The first member divides the task, and the others each take a part.`,
    },
    diagnose: {
      name: gt`Find the cause`,
      description: gt`Everyone looks for the cause alone, with evidence. No files change.`,
    },
    compare: {
      name: gt`Compare solutions`,
      description: gt`Everyone proposes one solution in the same format, and you pick. No files change.`,
    },
  };
}

function NoteChip({
  record,
  author,
  onOpen,
  onRemove,
}: {
  record: MessageNote;
  /** Whose work it is about, when that is known. */
  author?: string;
  onOpen?: (() => void) | undefined;
  onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const label = [author, noteLabel(record, m)].filter(Boolean).join(" · ");
  const content = (
    <>
      <MessageSquareQuoteIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </>
  );
  return (
    <li className="kupa-label flex h-7 max-w-full min-w-0 items-center gap-1 rounded-md border bg-card ps-2 pe-0.5">
      {onOpen === undefined ? (
        <span className="flex min-w-0 items-center gap-1.5">{content}</span>
      ) : (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              onClick={onOpen}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
          label={gt`Back to where the note was made`}
        >
          {content}
        </SharedTooltipTrigger>
      )}
      <Button
        size="icon-micro"
        variant="ghost-muted"
        aria-label={gt`Remove ${{ name: label }}`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </li>
  );
}

export function GroupComposer({
  ref,
  groupId,
  members,
  operable,
  draft,
  notes: memberNotes,
  onDraftChange,
  onOpenMember,
  onSend,
  onStop,
  onPlanMode,
}: {
  ref: Ref<ComposerHandle>;
  groupId: string;
  members: ReadonlyArray<GroupChatMember>;
  /** The members this connection may send to. */
  operable: ReadonlyArray<GroupChatMember>;
  draft: ComposerDraft;
  /** Made in the members' workbenches, to go out with the next message. */
  notes: MemberNotes;
  onDraftChange: (update: (draft: ComposerDraft) => ComposerDraft) => void;
  /** Shows the card with a member's model, effort, and permissions. */
  onOpenMember: (member: GroupChatMember) => void;
  onSend: (message: Omit<GroupMessageDraft, "groupId" | "uncheckedQuoteFor">) => void;
  onStop: (members: ReadonlyArray<GroupChatMember>) => void;
  onPlanMode: (members: ReadonlyArray<GroupChatMember>, on: boolean) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const listId = useId();
  // The "@", "/" or "$" whose suggestions Escape closed, until another one starts.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  /** Set for the next message only, against the choice in Settings. */
  const [opposite, setOpposite] = useState(false);
  const { text, images, files, quote, teamwork, carried = [] } = draft;
  const { notes } = memberNotes;
  const teamworkCopy = useTeamworkCopy();
  const preferences = useSendPreferences(text);
  const whileWorking = opposite ? otherWay[preferences.whileWorking] : preferences.whileWorking;

  const canOperate = operable.length > 0;
  const recipients = resolveRecipients(text, members);
  const offline = recipients.members.filter((member) => member.status === "offline");
  const turnedOff = recipients.members.filter((member) => member.status === "turned-off");
  // Its server checks again when a message arrives, so what was last reported must not stop one.
  const inTrouble = recipients.members.filter(
    (member) => isAgentTrouble(member.status) && !turnedOff.includes(member),
  );
  const viewOnly = recipients.members.filter(
    (member) => member.status !== "offline" && !operable.includes(member),
  );
  const reachable = recipients.members.filter(
    (member) =>
      !offline.includes(member) && !turnedOff.includes(member) && !viewOnly.includes(member),
  );
  const planning = reachable.filter((member) => member.thread.interactionMode === "plan");
  const everyoneReachable = reachable.length === recipients.members.length;
  const teamworkReady =
    teamwork === undefined || (everyoneReachable && canUseTeamwork(teamwork, reachable));
  // One added while a member was offline, or before a member joined, is missing on that server.
  const incomplete = files.filter(
    ({ state, ids }) =>
      state === "failed" ||
      (state === "ready" &&
        reachable.some(({ threadRef }) => ids[threadRef.environmentId] === undefined)),
  );
  const environmentIds = [...new Set(operable.map(({ threadRef }) => threadRef.environmentId))];
  const working = operable.filter(isMemberRunning);
  const reachesWorking = reachable.some((member) => working.includes(member));
  const tooLong = withQuote(quote, text).length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;

  // A quote and the teamwork instructions go in front, and a command only runs as the first word.
  const command = quote === null && teamwork === undefined ? writtenCommand(text, members) : null;
  const typed = activeCommandQuery(text, caret, members);
  const commandQuery =
    typed?.kind === "command" && (quote !== null || teamwork !== undefined) ? null : typed;
  const memberCommands = useMemberCommands(
    command === null && commandQuery === null ? [] : reachable,
  );
  const ownChatOnly = command !== null && isOwnChatCommand(command.name);
  const without = command === null ? [] : memberCommands.filter(({ runs }) => !runs(command.name));
  const runsAsCommand = without.length < memberCommands.length;
  const canSend =
    canOperate &&
    reachable.length > 0 &&
    (text.trim() !== "" || images.length + files.length + notes.length + carried.length > 0) &&
    files.every(({ state }) => state === "ready") &&
    incomplete.length === 0 &&
    !tooLong &&
    !ownChatOnly &&
    teamworkReady &&
    (teamwork === undefined || text.trim() !== "");

  const mention = activeMentionQuery(text, caret);
  const everyoneLabel = gt`Everyone`;
  const placeText = (next: { readonly text: string; readonly caret: number }) => {
    onDraftChange((current) => ({ ...current, text: next.text }));
    setCaret(next.caret);
    setPicked(0);
    // The value lands with the next render, and the caret can only be set after it.
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const placeMention = (name: string, start: number, end: number) =>
    placeText(insertMention(text, start, end, name));

  const mentionRows = (query: string, start: number): ReadonlyArray<Suggestion> =>
    [
      {
        name: EVERYONE_MENTION,
        label: everyoneLabel,
        key: EVERYONE_MENTION,
        icon: <AtSignIcon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />,
      },
      ...members.map((member) => ({
        name: member.name,
        label: member.name,
        key: member.key,
        icon: <GroupMemberAvatar member={member} size="sm" />,
      })),
    ]
      .filter(({ name, label }) =>
        [name, label].some((candidate) => candidate.toLowerCase().includes(query.toLowerCase())),
      )
      .map(({ name, ...row }) => ({ ...row, pick: () => placeMention(name, start, caret) }));

  const commandRows = (query: NonNullable<typeof commandQuery>): ReadonlyArray<Suggestion> =>
    commandSuggestions(query, memberCommands).map(({ item, members: able }) => {
      const some = able.length < memberCommands.length;
      return {
        key: item.id,
        label: item.label,
        description: item.description,
        note: some ? gt`Only ${{ names: nameList(able.map(({ name }) => name)) }}` : undefined,
        pick: () => {
          // Sent to everyone, a command only one member has would reach the others as plain text.
          const before =
            some && item.type === "provider-slash-command" && recipients.everyone
              ? addressTo(able, members, "")
              : text.slice(0, query.start);
          const start = `${before}${item.label} `;
          placeText({
            text: start + text.slice(caret).replace(/^ /, ""),
            caret: start.length,
          });
        },
      };
    });

  const typedAt = mention?.start ?? commandQuery?.start;
  const suggestions =
    typedAt === undefined || typedAt === dismissedAt
      ? []
      : mention !== null
        ? mentionRows(mention.query, mention.start)
        : commandQuery !== null
          ? commandRows(commandQuery)
          : [];
  const active = Math.min(picked, suggestions.length - 1);

  const addImages = async (sources: ReadonlyArray<File>) => {
    const read = await Promise.allSettled(
      sources.map(async (source) => {
        const prepared = await prepareImageForAttachment(
          source,
          PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
        );
        return prepared.ok
          ? { file: prepared.file, dataUrl: await readFileAsDataUrl(prepared.file) }
          : null;
      }),
    );
    const added = read.flatMap((result) => {
      if (result.status !== "fulfilled" || result.value === null) return [];
      const { file, dataUrl } = result.value;
      return [
        {
          key: randomUUID(),
          file: {
            type: "image" as const,
            name: file.name || "image.png",
            mimeType: file.type,
            sizeBytes: file.size,
            dataUrl,
          },
        },
      ];
    });
    if (added.length < sources.length) {
      toastManager.add({ type: "error", title: gt`Could not read an image` });
    }
    onDraftChange((current) => ({ ...current, images: [...current.images, ...added] }));
  };

  const attach = (added: ReadonlyArray<File>) => {
    const free = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - images.length - files.length;
    const accepted = added
      .filter(
        (file) =>
          file.size > 0 &&
          file.size <= PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
          classifyComposerAttachmentFile(file) !== "unsupported-image",
      )
      .slice(0, Math.max(0, free));
    if (accepted.length < added.length) {
      toastManager.add({
        type: "error",
        title: gt`Some files were not added`,
        description: gt`A file can be up to 50 MB, a message takes up to 100 files, and empty files cannot be sent.`,
      });
    }
    const pictures = accepted.filter((file) => classifyComposerAttachmentFile(file) === "image");
    if (pictures.length > 0) void addImages(pictures);
    if (pictures.length < accepted.length) {
      void stageFiles(
        groupId,
        accepted.filter((file) => !pictures.includes(file)),
        environmentIds,
      );
    }
  };

  useImperativeHandle(ref, () => ({
    focus: () => textareaRef.current?.focus(),
    mention: (name) => placeMention(name, text.length, text.length),
  }));

  const send = (how: WhileWorking = whileWorking) => {
    if (!canSend) return;
    const said = withQuote(
      quote,
      withNotes(
        command !== null && runsAsCommand ? command.text : text.trim(),
        [...carried, ...notes.map(({ record }) => record)].map(noteLink),
      ),
    );
    const outgoing =
      teamwork === undefined ? said : buildTeamworkPrompt(teamwork, said, reachable, randomUUID());
    if (outgoing === null || outgoing.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
      toastManager.add({
        type: "error",
        title: gt`The task is too long, or members are not ready`,
      });
      return;
    }
    const taken = memberNotes.take();
    void noteScreenshots(taken).then((screenshots) =>
      onSend({
        text: outgoing,
        images: [...images.map((image) => image.file), ...screenshots],
        files: files.map(({ state: _, ...file }) => file),
        notes: [...carried, ...taken.map(({ record }) => record)],
        recipients: reachable,
        whileWorking: how,
      }),
    );
    releaseStagedFiles(files);
    onDraftChange(() => EMPTY_DRAFT);
    setOpposite(false);
    setCaret(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter that confirms an input method's candidate must not send.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (typedAt !== undefined && suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setPicked((active + step + suggestions.length) % suggestions.length);
        return;
      }
      const suggestion = suggestions[active];
      if ((event.key === "Enter" || event.key === "Tab") && suggestion !== undefined) {
        event.preventDefault();
        suggestion.pick();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedAt(typedAt);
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
    const pasted = [...event.clipboardData.files];
    if (pasted.length === 0) return;
    event.preventDefault();
    attach(pasted);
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
        const dropped = [...event.dataTransfer.files];
        if (!canOperate || dropped.length === 0) return;
        event.preventDefault();
        attach(dropped);
      }}
      className={cn(
        "kupa-raised relative mx-3 mb-3 flex shrink-0 flex-col rounded-xl border bg-card transition-colors duration-150 focus-within:border-input sm:mx-4 sm:mb-4",
        dropping && "border-primary bg-accent",
      )}
    >
      {commandQuery === null
        ? null
        : reachable.map((member) => <FreshCommands key={member.key} member={member} />)}
      {suggestions.length > 0 ? (
        <ComposerSuggestions
          listId={listId}
          label={
            mention !== null
              ? gt`Mention a member`
              : commandQuery?.kind === "skill"
                ? gt`Skills`
                : gt`Commands`
          }
          rows={suggestions}
          active={active}
          described={mention === null}
        />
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
      {notes.length + carried.length > 0 ? (
        <ul
          aria-label={gt`Notes to send with this message`}
          className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-3 pt-3"
        >
          {carried.map((record) => (
            <NoteChip
              key={record.contextId}
              record={record}
              onRemove={() =>
                onDraftChange(({ carried: kept = [], ...current }) => {
                  const left = kept.filter(({ contextId }) => contextId !== record.contextId);
                  return left.length === 0 ? current : { ...current, carried: left };
                })
              }
            />
          ))}
          {notes.map(({ id, member, record, open, remove }) => (
            <NoteChip
              key={id}
              record={record}
              author={member.name}
              onOpen={open}
              onRemove={remove}
            />
          ))}
        </ul>
      ) : null}
      {images.length + files.length > 0 ? (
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
          {files.map((file) => {
            const failed = incomplete.includes(file);
            return (
              <li
                key={file.key}
                className={cn(
                  "kupa-label flex h-10 max-w-64 items-center gap-2 rounded-md border bg-card ps-2.5 pe-1",
                  failed && "border-destructive/40",
                )}
              >
                <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{file.name}</span>
                  <span
                    className={cn(
                      "kupa-meta truncate",
                      failed ? "text-destructive-foreground" : "text-muted-foreground",
                    )}
                  >
                    {failed ? (
                      <T context="a file could not be uploaded">Not uploaded</T>
                    ) : file.state === "uploading" ? (
                      <T context="a file is being uploaded">Uploading…</T>
                    ) : (
                      formatBytes(file.sizeBytes)
                    )}
                  </span>
                </span>
                {failed ? (
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={gt`Upload ${{ name: file.name }} again`}
                    onClick={() =>
                      void retryStagedFile(groupId, file.key, environmentIds).then((uploaded) => {
                        if (uploaded) return;
                        toastManager.add({
                          type: "error",
                          title: gt`Could not upload ${{ name: file.name }}`,
                          description: gt`Check the connection to this server, or remove the file and add it again.`,
                        });
                      })
                    }
                  >
                    <RotateCwIcon />
                  </Button>
                ) : null}
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Remove ${{ name: file.name }}`}
                  onClick={() => dropStagedFile(groupId, file.key)}
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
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
              ? gt`Message the group. @ picks who gets it, / runs a command, $ uses a skill.`
              : gt`You can read this group but not send to it.`
          }
          value={text}
          disabled={!canOperate}
          aria-autocomplete="list"
          aria-controls={suggestions.length > 0 ? listId : undefined}
          aria-activedescendant={
            suggestions.length > 0 ? suggestionRowId(listId, active) : undefined
          }
          onChange={(event) => {
            const { value, selectionStart } = event.target;
            onDraftChange((current) => ({ ...current, text: value }));
            setCaret(selectionStart);
            setPicked(0);
            const started =
              activeMentionQuery(value, selectionStart) ??
              activeCommandQuery(value, selectionStart, members);
            if (started?.start !== dismissedAt) setDismissedAt(null);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
      </div>
      {teamwork === undefined ? null : (
        <p
          className={cn(
            "kupa-label px-3 pt-1",
            teamworkReady ? "text-muted-foreground" : "text-warning-foreground",
          )}
        >
          {teamworkReady
            ? teamworkCopy[teamwork].description
            : teamwork === "review" || teamwork === "split"
              ? gt`This needs at least two idle members in the same project, all online.`
              : gt`This needs at least two members, all online.`}
        </p>
      )}
      {command !== null && ownChatOnly ? (
        <p role="alert" className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`/${{ name: command.name }} only works in a member's own chat.`}
        </p>
      ) : command !== null && runsAsCommand && without.length > 0 ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`Has no command /${{ name: command.name }} and reads it as plain text: ${{
            names: nameList(without.map(({ member }) => member.name)),
          }}`}
        </p>
      ) : null}
      {planning.length > 0 ? (
        <p className="kupa-label flex flex-wrap items-center gap-x-2 px-3 pt-1 text-muted-foreground">
          <span>
            {gt`In plan mode, no file changes until you approve: ${{
              names: nameList(planning.map((member) => member.name)),
            }}`}
          </span>
          <InlineButton onClick={() => onPlanMode(planning, false)}>
            <T context="switches a mode off">Turn off</T>
          </InlineButton>
        </p>
      ) : null}
      {offline.length > 0 ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`Offline, will not get this message: ${{
            names: nameList(offline.map((member) => member.name)),
          }}`}
        </p>
      ) : null}
      {turnedOff.length > 0 && text.trim() !== "" ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`Turned off in Settings, will not get this message: ${{
            names: nameList(turnedOff.map((member) => member.name)),
          }}`}
        </p>
      ) : null}
      {inTrouble.length > 0 && text.trim() !== "" ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`Not installed, not signed in or not working, so may not answer: ${{
            names: nameList(inTrouble.map((member) => member.name)),
          }}`}
        </p>
      ) : null}
      {canOperate && viewOnly.length > 0 ? (
        <p className="kupa-label px-3 pt-1 text-warning-foreground">
          {gt`View only, will not get this message: ${{
            names: nameList(viewOnly.map((member) => member.name)),
          }}`}
        </p>
      ) : null}
      {tooLong ? (
        <p role="alert" className="kupa-label px-3 pt-1 text-destructive-foreground">
          <T>This message is too long to send.</T>
        </p>
      ) : null}
      <div className="@container flex flex-wrap items-center gap-1 p-2">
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
              aria-label={gt`Attach files`}
              disabled={!canOperate}
              onClick={() => fileInputRef.current?.click()}
            />
          }
          label={gt`Attach files and images. You can also paste or drop them here.`}
        >
          <PaperclipIcon />
        </SharedTooltipTrigger>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={gt`Attach files`}
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = "";
            attach(chosen);
          }}
        />
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`Models and permissions`}
                  />
                }
              />
            }
            label={gt`Models and permissions`}
          >
            <SlidersHorizontalIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="start" side="top">
            {members.map((member) => (
              <MenuItem key={member.key} onClick={() => onOpenMember(member)}>
                <GroupMemberAvatar member={member} size="sm" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{member.name}</span>
                  <span className="kupa-meta truncate text-muted-foreground">
                    {member.thread.modelSelection.model}
                  </span>
                </span>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                disabled={!canOperate}
                render={
                  <Button
                    size="xs"
                    variant={teamwork === undefined ? "ghost-muted" : "secondary"}
                  />
                }
              />
            }
            label={gt`How members work on this message together`}
          >
            <UsersRoundIcon />
            <span className="hidden max-w-32 truncate @md:inline">
              {teamwork === undefined ? (
                <T context="menu that picks how group members work on a task together">Teamwork</T>
              ) : (
                teamworkCopy[teamwork].name
              )}
            </span>
            <ChevronDownIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="start" side="top">
            <MenuRadioGroup
              value={teamwork ?? ""}
              onValueChange={(value) =>
                onDraftChange(({ teamwork: _, ...current }) => {
                  const mode = TEAMWORK_MODES.find((candidate) => candidate === value);
                  return mode === undefined ? current : { ...current, teamwork: mode };
                })
              }
            >
              <MenuRadioItem value="">
                <span className="flex max-w-72 flex-col py-0.5">
                  <T context="a group message without special instructions">Ordinary message</T>
                  <span className="kupa-label whitespace-normal text-muted-foreground">
                    <T>Members get your words as they are.</T>
                  </span>
                </span>
              </MenuRadioItem>
              {TEAMWORK_MODES.map((mode) => (
                <MenuRadioItem key={mode} value={mode}>
                  <span className="flex max-w-72 flex-col py-0.5">
                    {teamworkCopy[mode].name}
                    <span className="kupa-label whitespace-normal text-muted-foreground">
                      {teamworkCopy[mode].description}
                    </span>
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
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
        {/* Beside an open panel the buttons for members at work leave no room for it in their row. */}
        <p
          className={cn(
            "kupa-label min-w-0 flex-1 truncate px-1 text-end text-muted-foreground",
            working.length > 0 && "@max-md:order-first @max-md:basis-full @max-md:text-start",
          )}
        >
          {recipients.everyone
            ? gt`To everyone`
            : gt`To ${{ names: nameList(recipients.members.map((member) => member.name)) }}`}
        </p>
        {working.length > 0 ? (
          <StopRuns
            members={working}
            label={gt({ context: "stops every group member's current run" })`Stop all`}
            button={
              <Button size="sm" variant="outline" className="@max-md:ms-auto">
                <StopGlyph />
                <span className="hidden @lg:inline">
                  <T context="stops every group member's current run">Stop all</T>
                </span>
              </Button>
            }
            onStop={onStop}
          />
        ) : null}
        <Button size="sm" disabled={!canSend} onClick={() => send()}>
          <SendHorizontalIcon />
          <T context="sends the typed message">Send</T>
        </Button>
      </div>
    </div>
  );
}
