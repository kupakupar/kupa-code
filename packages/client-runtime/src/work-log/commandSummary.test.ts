import { describe, expect, it } from "vite-plus/test";

import { commandDoesWork, commandSummary } from "./commandSummary.ts";

const SETUP =
  "$ErrorActionPreference='Stop';$env:GIT_OPTIONAL_LOCKS='0';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);";

describe("commandSummary", () => {
  it.each([
    ["git status --short", "Check Git status"],
    [`${SETUP}git status -sb; git diff --stat`, "View changes, Check Git status"],
    [`pwsh.exe -Command '${SETUP.replaceAll("'", '"')} git log -1'`, "View Git history"],
    ["git show 78d7cf6e:apps/web/src/App.tsx | Select-Object -Skip 40 -First 20", "Read App.tsx"],
    ["git show 78d7cf6e00c1bd56 --stat", "View commit 78d7cf6e"],
    ["cd apps/web && vp test run src/a.test.ts 2>&1 | tail -5", "Run tests in a.test.ts"],
    ["vp run check:changed", "Check the code"],
    ["rg -n 'holdQueue' packages | head", "Search for “holdQueue”"],
    ["Get-Content -LiteralPath 'C:\\repo\\a b.md' -Encoding utf8", "Read a b.md"],
    ["$py = 'C:\\venv\\Scripts\\python.exe'\n& $py -X utf8 tools\\probe.py --fast", "Run probe.py"],
    [
      "$OutputEncoding='x'\n@'\nimport os\nos.remove('x'); git push\n'@ | python -",
      "Run Python code",
    ],
    [
      "python - <<'EOF'\nrm = 1\nEOF\ngit commit -m 'done; rm -rf x'",
      "Commit changes, Run Python code",
    ],
    ['cmd /c "cd web && node_modules\\.bin\\tsc.cmd -b"', "Check the code"],
    ["curl -s https://api.github.com/repos/x/y | jq .tag_name", "Request api.github.com"],
    ["git ls-files -o | xargs -0 rm -f", "Delete files, List files"],
    ["find . -name '*.tmp' -delete", "Delete files"],
    ["Get-ChildItem dist | ForEach-Object { Remove-Item $_ }", "Delete files, List files"],
    ["for i in 1 2 3; do timeout 25 git push -q origin main && break; done", "Push commits"],
    ["cmd /c rmdir build", "Delete files"],
    ["git reset --hard HEAD~1", "Switch or restore the Git working tree"],
    ["git --git-dir .git push origin demo", "Push commits"],
    ["git pull --rebase", "Merge changes"],
    ["git clean -nd", "Check Git status"],
    ["git add -A", "Run git add"],
    ["git bisect start", "Run git bisect"],
    ["Remove-Item dist -Recurse -WhatIf", "List files"],
    [
      "git add -A; git commit -m x; git push; rm -rf dist; npm test",
      "Delete files, Push commits and 2 more",
    ],
  ])("titles %j", (command, title) => {
    expect(commandSummary(command)).toBe(title);
  });

  it("keeps a short command it does not know as it is, and names a long one a script", () => {
    expect(commandSummary("(Get-Location).Path")).toBeUndefined();
    expect(commandSummary(`${SETUP}[Console]::Write($PWD.Path)`)).toBe("Run scripts");
  });

  it("tells work from looking", () => {
    expect(commandDoesWork("git status; rg foo; cat a.ts")).toBe(false);
    expect(commandDoesWork("git status; npm test")).toBe(true);
    expect(commandDoesWork("git --git-dir .git push origin demo")).toBe(true);
    expect(commandDoesWork("git clean -nd")).toBe(false);
    expect(commandDoesWork("git clean -fd --dry-run")).toBe(false);
  });

  it.each([
    "git clean -fd -enode_modules/",
    "git clean -fd -e -n",
    "git clean -f -- -name",
    'git commit -m "--dry-run"',
    "git commit -F --dry-run",
    "git rm -- --dry-run",
    "rm -- -WhatIf",
    "rm -rf dist -WhatIf",
    "Remove-Item dist -Exclude -WhatIf",
  ])("does not take a value or a file name for a dry run: %s", (command) => {
    expect(commandDoesWork(command)).toBe(true);
  });
});
