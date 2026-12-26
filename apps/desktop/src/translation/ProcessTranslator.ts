// oxlint-disable effecttsgo/node-builtin-import -- The desktop boundary verifies native binaries as streams and owns the Windows child and loopback socket.
// oxlint-disable effecttsgo/global-timers -- Child pipe readiness and idle teardown are callbacks outside the IPC request fiber.
import * as NodeHttp from "node:http";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ProcessTranslationResult } from "@t3tools/contracts";

const modelDigest = "bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942";
// Kupa CN Toolkit 3.1.0, llama.cpp b13559 win32-x64-vulkan, including dynamically loaded backends.
const runtimeDigest = "0b0e6dd287d9b66e5b3adf2b914ace2c95920c96472dc95ca862adf14a905481";

async function digest(path: string, signal: AbortSignal) {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) {
    hash.update(chunk);
  }
  return hash.digest();
}

interface TranslationHost {
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  readonly home: string;
  readonly systemRoot: string | undefined;
  readonly freeMemoryBytes?: () => number;
}

async function localRuntime(signal: AbortSignal, host: TranslationHost) {
  if (host.platform !== "win32" || host.arch !== "x64" || !host.systemRoot)
    return "unsupported" as const;
  const root = NodePath.join(
    host.home,
    ".gemini",
    "antigravity",
    "plugin_data",
    "prompt-injector",
    "cn-toolkit",
    "local-mt",
    "hymt3",
  );
  const bin = NodePath.join(root, "bin");
  const model = NodePath.join(root, "Hy-MT3-1.8B-Q4_K_M.gguf");
  const stat = await NodeFSP.lstat(model);
  if (!stat.isFile() || stat.size !== 1348432160 || !(await NodeFSP.lstat(bin)).isDirectory())
    return "unverified" as const;
  const names = (await NodeFSP.readdir(bin)).filter((name) => /\.(dll|exe)$/i.test(name)).sort();
  if (!names.some((name) => name.toLowerCase() === "llama-server.exe")) return "missing" as const;
  if ((host.freeMemoryBytes?.() ?? NodeOS.freemem()) < 3 * 1024 ** 3) return "lowMemory" as const;
  const hash = NodeCrypto.createHash("sha256");
  for (const name of names) {
    const path = NodePath.join(bin, name);
    const file = await NodeFSP.lstat(path);
    if (!file.isFile() || file.size > 16 * 1024 ** 2) return "unverified" as const;
    hash.update(name).update(await digest(path, signal));
  }
  if (
    hash.digest("hex") !== runtimeDigest ||
    (await digest(model, signal)).toString("hex") !== modelDigest
  )
    return "unverified" as const;
  return { bin, model, systemRoot: host.systemRoot };
}

export async function inspectLocalEngine(signal: AbortSignal, host: TranslationHost) {
  try {
    const paths = await localRuntime(signal, host);
    return typeof paths === "string" ? paths : ("ready" as const);
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT"
      ? ("missing" as const)
      : ("failed" as const);
  }
}

export function translatedText(value: unknown, source: string): ProcessTranslationResult {
  const failed = { status: "failed" } as const;
  if (!value || typeof value !== "object" || !("choices" in value) || !Array.isArray(value.choices))
    return failed;
  const choice = value.choices[0];
  const text: unknown = choice?.message?.content;
  if (
    choice?.finish_reason !== "stop" ||
    typeof text !== "string" ||
    text.length > 4096 ||
    !/\p{Script=Han}/u.test(text) ||
    /[<>\x60]|\]\(/.test(text)
  )
    return failed;
  const numbers = (s: string) =>
    s
      .match(/\d+(?:\.\d+)*/g)
      ?.sort()
      .join(" ");
  const omitted = (s: string) => /…|\.{3}/.test(s);
  if (numbers(source) !== numbers(text) || (omitted(text) && !omitted(source))) return failed;
  return { status: "translated", text: text.trim() };
}

export interface Engine {
  readonly translate: (text: string) => Promise<ProcessTranslationResult>;
  readonly stop: () => void;
}

export async function startLocalEngine(
  signal: AbortSignal,
  host: TranslationHost,
  threads: 1 | 2 = 2,
): Promise<Engine | undefined> {
  const paths = await localRuntime(signal, host);
  if (typeof paths === "string" || signal.aborted) return;
  const { bin, model, systemRoot } = paths;
  const key = NodeCrypto.randomBytes(32).toString("hex");
  const child = NodeChildProcess.spawn(
    NodePath.join(bin, "llama-server.exe"),
    [
      "--model",
      model,
      "--host",
      "127.0.0.1",
      "--port",
      "0",
      "--ctx-size",
      "2048",
      "--parallel",
      "1",
      "--threads",
      String(threads),
      "--threads-batch",
      String(threads),
      "--threads-http",
      String(threads),
      "--poll",
      "0",
      "--poll-batch",
      "0",
      "--cache-ram",
      "0",
      "--no-slots",
      "--no-agent",
      "--no-webui",
      "--no-ui-mcp-proxy",
      "--offline",
      "--no-mmproj",
      "--fit",
      "off",
      "--no-warmup",
      "--no-cors-credentials",
      "--n-gpu-layers",
      "0",
      "--device",
      "none",
      "--sleep-idle-seconds",
      "60",
      "--timeout",
      "20",
    ],
    {
      cwd: bin,
      windowsHide: true,
      env: {
        SystemRoot: systemRoot,
        PATH: NodePath.join(systemRoot, "System32"),
        LLAMA_API_KEY: key,
        OMP_NUM_THREADS: String(threads),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill();
  };
  signal.addEventListener("abort", stop, { once: true });
  process.once("exit", stop);
  child.once("close", () => {
    signal.removeEventListener("abort", stop);
    process.off("exit", stop);
  });
  const port = await new Promise<number | undefined>((resolve) => {
    let pending = "";
    const timer = setTimeout(() => {
      stop();
      resolve(undefined);
    }, 20000);
    function finish(port?: number) {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.stderr.off("data", onData);
      child.stdout.resume();
      child.stderr.resume();
      resolve(port);
    }
    function onData(data: Buffer) {
      pending = (pending + data.toString()).slice(-4096);
      const match = /listening on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\s/.exec(pending);
      if (match) finish(Number(match[1]));
    }
    child.once("error", () => finish());
    child.once("exit", () => finish());
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
  });
  if (!port || signal.aborted || child.exitCode !== null) {
    stop();
    return;
  }
  return {
    stop,
    async translate(text) {
      if (child.killed || child.exitCode !== null) throw new Error("Translation process exited");
      const body = JSON.stringify({
        messages: [
          {
            role: "user",
            content:
              "将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释：\n\n" + text,
          },
        ],
        max_tokens: 768,
        temperature: 0,
        stream: false,
        cache_prompt: false,
      });
      // Bypass proxy discovery entirely. No redirects, no ambient cookies, no remote endpoint.
      const raw = await new Promise<string>((resolve, reject) => {
        const request = NodeHttp.request(
          {
            agent: false,
            host: "127.0.0.1",
            port,
            path: "/v1/chat/completions",
            method: "POST",
            signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
            headers: {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
              authorization: "Bearer " + key,
            },
          },
          (response) => {
            let result = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => {
              result += chunk;
              if (result.length > 65536) response.destroy(new Error("Local response too large"));
            });
            response.once("error", reject);
            response.once("end", () => resolve(response.statusCode === 200 ? result : "null"));
          },
        );
        request.once("error", reject);
        request.end(body);
      });
      return translatedText(JSON.parse(raw), text);
    },
  };
}

export function makeProcessTranslator(start: (signal: AbortSignal) => Promise<Engine | undefined>) {
  const controller = new AbortController();
  const cache = new Map<string, string>();
  const pending = new Map<string, Promise<ProcessTranslationResult>>();
  let worker: Engine | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let tail = Promise.resolve();
  let retryAfter = 0;
  let timedOut = false;

  function release() {
    worker?.stop();
    worker = undefined;
  }

  async function run(text: string, key: string): Promise<ProcessTranslationResult> {
    if (controller.signal.aborted || performance.now() < retryAfter)
      return { status: "unavailable" };
    try {
      worker ??= await start(controller.signal);
      if (!worker || controller.signal.aborted) {
        release();
        retryAfter = performance.now() + 60000;
        return { status: "unavailable" };
      }
      const result = await worker.translate(text);
      timedOut = false;
      if (controller.signal.aborted) return { status: "unavailable" };
      if (result.status === "translated") {
        if (cache.size >= 256) cache.delete(cache.keys().next().value ?? "");
        cache.set(key, result.text);
      }
      return result;
    } catch (cause) {
      if (controller.signal.aborted) return { status: "unavailable" };
      const status = worker ? "failed" : "unavailable";
      const aborted = worker && cause instanceof Error && cause.name === "AbortError";
      if (aborted && !timedOut) {
        timedOut = true;
        return { status: "failed" };
      }
      release();
      timedOut = false;
      retryAfter = performance.now() + (aborted ? 3000 : 60000);
      return { status };
    }
  }

  return {
    running: () => worker !== undefined,
    failed: () => performance.now() < retryAfter,
    async translate(source: string): Promise<ProcessTranslationResult> {
      if (controller.signal.aborted) return { status: "unavailable" };
      const text = source.replaceAll("\r\n", "\n");
      if (
        text.length > 1200 ||
        !/[a-z]{2}/i.test(text) ||
        /[\x00-\x08\x0b-\x1f\x60<>\\]|:\/\/|\]\(|\bBearer\s+|\bsk-[\w-]+|(?:^|\s)\/\S/i.test(text)
      )
        return { status: "unsupported" };
      const key = NodeCrypto.createHash("sha256").update(text).digest("hex");
      const cached = cache.get(key);
      if (cached !== undefined) return { status: "translated", text: cached };
      const existing = pending.get(key);
      if (existing) return existing;
      if (pending.size >= 8) return { status: "busy" };
      clearTimeout(idle);
      const request = tail
        .then(() => run(text, key))
        .finally(() => {
          pending.delete(key);
          if (!pending.size && worker && !controller.signal.aborted)
            idle = setTimeout(release, 90000);
        });
      pending.set(key, request);
      tail = request.then(() => {});
      return request;
    },
    dispose() {
      clearTimeout(idle);
      controller.abort();
      release();
      cache.clear();
    },
  };
}
