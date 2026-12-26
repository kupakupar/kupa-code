import { detectComposerTrigger } from "@t3tools/shared/composerTrigger";

import { afterMentions } from "./rooms";
import type { GroupChatMember } from "./types";

/**
 * Commands the app itself answers in a member's own chat. Sent from a group they would reach the
 * agent as they are, and "/clear" would empty a session the app still believes is there.
 */
const OWN_CHAT_ONLY: ReadonlySet<string> = new Set([
  "btw",
  "clear",
  "fork",
  "logout",
  "model",
  "side",
  "usage-limits",
]);

export const isOwnChatCommand = (name: string) => OWN_CHAT_ONLY.has(name.toLowerCase());

export interface CommandQuery {
  readonly kind: "command" | "skill";
  /** Index of the "/" or "$". */
  readonly start: number;
  readonly query: string;
}

/** The command or skill being typed at the caret, if any. */
export function activeCommandQuery(
  text: string,
  caret: number,
  members: ReadonlyArray<GroupChatMember>,
): CommandQuery | null {
  const start = afterMentions(text, members);
  // The "/" key writes "、" while a Chinese input method is on.
  const command = /^[/、]([^\s/]*)$/.exec(text.slice(start, caret))?.[1];
  if (command !== undefined) return { kind: "command", start, query: command };
  const trigger = detectComposerTrigger(text, caret);
  // ":name" pastes the skill's own text, which only a single chat can read.
  return trigger?.kind === "skill" && text[trigger.rangeStart] !== ":"
    ? { kind: "skill", start: trigger.rangeStart, query: trigger.query }
    : null;
}

/**
 * The command a message consists of, without the mentions in front of it. An agent runs a command
 * only when it opens the prompt; after "@Codex" it is plain text.
 */
export function writtenCommand(
  text: string,
  members: ReadonlyArray<GroupChatMember>,
): { readonly name: string; readonly text: string } | null {
  const bare = text.slice(afterMentions(text, members)).trim();
  const name = /^\/([^\s/]+)(?:\s|$)/.exec(bare)?.[1];
  return name === undefined ? null : { name, text: bare };
}

/** `text` with mentions of `recipients` in front, unless that is the whole group. */
export function addressTo(
  recipients: ReadonlyArray<GroupChatMember>,
  members: ReadonlyArray<GroupChatMember>,
  text: string,
): string {
  if (recipients.length === 0 || recipients.length >= members.length) return text;
  return `${recipients.map(({ name }) => `@${name}`).join(" ")} ${text}`;
}
