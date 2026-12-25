import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { readRuleFiles } from "./KupaThreadRules.ts";

it.layer(NodeServices.layer)("Kupa thread rule metadata", (it) => {
  it.effect(
    "uses exact live evidence, ignores foreign paths and detects edits without inferring a load from mtime",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const home = path.join(root, "isolated");
        const cwd = path.join(root, "worktree");
        yield* fs.makeDirectory(home);
        yield* fs.makeDirectory(cwd);
        const global = path.join(home, "AGENTS.md");
        const project = path.join(cwd, "AGENTS.md");
        const instance = {
          driverKind: ProviderDriverKind.make("codex"),
          ruleHome: { directory: home },
        };
        for (const file of [global, project]) {
          yield* fs.writeFileString(file, "private rule content");
          yield* fs.utimes(file, 100, 100);
        }
        const period = { requestedAtMs: 200000, reportedAtMs: 300000 };
        const evidence = new Map([
          [project, period],
          [path.join(root, "other", "AGENTS.md"), period],
        ]);
        const result = yield* readRuleFiles(instance, cwd, evidence);
        expect(result.availability).toBe("available");
        expect(result.files).toHaveLength(4);
        expect(result.files.find((f) => f.path === global)).toMatchObject({
          scope: "global",
          exists: true,
          status: "unknown",
          reportedAt: null,
        });
        expect(result.files.find((f) => f.path === project)).toMatchObject({
          scope: "project",
          exists: true,
          status: "loaded",
          modifiedAt: "1970-01-01T00:01:40.000Z",
        });
        expect(JSON.stringify(result)).not.toContain("private rule content");
        expect(
          (yield* readRuleFiles(instance, cwd, undefined)).files.every(
            (f) => f.status === "unknown",
          ),
        ).toBe(true);
        for (const [time, status] of [
          [250, "unknown"],
          [350, "pendingRestart"],
        ] as const) {
          yield* fs.utimes(project, time, time);
          const update = yield* readRuleFiles(instance, cwd, evidence);
          expect(update.files.find((f) => f.path === project)?.status).toBe(status);
        }
        yield* fs.remove(project);
        const removed = yield* readRuleFiles(instance, cwd, evidence);
        expect(removed.files.find((f) => f.path === project)).toMatchObject({
          exists: false,
          status: "pendingRestart",
          modifiedAt: null,
        });
      }),
  );
  it.effect(
    "separates Antigravity source files from the active profile, including absent files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const sourceDirectory = path.join(root, "source");
        const directory = path.join(root, "profile");
        yield* fs.makeDirectory(sourceDirectory);
        const file = path.join(sourceDirectory, "GEMINI.md");
        yield* fs.writeFileString(file, "personal");
        const { files, availability } = yield* readRuleFiles(
          {
            driverKind: ProviderDriverKind.make("antigravity"),
            ruleHome: { directory, sourceDirectory },
          },
          undefined,
          undefined,
        );
        expect(availability).toBe("partial");
        expect(files.find((f) => f.path === file)).toMatchObject({
          exists: true,
          status: "unknown",
          origin: "source",
        });
        expect(files.find((f) => f.path === path.join(directory, "GEMINI.md"))).toMatchObject({
          exists: false,
          status: "unknown",
          origin: "native",
        });
        expect(files.some((f) => f.scope === "project")).toBe(false);
      }),
  );
  it.effect(
    "finds nested Claude rules and does not descend through linked folders or read file bodies",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const linked = path.join(root, ".claude");
        const nested = path.join(root, "rules", "style");
        yield* fs.makeDirectory(nested, { recursive: true });
        yield* fs.makeDirectory(linked);
        const file = path.join(nested, "team.md");
        yield* fs.writeFileString(file, "personal");
        const { files, availability } = yield* readRuleFiles(
          { driverKind: ProviderDriverKind.make("claudeAgent"), ruleHome: { directory: root } },
          root,
          undefined,
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            lstat: (target) => {
              expect(target.startsWith(linked + path.sep)).toBe(false);
              return fs
                .lstat(target)
                .pipe(
                  Effect.map((info) =>
                    target === linked ? { ...info, type: "SymbolicLink" as const } : info,
                  ),
                );
            },
            readDirectoryEntries: (target) => {
              expect(target.startsWith(linked)).toBe(false);
              return fs.readDirectoryEntries(target);
            },
            readFile: () => Effect.die("must not read file"),
            readFileString: () => Effect.die("must not read file"),
          }),
        );
        expect(availability).toBe("partial");
        expect(files.find((f) => f.path === file)).toMatchObject({
          scope: "global",
          exists: true,
          status: "unknown",
        });
        expect(files.find((f) => f.path === path.join(linked, "CLAUDE.md"))).toMatchObject({
          scope: "project",
          exists: null,
          status: "unknown",
        });
      }),
  );
});
