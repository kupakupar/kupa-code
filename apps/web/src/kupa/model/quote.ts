/** A message another one answers. It travels inside the text, because that is all an agent reads. */
export interface Quote {
  /** The quoted item's id in the group timeline, so a click can go back to it. */
  readonly itemId: string;
  readonly author: string;
  readonly text: string;
}

const MAX_QUOTE_CHARS = 600;
/** The server looks a quote with this word up, and refuses a message whose quote it cannot find. */
const CHECKED = "> 引用 ";
/** The same quote for a server that does not hold the original: plain text that vouches for nothing. */
const UNCHECKED = "> 摘自 ";
const QUOTED = /^> (?:引用|摘自) (.+?)（#([^\s（）]+)）\n((?:>[^\n]*(?:\n|$))*)\n?/;

/** What is kept of a quoted message: enough to recognise it, not a second copy of a long report. */
export function quoteExcerpt(text: string): string {
  const trimmed = text.trim().replace(/\n{3,}/g, "\n\n");
  return trimmed.length <= MAX_QUOTE_CHARS
    ? trimmed
    : `${trimmed
        .slice(0, MAX_QUOTE_CHARS)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`;
}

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

export function withQuote(quote: Quote | null, text: string): string {
  // Typed or pasted, this opening is not a quote the server could look up.
  if (quote === null) return text.startsWith(CHECKED) ? text.replace(CHECKED, ">引用 ") : text;
  const author = quote.author.replace(/\s+/g, " ").trim() || "?";
  const body = quoteExcerpt(quote.text).split("\n");
  return [
    `${CHECKED}${author}（#${encodeURIComponent(quote.itemId)}）`,
    ...body.map((line) => `> ${line}`),
    "",
    text,
  ].join("\n");
}

/** `text` for a server that cannot look its quote up. */
export function withUncheckedQuote(text: string): string {
  return text.startsWith(CHECKED) ? UNCHECKED + text.slice(CHECKED.length) : text;
}

/** The text as a member's own chat shows it: the id in a quote is for programs. */
export const withoutQuoteId = (text: string): string =>
  text.replace(/^(> (?:引用|摘自) .+?)（#[^\s（）]+）(?=\n)/, "$1");

/** Splits a stored message back into what it quotes and what it says. */
export function splitQuote(text: string): { readonly quote: Quote | null; readonly text: string } {
  const match = QUOTED.exec(text);
  if (match === null) return { quote: null, text };
  let itemId: string;
  try {
    itemId = decodeURIComponent(match[2]!);
  } catch {
    return { quote: null, text };
  }
  return {
    quote: {
      itemId,
      author: match[1]!,
      text: match[3]!
        .split("\n")
        .map((line) => line.replace(/^> ?/, ""))
        .join("\n")
        .trim(),
    },
    text: text.slice(match[0].length),
  };
}
