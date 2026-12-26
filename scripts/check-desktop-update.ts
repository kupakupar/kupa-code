#!/usr/bin/env node

// oxlint-disable-next-line effecttsgo/node-builtin-import -- the updater compares a base64 SHA-512, which Effect's Crypto service does not stream
import * as NodeCrypto from "node:crypto";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  desktopUpdateChannelOf,
  KUPA_REPOSITORY,
  KUPA_REPOSITORY_URL,
  updateFeedFileName,
} from "@t3tools/shared/cliRelease";
import { fromYaml } from "@t3tools/shared/schemaYaml";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

const UpdateManifest = fromYaml(
  Schema.Struct({
    version: Schema.String,
    files: Schema.Array(
      Schema.Struct({ url: Schema.String, sha512: Schema.String, size: Schema.Number }),
    ),
  }),
);
const PackagedFeed = fromYaml(
  Schema.Struct({
    provider: Schema.String,
    owner: Schema.optionalKey(Schema.String),
    repo: Schema.optionalKey(Schema.String),
    url: Schema.optionalKey(Schema.String),
  }),
);

export class DesktopUpdateReleaseError extends Schema.TaggedError<DesktopUpdateReleaseError>()(
  "DesktopUpdateReleaseError",
  { directory: Schema.String, problems: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Installed copies cannot update from ${this.directory}:\n${this.problems.map((problem) => `- ${problem}`).join("\n")}`;
  }
}

const installerName = (version: string, arch: string) => `Kupa-Code-${version}-${arch}.exe`;

const hashFile = Effect.fn("checkDesktopUpdate.hashFile")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const sha512 = NodeCrypto.createHash("sha512");
  const sha256 = NodeCrypto.createHash("sha256");
  let size = 0;
  yield* fs.stream(file).pipe(
    Stream.runForEach((chunk) =>
      Effect.sync(() => {
        sha512.update(chunk);
        sha256.update(chunk);
        size += chunk.byteLength;
      }),
    ),
  );
  return { sha512: sha512.digest("base64"), sha256: sha256.digest("hex"), size };
});

/**
 * Checks what an installed copy reads before it trusts an update: the feed baked into the app, the
 * version, and the installer's name, size and SHA-512. A wrong one fails only on users' machines.
 */
export const checkWindowsUpdateRelease = Effect.fn("checkWindowsUpdateRelease")(function* (input: {
  readonly directory: string;
  readonly version?: string;
  /** Set when `directory` also holds the unpacked app. */
  readonly packagedFeed?: "release" | "mock";
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const problems: string[] = [];
  const entries = yield* fs.readDirectory(input.directory);
  const manifestName = updateFeedFileName(
    desktopUpdateChannelOf(input.version ?? ""),
    "win32",
    "x64",
  );
  if (!entries.includes(manifestName)) {
    return yield* new DesktopUpdateReleaseError({
      directory: input.directory,
      problems: [`${manifestName} is missing`],
    });
  }
  const manifest = yield* fs
    .readFileString(path.join(input.directory, manifestName))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(UpdateManifest)));
  if (input.version !== undefined && manifest.version !== input.version) {
    problems.push(`${manifestName} offers ${manifest.version}, but this build is ${input.version}`);
  }

  const assets: Array<{ readonly name: string; readonly sha256: string; readonly size: number }> =
    [];
  for (const file of manifest.files) {
    // Installed copies accept no other name, and GitHub renames an asset with a space in it.
    if (!["x64", "arm64"].some((arch) => file.url === installerName(manifest.version, arch))) {
      problems.push(`${file.url} is not named ${installerName(manifest.version, "x64")}`);
    }
    if (!entries.includes(file.url)) {
      problems.push(`${file.url} is missing`);
      continue;
    }
    const actual = yield* hashFile(path.join(input.directory, file.url));
    if (actual.sha512 !== file.sha512 || actual.size !== file.size) {
      problems.push(`${file.url} is not the file ${manifestName} describes`);
    }
    assets.push({ name: file.url, sha256: actual.sha256, size: actual.size });
  }
  if (manifest.files.length === 0) problems.push(`${manifestName} lists no installer`);

  if (input.packagedFeed !== undefined) {
    const appDir = entries.find((entry) => entry.endsWith("-unpacked")) ?? "win-unpacked";
    const feed = yield* fs
      .readFileString(path.join(input.directory, appDir, "resources", "app-update.yml"))
      .pipe(Effect.flatMap(Schema.decodeUnknownEffect(PackagedFeed)));
    const matches =
      input.packagedFeed === "mock"
        ? feed.provider === "generic" && feed.url?.startsWith("http://localhost:") === true
        : feed.provider === "github" && `${feed.owner}/${feed.repo}` === KUPA_REPOSITORY;
    if (!matches) problems.push(`the app's update feed is not the ${input.packagedFeed} feed`);
  }

  if (problems.length > 0) {
    return yield* new DesktopUpdateReleaseError({ directory: input.directory, problems });
  }
  return { version: manifest.version, manifestName, assets };
});

const publishedVersion = Effect.fn("checkDesktopUpdate.publishedVersion")(function* () {
  const http = yield* HttpClient.HttpClient;
  // The website answers without the API's hourly limit per address.
  const release = yield* http
    .get(`${KUPA_REPOSITORY_URL}/releases/latest`, { headers: { accept: "application/json" } })
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ tag_name: Schema.String }))),
    );
  return release.tag_name.replace(/^v/, "");
});

const checkDesktopUpdateCommand = Command.make(
  "check-desktop-update",
  {
    directory: Argument.String("directory").pipe(
      Argument.withDescription("Folder with latest.yml and the installer it names."),
    ),
    offline: Flag.Boolean("offline").pipe(
      Flag.withDescription("Skip comparing the version with the latest published release."),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("checkDesktopUpdate.run")(function* ({ directory, offline }) {
    const release = yield* checkWindowsUpdateRelease({ directory });
    if (!offline) {
      const published = yield* publishedVersion();
      if (compareSemverVersions(release.version, published) <= 0) {
        return yield* new DesktopUpdateReleaseError({
          directory,
          problems: [
            `${release.version} is not newer than the published ${published}, so nobody is offered it`,
          ],
        });
      }
    }
    yield* Console.log(
      [
        `Ready for ${KUPA_REPOSITORY_URL}/releases/tag/v${release.version}. Upload the manifest last:`,
        ...release.assets.map(
          ({ name, sha256, size }) => `  ${name}  ${size} bytes  sha256 ${sha256}`,
        ),
        `  ${release.manifestName}`,
      ].join("\n"),
    );
  }),
).pipe(
  Command.withDescription("Check that installed Windows copies can update from a release folder."),
);

if (import.meta.main) {
  Command.run(checkDesktopUpdateCommand, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)),
    NodeRuntime.runMain,
  );
}
