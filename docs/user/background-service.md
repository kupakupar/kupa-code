# Running Kupa Code in the background

Run Kupa Code as a background user service on Windows, Linux, or macOS so your host stays reachable without keeping a window or terminal open.

## Manage the service

Ensure the bundled `kupa` command is available on your `PATH` ([The `kupa` command](./install.md#the-kupa-command)), then run these commands on the host machine:

| Task                             | Command                                                           |
| -------------------------------- | ----------------------------------------------------------------- |
| Set up access from other devices | `kupa up`                                                         |
| Check how other devices reach it | `kupa status`                                                     |
| Install and start (or repair)    | `kupa service install`                                            |
| Check status and log path        | `kupa service status`                                             |
| Restart                          | `kupa service restart`                                            |
| Stop and remove from startup     | `kupa service uninstall`                                          |
| Remove service and launcher      | `kupa uninstall` (keeps `~/.kupacode/userdata` and `service.env`) |

- Pairing codes are never written to logs; run `kupa pair` or `kupa up` on the host to connect a device.

## Local network access

New services bind to localhost only. Run `kupa up --lan` to listen on LAN and Tailscale addresses for direct connections from another computer, or `kupa up --no-lan` to disable it. Anyone on that network can reach the port (gated by pairing). An explicit host override in `service.env` takes precedence over the LAN toggle.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Kupa Code data directory (`~/.kupacode/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
KUPA_PORT=3773
```

- `PATH`, `KUPA_HOME`, and internal service-launcher variables cannot be overridden here.
- Run `kupa service restart` after editing (and protect file permissions if it holds secrets).

## Platform support

- **Windows**: Runs windowless via Task Scheduler (`kupacode-<domain>-<user>`) while signed in and auto-restarts on exit. Lock the screen instead of signing out for unattended access.
- **Linux**: Requires systemd user services with lingering enabled so Kupa Code starts at boot and survives logout.
- **macOS**: Starts at login, stops at logout. Keep the Mac logged in and awake for unattended access. If agents can't read Desktop/Documents/Downloads, grant Full Disk Access to the `kupa` path in `~/Library/LaunchAgents/local.kupacode.service.plist`.

> Note: Signing out of Kupa Connect does not stop or uninstall the background service.

## Keep the server responsive under memory pressure (Linux)

On Linux, agents run at lower priority than the server, but heavy memory use can still trigger the OOM killer. Run as your normal user:

```sh
kupa service protect
```

It previews system changes, asks for confirmation and `sudo`, and optionally protects Tailscale and SSH too. Run `kupa service restart` for OOM-killer protection to take effect, or `kupa service protect --undo` to remove it.

When the host is in trouble, the sidebar reports it: **Low on memory** (this can happen before memory runs out), **Almost out of disk space** (where Kupa Code keeps its data and worktrees), **Machine overloaded** (work waiting for a CPU), or **Disk I/O waits** (some tasks are waiting for disk reads or writes). A machine that is merely busy shows nothing. With several machines in trouble, one notice covers them all. On Linux the warning names the agents using the most memory or CPU, and you can force stop one there to free the machine for the rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow. Hiding lasts only on that device, and a different problem always shows. A notice hidden until the problem clears also shows again if the problem comes back later, or if no device was connected to that machine for a while. The thread warning icons stay.

## Troubleshooting

Run `kupa service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Kupa Code as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                             |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                                  |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status kupacode.service`, then run `kupa service install`.                                                    |
| `restart-pending`                      | Run `kupa service restart` to switch to the newly installed version.                                                                              |

For Kupa Connect issues, see [Kupa Connect troubleshooting](./kupa-connect-troubleshooting.md).

## Reclaim database space

Kupa Code automatically prunes old internal history while keeping conversations. Older databases that still hold freed space show a **Reclaim** button in **Settings → Maintenance** when at least 1 GiB is reclaimable (pauses the server/agents during repair).

For manually started servers (or CLI use), stop any hand-started server or desktop app and run:

```sh
kupa doctor          # Interactive repair (auto-stops/restarts a background service)
kupa doctor --dry-run
kupa doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of ~2× active data size (in temp storage and beside the database). Large databases can take over an hour.
