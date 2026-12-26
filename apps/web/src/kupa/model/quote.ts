import type { Quote } from "@t3tools/shared/groupQuote";

/** The id of a message to the group names no member, because the user wrote it. */
export const quotesUser = ({ itemId }: Quote): boolean => !itemId.includes("\u0000");

const bare = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "");

const shownText = (line: string) =>
  line
    .replace(/^\s*(?:```|~~~).*$/, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");

/**
 * The stored lines behind words selected on screen. The server compares a quote with what the
 * member wrote, and there "**bold**" is not "bold".
 */
export function quotedSource(source: string, selection: string): string {
  if (source.includes(selection)) return selection;
  const wanted = bare(selection);
  const lines = source.split("\n");
  const ends: number[] = [];
  let shown = "";
  for (const line of lines) {
    shown += bare(shownText(line));
    ends.push(shown.length);
  }
  const start = wanted === "" ? -1 : shown.indexOf(wanted);
  if (start < 0) return source;
  const first = ends.findIndex((end) => end > start);
  const last = ends.findIndex((end) => end >= start + wanted.length);
  return lines
    .slice(first, last + 1)
    .join("\n")
    .trim();
}

/**
 * `text` for a server that does not hold the original. That server refuses a quote it cannot find,
 * so this one says "excerpt" instead: plain text that vouches for nothing.
 */
export const withUncheckedQuote = (text: string): string => text.replace(/^> 引用 /, "> 摘自 ");

/** The text as a member's own chat shows it: the id in a quote is for programs. */
export const withoutQuoteId = (text: string): string =>
  text.replace(/^(> (?:引用|摘自) .+?)（#[^\s（）]+）(?=\n)/, "$1");
