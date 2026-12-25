import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import { readChromiumLocalStorage } from "./chromiumLocalStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

/** Carries drafts and settings from the origin this app used before its scheme was renamed. */
export class DesktopLegacyLocalStorage extends Context.Service<
  DesktopLegacyLocalStorage,
  {
    readonly load: (userDataPath: string) => Effect.Effect<void>;
    readonly take: Effect.Effect<Option.Option<Readonly<Record<string, string>>>>;
    readonly complete: Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopLegacyLocalStorage") {}

const MARKER_FILE_NAME = "renderer-origin-imported";
const LEGACY_PARTITION_PREFIX = "t3code-preview-";
const LEGACY_ORIGIN = "t3code://app";
// Rebuildable caches only; Chromium never opens them again under the new origin.
const LEGACY_INDEXED_DB = ["t3code_app_0.indexeddb.leveldb", "t3code_app_0.indexeddb.blob"];

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const items = yield* Ref.make(Option.none<Readonly<Record<string, string>>>());
  const profile = yield* Ref.make(Option.none<string>());

  const complete = Effect.gen(function* () {
    const userDataPath = yield* Ref.get(profile);
    if (Option.isNone(userDataPath)) return;
    yield* fs.writeFileString(path.join(userDataPath.value, MARKER_FILE_NAME), "").pipe(
      Effect.andThen(
        Effect.forEach(LEGACY_INDEXED_DB, (name) =>
          fs.remove(path.join(userDataPath.value, "IndexedDB", name), {
            recursive: true,
            force: true,
          }),
        ),
      ),
      Effect.catch((error) =>
        Effect.logWarning("Could not finish the Local Storage import", error),
      ),
    );
  });

  /** Runs before any window, so Chromium has not opened these browser profiles yet. */
  const renamePartitions = Effect.fn("desktop.legacyLocalStorage.renamePartitions")(function* (
    userDataPath: string,
  ) {
    const directory = path.join(userDataPath, "Partitions");
    const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    for (const name of names) {
      if (!name.startsWith(LEGACY_PARTITION_PREFIX)) continue;
      const profile = path.join(
        directory,
        `kupacode-preview-${name.slice(LEGACY_PARTITION_PREFIX.length)}`,
      );
      if (yield* fs.exists(profile).pipe(Effect.orElseSucceed(() => true))) continue;
      const approvals = "certificate-approvals.json";
      yield* fs.rename(path.join(directory, name), profile).pipe(
        Effect.andThen(
          fs
            .rename(
              path.join(profile, `t3code-${approvals}`),
              path.join(profile, `kupacode-${approvals}`),
            )
            .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void)),
        ),
        Effect.catch((error) => Effect.logWarning("Could not rename a browser profile", error)),
      );
    }
  });

  const load = Effect.fn("desktop.legacyLocalStorage.load")(function* (userDataPath: string) {
    if (environment.isDevelopment) return;
    const marker = path.join(userDataPath, MARKER_FILE_NAME);
    if (yield* fs.exists(marker).pipe(Effect.orElseSucceed(() => true))) return;
    yield* Ref.set(profile, Option.some(userDataPath));
    yield* renamePartitions(userDataPath);
    const directory = path.join(userDataPath, "Local Storage", "leveldb");
    if (!(yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => true)))) {
      return yield* complete;
    }
    const read = yield* readChromiumLocalStorage(directory, LEGACY_ORIGIN).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.tapError((error) =>
        Effect.logWarning("Could not read the previous Local Storage; will retry", error),
      ),
      Effect.option,
    );
    if (Option.isNone(read)) return;
    yield* Effect.logInfo("Previous Local Storage ready to import", { keys: read.value.size });
    yield* Ref.set(items, Option.some(Object.fromEntries(read.value)));
  });

  return DesktopLegacyLocalStorage.of({
    load,
    take: Ref.getAndSet(items, Option.none()),
    complete,
  });
});

export const layer = Layer.effect(DesktopLegacyLocalStorage, make);
