# Kupa Code User Guide

Welcome to Kupa Code. This guide explains how Kupa Code works, what you need before starting, what to expect, and where to find documentation for every feature. For a quick overview in Chinese, see the [project README](../../README.md).

## How Kupa Code works

Kupa Code is an open-source workspace for coding agents. It gives the coding agents already installed on your computer (or remote host) one unified interface on **Windows desktop** and through the **local web UI** served by your Kupa Code server.

![Desktop and browser clients connect to the Kupa Code server on your host, which drives the coding agents installed there; agents talk directly to your provider](./images/how-it-works.svg)

### Core concepts

- **Host (Environment) vs. Clients**: A Kupa Code **server** runs on the machine that holds your code and provider CLIs (your Windows PC, WSL distro, or remote host). Your desktop app and any connected browser are **clients** connected to one or more environments.
- **Kupa Code is not a harness on its own**: It drives the agent harnesses you already have—Claude Code, Codex, Google Antigravity, Grok Build, OpenCode, Kiro, Pi, Muse Code, fx, or any [ACP](./providers-acp.md) agent. You can run multiple agents together in group chats, switch providers or models mid-thread, and let one agent delegate tasks to another.
- **Projects**: A project points to a folder on an environment (a single Git repo, a [multi-repo folder](./multi-repo-projects.md), or a plain folder). You can also start scratch threads [without a project](./thread-sidebar.md#start-without-a-project).
- **Threads & Worktrees**: Each task gets its own **thread**. Run a thread in the project's main checkout, or choose **New worktree** to give it an isolated Git branch and working directory so multiple agents can work in parallel without stepping on each other.
- **Permission modes**: Control per thread whether an agent asks before acting (**Supervised**), auto-approves file edits (**Auto-accept edits**), uses provider auto-review (**Auto**), or runs without prompts (**Full access**).

## Prerequisites and expectations

- **Bring your own subscription or API keys**: Kupa Code does not resell tokens. You need at least **one installed, authenticated provider** on the host machine before starting a thread (Codex via ChatGPT, Claude Code, and Google Antigravity can install and sign in directly from Kupa Code).
- **Code stays on your machine**: Your code and prompts go directly from your host machine to your chosen provider—never through Kupa Code servers.
- **Your host must stay awake**: Remote browser clients are remote controls. If the host machine sleeps or shuts down, agents pause until it wakes. Use the [background service](./background-service.md) for always-on hosts.
- **Git is optional but unlocks the best features**: Branching, isolated worktrees, turn diffs, and one-click PRs require a Git repository (and a signed-in host CLI or token for PRs/issues).
- **No local-model focus**: Kupa Code is designed for frontier coding agents (though OpenAI-compatible local endpoints like Ollama can be used for lightweight [text generation](./text-generation.md) like thread titles).
- **Device vs. server settings**: Appearance, keybinding preferences, and saved PR views live per device; provider configs, thread rules, worktree cleanup, and scheduled tasks live on each server environment (with per-project overrides).

## Quickstart

1. **Install Kupa Code** on your computer from [GitHub Releases](https://github.com/kupakupar/kupa-code/releases) ([Install Kupa Code](./install.md)).
2. **Set up at least one agent** via the [Welcome page](./welcome-page.md) or **Settings → Providers** (for example, `claude auth login` or `codex login`).
3. **Open or clone a project** and start a thread ([Working with threads](./thread-sidebar.md)).
4. **Optional — connect from another computer**: Run `kupa up` on the host or configure LAN / Tailscale in **Settings → Sharing & access** ([Remote access](./remote-access.md)).

---

## Documentation index

### Getting started

- [Install Kupa Code](./install.md) — Windows desktop installer, bundled `kupa` CLI, WSL, source build, and provider setup.
- [Welcome page](./welcome-page.md) — First-run setup and importing existing Claude, Codex, and Pi sessions.
- [FAQ](./faq.md) — Common questions on pricing, subscriptions, privacy, limits, and troubleshooting.

### Everyday workflow

- [Working with threads](./thread-sidebar.md) — Starting, pinning, settling, snoozing, searching, forking, pop-out windows, and the right panel.
- [Messages and context](./composer.md) — Composer, `@` mentions, skills, slash commands, queueing, message citations, attachments, and previews.
- [Permission modes](./permission-modes.md) — Supervised, Auto-accept edits, Auto, and Full access, plus per-tool approvals.
- [Activity log](./activity-log.md) — Controlling how tool calls and progress appear in chat.
- [Files in question answers](./question-attachments.md) — Attaching files when answering an agent's question.
- [Visual replies and MCP apps](./html-renders.md) — Interactive HTML pages and MCP app surfaces rendered in chat.
- [Subagents and delegation](./subagents.md) — Delegating tasks across providers, worktrees, and linked environments.
- [Context in portable handoffs](./portable-handoffs.md) — How Kupa Code transfers history when switching providers or resuming after restarts.
- [Diffs and workspace files](./diffs.md) — Turn diffs, workspace explorer, line review comments, and file previews.
- [Source control](./source-control.md) — GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo, PR reviews/guides, stacks, and Issues (Linear/Jira).
- [Terminal](./terminal.md) — Integrated terminals, custom shells, and troubleshooting.
- [Built-in browser](./browser.md) — Preview browser, element picker, annotations, recording, and agent browser automation.
- [Import browser sessions](./browser-import.md) — Copying cookies from Firefox, Zen, Helium, or Safari into the preview browser.
- [Devices](./devices.md) — Live Android emulators/devices, SSH simulator hosts, and Simlock pools.
- [SnapShots](./snap-shot.md) — Global shortcut to capture any window and its accessibility text into your draft.
- [Voice input](./voice-input.md) — Local environment and cloud speech-to-text dictation and transcript cleanup.
- [Prompt links](./prompt-links.md) — Shareable prefilled draft links and thread links.

### Projects, automation & customization

- [Settings and project overrides](./project-settings.md) — Scope inheritance, pinning/archiving projects, worktree cleanup, scheduled tasks, and webhooks.
- [Project configuration (`kupa.json`) and actions](./kupa-json.md) — Checked-in repo config, setup/dev/settle scripts, and schema reference.
- [Projects with several repositories](./multi-repo-projects.md) — Multi-repo folders, external folders, submodules, and custom worktree layouts.
- [Workflows](./workflows.md) — Durable multi-stage TypeScript workflows (Labs) with schedules, webhooks, and approvals.
- [Text generation models](./text-generation.md) — Fast/cheap API models for titles, commits, PR descriptions, and voice cleanup.
- [MCP servers and skills](./tools.md) — Adding MCP servers to agent sessions and hiding skills, in `settings.json`.
- [Appearance and themes](./appearance.md) — Built-in themes, custom palettes/CSS, background images, LaTeX math, and environment themes.
- [Custom frontends on desktop](./custom-frontends.md) — Hot reload a worktree or use your own build with your existing environments.
- [Keybindings](./keybindings.md) — Shortcuts, `keybindings.json` syntax, and `when` conditions.
- [Keyboard focus](./keyboard-focus.md) — Full keyboard workspace navigation (`F6`, sidebar, and settings).

### Providers

- [Codex](./providers-codex.md) — ChatGPT sign-in, CLI/shadow-home multi-account, keeping new threads out of the Codex app, image generation, and async questions.
- [Claude](./providers-claude.md) — Multi-account `CLAUDE_CONFIG_DIR`, idle compaction, skills, MCP OAuth, Claude in Chrome, OpenRouter.
- [Grok Build](./providers-grok.md) — SDK sign-in, existing threads, MCP/plugins, and permissions.
- [Antigravity](./providers-antigravity.md) — Managed runtime, Google/Vertex sign-in methods, skills, and quotas.
- [OpenCode](./providers-opencode.md) — OpenCode 1.x/2.x, local vs. external servers, compaction, and approvals.
- [Kiro](./providers-kiro.md) — Kiro CLI V3, custom agents, and permissions.
- [Pi](./providers-pi.md) — Pi setup, extensions, thinking/speed tiers, and folder trust.
- [Muse Code](./providers-muse.md) — Muse CLI, `META_API_KEY`, and limitations.
- [fx](./providers-fx.md) — fx backends, effort, skills, and permissions.
- [ACP providers](./providers-acp.md) — ACP Registry agents and local ACP commands.

### Remote & integrations

- [Remote access](./remote-access.md) — LAN/Tailscale pairing, desktop SSH, self-hosted Kupa Connect, multi-route failover, load balancing, and linked environments.
- [Kupa Connect troubleshooting](./kupa-connect-troubleshooting.md) — Diagnosing tunnel, port 7844, DNS, clock, and account errors.
- [Guest links](./guest-links.md) — Sharing a live thread with a teammate in their browser (no account needed).
- [Outside agents](./outside-agents.md) — Connecting local apps, Claude Code, Codex, or other OAuth MCP clients to Kupa Code over MCP, plus `kupa thread` host scripting.
- [Secrets](./secrets.md) — 1Password CLI references and private in-thread agent secret cards.
- [1Password service account](./secrets-1password-service-account.md) — Headless 1Password setup with a service account token.
- [1Password Connect](./secrets-1password-connect.md) — Headless 1Password setup with a Connect server.

### Operations, monitoring & admin

- [Running Kupa Code in the background](./background-service.md) — Background user service, `service.env`, Linux OOM protection, and `kupa doctor`.
- [Updating Kupa Code](./updating.md) — Updating desktop, servers, providers, and restart continuation.
- [Usage and limits](./usage.md) — Token/cost tracking, custom model pricing, pooled subscription quotas, CLIProxyAPI hubs, and HTTP quota sources.
- [Maintenance, power, and diagnostics](./diagnostics.md) — Background activity profiles, keep awake, Diagnostics UI, and `kupa trace`.
- [CLI reference (`kupa`)](./cli.md) — Complete overview of `kupa` subcommands.
- [Product usage data and diagnostics](./telemetry.md) — Privacy defaults and exporting OTLP diagnostics to your own receiver.
- [Triage an issue](./triage.md) — Letting an agent investigate a Kupa Code bug and draft an issue.
- [Managed policy](./managed-policy.md) — Machine-wide enterprise configuration via JSON, Windows GPO/registry, and macOS profiles.
- [Open source licenses](./open-source-licenses.md) — Viewing third-party license notices in the app.
