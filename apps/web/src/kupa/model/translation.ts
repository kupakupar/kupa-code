import { parseChatMarkdown } from "@t3tools/shared/markdownPipeline";

type Root = ReturnType<typeof parseChatMarkdown>;
type MarkdownNode = Root | Root["children"][number];

/** Something that must not change, and what a Chinese sentence shows in its place. */
interface Mark {
  readonly original: string;
  readonly shown: string;
}

/** A sentence or two to translate, with everything that must not change taken out. */
interface Part {
  /** As written. Each `⟦a⟧` stands for the mark at that place, brackets for emphasis. */
  readonly raw: string;
  /** What the translator reads: `raw` in plainer words. */
  readonly request: string;
  readonly marks: ReadonlyArray<Mark>;
  /** Emphasis around the whole part, which the translator need not see. */
  readonly fence: string;
  /** What joined this part to the one before it. */
  readonly separator: "" | " " | "\n";
  readonly translatable: boolean;
}

/** A paragraph, heading or table cell, which is replaced as a whole. */
interface Unit {
  readonly start: number;
  readonly end: number;
  readonly parts: ReadonlyArray<Part>;
}

export interface TranslationPlan {
  readonly source: string;
  readonly units: ReadonlyArray<Unit>;
  /** Top-level blocks, so that a comparison can pair each with its translation. */
  readonly blocks: ReadonlyArray<{ readonly start: number; readonly end: number }>;
  /** What to send, in reading order. */
  readonly requests: ReadonlyArray<string>;
}

/** The translation of one request; null when the original stays, undefined while it is awaited. */
export type TranslationLookup = (request: string) => string | null | undefined;

export type TranslationView = "translated" | "both";

const PART_LENGTH = 480;
const MARK_NAMES = "abcdefghijklmnopqrstuvwxyz";
/** Private-use characters hold the marks' places until each part names its own. */
const MARK_BASE = 0xe000;
const MARK = /[\ue000-\uf8ff]/g;
/** Emphasis reaches the translator as brackets it carries over, and comes back as Markdown. */
const FENCES = {
  strong: { open: "＊", close: "＊", markdown: "**" },
  emphasis: { open: "【", close: "】", markdown: "*" },
  delete: { open: "〔", close: "〕", markdown: "~~" },
} as const;
const FENCE = /[＊【】〔〕]/g;
const ANY_FENCE = /[＊【】〔〕]/;

const HAN = /\p{Script=Han}/u;
const HANS = /\p{Script=Han}/gu;
const WORDS = /[A-Za-z][a-z'’]+/g;

const COMMAND_LINE =
  /^\s*(?:[$>#]\s|(?:npm|pnpm|npx|bun|yarn|git|node|python\d*|pwsh|powershell|cmd|docker|curl|cargo|vp|cd|sudo)\s+\S)/;
const DIAGNOSTIC =
  /^\s*(?:error|failed|fatal|warn(?:ing)?|exception|traceback|stderr|stdout)\b|^\s*\w+(?:Error|Exception)\b/i;
const COMMAND =
  /\b(?:npm|pnpm|npx|bun|yarn|git|docker|cargo|vp)\s+(?:(?:install|add|run|exec|test|remove|checkout|switch|merge|rebase|push|pull|fetch)\s+)?(?!(?:and|or|then|the|to|in|on|for|with|again|a|an|is|was|has|from|before|after)\b)[\w@./:-]*\w(?:\s+--?[\w=-]+)*/g;
/** Paths, flags, addresses, calls, assignments and file names, without closing punctuation. */
const TOKEN =
  /(?<![^\s(“"'])(?!(?:e\.g|i\.e|and\/or)\b)(?:--?[A-Za-z][\w=-]*|[^\s,;()]*(?:[<>\\/`@=]|\w[.:]\w|\w\(\))(?:[^\s,;)]*[^\s,;:.!?)“”"'])?)/g;
/** Words written large to stress them. Taken for names, a "NOT" would be left untranslated. */
const STRESSED =
  /\b(?:NOT|NO|NEVER|MUST|SHOULD|ONLY|ALL|ANY|DO|DOES|IS|ARE|AND|OR|BUT|BEFORE|AFTER)\b/g;
const NAME = new RegExp(
  `(?!${STRESSED.source})${
    /\b(?:Kupa Code|Claude Code|Claude|Codex|Antigravity|Gemini|ChatGPT|OpenAI|GitHub|Microsoft|Windows|Linux|macOS|npm|pnpm|git|node|python|powershell|docker|curl|yarn|cmd|bun|vp|[A-Z]{2,}[\w-]*|[A-Za-z]+[a-z][A-Z]\w*|[A-Za-z]+\d+\w*|\w+_\w+)\b/
      .source
  }`,
  "g",
);
/** Terms a general translator takes for everyday words, such as the thread of a screw. */
const TERMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bthreads?\b/gi, "线程"],
  [/\bbugs?\b/gi, "bug"],
  [/\bloaders?\b/gi, "加载器"],
  [/\b(?:repositories|repository|repos?)\b/gi, "仓库"],
  [/\bworktrees?\b/gi, "工作树"],
  [/\bpull requests?\b/gi, "PR"],
  [/\brace conditions?\b/gi, "竞态条件"],
  [/(?<=\b(?:the|this|that|a|our|its) )stores?\b/gi, "store"],
];

/** English enough that a Chinese reader wants a translation, not Chinese that names things. */
export function needsTranslation(text: string): boolean {
  const prose = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+/g, " ");
  const words = prose.match(WORDS)?.length ?? 0;
  return words > 0 && words > (prose.match(HANS)?.length ?? 0) * 1.5;
}

function rangeOf(node: MarkdownNode | undefined) {
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  return start === undefined || end === undefined ? null : { start, end };
}

type AddMark = (original: string, shown?: string) => string;

const maskProse = (value: string, mark: AddMark): string =>
  TERMS.reduce(
    (text, [term, shown]) => text.replace(term, (original) => mark(original, shown)),
    value,
  )
    .replace(COMMAND, (original) => mark(original))
    .replace(TOKEN, (original) => mark(original))
    .replace(NAME, (original) => mark(original));

function maskInline(source: string, children: ReadonlyArray<MarkdownNode>, marks: Mark[]): string {
  const mark: AddMark = (original, shown = original) => {
    marks.push({ original, shown });
    return String.fromCharCode(MARK_BASE + marks.length - 1);
  };
  let masked = "";
  for (const child of children) {
    const range = rangeOf(child);
    if (range === null) continue;
    if (child.type === "text") masked += maskProse(child.value, mark);
    else if (child.type === "break") masked += "\n";
    else if (child.type === "strong" || child.type === "emphasis" || child.type === "delete") {
      const { open, close } = FENCES[child.type];
      masked += open + maskInline(source, child.children, marks) + close;
    } else masked += mark(source.slice(range.start, range.end));
  }
  return masked;
}

/** Whole sentences, gathered up to a length the translator handles well. */
function splitSentences(line: string): ReadonlyArray<string> {
  if (line.length <= PART_LENGTH) return [line];
  const groups: string[] = [];
  for (const sentence of line.split(/(?<=[.!?]["'”’)]?)\s+(?=\S)/)) {
    const last = groups.at(-1);
    if (last !== undefined && last.length + sentence.length < PART_LENGTH)
      groups[groups.length - 1] = `${last} ${sentence}`;
    else groups.push(sentence);
  }
  return groups;
}

/** The same sentence in words the translator gets right. `raw` keeps what was written. */
const plainWords = (raw: string): string =>
  raw
    .replace(STRESSED, (word) => word.toLowerCase())
    .replace(/\be\.g\.,?/gi, "for example")
    .replace(/\bi\.e\.,?/gi, "that is,")
    .replace(/\band\/or\b/gi, "or")
    .replace(/\bfailing (tests?)\b/g, "$1 that fails")
    .replace(/\bcall(s|ed|ing)?(?= ⟦)/g, (_, ending: string | undefined) =>
      ending === "ing" ? "invoking" : `invoke${ending === "ed" ? "d" : (ending ?? "")}`,
    );

function toPart(text: string, allMarks: ReadonlyArray<Mark>, separator: Part["separator"]): Part {
  const marks: Mark[] = [];
  let raw = text
    .replace(MARK, (char) => {
      const mark = allMarks[char.charCodeAt(0) - MARK_BASE];
      if (mark !== undefined) marks.push(mark);
      return `⟦${MARK_NAMES[marks.length - 1] ?? "?"}⟧`;
    })
    .trim();
  let fence = "";
  for (const { open, close, markdown } of Object.values(FENCES)) {
    const inside = raw.slice(1, -1);
    if (raw.startsWith(open) && raw.endsWith(close) && !ANY_FENCE.test(inside)) {
      fence = markdown;
      raw = inside;
    }
  }
  const prose = raw.replace(/⟦.⟧/g, " ");
  const original = raw
    .replace(FENCE, "")
    .replace(/⟦([a-z])⟧/g, (_, name: string) => markAt(marks, name)?.original ?? "");
  return {
    raw,
    request: plainWords(raw),
    marks,
    fence,
    separator,
    translatable:
      marks.length <= MARK_NAMES.length &&
      original.match(WORDS) !== null &&
      /[A-Za-z]{2}/.test(prose) &&
      !HAN.test(original) &&
      !DIAGNOSTIC.test(original) &&
      !COMMAND_LINE.test(original),
  };
}

const markAt = (marks: ReadonlyArray<Mark>, name: string | undefined) =>
  name === undefined ? undefined : marks[MARK_NAMES.indexOf(name)];

function toUnit(source: string, children: ReadonlyArray<MarkdownNode>): Unit | null {
  const start = rangeOf(children[0])?.start;
  const end = rangeOf(children.at(-1))?.end;
  if (start === undefined || end === undefined) return null;
  const marks: Mark[] = [];
  const masked = maskInline(source, children, marks);
  const parts = masked
    // A line that goes on in lower case was only wrapped there.
    .replace(/[ \t]*\n[ \t]*(?=[a-z\ue000-\uf8ff])/g, " ")
    .split(/[ \t]*\n[ \t]*/)
    .flatMap((line, lineIndex) =>
      splitSentences(line).map((text, index) =>
        toPart(text, marks, index > 0 ? " " : lineIndex > 0 ? "\n" : ""),
      ),
    );
  return parts.some(({ translatable }) => translatable) ? { start, end, parts } : null;
}

/**
 * Finds what there is to translate in a message. Quotes, code, links, paths, commands, names and
 * diagnostics are never sent: they are shown as they were written.
 */
export function planTranslation(source: string): TranslationPlan {
  const root = parseChatMarkdown(source);
  const units: Unit[] = [];
  const visit = (node: MarkdownNode) => {
    if (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") {
      const unit = toUnit(source, node.children);
      if (unit !== null) units.push(unit);
    } else if (
      node.type === "root" ||
      node.type === "list" ||
      node.type === "listItem" ||
      node.type === "table" ||
      node.type === "tableRow"
    ) {
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return {
    source,
    units,
    blocks: root.children.flatMap((child) => rangeOf(child) ?? []),
    requests: [
      ...new Set(
        units.flatMap(({ parts }) =>
          parts.flatMap(({ translatable, request }) => (translatable ? [request] : [])),
        ),
      ),
    ],
  };
}

const escapeProse = (text: string) => text.replace(/[\\`*_[\]<>~|$]/g, "\\$&");

/** Turns the brackets that stood for emphasis back into it. Null unless each pair came back. */
function restoreFences(original: string, text: string): string | null {
  let restored = text;
  for (const { open, close, markdown } of Object.values(FENCES)) {
    const pairs = original.split(close).length - 1;
    const pair = new RegExp(`${open}\\s*([^${open}${close}]*?)\\s*${close}`, "g");
    let found = 0;
    restored = restored.replace(pair, (_, inside: string) => {
      found += 1;
      return inside === "" ? open : markdown + inside + markdown;
    });
    if (found !== (open === close ? pairs / 2 : pairs)) return null;
  }
  return ANY_FENCE.test(restored)
    ? null
    : restored.replace(/(?<=\p{Script=Han}) +(?=[*~]+\p{Script=Han})/gu, "");
}

const startsLatin = (text: string) => /^[^\s\p{Script=Han}\p{P}]|^[`_@./~-]/u.test(text);

/**
 * Puts the marks back into a translation. Null when one is missing or doubled, because the original
 * is better than a translation that lost a name or a command.
 */
function restoreMarks({ raw, marks, fence }: Part, text: string): string | null {
  const pieces = text.replace(/\s*\n\s*/g, " ").split(/⟦([a-z])⟧/);
  if (pieces.length !== marks.length * 2 + 1) return null;
  if (new Set(pieces.filter((_, index) => index % 2 === 1)).size !== marks.length) return null;
  // Emphasis first: a mark may itself hold an asterisk.
  const prose = restoreFences(
    raw,
    pieces.map((piece, index) => (index % 2 === 1 ? `⟦${piece}⟧` : escapeProse(piece))).join(""),
  );
  if (prose === null) return null;
  let restored = "";
  for (const [index, piece] of prose
    .trim()
    .split(/⟦([a-z])⟧/)
    .entries()) {
    const next = index % 2 === 1 ? (markAt(marks, piece)?.shown ?? "") : piece;
    // Chinese sets Latin words and code apart with a space, but not Chinese words.
    const isSeam =
      (index % 2 === 1 && startsLatin(next) && HAN.test(restored.at(-1) ?? "")) ||
      (index % 2 === 0 && HAN.test(next[0] ?? "") && startsLatin(restored.at(-1) ?? ""));
    restored += (isSeam ? " " : "") + next;
  }
  restored = restored.replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "");
  return fence + restored + fence;
}

/** The part as it was written, for a paragraph that is only partly translated. */
function originalOf({ raw, marks, fence }: Part): string {
  const emphasis = Object.values(FENCES).reduce(
    (text, { open, close, markdown }) =>
      text.replaceAll(open, markdown).replaceAll(close, markdown),
    escapeProse(raw),
  );
  return (
    fence +
    emphasis.replace(/⟦([a-z])⟧/g, (_, name: string) => markAt(marks, name)?.original ?? "") +
    fence
  );
}

export interface TranslatedText {
  readonly text: string;
  readonly waiting: number;
  readonly translated: number;
}

/** The message with every translation there is so far, in its own headings, lists and tables. */
export function applyTranslation(
  plan: TranslationPlan,
  lookup: TranslationLookup,
  view: TranslationView,
): TranslatedText {
  const { source } = plan;
  let waiting = 0;
  let translated = 0;
  const replaced = plan.units.flatMap((unit) => {
    const known = translated;
    let afterChinese = false;
    const text = unit.parts
      .map((part) => {
        const answer = part.translatable ? lookup(part.request) : null;
        if (answer === undefined) waiting += 1;
        const done = typeof answer === "string" ? restoreMarks(part, answer) : null;
        if (done !== null) translated += 1;
        const separator =
          part.separator === " " && afterChinese && done !== null ? "" : part.separator;
        afterChinese = done !== null;
        return separator + (done ?? originalOf(part));
      })
      .join("");
    return translated === known ? [] : [{ ...unit, text }];
  });
  if (replaced.length === 0) return { text: source, waiting, translated };

  const textBetween = (from: number, to: number) => {
    let text = "";
    let at = from;
    for (const unit of replaced) {
      if (unit.start < from || unit.end > to) continue;
      text += source.slice(at, unit.start) + unit.text;
      at = unit.end;
    }
    return text + source.slice(at, to);
  };
  if (view === "translated") return { text: textBetween(0, source.length), waiting, translated };

  let text = "";
  let at = 0;
  for (const { start, end } of plan.blocks) {
    const original = source.slice(start, end);
    const block = textBetween(start, end);
    text += source.slice(at, start);
    // Its own paragraph first, so that the quote cannot swallow the translation.
    text += block === original ? original : `${original.replace(/^/gm, "> ")}\n\n${block}`;
    at = end;
  }
  return { text: text + source.slice(at), waiting, translated };
}

/** The opening line of a thought, which stands for it while it is folded. Null until it is whole. */
export function openingOf(markdown: string, isStreaming: boolean): string | null {
  const text = markdown.trimStart();
  const lineEnd = text.indexOf("\n");
  const line = lineEnd < 0 ? text : text.slice(0, lineEnd);
  if (/^(?:#{1,6}\s|\*\*[^*]+\*\*\s*$)/.test(line)) return lineEnd < 0 && isStreaming ? null : line;
  const sentence = /^.*?[.!?]["'”’)]?(?=\s)/.exec(line)?.[0];
  if (sentence !== undefined) return sentence;
  return lineEnd < 0 && isStreaming ? null : line.slice(0, PART_LENGTH);
}
