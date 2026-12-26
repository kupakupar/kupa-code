// oxlint-disable effecttsgo/node-builtin-import -- Path containment and address checks run inside Electron's request callbacks, outside any Effect fiber.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

export const RUN_PAGE_SCHEME = "kupa-run";

/** What a page may load from its folder. Anything else, such as keys and databases, stays closed. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".htm": "text/html",
  ".xhtml": "application/xhtml+xml",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".xml": "application/xml",
  ".vtt": "text/vtt; charset=utf-8",
  ".glsl": "text/plain; charset=utf-8",
  ".vert": "text/plain; charset=utf-8",
  ".frag": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".apng": "image/apng",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
};

const ENTRY_EXTENSIONS = new Set([".html", ".htm", ".xhtml", ".svg"]);
/** Data that names itself as secret. Code and styles keep names such as tokens.css. */
const SENSITIVE_NAME =
  /(?:credential|secret|token|passw(?:or)?d|passphrase|service[-_. ]?account|(?:private|api|access)[-_. ]?key|^auth\b).*\.(?:json|txt|md|csv|tsv|xml)$/i;

export const isRunnableName = (name: string) =>
  !name.startsWith(".") && ENTRY_EXTENSIONS.has(NodePath.extname(name).toLowerCase());

export const contentTypeOf = (name: string) =>
  CONTENT_TYPES[NodePath.extname(name).toLowerCase()] ?? null;

const inside = (root: string, path: string) => {
  const relative = NodePath.relative(root, path);
  return relative !== "" && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
};

/** A network path would send the user's Windows sign-in to that machine just by being opened. */
export const isLocalAbsolutePath = (path: string) =>
  NodePath.isAbsolute(path) && !/^[\\/]{2}/.test(path) && !path.includes("\0");

export interface RunPagePlaces {
  readonly home: string;
  /** The desktop, documents, downloads and the like, wherever the system keeps them. */
  readonly gathering: readonly string[];
  /** Where apps and the system keep files for themselves. */
  readonly appData: readonly string[];
}

/** The path from its first hidden folder on, empty when it has none. */
const hiddenPart = (path: string) => {
  const segments = path.split(NodePath.sep);
  const first = segments.findIndex((segment) => segment.startsWith("."));
  return first === -1 ? [] : segments.slice(first);
};

/**
 * Folders that hold far more than one page's files: a drive, the home folder and what is directly
 * in it, and the places where downloads and documents gather. What apps keep for themselves and
 * everything in a hidden folder counts too, however deep, unless it belongs to a Git project, as
 * worktrees do. Pages there run alone.
 */
export function isSharedFolder(
  folder: string,
  { home, gathering, appData }: RunPagePlaces,
  project: string | null,
): boolean {
  const holdsAll = (path: string) =>
    NodePath.dirname(path) === path ||
    [home, ...gathering].some((place) => path === place || inside(path, place));
  if (holdsAll(folder) || NodePath.dirname(folder) === home) return true;
  if (NodePath.basename(folder).startsWith(".")) return true;
  const app = appData.find((place) => folder === place || inside(place, folder));
  if (app === undefined && hiddenPart(folder).length === 0) return false;
  if (project === null || holdsAll(project)) return true;
  // An app may keep its settings in a repository. Projects and worktrees sit deeper than those.
  if (app !== undefined) {
    return !inside(app, project) || NodePath.relative(app, project).split(NodePath.sep).length <= 2;
  }
  const hidden = hiddenPart(project).length;
  return hidden > 0 && hidden <= 2;
}

/** The nearest folder, from this one up, that Git tracks as a project or worktree. */
export async function findGitProject(folder: string): Promise<string | null> {
  for (let path = folder; ; path = NodePath.dirname(path)) {
    const git = await NodeFSP.stat(NodePath.join(path, ".git")).catch(() => null);
    if (git !== null) return path;
    if (NodePath.dirname(path) === path) return null;
  }
}

/** A link inside a project can lead to a folder the user never meant to open to the page. */
export const isSamePlace = (asked: string, real: string) => {
  const path = NodePath.resolve(asked);
  return path === real || (NodePath.sep === "\\" && path.toLowerCase() === real.toLowerCase());
};

export interface RunPageFolder {
  /** Real path, or null when only the page itself may load. */
  readonly root: string | null;
  readonly entry: string;
}

export type RunPageLookup =
  | { readonly status: "found"; readonly path: string; readonly type: string }
  | { readonly status: "missing" | "denied" };

/** Maps a request path to a file, judging the resolved file so links and short names cannot escape. */
export async function findRunPageFile(
  folder: RunPageFolder,
  pathname: string,
): Promise<RunPageLookup> {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return { status: "denied" };
  }
  if (/[\0\\:]/.test(path)) return { status: "denied" };
  const entryType = contentTypeOf(folder.entry);
  if (path === "/" || path === `/${NodePath.basename(folder.entry)}`) {
    return entryType === null
      ? { status: "denied" }
      : { status: "found", path: folder.entry, type: entryType };
  }
  if (folder.root === null) return { status: "denied" };
  const wanted = NodePath.resolve(folder.root, `.${path}${path.endsWith("/") ? "index.html" : ""}`);
  if (!inside(folder.root, wanted)) return { status: "denied" };
  let real: string;
  try {
    real = await NodeFSP.realpath(wanted);
    if (!(await NodeFSP.stat(real)).isFile()) return { status: "missing" };
  } catch {
    return { status: "missing" };
  }
  if (!inside(folder.root, real)) return { status: "denied" };
  const segments = NodePath.relative(folder.root, real).split(NodePath.sep);
  const type = contentTypeOf(real);
  if (
    type === null ||
    segments.some((segment) => segment.startsWith(".")) ||
    SENSITIVE_NAME.test(segments.at(-1) ?? "")
  ) {
    return { status: "denied" };
  }
  return { status: "found", path: real, type };
}

/** Every range the public internet does not route, test and documentation networks included. */
const privateAddresses = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  privateAddresses.addSubnet(network, prefix, "ipv6");
}

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const value = mapped ?? address;
  const family = NodeNet.isIP(value);
  if (family === 4) return privateAddresses.check(value, "ipv4");
  // URL parsing rewrites mapped addresses in hex, so refuse the whole mapped and NAT64 ranges.
  if (family === 6) {
    return privateAddresses.check(value, "ipv6") || /^(?:::ffff:|64:ff9b:)/i.test(value);
  }
  return true;
}

/**
 * A name without any address may still resolve behind a proxy, so it does not count as public.
 * A proxy app may also make up a public address, which no check here can tell from a real one.
 */
export const isPublicAnswer = (addresses: readonly string[]) =>
  addresses.length > 0 && !addresses.some(isPrivateAddress);

/** True, false, or the name to resolve before deciding. */
export function reachesPrivateNetwork(hostname: string): boolean | { readonly resolve: string } {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "") return true;
  if (NodeNet.isIP(host) !== 0) return isPrivateAddress(host);
  if (!host.includes(".")) return true;
  if (/\.(?:localhost|local|lan|internal|home|home\.arpa)$/i.test(host)) return true;
  return { resolve: host };
}

export function runPageContentPolicy(network: boolean): string {
  const remote = network ? " https:" : "";
  return [
    `default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'${remote}`,
    `connect-src 'self' data: blob:${network ? " https: wss:" : ""}`,
    `frame-src 'self' data: blob:${remote}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}
