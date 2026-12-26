// oxlint-disable effecttsgo/node-builtin-import -- isolated process fixtures exercise real job ownership and systemd launches.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { AgentScope, releaseRefusedSpawn } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import { makeCodexAppServerSpawnCommand } from "../orchestration-v2/Adapters/CodexAdapter.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProviderProcesses from "./providerProcesses.ts";
import { make, makeWindows, ownedAgentSlice } from "./agentScope.ts";
import { windowsKillJob } from "./windowsJob.ts";

const GiB = 1024 ** 3;

interface FakeUnit {
  activeState: string;
  result: string;
  oomPolicy?: string;
  controlGroup?: string;
}

const withFakeSystemd = <A, E>(
  body: (input: {
    readonly scope: Effect.Success<typeof make>;
    readonly units: Map<string, FakeUnit>;
    readonly calls: ReadonlyArray<ReadonlyArray<string>>;
    readonly failingVerbs: Set<string>;
    readonly stateDir: string;
    readonly cgroupRoot: string;
    readonly memory: { total: number; swapKb: number };
  }) => Effect.Effect<A, E>,
  // A user manager older than systemd 253 rejects OOMPolicy on scopes.
  {
    oomPolicy = true,
    leftovers = false,
    liveOwner = false,
  }: {
    readonly oomPolicy?: boolean;
    readonly leftovers?: boolean;
    readonly liveOwner?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-agent-scope-"));
    for (const name of ["systemd-run", "systemctl", "agent"]) {
      NodeFS.writeFileSync(NodePath.join(bin, name), "", { mode: 0o755 });
    }
    const cgroupRoot = NodePath.join(bin, "cgroup");
    const fixturePath = (path: string) =>
      path.replace(NodePath.normalize("/sys/fs/cgroup"), cgroupRoot);
    const units = new Map<string, FakeUnit>();
    const calls: Array<ReadonlyArray<string>> = [];
    const failingVerbs = new Set<string>();
    const memory = { total: 16 * GiB, swapKb: 2 * 1024 ** 2 };
    const output = (stdout: string, code = 0): ProcessRunner.ProcessRunOutput => ({
      stdout,
      stderr: "",
      code: ChildProcessSpawner.ExitCode(code),
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutInvalidUtf8: false,
      stderrInvalidUtf8: false,
    });
    const runner = ProcessRunner.ProcessRunner.of({
      run: ({ args }) =>
        Effect.sync(() => {
          calls.push(args);
          if (!oomPolicy && args.some((arg) => arg.startsWith("--property=OOMPolicy="))) {
            return output("", 1);
          }
          const [, verb, unit = ""] = args;
          if (failingVerbs.has(verb!)) return output("", 1);
          if (verb === "reset-failed") units.delete(unit);
          if (verb !== "show") return output("");
          const state = units.get(unit);
          return output(
            state === undefined
              ? "LoadState=not-found\nActiveState=inactive\nResult=success\n"
              : `LoadState=loaded\nActiveState=${state.activeState}\nResult=${state.result}\n` +
                  `OOMPolicy=${state.oomPolicy ?? ""}\nControlGroup=${state.controlGroup ?? ""}\n`,
          );
        }),
    });
    const fileSystem = yield* FileSystem.FileSystem;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    if (leftovers) {
      units.set(ownedAgentSlice(stateDir), { activeState: "active", result: "success" });
      units.set(ownedAgentSlice(stateDir, "t3code"), { activeState: "active", result: "success" });
    }
    const scope = yield* make.pipe(
      Effect.provideService(ProviderProcesses.ProviderProcesses, { hasOtherLiveOwner: liveOwner }),
      Effect.provideService(ProcessRunner.ProcessRunner, runner),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.TotalMemoryBytes, () => memory.total),
      Effect.provideService(HostProcess.Environment, {
        PATH: bin,
        XDG_RUNTIME_DIR: "/run/user/1",
      }),
      Effect.provideService(FileSystem.FileSystem, {
        ...fileSystem,
        readFileString: (path, encoding) =>
          path === "/proc/meminfo"
            ? Effect.sync(() => `MemTotal:       16384 kB\nSwapTotal:      ${memory.swapKb} kB\n`)
            : fileSystem.readFileString(fixturePath(path), encoding),
        readDirectory: (path, options) => fileSystem.readDirectory(fixturePath(path), options),
        writeFileString: (path, data, options) =>
          fileSystem.writeFileString(fixturePath(path), data, options),
      }),
    );
    return yield* body({ scope, units, calls, failingVerbs, stateDir, cgroupRoot, memory }).pipe(
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(bin, { recursive: true, force: true }))),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-scope-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

const unitOf = (launch: Pick<ChildProcess.StandardCommand, "args">) =>
  launch.args
    .map(String)
    .find((arg) => arg.startsWith("--unit="))
    ?.slice("--unit=".length) ?? "";

const sliceOf = (launch: { readonly args: ReadonlyArray<string> }) =>
  launch.args.find((arg) => arg.startsWith("--slice="))?.slice("--slice=".length) ?? "";

/** An active scope as systemd and the kernel report it, with the agent itself gone. */
const exitedAgent = (
  units: Map<string, FakeUnit>,
  cgroupRoot: string,
  unit: string,
  {
    populated,
    oomKills,
    oomPolicy = "stop",
  }: {
    readonly populated: boolean;
    readonly oomKills: number | undefined;
    readonly oomPolicy?: string;
  },
) => {
  const controlGroup = `/${unit}`;
  NodeFS.mkdirSync(NodePath.join(cgroupRoot, controlGroup), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(cgroupRoot, controlGroup, "cgroup.events"),
    `populated ${populated ? 1 : 0}\nfrozen 0\n`,
  );
  // An undefined count leaves memory.events unreadable.
  if (oomKills !== undefined) {
    NodeFS.writeFileSync(
      NodePath.join(cgroupRoot, controlGroup, "memory.events"),
      `low 0\nhigh 0\nmax 0\noom ${oomKills}\noom_kill ${oomKills}\noom_group_kill 0\n`,
    );
  }
  units.set(unit, { activeState: "active", result: "success", oomPolicy, controlGroup });
};

const stopsOf = (calls: ReadonlyArray<ReadonlyArray<string>>) =>
  calls.filter(([, verb]) => verb === "stop");
const launchCodex = (
  scope: Effect.Success<typeof make>,
  threadId: string,
  env?: NodeJS.ProcessEnv,
) =>
  makeCodexAppServerSpawnCommand({ command: "agent", args: ["app-server"], threadId, env }).pipe(
    Effect.provideService(AgentScope, scope),
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.map(({ command }) => {
      assert(ChildProcess.isStandardCommand(command));
      return command;
    }),
  );

describe("Windows agent ownership", () => {
  it.live.skipIf(
    HostProcess.Platform.defaultValue() !== "win32" ||
      !["x64", "arm64"].includes(HostProcess.Architecture.defaultValue()),
  )("closing the last job handle stops an owned child without a JS shutdown callback", () =>
    Effect.gen(function* () {
      const child = NodeChildProcess.spawn(process.execPath, ["-e", "process.stdin.resume()"], {
        windowsHide: true,
        env: {},
        stdio: ["pipe", "ignore", "ignore"],
      });
      const exit = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      yield* Effect.addFinalizer(() => Effect.sync(() => child.stdin.end()));
      const job = windowsKillJob(child.pid!);
      assert.isDefined(job);
      job.close();
      yield* Effect.promise(() => exit);
      expect(job.active()).toBeUndefined();
    }),
  );

  it.effect("leaves persistent services and terminals outside owned CLI jobs", () =>
    Effect.gen(function* () {
      const scope = makeWindows();
      expect(
        (yield* scope.wrap({
          command: "terminal",
          name: "terminal",
          args: [],
          survivesRestart: true,
        })).unit,
      ).toBeUndefined();
      expect((yield* scope.windowsJobs!).jobs).toEqual([]);
    }),
  );

  it.effect("forgets a launch the system refused, and only that", () =>
    Effect.gen(function* () {
      const scope = makeWindows();
      const launch = { command: "cli", args: [], name: "codex", threadId: "one" };
      const refused = yield* scope.wrap(launch);
      const missing = Object.assign(new Error("spawn cli ENOENT"), { syscall: "spawn cli" });
      yield* releaseRefusedSpawn(scope, refused.unit, { reason: { cause: missing } });
      yield* scope.stop(refused.unit!);
      expect((yield* scope.windowsJobs!).jobs).toEqual([]);

      // A launcher that died may have started the process before it could say so.
      const lost = yield* scope.wrap(launch);
      yield* releaseRefusedSpawn(
        scope,
        lost.unit,
        new Error("The process launcher thread exited."),
      );
      yield* scope.stop(lost.unit!);
      expect((yield* scope.windowsJobs!).jobs).toMatchObject([
        { unit: lost.unit, state: { phase: "unverified", reason: "attachment" } },
      ]);
    }),
  );

  it.effect("a concurrent stop waits for accounting and a shared job stays unattributed", () =>
    Effect.gen(function* () {
      let active = 2;
      let stops = 0;
      let closed = 0;
      const scope = makeWindows(() => ({
        covered: true,
        pids: () => [],
        terminate: () => ++stops === 1,
        active: () => active,
        close: () => {
          closed++;
        },
      }));
      const { unit } = yield* scope.wrap({
        command: "cli",
        args: [],
        name: "codex",
        shared: true,
        threadId: "one",
      });
      yield* scope.hold(unit!, 12);
      const stopping = yield* Effect.all([scope.stop(unit!), scope.stop(unit!)], {
        concurrency: 2,
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust("25 millis");
      const report = yield* scope.windowsJobs!;
      expect(report.jobs).toEqual([{ unit, agent: "codex", state: { phase: "stopping" } }]);
      expect(closed).toBe(0);
      active = 0;
      yield* TestClock.adjust("25 millis");
      yield* Fiber.join(stopping);
      expect((yield* scope.windowsJobs!).jobs[0]?.state.phase).toBe("stopped");
      expect({ stops, closed }).toEqual({ stops: 1, closed: 1 });
    }),
  );

  it.effect(
    "never reports success after a missing job, partial coverage, failed termination, unreadable counts or timeout",
    () =>
      Effect.gen(function* () {
        for (const reason of ["attachment", "coverage", "termination", "query", "timeout"]) {
          let closed = 0;
          const scope = makeWindows(() =>
            reason === "attachment"
              ? undefined
              : {
                  covered: reason !== "coverage",
                  pids: () => [],
                  terminate: () => reason !== "termination",
                  active: () => (reason === "query" ? undefined : reason === "timeout" ? 1 : 0),
                  close: () => {
                    closed++;
                  },
                },
          );
          const { unit } = yield* scope.wrap({
            command: "cli",
            args: [],
            name: "acp",
            threadId: "two",
          });
          yield* scope.hold(unit!, 13);
          const stop = yield* scope.stop(unit!).pipe(Effect.forkChild);
          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(stop);
          yield* scope.stop(unit!);
          expect((yield* scope.windowsJobs!).jobs).toEqual([
            { unit, agent: "acp", threadId: "two", state: { phase: "unverified", reason } },
          ]);
          expect(closed).toBe(reason === "attachment" ? 0 : 1);
        }
      }),
  );

  it.live.skipIf(
    HostProcess.Platform.defaultValue() !== "win32" ||
      !["x64", "arm64"].includes(HostProcess.Architecture.defaultValue()),
  )(
    "verifies a real job with children born before and after attachment and leaves a separate CLI alive",
    () =>
      Effect.gen(function* () {
        const onExit = (child: NodeChildProcess.ChildProcess) =>
          new Promise<void>((resolve) => child.once("exit", () => resolve()));
        const data = (stream: NodeJS.ReadableStream) =>
          new Promise<string>((resolve) =>
            stream.once("data", (chunk: Buffer) => resolve(String(chunk))),
          );
        const launch = (source: string) =>
          Effect.acquireRelease(
            Effect.sync(() =>
              NodeChildProcess.spawn(process.execPath, ["-e", source], {
                windowsHide: true,
                stdio: ["pipe", "pipe", "ignore"],
                env: {},
              }),
            ),
            (child) =>
              Effect.promise(async () => {
                if (child.exitCode !== null || child.signalCode !== null) return;
                const exited = onExit(child);
                child.stdin.end();
                child.kill();
                await exited;
              }),
          );
        const sibling = yield* launch("process.stdin.pipe(process.stdout)");
        const root = yield* launch(`
        function start() {
          const child = require('node:child_process').spawn(process.execPath,
           ['-e','process.stdin.resume()'],{stdio:['pipe','ignore','ignore'],windowsHide:true});
          process.stdout.write(String(child.pid));
        }
        process.stdin.on('data', start);
        start();
      `);
        const first = Number(yield* Effect.promise(() => data(root.stdout)));
        const scope = makeWindows();
        const { unit } = yield* scope.wrap({
          command: "cli",
          args: [],
          name: "acp",
          threadId: "native",
        });
        yield* scope.hold(unit!, root.pid!);
        yield* Effect.addFinalizer(() => scope.stop(unit!));
        const secondReady = data(root.stdout);
        root.stdin.write("launch");
        const second = Number(yield* Effect.promise(() => secondReady));
        const pids = scope.windowsJobPids!(unit!);
        // Windows can also add a console host for each child.
        expect(pids).toEqual(expect.arrayContaining([root.pid, first, second]));
        expect(pids).not.toContain(sibling.pid);
        expect(pids).not.toContain(process.pid);
        expect((yield* scope.windowsJobs!).jobs[0]?.state.phase).toBe("running");
        const exit = onExit(root);
        yield* scope.stop(unit!);
        expect((yield* scope.windowsJobs!).jobs[0]?.state.phase).toBe("stopped");
        yield* Effect.promise(() => exit);
        const echo = data(sibling.stdout);
        sibling.stdin.write("alive");
        expect(yield* Effect.promise(() => echo)).toBe("alive");
      }).pipe(Effect.scoped),
  );
});

describe("AgentScope service", () => {
  it.effect("labels a thread from its newest scope until its next session clears it", () =>
    withFakeSystemd(({ scope, units }) =>
      Effect.gen(function* () {
        const first = yield* scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
        units.set(unitOf(first), { activeState: "failed", result: "oom-kill" });
        const second = yield* scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
        units.set(unitOf(second), { activeState: "active", result: "success" });
        expect(yield* scope.oomKilled("a")).toBe(false);

        units.set(unitOf(second), { activeState: "failed", result: "oom-kill" });
        expect(yield* scope.oomKilled("a")).toBe(true);
        units.delete(unitOf(second));
        expect(yield* scope.oomKilled("a")).toBe(true);

        yield* scope.clear("a");
        expect(yield* scope.oomKilled("a")).toBe(false);
      }),
    ),
  );

  it.effect(
    "keeps shared Codex scopes running without attributing their OOM to the launch thread",
    () =>
      withFakeSystemd(({ scope, units, calls }) =>
        Effect.gen(function* () {
          const agent = yield* scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
          expect(agent.args).toContain("--property=OOMPolicy=stop");
          units.set(unitOf(agent), { activeState: "failed", result: "oom-kill" });
          expect(yield* scope.oomKilled("a")).toBe(true);

          const executable = String(agent.args.at(-1));
          const codex = yield* launchCodex(scope, "a", {
            PATH: NodePath.relative(process.cwd(), NodePath.dirname(executable)),
          });
          // Anchored to the cwd for systemd-run, with its ".." kept; it names the same file.
          const anchored = String(codex.args.at(-2));
          expect(NodePath.isAbsolute(anchored)).toBe(true);
          expect(NodePath.isAbsolute(executable)).toBe(true);
          expect(NodePath.resolve(anchored)).toBe(NodePath.resolve(executable));
          expect(codex.args).toContain("--property=OOMPolicy=continue");
          expect(codex.args).not.toContain("--property=OOMPolicy=stop");
          expect(codex.args).toContain("--property=TimeoutStopSec=10s");
          expect(codex.args).toContain("--collect");
          units.set(unitOf(codex), { activeState: "active", result: "success" });
          expect(yield* scope.oomKilled("a")).toBe(false);
          units.set(unitOf(codex), { activeState: "failed", result: "oom-kill" });
          expect(yield* scope.oomKilled("a")).toBe(false);
          expect(
            calls.filter(([, verb, unit]) => verb === "show" && unit === unitOf(codex)),
          ).toEqual([]);
        }),
      ),
  );

  it.effect.each([{ oomPolicy: true }, { oomPolicy: false }])(
    "Force stop kills a thread's own scope but never a shared Codex scope (OOM policy $oomPolicy)",
    ({ oomPolicy }) =>
      withFakeSystemd(
        ({ scope, units, calls, cgroupRoot }) =>
          Effect.gen(function* () {
            const agent = yield* scope.wrap({
              command: "agent",
              args: [],
              name: "t",
              threadId: "a",
            });
            exitedAgent(units, cgroupRoot, unitOf(agent), { populated: true, oomKills: 0 });
            const codex = yield* launchCodex(scope, "b");
            exitedAgent(units, cgroupRoot, unitOf(codex), { populated: true, oomKills: 0 });

            expect(yield* scope.kill("a")).toBe(true);
            expect(
              NodeFS.readFileSync(NodePath.join(cgroupRoot, unitOf(agent), "cgroup.kill"), "utf8"),
            ).toBe("1");
            expect(yield* scope.kill("b")).toBe(false);
            expect(NodeFS.existsSync(NodePath.join(cgroupRoot, unitOf(codex), "cgroup.kill"))).toBe(
              false,
            );
            expect(calls.filter(([, verb]) => verb === "kill")).toEqual([]);
          }),
        { oomPolicy },
      ),
  );

  it.effect("follows a live memory or swap change at the next launch", () =>
    withFakeSystemd(({ scope, calls, failingVerbs, memory }) =>
      Effect.gen(function* () {
        const launch = scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
        const memoryLimits = () =>
          calls
            .filter(
              ([, verb, , slice]) =>
                verb === "set-property" && slice === "app-kupacode-agents.slice",
            )
            .map((args) => args.slice(4));
        yield* launch;
        yield* launch;
        expect(memoryLimits()).toEqual([[`MemoryHigh=${10 * GiB}`, `MemoryMax=${12 * GiB}`]]);

        // A VM balloon or `pct set --memory` grows RAM while the server keeps running.
        memory.total = 22 * GiB;
        failingVerbs.add("set-property");
        yield* launch;
        yield* launch;
        failingVerbs.delete("set-property");
        yield* launch;
        yield* launch;
        const grown = [`MemoryHigh=${16 * GiB}`, `MemoryMax=${18 * GiB}`];
        expect(memoryLimits()).toEqual([
          [`MemoryHigh=${10 * GiB}`, `MemoryMax=${12 * GiB}`],
          grown,
          grown,
          grown,
        ]);

        // Without swap, MemoryHigh only throttles; MemoryMax must OOM-kill the runaway.
        memory.swapKb = 0;
        yield* launch;
        expect(memoryLimits().at(-1)).toEqual(["MemoryHigh=infinity", `MemoryMax=${18 * GiB}`]);
      }),
    ),
  );

  it.effect("stops agents a killed server left before startup completes", () =>
    withFakeSystemd(
      ({ scope, calls, stateDir }) =>
        Effect.gen(function* () {
          expect(stopsOf(calls)).toEqual([
            ["--user", "stop", ownedAgentSlice(stateDir)],
            ["--user", "stop", ownedAgentSlice(stateDir, "t3code")],
          ]);
          const agent = yield* scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
          expect(sliceOf(agent)).toBe(ownedAgentSlice(stateDir));
          expect(agent.args).toContain("--property=TimeoutStopSec=10s");
          const terminal = yield* scope.wrap({
            command: "agent",
            args: [],
            name: "terminal",
            survivesRestart: true,
          });
          expect(sliceOf(terminal)).toBe("app-kupacode-agents.slice");
          expect(terminal.args).toContain("--no-ask-password");
          expect(stopsOf(calls)).toHaveLength(2);
        }),
      { leftovers: true },
    ),
  );

  it.effect("leaves the slice to another live server sharing this home", () =>
    withFakeSystemd(({ calls }) => Effect.sync(() => expect(stopsOf(calls)).toEqual([])), {
      leftovers: true,
      liveOwner: true,
    }),
  );

  it.effect("stops leftover processes only in an active agent scope", () =>
    withFakeSystemd(({ scope, units, calls, cgroupRoot }) =>
      Effect.gen(function* () {
        const agent = yield* scope.wrap({ command: "agent", args: [], name: "t", threadId: "a" });
        const unit = unitOf(agent);
        expect(agent.unit).toBe(unit);

        yield* scope.stop("session-2.scope");
        expect(calls.some((args) => args.includes("session-2.scope"))).toBe(false);
        yield* scope.stop(unit);
        exitedAgent(units, cgroupRoot, unit, { populated: false, oomKills: 0 });
        yield* scope.stop(unit);
        exitedAgent(units, cgroupRoot, unit, { populated: true, oomKills: 0 });
        units.get(unit)!.activeState = "deactivating";
        yield* scope.stop(unit);
        expect(stopsOf(calls)).toEqual([]);

        units.get(unit)!.activeState = "active";
        yield* scope.stop(unit);
        expect(stopsOf(calls)).toEqual([["--user", "stop", "--no-block", unit]]);
        expect(yield* scope.oomKilled("a")).toBe(false);
      }),
    ),
  );
});
