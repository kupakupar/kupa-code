// oxlint-disable effecttsgo/node-builtin-import -- Containment is about real links and real paths, so the test builds them on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  findRunPageFile,
  isLocalAbsolutePath,
  isPrivateAddress,
  isPublicAnswer,
  isRunnableName,
  isSamePlace,
  isSharedFolder,
  reachesPrivateNetwork,
  runPageContentPolicy,
} from "./RunPagePolicy.ts";

let base = "";
let root = "";
let entry = "";

beforeAll(() => {
  base = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "run-page-")));
  root = NodePath.join(base, "site");
  entry = NodePath.join(root, "页面.html");
  NodeFS.mkdirSync(NodePath.join(root, "sub"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, ".git"));
  NodeFS.mkdirSync(NodePath.join(base, "outside"));
  for (const file of [
    "site/页面.html",
    "site/sub/index.html",
    "site/data.json",
    "site/.env",
    "site/.git/config.txt",
    "site/server.pem",
    "site/credentials.json",
    "site/passwords.txt",
    "site/tokens.csv",
    "site/tokens.css",
    "site/secret.xml",
    "site/service_account.json",
    "outside/out.json",
  ]) {
    NodeFS.writeFileSync(NodePath.join(base, file), "x");
  }
  NodeFS.symlinkSync(NodePath.join(base, "outside"), NodePath.join(root, "link"), "junction");
});

afterAll(() => NodeFS.rmSync(base, { recursive: true, force: true }));

describe("findRunPageFile", () => {
  it("serves the page and the web files beside it", async () => {
    const status = async (path: string) => (await findRunPageFile({ root, entry }, path)).status;
    expect(await status("/")).toBe("found");
    expect(await status(`/${encodeURIComponent("页面.html")}`)).toBe("found");
    expect(await status("/sub/")).toBe("found");
    expect(await status("/data.json")).toBe("found");
    expect(await status("/tokens.css")).toBe("found");
    expect(await status("/none.css")).toBe("missing");
  });

  it.each([
    "/.env",
    "/.git/config.txt",
    "/server.pem",
    "/credentials.json",
    "/passwords.txt",
    "/tokens.csv",
    "/secret.xml",
    "/service_account.json",
    "/link/out.json",
    "/..%2foutside%2fout.json",
    "/..%5coutside%5cout.json",
    "/data.json::$DATA",
    "/%00",
    "/%zz",
  ])("refuses %s", async (path) => {
    expect((await findRunPageFile({ root, entry }, path)).status).toBe("denied");
  });

  it("serves nothing else for a page in a shared folder", async () => {
    const alone = { root: null, entry };
    expect((await findRunPageFile(alone, "/")).status).toBe("found");
    expect((await findRunPageFile(alone, "/data.json")).status).toBe("denied");
  });
});

it("runs pages alone where unrelated files gather", () => {
  const home = NodePath.join(base, "home");
  expect(isSharedFolder(NodePath.parse(base).root, home)).toBe(true);
  expect(isSharedFolder(base, home)).toBe(true);
  expect(isSharedFolder(home, home)).toBe(true);
  expect(isSharedFolder(NodePath.join(home, "Downloads"), home)).toBe(true);
  expect(isSharedFolder(NodePath.join(home, "code", "site"), home)).toBe(false);
  const desktop = NodePath.join(home, "OneDrive", "Desktop");
  expect(isSharedFolder(desktop, home, [desktop])).toBe(true);
  expect(isSharedFolder(NodePath.join(desktop, "site"), home, [desktop])).toBe(false);
  const at = (...path: string[]) => isSharedFolder(NodePath.join(home, ...path), home);
  expect(at(".app")).toBe(true);
  expect(at(".app", "userdata")).toBe(true);
  expect(at(".app", "worktrees", "project", "branch")).toBe(false);
  expect(at("AppData", "Roaming", "App")).toBe(true);
  expect(at("code", "site", ".cache")).toBe(true);
});

it("notices a page reached through a link, and refuses a hidden one", () => {
  const real = NodeFS.realpathSync(NodePath.join(root, "link"));
  expect(isSamePlace(NodePath.join(root, "link"), real)).toBe(false);
  expect(isSamePlace(NodePath.join(root, "sub", "..", "页面.html"), entry)).toBe(true);
  expect(isRunnableName("页面.html")).toBe(true);
  expect(isRunnableName(".hidden.html")).toBe(false);
});

it("never opens a network path", () => {
  expect(isLocalAbsolutePath(entry)).toBe(true);
  expect(isLocalAbsolutePath("\\\\server\\share\\page.html")).toBe(false);
  expect(isLocalAbsolutePath("//server/share/page.html")).toBe(false);
  expect(isLocalAbsolutePath("site/page.html")).toBe(false);
});

describe("an online page", () => {
  it.each([
    "http://localhost:3000",
    "http://app.localhost",
    "http://127.0.0.1",
    "http://0x7f000001",
    "http://2130706433",
    "http://10.1.2.3",
    "http://172.16.0.1",
    "http://192.168.1.1",
    "http://169.254.169.254",
    "http://100.100.1.1",
    "http://[::1]",
    "http://[::ffff:127.0.0.1]",
    "http://[fe80::1]",
    "http://[fd00::1]",
    "http://nas",
    "http://printer.local",
  ])("cannot reach %s", (url) => {
    expect(reachesPrivateNetwork(new URL(url).hostname)).toBe(true);
  });

  it("asks for the address behind a public name, which may still be private", () => {
    expect(reachesPrivateNetwork("example.com")).toEqual({ resolve: "example.com" });
    expect(reachesPrivateNetwork("93.184.215.14")).toBe(false);
    expect(isPrivateAddress("::ffff:192.168.0.1")).toBe(true);
    expect(isPublicAnswer(["93.184.215.14"])).toBe(true);
    expect(isPublicAnswer(["93.184.215.14", "10.0.0.2"])).toBe(false);
    expect(isPublicAnswer([])).toBe(false);
    expect(isPrivateAddress("2606:2800:21f:cb07:6820:80da:af6b:8b2c")).toBe(false);
  });
});

it("names no outside source in the offline policy", () => {
  expect(runPageContentPolicy(false)).not.toMatch(/https?:|wss?:/);
  expect(runPageContentPolicy(true)).not.toMatch(/http:|ws:/);
});
