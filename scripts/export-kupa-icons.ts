#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import sharp from "sharp";

import { DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const DIRECTORY = "assets/kupa";
/** Same shapes as the full icon, moved onto whole pixels so they stay sharp this small. */
const SMALL_ICON_MAX_SIZE = 32;
const PNG_SIZES = [16, 32, 180, 192, 512, 1024] as const;

export class KupaIconRenderError extends Schema.TaggedError<KupaIconRenderError>()(
  "KupaIconRenderError",
  { size: Schema.Int, cause: Schema.Defect() },
) {}

export class KupaIconsStaleError extends Schema.TaggedError<KupaIconsStaleError>()(
  "KupaIconsStaleError",
  { paths: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Run \`vp run icons:export\`. These files do not match their SVG:\n${this.paths.map((path) => `- ${path}`).join("\n")}`;
  }
}

const exportKupaIcons = Effect.fn("exportKupaIcons")(function* (checkOnly: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const read = (name: string) => fs.readFile(path.join(repositoryRoot, DIRECTORY, name));
  const full = yield* read("kupa-icon.svg");
  const small = yield* read("kupa-icon-small.svg");

  const render = (size: number) =>
    Effect.tryPromise({
      try: () =>
        // Both SVGs are 256 units wide at 72 dpi. Rasterize at the final size, not down from it.
        sharp(size <= SMALL_ICON_MAX_SIZE ? small : full, { density: (72 * size) / 256 })
          .resize(size, size)
          .png()
          .toBuffer(),
      catch: (cause) => new KupaIconRenderError({ size, cause }),
    });

  const outputs = new Map<string, Uint8Array>([["apps/web/public/kupa-logo.svg", small]]);
  for (const size of PNG_SIZES) {
    outputs.set(`${DIRECTORY}/kupa-${size}.png`, yield* render(size));
  }
  const frames = yield* Effect.forEach(WINDOWS_ICON_SIZES, (size) =>
    render(size).pipe(Effect.map((contents) => ({ size, contents }))),
  );
  outputs.set(`${DIRECTORY}/kupa-windows.ico`, encodePngIco(frames));
  for (const { sourceRelativePath, targetRelativePath } of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    const contents = outputs.get(sourceRelativePath);
    if (contents !== undefined) outputs.set(targetRelativePath, contents);
  }

  if (checkOnly) {
    const stale = yield* Effect.filter([...outputs], ([relativePath, contents]) =>
      fs.readFile(path.join(repositoryRoot, relativePath)).pipe(
        Effect.map((current) => !Buffer.from(current).equals(contents)),
        Effect.orElseSucceed(() => true),
      ),
    );
    if (stale.length > 0) {
      return yield* new KupaIconsStaleError({ paths: stale.map(([relativePath]) => relativePath) });
    }
    return yield* Console.log(`All ${outputs.size} icon files match their SVG.`);
  }
  for (const [relativePath, contents] of outputs) {
    yield* fs.writeFile(path.join(repositoryRoot, relativePath), contents);
  }
  yield* Console.log(`Wrote ${outputs.size} icon files.`);
});

const command = Command.make(
  "export-kupa-icons",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withDescription("Compare the icon files with their SVG without writing them."),
      Flag.withDefault(false),
    ),
  },
  ({ check }) => exportKupaIcons(check),
).pipe(Command.withDescription("Write the Kupa Code PNG and ICO files from assets/kupa/*.svg."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
