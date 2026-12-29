---
date: 2026-12-28
author: Claude
type: fix
status: done
pr: [948, 954]
features: [FRM-81]
areas: [worker, tests]
---

# Fix: a read with M5 candles still loading stayed in the alarm cache

## Symptom

On the VPS, three products of 14 were calculated again at each check (every 30 s). No evaluation followed, so these
products never sent a message. No outage message followed, because the other products of the account were read.

## Cause

- `get_rates(clean=True)` marks candles whose M5 candles are not loaded yet in `clean_missing` (`busy` or `syncing`).
- `market_sync` does not keep such an answer in its own cache. `FormationAlarmWorker._read_symbol` did keep it, until
  the next candle of the timeframe (D1: one day).
- The search counts these candles as a gap. A product with a gap is not evaluated and is not marked as done.

## Evidence (read only, 2026-12-28)

| Check | Result |
|---|---|
| Alarm checks without a new M15 candle | 3 `scan` jobs each 30 s, no `evaluate` job |
| Direct read, 14 products x 5 timeframes, search windows | 70 reads, no `missing` and no `clean_missing` in any window |
| `POST /api/system/scan-service/measure`, 14 products | `gap` is null for all 14 |

The search uses the same windows in both ways. The gap depends only on the candles, not on the settings of the user.
The only difference is the cache of the alarm. Not verified: the timeframe and the reason (`busy` or `syncing`) of the
cached answer; no route shows the cache.

## Fix

- `plan` gives `since` for each timeframe: the start of the search window (`historyStart`, the rule of `gapInHistory`).
- An answer with `busy` or `syncing` candles in the window does not go into the cache. The product is unread in this
  check and is not calculated.
- `busy`: the next account of the server reads. `syncing`: one more account is asked; if it has no complete read
  either, the next read is 120 s later at the earliest.
- `unavailable` candles and gaps before the window do not change anything, as in the browser.
- The status route (administrator) shows `unread`.

Tests: `worker_python/tests/unit/test_formation_alarm_reads.py`, `test_formation_alarm_shared.py`.

## After the merge (read only)

| Check | Result |
|---|---|
| Alarm checks without a new M15 candle, first hour after the update (23:42 to 00:17 UTC) | no `scan` job; 0.12 to 0.17 s (before: 10 to 17 s) |
| M15 turns after the update (23:42, 23:45, 00:00, 00:15 UTC) | 14 products scanned, `unread` 0 |
| Turn at 03:00 UTC (new H1 candle) | 14 products scanned, `unread` 0; no `scan` job in the checks until 03:03 UTC |

These results are not a proof of the fix. The defect occurs only when a read comes during the loading of the candles,
and each update of the worker empties the cache. The last restart before the 03:00 turn was at 02:54:54 UTC, after the
H4 candle of 02:00 UTC. Thus no measurement shows an H4 or D1 change with a filled cache. The proof of the fix is the
tests that failed before the change and pass after it.

Not verified: the timeframe and the reason (`busy` or `syncing`) of the cached answer did not show on the VPS.

## Open points

- [ ] A single product that stays unread sends no message (the outage message needs all products of an account). Only
      the status route shows it (`unread`).
