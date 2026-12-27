# FAQ

## Is Kupa Code a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Kupa Code drives those harnesses through one unified interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Google Antigravity, Grok Build, OpenCode, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use Kupa Code instead of Claude Code or the Codex app alone?

- **Bring your own subscription**: Use Claude, Codex, Antigravity, and other agents you already have installed in one workspace—including multi-agent group chats.
- **Keep native capabilities**: Each agent keeps its native CLI login, skills, MCP servers, rules, and permissions.
- **Remote-ready**: Connect to a running host over LAN, Tailscale, or SSH.
- **Open source (MIT)**: Inspect, customize, or build from source at [github.com/kupakupar/kupa-code](https://github.com/kupakupar/kupa-code).

## Can I use Kupa Code with my Claude Code subscription?

Yes.

## How much does Kupa Code cost?

Nothing. You pay your own model/agent providers.

## Can I fork or redistribute Kupa Code?

Yes. Kupa Code's source code is licensed under the [MIT License](https://github.com/kupakupar/kupa-code/blob/main/LICENSE); keep the original license and copyright notices when redistributing.

## How do I use Kupa Code remotely?

Your agents run wherever the Kupa Code server runs (your Windows desktop, WSL, or a remote host). Run `kupa up` on that machine and connect from another computer over LAN, Tailscale, SSH, or a self-hosted Kupa Connect relay. See [Remote access](./remote-access.md).

## Why does a Kupa Connect link keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [Kupa Connect troubleshooting](./kupa-connect-troubleshooting.md). Tailscale or LAN pairing also works as a direct fallback.

## Will I get banned for using my subscription?

No. Kupa Code runs the official CLIs and stays within the terms of service of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add multiple accounts for one provider?

Kupa Code does not include an automatic multi-account rotation switcher. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (for example via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) or a local quota endpoint), Kupa Code can display pooled limits under Usage ([Usage and limits](./usage.md)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Kupa Code support local models?

Kupa Code focuses on frontier coding agents. You can still configure OpenAI-compatible local endpoints (such as Ollama) for lightweight [text generation](./text-generation.md) like thread titles, or use the built-in local translation support for agent progress summaries.

## Does my code leave my machine?

Your code and prompts go directly from your host machine to your chosen model/agent provider—never through Kupa Code servers. Product telemetry is turned off by default; see [Product usage data and diagnostics](./telemetry.md).

## Can I keep Kupa Code threads out of the Codex app's recent list?

Yes. Turn on **Settings → Providers → Codex → Keep new threads out of the Codex app** (requires Codex 0.180 or newer). See [Keep new threads out of the Codex app](./providers-codex.md#keep-new-threads-out-of-the-codex-app).

## Where are Kupa Code's data and logs stored?

By default under `~/.kupacode` (override with `KUPA_HOME` or `--base-dir`):

- Database, settings, themes, and attachments: `~/.kupacode/userdata/`
- Logs: `~/.kupacode/userdata/logs/`
- Workflows (Labs): `~/.kupacode/workflows/`
