import { describe, expect, it } from "vite-plus/test";

import { parsePatchFiles } from "@pierre/diffs";
import { fencedPatch } from "./diffFence";

describe("fencedPatch", () => {
  it("recounts hunks an agent miscounted, so every line it wrote is shown", () => {
    const fenced = fencedPatch(
      [
        "--- a/src/login.ts",
        "+++ b/src/login.ts",
        "@@ -10,9 +12,1 @@ login() {",
        "   const user = await find(id);",
        "",
        "-  return fetch(url);",
        "+  const response = await retry(url);",
        "+  return response;",
        "\\ No newline at end of file",
        "",
      ].join("\n"),
      null,
    )!;
    expect(fenced).toMatchObject({ path: "src/login.ts", line: 14 });
    expect(fenced.patch).toContain("@@ -10,3 +12,4 @@ login() {");
    const [file] = parsePatchFiles(fenced.patch)[0]!.files;
    expect(file!.hunks[0]).toMatchObject({
      deletionStart: 10,
      deletionCount: 3,
      additionStart: 12,
      additionCount: 4,
    });
  });

  it("names a bare hunk after the fence, and tells a removed line from the next file", () => {
    const fenced = fencedPatch("@@ -1 +1 @@\n--- old rule\n+++ new rule", "rules.md");
    expect(fenced?.path).toBe("rules.md");
    const several = fencedPatch(
      "--- a/one.ts\n+++ b/one.ts\n@@ -1 +1 @@\n-a\n+b\n--- /dev/null\n+++ b/two.ts\n@@ -0,0 +1 @@\n+c",
      null,
    )!;
    expect(several.path).toBeNull();
    expect(parsePatchFiles(several.patch)[0]!.files.map(({ name }) => name)).toEqual([
      "one.ts",
      "two.ts",
    ]);
  });

  it("makes no line numbers up when the diff gives none", () => {
    expect(fencedPatch("-old\n+new", "a.ts")).toBeNull();
    expect(fencedPatch("@@ ... @@\n-old\n+new", "a.ts")).toBeNull();
    expect(fencedPatch("@@ -1 +1 @@\n-old\nnot a diff line", "a.ts")).toBeNull();
  });
});
