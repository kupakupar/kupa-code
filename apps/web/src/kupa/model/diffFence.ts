export interface FencedPatch {
  /** A patch whose hunk headers count the lines that are really there. */
  readonly patch: string;
  /** Set when the patch is about a single file. */
  readonly path: string | null;
  /** The first changed line, as the new file counts them. */
  readonly line: number;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;
const FILE_HEADER =
  /^(?:diff --git |index [0-9a-f]+\.\.|(?:new|deleted) file mode |(?:old|new) mode |similarity index |rename (?:from|to) )/;

/** Null for a file that does not exist on that side. */
const namedPath = (header: string) => {
  const path = header.slice(4).split("\t")[0]!.trim();
  return path === "/dev/null" ? null : path.replace(/^[ab]\//, "");
};

/**
 * A diff an agent wrote into its reply, ready to show with line numbers. Agents miscount hunks, so
 * the counts are taken from the lines. Null when it gives no line numbers: none are made up for it.
 */
export function fencedPatch(code: string, title: string | null): FencedPatch | null {
  const lines = code.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const out: string[] = [];
  const paths = new Set<string>();
  let start: number | null = null;
  let changed: number | null = null;
  let hunk: {
    at: number;
    from: string;
    to: string;
    rest: string;
    old: number;
    new: number;
  } | null = null;
  const close = () => {
    if (hunk !== null) {
      out[hunk.at] = `@@ -${hunk.from},${hunk.old} +${hunk.to},${hunk.new} @@${hunk.rest}`;
    }
    hunk = null;
  };
  const name = (before: string | null, after: string | null) => {
    out.push(`--- ${before ?? "/dev/null"}`, `+++ ${after ?? "/dev/null"}`);
    const path = after ?? before;
    if (path !== null) paths.add(path);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const next = lines[index + 1] ?? "";
    // A removed "-- x" above an added "++ x" looks the same, but no hunk follows it.
    if (
      line.startsWith("--- ") &&
      next.startsWith("+++ ") &&
      lines[index + 2]?.startsWith("@@ ") === true
    ) {
      close();
      name(namedPath(line), namedPath(next));
      index += 1;
      continue;
    }
    const opened = HUNK.exec(line);
    if (opened !== null) {
      close();
      if (paths.size === 0) name(title ?? "file", title ?? "file");
      const [, from = "0", to = "0", rest = ""] = opened;
      start ??= Number(to);
      hunk = { at: out.length, from, to, rest, old: 0, new: 0 };
      out.push(line);
      continue;
    }
    if (FILE_HEADER.test(line)) close();
    if (hunk !== null && !line.startsWith("\\")) {
      const sign = line === "" ? " " : line[0];
      if (sign !== "+" && sign !== "-" && sign !== " ") return null;
      if (sign !== " ") changed ??= Number(hunk.to) + hunk.new;
      if (sign !== "+") hunk.old += 1;
      if (sign !== "-") hunk.new += 1;
    }
    out.push(hunk !== null && line === "" ? " " : line);
  }
  close();
  if (start === null) return null;
  const [path = null] = paths;
  return {
    patch: `${out.join("\n")}\n`,
    path: paths.size === 1 && (title !== null || path !== "file") ? path : null,
    line: Math.max(1, changed ?? start),
  };
}
