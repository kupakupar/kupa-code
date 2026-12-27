import { type Quote, quoteExcerpt } from "@t3tools/shared/groupQuote";
import { useGT } from "gt-react";
import {
  AtSignIcon,
  CopyIcon,
  EyeOffIcon,
  LanguagesIcon,
  ListTodoIcon,
  MessageSquareIcon,
  PencilIcon,
  QuoteIcon,
  RotateCwIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { useState } from "react";

import type { ContextMenuAction } from "../design/ContextMenu";
import {
  showTranslation,
  useTranslationOffered,
  useTranslationStore,
} from "../gateway/processTranslation";
import { plainNotes } from "../model/notes";
import { splitPeerReviewDisplay } from "../model/peerReview";
import { quotedSource } from "../model/quote";
import { requirementTitle } from "../model/requirements";
import { hasUndelivered, quoteOf } from "../model/rooms";
import { needsTranslation } from "../model/translation";
import type { GroupChatMember, GroupMemberKey, GroupTimelineItem } from "../model/types";

export interface MessageCommands {
  readonly canOperate: boolean;
  readonly copy: (text: string) => void;
  readonly quote: (quote: Quote, author: GroupChatMember | null) => void;
  readonly mention: (member: GroupChatMember) => void;
  readonly recall: (item: Extract<GroupTimelineItem, { kind: "message" }>) => void;
  readonly retry: (itemId: string) => void;
  /** Puts an undelivered message back into the input, to be sent as a new one. */
  readonly rewrite: (item: Extract<GroupTimelineItem, { kind: "message" }>) => void;
  /** Throws away a message no member received. */
  readonly discard: (itemId: string) => void;
  readonly hide: (itemId: string) => void;
  /** Whether the message is tracked as a requirement, or null when no member has it anymore. */
  readonly tracking: (item: Extract<GroupTimelineItem, { kind: "message" }>) => {
    readonly tracked: boolean;
    /** Why it cannot be tracked. */
    readonly unavailable?: string | undefined;
    readonly toggle: (text: string) => void;
  } | null;
  readonly openChat: (member: GroupChatMember) => void;
}

/** What the user selected inside `element`, which they mean when they copy or quote. */
function selectedTextIn(element: Element): string {
  const selection = element.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed) return "";
  return element.contains(selection.anchorNode) && element.contains(selection.focusNode)
    ? selection.toString().trim()
    : "";
}

/** The right-click menu of the message under the pointer. New actions go in the list below. */
export function useMessageActions({
  items,
  members,
  commands,
}: {
  items: ReadonlyArray<GroupTimelineItem>;
  members: ReadonlyMap<GroupMemberKey, GroupChatMember>;
  commands: MessageCommands;
}) {
  const gt = useGT();
  const translationOffered = useTranslationOffered();
  const translates = useTranslationStore(({ enabled }) => enabled) && translationOffered;
  const choices = useTranslationStore((state) => state.choices);
  const [target, setTarget] = useState<{ itemId: string; selection: string } | null>(null);
  const item = items.find(({ id }) => id === target?.itemId);

  const actionsFor = (
    current: GroupTimelineItem,
    selection: string,
  ): ReadonlyArray<ContextMenuAction> => {
    const own = current.kind === "message" && current.sender.kind === "you";
    const author =
      current.kind === "message"
        ? current.sender.kind === "member"
          ? (members.get(current.sender.memberKey) ?? null)
          : null
        : "memberKey" in current
          ? (members.get(current.memberKey) ?? null)
          : null;
    const app =
      current.kind === "message" && current.sender.kind === "app" ? current.sender.name : null;
    const said = quoteOf(current).text;
    const whole = (splitPeerReviewDisplay(said)?.task ?? said).trim();
    const text = selection || whole;
    const actions: ContextMenuAction[] = [];

    if (text !== "") {
      actions.push({
        key: "copy",
        label: selection === "" ? gt`Copy` : gt`Copy selection`,
        icon: CopyIcon,
        onSelect: () => commands.copy(plainNotes(text)),
      });
    }
    // A message still on its way has no id a member could look up, so it cannot be answered yet.
    const settled = current.kind !== "message" || current.deliveries.length > 0;
    if (text !== "" && settled && commands.canOperate) {
      actions.push({
        key: "quote",
        label: selection === "" ? gt`Quote` : gt`Quote selection`,
        icon: QuoteIcon,
        onSelect: () =>
          commands.quote(
            {
              itemId: current.id,
              author: own ? gt`User` : (author?.name ?? app ?? gt`Automation`),
              text: quoteExcerpt(quotedSource(whole, text)),
            },
            author,
          ),
      });
    }
    if (translates && current.kind === "reply" && needsTranslation(whole)) {
      const translated =
        (choices.get(current.id) ?? (current.isProgress ? "translated" : "original")) ===
        "translated";
      actions.push({
        key: "translate",
        label: translated ? gt`Show original` : gt`Show translation`,
        icon: LanguagesIcon,
        onSelect: () => showTranslation(current.id, translated ? "original" : "translated"),
      });
    }
    if (author !== null && commands.canOperate) {
      actions.push({
        key: "mention",
        label: gt`Mention ${{ name: author.name }}`,
        icon: AtSignIcon,
        onSelect: () => commands.mention(author),
      });
    }
    if (current.kind === "message" && own && commands.canOperate) {
      const tracking =
        requirementTitle(plainNotes(whole)) === "" || !settled ? null : commands.tracking(current);
      if (tracking !== null) {
        actions.push({
          key: "track",
          label: tracking.tracked ? gt`Stop tracking` : gt`Track as a requirement`,
          icon: ListTodoIcon,
          onSelect: () => tracking.toggle(plainNotes(whole)),
          unavailable: tracking.unavailable,
        });
      }
      if (hasUndelivered(current)) {
        if (!current.imagesLost) {
          actions.push({
            key: "retry",
            label: gt`Send again to those who missed it`,
            icon: RotateCwIcon,
            onSelect: () => commands.retry(current.id),
          });
        }
        actions.push({
          key: "rewrite",
          label: gt`Edit again`,
          icon: PencilIcon,
          onSelect: () => commands.rewrite(current),
        });
      }
      if (current.deliveries.length > 0) {
        const waiting = current.deliveries.some(({ queuedRunId }) => queuedRunId !== null);
        actions.push({
          key: "recall",
          label: gt`Recall`,
          icon: Undo2Icon,
          onSelect: () => commands.recall(current),
          ...(waiting ? {} : { unavailable: gt`Every member has already read it` }),
        });
      } else if (hasUndelivered(current)) {
        actions.push({
          key: "discard",
          label: gt`Delete unsent message`,
          icon: Trash2Icon,
          destructive: true,
          onSelect: () => commands.discard(current.id),
        });
      }
    }
    if (author !== null) {
      actions.push({
        key: "open",
        label: gt`Open ${{ name: author.name }}'s chat`,
        icon: MessageSquareIcon,
        onSelect: () => commands.openChat(author),
      });
    }
    if (settled) {
      actions.push({
        key: "hide",
        label: gt`Hide on this device`,
        icon: EyeOffIcon,
        onSelect: () => commands.hide(current.id),
      });
    }
    return actions;
  };

  return {
    actions: item === undefined ? [] : actionsFor(item, target?.selection ?? ""),
    /** Picks the message at `element`. False leaves the browser's own menu, as for a link. */
    target: (element: Element): boolean => {
      const row = element.closest("[data-item-id]");
      const itemId = row?.getAttribute("data-item-id") ?? null;
      if (row === null || itemId === null || element.closest("a, input, textarea") !== null) {
        return false;
      }
      setTarget({ itemId, selection: selectedTextIn(row) });
      return true;
    },
  };
}
