import { KUPA_REPOSITORY, KUPA_REPOSITORY_URL } from "@t3tools/shared/cliRelease";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";
import type { UpdateInfo } from "electron-updater";
import { parseUpdateInfo } from "electron-updater/out/providers/Provider.js";

const releaseApi = "https://api.github.com/repos/" + KUPA_REPOSITORY + "/releases/latest";
const latestPage = KUPA_REPOSITORY_URL + "/releases/latest";
const releasePage = KUPA_REPOSITORY_URL + "/releases/tag/v";
const downloads = KUPA_REPOSITORY_URL + "/releases/download/";
const stable = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
export const stableVersion = (version: string) => stable.test(version);
export const newerStable = (next: string, installed: string) =>
  stableVersion(next) && stableVersion(installed) && compareSemverVersions(next, installed) > 0;

export const officialUpdateFeed = (config: Readonly<Record<string, string>>) =>
  config.provider === "github" &&
  config.owner + "/" + config.repo === KUPA_REPOSITORY &&
  (config.channel === undefined || config.channel === "latest") &&
  (config.protocol === undefined || config.protocol === "https") &&
  (config.host === undefined || config.host === "github.com") &&
  (config.releaseType === undefined || config.releaseType === "release") &&
  config.token === undefined &&
  (config.private === undefined || config.private === "false");

export function loopbackFeed(url: string | undefined): string | undefined {
  if (!url || !/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}\/?$/.test(url)) return;
  try {
    const parsed = new URL(url);
    return parsed.port ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

export function permitsUpdateRequest(raw: string, local?: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return false;
    if (local !== undefined)
      return (
        url.origin === loopbackFeed(local) &&
        /^\/(?:latest\.yml|Kupa-Code-[\d.]+-(?:x64|arm64)\.exe)$/.test(url.pathname)
      );
    return (
      url.href === releaseApi ||
      url.href === latestPage ||
      // GitHub answers latestPage with a redirect to the release it names.
      (url.href.startsWith(releasePage) && stable.test(url.href.slice(releasePage.length))) ||
      (url.href.startsWith(downloads) &&
        /^\/[^/]+\/[^/]+\/releases\/download\/v?[\d.]+\/(?:latest\.yml|Kupa-Code-[\d.]+-(?:x64|arm64)\.exe)$/.test(
          url.pathname,
        )) ||
      (url.origin === "https://release-assets.githubusercontent.com" &&
        url.pathname.startsWith("/github-production-release-asset/"))
    );
  } catch {
    return false;
  }
}

function validInstaller(file: UpdateInfo["files"][number], version: string) {
  return (
    (file?.url === "Kupa-Code-" + version + "-x64.exe" ||
      file?.url === "Kupa-Code-" + version + "-arm64.exe") &&
    typeof file.size === "number" &&
    Number.isSafeInteger(file.size) &&
    file.size > 0 &&
    typeof file.sha512 === "string" &&
    /^[A-Za-z0-9+/]{86}==$/.test(file.sha512) &&
    Buffer.from(file.sha512, "base64").toString("base64") === file.sha512
  );
}

export interface KupaRelease {
  info: UpdateInfo;
  asset?: URL;
}

/** A release that was read and turned down, as opposed to one that could not be read. */
export class RefusedRelease extends Schema.TaggedError<RefusedRelease>()("RefusedRelease", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export async function readWindowsRelease(input: {
  readonly request: (url: URL) => Promise<string | null>;
  readonly currentVersion: string;
  readonly arch: string;
  readonly local?: string;
}): Promise<KupaRelease> {
  const local = loopbackFeed(input.local);
  if (input.local !== undefined && !local)
    throw new RefusedRelease({ detail: "Invalid simulation origin" });
  let base = local + "/";
  let tagVersion: string | undefined;
  let body: string | undefined;
  let assets: unknown[] | undefined;
  if (!local) {
    // GitHub's public latest-release endpoint also serves JSON to electron-updater.
    // A shared gateway can exhaust the API quota. Invalid metadata never triggers fallback.
    let fallback = false;
    const json = await input.request(new URL(releaseApi)).catch(() => {
      fallback = true;
      return input.request(new URL(latestPage));
    });
    if (!json || json.length > 4_000_000)
      throw new RefusedRelease({ detail: "Invalid Kupa release" });
    const data: unknown = JSON.parse(json);
    if (
      !data ||
      typeof data !== "object" ||
      !("tag_name" in data) ||
      typeof data.tag_name !== "string" ||
      (!fallback && (!("draft" in data) || !("prerelease" in data) || !("assets" in data))) ||
      ("draft" in data && data.draft !== false) ||
      ("prerelease" in data && data.prerelease !== false) ||
      ("assets" in data && !Array.isArray(data.assets))
    )
      throw new RefusedRelease({ detail: "Expected a public stable release" });
    tagVersion = data.tag_name.replace(/^v/, "");
    if (!stableVersion(tagVersion)) throw new RefusedRelease({ detail: "Invalid stable tag" });
    // Older releases may predate latest.yml. Never offer a same-version rebuild.
    if (!newerStable(tagVersion, input.currentVersion)) {
      return { info: { version: tagVersion, files: [], path: "", sha512: "", releaseDate: "" } };
    }
    base = downloads + data.tag_name + "/";
    if ("assets" in data && Array.isArray(data.assets)) assets = data.assets;
    if ("body" in data && typeof data.body === "string") body = data.body;
  }
  const requireAsset = (name: string, size?: number) => {
    if (
      assets &&
      !assets.some(
        (a: unknown) =>
          a &&
          typeof a === "object" &&
          "name" in a &&
          a.name === name &&
          "browser_download_url" in a &&
          a.browser_download_url === base + name &&
          (size === undefined || ("size" in a && a.size === size)),
      )
    ) {
      throw new RefusedRelease({ detail: "Missing or inconsistent Kupa release asset" });
    }
  };
  requireAsset("latest.yml");
  const url = new URL("latest.yml", base);
  const raw = await input.request(url);
  if (!raw || raw.length > 1_000_000)
    throw new RefusedRelease({ detail: "Invalid update manifest" });
  const manifest = parseUpdateInfo(raw, "latest.yml", url);
  const { version, files } = manifest;
  if (
    typeof version !== "string" ||
    !stableVersion(version) ||
    (tagVersion !== undefined && version !== tagVersion) ||
    !Array.isArray(files) ||
    !["x64", "arm64"].includes(input.arch)
  )
    throw new RefusedRelease({ detail: "Invalid Kupa release version" });
  const filename = "Kupa-Code-" + version + "-" + input.arch + ".exe";
  const file = files.find((entry) => entry?.url === filename);
  // The release workflow merges x64 and arm64, removing the single-architecture path and digest.
  if (
    !file ||
    typeof file.size !== "number" ||
    files.length > 2 ||
    !files.every((entry) => validInstaller(entry, version)) ||
    (files.length === 2 &&
      (files[0]?.url === files[1]?.url ||
        manifest.path !== undefined ||
        manifest.sha512 !== undefined)) ||
    (manifest.path !== undefined && manifest.path !== filename) ||
    (manifest.sha512 !== undefined && manifest.sha512 !== file.sha512) ||
    "packages" in manifest
  ) {
    throw new RefusedRelease({ detail: "Invalid Kupa installer name, size or SHA-512" });
  }
  for (const entry of files) requireAsset(entry.url, entry.size);
  // Never forward arbitrary package URLs, installer flags or fallback checksums from YAML.
  const info: UpdateInfo = {
    version,
    files: [{ url: filename, sha512: file.sha512, size: file.size }],
    path: filename,
    sha512: file.sha512,
    releaseDate: typeof manifest.releaseDate === "string" ? manifest.releaseDate : "",
    releaseNotes: body || (typeof manifest.releaseNotes === "string" ? manifest.releaseNotes : ""),
  };
  return { info, asset: new URL(filename, base) };
}
