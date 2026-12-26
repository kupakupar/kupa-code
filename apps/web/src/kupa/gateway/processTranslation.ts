import type { ProcessTranslationStatus } from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { type RefObject, useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  applyTranslation,
  needsTranslation,
  openingOf,
  planTranslation,
  type TranslationView,
} from "../model/translation";

/** Why nothing is being translated, as the desktop app last reported it. */
export type TranslationTrouble = Exclude<
  ProcessTranslationStatus["state"],
  "disabled" | "ready" | "running"
>;

interface TranslationState {
  readonly enabled: boolean;
  readonly threads: 1 | 2;
  readonly view: TranslationView;
  /** Translations by request, oldest first. Null keeps the original. */
  readonly answers: ReadonlyMap<string, string | null>;
  /** What the user asked to see of a message, for as long as the app is open. */
  readonly choices: ReadonlyMap<string, "original" | "translated">;
  readonly trouble: TranslationTrouble | null;
}

const MAX_ANSWERS = 3_000;
const MAX_CHOICES = 500;
/** Small batches, so that a translation shows up while the rest of the text is still waiting. */
const BATCH_SEGMENTS = 3;
const BATCH_CHARS = 700;
const BUSY_RETRY_MS = 1_000;
const TROUBLE_PAUSE_MS = 60_000;
const CANCEL_AFTER_MS = 300;

export const useTranslationStore = create<TranslationState>()(
  persist(
    (): TranslationState => ({
      enabled: true,
      threads: 2,
      view: "translated",
      answers: new Map(),
      choices: new Map(),
      trouble: null,
    }),
    {
      name: "kupa:translation:v1",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ enabled, threads, view }) => ({ enabled, threads, view }),
    },
  ),
);

/** The engine runs in the desktop app; a browser cannot reach it. */
export const canTranslate = (): boolean =>
  window.desktopBridge?.translateProcessBatch !== undefined;

const waiting = new Map<string, number>();
const retried = new Set<string>();
let queue: ReadonlyArray<string> = [];
let inFlight: { readonly id: string; readonly segments: ReadonlyArray<string> } | null = null;
let configured: Promise<void> | null = null;
let pausedUntil = 0;
let pumping = false;
let batchCount = 0;

function configure(): Promise<void> {
  const { enabled, threads } = useTranslationStore.getState();
  configured = window.desktopBridge?.configureProcessTranslation?.({ enabled, threads }) ?? null;
  return configured ?? Promise.resolve();
}

function nextBatch(): ReadonlyArray<string> {
  const segments: string[] = [];
  let chars = 0;
  for (const request of queue) {
    if (segments.length === BATCH_SEGMENTS) break;
    if (segments.length > 0 && chars + request.length > BATCH_CHARS) break;
    segments.push(request);
    chars += request.length;
  }
  queue = queue.slice(segments.length);
  return segments;
}

const applySpans = (
  text: string,
  spans: ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }>,
): string =>
  spans
    .toSorted((a, b) => b.start - a.start)
    .reduce((all, { start, end, text }) => all.slice(0, start) + text + all.slice(end), text);

function remember(answers: ReadonlyArray<readonly [string, string | null]>) {
  if (answers.length === 0) return;
  useTranslationStore.setState((state) => ({
    answers: new Map([...state.answers, ...answers].slice(-MAX_ANSWERS)),
    trouble: null,
  }));
}

async function readTrouble(): Promise<TranslationTrouble> {
  const state = (await window.desktopBridge?.getProcessTranslationStatus?.())?.state;
  return state === undefined || state === "disabled" || state === "ready" || state === "running"
    ? "failed"
    : state;
}

/** Sends one batch at a time: the engine works through them one by one anyway. */
async function pump(): Promise<void> {
  const translate = window.desktopBridge?.translateProcessBatch;
  if (pumping || translate === undefined) return;
  pumping = true;
  try {
    await (configured ?? configure());
    while (
      queue.length > 0 &&
      Date.now() >= pausedUntil &&
      useTranslationStore.getState().enabled
    ) {
      batchCount += 1;
      const batch = { id: `process-${batchCount}`, segments: nextBatch() };
      inFlight = batch;
      const results = await translate(batch).catch(() => null);
      inFlight = null;
      const answers: Array<readonly [string, string | null]> = [];
      const again: string[] = [];
      let stopped = false;
      let busy = false;
      for (const [index, request] of batch.segments.entries()) {
        const result = results?.[index];
        switch (result?.status ?? "unavailable") {
          case "translated":
            answers.push([request, applySpans(request, result?.spans ?? [])]);
            break;
          case "unchanged":
          case "unsupported":
            answers.push([request, null]);
            break;
          case "failed":
            // Once more, since a timeout looks the same as a translation that cannot be used.
            if (retried.has(request)) answers.push([request, null]);
            else again.push(request);
            retried.add(request);
            break;
          case "busy":
            busy = true;
            again.push(request);
            break;
          case "cancelled":
            again.push(request);
            break;
          case "unavailable":
            stopped = true;
            again.push(request);
        }
      }
      remember(answers);
      queue = [...queue, ...again.filter((request) => waiting.has(request))];
      if (stopped && useTranslationStore.getState().enabled) {
        pausedUntil = Date.now() + TROUBLE_PAUSE_MS;
        useTranslationStore.setState({
          trouble: await readTrouble().catch(() => "failed" as const),
        });
      } else if (busy) {
        await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
      }
    }
  } finally {
    pumping = false;
  }
}

function cancelUnwanted() {
  if (inFlight !== null && !inFlight.segments.some((request) => waiting.has(request)))
    void window.desktopBridge?.cancelProcessTranslation?.({ id: inFlight.id });
}

/** Asks for translations until the returned function is called. What was asked last goes first. */
function want(requests: ReadonlyArray<string>): () => void {
  const { answers } = useTranslationStore.getState();
  const missing = requests.filter((request) => !answers.has(request));
  for (const request of missing) waiting.set(request, (waiting.get(request) ?? 0) + 1);
  const fresh = missing.filter((request) => !inFlight?.segments.includes(request));
  queue = [...fresh, ...queue.filter((request) => !fresh.includes(request))];
  void pump();
  return () => {
    for (const request of missing) {
      const others = (waiting.get(request) ?? 1) - 1;
      if (others > 0) waiting.set(request, others);
      else waiting.delete(request);
    }
    queue = queue.filter((request) => waiting.has(request));
    // A row that moves or is drawn again asks for the same thing a moment later.
    setTimeout(cancelUnwanted, CANCEL_AFTER_MS);
  };
}

export function retryTranslation() {
  pausedUntil = 0;
  useTranslationStore.setState({ trouble: null });
  void pump();
}

export async function changeTranslationSettings(
  change: Partial<Pick<TranslationState, "enabled" | "threads" | "view">>,
): Promise<void> {
  useTranslationStore.setState(change);
  if (change.enabled === undefined && change.threads === undefined) return;
  await configure();
  retryTranslation();
}

export const readTranslationStatus = (): Promise<ProcessTranslationStatus> | undefined =>
  window.desktopBridge?.getProcessTranslationStatus?.();

export function showTranslation(id: string, choice: "original" | "translated") {
  useTranslationStore.setState(({ choices }) => ({
    choices: new Map([...choices, [id, choice] as const].slice(-MAX_CHOICES)),
  }));
}

/** Only a Chinese reader gets translations, and only where the engine can run. */
export const useTranslationOffered = (): boolean => useLocale() === "zh" && canTranslate();

export interface ProcessTranslation {
  readonly text: string;
  /** Some of `text` is a translation, so it is not what the agent wrote. */
  readonly isTranslated: boolean;
  readonly shown: "original" | "translated";
  readonly isWaiting: boolean;
  readonly trouble: TranslationTrouble | null;
}

/**
 * A message as the user reads it, or null when there is nothing to translate. Asks for its
 * translation once `element` comes into view.
 */
export function useProcessTranslation({
  id,
  text,
  isStreaming,
  automatic,
  element,
}: {
  readonly id: string;
  readonly text: string;
  readonly isStreaming: boolean;
  /** Otherwise the original is shown until the user asks for the translation. */
  readonly automatic: boolean;
  readonly element: RefObject<Element | null>;
}): ProcessTranslation | null {
  const offered = useTranslationOffered();
  const { enabled, view, answers, trouble } = useTranslationStore();
  const choice = useTranslationStore(({ choices }) => choices.get(id));
  const shown = choice ?? (automatic ? "translated" : "original");
  // The line still being written would have to be translated again with every word.
  const settled = isStreaming ? text.slice(0, text.lastIndexOf("\n") + 1) : text;
  const isEnglish = offered && enabled && needsTranslation(settled);
  const plan = isEnglish && shown === "translated" ? planTranslation(settled) : null;
  const requests = plan?.requests;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the engine is asked only while the message is on screen
  useEffect(() => {
    const target = element.current;
    if (target === null || !requests?.length) return;
    let release: (() => void) | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting !== true) {
          release?.();
          release = undefined;
        } else if (release === undefined) release = want(requests);
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      release?.();
    };
  }, [element, requests]);

  if (!isEnglish) return null;
  if (plan === null)
    return isStreaming
      ? null
      : { text, isTranslated: false, shown, isWaiting: false, trouble: null };
  if (plan.requests.length === 0 && choice === undefined) return null;
  const result = applyTranslation(plan, (request) => answers.get(request), view);
  return {
    text: result.text + text.slice(settled.length),
    isTranslated: result.translated > 0,
    shown,
    isWaiting: result.waiting > 0,
    trouble: result.waiting > 0 ? trouble : null,
  };
}

/** The translated opening of a thought, for its folded line; null while the original stands. */
export function useTranslatedOpening(markdown: string, isStreaming: boolean): string | null {
  const offered = useTranslationOffered();
  const { enabled, answers } = useTranslationStore();
  const opening = offered && enabled ? openingOf(markdown, isStreaming) : null;
  const plan = opening !== null && needsTranslation(opening) ? planTranslation(opening) : null;
  const requests = plan?.requests;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the engine is asked only while the line is shown
  useEffect(() => (requests?.length ? want(requests) : undefined), [requests]);

  if (plan === null) return null;
  const { text, translated } = applyTranslation(
    plan,
    (request) => answers.get(request),
    "translated",
  );
  return translated > 0 ? text : null;
}
