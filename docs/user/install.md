# Install Kupa Code

Kupa Code runs coding agents on your computer (or remote host) and lets you control them from the Windows desktop app or the local web UI. Install Kupa Code on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Kupa Code first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Desktop app (Windows)

Download the latest Windows installer (`Kupa-Code-<version>-x64.exe`) from [GitHub Releases](https://github.com/kupakupar/kupa-code/releases) and run it.

- In-app updates download new releases directly from `github.com/kupakupar/kupa-code` and ask before restarting while tasks are running.
- Runtime data and settings are stored under `~/.kupacode` by default (override with `KUPA_HOME` or `--base-dir`).

### The `kupa` command

The desktop app bundles the `kupa` command and sets it up on first launch (manage anytime under **Settings → About → kupa command**). Use **Add to PATH** if needed, then open a new terminal.

| Task                          | Command                                                                   |
| ----------------------------- | ------------------------------------------------------------------------- |
| Start server and open web app | `kupa` (or `kupa ./my-project`)                                           |
| Start server without browser  | `kupa serve`                                                              |
| Open folder in desktop app    | `kupa app` (or `kupa app ../my-project`)                                  |
| Set up remote access          | `kupa up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `kupa service install` ([Background service](./background-service.md))    |
| Reclaim database space        | `kupa doctor` ([Details](./background-service.md#reclaim-database-space)) |

If `kupa` reports a server is already running, connect with `kupa pair` or pass a separate `--base-dir`. Run `kupa --help` for all commands.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Kupa Code manages its own server runtime inside WSL automatically. With **WSL only** on, the `kupa` command installs inside that distro, where it uses the same server and data as the app.

## Build from source

To run on another platform or build from source (requires Node.js and `vp`; see the [development runbook](../operations/00_development.md)):

```bash
git clone https://github.com/kupakupar/kupa-code
cd kupa-code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports npm/pnpm/Yarn/Bun/Volta/Vite+, mise `latest`, Homebrew, or the CLI's own updater; update Chocolatey, Nix, or pinned installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Kupa Code's readiness check on a slow machine or cold start, verify its **Binary path** in **Settings → Providers**, ensure the CLI responds quickly in a terminal, and click **Refresh provider status** (or restart Kupa Code).
