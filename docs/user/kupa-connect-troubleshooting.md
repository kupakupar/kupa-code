# Kupa Connect troubleshooting

A Kupa Connect connection passes through four stages:

1. **This device** reaches Kupa Connect over the internet.
2. **Kupa Connect** verifies your sign-in and host link.
3. **The host's tunnel** (`cloudflared`) forwards the request to the host.
4. **Kupa Code on the host** answers.

When a connection fails, open **Settings → Environments**, select the environment, and choose **Details**—the first failed stage identifies the cause below. On the host itself, run `kupa connect status` or check **Settings → Sharing & access**.

## The host's tunnel is offline

Kupa Connect could not reach the host's tunnel (host is asleep/offline, Kupa Code isn't running, or outbound port 7844 is blocked).

1. Confirm the host is awake and running Kupa Code.
2. Run `kupa connect status` on the host.
3. If the host was offline for 7+ days on an older version, start and update Kupa Code on the host to recreate its tunnel.

## Port 7844 is blocked on the host

`cloudflared` connects outbound to Cloudflare on **TCP and UDP port 7844** (normal web traffic still works when 7844 is blocked).

- **Tailscale exit node**: Run `tailscale set --exit-node=` on the host or allow outbound 7844 on the exit node.
- **Work VPN / firewall**: Allow outbound TCP/UDP 7844, or bypass Kupa Connect by adding a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## The tunnel works, but Kupa Code does not answer

The tunnel is up, but Kupa Code didn't respond on `127.0.0.1` (crashed, starting up, port changed, or a host override bound only a non-loopback IP).

Restart Kupa Code on the host (`kupa service restart` for a background service) and run `kupa connect status`.

## The Kupa Connect address does not resolve or answer

The host's Kupa Connect address failed DNS, TLS, connection, or timed out.

1. Confirm the host is online and run `kupa connect status`.
2. If only the host fails, check DNS/VPN/proxy (stale DNS caches clear in ~30 minutes).
3. If the address no longer points to this host, re-link it: toggle **Kupa Connect** off and on in **Settings → Sharing & access**, or run `kupa connect link` and restart the server.

## This device can't reach Kupa Connect

The issue is on the client device's network:

1. Check for captive portals or dead Wi-Fi.
2. Temporarily disable VPNs, firewalls, ad blockers, or DNS filters.
3. Try another network or add a direct Tailscale route ([Reach one machine several ways](./remote-access.md#reach-one-machine-several-ways)).

## Sign-in, account, or link problems

- **Different account**: Sign in to the same Kupa Connect account on both sides (on host: `kupa connect logout && kupa connect`).
- **Kupa Connect disabled on host**: Turn on **Settings → Sharing & access → Kupa Connect** or run `kupa connect`.
- **Link not yet applied**: Restart Kupa Code on the host (`kupa service restart` or restart desktop app).
- **Expired session**: Sign out of Kupa Connect and sign back in.
- **Waiting for device approval**: Approve the displayed code from an existing device or run `kupa auth connect-device approve <code>` on the host ([Approve new devices](./remote-access.md#approve-new-devices)).
- **Machine limit reached**: Deregister an unused host, then restart the host.

## The clock is off

Kupa Connect uses short-lived signed proofs. Enable automatic date and time on both the host and client device, then retry.

## The host runs an older Kupa Code

Update Kupa Code on the host machine ([Updating Kupa Code](./updating.md)).

## Kupa Connect returned an error

| Error                                            | Fix                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `environment_link_limit_exceeded` / tunnel limit | Deregister an unused host, then restart the host.                                                                             |
| `auth_invalid` / `invalid_bearer`                | Run `kupa connect login` (or `kupa connect logout && kupa connect`), then restart the server.                                 |
| Expired or invalid link proof                    | Sync system clock, update Kupa Code, and restart.                                                                             |
| HTTP 403 (unrecognized)                          | If device approval is on, update the client and approve it; otherwise check proxies/firewalls and save any Cloudflare Ray ID. |
| HTTP 408, 429, or 5xx                            | Transient relay error; wait a moment and retry.                                                                               |

## Collect diagnostics

```sh
kupa connect status
kupa service status
```

Inspect logs in `~/.kupacode/userdata/logs/relay-client.ndjson` (plus `service.log` or `server-child*.log`).
