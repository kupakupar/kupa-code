#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. In the apps Kupa Code ships it
// also fails on text left in English and on the upstream name. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const SHIPPED_APPS = ["apps/web", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;
let drifted = false;

const gtCliExists = (cwd: string) =>
  Effect.runPromise(
    FileSystem.FileSystem.use((fs) =>
      fs.exists(NodePath.join(cwd, "node_modules/gt/bin/main.js")),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

type Catalog = Readonly<Record<string, unknown>>;

/** The words of an entry, without its variables: `["Tasks: ", ["count"]]` is `Tasks: `. */
function writtenText(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (Array.isArray(entry)) {
    return entry
      .map((part) =>
        Array.isArray(part)
          ? Object.values(part[2] ?? {})
              .map(writtenText)
              .join(" ")
          : writtenText(part),
      )
      .join(" ");
  }
  return typeof entry === "object" && entry !== null && "c" in entry ? writtenText(entry.c) : "";
}

// T3 Chat is another company's product, named where a hosted relay can link a subscription to it.
const UPSTREAM_NAME = /(?<![a-z0-9])t3(?![a-z0-9])(?![ \u00a0-]?chat|\.chat)/iu;

function shippedCatalogProblems(app: string): string[] {
  const directory = NodePath.join(root, app, "src/i18n/translations");
  const locales = new Map<string, Catalog>();
  for (const file of NodeFS.readdirSync(directory)) {
    if (!file.endsWith(".json")) continue;
    locales.set(
      file.slice(0, -".json".length),
      JSON.parse(NodeFS.readFileSync(NodePath.join(directory, file), "utf8")) as Catalog,
    );
  }
  const problems: string[] = [];
  const english = locales.get("en") ?? {};
  for (const [key, source] of Object.entries(english)) {
    const text = writtenText(source);
    const untranslated: string[] = [];
    for (const [locale, catalog] of locales) {
      const translated = writtenText(catalog[key]);
      if (UPSTREAM_NAME.test(translated)) problems.push(`${locale} ${key} names T3: ${translated}`);
      if (locale !== "en" && translated === text) untranslated.push(locale);
    }
    // One language can share a short phrase with English. Half of them, or Chinese, do not.
    const words = text.match(/[a-z]{2,}/giu)?.length ?? 0;
    if (words >= 3 && (untranslated.length >= 5 || untranslated.includes("zh")))
      problems.push(`${untranslated.join(", ")} ${key} is still English: ${text}`);
  }
  return problems;
}

for (const app of APPS) {
  const cwd = NodePath.join(root, app);
  if (!(await gtCliExists(cwd))) {
    failed = true;
    console.error(
      `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
    );
    continue;
  }
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd, encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    if (gt.error || gt.signal) {
      console.error(`${app}: GT check did not complete: ${gt.error?.message ?? gt.signal}`);
      continue;
    }
    drifted = true;
    console.error(`${app}: catalog check failed\n${gt.stdout}${gt.stderr}`);
  }
  if (!SHIPPED_APPS.includes(app)) continue;
  const problems = shippedCatalogProblems(app);
  if (problems.length === 0) continue;
  failed = true;
  console.error(`${app}: ${problems.length} entries to fix\n${problems.join("\n")}`);
}

if (failed) {
  if (drifted) {
    console.error(
      "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
    );
  }
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
