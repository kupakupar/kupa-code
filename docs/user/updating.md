# Updating Kupa Code

Kupa Code clients and servers can run on different machines and must share a compatible orchestration protocol. When the desktop app, a connected server, or a provider is behind, the sidebar update button and **Settings → Environments** handle updates.

## Update the desktop app and providers

The Windows desktop app checks for updates from [GitHub Releases](https://github.com/kupakupar/kupa-code/releases) and downloads them in the background without stopping running tasks. Choose when to install so restarting does not interrupt active work.

Click the **Update** button in the sidebar (or check **Settings → About**) to update outdated providers and the desktop app:

- Hover to preview what will update; click while running to view progress or retry failures.
- Confirmation dialogs show active tasks that will pause before quitting and let you postpone restarting until you are ready.
- You can also download the latest Windows installer directly from [GitHub Releases](https://github.com/kupakupar/kupa-code/releases) and run it over your existing installation; your data under `~/.kupacode/userdata` is preserved and backed up before upgrades.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once Kupa Code starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.

## Update a connected server manually

| Situation                           | Action                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Background service / desktop server | Click **Update server** in **Settings → Environments** (desktop hosts relaunch automatically).          |
| Bundled `kupa` CLI                  | Update the desktop app, or run `kupa service restart` after upgrading to switch the background service. |
| Source checkout                     | Pull the target commit on the host, rebuild with `vp run build:desktop`, and restart the server.        |

Each server checks provider updates using its own local registry and proxy settings.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Troubleshooting

- **Version mismatch**: Update whichever side (desktop app or remote server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the Kupa Code data directory (`~/.kupacode`).
- **Desktop won't start?** If the recovery window reports an incompatible migration history, use the build that last wrote to the database or install a compatible update. Select **Update** if available or **Copy details** for a bug report.
