# Managed policy

A managed policy lets an administrator set defaults, lock settings, and restrict capabilities (such as maximum permission mode, allowed providers, or remote access) for every user on a machine. The Kupa Code server enforces the policy for all connected clients (desktop and browser).

## Roll out a policy

1. Author a JSON policy (see [Write a policy](#write-a-policy)). Do **not** include secrets—all local users can read the policy.
2. Validate it: `kupa policy check policy.json`.
3. Deploy via MDM/GPO or a file to [one supported location](#where-the-policy-goes).
4. Restart Kupa Code on the machine (policies load at startup only).
5. Verify with `kupa policy show`.

## Write a policy

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "supportUrl": "https://it.example.com/kupa",
  "settings": {
    "defaultRuntimeMode": { "value": "approval-required", "locked": false },
    "enableAgentBrowserAccess": { "value": false, "locked": true }
  },
  "limits": {
    "maxRuntimeMode": "auto-accept-edits",
    "clients": ["desktop", "local-browser"],
    "telemetry": false
  }
}
```

`schemaVersion` and `organization` are required. Locked controls display your organization name and optional `supportUrl` in Settings.

## Where the policy goes

Use **one** source per machine (having both a native policy and a policy file prevents Kupa Code from starting):

| OS          | Native policy                                                               | Policy file (admin-writable only)                   |
| ----------- | --------------------------------------------------------------------------- | --------------------------------------------------- |
| **Windows** | GPO template or `Policy` (`REG_SZ`) under `HKLM\SOFTWARE\Policies\KupaCode` | `C:\Program Files\KupaCode\policy.json`             |
| **macOS**   | Device configuration profile for `local.kupacode.desktop`                   | `/Library/Application Support/KupaCode/policy.json` |
| **Linux**   | —                                                                           | `/etc/kupacode/policy.json`                         |

- **Windows GPO**: Generate `windows/kupacode.admx` and `windows/en-US/kupacode.adml` with `kupa policy templates <dir>`, import into `PolicyDefinitions`/Intune under **Computer Configuration → Administrative Templates → Kupa Code**, set **Organization**, run `gpupdate /target:computer /force`, and restart Kupa Code.
- **Windows registry**: Set `Policy` (`REG_SZ`) to single-line JSON (do not mix with GPO template values).
- **macOS profile**: Generate `macos/kupacode.mobileconfig` with `kupa policy templates <dir> --policy policy.json` and deploy as a single device profile (profiles cannot represent `null`; use a policy file if needed).

## Check what the server loaded

Run `kupa policy show` as the user running Kupa Code to inspect the installed policy, fingerprint, and whether the running server has loaded it. After any policy change or removal, restart the desktop app or run `kupa service restart`. Removing a policy restores the user's own saved settings.

> Note: Kupa Code **refuses to start** if a policy is unreadable, invalid, uses unknown keys from a newer version, or conflicts with another policy source. Always validate with `kupa policy check` and upgrade Kupa Code before deploying newer keys.

## Settings

Run `kupa policy settings` to list every manageable path from `settings.json` and its default.

- `"locked": false` sets a default (users can override).
- `"locked": true` enforces the value across Settings and project overrides.

Key constraints:

- Lock `worktreeCleanup` together with `storageCleanup` worktree rules.
- `observability` (OTLP endpoints) cannot be managed by policy.
- Manage `idleCompaction` (not legacy `compactIdleThreads`).
- Lock `providerInstances.<id>` as a whole, or pin per-driver fields under [`limits.providers.instances`](#providers).
- A locked object also locks the fields you leave out, at their defaults. This includes fields a later version adds.

## Limits

```json
{
  "schemaVersion": 1,
  "organization": "Example Corp",
  "limits": {
    "maxRuntimeMode": "auto-accept-edits",
    "clients": ["desktop"],
    "connect": false,
    "webhookTasks": false,
    "browserCookieImport": false,
    "previewTunnel": false,
    "worktreeLayoutCommands": false,
    "telemetry": false,
    "providers": {
      "allowedDrivers": ["claudeAgent", "codex"],
      "instances": {
        "claudeAgent": {
          "locked": true,
          "environment": [{ "name": "CLAUDE_CODE_USE_BEDROCK", "value": "1" }]
        }
      }
    },
    "updates": { "mode": "auto", "feedUrl": "https://updates.example.com/kupacode/" }
  }
}
```

### Permission modes

`maxRuntimeMode` caps all threads (`approval-required`, `auto-accept-edits`, `auto`, or `full-access`). Threads above the cap cannot run until lowered.

When `maxRuntimeMode` is set, users cannot modify provider launch settings (`binaryPath`, `launchArgs`, config home, or env vars)—pin required values (including absolute `binaryPath`s so user `PATH` entries can't shadow them) in `providers.instances`. Leave `acpRegistry` out of `allowedDrivers` if you don't want users adding arbitrary ACP Registry agents.

### Clients and Kupa Connect

`clients` allows any subset of `desktop`, `local-browser`, and `remote` (keep `desktop` on desktop machines).

- Omitting `remote` restricts the server to loopback, revokes paired devices, disables LAN/Tailscale Serve/Kupa Connect, and refuses startup if a Tailscale Serve route still forwards to Kupa Code (or if a legacy service has LAN enabled—run `kupa up --no-lan`).
- Set `"connect": false` to disable Kupa Connect while allowing LAN/Tailscale remote access.

### Other capabilities

- `webhookTasks: false`: Disables scheduled-task and workflow webhooks.
- `browserCookieImport: false`: Disables importing cookies from other browsers.
- `previewTunnel: false`: Disables remote `localhost` tunneling and port forwarding (streams tabs instead).
- `worktreeLayoutCommands: false`: Disables `kupa.json` `worktreeLayout` `create`/`remove` commands.
- `linkedEnvironments: false`: Disables [linked environments](./remote-access.md), including existing links: Kupa Code stops reading, waiting on, or interrupting threads through them and stops checking whether linked machines are reachable. Users can still unlink and revoke access. Policies that lock the older `linkedEnvironmentsEnabled` setting to `false` keep working and mean the same.
- `telemetry: false`: Disables telemetry export for the server, desktop app, and server-opened browsers.

### Providers

- `providers.allowedDrivers`: Whitelist of driver IDs (`codex`, `claudeAgent`, `cursor` (Grok Build), `opencode`, `antigravity`, `fx`, `kiro`, `pi`, `muse`, `acpRegistry`).
- `providers.instances`: Sets or locks (`"locked": true`) fields across all instances of a driver (e.g., Bedrock/gateway env vars, `binaryPath`, `launchArgs`). Locking `codex` (or using `maxRuntimeMode`) disables ChatGPT-managed Codex; locking `opencode` disables external `serverUrl`.

### Updates

- `mode`: `"auto"` or `"off"` (when updates are managed externally).
- `feedUrl`: Custom update mirror matching GitHub Release layout (`latest*.yml` and installers at root; checksums under `v<version>/`).
- `allowNightly: false`: Disables nightly builds.

## What a policy does not cover

- **Provider CLIs**: Restrict underlying CLIs with their own managed settings (e.g., Claude Code managed settings).
- **WSL**: Managed Windows desktop disables its WSL environment; a server started manually inside WSL reads `/etc/kupacode/policy.json` in that distro.
- **Local admins / port forwarding**: Administrators can modify policies or Kupa Code binaries, and users can still port-forward loopback sockets with external tools. Use OS/MDM controls for binary integrity and network isolation.
