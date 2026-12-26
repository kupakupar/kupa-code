import type { RunPageInput, RunPageResult, RunPageStatus } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";

export interface RunnablePage {
  /** The same page across visits, so coming back to it picks up where it was left. */
  readonly id: string;
  readonly name: string;
  readonly load: () => Promise<RunPageInput["source"]>;
}

type OpenedPage = Extract<RunPageResult, { readonly status: "ready" }>;

export type RunningPage =
  | { readonly status: "opening" }
  | {
      readonly status: "failed";
      readonly reason: "missing" | "unsupported" | "proxied" | "unreadable";
    }
  | { readonly status: "open"; readonly opened: OpenedPage; readonly report: RunPageStatus | null };

const READ_EVERY_MS = 1_500;

/** Running a page apart from the app needs the desktop app; a browser tab has no way to do it. */
export const canRunPages = () => window.desktopBridge?.openRunPage !== undefined;

export const canRunPageOnline = async () =>
  (await window.desktopBridge?.canRunPageOnline?.().catch(() => false)) ?? false;

const leftRunning = new Set<string>();

export const wasLeftRunning = (id: string) => leftRunning.has(id);

export function rememberRunning(id: string, isRunning: boolean) {
  if (isRunning) leftRunning.add(id);
  else leftRunning.delete(id);
}

/** Runs the page for as long as the caller is mounted. */
export function useRunningPage(page: RunnablePage, network: boolean): RunningPage {
  const [state, setState] = useState<RunningPage>({ status: "opening" });
  const open = useEffectEvent(async () => {
    const source = await page.load();
    return (
      (await window.desktopBridge?.openRunPage?.({ source, network })) ?? {
        status: "unsupported" as const,
      }
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns a page process in the desktop app and reads its health until unmount
  useEffect(() => {
    let isLive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let id: string | null = null;
    const read = async (opened: OpenedPage) => {
      const report = await window.desktopBridge?.readRunPage?.(opened.id).catch(() => undefined);
      if (!isLive) return;
      if (report !== undefined) setState({ status: "open", opened, report });
      if (report?.state === "stopped") return;
      timer = setTimeout(() => void read(opened), READ_EVERY_MS);
    };
    void open().then(
      (result) => {
        if (result.status !== "ready") {
          if (isLive) setState({ status: "failed", reason: result.status });
          return;
        }
        if (!isLive) {
          void window.desktopBridge?.closeRunPage?.(result.id);
          return;
        }
        id = result.id;
        setState({ status: "open", opened: result, report: null });
        timer = setTimeout(() => void read(result), READ_EVERY_MS);
      },
      () => {
        if (isLive) setState({ status: "failed", reason: "unreadable" });
      },
    );
    return () => {
      isLive = false;
      clearTimeout(timer);
      if (id !== null) void window.desktopBridge?.closeRunPage?.(id);
    };
  }, []);
  return state;
}
