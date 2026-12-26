// oxlint-disable effecttsgo/node-builtin-import -- Raw sockets are relayed for as long as a page runs, outside any Effect fiber.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";

/**
 * The only way out for an online page. It dials the address that was just checked, so a name cannot
 * lead elsewhere a moment later. Being a proxy, it also shuts out WebTransport, which passes no
 * request filter and would otherwise reach this computer and its network over UDP.
 */
export interface RunPageGate {
  readonly proxyRules: string;
  /** Lets connections to this host and port through, to these addresses only. */
  readonly admit: (target: string, addresses: readonly string[]) => void;
  /** Ends every connection and forgets what was admitted. */
  readonly shut: () => void;
}

export async function openRunPageGate(
  isDirect: (addresses: readonly string[]) => Promise<boolean>,
): Promise<RunPageGate> {
  const admitted = new Map<string, readonly string[]>();
  const open = new Set<NodeStream.Duplex>();
  const track = (socket: NodeStream.Duplex) => {
    open.add(socket);
    socket.once("close", () => open.delete(socket));
  };
  const server = NodeHttp.createServer((_request, response) => {
    response.writeHead(403, { connection: "close" }).end();
  });
  server.on("connect", (request, page: NodeStream.Duplex, head) => {
    const refuse = () => page.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    track(page);
    page.on("error", () => page.destroy());
    const target = request.url?.toLowerCase() ?? "";
    const addresses = admitted.get(target);
    if (addresses === undefined) return refuse();
    void isDirect(addresses).then((isStillDirect) => {
      if (!isStillDirect || page.destroyed || !admitted.has(target)) return refuse();
      const site = NodeNet.connect({
        host: target,
        port: Number(target.slice(target.lastIndexOf(":") + 1)),
        autoSelectFamily: true,
        lookup: (_host, _options, found) =>
          found(
            null,
            addresses.map((address) => ({ address, family: NodeNet.isIP(address) })),
          ),
      });
      track(site);
      site.once("connect", () => {
        page.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) site.write(head);
        site.pipe(page);
        page.pipe(site);
      });
      site.on("error", () => site.destroy());
      site.once("close", () => page.destroy());
      page.once("close", () => site.destroy());
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The gate has no port.");
  return {
    proxyRules: `http://127.0.0.1:${address.port}`,
    admit: (target, addresses) => admitted.set(target.toLowerCase(), addresses),
    shut: () => {
      admitted.clear();
      for (const socket of open) socket.destroy();
    },
  };
}
