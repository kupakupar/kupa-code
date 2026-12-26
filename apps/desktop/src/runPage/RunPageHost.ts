// oxlint-disable effecttsgo/node-builtin-import -- Files are streamed from Electron's protocol callback, outside any Effect fiber.
// oxlint-disable effecttsgo/global-timers -- The page is watched for as long as its process lives, not for one IPC request.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";

import type {
  RunPageBlocked,
  RunPageInput,
  RunPageResult,
  RunPageStatus,
} from "@t3tools/contracts";
import * as Electron from "electron";

import { openRunPageGate, type RunPageGate } from "./RunPageGate.ts";
import { findPageRoute, routeTo, usesProxy } from "./RunPageNetwork.ts";
import {
  contentTypeOf,
  findRunPageFile,
  isLocalAbsolutePath,
  isPublicAnswer,
  isRunnableName,
  isSamePlace,
  isSharedFolder,
  reachesPrivateNetwork,
  RUN_PAGE_SCHEME,
  type RunPageFolder,
  runPageContentPolicy,
  type RunPagePlaces,
} from "./RunPagePolicy.ts";

/** In memory only. The offline one can never be switched online, so a page cannot outlive its limits. */
const PARTITIONS = { offline: "kupa-run-offline", online: "kupa-run-online" } as const;
const MEMORY_LIMIT_MB = 1_536;
const STORAGE_LIMIT_BYTES = 256 * 1024 * 1024;
const QUIET_AFTER_MS = 5_000;
const LOADING_QUIET_AFTER_MS = 15_000;
const STOP_AFTER_MS = 60_000;
const WATCH_EVERY_MS = 1_500;
const ROUTE_EVERY_MS = 4_000;
const REPORT_LIMIT = 50;
const PING_WORLD = 7_341;
/** Nothing listens here, so whatever slips past the request filter still has no way out. */
const DEAD_PROXY = "socks5://127.0.0.1:1";

type StopReason = NonNullable<RunPageStatus["reason"]>;

interface Run {
  readonly id: string;
  readonly network: boolean;
  readonly partition: string;
  readonly url: string;
  readonly page: RunPageFolder | { readonly text: string; readonly type: string };
  readonly blocked: RunPageBlocked[];
  readonly errors: string[];
  contents: Electron.WebContents | null;
  /** When the page was last asked to answer, while it has not. */
  askedAt: number | null;
  isQuiet: boolean;
  memoryMb: number;
  /** The last check could not rule a proxy out, so nothing more goes out until one does. */
  isCutOff: boolean;
  stopped: StopReason | null;
}

let current: Run | null = null;
/** How the last page ended, for a window that asks only after it is gone. */
let ended: { readonly id: string; readonly status: RunPageStatus } | null = null;
let queue: Promise<unknown> = Promise.resolve();
let gate: Promise<RunPageGate> | null = null;
const sessions = new Map<string, Promise<Electron.Session>>();

/** The run a partition belongs to. The other partition may still have callbacks on the way. */
const runIn = (network: boolean) => (current?.network === network ? current : null);

const isOver = (run: Run) => current !== run || run.stopped !== null;

const ownUrl = (run: Run | null, url: string) =>
  run !== null && url.startsWith(`${RUN_PAGE_SCHEME}://${run.id}/`);

function report(run: Run | null, kind: RunPageBlocked["kind"], target: string) {
  if (run === null || run.blocked.length >= REPORT_LIMIT) return;
  const short = target.slice(0, 500);
  if (run.blocked.some((item) => item.kind === kind && item.target === short)) return;
  run.blocked.push({ kind, target: short });
}

const isDirect = async (addresses: readonly string[]) => (await routeTo(addresses)) === "direct";

/** Lets the page connect to a site only at the addresses found public here. */
async function mayReach(run: Run, session: Electron.Session, url: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // A trusted certificate rules out most local devices, should a name lead to one after all.
  if (!/^(?:https|wss):$/.test(parsed.protocol)) return false;
  const verdict = reachesPrivateNetwork(parsed.hostname);
  if (verdict === true) return false;
  try {
    const addresses =
      verdict === false
        ? [parsed.hostname.replace(/^\[|\]$/g, "")]
        : (await session.resolveHost(verdict.resolve)).endpoints.map(({ address }) => address);
    // A VPN may take over this address alone.
    if (!isPublicAnswer(addresses) || !(await isDirect(addresses)) || (await usesProxy(url))) {
      return false;
    }
    const opened = await gate;
    // The page may have ended or been cut off meanwhile, and the next one must not inherit this.
    if (isOver(run) || run.isCutOff) return false;
    opened?.admit(`${parsed.hostname}:${parsed.port || "443"}`, addresses);
    return true;
  } catch {
    return false;
  }
}

function readablePath(pathname: string) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

const refused = (status: number) =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });

/** An undeclared page would otherwise be read in the system's legacy encoding. */
async function htmlType(path: string, type: string) {
  if (!type.startsWith("text/html")) return type;
  const file = await NodeFSP.open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(1_024), 0, 1_024, 0);
    return /charset/i.test(buffer.toString("latin1", 0, bytesRead)) ||
      (buffer[0] === 0xff && buffer[1] === 0xfe)
      ? type
      : `${type}; charset=utf-8`;
  } finally {
    await file.close();
  }
}

function pageHeaders(run: Run, type: string) {
  return new Headers({
    "content-type": type,
    "content-security-policy": runPageContentPolicy(run.network),
    "x-content-type-options": "nosniff",
    "x-dns-prefetch-control": "off",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  });
}

function byteRange(header: string | null, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (match === null || (match[1] === "" && match[2] === "")) return null;
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === "" || match[2] === "" ? size - 1 : Math.min(size - 1, Number(match[2]));
  return start > end || start >= size ? "unsatisfiable" : { start, end };
}

async function serve(request: Request, network: boolean): Promise<Response> {
  const run = runIn(network);
  if (run === null || run.stopped !== null || !ownUrl(run, request.url)) return refused(404);
  if (request.method !== "GET" && request.method !== "HEAD") return refused(405);
  const { pathname } = new URL(request.url);
  if ("text" in run.page) {
    if (pathname !== "/") {
      report(run, "file", readablePath(pathname));
      return refused(404);
    }
    return new Response(request.method === "HEAD" ? null : run.page.text, {
      headers: pageHeaders(run, run.page.type),
    });
  }
  const found = await findRunPageFile(run.page, pathname);
  if (isOver(run)) return refused(404);
  if (found.status !== "found") {
    // Browsers ask for this on their own.
    if (pathname !== "/favicon.ico")
      report(run, found.status === "denied" ? "file" : "missing", readablePath(pathname));
    return refused(found.status === "denied" ? 403 : 404);
  }
  try {
    const { size } = await NodeFSP.stat(found.path);
    const headers = pageHeaders(run, await htmlType(found.path, found.type));
    headers.set("accept-ranges", "bytes");
    const range = byteRange(request.headers.get("range"), size);
    if (range === "unsatisfiable") {
      headers.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    headers.set("content-length", String(size === 0 ? 0 : end - start + 1));
    if (range !== null) headers.set("content-range", `bytes ${start}-${end}/${size}`);
    const body =
      request.method === "HEAD" || size === 0
        ? null
        : (NodeStream.Readable.toWeb(
            NodeFS.createReadStream(found.path, { start, end }),
          ) as ReadableStream<Uint8Array>);
    return new Response(body, { status: range === null ? 200 : 206, headers });
  } catch {
    return refused(404);
  }
}

async function openSession(network: boolean): Promise<Electron.Session> {
  const session = Electron.session.fromPartition(network ? PARTITIONS.online : PARTITIONS.offline, {
    cache: false,
  });
  session.setSpellCheckerEnabled(false);
  session.setUserAgent(session.getUserAgent().replace(/ (?:Electron|kupa[^/ ]*)\/\S+/gi, ""));
  const { proxyRules } = network
    ? await (gate ??= openRunPageGate(isDirect))
    : { proxyRules: DEAD_PROXY };
  await session.setProxy({
    mode: "fixed_servers",
    proxyRules,
    proxyBypassRules: "<-loopback>",
  });
  session.protocol.handle(RUN_PAGE_SCHEME, (request) => serve(request, network));
  session.webRequest.onBeforeRequest((details, callback) => {
    const { url } = details;
    const run = runIn(network);
    if (ownUrl(run, url) || /^(?:data|blob):/i.test(url)) return callback({});
    // Even looking a site up would tell the outside something, so this comes first.
    if (!network || run === null || isOver(run) || run.isCutOff) {
      report(run, "network", url);
      return callback({ cancel: true });
    }
    void mayReach(run, session, url).then((allowed) => {
      if (!allowed) report(run, "network", url);
      callback({ cancel: !allowed || isOver(run) });
    });
  });
  // Fullscreen fills only the preview's own box; see disableHtmlFullscreenWindowResize below.
  session.setPermissionRequestHandler((_contents, permission, callback) => {
    if (permission !== "fullscreen") report(runIn(network), "permission", permission);
    callback(permission === "fullscreen");
  });
  session.setPermissionCheckHandler((_contents, permission) => permission === "fullscreen");
  session.setDevicePermissionHandler(() => false);
  session.on("will-download", (event, item) => {
    event.preventDefault();
    report(runIn(network), "download", item.getFilename());
  });
  return session;
}

function sessionFor(network: boolean) {
  const partition = network ? PARTITIONS.online : PARTITIONS.offline;
  let session = sessions.get(partition);
  if (session === undefined) {
    session = openSession(network);
    sessions.set(partition, session);
    // A half-configured session must not be reused.
    session.catch(() => {
      sessions.delete(partition);
      if (network) gate = null;
    });
  }
  return session;
}

function halt(run: Run, reason: StopReason) {
  if (run.stopped !== null) return;
  run.stopped = reason;
  if (run.network) void gate?.then(({ shut }) => shut());
  const contents = run.contents;
  if (contents === null || contents.isDestroyed()) return;
  // A busy page ignores a polite close, so end its process first.
  if (!contents.isCrashed()) contents.forcefullyCrashRenderer();
  contents.close({ waitForBeforeUnload: false });
}

async function dispose(run: Run) {
  halt(run, "closed");
  if (current === run) {
    current = null;
    ended = { id: run.id, status: statusOf(run) };
  }
  const session = await sessionFor(run.network);
  await Promise.allSettled([
    session.clearStorageData(),
    session.clearCache(),
    session.clearAuthCache(),
    session.closeAllConnections(),
  ]);
}

/** Opening and closing never overlap: at most one page runs, and the last one is gone before the next. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

const GATHERING = [
  "desktop",
  "documents",
  "downloads",
  "pictures",
  "music",
  "videos",
  "temp",
] as const;

/** On every system at once. Those of another system are not there and drop out. */
const SYSTEM_FOLDERS = [
  ...["LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "SystemRoot"].flatMap(
    (name) => process.env[name] ?? [],
  ),
  "/Library",
  "/etc",
  "/opt",
  "/private",
  "/usr",
  "/var",
];

/** The real folders behind these. One the system does not have is left out. */
async function realFolders(paths: ReadonlyArray<() => string>): Promise<string[]> {
  const found = await Promise.allSettled(paths.map(async (path) => NodeFSP.realpath(path())));
  return found.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

async function places(): Promise<RunPagePlaces> {
  const home = await NodeFSP.realpath(NodeOS.homedir()).catch(() => NodeOS.homedir());
  const [gathering, appData] = await Promise.all([
    realFolders(GATHERING.map((name) => () => Electron.app.getPath(name))),
    realFolders([
      () => NodePath.join(home, "AppData"),
      () => NodePath.join(home, "Library"),
      () => Electron.app.getPath("appData"),
      ...SYSTEM_FOLDERS.map((path) => () => path),
    ]),
  ]);
  return { home, gathering, appData };
}

/** The project a page was opened in, unless its path leads somewhere else. */
async function openedProject(path: string | undefined): Promise<string | null> {
  if (path === undefined || !isLocalAbsolutePath(path)) return null;
  const real = await NodeFSP.realpath(path).catch(() => null);
  return real !== null && isSamePlace(path, real) ? real : null;
}

async function locate(
  source: RunPageInput["source"],
): Promise<{ readonly page: Run["page"]; readonly path: string } | "missing" | "unsupported"> {
  if (source.kind === "text") {
    const type = contentTypeOf(source.name);
    if (type === null || !isRunnableName(source.name)) return "unsupported";
    return { page: { text: source.text, type: `${type.split(";")[0]}; charset=utf-8` }, path: "/" };
  }
  if (!isLocalAbsolutePath(source.path)) return "unsupported";
  let entry: string;
  try {
    entry = await NodeFSP.realpath(source.path);
    if (!(await NodeFSP.stat(entry)).isFile()) return "missing";
  } catch {
    return "missing";
  }
  const name = NodePath.basename(entry);
  if (!isLocalAbsolutePath(entry) || !isRunnableName(name)) return "unsupported";
  const folder = NodePath.dirname(entry);
  const isAlone =
    !isSamePlace(source.path, entry) ||
    isSharedFolder(folder, await places(), await openedProject(source.project));
  return {
    page: { root: isAlone ? null : folder, entry },
    path: name.toLowerCase() === "index.html" ? "/" : `/${encodeURIComponent(name)}`,
  };
}

/** A proxy or VPN decides where a site leads, and may lead to this computer or its network. */
export const canRunPageOnline = async (): Promise<boolean> => (await findPageRoute()) === "direct";

export const openRunPage = (input: RunPageInput): Promise<RunPageResult> =>
  inTurn(async () => {
    const located = await locate(input.source);
    if (typeof located === "string") return { status: located };
    if (current !== null) await dispose(current);
    await sessionFor(input.network);
    if (input.network && !(await canRunPageOnline())) return { status: "proxied" };
    const id = NodeCrypto.randomUUID();
    const run: Run = {
      id,
      network: input.network,
      partition: input.network ? PARTITIONS.online : PARTITIONS.offline,
      url: `${RUN_PAGE_SCHEME}://${id}${located.path}`,
      page: located.page,
      blocked: [],
      errors: [],
      contents: null,
      askedAt: null,
      isQuiet: false,
      memoryMb: 0,
      isCutOff: false,
      stopped: null,
    };
    current = run;
    return {
      status: "ready",
      id,
      url: run.url,
      partition: run.partition,
      folder: "text" in run.page ? null : run.page.root,
    };
  });

export const closeRunPage = (id: string): Promise<void> =>
  inTurn(async () => {
    if (current?.id === id) await dispose(current);
  });

function ask(run: Run, contents: Electron.WebContents) {
  run.askedAt = performance.now();
  contents
    .executeJavaScriptInIsolatedWorld(PING_WORLD, [
      { code: "navigator.storage?.estimate().then((e) => e.usage ?? 0, () => 0)" },
    ])
    .then(
      (usage: unknown) => {
        run.askedAt = null;
        if (typeof usage === "number" && usage > STORAGE_LIMIT_BYTES) halt(run, "memory");
      },
      () => {
        run.askedAt = null;
      },
    );
}

function measure(contents: Electron.WebContents) {
  let processes: Set<number>;
  try {
    processes = new Set(
      contents.mainFrame.framesInSubtree.map((frame) => frame.osProcessId).filter((pid) => pid > 0),
    );
  } catch {
    // The frame goes away a moment before the page counts as gone.
    return 0;
  }
  let kilobytes = 0;
  for (const metric of Electron.app.getAppMetrics()) {
    if (processes.has(metric.pid)) kilobytes += metric.memory.workingSetSize;
  }
  return Math.round(kilobytes / 1_024);
}

/** Holds the limits here, whether or not the app's own window still asks about the page. */
function watch(run: Run, contents: Electron.WebContents) {
  let routeAskedAt = 0;
  const timer = setInterval(() => {
    if (isOver(run) || contents.isDestroyed()) return clearInterval(timer);
    if (run.network && performance.now() - routeAskedAt > ROUTE_EVERY_MS) {
      routeAskedAt = performance.now();
      // A moment without any network says nothing about a proxy, so the page stays, cut off.
      void findPageRoute().then(async (route) => {
        if (route === "proxied") halt(run, "proxied");
        if (isOver(run)) return;
        run.isCutOff = route !== "direct";
        if (run.isCutOff) (await gate)?.shut();
      });
    }
    run.memoryMb = measure(contents);
    run.isQuiet = false;
    if (run.memoryMb > MEMORY_LIMIT_MB) return halt(run, "memory");
    if (run.askedAt === null) return ask(run, contents);
    const waited = performance.now() - run.askedAt;
    run.isQuiet =
      waited > (contents.isLoadingMainFrame() ? LOADING_QUIET_AFTER_MS : QUIET_AFTER_MS);
    if (waited > STOP_AFTER_MS) halt(run, "stuck");
  }, WATCH_EVERY_MS);
}

const statusOf = (run: Run): RunPageStatus => ({
  state: run.stopped !== null ? "stopped" : run.isQuiet ? "stuck" : "running",
  reason: run.stopped,
  isCutOff: run.isCutOff,
  memoryMb: run.memoryMb,
  blocked: [...run.blocked],
  errors: [...run.errors],
});

export function readRunPage(id: string): RunPageStatus {
  if (current?.id === id) return statusOf(current);
  if (ended?.id === id) return ended.status;
  return {
    state: "stopped",
    reason: "closed",
    isCutOff: false,
    memoryMb: 0,
    blocked: [],
    errors: [],
  };
}

export const isRunPagePartition = (partition: string | undefined) =>
  partition === PARTITIONS.offline || partition === PARTITIONS.online;

/** Whether this attachment is the page just opened. Its preferences are replaced, never merged. */
export function admitRunPage(
  webPreferences: Electron.WebPreferences,
  params: Record<string, string>,
): boolean {
  if (
    current === null ||
    current.contents !== null ||
    current.stopped !== null ||
    params.partition !== current.partition ||
    params.src !== current.url
  ) {
    return false;
  }
  delete webPreferences.preload;
  delete webPreferences.enableBlinkFeatures;
  Object.assign(webPreferences, {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,
    plugins: false,
    devTools: false,
    disableDialogs: true,
    navigateOnDragDrop: false,
    disableHtmlFullscreenWindowResize: true,
    autoplayPolicy: "document-user-activation-required",
    zoomMode: "isolated",
    // A prefetched name is looked up without passing the request filter or the proxy, so a page
    // could spell out data in it.
    additionalArguments: ["--blink-settings=dnsPrefetchingEnabled=false"],
  } satisfies Electron.WebPreferences & { zoomMode: string });
  return true;
}

const REFUSED_URL = /'([a-z][a-z0-9+.-]*:[^']+)'/i;

/** Takes over a guest that belongs to a run. False means the guest is someone else's. */
export function adoptRunPage(contents: Electron.WebContents): boolean {
  const run = current;
  const partition = Object.values(PARTITIONS).find(
    (name) => sessions.has(name) && Electron.session.fromPartition(name) === contents.session,
  );
  if (partition === undefined) return false;
  if (run === null || run.contents !== null || run.partition !== partition) {
    contents.close();
    return true;
  }
  run.contents = contents;
  watch(run, contents);
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.setWindowOpenHandler(({ url }) => {
    report(run, "popup", url);
    return { action: "deny" };
  });
  const keepHome = (event: { preventDefault(): void; url: string; isMainFrame: boolean }) => {
    if (!event.isMainFrame || ownUrl(run, event.url)) return;
    event.preventDefault();
    report(run, "navigation", event.url);
  };
  contents.on("will-frame-navigate", keepHome);
  contents.on("will-redirect", keepHome);
  contents.on("select-client-certificate", (event, _url, _list, callback) => {
    event.preventDefault();
    // Electron cancels on an absent certificate, which its types leave out.
    Reflect.apply(callback, undefined, []);
  });
  contents.on("console-message", ({ level, message, lineNumber, sourceId }) => {
    if (level !== "error") return;
    // Requests the content policy refuses never reach the request filter.
    if (message.includes("Content Security Policy")) {
      const url = REFUSED_URL.exec(message)?.[1];
      if (url !== undefined) report(run, "network", url);
      return;
    }
    if (run.errors.length >= REPORT_LIMIT) return;
    const file = sourceId.replace(/^.*\//, "");
    const place = file === "" ? "" : ` (${file}:${lineNumber})`;
    run.errors.push(`${message.slice(0, 1_000)}${place}`);
  });
  contents.on("render-process-gone", (_event, { reason }) => {
    run.stopped ??= reason === "oom" ? "memory" : "crashed";
  });
  contents.once("destroyed", () => {
    if (current === run) void inTurn(() => dispose(run));
  });
  return true;
}
