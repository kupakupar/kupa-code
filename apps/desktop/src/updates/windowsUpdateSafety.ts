// oxlint-disable effecttsgo/node-builtin-import -- Native Windows updater boundary, including SQLite's online backup API.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";
import * as NodeTimersPromises from "node:timers/promises";
import { stableVersion } from "./kupaRelease.ts";
import { getAppCacheDir } from "electron-updater/out/AppAdapter.js";
import type { DesktopUpdateState } from "@t3tools/contracts";

type Hold = NonNullable<DesktopUpdateState["installHold"]>;
type Signature = NonNullable<DesktopUpdateState["packageSignature"]>;
export interface WindowsSafety {
  readonly verify: (version: string) => Promise<Signature>;
  readonly confirm: (version: string, signature: Signature) => Promise<boolean>;
  readonly check: (stateDir: string, final: boolean, offline: boolean) => Promise<Hold | undefined>;
  readonly snapshot: (
    stateDir: string,
    from: string,
    to: string,
    offline: boolean,
  ) => Promise<void>;
}

async function digest(path: string) {
  const hash = NodeCrypto.createHash("sha512");
  for await (const chunk of NodeFS.createReadStream(path)) hash.update(chunk);
  return hash.digest("base64");
}

export async function verifyBytes(path: string, size: number, sha512: string) {
  const file = await NodeFSP.lstat(path);
  if (!file.isFile() || file.size !== size || (await digest(path)) !== sha512)
    throw new Error("Kupa installer failed size or SHA-512 verification");
}

export async function authenticode(path: string): Promise<Signature> {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("Windows signature verification unavailable");
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
    NodePath.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='Stop'; $a=Get-AuthenticodeSignature -LiteralPath $env:KUPA_PACKAGE; $b=Get-AuthenticodeSignature -LiteralPath $env:KUPA_HOST; if($b.Status -eq 'Valid' -and ($a.Status -ne 'Valid' -or $a.SignerCertificate.Subject -ne $b.SignerCertificate.Subject)){exit 1}; if($b.Status -notin @('Valid','NotSigned')){exit 1}; $a.Status.ToString()",
    ],
    {
      env: {
        SystemRoot: root,
        PATH: NodePath.join(root, "System32"),
        KUPA_PACKAGE: path,
        KUPA_HOST: process.execPath,
      },
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 4096,
    },
  );
  if (stdout.trim() === "Valid") return "signed";
  if (stdout.trim() === "NotSigned") return "unsigned";
  throw new Error("Untrusted Windows installer signature");
}

// A question in message mode outlives its agent and waits for a new message, so a restart keeps it.
function active(db: NodeSqlite.DatabaseSync) {
  return (
    db
      .prepare(`SELECT
    EXISTS(SELECT 1 FROM workflow_runs WHERE status IN ('running','waiting')) OR
    EXISTS(SELECT 1 FROM orchestration_v2_projection_runs WHERE status IN ('queued','preparing','starting','running','waiting')) OR
    EXISTS(SELECT 1 FROM orchestration_v2_projection_provider_turns WHERE status IN ('pending','running')) OR
    EXISTS(SELECT 1 FROM orchestration_v2_projection_subagents WHERE status IN ('pending','running','waiting')) OR
    EXISTS(SELECT 1 FROM orchestration_v2_projection_runtime_requests WHERE status='pending'
      AND COALESCE(json_extract(payload_json,'$.responseCapability.type'),'live')<>'message') OR
    EXISTS(SELECT 1 FROM orchestration_v2_effect_outbox WHERE status IN ('pending','running'))
    AS busy`)
      .get()?.busy !== 0
  );
}
function database(dir: string) {
  return NodePath.join(dir, "statev2.sqlite");
}

export function hasUpdateSpace(
  dataFree: number,
  installFree: number,
  dbBytes: number,
  sameDisk: boolean,
) {
  const snapshotBytes = dbBytes + 64 * 1024 * 1024;
  const stagedBytes = 1536 * 1024 * 1024;
  return dataFree > snapshotBytes && installFree > stagedBytes + (sameDisk ? snapshotBytes : 0);
}

type InstallFailure = NonNullable<NonNullable<DesktopUpdateState["lastInstall"]>["reason"]>;

export function readInstallFailure(ini: string, version: string): InstallFailure | undefined {
  if (!stableVersion(version)) return;
  const section = ini
    .replace(/^\uFEFF/, "")
    .split(/^\[install\]\s*$/im)[1]
    ?.split(/^\[/m)[0];
  if (!section || section.match(/^version=(.*)$/im)?.[1]?.trim() !== version) return;
  const reason = section.match(/^reason=(.*)$/im)?.[1]?.trim();
  return reason === "in-use" || reason === "unpack" || reason === "replace" ? reason : undefined;
}

export async function inspectInstall(cache: string | undefined, version: string, applied: boolean) {
  if (!cache || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(cache)) return;
  const dir = NodePath.join(getAppCacheDir(), cache);
  if (!(await NodeFSP.lstat(dir)).isDirectory()) return;
  if (applied) {
    const file = await NodeFSP.lstat(NodePath.join(dir, "previous-installer.exe"));
    if (file.isFile() && file.size > 0) return { previous: true };
    return;
  }
  const path = NodePath.join(dir, "install-error.ini");
  const stat = await NodeFSP.lstat(path);
  if (!stat.isFile() || stat.size > 4096) return;
  const raw = await NodeFSP.readFile(path);
  const reason = readInstallFailure(
    raw.toString(raw[0] === 255 && raw[1] === 254 ? "utf16le" : "utf8"),
    version,
  );
  if (!reason) return;
  await NodeFSP.unlink(path).catch(() => undefined);
  return { reason };
}

function checkHomeReleased(stateDir: string) {
  const lock = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, "server-owner.sqlite"), {
    readOnly: true,
  });
  try {
    lock.exec("PRAGMA busy_timeout=0");
    lock.prepare("SELECT count(*) FROM sqlite_master").get();
  } finally {
    lock.close();
  }
}

async function pruneSnapshots(dir: string, keep: string) {
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name === keep ||
      !/^(?:verified|pending)-[a-zA-Z0-9]{6}$/.test(entry.name)
    )
      continue;
    const path = NodePath.join(dir, entry.name);
    const files = await NodeFSP.readdir(path, { withFileTypes: true });
    if (
      files.some(
        (file) =>
          !file.isFile() ||
          ![
            "statev2.sqlite",
            "statev2.sqlite-shm",
            "statev2.sqlite-wal",
            "checkpoint.json",
          ].includes(file.name),
      )
    )
      continue;
    if (!files.some((file) => file.name === "checkpoint.json")) continue;
    const metadata = NodePath.join(path, "checkpoint.json");
    if ((await NodeFSP.lstat(metadata)).size > 4096) continue;
    const marker: unknown = JSON.parse(await NodeFSP.readFile(metadata, "utf8"));
    if (
      !marker ||
      typeof marker !== "object" ||
      !("format" in marker) ||
      marker.format !== "kupa-update-backup-v1"
    )
      continue;
    for (const file of files) await NodeFSP.unlink(NodePath.join(path, file.name));
    await NodeFSP.rmdir(path);
  }
}

// sqlite's synchronous busy_timeout would freeze the Electron event loop during a busy write.
export async function beginUpdateCheckpoint(db: NodeSqlite.DatabaseSync) {
  const deadline = performance.now() + 5000;
  while (true) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch (error) {
      if (
        !(error instanceof Error && "errcode" in error && error.errcode === 5) ||
        performance.now() >= deadline
      )
        throw error;
      await NodeTimersPromises.setTimeout(50);
    }
  }
}

export async function checkTasks(
  stateDir: string,
  final: boolean,
  offline = false,
): Promise<Hold | undefined> {
  if (offline) checkHomeReleased(stateDir);
  const path = database(stateDir);
  const file = await NodeFSP.lstat(path);
  if (!file.isFile()) throw new Error("Missing task database");
  const install = NodePath.dirname(process.execPath);
  const [disk, installDisk, folder] = await Promise.all([
    NodeFSP.statfs(stateDir),
    NodeFSP.statfs(install),
    NodeFSP.stat(install),
  ]);
  const db = new NodeSqlite.DatabaseSync(path, { readOnly: !final });
  try {
    // The server checks the admission marker inside its write transaction. Drain any
    // earlier writer before the last idle check, then release before graceful stop.
    if (final) await beginUpdateCheckpoint(db);
    if (!offline && active(db)) return { reason: "active-work" };
    const pages = Number(db.prepare("PRAGMA page_count").get()?.page_count);
    const pageSize = Number(db.prepare("PRAGMA page_size").get()?.page_size);
    if (
      !hasUpdateSpace(
        disk.bavail * disk.bsize,
        installDisk.bavail * installDisk.bsize,
        pages * pageSize,
        file.dev === folder.dev,
      )
    )
      return { reason: "disk-space" };
  } finally {
    db.close();
  }
}

function cursor(db: NodeSqlite.DatabaseSync) {
  return db.prepare("SELECT COALESCE(MAX(sequence),0) AS last FROM orchestration_events").get()
    ?.last;
}

export async function snapshotTasks(stateDir: string, from: string, to: string, offline = false) {
  checkHomeReleased(stateDir);
  const home = NodePath.join(stateDir, "update-backups");
  await NodeFSP.mkdir(home, { recursive: true, mode: 0o700 });
  if (!(await NodeFSP.lstat(home)).isDirectory()) throw new Error("Invalid backup directory");
  const folder = await NodeFSP.mkdtemp(NodePath.join(home, "pending-"));
  const target = database(folder);
  await NodeFSP.writeFile(
    NodePath.join(folder, "checkpoint.json"),
    JSON.stringify({ format: "kupa-update-backup-v1", pending: true }),
    { flag: "wx", mode: 0o600 },
  );
  const db = new NodeSqlite.DatabaseSync(database(stateDir), { readOnly: true });
  try {
    const sequence = cursor(db);
    if (typeof sequence !== "number" || (!offline && active(db)))
      throw new Error("No idle checkpoint");
    await NodeSqlite.backup(db, target);
    const copy = new NodeSqlite.DatabaseSync(target, { readOnly: true });
    try {
      if (
        copy.prepare("PRAGMA integrity_check(1)").get()?.integrity_check !== "ok" ||
        cursor(copy) !== sequence ||
        (!offline && active(copy)) ||
        cursor(db) !== sequence
      )
        throw new Error("Invalid recovery snapshot");
    } finally {
      copy.close();
    }
    const sha512 = await digest(target);
    await NodeFSP.writeFile(
      NodePath.join(folder, "checkpoint.json"),
      JSON.stringify({ format: "kupa-update-backup-v1", from, to, sequence, sha512, offline }),
      { flag: "w", mode: 0o600 },
    );
    const name = "verified-" + folder.slice(-6);
    await NodeFSP.rename(folder, NodePath.join(home, name));
    await pruneSnapshots(home, name).catch(() => undefined);
  } finally {
    db.close();
  }
}
