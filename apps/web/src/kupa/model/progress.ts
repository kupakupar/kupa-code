import * as DateTime from "effect/DateTime";

import {
  commandDoesWork,
  toolGroupAction,
  type WorkLogEntry,
  workEntryDisplayIndicatesToolFailure,
} from "../gateway/upstream";
import type { GroupMemberKey, GroupTimelineItem } from "./types";

/** Nothing new for this long is said out loud, so a silent task does not look like a busy one. */
export const QUIET_MS = 5 * 60_000;
const RECENT = 4;

export interface DoneWork {
  readonly id: string;
  /** The steps it stands for: one, or edits and repeats in a row. */
  readonly entries: ReadonlyArray<WorkLogEntry>;
  /** The row of the group chat that holds the newest of them. */
  readonly itemId: string;
  readonly at: string;
}

/** What a member can be shown to be doing, from its public steps and words. Never from thoughts. */
export interface WorkProgress {
  readonly now:
    | { readonly kind: "step"; readonly entry: WorkLogEntry; readonly since: string }
    | { readonly kind: "thinking" | "writing" }
    | null;
  /** The newest thing it told the user on the way. */
  readonly said: { readonly id: string; readonly text: string; readonly at: string } | null;
  /** Newest first. */
  readonly done: ReadonlyArray<DoneWork>;
  /** Whether some steps only looked: reads, searches, listings. */
  readonly looked: boolean;
  /** When the newest of all that happened. */
  readonly lastAt: string | null;
}

function endedAt(entry: WorkLogEntry): string {
  const item = entry.structuredPayload;
  const at = item?.completedAt ?? item?.updatedAt;
  return at === undefined || at === null ? entry.createdAt : DateTime.formatIso(at);
}

const LOOKING: ReadonlySet<string> = new Set(["read", "file-search", "code-search", "search"]);
/** Bookkeeping between the agent and the app, which says nothing about the task. */
const QUIET_TOOL =
  /(?:^|__|\.)(?:ToolSearch|(?:kupa|t3)_(?:background_wait|queue|thread_wait|group_peers)|orchestrator_capabilities)$/u;

type Weight = "work" | "look" | "none";

function weight(entry: WorkLogEntry): Weight {
  if (entry.itemType === "reasoning" || entry.tone === "thinking") return "none";
  const item = entry.structuredPayload;
  if (item?.type === "command_execution") return commandDoesWork(item.input) ? "work" : "look";
  if (item?.type === "file_change" || item?.type === "subagent") return "work";
  if (item?.type === "file_search" || item?.type === "web_search") return "look";
  const tool = item?.type === "dynamic_tool" ? item.toolName : null;
  if (tool === null || QUIET_TOOL.test(tool)) return "none";
  return LOOKING.has(toolGroupAction(entry)) || /thread_read|_list$|_read$/u.test(tool)
    ? "look"
    : "work";
}

/** The steps that read as one line: edits in a row, and the same command with the same outcome. */
function sameLine(a: WorkLogEntry, b: WorkLogEntry, titleOf: (entry: WorkLogEntry) => string) {
  const [first, second] = [a.structuredPayload, b.structuredPayload];
  if (first?.type !== second?.type) return false;
  if (workEntryDisplayIndicatesToolFailure(a) !== workEntryDisplayIndicatesToolFailure(b)) {
    return false;
  }
  return first?.type === "file_change" || titleOf(a) === titleOf(b);
}

/**
 * `items` are the group's, `since` is when the member's current run started. Steps of an earlier
 * run are left out, so nothing old is passed off as progress on this one. A run that has no start
 * yet has no progress either.
 */
export function workProgress(
  items: ReadonlyArray<GroupTimelineItem>,
  memberKey: GroupMemberKey,
  since: string | null,
  titleOf: (entry: WorkLogEntry) => string,
): WorkProgress {
  let now: WorkProgress["now"] = null;
  let said: WorkProgress["said"] = null;
  let lastAt: string | null = null;
  let looked = false;
  const done: { id: string; entries: WorkLogEntry[]; itemId: string; at: string }[] = [];
  const seen = (at: string) => {
    if (lastAt === null || at > lastAt) lastAt = at;
  };
  for (const item of items) {
    if (since === null || !("memberKey" in item) || item.memberKey !== memberKey) continue;
    if (item.kind === "reply" && item.createdAt >= since) {
      seen(item.createdAt);
      if (item.streaming) now = { kind: "writing" };
      else if (now?.kind !== "step") now = null;
      if (item.text.trim() !== "") said = { id: item.id, text: item.text, at: item.createdAt };
    }
    if (item.kind !== "activity") continue;
    for (const entry of item.entries) {
      if (entry.createdAt < since) continue;
      if (entry.toolLifecycleStatus === "inProgress") {
        seen(entry.createdAt);
        now =
          entry.itemType === "reasoning"
            ? now?.kind === "step"
              ? now
              : { kind: "thinking" }
            : { kind: "step", entry, since: entry.createdAt };
        continue;
      }
      const at = endedAt(entry);
      seen(at);
      if (now?.kind === "thinking" || now?.kind === "writing") now = null;
      const kind = weight(entry);
      if (kind === "look") looked = true;
      if (kind !== "work") continue;
      const last = done.at(-1);
      if (last !== undefined && sameLine(last.entries.at(-1)!, entry, titleOf)) {
        last.entries.push(entry);
        last.itemId = item.id;
        last.at = at;
      } else done.push({ id: entry.id, entries: [entry], itemId: item.id, at });
    }
  }
  return { now, said, done: done.slice(-RECENT).toReversed(), looked, lastAt };
}
