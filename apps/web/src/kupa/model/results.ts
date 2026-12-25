import type { ChatAttachment } from "~/types";
import type { GroupChat, GroupChatMember, GroupMemberKey, GroupTimelineItem } from "./types";

/** One file as the members' own edits touched it, in one folder. */
export interface ResultFile {
  readonly key: string;
  /** Relative to the folder it was changed in when it lies inside it. */
  readonly path: string;
  /** Whether it lies in that folder, which is what the preview can open. */
  readonly inside: boolean;
  readonly at: string;
  /** Who changed it, latest first. */
  readonly members: ReadonlyArray<GroupMemberKey>;
}

export interface ResultPage {
  readonly id: string;
  readonly title: string;
  readonly at: string;
  readonly memberKey: GroupMemberKey;
}

export interface ResultAttachment {
  readonly id: string;
  readonly at: string;
  readonly memberKey: GroupMemberKey;
  readonly attachment: ChatAttachment;
}

export interface GroupResults {
  readonly files: ReadonlyArray<ResultFile>;
  readonly pages: ReadonlyArray<ResultPage>;
  readonly attachments: ReadonlyArray<ResultAttachment>;
  /** Files each member changed in its latest run. */
  readonly round: ReadonlyArray<ResultFile>;
  /** Files more than one member changed in its latest run, so one may have undone another's work. */
  readonly contested: ReadonlyArray<ResultFile>;
}

export type ResultFileKind = "page" | "document" | "image" | "package" | "code";

const KIND_BY_EXTENSION: ReadonlyArray<readonly [RegExp, ResultFileKind]> = [
  [/\.html?$/i, "page"],
  [/\.(md|mdx|txt|pdf|docx?|xlsx?|pptx?|csv)$/i, "document"],
  [/\.(png|jpe?g|gif|webp|svg|avif|ico|bmp)$/i, "image"],
  [/\.(exe|msi|dmg|pkg|deb|rpm|appimage|apk|ipa|zip|7z|tgz|gz)$/i, "package"],
];

export const resultFileKind = (path: string): ResultFileKind =>
  KIND_BY_EXTENSION.find(([pattern]) => pattern.test(path))?.[1] ?? "code";

const slashes = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");

/** Without `.` and `..` steps, so that one file has one spelling. */
function direct(path: string) {
  const steps: string[] = [];
  for (const step of path.split("/")) {
    if (step === ".") continue;
    const last = steps.at(-1);
    if (step !== ".." || last === undefined || last === "..") steps.push(step);
    else if (last !== "" && !/^[A-Za-z]:$/.test(last)) steps.pop();
  }
  return steps.join("/");
}
const ABSOLUTE = /^(?:[A-Za-z]:\/|\/)/;

/** Windows treats two spellings of a path as one file; other systems do not. */
const samePath = (path: string) => (/^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path);

/** The path inside `folder` when it is there, and one key for the file whoever reports it. */
export function placeFile(reported: string, folder: string | undefined) {
  const path = slashes(reported);
  const root = folder === undefined ? undefined : direct(slashes(folder));
  const full = direct(ABSOLUTE.test(path) || root === undefined ? path : `${root}/${path}`);
  const inside =
    root !== undefined && samePath(full).startsWith(`${samePath(root)}/`)
      ? full.slice(root.length + 1)
      : null;
  return { key: samePath(full), path: inside ?? full, inside: inside !== null };
}

/** What the group has produced, read from the steps each member's own agent recorded. */
export function deriveGroupResults(
  group: Pick<GroupChat, "members">,
  items: ReadonlyArray<GroupTimelineItem>,
  folderOf: (member: GroupChatMember) => string | undefined,
): GroupResults {
  const members = new Map(group.members.map((member) => [member.key, member]));
  const files = new Map<string, ResultFile>();
  const round = new Map<string, ResultFile>();
  const pages: ResultPage[] = [];
  const attachments: ResultAttachment[] = [];
  const note = (into: Map<string, ResultFile>, file: Omit<ResultFile, "members">, by: string) => {
    const earlier = into.get(file.key)?.members.filter((key) => key !== by) ?? [];
    into.set(file.key, { ...file, members: [by, ...earlier] });
  };
  for (const item of items) {
    if (item.kind === "page") {
      const { id, createdAt: at, memberKey, page } = item;
      pages.push({ id, at, memberKey, title: page.title });
    }
    if (item.kind === "reply") {
      for (const attachment of item.attachments) {
        attachments.push({
          id: item.id,
          at: item.createdAt,
          memberKey: item.memberKey,
          attachment,
        });
      }
    }
    if (item.kind !== "activity") continue;
    const member = members.get(item.memberKey);
    if (member === undefined) continue;
    const folder = folderOf(member);
    for (const entry of item.entries) {
      if (entry.tone === "error") continue;
      for (const reported of entry.changedFiles ?? []) {
        const file = { ...placeFile(reported, folder), at: entry.createdAt };
        note(files, file, member.key);
        if (entry.runId != null && entry.runId === member.thread.latestRun?.runId) {
          note(round, file, member.key);
        }
      }
    }
  }
  const newestFirst = (a: { readonly at: string }, b: { readonly at: string }) =>
    b.at.localeCompare(a.at);
  return {
    files: [...files.values()].toSorted(newestFirst),
    pages: pages.toSorted(newestFirst),
    attachments: attachments.toSorted(newestFirst),
    round: [...round.values()].toSorted(newestFirst),
    contested: [...round.values()].filter((file) => file.members.length > 1),
  };
}
