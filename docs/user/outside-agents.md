# Outside agents

Connect external agents (Claude Code or Codex in your terminal, local apps, or any OAuth-capable MCP client) to your Kupa Code environment over MCP to read projects/threads, launch and message threads, and monitor events.

## Quick setup

Open the command palette (`Cmd/Ctrl+K`) and run **Use Kupa Code in another app (MCP)** (or open **Settings → Sharing & access**), pick your app, and follow the prompts.

- Cloud assistants require **Kupa Connect** enabled on the environment (needs a configured Kupa Connect relay).
- To also reach other machines through the same connection, [link them](./remote-access.md#link-another-environment).
- On a headless host, run `kupa mcp url` to print the running server's MCP endpoint. Use `kupa mcp url --json` to also see whether the URL uses Kupa Connect.
- To copy the raw MCP endpoint (`https://<environment-address>/mcp`) of the machine you are on, use **MCP URL** in **Settings → Sharing & access**: it is the Kupa Connect address when the tunnel is on, otherwise a `localhost` or `https://` address. For a saved remote environment, open its menu in **Settings → Environments → Copy MCP URL**. OAuth requires `https://` or `localhost` (plain `http://` LAN/Tailscale addresses cannot complete OAuth).

### CLI clients and OAuth MCP clients

- **Claude Code**:
  ```sh
  claude mcp add --transport http kupa https://<environment-address>/mcp
  claude mcp login kupa   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add kupa --url https://<environment-address>/mcp
  codex mcp login kupa    # add --no-browser on headless hosts
  ```
- **Other OAuth MCP clients**: Add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication (no client ID or secret needed).

## Run a group from an app on this computer

An app on the same computer can create a group, invite members, message them and follow the results while Kupa Code stays in the background. It needs no Kupa Connect, and it reaches only the projects you pick. **Thread groups** must be on in Settings.

1. Open **Settings → Sharing & access → Use Kupa Code in another app (MCP)**, choose **An app on this computer** if asked, and give it a name. Its messages show in the group under that name.
2. Pick the projects and what it may do. Reading is always included. **Create groups and invite members**, **Send messages**, and **Pause and resume** are separate choices.
3. If it may do more than read, pick the highest permission mode it may reach. It cannot message a member that runs above that mode.
4. Add the address to the app as an MCP server with OAuth, or choose **Copy setup note** and give it to an AI assistant. Enter the one-time `GROUP-…` code on the sign-in page. This is the only step that needs a browser window.

The app must support MCP over HTTP with OAuth sign-in and receive the sign-in on this computer.

What such an app cannot do:

- See or change any other project, or use this environment from another computer.
- Read files, run commands, or change Kupa Code settings.
- Answer approval prompts or questions for you, or delete threads.

Repeating a request with the same `clientRequestId` never sends a message twice; it only reaches members that were missed. To change what an app may do, revoke it and connect it again.

## Approve access and permissions

The first time an outside agent connects, approve its sign-in page (via an already-authorized browser, a one-time pairing code from **Settings → Sharing & access** / `kupa auth pairing create`, or your Kupa Connect account if configured).

- **Read only**: Inspect projects, threads, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop threads up to the granted permission mode. Managing [workflow runs](./workflows.md) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Sharing & access**.

## Available tools and limits

Tools that act as a running Kupa Code thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `kupa_worktree_handoff`) only work for agents running **inside** Kupa Code.

- Use `kupa_thread_launch` + `kupa_thread_wait` / `kupa_thread_read` to run and follow work, and `kupa_project_inspect` to read project details.
- Inside a group, peer messaging uses `kupa_group_peers` and `kupa_group_message`.
- If a launch reply is lost, call `kupa_thread_list` from the same session with the original `clientRequestId`, project and environment. Use `allProjects: true` for Scratch. An empty list can mean the launch is still in flight. Retrying `kupa_thread_launch` can start work if the first request never arrived.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `kupa_thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory) for turn, approval, guest, PR watch, and workflow events.

## Host scripts (`kupa thread`)

On the server machine itself, drive threads directly without OAuth:

```sh
id=$(kupa thread start . "Find why the tests are slow")
kupa thread send "$id" "Now fix it" --wait
kupa thread show "$id"
kupa thread configure "$id" --provider codex --model gpt-5.5
kupa thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `kupa thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `kupa_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- `kupa thread list` shows a thread that asked a question as `needs input`. `kupa thread send` answers that question instead of queuing a new turn.
