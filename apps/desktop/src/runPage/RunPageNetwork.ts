// oxlint-disable effecttsgo/global-timers -- A stuck lookup must not hold up a request that has no fiber to interrupt.
import * as Electron from "electron";

import { openWindowsNetwork, type SystemNetwork } from "./RunPageWindows.ts";

/** How traffic leaves this computer. Only "direct" lets a page go online. */
export type PageRoute = "direct" | "proxied" | "unknown";

const PROXY_VARIABLE = /^(?:https?|all)_proxy$/i;
const ANYWHERE = ["1.1.1.1", "2606:4700:4700::1111"];
/** Reserved, so it has no address. An answer means something on the way makes addresses up. */
const NO_SUCH_NAME = "kupa-run-page.invalid.";
const GIVE_UP_AFTER_MS = 4_000;

let system: Promise<SystemNetwork> | null = null;
/** Fails on macOS and Linux, where nothing here can tell yet, so pages stay offline there. */
const systemNetwork = () => (system ??= openWindowsNetwork());

/** A family this network lacks has no route and does not count, as long as the other one has. */
function routeThrough(
  { leavesThrough }: Pick<SystemNetwork, "leavesThrough">,
  addresses: readonly string[],
): PageRoute {
  const ways = addresses.map(leavesThrough).filter((way) => way !== null);
  if (ways.includes("software")) return "proxied";
  return ways.length === 0 || ways.includes("unknown") ? "unknown" : "direct";
}

export const routeTo = async (addresses: readonly string[]): Promise<PageRoute> =>
  routeThrough(await systemNetwork(), addresses);

/** Asks the system's own settings, never those of the page's session, which point at the gate. */
export const usesProxy = async (url: string): Promise<boolean> =>
  (await Electron.app.resolveProxy(url)).trim() !== "DIRECT";

/** One sign of a proxy is enough to refuse. To allow, every check has to come back clean. */
export async function judgeRoute(network: SystemNetwork): Promise<PageRoute> {
  const setting = network.proxySetting();
  const route = routeThrough(network, ANYWHERE);
  if (setting === "on" || route === "proxied") return "proxied";
  const madeUp = await network.lookUp(NO_SUCH_NAME);
  if (madeUp === "found") return "proxied";
  return setting === "off" && madeUp === "absent" ? route : "unknown";
}

/**
 * A proxy script may answer "direct" for any one site, and tunnels take over the whole network
 * without any setting. So this asks whether a proxy is set at all, which card traffic leaves
 * through, and whether names get made-up addresses.
 */
export async function findPageRoute(): Promise<PageRoute> {
  const isSet = ([name, value]: [string, string | undefined]) =>
    PROXY_VARIABLE.test(name) && value !== undefined && value !== "";
  if (Object.entries(process.env).some(isSet)) return "proxied";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const asked = Promise.all([
    systemNetwork().then(judgeRoute),
    usesProxy("https://example.com/"),
  ]).then(([route, isProxied]) => (isProxied ? "proxied" : route));
  const gaveUp = new Promise<PageRoute>((resolve) => {
    timer = setTimeout(() => resolve("unknown"), GIVE_UP_AFTER_MS);
  });
  try {
    return await Promise.race([asked, gaveUp]);
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}
