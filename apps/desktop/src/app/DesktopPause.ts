import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const marker = "desktop-pause-v1";
const isId = Schema.is(Schema.String.check(Schema.isUUID(4)));

// Only the desktop writes this latch. It blocks the next launch even if shutdown crashes
// before checkpointing or exit verification. It is never evidence that a job stopped.
export const request = Effect.fn("DesktopPause.request")(
  function* (stateDir: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    const tmp = yield* fs.makeTempFileScoped({ directory: stateDir, prefix: "pause-" });
    const file = yield* fs.open(tmp, { flag: "w", mode: 0o600 });
    yield* file.writeAll(new TextEncoder().encode(id));
    yield* file.sync;
    // A previous quit may have left a request. Only reuse one that startup can read.
    const destination = path.join(stateDir, marker);
    yield* fs.link(tmp, destination).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "AlreadyExists",
        () =>
          Effect.gen(function* () {
            if ((yield* read(destination)) === undefined) return yield* new InvalidPauseMarker();
          }),
      ),
    );
  },
  Effect.scoped,
  Effect.uninterruptible,
);

class InvalidPauseMarker extends Schema.TaggedError<InvalidPauseMarker>()(
  "InvalidPauseMarker",
  {},
) {}

const read = Effect.fn("DesktopPause.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const stat = yield* fs.lstat(file).pipe(
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
  if (!stat) return undefined;
  if (stat.type !== "File" || Number(stat.size) !== 36) return yield* new InvalidPauseMarker();
  const id = yield* fs.readFileString(file);
  if (!isId(id)) return yield* new InvalidPauseMarker();
  return id;
});

export const allowStartup = Effect.fn("DesktopPause.allowStartup")(function* <E, R>(
  stateDir: string,
  confirm: Effect.Effect<boolean, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const file = (yield* Path.Path).join(stateDir, marker);
  const id = yield* read(file);
  if (id === undefined) return true;
  if (!(yield* confirm)) return false;
  // Consent belongs to the pause the user saw, never a newer request.
  if ((yield* read(file)) !== id) return false;
  yield* fs.remove(file);
  return true;
});
