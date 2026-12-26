// oxlint-disable effecttsgo/node-builtin-import -- Containment is about real links and real paths, so the test builds them on disk.
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { openRunPageGate } from "./RunPageGate.ts";
import { judgeRoute } from "./RunPageNetwork.ts";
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
import type { SystemNetwork } from "./RunPageWindows.ts";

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
  const drive = NodePath.parse(base).root;
  const home = NodePath.join(drive, "users", "me");
  const desktop = NodePath.join(home, "OneDrive", "Desktop");
  const places = { home, gathering: [desktop], appData: [NodePath.join(home, "AppData")] };
  const alone = (folder: string, project: string | null = null) =>
    isSharedFolder(
      NodePath.resolve(home, folder),
      places,
      project === null ? null : NodePath.resolve(home, project),
    );
  for (const folder of [drive, "..", ".", "Downloads", "OneDrive", "OneDrive/Desktop"]) {
    expect([folder, alone(folder)]).toEqual([folder, true]);
  }
  expect(alone("code/site")).toBe(false);
  expect(alone("OneDrive/Desktop/site")).toBe(false);

  // What apps keep for themselves and hidden folders stay closed at any depth.
  for (const folder of [
    ".app",
    ".app/history/export",
    ".config/Publisher/App/preferences",
    "AppData/Roaming/Publisher/App/preferences",
    "AppData/Local/App/WebCache/1/2",
    "code/site/.cache/pages",
    NodePath.join(drive, "data", ".cache", "pages"),
  ]) {
    expect([folder, alone(folder)]).toEqual([folder, true]);
  }
  // Unless the page was opened in a project there, as worktrees are.
  expect(alone(".app/worktrees/project/branch/site", ".app/worktrees/project/branch")).toBe(false);
  expect(alone("AppData/Local/Temp/demo/site", "AppData/Local/Temp/demo")).toBe(false);
  expect(alone("code/site/.output/public", "code/site")).toBe(false);
  // A project elsewhere, or one that takes in everything, opens nothing.
  for (const project of ["code/site", ".app/history/export/2026", ".", "AppData", drive]) {
    expect([project, alone(".app/history/export", project)]).toEqual([project, true]);
    expect([project, alone("AppData/Local/App/WebCache", project)]).toEqual([project, true]);
  }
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

it("lets a page online only when every sign of a proxy is ruled out", async () => {
  const clean: SystemNetwork = {
    leavesThrough: () => "hardware",
    proxySetting: () => "off",
    lookUp: async () => "absent",
  };
  const judge = (change: Partial<SystemNetwork>) => judgeRoute({ ...clean, ...change });
  expect(await judge({})).toBe("direct");
  expect(await judge({ proxySetting: () => "on" })).toBe("proxied");
  expect(await judge({ leavesThrough: () => "software" })).toBe("proxied");
  expect(await judge({ lookUp: async () => "found" })).toBe("proxied");
  expect(await judge({ proxySetting: () => "unknown" })).toBe("unknown");
  expect(await judge({ lookUp: async () => "unknown" })).toBe("unknown");
  expect(await judge({ leavesThrough: () => "unknown" })).toBe("unknown");
  expect(await judge({ leavesThrough: () => null })).toBe("unknown");
  const onlyV6 = (way: "hardware" | "software") => ({
    leavesThrough: (address: string) => (address.includes(":") ? way : null),
  });
  expect(await judge(onlyV6("hardware"))).toBe("direct");
  expect(await judge(onlyV6("software"))).toBe("proxied");
});

it("lets an online page out only to the address that was checked, until it ends", async () => {
  const site = NodeNet.createServer((socket) => socket.pipe(socket));
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const { port } = site.address() as NodeNet.AddressInfo;
  let isDirect = true;
  const gate = await openRunPageGate(async () => isDirect);
  const dial = (target: string) =>
    new Promise<{ readonly status: string; readonly socket: NodeNet.Socket }>((resolve) => {
      const socket = NodeNet.connect(Number(new URL(gate.proxyRules).port), "127.0.0.1", () =>
        socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
      );
      socket.on("error", () => socket.destroy());
      socket.once("data", (data) => resolve({ status: data.toString().slice(9, 12), socket }));
    });
  const target = `site.invalid:${port}`;
  try {
    expect((await dial(target)).status).toBe("403");
    gate.admit(target, ["127.0.0.1"]);
    expect((await dial(`127.0.0.1:${port}`)).status).toBe("403");
    const { status, socket } = await dial(target);
    expect(status).toBe("200");
    const echoed = new Promise((resolve) => socket.once("data", (data) => resolve(`${data}`)));
    socket.write("hello");
    expect(await echoed).toBe("hello");

    isDirect = false;
    expect((await dial(target)).status).toBe("403");
    isDirect = true;
    const closed = new Promise((resolve) => socket.once("close", resolve));
    gate.shut();
    await closed;
    expect((await dial(target)).status).toBe("403");
  } finally {
    gate.shut();
    site.close();
  }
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
    "https://192.0.2.1",
    "https://198.18.0.1",
    "https://198.19.255.255",
    "https://203.0.113.7",
    "https://[2001:db8::1]",
    "https://[2002:c0a8:101::1]",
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
    expect(isPublicAnswer(["198.18.0.1"])).toBe(false);
    expect(isPublicAnswer([])).toBe(false);
    expect(isPrivateAddress("2606:2800:21f:cb07:6820:80da:af6b:8b2c")).toBe(false);
  });
});

it("names no outside source in the offline policy", () => {
  expect(runPageContentPolicy(false)).not.toMatch(/https?:|wss?:/);
  expect(runPageContentPolicy(true)).not.toMatch(/http:|ws:/);
});
