// oxlint-disable effecttsgo/node-builtin-import -- inspects and restores Node's process-wide TLS CA list, which has no Effect service

import { it } from "@effect/vitest";
import * as NodeTls from "node:tls";
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import { describe, expect } from "vite-plus/test";

import { makeWindows } from "../process/agentScope.ts";
import {
  makeApplyDesktopShellEnvironmentSnapshot,
  reportAgentJobs,
} from "./DesktopTelemetryReceiver.ts";

describe("DesktopTelemetryReceiver", () => {
  it.effect(
    "only a ready primary pause drains owned jobs, after checkpointing, without returning identifiers",
    () =>
      Effect.gen(function* () {
        const events: string[] = [];
        const scope = makeWindows(() => ({
          covered: true,
          pids: () => [123],
          active: () => (events.includes("terminate") ? 0 : 1),
          terminate: () => {
            events.push("terminate");
            return true;
          },
          close: () => {
            events.push("close");
          },
        }));
        const { unit } = yield* scope.wrap({
          command: "fake-cli",
          args: [],
          name: "claude",
          threadId: "private-thread",
        });
        yield* scope.hold(unit!, 123);
        const shutdown = yield* Effect.cached(
          Effect.sync(() => {
            events.push("checkpoint");
            return 1;
          }),
        );
        const request = { version: 1, requestId: "test", type: "pauseAgentJobs" } as const;
        const early = yield* reportAgentJobs(scope, request, undefined);
        expect(early.incomplete).toBe(true);
        const before = yield* reportAgentJobs(
          scope,
          { ...request, type: "inspectAgentJobs" },
          shutdown,
        );
        expect(before.groups).toEqual([{ agent: "claude", phase: "running", count: 1 }]);
        expect(events).toEqual([]);
        const result = yield* reportAgentJobs(scope, request, shutdown);
        expect(result).toEqual({
          version: 1,
          type: "agentJobs",
          requestId: "test",
          preparedContinuations: 1,
          incomplete: false,
          groups: [{ agent: "claude", phase: "stopped", count: 1 }],
        });
        expect(yield* reportAgentJobs(scope, request, shutdown)).toEqual(result);
        expect(events).toEqual(["checkpoint", "terminate", "close"]);
        const retry = yield* Effect.exit(
          scope.wrap({ command: "late-retry", args: [], name: "codex", shared: true }),
        );
        expect(retry._tag).toBe("Failure");
        expect(yield* reportAgentJobs(scope, request, shutdown)).toEqual(result);
        const failed = yield* reportAgentJobs(scope, request, Effect.undefined);
        expect(failed.incomplete).toBe(true);
        expect(failed.preparedContinuations).toBeUndefined();
      }),
  );

  it.effect("reports a pending SDK spawn and drains its late PID without allowing a retry", () =>
    Effect.gen(function* () {
      let terminated = false;
      const scope = makeWindows(() => ({
        covered: true,
        active: () => (terminated ? 0 : 1),
        pids: () => [123],
        terminate: () => {
          terminated = true;
          return true;
        },
        close: () => {},
      }));
      const launch = scope.windowsLaunch!;
      const unit = launch.reserve("claude", "thread");
      const request = { version: 1, requestId: "pending", type: "pauseAgentJobs" } as const;
      const result = yield* reportAgentJobs(scope, request, Effect.succeed(0));
      expect(result.groups).toEqual([{ agent: "claude", phase: "starting", count: 1 }]);
      expect(launch.reserve("claude", "thread")).toBeUndefined();
      expect(terminated).toBe(false);
      yield* scope.hold(unit!, 123);
      expect(terminated).toBe(true);
      expect((yield* scope.windowsJobs!).jobs[0]?.state.phase).toBe("stopped");
    }),
  );

  it.effect("updates live TLS trust when shell certificates arrive after startup", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped();
      const certificatePath = path.join(directory, "extra-ca.pem");
      const original = NodeTls.getCACertificates("default");
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeTls.setDefaultCACertificates(original)),
      );
      const baseline = NodeTls.rootCertificates[0]!;
      const extra = NodeTls.rootCertificates[1]!;
      const replacement = NodeTls.rootCertificates[2]!;
      NodeTls.setDefaultCACertificates([baseline]);
      yield* fs.writeFileString(certificatePath, `${extra}\n${replacement}`);
      const environment: NodeJS.ProcessEnv = { T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING: "1" };
      const applySnapshot = makeApplyDesktopShellEnvironmentSnapshot(environment, "darwin");
      const message = {
        version: 1,
        type: "shellEnvironment",
        platform: "darwin",
        discovered: true,
        environment: { NODE_EXTRA_CA_CERTS: certificatePath },
      } as const;
      const fingerprints = (certificates: ReadonlyArray<string>) =>
        certificates.map((pem) => new NodeCrypto.X509Certificate(pem).fingerprint256).sort();
      yield* applySnapshot({ ...message, platform: "win32" });
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(fingerprints([baseline]));
      expect(environment.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING).toBe("1");
      yield* applySnapshot(message);
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(
        fingerprints([baseline, extra, replacement]),
      );
      expect(environment.NODE_EXTRA_CA_CERTS).toBe(certificatePath);
      expect(environment.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING).toBeUndefined();

      yield* fs.writeFileString(certificatePath, replacement);
      yield* applySnapshot(message);
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(
        fingerprints([baseline, replacement]),
      );

      yield* fs.writeFileString(
        certificatePath,
        "-----BEGIN CERTIFICATE-----\ninvalid\n-----END CERTIFICATE-----",
      );
      yield* applySnapshot(message);
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(
        fingerprints([baseline, replacement]),
      );
      yield* fs.remove(certificatePath);
      const warnings: Array<Logger.Options<unknown>> = [];
      yield* applySnapshot(message).pipe(
        Effect.provide(
          Logger.layer([Logger.make((entry) => warnings.push(entry))], {
            mergeWithExisting: false,
          }),
        ),
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.message).toEqual(["Failed to update desktop shell TLS certificates."]);
      expect(Cause.squash(warnings[0]!.cause)).toMatchObject({ _tag: "PlatformError" });
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(
        fingerprints([baseline, replacement]),
      );

      yield* applySnapshot({ ...message, environment: { NODE_EXTRA_CA_CERTS: null } });
      expect(fingerprints(NodeTls.getCACertificates("default"))).toEqual(fingerprints([baseline]));
      expect(environment.NODE_EXTRA_CA_CERTS).toBeUndefined();

      NodeTls.setDefaultCACertificates([]);
      yield* fs.writeFileString(certificatePath, extra);
      const applyOpaqueTrust = makeApplyDesktopShellEnvironmentSnapshot(environment, "darwin");
      yield* applyOpaqueTrust(message);
      expect(NodeTls.getCACertificates("default")).toEqual([]);
      expect(environment.NODE_EXTRA_CA_CERTS).toBe(certificatePath);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    { platform: "darwin", discovered: true, applied: true, pending: false },
    { platform: "darwin", discovered: false, applied: true, pending: true },
  ])(
    "applies platform=$platform discovered=$discovered with pending=$pending",
    ({ platform, discovered, applied, pending }) =>
      Effect.gen(function* () {
        const environment: NodeJS.ProcessEnv = {
          PATH: "/old/bin",
          JAVA_HOME: "/old/java",
          UNRELATED: "keep",
          T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING: "1",
        };
        yield* makeApplyDesktopShellEnvironmentSnapshot(
          environment,
          "darwin",
        )({
          version: 1,
          type: "shellEnvironment",
          platform,
          discovered,
          environment: { PATH: "/fresh/bin", JAVA_HOME: null },
        });
        expect(environment).toEqual({
          PATH: applied ? "/fresh/bin" : "/old/bin",
          ...(applied ? {} : { JAVA_HOME: "/old/java" }),
          UNRELATED: "keep",
          ...(pending ? { T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING: "1" } : {}),
        });
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
