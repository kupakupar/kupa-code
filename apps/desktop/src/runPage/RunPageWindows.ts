import * as NodeNet from "node:net";

/** What Windows itself says about how traffic leaves. An answer it does not give is "unknown". */
export interface SystemNetwork {
  /** What the traffic to this address leaves through. Null when there is no way to it. */
  readonly leavesThrough: (address: string) => "hardware" | "software" | "unknown" | null;
  /** Any proxy setting at all, whichever sites it would send through. */
  readonly proxySetting: () => "off" | "on" | "unknown";
  readonly lookUp: (name: string) => Promise<"found" | "absent" | "unknown">;
}

const AF_INET = 2;
const AF_INET6 = 23;
const SOCKADDR_INET_BYTES = 28;
const ERROR_NETWORK_UNREACHABLE = 1231;
const ERROR_HOST_UNREACHABLE = 1232;
/** MIB_IF_ROW2 is laid out the same on x64 and ARM64. */
const CARD = { bytes: 1_352, index: 8, tunnelType: 1_132, flags: 1_152 } as const;
const HARDWARE_INTERFACE = 1;
const DNS_TYPE_A = 1;
const DNS_QUERY_BYPASS_CACHE = 8;
const DNS_FREE_RECORD_LIST = 1;
const DNS_ERROR_RCODE_NAME_ERROR = 9_003;
const DNS_INFO_NO_RECORDS = 9_501;

/**
 * A card's name and hardware address prove nothing: virtual cards have ordinary ones. Whether it is
 * hardware comes from its driver. Asking for the route sends nothing.
 */
export async function openWindowsNetwork(): Promise<SystemNetwork> {
  const koffi = await import("koffi");
  const iphlpapi = koffi.load("iphlpapi.dll");
  const ws2 = koffi.load("ws2_32.dll");
  const winhttp = koffi.load("winhttp.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const dnsapi = koffi.load("dnsapi.dll");
  const proxyConfig = koffi.struct({
    findsItself: "int",
    script: "void *",
    proxy: "void *",
    bypass: "void *",
  });
  const toBytes = ws2.func("int __stdcall InetPtonW(int family, str16 text, _Out_ uint8_t *bytes)");
  const findCard = iphlpapi.func(
    "uint32_t __stdcall GetBestInterfaceEx(const uint8_t *to, _Out_ uint32_t *index)",
  );
  const readCard = iphlpapi.func("uint32_t __stdcall GetIfEntry2(_Inout_ uint8_t *card)");
  const readProxy = winhttp.func("__stdcall", "WinHttpGetIEProxyConfigForCurrentUser", "int", [
    koffi.out(koffi.pointer(proxyConfig)),
  ]);
  const freeText = kernel32.func("void * __stdcall GlobalFree(void *text)");
  const query = dnsapi.func(
    "int32_t __stdcall DnsQuery_W(str16 name, uint16_t type, uint32_t options, void *extra, _Out_ void **records, void *reserved)",
  );
  const freeRecords = dnsapi.func("void __stdcall DnsFree(void *records, int kind)");

  return {
    leavesThrough: (address) => {
      const isV6 = NodeNet.isIPv6(address);
      const family = isV6 ? AF_INET6 : AF_INET;
      const to = Buffer.alloc(SOCKADDR_INET_BYTES);
      to.writeUInt16LE(family, 0);
      if (toBytes(family, address, to.subarray(isV6 ? 8 : 4)) !== 1) return "unknown";
      const index: [number] = [0];
      const status: unknown = findCard(to, index);
      if (status === ERROR_NETWORK_UNREACHABLE || status === ERROR_HOST_UNREACHABLE) return null;
      if (status !== 0) return "unknown";
      const card = Buffer.alloc(CARD.bytes);
      card.writeUInt32LE(index[0], CARD.index);
      if (readCard(card) !== 0) return "unknown";
      const isHardware = (card.readUInt8(CARD.flags) & HARDWARE_INTERFACE) !== 0;
      return isHardware && card.readUInt32LE(CARD.tunnelType) === 0 ? "hardware" : "software";
    },
    proxySetting: () => {
      const config: { findsItself?: number; script?: unknown; proxy?: unknown; bypass?: unknown } =
        {};
      if (readProxy(config) === 0) return "unknown";
      const { findsItself, script, proxy, bypass } = config;
      for (const text of [script, proxy, bypass]) if (text != null) freeText(text);
      return findsItself === 0 && script == null && proxy == null ? "off" : "on";
    },
    lookUp: (name) =>
      new Promise((resolve) => {
        const records: [unknown] = [null];
        query.async(
          name,
          DNS_TYPE_A,
          DNS_QUERY_BYPASS_CACHE,
          null,
          records,
          null,
          (error: unknown, status: unknown) => {
            if (records[0] != null) freeRecords(records[0], DNS_FREE_RECORD_LIST);
            if (error != null) return resolve("unknown");
            if (status === 0) return resolve("found");
            const isAbsent =
              status === DNS_ERROR_RCODE_NAME_ERROR || status === DNS_INFO_NO_RECORDS;
            resolve(isAbsent ? "absent" : "unknown");
          },
        );
      }),
  };
}
