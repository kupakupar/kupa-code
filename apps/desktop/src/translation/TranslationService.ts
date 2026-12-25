import type {
  ProcessTranslationBatch,
  ProcessTranslationBatchResult,
  ProcessTranslationResult,
  ProcessTranslationSettings,
  ProcessTranslationStatus,
} from "@t3tools/contracts";
import { makeProcessTranslator, type Engine } from "./ProcessTranslator.ts";

type Segment = ProcessTranslationBatchResult[number];
const original = (status: Exclude<Segment["status"], "translated">): Segment => ({
  status,
  spans: [],
});

const guardedLine =
  /(?:^|\s)(?:npm|pnpm|npx|bun|yarn|git|node|python\d*|pwsh|powershell|cmd|docker|curl|cargo|go test|vp)\s|^\s*(?:error|failed|fatal|warn(?:ing)?|exception|traceback|stderr|stdout)\b|\b(?:error|fatal|warning|exception):|(?:^|\s)\$\s|[<>\\/\x60]|(?:^|\s)--?\w|\w\.[\w-]|\w@|(?:^|\s)\w+(?:Error|Exception)\b/i;
const termPattern =
  /\b(?:Kupa Code|Claude Code|Claude|Codex|Antigravity|Gemini|ChatGPT|OpenAI|GitHub|Microsoft|Windows|Linux|macOS|[A-Z]{2,}[\w.-]*|[A-Za-z]+[a-z][A-Z]\w*|[A-Za-z]+\d+[\w.-]*|\w+_\w+)\b/g;

function proseRanges(source: string, terms: readonly string[]) {
  const ranges: Array<{ start: number; end: number }> = [];
  // Prefer the original line to feeding a partial command or diagnostic to the model.
  for (const match of source.matchAll(/[^\n\r]+/g)) {
    const line = match[0];
    if (guardedLine.test(line)) continue;
    const reserved = Array.from(
      line.matchAll(termPattern),
      (m) => [m.index, m.index + m[0].length] as const,
    );
    for (const term of terms) {
      if (!term.length) continue;
      for (let at = line.indexOf(term); at !== -1; at = line.indexOf(term, at + term.length)) {
        if (reserved.length >= 128) return [];
        reserved.push([at, at + term.length]);
      }
    }
    let cursor = 0;
    for (const [left, right] of reserved
      .sort((a, b) => a[0] - b[0])
      .concat([[line.length, line.length]])) {
      if (left > cursor) {
        const chunk = line.slice(cursor, left);
        const text = chunk.trim();
        if (/[A-Za-z]{2}/.test(text) && !/[\p{Script=Han}]/u.test(text)) {
          const start = match.index + cursor + chunk.indexOf(text);
          ranges.push({ start, end: start + text.length });
        }
      }
      cursor = Math.max(right, cursor);
    }
  }
  return ranges;
}

// Parse the whole batch so a fence spanning multiple streamed paragraphs stays protected.
async function translateBatch(
  input: ProcessTranslationBatch,
  signal: AbortSignal,
  translate: (text: string) => Promise<ProcessTranslationResult>,
): Promise<ProcessTranslationBatchResult> {
  const { chatMarkdownProseRanges } = await import("@t3tools/shared/markdownPipeline");
  if (signal.aborted) return input.segments.map(() => original("cancelled"));
  const nodes = chatMarkdownProseRanges(input.segments.join("\n\n"));
  const results: Segment[] = [];
  let offset = 0;
  let remaining = 24;
  for (const content of input.segments) {
    const base = offset;
    offset += content.length + 2;
    if (signal.aborted) {
      results.push(original("cancelled"));
      continue;
    }
    const diagnostics = Array.from(
      content.matchAll(
        /^\s*(?:\*\*)?(?:error|warning|fatal|exception|traceback|stderr|stdout|\w+(?:Error|Exception))\b[^\r\n]*/gim,
      ),
      (match) => ({ start: base + match.index, end: base + match.index + match[0].length }),
    );
    const ranges = nodes
      .filter(
        (n) =>
          n.start >= base &&
          n.end <= base + content.length &&
          !diagnostics.some((d) => n.start < d.end && n.end > d.start),
      )
      .flatMap((n) => {
        const start = n.start - base;
        return proseRanges(content.slice(start, n.end - base), input.protectedTerms ?? []).map(
          (r) => ({ start: r.start + start, end: r.end + start }),
        );
      });
    if (
      ranges.length > 16 ||
      ranges.length > remaining ||
      ranges.some((r) => r.end - r.start > 1200)
    ) {
      results.push(original("unsupported"));
      continue;
    }
    remaining -= ranges.length;
    const spans: Array<Segment["spans"][number]> = [];
    let failure: Segment | undefined;
    for (const range of ranges) {
      if (signal.aborted) break;
      const result = await translate(content.slice(range.start, range.end));
      if (result.status !== "translated") {
        failure = original(result.status);
        break;
      }
      spans.push({ ...range, text: result.text });
    }
    results.push(
      failure ?? (spans.length ? { status: "translated", spans } : original("unchanged")),
    );
  }
  return signal.aborted ? input.segments.map(() => original("cancelled")) : results;
}

export function makeTranslationService(engine: {
  readonly start: (signal: AbortSignal, threads: 1 | 2) => Promise<Engine | undefined>;
  readonly inspect: (signal: AbortSignal) => Promise<ProcessTranslationStatus["state"]>;
}) {
  let settings: ProcessTranslationSettings = { enabled: true, threads: 2 };
  let service = makeProcessTranslator((signal) => engine.start(signal, settings.threads));
  const batches = new Map<string, AbortController>();
  let lifetime = new AbortController();
  let checking: Promise<ProcessTranslationStatus["state"]> | undefined;
  let validUntil = 0;
  function dispose() {
    lifetime.abort();
    service.dispose();
    for (const batch of batches.values()) batch.abort();
    batches.clear();
    checking = undefined;
  }
  async function inspect(): Promise<ProcessTranslationStatus["state"]> {
    if (!settings.enabled || lifetime.signal.aborted) return "disabled";
    if (service.running()) return "running";
    const current = lifetime;
    // Diagnostics are read on demand. A real start always verifies the binaries and model again.
    if (!checking || performance.now() >= validUntil) {
      validUntil = performance.now() + 60000;
      checking = engine.inspect(current.signal);
    }
    const state = await checking;
    if (current.signal.aborted) return "disabled";
    return state === "ready" && service.failed() ? "failed" : state;
  }
  return {
    dispose,
    async status(): Promise<ProcessTranslationStatus> {
      const state = await inspect();
      return {
        ...settings,
        state,
        engine: "llama.cpp b13559",
        engineLicense: "MIT",
        model: "Hy-MT3-1.8B Q4_K_M",
        modelLicense: "Apache-2.0",
        device: "cpu",
      };
    },
    configure(next: ProcessTranslationSettings) {
      if (next.enabled === settings.enabled && next.threads === settings.threads) return;
      dispose();
      settings = next;
      lifetime = new AbortController();
      service = makeProcessTranslator((signal) => engine.start(signal, settings.threads));
    },
    translate(text: string) {
      return settings.enabled
        ? service.translate(text)
        : Promise.resolve({ status: "unavailable" } as const);
    },
    cancel(id: string) {
      batches.get(id)?.abort();
    },
    async batch(input: ProcessTranslationBatch): Promise<ProcessTranslationBatchResult> {
      if (!settings.enabled || lifetime.signal.aborted)
        return input.segments.map(() => original("unavailable"));
      if (batches.has(input.id) || batches.size >= 2)
        return input.segments.map(() => original("busy"));
      const batch = new AbortController();
      batches.set(input.id, batch);
      try {
        // Another view may share the in-flight inference. Drop this caller immediately
        // and stop before submitting its next segment.
        const cancelled = new Promise<ProcessTranslationBatchResult>((resolve) => {
          batch.signal.onabort = () => resolve(input.segments.map(() => original("cancelled")));
        });
        return await Promise.race([
          translateBatch(input, batch.signal, service.translate),
          cancelled,
        ]);
      } catch {
        return input.segments.map(() => original(batch.signal.aborted ? "cancelled" : "failed"));
      } finally {
        batch.signal.onabort = null;
        if (batches.get(input.id) === batch) batches.delete(input.id);
      }
    },
  };
}
