/** A message another one answers. It travels inside the text, because that is all an agent reads. */
export interface Quote {
  /** The quoted item's id in the group timeline, so a click can go back to it. */
  readonly itemId: string;
  readonly author: string;
  readonly text: string;
}

const MAX_QUOTE_CHARS = 600;
const QUOTED = /^> 引用 (.+?)（#([^\s（）]+)）\n((?:>[^\n]*(?:\n|$))*)\n?/;

/** What is kept of a quoted message: enough to recognise it, not a second copy of a long report. */
export function quoteExcerpt(text: string): string {
  const trimmed = text.trim().replace(/\n{3,}/g, "\n\n");
  return trimmed.length <= MAX_QUOTE_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_QUOTE_CHARS).trimEnd()}…`;
}

export function withQuote(quote: Quote | null, text: string): string {
  if (quote === null) return text;
  const author = quote.author.replace(/\s+/g, " ").trim() || "?";
  const body = quoteExcerpt(quote.text).split("\n");
  return [
    `> 引用 ${author}（#${encodeURIComponent(quote.itemId)}）`,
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
