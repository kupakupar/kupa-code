import {
  type KupaThreadRule,
  type KupaThreadRules,
  OrchestrationV2GetThreadProjectionError,
  type ThreadId,
} from "@t3tools/contracts";
import type { NativeInstructionSources } from "@t3tools/provider-core/server/ProviderAdapter";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const codex = ["AGENTS.override.md", "AGENTS.md"];
const gemini = ["AGENTS.md", "GEMINI.md"];
const candidates = (driver: string) => {
  switch (driver) {
    case "codex":
      return { global: codex, project: codex };
    case "claudeAgent":
      return {
        global: ["CLAUDE.md", "rules/"],
        project: [
          "CLAUDE.md",
          "CLAUDE.local.md",
          ".claude/CLAUDE.md",
          "AGENTS.md",
          ".claude/rules/",
        ],
      };
    case "antigravity":
      return {
        global: [...gemini, "config/AGENTS.md", "config/GEMINI.md", "config/rules/"],
        project: [
          ...gemini,
          ".agents/AGENTS.md",
          ".agents/GEMINI.md",
          ".agents/rules/",
          ".agent/rules/",
        ],
      };
    default:
      return undefined;
  }
};

export const readRuleFiles = Effect.fn("KupaThreadRules.readRuleFiles")(function* (
  instance: Pick<ProviderInstance, "driverKind" | "ruleHome">,
  cwd: string | undefined,
  evidence: NativeInstructionSources | undefined,
): Effect.fn.Return<
  Pick<KupaThreadRules, "availability" | "files">,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spec = candidates(instance.driverKind);
  if (!spec) return { availability: "unsupported", files: [] };
  const files: KupaThreadRule[] = [];
  let partial = false;
  let directoryBudget = 24;
  let fileBudget = 64;
  const reported = new Map(
    Array.from(evidence ?? [], ([file, times]) => [path.normalize(file), times] as const),
  );
  const stat = (file: string) =>
    fs
      .lstat(file)
      .pipe(
        Effect.catch((error) =>
          Effect.succeed(error.reason._tag === "NotFound" ? null : undefined),
        ),
      );

  const scan = Effect.fn("KupaThreadRules.scan")(function* (
    scope: KupaThreadRule["scope"],
    origin: KupaThreadRule["origin"],
    root: string | undefined,
    names: readonly string[],
  ) {
    if (!root || !path.isAbsolute(root)) {
      partial = true;
      return;
    }
    // Inspect each component before descending. A linked rules folder must never become a file browser.
    const directories = new Map<string, boolean | null>();
    const directory = Effect.fnUntraced(function* (relative: string) {
      let current = root;
      for (const part of ["", ...relative.split("/").filter(Boolean)]) {
        current = path.join(current, part);
        let ok = directories.get(current);
        if (ok === undefined) {
          const info = yield* stat(current);
          ok = info === null ? false : info?.type === "Directory" ? true : null;
          directories.set(current, ok);
        }
        if (!ok) return ok;
      }
      return true;
    });
    const add = Effect.fnUntraced(function* (name: string) {
      const file = path.join(root, name);
      const parent = yield* directory(name.slice(0, name.lastIndexOf("/") + 1));
      const info = parent ? yield* stat(file) : parent === false ? null : undefined;
      const exists = info === null ? false : info?.type === "File" ? true : null;
      if (exists === null) partial = true;
      const modified = info?.type === "File" ? Option.getOrUndefined(info.mtime) : undefined;
      const proof = origin === "native" ? reported.get(file) : undefined;
      let status: KupaThreadRule["status"] = "unknown";
      if (proof && proof.reportedAtMs >= proof.requestedAtMs) {
        if (exists === false || (modified && modified.getTime() > proof.reportedAtMs)) {
          status = "pendingRestart";
        } else if (modified && modified.getTime() < proof.requestedAtMs) {
          status = "loaded";
        }
      }
      files.push({
        scope,
        origin,
        path: file,
        exists,
        modifiedAt: modified?.toISOString() ?? null,
        status,
        reportedAt: proof ? DateTime.formatIso(DateTime.makeUnsafe(proof.reportedAtMs)) : null,
      });
    });
    const folders: string[] = [];
    for (const name of names) {
      if (name.endsWith("/")) folders.push(name);
      else yield* add(name);
    }
    for (const folder of folders) {
      if (directoryBudget-- <= 0 || fileBudget <= 0) {
        partial = true;
        break;
      }
      const present = yield* directory(folder);
      if (present === null) partial = true;
      if (!present) continue;
      const entries = yield* fs.readDirectoryEntries(path.join(root, folder)).pipe(Effect.option);
      if (Option.isNone(entries)) {
        partial = true;
        continue;
      }
      for (const { name, type } of entries.value) {
        if (name.includes("\\") || name.includes("/") || name === "." || name === "..") continue;
        if (type === "Directory" && instance.driverKind === "claudeAgent") {
          if (folders.length >= 24) partial = true;
          else folders.push(folder + name + "/");
        } else if (name.endsWith(".md")) {
          if (fileBudget-- <= 0) {
            partial = true;
            break;
          }
          yield* add(folder + name);
        }
      }
    }
  });
  yield* scan("global", "native", instance.ruleHome?.directory, spec.global);
  if (
    instance.ruleHome?.sourceDirectory &&
    instance.ruleHome.sourceDirectory !== instance.ruleHome.directory
  ) {
    yield* scan("global", "source", instance.ruleHome.sourceDirectory, spec.global);
  }
  yield* scan("project", "native", cwd, spec.project);
  return { availability: partial ? "partial" : "available", files };
});

export const makeThreadRulesQuery = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return Effect.fn("KupaThreadRules.get")(function* ({
    threadId,
  }: {
    readonly threadId: ThreadId;
  }): Effect.fn.Return<KupaThreadRules, OrchestrationV2GetThreadProjectionError> {
    const { thread, providerSessions, providerThreads } = yield* threads
      .getThreadRecords(threadId, ["providerSessions", "providerThreads"])
      .pipe(
        Effect.mapError(
          (cause) =>
            new OrchestrationV2GetThreadProjectionError({
              threadId,
              cause,
              message: "Could not resolve thread rules.",
            }),
        ),
      );
    const { providerInstanceId } = thread;
    const instance = yield* instances.getInstance(providerInstanceId);
    if (!instance)
      return { threadId, providerInstanceId, driver: null, availability: "unavailable", files: [] };
    const cwd =
      thread.worktreePath ??
      (yield* projects.getById(thread.projectId).pipe(
        Effect.map(
          Option.match({ onNone: () => undefined, onSome: (project) => project.workspaceRoot }),
        ),
        Effect.orElseSucceed(() => undefined),
      ));
    const active = providerThreads.find(
      (pt) =>
        pt.id === thread.activeProviderThreadId &&
        pt.appThreadId === threadId &&
        pt.providerInstanceId === providerInstanceId &&
        pt.driver === instance.driverKind &&
        (pt.status === "active" || pt.status === "idle") &&
        // Detaching is recorded before the process lets go, so the runtime can still hold old evidence.
        providerSessions.some((session) => session.id === pt.providerSessionId),
    );
    let evidence: NativeInstructionSources | undefined;
    if (active?.providerSessionId && active.nativeThreadRef?.nativeId) {
      const runtime = Option.getOrUndefined(
        yield* sessions
          .get(active.providerSessionId, { touchActivity: false })
          .pipe(Effect.orElseSucceed(() => Option.none())),
      );
      if (
        runtime?.instanceId === providerInstanceId &&
        runtime.driver === active.driver &&
        runtime.providerSessionId === active.providerSessionId
      ) {
        evidence = runtime.instructionSources?.(active.nativeThreadRef.nativeId);
      }
    }
    const result = yield* readRuleFiles(instance, cwd, evidence).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    return { threadId, providerInstanceId, driver: instance.driverKind, ...result };
  });
});
