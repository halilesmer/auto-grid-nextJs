---
date: 2026-12-03
author: Claude
type: change
status: open
pr: [731]
features: [VPS-10, VPS-05, VPS-08, SYS-02, SYS-08, SYS-20]
areas: [frontend, worker, ops, hooks]
---

# Cloudflare Tunnel: ngrok removed, UI and rules changed (1202-A12.1, PR 2 of 2)

## Why
PR 730 (see `2026-12-03-cloudflare-tunnel-worker-side.md`) put the worker behind the Cloudflare Tunnel and proved it on the VPS: the watchdog ran in `cloudflared` mode, the tunnel answered 401 without and 200 with the key, and the worker listened on `127.0.0.1:8000` only. Halil decided that ngrok goes away after this proof (1202-A12.1.4). This change removes it.

## What changed
- Worker side: `run_ngrok_watchdog.bat` is gone. `start.bat`, `bootstrap.ps1`, `bootstrap-user.ps1` and `vps.ps1` no longer know ngrok (no authtoken or domain prompt, no `status.ngrok`, no `restart-ngrok`, no ngrok log or roles). `tunnel_watchdog.ps1` works with the `cloudflared` service only; with no service it writes `no-service` to the log and does nothing else. `bootstrap.ps1` prints the install steps when the service is missing, and runs `setup_tunnel.ps1` and `connect-link.ps1` when it exists. `cleanup_old_instances.ps1` still ends old ngrok windows and processes, so a VPS that ran ngrok before is cleaned up.
- Frontend code: the `ngrok-skip-browser-warning` header and every read of `ngrok-error-code` or `ERR_NGROK_*` are removed. Cloudflare error pages have no CORS headers, so the browser gets them as a network error with no response. A 404 therefore always comes from a server, and the old distinction between a tunnel 404 and a worker 404 is not needed.
- WebSocket (decision 1202-A12.1.7): the client never gives up. The wait grows from 1 s to 30 s. When the tab becomes visible (`visibilitychange`) or the browser goes online, the pending timer is cancelled and a new attempt starts at once. After 10 failed attempts the store gets the `ws.failed` text. No component shows `wsError` today (found while checking the text), so the text stays invisible.
- Connection dialog (design approved by Halil): a plain `https://` address in the link field moves to the "Worker address" field, the link field empties and an info line says that the API key is still missing. Other text stays invalid.
- Settings, "VPS and System": the ngrok tile is now a Cloudflare tunnel tile with three states (connected, no Cloudflare connection, not installed), the restart action is "Restart tunnel" (`restart-tunnel`), the log tab shows `cloudflared.log` with the host replaced. The ngrok loop row and the ngrok roles are removed. All texts exist in tr, en and de.
- Rules (decision 1202-A12.1.9): `CLAUDE.md`, `.claude/rules/worker.md`, `.claude/rules/frontend.md`, `hooks/RULES.md` and `hooks/test-account.example.md` describe the tunnel in place of ngrok; no other rule text changed. `hooks/lib/checks.sh` now finds the Cloudflare tunnel token (`eyJhIjoi…`, `TUNNEL_TOKEN=`, `service install` or `--token` with a long token). Test: `test_secret_scan_cloudflared.py` (catalog entry `SYS-20`); the sample tokens are built at run time so the file does not trigger the scan.
- Docs: `windows_start_guide.md`, `vps_verbindung.md`, `proje_dosya_krokisi.md`, `MT5_&_Web_Entegrasyonu.md` and the feature catalog.

## Checks
- Unit: `test_vps_automation.py` (82), `test_secret_scan_cloudflared.py` (8).
- e2e on the changed features: SYS-02 (3), SYS-08 (6), VPS-01 (8), VPS-02 (5), VPS-03 (4), VPS-04 (11), VPS-10 (2), USR-09 (8), UI-07 (38). New tests: WebSocket retry on `online` and on `visibilitychange`, plain address in the link field, three tunnel states.
- No PowerShell on the Mac: the scripts were parsed on the VPS with `Parser::ParseFile` in PR 730; the changed scripts of this PR are parsed the same way before the merge (see the PR text).

## Open
- Other browsers (phone, profiles, the Claude panel) still hold the old ngrok address in `localStorage`. Halil must enter the new address in each of them. Until then they show "Not connected".
- `frontend_nextjs/.env.local` of the main checkout still has the ngrok address as the seed value (Halil changes it; live tests must not run before).
- Endpoints that can take longer than 125 s (`POST /api/start` and others) are a separate task (decision 1202-A12.1.6).

## Status 2026-12-03 (after the merge)
- PR 731 is merged. ngrok is removed. The tunnel is live.
- `.env.local` of the main checkout: Halil changed it and verified it on 2026-12-03. The second point of "Open" is done.
- The `/api/start` point (1202-A12.1.6): the UI part is done. See `2026-12-03-start-request-timeout-ui.md` (PR 739).
- Open: Halil enters the new worker address in each other device and browser profile (1202-A12.13). It is not a code task. Status stays `open` because "Open" still has this item (`docs/journal/README.md`: `open` means an item remains).
- Decisions on the other load items: `2026-12-02-ngrok-request-limit.md`, section "Decisions of 2026-12-03".
