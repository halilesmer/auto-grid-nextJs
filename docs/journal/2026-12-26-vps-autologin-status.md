---
date: 2026-12-26
author: Claude
type: fix
status: open
pr: [930]
features: [VPS-12]
areas: [worker, frontend, vps]
---

# Failed auto-login was shown as "set up"

## Request
The project owner sent two `AxiosError: Network Error` traces for `GET /accounts`. After the diagnosis the owner asked for a sign in the UI (1226-A2) and approved design B (row, box with the steps, warning before a reboot).

## Cause
1. The tunnel answered 502: `cloudflared` ran, the worker did not. The browser shows a 502 without CORS headers as "Network Error".
2. The VPS restarted at 16:09 (CET) on request from the VPS page. Auto-login failed: `Microsoft-Windows-Winlogon/Operational`, event 2, result 1326 (wrong user name or password). No session, so `ChartFo-Start` (logon trigger) did not run. The outage lasted until 23:17.
3. The password that `setup_vps.ps1` stores for auto-login was old. This is the same cause as in `2026-11-17-vps-autologin-outage`; the first open point of that entry was not done. The start on 2026-12-20 also failed with 1326, but an RDP logon followed after 42 seconds.
4. The settings page showed "set up" (green), because it read only `AutoAdminLogon = 1`.

## Solution
| File | Change |
|---|---|
| `worker_python/ops/windows/vps.ps1` | `Get-AutologonCheck`: result of the first Winlogon event 2 in the 90 s after the start, last password change, time of the last save. An error gives `null` and does not break the status. It also gives the start time in UTC (`booted_at`): without it, a missing event looked like "not tested yet". The message after a restart no longer says that the worker comes back by itself. |
| `worker_python/ops/windows/setup_vps.ps1` | Writes the time of the save to `HKLM:\SOFTWARE\ChartFo` (`AutologonSavedAt`). It never writes the password there. |
| `frontend_nextjs/src/lib/vps.ts` | `autostartState()` gives one of seven states; `savePasswordCommand()` makes the line for PowerShell. |
| `StatusTab.tsx`, `VpsAutologonWarning.tsx`, `RestartTab.tsx` | Row, box and warning. In a state with a risk the reboot question does not say that the worker comes back by itself. |

## Why
- The first event after the start is the auto-login. A later RDP logon writes the same event with result 0, so "the last event" hides the failure.
- The password change date shows the problem before the next restart. The 2026-11-17 outage had this sign for 25 days.
- An unreadable result is "unknown" and not green.
- Rejected: only the row (design A). It does not stop the owner before a restart, which is the step that caused the outage.

## Verification
| Check | Result |
|---|---|
| `Get-AutologonCheck` on the VPS with the real start times | 12-26 23:23 → 0; 12-26 16:09 → 1326; 12-20 → 1326; a time without a start → `null` |
| New worker tests against the old scripts | failed; with the change the file gives 89 passed, 1 skipped |
| `setup_vps.ps1` after the password was saved again (old script), then a restart | result 0; worker and 2 bots back after at most 74 s |
| `scripts/features/precheck.sh` | OK: worker 1631 passed, 2 skipped; e2e 7089 passed |
| `AutologonSavedAt` on the VPS | not verified: needs a new run of `setup_vps.ps1` |

## Open points
- [ ] After the VPS has this version: the row shows "set up" with the time of the last start.
- [ ] `AutologonSavedAt`: check at the next run of `setup_vps.ps1`. Until then the state "not tested yet" cannot occur.

## Lessons
- A status that reads a setting is not a status. Show the result of the last run.
- An open point that only the owner can do needs a visible sign in the product, not only a line in the journal.
