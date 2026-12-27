# CLI reference (`kupa`)

The `kupa` command runs and manages Kupa Code servers, background services, remote access, threads, workflows, and diagnostics. Run `kupa --help` or `kupa <command> --help` for full flags.

The `kupa` command is bundled with the Windows desktop app and set up on first launch (manage anytime under **Settings → About → kupa command**; see [Install Kupa Code](./install.md#the-kupa-command)).

## Running and connecting

| Command                      | Description                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `kupa [path]` / `kupa start` | Start a foreground server and open the web app (optionally in a project directory).                                                |
| `kupa serve`                 | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                       |
| `kupa app [path]`            | Open a directory as a project/thread in the running desktop app.                                                                   |
| `kupa up`                    | Interactive setup for remote access (Kupa Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `kupa connect`               | Manage Kupa Connect (`kupa connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                   |
| `kupa status`                | Show how other devices can reach this host (`--json`).                                                                             |
| `kupa pair`                  | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                      |

## Background service

| Command          | Description                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kupa service`   | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `kupa install`   | Register this build's `kupa` launcher command. To install the background service, run `kupa service install`.                                       |
| `kupa uninstall` | Remove the launcher and background service (keeps `~/.kupacode/userdata` and `service.env`).                                                        |

## Threads, projects, and workflows

| Command         | Description                                                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kupa thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-kupa-thread). |
| `kupa project`  | Manage projects on the host (e.g. `kupa project add <path> --track <folder>`).                                                                                                                                               |
| `kupa workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                       |

## Environments, auth, themes, and policy

| Command            | Description                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kupa environment` | Name this environment on every device (`kupa environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `kupa auth`        | Manage pairing codes, sessions, and Kupa Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `kupa theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                     |
| `kupa policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                               |

## Diagnostics and maintenance

| Command              | Description                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `kupa doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `kupa browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `kupa browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `kupa trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `kupa triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Kupa Code triage playbook.             |

## Environment variables

- `KUPA_HOME` — Override the default `~/.kupacode` data directory (equivalent to `--base-dir`).
- `KUPA_PORT` — Set a fixed port for the local server (equivalent to `--port`).
- `KUPA_THREAD_ID` — Thread ID exposed to terminals and commands launched from a thread.
