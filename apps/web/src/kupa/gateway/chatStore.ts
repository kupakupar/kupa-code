import type { UploadChatImageAttachment } from "@t3tools/contracts";
import type { Quote } from "@t3tools/shared/groupQuote";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

import { type OutgoingMessage, restoreOutgoing, storableOutgoing } from "../model/outbox";
import type { MessageNote } from "../model/notes";
import type { RecalledMessage } from "../model/rooms";
import type { TeamworkMode } from "../model/teamwork";
import type { GroupMemberKey, StagedFile } from "../model/types";

export interface DraftFile extends StagedFile {
  readonly state: "uploading" | "ready" | "failed";
}

export interface ComposerDraft {
  readonly text: string;
  readonly quote: Quote | null;
  readonly teamwork?: TeamworkMode;
  readonly images: ReadonlyArray<{
    readonly key: string;
    readonly file: UploadChatImageAttachment;
  }>;
  /** Uploaded as soon as they are added, so sending does not wait for them. */
  readonly files: ReadonlyArray<DraftFile>;
  /** What a message that is being written again carried. New notes stay in the members' drafts. */
  readonly carried?: ReadonlyArray<MessageNote>;
}

export const EMPTY_DRAFT: ComposerDraft = { text: "", quote: null, images: [], files: [] };

/** Beside the chat: nothing, the group itself, its results, a member's card, or their workbench. */
export type GroupPanel =
  | "closed"
  | "group"
  | "results"
  | { readonly member: GroupMemberKey }
  | { readonly workbench: GroupMemberKey };

type ByGroup<T> = Readonly<Record<string, T>>;

/** What the user did in a group that no server keeps: drafts, unsent messages, recalls, hiding. */
interface ChatState {
  readonly drafts: ByGroup<ComposerDraft>;
  readonly outgoing: ReadonlyArray<OutgoingMessage>;
  readonly recalled: ByGroup<ReadonlyArray<RecalledMessage>>;
  readonly hidden: ByGroup<ReadonlyArray<string>>;
  /** Kept here so that a to-do or notification outside the group can open it. */
  readonly panel: { readonly groupId: string; readonly show: GroupPanel } | null;
  /** One-shot focus hint so clicking a question notification unfolds that member's card. */
  readonly focusedQuestion: {
    readonly groupId: string;
    readonly memberKey: GroupMemberKey;
    readonly nonce: number;
  } | null;
  /** Ids of the notes in members' drafts that were made here, for this group's next message. */
  readonly notes: ByGroup<ReadonlyArray<string>>;
  /** Whose workbench each group showed last, so opening it again returns there. */
  readonly lastWorkbench: ByGroup<GroupMemberKey>;
}

const STORAGE_KEY = "kupa:group-chat:v1";
const MAX_KEPT_PER_GROUP = 200;
const MAX_STORED_IMAGE_CHARS = 1_000_000;

// A full disk quota must not break typing, so a failed write only costs persistence.
const forgivingStorage: StateStorage = {
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value);
    } catch (error) {
      console.warn("Could not save group chat drafts.", error);
    }
  },
  removeItem: (name) => localStorage.removeItem(name),
};

export const useChatStore = create<ChatState>()(
  persist(
    (): ChatState => ({
      drafts: {},
      outgoing: [],
      recalled: {},
      hidden: {},
      notes: {},
      panel: null,
      focusedQuestion: null,
      lastWorkbench: {},
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => forgivingStorage),
      partialize: ({ drafts, outgoing, recalled, hidden, notes }) => ({
        drafts: Object.fromEntries(
          Object.entries(drafts).flatMap(([id, draft]) =>
            draft.text === "" && draft.quote === null && draft.carried === undefined
              ? []
              : [[id, { ...draft, images: [], files: [] }]],
          ),
        ),
        outgoing: storableOutgoing(outgoing, MAX_STORED_IMAGE_CHARS),
        recalled,
        hidden,
        notes,
      }),
      merge: (stored, current) => {
        const saved = (stored ?? {}) as Partial<ChatState>;
        return {
          ...current,
          ...saved,
          drafts: Object.fromEntries(
            Object.entries(saved.drafts ?? {}).map(([id, draft]) => [
              id,
              { ...EMPTY_DRAFT, ...draft },
            ]),
          ),
          outgoing: (saved.outgoing ?? []).map(restoreOutgoing),
        };
      },
    },
  ),
);

const withGroup = <T>(
  all: ByGroup<ReadonlyArray<T>>,
  groupId: string,
  change: (current: ReadonlyArray<T>) => ReadonlyArray<T>,
): ByGroup<ReadonlyArray<T>> => ({
  ...all,
  [groupId]: change(all[groupId] ?? []).slice(-MAX_KEPT_PER_GROUP),
});

export function updateDraft(groupId: string, change: (draft: ComposerDraft) => ComposerDraft) {
  useChatStore.setState(({ drafts }) => ({
    drafts: { ...drafts, [groupId]: change(drafts[groupId] ?? EMPTY_DRAFT) },
  }));
}

export const claimNotes = (groupId: string, ids: ReadonlyArray<string>) =>
  useChatStore.setState(({ notes }) => ({
    notes: withGroup(notes, groupId, (current) => [...current, ...ids]),
  }));

export const releaseNotes = (groupId: string) =>
  useChatStore.setState(({ notes: { [groupId]: _, ...notes } }) => ({ notes }));

export const showGroupPanel = (groupId: string, show: GroupPanel) =>
  useChatStore.setState(({ lastWorkbench }) => ({
    panel: { groupId, show },
    lastWorkbench:
      typeof show === "object" && "workbench" in show
        ? { ...lastWorkbench, [groupId]: show.workbench }
        : lastWorkbench,
  }));

let focusQuestionNonce = 0;

export const focusGroupQuestion = (groupId: string, memberKey: GroupMemberKey) =>
  useChatStore.setState({
    focusedQuestion: { groupId, memberKey, nonce: (focusQuestionNonce += 1) },
  });

export function putOutgoing(message: OutgoingMessage) {
  useChatStore.setState(({ outgoing }) => ({
    outgoing: outgoing.some(({ id }) => id === message.id)
      ? outgoing.map((entry) => (entry.id === message.id ? message : entry))
      : [...outgoing, message],
  }));
}

export function changeOutgoing(id: string, change: (message: OutgoingMessage) => OutgoingMessage) {
  useChatStore.setState(({ outgoing }) => ({
    outgoing: outgoing.map((message) => (message.id === id ? change(message) : message)),
  }));
}

export function dropOutgoing(id: string) {
  useChatStore.setState(({ outgoing }) => ({
    outgoing: outgoing.filter((message) => message.id !== id),
  }));
}

export const readOutgoing = (id: string) =>
  useChatStore.getState().outgoing.find((message) => message.id === id);

export function noteRecalled(groupId: string, message: RecalledMessage) {
  useChatStore.setState(({ recalled }) => ({
    recalled: withGroup(recalled, groupId, (current) => [
      ...current.filter(({ id }) => id !== message.id),
      message,
    ]),
  }));
}

export function hideItem(groupId: string, itemId: string) {
  useChatStore.setState(({ hidden }) => ({
    hidden: withGroup(hidden, groupId, (current) => [
      ...current.filter((id) => id !== itemId),
      itemId,
    ]),
  }));
}

export function showHiddenItems(groupId: string) {
  useChatStore.setState(({ hidden }) => ({ hidden: withGroup(hidden, groupId, () => []) }));
}
