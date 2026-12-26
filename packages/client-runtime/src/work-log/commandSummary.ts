import { mSource, msg, type M } from "gt-i18n";

import { commandDisplayText } from "./commandLabel.ts";

type Kind =
  | "delete"
  | "push"
  | "commit"
  | "merge"
  | "worktree"
  | "install"
  | "stop"
  | "remote"
  | "test"
  | "build"
  | "check"
  | "format"
  | "script"
  | "code"
  | "write"
  | "github"
  | "docker"
  | "request"
  | "run"
  | "changes"
  | "commitView"
  | "history"
  | "search"
  | "read"
  | "fetch"
  | "status"
  | "list"
  | "processes"
  | "wait";

/** What outranks what in a title with room for two: changes to the outside world, work, reading. */
const RANK: ReadonlyArray<Kind> = [
  "delete",
  "push",
  "commit",
  "merge",
  "worktree",
  "install",
  "stop",
  "remote",
  "test",
  "build",
  "check",
  "format",
  "script",
  "code",
  "write",
  "github",
  "docker",
  "request",
  "run",
  "changes",
  "commitView",
  "history",
  "search",
  "read",
  "fetch",
  "status",
  "list",
  "processes",
  "wait",
];

interface Action {
  readonly kind: Kind;
  /** A file, pattern, script or host, short enough for a title. */
  readonly target?: string | undefined;
}

const HERE_STRING = "@here-string";
const MAX_SCRIPT = 40_000;
const MAX_STATEMENTS = 200;
const MAX_TARGET = 40;
/** Shorter than this, an unrecognised command is its own best title. */
const MAX_PLAIN = 60;

/**
 * The statements of a POSIX or PowerShell script. Bodies of here-documents and here-strings are
 * left out: they are the input of a command, not commands.
 */
function statements(script: string): string[] {
  const found: string[] = [];
  let start = 0;
  let quote: string | null = null;
  const end = (at: number, next: number) => {
    const text = script.slice(start, at).trim();
    if (text) found.push(text);
    start = next;
  };
  for (let at = 0; at < script.length && found.length < MAX_STATEMENTS; at += 1) {
    const char = script[at]!;
    if (quote !== null) {
      if ((char === "\\" || char === "`") && quote === '"') at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "@" && /^@['"]\r?\n/u.test(script.slice(at, at + 4))) {
      const close = script.indexOf(`\n${script[at + 1]!}@`, at);
      if (close < 0) break;
      found.push(HERE_STRING);
      at = close + 2;
      start = at + 1;
      continue;
    }
    const heredoc = char === "<" && /^<<-?\s*(['"]?)([\w-]+)\1/u.exec(script.slice(at, at + 60));
    if (heredoc) {
      const line = script.indexOf("\n", at);
      if (line < 0) continue;
      const body = new RegExp(`\\n[ \\t]*${heredoc[2]!}[ \\t]*(?=\\r?\\n|$)`, "u");
      const close = body.exec(script.slice(line));
      end(line, line);
      if (close === null) return found;
      at = line + close.index + close[0].length - 1;
      start = at + 1;
      continue;
    }
    if (char === "\\" || char === "`") at += 1;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (at === 0 || /\s/u.test(script[at - 1]!))) {
      const line = script.indexOf("\n", at);
      end(at, line < 0 ? script.length : line);
      at = line < 0 ? script.length : line - 1;
    } else if ("\n;{}".includes(char)) end(at, at + 1);
    else if (char === "|" || (char === "&" && script[at + 1] === "&")) {
      // What follows a pipe only shapes the output, unless something was piped into a program.
      const pipe = char === "|" && script[at + 1] !== "|";
      end(at, at + (pipe ? 1 : 2));
      if (pipe) found.push("|");
      else at += 1;
    }
  }
  if (quote === null || found.length === 0) end(script.length, script.length);
  return found;
}

function words(statement: string): string[] {
  return Array.from(statement.matchAll(/(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|[^\s"']+)+/gu), ([word]) =>
    word.replace(/^(['"])(.*)\1$/u, "$2"),
  );
}

const KEYWORD =
  /^(?:(?:if|elif|while|until|then|do|else|try|finally|time|sudo|exec|command|env|nohup|return)\b|[!&]|\[void\]|@?\()\s*/iu;
const ASSIGNMENT =
  /^(?:\$(?:\w+:)?(\w+)(?:\.\w+)*\s*[+-]?=\s*|([A-Za-z_]\w*)=(?:(?:"[^"]*"|'[^']*'|(?!\$\()\S*)(?:\s+|$)|"?\$\())/u;

/** The command behind assignments, keywords and brackets. Empty when a value is all there is. */
function withoutLeading(statement: string, variables: Map<string, string>): string {
  let rest = statement;
  for (let step = 0; step < 12; step += 1) {
    const assignment = ASSIGNMENT.exec(rest);
    if (assignment !== null) {
      rest = rest.slice(assignment[0].length).trimStart();
      const value = assignment[1] === undefined ? null : /^(['"])(.*?)\1/u.exec(rest);
      if (value !== null) variables.set(assignment[1]!.toLowerCase(), value[2]!);
      if (/^(?:['"\d$@]|$)/u.test(rest) && !/^@\(/u.test(rest)) return "";
      continue;
    }
    const next = rest.replace(KEYWORD, "");
    if (next === rest) break;
    rest = next;
  }
  const variable = /^\$(?:\w+:)?(\w+)(?=\s|$)/u.exec(rest);
  const program = variable && variables.get(variable[1]!.toLowerCase());
  return program ? `"${program}"${rest.slice(variable[0].length)}` : rest;
}

const baseName = (path: string) =>
  path
    .replace(/[\\/]+$/u, "")
    .split(/[\\/]/u)
    .at(-1) ?? path;

/** Null when it would not read as a name: a variable, a flag, an expression. */
function shortTarget(text: string | undefined): string | undefined {
  const target = text?.replace(/^(['"])(.*)\1$/u, "$2").trim();
  if (!target || /^[-$({@]|[\r\n'"()]|\$\w/u.test(target)) return undefined;
  return target.length > MAX_TARGET ? `${target.slice(0, MAX_TARGET - 1)}…` : target;
}

const SCRIPT_FILE = /\.(?:py|mjs|cjs|js|ts|mts|tsx|sh|ps1|rb|pl|php|bat|cmd)$/iu;
const TEST_FILE = /(?:^|[\\/])(?:test_[^\\/]+|[^\\/]+(?:[._-](?:test|spec))\.\w+)$/iu;

const values = (args: ReadonlyArray<string>) => args.filter((arg) => !arg.startsWith("-"));

const testAction = (args: ReadonlyArray<string>): Action => {
  const files = values(args).filter((arg) => TEST_FILE.test(arg));
  return {
    kind: "test",
    target: files.length === 1 ? shortTarget(baseName(files[0]!)) : undefined,
  };
};

const GIT: Readonly<Record<string, Kind>> = {
  commit: "commit",
  push: "push",
  merge: "merge",
  rebase: "merge",
  "cherry-pick": "merge",
  revert: "merge",
  apply: "merge",
  am: "merge",
  checkout: "worktree",
  switch: "worktree",
  restore: "worktree",
  reset: "worktree",
  clean: "delete",
  rm: "delete",
  mv: "write",
  clone: "fetch",
  fetch: "fetch",
  pull: "merge",
  diff: "changes",
  log: "history",
  reflog: "history",
  blame: "history",
  shortlog: "history",
  grep: "search",
  "ls-files": "list",
  "ls-tree": "list",
};

const GIT_LOOKS = new Set(
  "status describe rev-parse rev-list remote config help version ls-remote check-ignore merge-base var for-each-ref show-ref name-rev count-objects".split(
    " ",
  ),
);
/** Flags known to take no value, so the word after one is still an option. */
const PLAIN_FLAG =
  /^(?:-[adfinquvxX]+|--(?:all|force|quiet|tags|verbose)|-(?:[Rr]ecurse|[Ff]orce|[Vv]erbose))$/u;

/**
 * Whether an option is certainly given as one. The value of the option before it and a file named
 * after `--` can look the same, and calling a deletion a look is worse than the reverse.
 */
function hasOption(args: ReadonlyArray<string>, option: RegExp): boolean {
  const end = args.indexOf("--");
  return (end < 0 ? args : args.slice(0, end)).some((arg, at, options) => {
    const before = options[at - 1];
    return (
      option.test(arg) &&
      (!before?.startsWith("-") || before.includes("=") || PLAIN_FLAG.test(before))
    );
  });
}

/** Options before the Git command that take their value as the next word. */
const GIT_VALUE_OPTION = /^(?:-C|-c|--(?:git-dir|work-tree|namespace|config-env|super-prefix))$/u;

function gitAction(args: ReadonlyArray<string>): Action {
  let at = 0;
  while (at < args.length && args[at]!.startsWith("-")) {
    at += GIT_VALUE_OPTION.test(args[at]!) ? 2 : 1;
  }
  const command = args[at];
  const rest = args.slice(at + 1);
  if (
    hasOption(rest, command === "clean" ? /^(?:--dry-run|-[dfiqxX]*n[dfinqxX]*)$/u : /^--dry-run$/u)
  )
    return { kind: "status" };
  const [first, second] = values(rest);
  if (command === "show" || command === "cat-file") {
    const [commit, path] = first?.split(/:(?!\/\/)/u) ?? [];
    if (path) return { kind: "read", target: shortTarget(baseName(path)) };
    return {
      kind: "commitView",
      target: commit && /^[0-9a-f]{7,40}$/iu.test(commit) ? commit.slice(0, 8) : undefined,
    };
  }
  if (command === "worktree" || command === "branch" || command === "stash" || command === "tag") {
    const changes =
      command === "worktree"
        ? first !== undefined && first !== "list"
        : command === "stash"
          ? first !== "list" && first !== "show"
          : rest.some((arg) => /^-[dDmMf]|^--(?:delete|move|force)/u.test(arg)) ||
            second !== undefined;
    return { kind: changes ? "worktree" : "status" };
  }
  const kind = GIT[command ?? ""];
  if (kind !== undefined) return { kind };
  // One it does not know may well change something, so it is named and not called a look.
  return command === undefined || GIT_LOOKS.has(command)
    ? { kind: "status" }
    : { kind: "run", target: shortTarget(`git ${command}`) };
}

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun", "vp", "vpr", "npx", "vpx", "uv"]);

/** `npm run check:changed`, `vp test run`, `cargo build`: the tool's own word says what it does. */
function taskAction(task: string | undefined, args: ReadonlyArray<string>): Action | null {
  if (task === undefined) return null;
  const name = task.replace(/^[^#]*#/u, "").toLowerCase();
  if (/^(?:i|install|ci|add|remove|uninstall|update|upgrade|dedupe|sync)$/u.test(name))
    return { kind: "install" };
  if (/(?:^|[:_-])(?:test|tests|e2e|spec|vitest|jest|playwright|pytest)(?:$|[:_-])/u.test(name))
    return testAction(args);
  if (/(?:^|[:_-])(?:fmt|format|prettier)(?:$|[:_-])/u.test(name)) return { kind: "format" };
  if (
    /(?:^|[:_-])(?:lint|check|typecheck|tsc|eslint|oxlint|knip|verify|clippy|vet)(?:$|[:_-])/u.test(
      name,
    )
  )
    return { kind: "check" };
  if (/(?:^|[:_-])(?:build|dist|pack|bundle|compile|publish)(?:$|[:_-])/u.test(name))
    return { kind: "build" };
  return null;
}

const PROGRAMS: Readonly<Record<string, Kind>> = {
  // POSIX
  rm: "delete",
  rmdir: "delete",
  unlink: "delete",
  cp: "write",
  mv: "write",
  mkdir: "write",
  touch: "write",
  tee: "write",
  ln: "write",
  chmod: "write",
  ls: "list",
  dir: "list",
  tree: "list",
  find: "list",
  fd: "list",
  du: "list",
  stat: "list",
  ps: "processes",
  tasklist: "processes",
  netstat: "processes",
  ss: "processes",
  lsof: "processes",
  kill: "stop",
  pkill: "stop",
  taskkill: "stop",
  sleep: "wait",
  curl: "request",
  wget: "request",
  ssh: "remote",
  scp: "remote",
  rsync: "remote",
  gh: "github",
  glab: "github",
  docker: "docker",
  "docker-compose": "docker",
  podman: "docker",
  pip: "install",
  pip3: "install",
  winget: "install",
  apt: "install",
  "apt-get": "install",
  brew: "install",
  // PowerShell
  "remove-item": "delete",
  ri: "delete",
  del: "delete",
  erase: "delete",
  rd: "delete",
  "copy-item": "write",
  "move-item": "write",
  "new-item": "write",
  "set-content": "write",
  "add-content": "write",
  "out-file": "write",
  "rename-item": "write",
  "expand-archive": "write",
  "compress-archive": "write",
  "get-childitem": "list",
  gci: "list",
  "get-item": "list",
  "get-filehash": "list",
  "test-path": "list",
  "get-process": "processes",
  "get-ciminstance": "processes",
  "get-nettcpconnection": "processes",
  "stop-process": "stop",
  "start-sleep": "wait",
  "wait-process": "wait",
  "invoke-webrequest": "request",
  "invoke-restmethod": "request",
  iwr: "request",
  irm: "request",
};

const READERS = new Set(["cat", "head", "tail", "less", "more", "type", "bat", "nl", "wc", "jq"]);
const SEARCHERS = new Set(["rg", "grep", "egrep", "ag", "ack", "findstr", "select-string", "sls"]);
/** They prepare the shell or print what the script already holds. */
const QUIET = new Set(
  `cd set-location push-location pop-location echo printf write-output write-host write-error export set unset local declare source . exit throw break continue return true false : test [ [[ fi done esac else catch end param function foreach for foreach-object where-object select-object sort-object measure-object format-table format-list format-hex group-object out-null out-string convertto-json convertfrom-json join-path split-path resolve-path get-date get-location pwd date sort uniq cut tr awk paste column iconv cygpath basename dirname new-object add-type import-module set-strictmode get-command where which chcp clear tput stty wait trap shift read in`.split(
    " ",
  ),
);

function interpreterAction(
  program: string,
  args: ReadonlyArray<string>,
  piped: boolean,
): Action | null {
  const language = program.startsWith("py")
    ? "Python"
    : program === "node"
      ? "JavaScript"
      : program;
  if (/^(?:-v|-V|--version|--help|-h)$/u.test(args[0]?.replace(/\)+$/u, "") ?? "")) return null;
  let at = 0;
  while (at < args.length && args[at]!.startsWith("-") && args[at] !== "-") {
    const flag = args[at]!;
    if (flag === "-c" || flag === "-e" || flag === "--eval" || flag === "-p" || flag === "-Command")
      return { kind: "code", target: language };
    if (flag === "-m") {
      const module = args[at + 1];
      if (module === "pip") return { kind: "install" };
      const task = taskAction(module, args.slice(at + 2));
      return (
        task ??
        (module === "py_compile"
          ? { kind: "check" }
          : { kind: "script", target: shortTarget(module) })
      );
    }
    if (flag === "--check") return { kind: "check" };
    if (flag === "--test") return testAction(args);
    at += flag === "-X" || flag === "-W" || flag === "-r" || flag === "--import" ? 2 : 1;
  }
  const file = args[at];
  if (file === undefined || file === "-" || file.startsWith("<")) {
    return piped || file !== undefined || args.length === 0
      ? { kind: "code", target: language }
      : { kind: "run", target: program };
  }
  if (TEST_FILE.test(file)) return testAction([file]);
  const name = baseName(file);
  // The package manager itself, called through its script file.
  if (/^(?:vp|vitest|tsc|eslint|jest|pytest|playwright)(?:\.\w+)?$/iu.test(name)) {
    return (
      programAction(name.replace(/\.\w+$/u, ""), args.slice(at + 1), false) ?? {
        kind: "script",
        target: shortTarget(name),
      }
    );
  }
  return { kind: "script", target: shortTarget(name) };
}

function programAction(
  program: string,
  args: ReadonlyArray<string>,
  piped: boolean,
): Action | null {
  if (program === "git") return gitAction(args);
  if (program === "timeout") {
    const at = args.findIndex((arg) => /^[\d.]+[smhd]?$/u.test(arg)) + 1;
    const next = at > 0 ? args[at] : undefined;
    return next === undefined
      ? { kind: "wait" }
      : (programAction(baseName(next), args.slice(at + 1), false) ?? {
          kind: "run",
          target: shortTarget(baseName(next)),
        });
  }
  if (program === "cmd") {
    const at = args.findIndex((arg) => /^\/c$/iu.test(arg)) + 1;
    const next = at > 0 ? args[at] : undefined;
    const action = next && programAction(baseName(next).toLowerCase(), args.slice(at + 1), false);
    if (action) return action;
  }
  // They hand what they found to another program, which is what the command is for.
  if (program === "xargs" || (program === "find" && args.includes("-exec"))) {
    const rest = program === "find" ? args.slice(args.indexOf("-exec") + 1) : args;
    const at = rest.findIndex((arg) => /^[a-z][\w./-]*$/iu.test(arg));
    const next = rest[at];
    return next === undefined ? null : programAction(baseName(next), rest.slice(at + 1), false);
  }
  if (program === "find" && args.includes("-delete")) return { kind: "delete" };
  if (PACKAGE_MANAGERS.has(program)) {
    const [first, ...rest] = values(args);
    const task =
      first === "run" || first === "exec" || first === "x" || first === "dlx" ? rest[0] : first;
    return (
      taskAction(task, args) ??
      (task === undefined
        ? { kind: "install" }
        : { kind: "script", target: shortTarget(baseName(task)) })
    );
  }
  if (/^(?:cargo|go|dotnet|make|gradle|gradlew|mvn|just)$/u.test(program)) {
    const [task] = values(args);
    return (
      taskAction(task, args) ??
      (program === "go" && task === "vet"
        ? { kind: "check" }
        : { kind: "script", target: shortTarget([program, task].filter(Boolean).join(" ")) })
    );
  }
  if (/^(?:pytest|vitest|jest|playwright|ctest)$/u.test(program)) return testAction(args);
  if (/^(?:tsc|eslint|oxlint|ruff|mypy|pyright|flake8|clippy-driver|shellcheck)$/u.test(program))
    return { kind: program === "ruff" && args[0] === "format" ? "format" : "check" };
  if (/^(?:prettier|black|gofmt|rustfmt)$/u.test(program)) return { kind: "format" };
  if (/^(?:python[\d.]*|py|node|deno|ruby|perl|php|tsx|ts-node)$/u.test(program))
    return interpreterAction(program, args, piped);
  if (/^(?:bash|sh|zsh|pwsh|powershell|cmd)$/u.test(program)) {
    const file = args.find((arg) => SCRIPT_FILE.test(arg));
    return file ? { kind: "script", target: shortTarget(baseName(file)) } : null;
  }
  if (program === "get-content" || program === "gc" || READERS.has(program)) {
    if (piped) return null;
    const named = args.findIndex((arg) => /^-(?:literal)?path$/iu.test(arg));
    const files =
      named >= 0
        ? [args[named + 1]!]
        : values(args).filter((arg) => !/^\d+$/u.test(arg) && !/^[<>|]/u.test(arg));
    return {
      kind: "read",
      target: files.length === 1 ? shortTarget(baseName(files[0] ?? "")) : undefined,
    };
  }
  if (program === "sed") {
    if (args.some((arg) => /^-[a-z]*i/u.test(arg))) return { kind: "write" };
    if (piped) return null;
    const file = values(args).at(-1);
    return {
      kind: "read",
      target: values(args).length > 1 ? shortTarget(baseName(file!)) : undefined,
    };
  }
  if (SEARCHERS.has(program)) {
    if (piped) return null;
    const named = args.findIndex((arg) => /^-(?:e|pattern|regexp)$/iu.test(arg));
    return {
      kind: args.includes("--files") ? "list" : "search",
      target: shortTarget(named >= 0 ? args[named + 1] : values(args)[0]),
    };
  }
  const kind = PROGRAMS[program];
  // A cmdlet only says what it would do. `rm` and other aliases are also programs that would not.
  if (kind !== undefined && program.includes("-") && hasOption(args, /^-whatif(?::\$true)?$/iu))
    return { kind: "list" };
  if (kind === "request") {
    const url = args.map((arg) => /^https?:\/\/([^/:?#$]+)/iu.exec(arg)?.[1]).find(Boolean);
    return { kind, target: shortTarget(url) };
  }
  if (kind !== undefined) return piped && (kind === "list" || kind === "wait") ? null : { kind };
  if (SCRIPT_FILE.test(program)) return { kind: "script", target: shortTarget(baseName(program)) };
  return null;
}

function statementAction(
  statement: string,
  piped: boolean,
  variables: Map<string, string>,
): Action | null {
  const rest = withoutLeading(statement, variables);
  const direct =
    /\[(?:System\.)?IO\.(?:File|Directory)\]::(Read|Write|Append|Create|Delete|Copy|Move)/iu.exec(
      rest,
    );
  if (direct !== null) {
    const path = /'([^']+)'|"([^"]+)"/u.exec(rest.slice(direct.index));
    const verb = direct[1]!.toLowerCase();
    return verb === "read"
      ? { kind: "read", target: shortTarget(baseName(path?.[1] ?? path?.[2] ?? "")) }
      : { kind: verb === "delete" ? "delete" : "write" };
  }
  const [first, ...args] = words(rest);
  if (first === undefined) return null;
  const name = baseName(first)
    .replace(/\.(?:exe|cmd|bat)$/iu, "")
    .replace(/\)+$/u, "")
    .toLowerCase();
  if (!name || QUIET.has(name)) return null;
  const action = programAction(name, args, piped);
  if (action !== null) return action;
  return !piped && /^[a-z][\w.-]{1,30}$/iu.test(name) && !/^['"[]|[=(),]/u.test(first)
    ? { kind: "run", target: name }
    : null;
}

/** `cmd /c "…"` or `bash -lc '…'` inside a longer command: what it runs is the command. */
function nestedScript(statement: string): string | null {
  const nested =
    /^(?:\S*[\\/])?(?:cmd(?:\.exe)?\s+(?:\/[a-bd-z]\s+)*\/c|(?:ba|z)?sh\s+-\w*c|(?:pwsh|powershell)(?:\.exe)?\s+.*?-c(?:ommand)?)\s+(["'])(.*)\1$/isu.exec(
      statement,
    );
  return nested?.[2] ?? null;
}

function collect(
  script: string,
  actions: Map<Kind, Action>,
  variables: Map<string, string>,
  depth: number,
) {
  let piped = false;
  for (const statement of statements(script)) {
    if (statement === "|") {
      piped = true;
      continue;
    }
    if (statement === HERE_STRING) continue;
    const nested = depth < 2 ? nestedScript(statement) : null;
    if (nested !== null) {
      collect(nested, actions, variables, depth + 1);
      piped = false;
      continue;
    }
    const action = statementAction(statement, piped, variables);
    piped = false;
    if (action === null) continue;
    const same = actions.get(action.kind);
    const differs = same !== undefined && same.target !== action.target;
    actions.set(action.kind, differs ? { kind: action.kind } : action);
  }
}

function commandActions(command: string): ReadonlyArray<Action> {
  const actions = new Map<Kind, Action>();
  collect(commandDisplayText(command).slice(0, MAX_SCRIPT), actions, new Map(), 0);
  // A pause between two things is not one of them.
  if (actions.size > 1) actions.delete("wait");
  // Staging is a part of committing.
  if (actions.has("commit") && actions.get("run")?.target === "git add") actions.delete("run");
  return [...actions.values()].sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind));
}

/** Whether a command does more than look: it changes, runs, builds or sends something. */
export function commandDoesWork(command: string): boolean {
  const [first] = commandActions(command);
  return first !== undefined && RANK.indexOf(first.kind) < RANK.indexOf("changes");
}

function actionLabel({ kind, target }: Action, resolve: M): string {
  switch (kind) {
    case "delete":
      return resolve(msg("Delete files"));
    case "push":
      return resolve(msg("Push commits"));
    case "commit":
      return resolve(msg("Commit changes"));
    case "merge":
      return resolve(msg("Merge changes"));
    case "worktree":
      return resolve(msg("Switch or restore the Git working tree"));
    case "install":
      return resolve(msg("Install packages"));
    case "stop":
      return resolve(msg("Stop a process"));
    case "remote":
      return resolve(msg("Work on a remote computer"));
    case "test":
      return target ? resolve(msg`Run tests in ${{ target }}`) : resolve(msg("Run tests"));
    case "build":
      return resolve(msg("Build the project"));
    case "check":
      return resolve(msg("Check the code"));
    case "format":
      return resolve(msg("Format the code"));
    case "code":
      return target ? resolve(msg`Run ${{ language: target }} code`) : resolve(msg("Run code"));
    case "write":
      return resolve(msg("Write files"));
    case "github":
      return resolve(msg("Use the GitHub CLI"));
    case "docker":
      return resolve(msg("Use Docker"));
    case "request":
      return target ? resolve(msg`Request ${{ target }}`) : resolve(msg("Request a URL"));
    case "script":
    case "run":
      return target ? resolve(msg`Run ${{ target }}`) : resolve(msg("Run scripts"));
    case "changes":
      return resolve(msg("View changes"));
    case "commitView":
      return target ? resolve(msg`View commit ${{ target }}`) : resolve(msg("View commits"));
    case "history":
      return resolve(msg("View Git history"));
    case "search":
      return target ? resolve(msg`Search for “${{ target }}”`) : resolve(msg("Search files"));
    case "read":
      return target ? resolve(msg`Read ${{ target }}`) : resolve(msg("Read files"));
    case "fetch":
      return resolve(msg("Fetch from the Git remote"));
    case "status":
      return resolve(msg("Check Git status"));
    case "list":
      return resolve(msg("List files"));
    case "processes":
      return resolve(msg("Look at running processes"));
    case "wait":
      return resolve(msg("Wait"));
  }
}

/**
 * A title for a command its agent did not describe, from what the command itself runs. It says
 * what was started, never how it ended. Undefined for a short command that names nothing known.
 */
export function commandSummary(command: string, resolve: M = mSource): string | undefined {
  const actions = commandActions(command);
  const [first, second] = actions.map((action) => actionLabel(action, resolve));
  if (first === undefined) {
    const text = commandDisplayText(command);
    return text.length > MAX_PLAIN || text.includes("\n") ? resolve(msg("Run scripts")) : undefined;
  }
  if (second === undefined) return first;
  const more = actions.length - 2;
  return more === 0
    ? resolve(msg`${{ first }}, ${{ second }}`)
    : resolve(msg`${{ first }}, ${{ second }} and ${{ more }} more`);
}
