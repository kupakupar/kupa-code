// oxlint-disable effecttsgo/node-builtin-import -- Probe the native runtime against a disposable empty profile.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it, vi } from "vite-plus/test";
import {
  inspectLocalEngine,
  makeProcessTranslator,
  startLocalEngine,
  translatedText,
} from "./ProcessTranslator.ts";
import { makeTranslationService } from "./TranslationService.ts";
import { ProcessTranslationBatch, ProcessTranslationBatchResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

it("reports missing tooling on a clean profile even under memory pressure and returns no replacements", async () => {
  await using profile = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "translation-"),
  );
  const host = {
    platform: "win32",
    arch: "x64",
    home: profile.path,
    systemRoot: profile.path,
    freeMemoryBytes: () => 1024 ** 3,
  } as const;
  const service = makeTranslationService({
    inspect: (signal) => inspectLocalEngine(signal, host),
    start: (signal, threads) => startLocalEngine(signal, host, threads),
  });
  try {
    const input = { id: "clean", segments: ["Reviewing changes.", "Error: missing file"] };
    expect(await service.batch(input)).toEqual([
      { status: "unavailable", spans: [] },
      { status: "unchanged", spans: [] },
    ]);
    expect((await service.status()).state).toBe("missing");
    expect(await NodeFSP.readdir(profile.path)).toEqual([]);
  } finally {
    service.dispose();
  }
});

it("never presents a partial response, changed number or markup as a translation", () => {
  const result = (content: string, finish = "stop") =>
    translatedText(
      { choices: [{ message: { content }, finish_reason: finish }] },
      "Running 12 checks.",
    );
  expect(result("正在执行 12 项检查。")).toEqual({
    status: "translated",
    text: "正在执行 12 项检查。",
  });
  expect(result("正在执行 12", "length").status).toBe("failed");
  expect(result("正在执行 2 项检查。").status).toBe("failed");
  expect(result("正在执行 12……").status).toBe("failed");
  expect(result("正在执行 12 项检查。<img>").status).toBe("failed");
  expect(result("Running 12 checks.").status).toBe("failed");
  const ratio = (content: string) =>
    translatedText(
      { choices: [{ message: { content }, finish_reason: "stop" }] },
      "Failed 3 of 10 runs. Retry 3 on version 1.10.",
    ).status;
  expect(ratio("10 次中失败 3 次。在版本 1.10 上重试 3 次。")).toBe("translated");
  expect(ratio("10 次中失败 3 次。在版本 1.10 上重试。")).toBe("failed");
  expect(ratio("10 次中失败 3 次。在版本 1.1 上重试 3 次。")).toBe("failed");
  expect(ratio("10 次中失败 3 次。在版本 1.10 上重试 10 次。")).toBe("failed");
});

it("starts lazily, coalesces identical visible segments, bounds work and drops the engine when idle", async () => {
  vi.useFakeTimers();
  const stop = vi.fn();
  const translate = vi.fn(async () => ({ status: "translated" as const, text: "正在验证。" }));
  const start = vi.fn(async () => ({ translate, stop }));
  const service = makeProcessTranslator(start);
  try {
    for (const text of [
      "",
      "正在验证。",
      "a".repeat(1201),
      "Run \x60git diff\x60",
      "Read C:\\src\\test",
      "Open https://example.org",
    ]) {
      expect((await service.translate(text)).status).toBe("unsupported");
    }
    expect(start).not.toHaveBeenCalled();
    const prose = "I will verify the result.";
    const first = service.translate(prose);
    const duplicate = service.translate(prose);
    const others = Array.from({ length: 7 }, (_, i) => service.translate("Checking item " + i));
    expect((await service.translate("One too many")).status).toBe("busy");
    await Promise.all([first, duplicate, ...others]);
    expect((await service.translate(prose)).status).toBe("translated");
    expect(translate).toHaveBeenCalledTimes(8);
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    service.dispose();
    vi.useRealTimers();
  }
});

it("falls back without repeatedly starting an unavailable or failing engine", async () => {
  const stop = vi.fn();
  const start = vi.fn(async () => ({
    stop,
    translate: async () => {
      throw new Error("engine closed");
    },
  }));
  const service = makeProcessTranslator(start);
  expect(await service.translate("Checking results.")).toEqual({ status: "failed" });
  expect(await service.translate("Checking again.")).toEqual({ status: "unavailable" });
  expect(start).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
  service.dispose();
});

it("keeps CRLF offsets intact, normalizes the model input and recovers from one aborted request", async () => {
  const { service, translate, stop } = fixture();
  try {
    translate.mockRejectedValueOnce(
      Object.assign(new Error("request timed out"), { name: "AbortError" }),
    );
    expect((await service.translate("Check one.")).status).toBe("failed");
    expect((await service.translate("Check two.\r\nNext sentence.")).status).toBe("translated");
    await service.translate("Check two.\nNext sentence.");
    expect(translate).toHaveBeenCalledTimes(2);
    expect(translate).toHaveBeenLastCalledWith("Check two.\nNext sentence.");
    const text = "One\r\nTwo";
    const [result] = await service.batch({ id: "crlf", segments: [text] });
    expect(result?.spans.map((r) => text.slice(r.start, r.end))).toEqual(["One", "Two"]);
    expect(stop).not.toHaveBeenCalled();
  } finally {
    service.dispose();
  }
});

const isBatch = Schema.is(ProcessTranslationBatch);
const isBatchResult = Schema.is(ProcessTranslationBatchResult);

function fixture() {
  const stop = vi.fn();
  const inspect = vi.fn(async () => "ready" as const);
  const translate = vi.fn(async (text: string) => ({
    status: "translated" as const,
    text: "译" + text.length,
  }));
  const start = vi.fn(async (_signal: AbortSignal, _threads: 1 | 2) => ({ stop, translate }));
  const service = makeTranslationService({ start, inspect });
  return { service, translate, inspect, start, stop };
}

it("returns only plain text ranges and keeps code, links, errors and protected terms out of the engine", async () => {
  const { service, translate, start, stop } = fixture();
  try {
    expect(await service.status()).toMatchObject({ threads: 2, state: "ready", device: "cpu" });
    expect(start).not.toHaveBeenCalled();
    service.configure({ enabled: true, threads: 1 });
    const segments = [
      "## Checking **results** for Kupa Code and River",
      "🙂 Reading `git status` and [manual](https://example.org) now.",
      "Error: **invalid state**\nRun npm run build\nRead src/main.ts\n> Keep this quote",
      "```ts\nconst message = 'secret';",
      "still inside the fence\n```",
      "Checking **results**",
    ];
    const input = { id: "sample", segments, protectedTerms: ["River"] };
    const result = await service.batch(input);
    expect(isBatch(input)).toBe(true);
    expect(isBatchResult(result)).toBe(true);
    expect(result.map((r) => r.status)).toEqual([
      "translated",
      "translated",
      "unchanged",
      "unchanged",
      "unchanged",
      "translated",
    ]);
    expect(result[1]?.spans.map((s) => segments[1]?.slice(s.start, s.end))).toEqual([
      "🙂 Reading",
      "and",
      "now.",
    ]);
    expect(translate.mock.calls.map(([text]) => text)).toEqual([
      "Checking",
      "results",
      "for",
      "and",
      "🙂 Reading",
      "now.",
    ]);
    expect(start.mock.calls[0]?.[1]).toBe(1);
    expect(await service.status()).toMatchObject({ threads: 1, state: "running" });
    service.configure({ enabled: false, threads: 1 });
    expect(stop).toHaveBeenCalledOnce();
    expect((await service.batch(input)).every((r) => r.status === "unavailable")).toBe(true);
    expect((await service.translate("Checking")).status).toBe("unavailable");
    expect((await service.status()).state).toBe("disabled");
    service.configure({ enabled: true, threads: 1 });
    await service.translate("Checking");
    expect(start).toHaveBeenCalledTimes(2);
  } finally {
    service.dispose();
  }
});

it("cancels a batch without consuming the next paragraph or losing other clients' work", async () => {
  const { service, translate } = fixture();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  translate.mockImplementationOnce(async () => {
    started.resolve();
    await resume.promise;
    return { status: "translated", text: "测试" };
  });
  try {
    const input = { id: "first", segments: ["Read this", "Skip this"] };
    const pending = service.batch(input);
    await started.promise;
    expect((await service.batch(input))[0]?.status).toBe("busy");
    const shared = service.translate("Read this");
    service.cancel("first");
    expect((await pending).map((r) => r.status)).toEqual(["cancelled", "cancelled"]);
    resume.resolve();
    expect(await shared).toEqual({ status: "translated", text: "测试" });
    expect(translate).toHaveBeenCalledOnce();
  } finally {
    resume.resolve();
    service.dispose();
  }
});

it("rejects oversized batches and discards partial translations on failure", async () => {
  const { service, translate } = fixture();
  try {
    expect(isBatch({ id: "sample", segments: Array(9).fill("message") })).toBe(false);
    translate
      .mockResolvedValueOnce({ status: "translated", text: "检查" })
      .mockRejectedValueOnce(new Error("offline"));
    const result = await service.batch({ id: "sample", segments: ["First **second**"] });
    expect(result).toEqual([{ status: "failed", spans: [] }]);
    expect((await service.status()).state).toBe("failed");
  } finally {
    service.dispose();
  }
});
