// oxlint-disable effecttsgo/node-builtin-import -- Native SQLite fixtures exercise the actual filesystem, SHA-512 stream and file locks.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import {
  loopbackFeed,
  newerStable,
  officialUpdateFeed,
  permitsUpdateRequest,
  readWindowsRelease,
} from "./kupaRelease.ts";
import {
  beginUpdateCheckpoint,
  checkTasks,
  hasUpdateSpace,
  readInstallFailure,
  snapshotTasks,
  verifyBytes,
} from "./windowsUpdateSafety.ts";

const next = "0.1.19";
const name = "Kupa-Code-" + next + "-x64.exe";
const sha512 = NodeCrypto.createHash("sha512").update("fixture").digest("base64");
const base = "https://github.com/kupakupar/kupa-code/releases/download/v" + next + "/";
const asset = (filename: string) => ({
  name: filename,
  browser_download_url: base + filename,
  size: 7,
});
const release = {
  tag_name: "v" + next,
  draft: false,
  prerelease: false,
  assets: [asset(name), asset("latest.yml")],
  body: "发布说明",
};
const file = { url: name, sha512, size: 7 };
const manifest = { version: next, path: name, sha512, files: [file] };
const currentVersion = "0.1.18";
const arch = "x64";
const simulate = (data: unknown = release, yml: unknown = manifest) =>
  readWindowsRelease({
    currentVersion,
    arch,
    request: async (url) => JSON.stringify(url.pathname.endsWith("/latest") ? data : yml),
  });

describe("Kupa Windows release boundary", () => {
  it("pins the deployment, redirects and simulation port", () => {
    expect(officialUpdateFeed({ provider: "github", owner: "kupakupar", repo: "kupa-code" })).toBe(
      true,
    );
    expect(officialUpdateFeed({ provider: "github", owner: "pingdotgg", repo: "t3code" })).toBe(
      false,
    );
    for (const bad of [
      "http://localhost:0",
      "http://localhost:3456/path",
      "https://localhost:41",
      "http://127.0.0.1:65536",
      "http://localhost:3456@example.org",
    ])
      expect(loopbackFeed(bad)).toBeUndefined();
    expect(permitsUpdateRequest(base + name)).toBe(true);
    const releases = "https://github.com/kupakupar/kupa-code/releases";
    expect(permitsUpdateRequest(releases + "/latest")).toBe(true);
    expect(permitsUpdateRequest(releases + "/tag/v1.2.3")).toBe(true);
    expect(permitsUpdateRequest(releases + "/tag/v1.2.3/../../../../pingdotgg/t3code")).toBe(false);
    for (const bad of [
      base.replace("https", "http"),
      base.replace("kupakupar", "other"),
      base.replace("github.com", "github.com.example.org"),
      base.replace("github.com", "other@github.com"),
    ])
      expect(permitsUpdateRequest(bad + name)).toBe(false);
    const local = "http://127.0.0.1:45678";
    expect(permitsUpdateRequest(local + "/" + name, local)).toBe(true);
    expect(permitsUpdateRequest("http://127.0.0.1:45679/" + name, local)).toBe(false);
    expect(permitsUpdateRequest(base + name, local)).toBe(false);
    expect(permitsUpdateRequest(local + "/" + name)).toBe(false);
  });

  it("uses the exact stable asset and the original release notes", async () => {
    const result = await simulate();
    expect(result.asset?.href).toBe(base + name);
    expect(result.info.releaseNotes).toBe("发布说明");
    expect(result.info.files).toEqual([file]);
    expect(newerStable(next, currentVersion)).toBe(true);
    expect(newerStable("0.1.18+patch1", currentVersion)).toBe(false);
    expect(newerStable("0.1.19-rc.1", currentVersion)).toBe(false);
  });
  it("compares old or equal releases without fetching an absent manifest", async () => {
    for (const version of ["0.1.17", currentVersion]) {
      const calls: string[] = [];
      const result = await readWindowsRelease({
        currentVersion,
        arch,
        request: async (url) => {
          calls.push(url.href);
          return JSON.stringify({ ...release, tag_name: "v" + version, assets: [] });
        },
      });
      expect(calls).toHaveLength(1);
      expect(result.asset).toBeUndefined();
    }
  });
  it("checks both assets in a merged Windows feed and returns only the requested architecture", async () => {
    const arm = {
      url: name.replace("x64", "arm64"),
      size: 3,
      sha512: NodeCrypto.createHash("sha512").update("arm").digest("base64"),
    };
    const data = { ...release, assets: [...release.assets, { ...asset(arm.url), size: arm.size }] };
    const merged = { version: next, files: [file, arm] };
    for (const [platform, selected] of [
      ["x64", file],
      ["arm64", arm],
    ] as const) {
      const result = await readWindowsRelease({
        currentVersion,
        arch: platform,
        request: async (url) => JSON.stringify(url.pathname.endsWith("/latest") ? data : merged),
      });
      expect(result.asset?.href).toBe(base + selected.url);
      expect(result.info.files).toEqual([selected]);
      expect(result.info.sha512).toBe(selected.sha512);
    }
    await expect(simulate(release, merged)).rejects.toThrow();
    for (const broken of [
      { ...merged, path: name, sha512 },
      { ...merged, files: [arm] },
      { ...merged, files: [file, file] },
      { ...merged, files: [file, arm, arm] },
      { ...merged, files: [file, { ...arm, url: "../" + arm.url }] },
      { ...merged, files: [file, { ...arm, sha512: "bad" }] },
    ])
      await expect(simulate(data, broken)).rejects.toThrow();
  });
  it("keeps a rate-limited check on the same repository", async () => {
    const result = await readWindowsRelease({
      currentVersion,
      arch,
      request: async (url) => {
        if (url.host === "api.github.com") throw new Error("rate limited");
        if (url.href === "https://github.com/kupakupar/kupa-code/releases/latest")
          return JSON.stringify({ tag_name: "v" + next });
        if (url.href === base + "latest.yml") return JSON.stringify(manifest);
        throw new Error("unexpected location");
      },
    });
    expect(result.asset?.href).toBe(base + name);
  });
  it("rejects foreign paths, integrity mismatches, prereleases and web installers", async () => {
    for (const invalid of [
      { draft: true },
      { prerelease: true },
      { tag_name: "v0.1.19-rc.1" },
      { assets: [asset(name)] },
      { assets: [asset("latest.yml"), { ...asset(name), size: 1 }] },
    ]) {
      await expect(simulate({ ...release, ...invalid })).rejects.toThrow();
    }
    for (const invalid of [
      { version: "0.1.20" },
      { files: [file, file] },
      { files: [{ ...file, url: "https://example.org/" + name }] },
      { path: "../" + name },
      { sha512: "wrong" },
      { packages: {} },
      { files: [{ ...file, sha512: "short" }] },
    ]) {
      await expect(simulate(release, { ...manifest, ...invalid })).rejects.toThrow();
    }
  });
  it("binds a rollback notice to the attempted version", () => {
    const ini = "[install]\r\nversion=0.1.19\r\nreason=replace\r\n";
    expect(readInstallFailure(ini, next)).toBe("replace");
    expect(readInstallFailure(ini, currentVersion)).toBeUndefined();
    expect(readInstallFailure(ini.replace("replace", "other"), next)).toBeUndefined();
  });
  it("budgets for staging and the snapshot on shared and separate volumes", () => {
    const gb = 1024 ** 3;
    expect(hasUpdateSpace(2 * gb, 2 * gb, gb, true)).toBe(false);
    expect(hasUpdateSpace(2 * gb, 2 * gb, gb, false)).toBe(true);
    expect(hasUpdateSpace(gb, 2 * gb, gb, false)).toBe(false);
    expect(hasUpdateSpace(3 * gb, gb, gb, false)).toBe(false);
  });
  it("drains an existing writer and reads its committed status before closing admission", async () => {
    await using tmp = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "kupa-lock-"));
    const file = NodePath.join(tmp.path, "checkpoint.sqlite");
    using writer = new NodeSqlite.DatabaseSync(file);
    using reader = new NodeSqlite.DatabaseSync(file);
    writer.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE tasks(status TEXT); BEGIN IMMEDIATE; INSERT INTO tasks VALUES ('running')",
    );
    const checkpoint = beginUpdateCheckpoint(reader);
    writer.exec("COMMIT");
    await checkpoint;
    expect(reader.prepare("SELECT status FROM tasks").get()?.status).toBe("running");
    reader.exec("ROLLBACK");
  });
  it("refuses altered downloads and preserves WAL-backed tasks through a verified snapshot", async () => {
    await using tmp = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "kupa-upgrade-"),
    );
    const dir = tmp.path;
    const packagePath = NodePath.join(dir, name);
    await NodeFSP.writeFile(packagePath, "fixture");
    await verifyBytes(packagePath, 7, sha512);
    await NodeFSP.writeFile(packagePath, "changed");
    await expect(verifyBytes(packagePath, 7, sha512)).rejects.toThrow();
    using owner = new NodeSqlite.DatabaseSync(NodePath.join(dir, "server-owner.sqlite"));
    using db = new NodeSqlite.DatabaseSync(NodePath.join(dir, "statev2.sqlite"));
    db.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE orchestration_events(sequence INTEGER PRIMARY KEY); INSERT INTO orchestration_events VALUES(11)",
    );
    for (const table of [
      "projection_runs",
      "projection_provider_turns",
      "projection_subagents",
      "projection_runtime_requests",
      "effect_outbox",
    ]) {
      db.exec("CREATE TABLE orchestration_v2_" + table + "(status TEXT, payload_json TEXT)");
    }
    db.exec(
      "CREATE TABLE workflow_runs(status TEXT); INSERT INTO workflow_runs VALUES ('waiting')",
    );
    expect(await checkTasks(dir, true)).toEqual({ reason: "active-work" });
    db.exec("UPDATE workflow_runs SET status='completed'");
    const runs = "orchestration_v2_projection_runs";
    db.exec("INSERT INTO " + runs + "(status) VALUES ('running')");
    expect(await checkTasks(dir, false)).toEqual({ reason: "active-work" });
    owner.exec("BEGIN EXCLUSIVE");
    await expect(checkTasks(dir, true, true)).rejects.toThrow();
    owner.exec("ROLLBACK");
    await expect(snapshotTasks(dir, currentVersion, next)).rejects.toThrow();
    db.exec("UPDATE " + runs + " SET status='completed'");
    const question = (type: string) => JSON.stringify({ responseCapability: { type } });
    const requests = "orchestration_v2_projection_runtime_requests";
    db.prepare("INSERT INTO " + requests + " VALUES ('pending', ?)").run(question("live"));
    expect(await checkTasks(dir, false)).toEqual({ reason: "active-work" });
    db.prepare("UPDATE " + requests + " SET payload_json=?").run(question("message"));
    expect(await checkTasks(dir, true)).toBeUndefined();
    await snapshotTasks(dir, currentVersion, next);
    const home = NodePath.join(dir, "update-backups");
    const folders = await NodeFSP.readdir(home);
    expect(folders).toHaveLength(1);
    const folder = NodePath.join(home, folders[0]!);
    const data = NodePath.join(folder, "statev2.sqlite");
    const checkpoint = JSON.parse(
      await NodeFSP.readFile(NodePath.join(folder, "checkpoint.json"), "utf8"),
    );
    await verifyBytes(data, (await NodeFSP.stat(data)).size, checkpoint.sha512);
    using restored = new NodeSqlite.DatabaseSync(data, { readOnly: true });
    expect(restored.prepare("SELECT status FROM " + runs).get()?.status).toBe("completed");
    expect(restored.prepare("SELECT sequence FROM orchestration_events").get()?.sequence).toBe(11);
    expect(checkpoint.sequence).toBe(11);
    expect(checkpoint.format).toBe("kupa-update-backup-v1");
  });
});
