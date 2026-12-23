---
date: 2026-12-22
author: Claude
type: perf
status: done
pr: [903]
features: [FRM-73]
areas: [worker, tests]
---

# The worker remembers the clean candles of finished days (1219-A1.4.1)

## Request
Halil, 2026-12-22, decision 1219-A1.4.1 = A: the worker keeps the calculation. Cause and measurement: `2026-12-22-chart-load-after-pr900-1219-a1-3.md`.

## Cause
`add_clean_columns` read all M5 candles of the period from SQLite and calculated them again for each `clean` request. The formation scan asks this for all alarm products and timeframes, in each open browser and in the worker.

## Solution
| File | Change |
|---|---|
| `worker_python/src/utils/clean_days.py` | New. Memory of the M5 part of each candle, per broker day. Limit 600,000 candles, the days that were not used for the longest time go first. Measured: about 200 bytes per candle, so at most about 120 MB. One alarm product needs about 10,000 candles (14 products about 28 MB, 50 products about 100 MB). |
| `worker_python/src/utils/market_sync.py` | `clean_columns` is split into `clean_parts` (depends only on M5) and `merge_clean` (raw candle + M5 part). `add_clean_columns` reads only the days that are not in the memory. |
| `worker_python/src/utils/market_db.py` | `store_rates` drops the remembered days that it writes. `restore` empties the memory. |

## Why one broker day is the correct unit
The rollover mark uses the median spread of the same broker day, and a candle M5 to D1 is inside one broker day. So the M5 part of a day changes only when an M5 candle of that day is written.

## What is not remembered
- A day with an M5 range that must still be read, or that MT5 does not have (`unavailable`, asked again after 24 hours).
- The day of the running candle. This also applies when the M5 reply comes from the 30 s memory (`_tail_cache`): at midnight such a reply can be older than the database. A test shows this case.
- A result whose M5 candles another thread wrote after this request started (`stamp`).

## Result
| Check | Result |
|---|---|
| Synthetic database, 3 years M5, CPU time of the third request, H1 / H4 / D1 | before 0.10 / 0.28 / 1.41 s, after 0.01 / 0.01 / 0.01 s |
| Same replies, old and new code (hash of the JSON) | identical for H1, H4, D1 |
| First request after a worker start | as slow as before (0.10 / 0.25 / 1.41 s) |

## Gain on the live worker (2026-12-23, local time)
Worker v0.7.941 (before) and v0.7.942 (with PR 903, restart at about 01:35), read-only GET requests from localhost:3000, DEMO account. The load average of the Mac was 20 to 72 (tests of other sessions), so the times in the browser are upper values.

Single requests, XAUUSD, quiet worker, first two samples (the third came from a short memory in both versions):

| Timeframe | clean, before | clean, after |
|---|---|---|
| H1 | 0.47, 0.35 s | 0.17, 0.21 s |
| H4 | 0.94, 1.03 s | 0.17, 0.20 s |
| D1 | 3.77, 2.81 s | 0.16, 0.16 s |

Raw candle request of the chart (XAUUSD H4, a different end time each time):

| State | Request time |
|---|---|
| quiet, 01:53, 8 samples | median 212 ms, 87 to 497 ms |
| scan active, 02:00 to 02:01, 40 samples | median 163 ms, 129 to 695 ms |
| before, scan active, 2026-12-22 22:30 and 22:33 | 1794, 3103 ms |

- During the scan the chart request is now as fast as in a quiet minute.
- Limit of the comparison: on the evening of 2026-12-22 at least two browsers did the scan (110 to 498 s of reads per minute). In the night the scan was smaller. With the old code the scans at 01:15 and 01:30 had 28 and 40 s of reads in two minutes, with the new code 24 s at 01:45 and 38 s at 02:00 (full hour, more requests). So this sum shows no clear gain, and a part of the difference to the evening can come from the smaller scan.
- After the restart the worker filled the memory from 01:35 to 01:37 (131 s of reads in 3 minutes).
- The full wait from the menu click to the candles was not measured again.

## Limits
- The memory is empty after a worker restart, so the first scan is as slow as before.
- The gain with more than one open browser (evening, app open) is not measured.
- The browsers still send the same number of requests (option B was not selected).
