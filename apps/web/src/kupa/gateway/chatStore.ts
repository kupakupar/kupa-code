import type { UploadChatImageAttachment } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

import { isUndelivered, type OutgoingMessage, restoreOutgoing } from "../model/outbox";
import type { Quote } from "../model/quote";
import type { RecalledMessage } from "../model/rooms";

export interface ComposerDraft {
  readonly text: string;
  readonly quote: Quote | null;
  readonly peerReview?: boolean;
  readonly images: ReadonlyArray<{
    readonly key: string;
    readonly file: UploadChatImageAttachment;
  }>;
}

export const EMPTY_DRAFT: ComposerDraft = { text: "", quote: null, images: [] };

type ByGroup<T> = Readonly<Record<string, T>>;

/** What the user did in a group that no server keeps: drafts, unsent messages, recalls, hiding. */
interface ChatState {
  readonly drafts: ByGroup<ComposerDraft>;
  readonly outgoing: ReadonlyArray<OutgoingMessage>;
  readonly recalled: ByGroup<ReadonlyArray<RecalledMessage>>;
  readonly hidden: ByGroup<ReadonlyArray<string>>;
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

const imageChars = (images: ReadonlyArray<UploadChatImageAttachment>) =>
  images.reduce((total, image) => total + image.dataUrl.length, 0);

export const useChatStore = create<ChatState>()(
  persist((): ChatState => ({ drafts: {}, outgoing: [], recalled: {}, hidden: {} }), {
    name: STORAGE_KEY,
    version: 1,
    storage: createJSONStorage(() => forgivingStorage),
    partialize: ({ drafts, outgoing, recalled, hidden }) => ({
      drafts: Object.fromEntries(
        Object.entries(drafts).flatMap(([id, draft]) =>
          draft.text === "" && draft.quote === null ? [] : [[id, { ...draft, images: [] }]],
        ),
      ),
      // A message whose images cannot be kept is not kept either: sent again it would lack them.
      outgoing: outgoing.filter(
        (message) =>
          message.deliveries.some((delivery) => delivery.state !== "sent") &&
          imageChars(message.images) <= MAX_STORED_IMAGE_CHARS,
      ),
      recalled,
      hidden,
    }),
    merge: (stored, current) => {
      const saved = (stored ?? {}) as Partial<ChatState>;
      return { ...current, ...saved, outgoing: (saved.outgoing ?? []).map(restoreOutgoing) };
    },
  }),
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

export const hasUndeliveredCopies = (message: OutgoingMessage) =>
  message.deliveries.some(isUndelivered);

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
