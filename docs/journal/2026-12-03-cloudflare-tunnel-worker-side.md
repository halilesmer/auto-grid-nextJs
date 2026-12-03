---
date: 2026-12-03
author: Claude
type: change
status: done
pr: [730]
features: [VPS-10, VPS-05]
areas: [ops, worker]
---

# Cloudflare Tunnel: worker side (1202-A12.1, PR 1 of 2)

## Why
The ngrok free plan stopped the worker on 2026-12-02 (`ERR_NGROK_727`, see `2026-12-02-ngrok-request-limit.md`). The worker now goes out through a named Cloudflare Tunnel: the `cloudflared` Windows service on the VPS, one subdomain on a domain that Halil owns. PR 1 adds the tunnel to the VPS scripts and leaves ngrok as it is. PR 2 removes ngrok and changes the UI texts.

## Measurements through the tunnel (VPS, 2026-12-02 and 2026-12-03)
- Cloudflare waits 125 s for the start of a response, then it returns error 524. The value is the default and only an Enterprise zone can change it (Cloudflare docs: connection limits, error 524). In a tunnel the shorter of the CDN and the origin time-out applies.
- Every request was under 6 s. The slowest was `GET /api/history/{id}/deals?from=0`: 4.8 s, 1.2 MB gzip. Cloudflare keeps the gzip of the origin.
- The WebSocket stayed open for 601 s with the client ping off: 576 `METRICS` messages, longest gap 1.7 s, no close.
- Endpoints that can pass 125 s (a lock wait plus a 120 s MT5 connect in `POST /api/start`, `POST /api/system/update`, the first full `/deals` read, a large CSV commit): the bot still starts, but the browser sees 524. Decision 1202-A12.1.6: this is a separate task. PR 1 and PR 2 do not change these endpoints.
  - Status 2026-12-03: the UI part is done (A12.16, `2026-12-03-start-request-timeout-ui.md`). A start request with no response after more than 100 s is "result not known" now.

## What PR 1 changes
- `tunnel_watchdog.ps1` chooses the mode with `Get-TunnelMode`: the service `cloudflared` exists, or not. In `cloudflared` mode it checks only locally every 5 min (service `Running`, `/ready` on `127.0.0.1:20241`, then `20242-20245`, answers 200). The public address (`TUNNEL_HOSTNAME`) is checked at most every `-PublicCheckMinutes` minutes (default 60, `0` = never; decision 1202-A12.1.5), and a failed check is tried again on the next run. The repair is `Restart-Service cloudflared`. The reboot rules stay: no reboot while the worker answers locally.
- The address is not in the log, in the alarm ping or in the output of `vps.ps1`. Error texts that contain it are changed to `<host>` before they are logged.
- `setup_tunnel.ps1` (called by `setup_vps.ps1` when the service exists) sets `TUNNEL_METRICS`, `TUNNEL_LOGFILE` and `TUNNEL_LOGLEVEL` as the `Environment` value of the service, sets restart on failure, gives the user the right to start and stop the service and asks once for `TUNNEL_HOSTNAME`. It does not install the service again and it never reads `ImagePath`, which holds the token.
- `vps.ps1`: `status` has a field `cloudflared` (`installed`, `status`, `ready`, `ready_port`, `hostname_set`), `logs cloudflared` (host replaced), action `restart-tunnel`. The `/vps` route and the UI use them in PR 2.
- `main.py`: uvicorn listens on `127.0.0.1:8000` by default (decision 1202-A12.1.8, before: `0.0.0.0`). `WORKER_HOST=0.0.0.0` opens it again. `cloudflared`, the watchdog and `vps.ps1` already use `127.0.0.1`. After the VPS pulled the change and restarted the worker, `/api/system/platform` through the tunnel must answer 200 or 401; this is the check for the merged PR.
- `connect-link.ps1` takes `TUNNEL_HOSTNAME` before `NGROK_DOMAIN`.

## Not done here (PR 2 and others)
- Remove ngrok scripts, tasks, UI texts, the `ngrok-skip-browser-warning` header and the `ERR_NGROK` handling; new UI texts need a design first.
- WebSocket: no limit on retries, retry at once when the tab is visible or the browser is online (decision 1202-A12.1.7).
- Other browsers (phone, profiles) still hold the ngrok address in `localStorage`. Halil enters the new address in each of them.

## Checks
No PowerShell on the Mac: the scripts were not run here. Unit tests read the script text (`test_vps_automation.py`). The VPS check is `setup_tunnel.ps1`, then `tunnel_watchdog.ps1 -DryRun` and `vps.ps1 status`.
