import type { UploadChatImageAttachment } from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { useEffect, useEffectEvent } from "react";
import { useShallow } from "zustand/react/shallow";

import {
  type ComposerThreadDraftState,
  resolveComposerDraftKey,
  useComposerDraftStore,
} from "~/composerDraftStore";
import {
  previewAnnotationContextRecord,
  reviewCommentContextRecord,
  terminalContextRecord,
} from "~/lib/composerContextRecords";
import type { MessageResolver } from "~/i18n/messages";
import { readFileAsDataUrl } from "~/lib/imageCompression";
import { terminalContextDisplayLabel } from "~/lib/terminalContext";
import { useRightPanelStore } from "~/rightPanelStore";
import type { MessageNote } from "../model/notes";
import type { GroupChatId, GroupChatMember } from "../model/types";
import { claimNotes, releaseNotes, updateDraft, useChatStore } from "./chatStore";

type DraftState = ReturnType<typeof useComposerDraftStore.getState>;

export interface MemberNote {
  /** The id its record has in the message. */
  readonly id: string;
  readonly member: GroupChatMember;
  readonly record: MessageNote;
  readonly remove: () => void;
  /** Goes back to the line it is about, or undefined when it is not about a file. */
  readonly open: (() => void) | undefined;
  readonly screenshot: File | undefined;
}

export interface MemberNotes {
  readonly notes: ReadonlyArray<MemberNote>;
  /** Takes the notes out of the drafts they were written into, now that a message has them. */
  readonly take: () => ReadonlyArray<MemberNote>;
}

const NONE: ReadonlyArray<never> = [];

const draftOf = (state: DraftState, member: GroupChatMember) =>
  state.draftsByThreadKey[resolveComposerDraftKey(state, member.threadRef) ?? ""];

function noteIds(draft: ComposerThreadDraftState | undefined): ReadonlyArray<string> {
  return draft === undefined
    ? NONE
    : [...draft.reviewComments, ...draft.terminalContexts, ...draft.previewAnnotations].map(
        ({ id }) => id,
      );
}

function notesOf(
  member: GroupChatMember,
  draft: ComposerThreadDraftState,
  wanted: ReadonlySet<string>,
): ReadonlyArray<MemberNote> {
  const store = useComposerDraftStore.getState();
  const { threadRef } = member;
  return [
    ...draft.reviewComments.map((comment) => ({
      id: comment.id,
      record: reviewCommentContextRecord(comment),
      remove: () => store.removeReviewComment(threadRef, comment.id),
      open:
        comment.pullRequest === undefined
          ? () => useRightPanelStore.getState().openFile(threadRef, comment.filePath)
          : undefined,
      screenshot: undefined,
    })),
    ...draft.terminalContexts.map((context) => ({
      id: context.id,
      record: terminalContextRecord(context),
      remove: () => store.removeTerminalContext(threadRef, context.id),
      open: undefined,
      screenshot: undefined,
    })),
    ...draft.previewAnnotations.map((annotation) => ({
      id: annotation.id,
      record: previewAnnotationContextRecord(annotation),
      remove: () => store.removePreviewAnnotation(threadRef, annotation.id),
      open: undefined,
      screenshot: draft.images.find(({ id }) => id === annotation.id)?.file,
    })),
  ].flatMap((note) => (wanted.has(note.id) ? [{ ...note, member }] : []));
}

/**
 * Comments, terminal output and page marks the user made in a member's workbench beside the group.
 * The panels put them in that member's own draft. Those made here go out with the next group
 * message; what was already in the draft belongs to the member's own chat and stays there.
 */
export function useMemberNotes(
  groupId: GroupChatId,
  members: ReadonlyArray<GroupChatMember>,
): MemberNotes {
  const claimed = useChatStore((state) => state.notes[groupId] ?? NONE);
  const drafts = useComposerDraftStore(
    useShallow((state) => members.map((member) => draftOf(state, member))),
  );
  const claim = useEffectEvent((state: DraftState, previous: DraftState) => {
    if (state.draftsByThreadKey === previous.draftsByThreadKey) return;
    for (const member of members) {
      const before = draftOf(previous, member);
      const after = draftOf(state, member);
      if (before === after) continue;
      const known = new Set(noteIds(before));
      const added = noteIds(after).filter((id) => !known.has(id));
      if (added.length === 0) continue;
      // A note is nearly always meant for whoever's work it is about. The mention can be removed.
      updateDraft(groupId, (draft) =>
        claimed.length === 0 && draft.text.trim() === ""
          ? { ...draft, text: `@${member.name} ` }
          : draft,
      );
      claimNotes(groupId, added);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the draft store, which the panels write notes to
  useEffect(() => useComposerDraftStore.subscribe((state, previous) => claim(state, previous)), []);

  const wanted = new Set(claimed);
  const notes = members.flatMap((member, index) => {
    const draft = drafts[index];
    return draft === undefined ? [] : notesOf(member, draft, wanted);
  });
  return {
    notes,
    take: () => {
      for (const note of notes) note.remove();
      releaseNotes(groupId);
      return notes;
    },
  };
}

/** As the user reads it. The label in the record is what the agent reads. */
export const noteLabel = (record: MessageNote, resolve: MessageResolver) =>
  "terminalLabel" in record ? terminalContextDisplayLabel(record, resolve) : record.label;

export const noteLink = ({ kind, contextId, label }: MessageNote) =>
  formatComposerContextReference({ kind, contextId, label });

/** The pictures of the pages the notes mark, as attachments. One that cannot be read is left out. */
export async function noteScreenshots(
  notes: ReadonlyArray<MemberNote>,
): Promise<ReadonlyArray<UploadChatImageAttachment>> {
  const read = await Promise.allSettled(
    notes.flatMap(({ screenshot }) =>
      screenshot === undefined
        ? []
        : [
            readFileAsDataUrl(screenshot).then((dataUrl) => ({
              type: "image" as const,
              name: screenshot.name,
              mimeType: screenshot.type,
              sizeBytes: screenshot.size,
              dataUrl,
            })),
          ],
    ),
  );
  return read.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}
