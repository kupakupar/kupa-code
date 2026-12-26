// oxlint-disable-next-line effecttsgo/node-builtin-import -- the updater compares a base64 SHA-512
import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { checkWindowsUpdateRelease } from "./check-desktop-update.ts";

const INSTALLER = "Kupa-Code-1.2.3-x64.exe";
const sha512 = (text: string) => NodeCrypto.createHash("sha512").update(text).digest("base64");
const feed = (owner: string, repo: string) => `provider: github\nowner: ${owner}\nrepo: ${repo}\n`;

/** The build's output folder, with one thing wrong when `change` says so. */
const checkRelease = Effect.fn("checkRelease")(function* (
  change: { file?: string; sha512?: string; feed?: string; version?: string } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "kupa-release-" });
  const file = change.file ?? INSTALLER;
  const resources = path.join(directory, "win-unpacked", "resources");
  yield* fs.makeDirectory(resources, { recursive: true });
  yield* fs.writeFileString(path.join(directory, file), "installer");
  yield* fs.writeFileString(
    path.join(resources, "app-update.yml"),
    change.feed ?? feed("kupakupar", "kupa-code"),
  );
  yield* fs.writeFileString(
    path.join(directory, "latest.yml"),
    [
      "version: 1.2.3",
      "files:",
      `  - url: ${file}`,
      `    sha512: ${change.sha512 ?? sha512("installer")}`,
      "    size: 9",
    ].join("\n"),
  );
  return yield* checkWindowsUpdateRelease({
    directory,
    version: change.version ?? "1.2.3",
    packagedFeed: "release",
  });
});

it.layer(NodeServices.layer)("checkWindowsUpdateRelease", (it) => {
  it.effect("accepts a release installed copies can use", () =>
    checkRelease().pipe(
      Effect.map((release) => assert.equal(release.assets[0]?.name, INSTALLER)),
      Effect.scoped,
    ),
  );

  it.effect.each([
    {
      wrong: "another file's checksum",
      change: { sha512: sha512("other") },
      says: "is not the file",
    },
    { wrong: "another installer name", change: { file: "T3-1.2.3-x64.exe" }, says: "is not named" },
    { wrong: "another version", change: { version: "1.2.4" }, says: "offers 1.2.3" },
    { wrong: "another feed", change: { feed: feed("pingdotgg", "t3code") }, says: "update feed" },
  ])("refuses $wrong, as an installed copy would", ({ change, says }) =>
    checkRelease(change).pipe(
      Effect.flip,
      Effect.map((error) => assert.include(error.message, says)),
      Effect.scoped,
    ),
  );
});
