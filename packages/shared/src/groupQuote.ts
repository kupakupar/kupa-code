/** A message another one answers. It travels inside the text, because that is all an agent reads. */
/** One member's message to another. */
export const GROUP_MESSAGE_ID = "message:group:v1:";
/** The same, with a quote the server looked up. Earlier versions let a member write one itself. */
export const GROUP_REPLY_ID = `${GROUP_MESSAGE_ID}reply:`;

export interface Quote {
  /** The quoted item's id in the group timeline, so a click can go back to it. */
  readonly itemId: string;
  readonly author: string;
  readonly text: string;
}

const MAX_QUOTE_CHARS = 600;
/** The server looks a quote with this word up, and refuses a message whose quote it cannot find. */
const CHECKED = "> 引用 ";
const QUOTED = /^> (?:引用|摘自) (.+?)（#([^\s（）]+)）\n((?:>[^\n]*(?:\n|$))*)\n?/;

/** What is kept of a quoted message: enough to recognise it, not a second copy of a long report. */
export function quoteExcerpt(text: string, limit?: number): string {
  const trimmed = text.trim().replace(/\n{3,}/g, "\n\n");
  return trimmed.length <= (limit ?? MAX_QUOTE_CHARS)
    ? trimmed
    : `${trimmed
        .slice(0, limit === undefined ? MAX_QUOTE_CHARS : limit - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`;
}

export function withQuote(quote: Quote | null, text: string): string {
  // Typed or pasted, this opening is not a quote the server could look up.
  if (quote === null) return text.replace(/^> (引用|摘自) /, ">$1 ");
  const author = quote.author.replace(/\s+/g, " ").trim() || "?";
  const body = quoteExcerpt(quote.text).split("\n");
  return [
    `${CHECKED}${author}（#${encodeURIComponent(quote.itemId)}）`,
    ...body.map((line) => `> ${line}`),
    "",
    text,
  ].join("\n");
}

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

/** `next` as an edit of a reply: a quote other than the one that was looked up becomes plain text. */
export function editedReply(previous: string, next: string): string {
  const quoted = previous.slice(0, previous.length - splitQuote(previous).text.length);
  return quoted !== "" && next.startsWith(quoted) ? next : withQuote(null, next);
}
