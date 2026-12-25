import { expect, it, vi } from "vite-plus/test";
import { makeProcessTranslator, translatedText } from "./ProcessTranslator.ts";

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
  expect(result("正在执行 12 项检查。<img>").status).toBe("failed");
  expect(result("Running 12 checks.").status).toBe("failed");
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
