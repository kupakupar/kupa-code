// oxlint-disable effecttsgo/global-timers -- A stuck lookup must not hold up a request that has no fiber to interrupt.
import * as NodeDgram from "node:dgram";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import * as Electron from "electron";

import { isTunnel, type NetworkCard } from "./RunPagePolicy.ts";

/** How traffic leaves this computer. Only "direct" lets a page go online. */
export type PageRoute = "direct" | "proxied" | "unknown";

const PROXY_VARIABLE = /^(?:https?|all)_proxy$/i;
/** A proxy script may send only some sites through, so ask about different ones. Nothing is sent. */
const SITES = ["https://example.com/", "https://www.google.com/", "https://www.baidu.com/"];
const ANYWHERE = ["1.1.1.1", "2606:4700:4700::1111"];
/** Reserved, so it has no address. An answer means something on the way makes addresses up. */
const NO_SUCH_NAME = "kupa-run-page.invalid";
const GIVE_UP_AFTER_MS = 4_000;
const CARDS_FRESH_MS = 1_000;

let cards: { readonly readAt: number; readonly list: readonly NetworkCard[] } | null = null;

/** Reading these stops the main process for a moment, and a page can ask hundreds of times. */
function networkCards() {
  const now = performance.now();
  if (cards === null || now - cards.readAt > CARDS_FRESH_MS) {
    const list = Object.entries(NodeOS.networkInterfaces()).flatMap(([name, found = []]) =>
      found.map(({ address, mac, internal }) => ({ name, address, mac, internal })),
    );
    cards = { readAt: now, list };
  }
  return cards.list;
}

/** The address traffic would leave from. Connecting a UDP socket picks a route and sends nothing. */
const leavingFrom = (address: string) =>
  new Promise<string | null>((resolve) => {
    const socket = NodeDgram.createSocket(NodeNet.isIPv6(address) ? "udp6" : "udp4");
    const finish = (local: string | null) => {
      socket.close();
      resolve(local);
    };
    socket.once("error", () => finish(null));
    socket.connect(443, address, () => finish(socket.address().address));
  });

/** A family this network lacks has no route and does not count, as long as the other one has. */
export async function routeTo(addresses: readonly string[]): Promise<PageRoute> {
  const found = (await Promise.all(addresses.map(leavingFrom))).filter((local) => local !== null);
  const used = found.map((local) => networkCards().find(({ address }) => address === local));
  if (used.some((card) => card !== undefined && isTunnel(card))) return "proxied";
  return used.length === 0 || used.includes(undefined) ? "unknown" : "direct";
}

export async function usesProxy(urls: readonly string[]): Promise<boolean> {
  const rules = await Promise.all(urls.map((url) => Electron.app.resolveProxy(url)));
  return rules.some((rule) => rule.trim() !== "DIRECT");
}

/**
 * The system's proxy settings miss tunnels, which take over the whole network instead, and those
 * are not always the default route's card. So this also looks at the card and at made-up names.
 */
export async function findPageRoute(session: Electron.Session): Promise<PageRoute> {
  const isSet = ([name, value]: [string, string | undefined]) =>
    PROXY_VARIABLE.test(name) && value !== undefined && value !== "";
  if (Object.entries(process.env).some(isSet)) return "proxied";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const asked = Promise.all([
    routeTo(ANYWHERE),
    usesProxy(SITES),
    session.resolveHost(NO_SUCH_NAME, { cacheUsage: "disallowed" }).then(
      () => true,
      () => false,
    ),
  ]).then(([route, isProxied, isMadeUp]) => (isProxied || isMadeUp ? "proxied" : route));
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
