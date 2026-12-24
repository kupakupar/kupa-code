// oxlint-disable effecttsgo/node-builtin-import -- reads the repository playbook synchronously to compare it with the bundled copy
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { KUPA_REPOSITORY_URL } from "@t3tools/shared/cliRelease";

import { TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("stays byte-identical to .github/triage/PLAYBOOK.md", () => {
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  assert.equal(TRIAGE_PLAYBOOK, NodeFS.readFileSync(canonicalPath, "utf8"));
  assert.include(TRIAGE_PLAYBOOK, KUPA_REPOSITORY_URL);
  assert.notMatch(TRIAGE_PLAYBOOK, /pingdotgg|raw\.githubusercontent\.com|app\.t3\.codes/);
});
