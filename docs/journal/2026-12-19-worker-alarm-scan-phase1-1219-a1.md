---
date: 2026-12-19
author: Claude
type: feature
status: done
pr: [891]
features: [FRM-81]
areas: [worker, frontend, tests]
---

# Formation alarm scan in the worker (plan 1219-A1, phase 1)

## Request
Phase 1 of plan 1219-A1: the worker scans the alarm products of each user on every M15 candle, compares the result with the memory of that user, and writes the notices to the notice history. No channel (Telegram, WebSocket). The browser alarm does not change (A1.3).

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/formation_alarm.py` | Timer thread (30 s check). Work list, access check, limit, de-duplication, candle cadence, outage counter, status. |
| `worker_python/src/utils/formation_alarm_db.py` | `data/formation_alarm.sqlite`: memory, history (last 100 per user and account), outage state. |
| `frontend_nextjs/scan-service/main.ts` | New commands `prepare` and `evaluate`. The protocol of phase 0 is the same. |
| `worker_python/src/api/user_prefs.py` | `read_user_prefs(user_id)`: read-only helper. `None` when the file cannot be read. |
| `worker_python/src/api/system.py` | `GET /api/system/formation-alarm` (administrator only) |
| `worker_python/main.py` | Starts the thread only when `FORMATION_ALARM_WORKER=1` |

## Decisions (taken here, inside the plan)
- **Switch.** `FORMATION_ALARM_WORKER` (1, true, yes, on). Default off. The coordinator sets it on the VPS after the measurement.
- **`evaluate` is the browser rule.** It runs `parsePersonal`, `parseRows`, `effectiveRule` and `evaluateAlarm` from the browser files, with the same arguments as `compareAlarm`. No memory = silent baseline. No row for the product = nothing changes. The test `evaluate.ts` compares it with a direct call of the browser functions.
- **`prepare`.** The raw `analysis_trend` and `formation_rules` of a user go through `sanitizeTrendSettings` and `sanitizeFormationRules`, like the browser store does when it reads them. The key (`trendFingerprint` + `rulesKeySuffix`) is the de-duplication key and is saved with the memory. A different key = silent baseline, like the browser, which drops the memory when the trend path changes.
- **New M15 candle.** A product is searched only when an M15 candle with a time at or after the slot start exists (a short read of the last candles). Without it (market closed) a product with memory is not searched and no counter changes. The check repeats every 60 s. A product without memory is remembered once, silently, also when the market is closed.
- **Outage counts M15 slots (coordinator decision, 2026-12-19).** The counter counts M15 slots, not the 30 s checks. A slot fails for one user and one account when every product that was tried in that slot could not be read (missing candles or a gap). The retries every 30 s inside the same slot count once. The state is `stopped` after 3 failed slots in a row (about 45 minutes). A slot with the market closed has no try, so it does not count. One product that is read resets the counter. A Deno error is not a candle problem: the counter does not change and the next check tries again. The first version counted the 30 s checks (`stopped` after about 90 s); the coordinator changed it because a short MT5 interruption must not stop the alarm.
- **Memory removal.** A product that is no longer in the alarm (alarm off, row removed, access lost, over the limit) loses its memory, like the browser. When it returns, the first search is silent.
- **Batch.** `single` up to 3 notices of one save, else `many`. `since` (the first search after opening) does not exist in the worker.
- **Status.** The account appears only as `acc-` and 6 characters of a hash. Account numbers are not in the status, the log or this entry.
- **Limit.** 50 products per user (`FORMATION_ALARM_MAX_PRODUCTS`). The order is the accounts sorted, then own rows, then favorites. The rest is in `skipped` in the status.

- **Services (coordinator request after the VPS measurement).** The VPS needs 3 to 6 s per product for the scan, so a turn of 50 products can last 3 to 5 minutes. `FORMATION_ALARM_SERVICES` = 1 (default) or 2 (the maximum). With 2 the products are split over 2 Deno processes that share one compile cache; one product (account + symbol) is always handled by one thread. A turn that is longer than one M15 slot loses nothing: the comparison uses the state (memory), not the slot, so the next turn runs in the current slot and finds the transition. The status shows `turn_over_slot` and `services`.
- **`hits` = 40 is not a limit.** A scan gives exactly one hit per formation and timeframe (10 formations x 4 timeframes), also the invalid and forming ones. Check on invented candles: 40 hits, 40 different pairs, 34 invalid, 6 forming. No `slice` or limit exists in `scan.ts` or `scanCandles.ts`. The browser calls the same `scanFromCandles`, so the count is the same by construction (818 golden hashes, phase 0).

- **SQLite with 2 services.** The test with 2 services showed `database is locked`: two threads made the first connection at the same time, and the WAL switch and `CREATE TABLE` collided with the write of the other thread. Now the schema is made once per file, under the write lock (an `RLock`, because `_transaction` already holds it).
- **Test without the pip package.** `test_find_deno_prefers_pip_package…` (phase 0) skips with a clear reason when the `deno` pip package is not installed. With `CI` set, a missing package fails the test.

## Verification
| Check | Result |
|---|---|
| `tests/unit/test_formation_alarm_worker.py` (real Deno, invented candles) | 17 passed (includes the long turn, 2 services, outage per M15 slot, closed slot) |
| `tests/api/test_scan_service_api.py`, `tests/unit/test_scan_service.py` | passed; `test_find_deno_prefers_pip_package…` skipped locally (no `deno` pip package in the shared venv), with `CI=true` it fails as intended |

## Not verified
- No run against the VPS and MT5 (not possible on the Mac). The live check is in the catalog entry.
- The time of one full turn with many users (the coordinator measures it on the VPS).
- Phase 2 (message on outage, channels) does not exist yet.
