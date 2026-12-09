---
date: 2026-12-09
author: Claude
type: diagnosis
status: closed
pr: [798, 800, 801]
features: [BKT-37]
areas: [frontend, backtest, formation-history, worker]
---

# Backtest: cost of the formation history scan (backward scan, measurement)

## Request
Plan 1208-B1, step 4, phase 1 (see `2026-12-08-backtest-formation-tab-plan.md`). The Formation tab of the backtest page needs months of formation history. The history starts only 10 days before the first scan of a product (`HISTORY_FIRST_DAYS`). Thus a backward scan is necessary. The cost of the scan in the browser was not known. Measure it, then recommend where the scan runs, the chunk size, the progress display, the gap check in the worker and the limits. Phase 2 (implementation, catalog ID BKT-37) starts after the coordinator approves a recommendation.

## Method
- Script: `frontend_nextjs/e2e/live/formation-history-scan-cost.spec.ts` (project `live-demo`, runs only with `E2E_LIVE=1`; CI and `precheck.sh` do not run it; no catalog tag, because it is a measurement).
- Candles: only `GET /api/market/{id}/rates` on the live worker, DEMO account from `hooks/test-account.local.md`. The same window as `useFormationHistorySync` (`ratesWindow(from − LOAD_DAYS[tf], end of broker day)`) and the same paging (`next_from`). The script sends no `sync` request: nothing is written to the formation history.
- Compute: `runHistoryScan` (`lib/formation/historyScanRun.ts`), the function that the Web Worker of the browser calls, with `DEFAULT_TREND_SETTINGS`, entry rule on, all 11 history formations. It runs in Node 26 (V8, the same engine as Chrome). The browser itself was not used for the compute (see "Open points").
- Values per run: wall time, CPU time of the main thread (`process.threadCpuUsage`), peak live heap (the largest heap after a Mark-Compact, `--trace-gc`), number of records.
- Chunks: the script scans 182 days from the newest to the oldest part. Each chunk gets its own `FormationContext` with its own lead (`LOAD_DAYS`) and ends at the start of the newer chunk.
- Chrome limit: `performance.memory.jsHeapSizeLimit` in Chromium of Playwright (main thread).
- Products: EURUSD (all runs), XAUUSD (control). Date of the data: up to 2026-12-09.

Commands (inside `frontend_nextjs/`; `.env.local` gives the worker address and key; `E2E_LIVE_BASE_URL` turns off the web server):

```bash
../scripts/features/heavy_lock.sh env E2E_LIVE=1 E2E_LIVE_BASE_URL=http://localhost:3000 NODE_OPTIONS=--expose-gc \
  SCAN_COST_SYMBOLS=EURUSD SCAN_COST_DAYS=10,30 SCAN_COST_CHUNKS=15,30 SCAN_COST_SPAN=182 \
  npx playwright test e2e/live/formation-history-scan-cost.spec.ts
# peak live heap: SCAN_COST_TRACE_GC=1; one chunk size per process (the peak is per process)
# Chrome limit: SCAN_COST_HEAP=1 SCAN_COST_SCAN=0
# 182 days in one pass at the Chrome limit: NODE_OPTIONS="--expose-gc --max-old-space-size=3584" SCAN_COST_DAYS=182 SCAN_COST_CHUNKS=0
```

## Conditions
- All values below were measured under the heavy-run lock (`scripts/features/heavy_lock.sh`). Each output line has the 1-minute load average of the Mac (8 cores).
- The lock does not stop other load. The load average under the lock was 6 to 41. Processes outside the lock (system services, other sessions) made the load.
- The first runs were made without the lock at load average 15 to 17 (the coordinator found this). Their values are not used here. Only the out-of-memory result came from such a run; it was repeated under the lock with the Chrome heap limit.
- Use the CPU time, not the wall time. At load 6 to 12 the CPU time was 92 to 98 % of the wall time. At load 16 to 26 the CPU time of the same chunk run was 10 to 25 % higher. The cause is probably the efficiency cores of the Apple CPU (not measured). The values in the tables come from the runs with the lowest load.
- Memory does not depend on the load. Two runs of the same configuration gave the same peak within 1 % (20-day chunks: 954 and 945 MB; 30-day chunks: 1160 and 1164 MB).

## Results

### Candles (one product, 5 timeframes D1, H4, H1, M15, M5 in parallel, like the hook)
| Window | Requests | Data (JSON) | Wall time, warm | Wall time, first request |
|---|---|---|---|---|
| 10 days | 5 | 0.6 MB | — | 1.3–1.9 s |
| 30 days | 5 | 0.9 MB | 0.7–1.0 s | — |
| 182 days | 6 (M5: 2 pages) | 2.9–3.2 MB | 1.6–3.4 s | 2.9–4.1 s |

- 182 days, one timeframe after the other (warm, EURUSD): D1 0.09 s, H4 0.13 s, H1 0.23 s, M15 0.60 s, M5 2.2 s. M5 is 66 % of the data and 68 % of the time. M5 is used only as the lower timeframe of M15.
- 182 days plus lead: M5 41,500 bars, M15 13,800, H1 4,500, H4 1,800, D1 910 (D1 lead is 1100 days).
- The candle load is small compared to the compute (2 to 4 s against 40 s for 182 days).

### Compute: one pass (EURUSD)
| Window | CPU time | Peak live heap | Records (by timeframe) |
|---|---|---|---|
| 10 days | 2.8–3.3 s | 0.37 GB | 3 (H4 2, H1 1) |
| 30 days | 5.4–6.2 s | 1.0 GB | 8 (H4 4, H1 3, M15 1) |
| 60 days | 11.6–12.1 s | 2.0 GB | 25 (H4 4, H1 11, M15 10) |
| 182 days | — | out of memory at 3.53 GB | — |

- The Chromium heap limit is 3586 MB. With the same limit (`--max-old-space-size=3584`), the 182-day pass stopped: "JavaScript heap out of memory", live heap 3533 MB after the last Mark-Compact. With the Node default limit (about 4 GB) it also stopped.
- Thus the memory grows with the length of one pass: about 0.33 GB per 10 days. The context keeps memos (`WeakMap` keyed by `FormationContext`) and the trade ledger for the full pass. After the pass, the memory goes back: 30 days left 143 MB after a GC. The memory comes from the length of the data, not from the load.
- The CPU time also grows more than linearly (30 → 60 days: × 2.1).

### Compute: 182 days in chunks (one product)
| Chunk | Chunks | CPU time (EURUSD) | Peak live heap (EURUSD) | XAUUSD |
|---|---|---|---|---|
| 10 days | 19 | 82 s (load 22, only one run) | 0.85 GB | — |
| 15 days | 13 | 60 s | 0.87 GB | — |
| 20 days | 10 | 55–57 s | 0.95 GB | — |
| 30 days | 7 | 42.5–46 s | 1.16 GB | 37 s, 0.98 GB |
| 45 days | 5 | 42 s | 1.62 GB | — |

- Each chunk has a fixed cost (context, indicator series of the lead, scan at the chunk start) of about 3 s, plus about 0.12 s per day (linear fit of the table). Thus small chunks cost more CPU time. From 30 to 45 days the CPU time does not decrease, but the memory increases by 40 %.
- Records in 182 days (EURUSD, 30-day chunks): 120. Records that were still open at the end of their chunk: 0 to 4 per chunk, 15 in total.
- A record in the sync request is about 0.8 KB of JSON (60 days: 25 records, 19 KB). One chunk has fewer than 500 records (`CHUNK` of the hook), thus one sync request per chunk.

### Share of the timeframes (EURUSD, CPU time, input reduced to these timeframes)
| Input | 10 days | 30 days |
|---|---|---|
| D1 | 0.25 s | 0.28 s |
| D1 + H4 | 0.84 s | 0.89 s |
| D1 + H4 + H1 | 2.36 s | 2.16 s |
| all (with M15 and M5) | 2.8 s | 5.4 s |

- The scan of a product always calculates all timeframes together (`scanFormations` at each slice end). The cursor is per formation, not per timeframe. Thus a scan of only one timeframe is not possible without a new cursor model.
- M15 sets the slice step (`sliceEnds`: `HISTORY_DAYS` of the shortest loaded timeframe, M15 = 10 days). Without M15 the step is 40 days (H1). The step and not only the M15 analysis makes M15 expensive in long windows.
- D1 gave no record in 10, 30 and 60 days.

### Estimate: 20 products × 4 timeframes × 6 months
The 4 timeframes are not separate scans (see above). The estimate is for 20 products, all timeframes, 182 days, 30-day chunks, one Web Worker, on this Mac.

| Value | Estimate | From |
|---|---|---|
| Compute | 12–15 min | 37–46 s CPU per product × 20 |
| Candle load | 0.5–1.4 min (can overlap with the compute) | 1.6–4.1 s per product |
| Total time | about 13–17 min | compute plus candle load |
| Requests | about 265: 120 candle requests (6 per product), 140 sync requests (7 chunks per product), 4 reads (sets and records, before and after) | |
| Data | about 60 MB candle JSON, about 2 MB sync | 3 MB per product |
| Memory | peak live heap 1.0–1.2 GB in the scan worker; candles of one product about 3 MB JSON | Chrome limit 3.5 GB |
| Records | about 2,400 | 120 per product |

Confidence: medium. Only 2 products were measured. Products with more formations can cost more (XAUUSD cost 15 % less than EURUSD). A slower computer of a user can need 2 to 3 times the time.

## Findings for the design
1. **One pass over months is not possible in the browser.** 182 days exceed the Chrome heap limit. A backward scan must use chunks, each with a new `FormationContext`.
2. **A record that is open at the end of a backward chunk is never updated by the forward scan.** `rerun` needs the entry candle (`tradeStatus.ts:120`). The forward scan loads only `from − LOAD_DAYS[tf]` (M15: 20 days). Thus `recheck` returns `null`, and the record stays "open" with an old `checked_to`. The backward scan must bring such a record up to now itself (`recheck` with the candles of its timeframe up to now). 15 of 120 records needed this in the measurement.
3. **The same gap exists in the forward scan today, as a risk.** An M15 record that stays open longer than 20 days (H1: 80 days) is not updated any more. In the live history (2 sets, 24 records) no such record was found: the 3 open records were 2 to 7 days old, with a check lag of at most 2.7 days. Not changed in this step; see the plan, "Open after the plan".
4. **The leading sync packages of the hook would cause a gap error in a backward scan.** The hook sends the packages before the last one with `scanned_from = scanned_to = complete_to = from`. In a backward chunk, `from` is before the recorded range. With a backward gap check this is a gap. These packages must use the point where the chunk touches the recorded range (backward: the chunk end).
5. **`loadAll` stops at 100,000 bars (`MAX_CHART_BARS`).** M5 has about 6,200 bars per month (41,500 bars in 202 days). One load from the start of the range up to now is complete only for about 15 months, lead included.

## Recommendation (for phase 2)
| Point | Recommendation | Confidence | Evidence that would change it |
|---|---|---|---|
| Where | In the browser, in the existing Web Worker (`historyScan.worker.ts`), with the existing Web Lock per account. The worker (Python) only stores. | high | A port of the formation library to Python is not realistic. Node on the VPS would share the CPU with MT5 and the bots (40 s of full CPU per product). Change only if many users scan at the same time and want to close the tab. |
| Chunk | 30 days per chunk, from the newest to the oldest, each chunk with a new context. Each chunk is written at once (one sync per chunk). | high for chunks; medium for 30 days | A peak live heap above 2 GB for a 30-day chunk on another product, or a smaller memo that makes 45 days cheaper in CPU time. |
| Candles | One load per product from `range start − LOAD_DAYS[tf]` up to now (6 requests). The chunks take slices of it. Records that are open at the chunk end get `recheck` with the candles up to now before the sync. | medium | A range longer than about 12 months (M5 limit, finding 5): then load per chunk and add a separate load for the open records. |
| Order | First the forward scan as today (it keeps open records current), then the backward chunks. Between two chunks, check the abort signal. | high | — |
| Start | The backward scan starts only on the backtest page, with an explicit button and the estimate ("about N min"). The "Geçmiş" window of the chart page does not change. For one product it can start by itself (about 45 s). | medium | Halil wants an automatic start for all products. |
| Progress | "Product i of N · month j of M" with a bar, the remaining time from the measured time per chunk, a cancel button. After a cancel or a closed tab, the next start continues at the recorded `scanned_from` (each chunk is already stored). | high | — |
| Gap check (worker) | In `_upsert_cursor`, when `scanned_from < row.scanned_from`: reject with `CursorGapError` (409, `code: "gap"`, plus the recorded `scanned_from`) if `scanned_to < row.scanned_from`. Check with `scanned_to`, not `complete_to`: a chunk with missing candles is adjacent but partial (`partial_from` keeps the minimum, as today). The forward check stays as it is. API tests: adjacent, overlapping, gap (409), leading empty package at the chunk end. | high | — |
| Several formations | Backward window per product: from the range start to the latest `scanned_from` of the current formations. Formations with an older rule version get the forward scan first (`scanPlan`, as today). | medium | A set where the `scanned_from` of the formations differ by more than one chunk. |
| Limits | Range start at most 12 months back (finding 5). One Web Worker. Products: the selection of the tab (Favorites, one product, All). | medium | Measurement of 2 Web Workers at the same time (time and memory); a load per chunk for longer ranges. |

## Open points
- The compute was measured in Node, not in Chrome. The same V8 engine is used, but Chrome can be slower or faster. The heap limit of a dedicated Web Worker was not read; it is assumed to be the same as the main thread (3586 MB). Phase 2 should read the `ms` of the scan worker response in the real browser for one product.
- Only EURUSD and XAUUSD were measured, only 182 days back from 2026-12-09.
- The load of the Mac was not under control (6 to 41 under the lock).
- Finding 3 (forward scan, M15 record open longer than 20 days) is a risk only; no defect was seen in the live data.
- The cause of the memory growth in one pass (which memo) was not examined. A smaller memo would allow longer chunks; the gain from 30 to 45 days is small (CPU time the same).

## Decision and state (2026-12-09, phase 2a)
The coordinator accepted the recommendation without change. Phase 2a (engine and worker, no interface) is in the PR with catalog ID BKT-37: 30-day chunks from new to old, one candle load per product, `recheck` of open records up to now before each write, leading packets at the chunk end, worker gap check with `scanned_to` (409, `code: "gap"`, `scanned_from` in the detail). Still open:
- 2b: start control, estimate, progress display and cancel button (Halil approves the design first).
- Finding 3 (forward scan, M15 record open longer than 20 days) stays a risk; separate work.
- The chunked result was not compared with one pass over the same range on real candles (the one pass does not fit in the browser heap). Only a range up to about 60 days can be compared.
- Compute time in the real browser (Web Worker) is not measured yet.

Later state: 2b is done (PR 800) and check B11.2 measured the compute time in the browser. For finding 3, see the plan, "Open after the plan".

## Check B11.1 (2026-12-09, read only, heavy-run lock): chunks against one pass on live candles
Method: `chunked backward scan equals one pass` in `e2e/live/formation-history-scan-cost.spec.ts` (`SCAN_COST_COMPARE=60`). The same candles feed `runHistoryScan` once over the range (one pass) and `runBackwardScan` (chunks, fake sync that keeps the better record per key). Both end at the same `to`. Nothing was written to the worker.

| Product | Chunk | Chunks | One pass | Chunked | Same | Only one pass | Only chunked | Other state |
|---|---|---|---|---|---|---|---|---|
| EURUSD | 30 days | 2 | 25 | 25 | 25 | 0 | 0 | 0 |
| EURUSD | 20 days | 3 | 25 | 25 | 25 | 0 | 0 | 0 |
| XAUUSD | 30 days | 2 | 36 | 36 | 36 | 0 | 0 | 0 |

"Same" compares status, end time, result R and the two open flags. No difference was found for 60 days. Limit: 60 days is the longest range that fits in one pass; 182 days could not be compared.

## Check B11.2 (2026-12-09, real browser): time per chunk in the Web Worker
Method: the app on `localhost:3000` (Chromium of the app browser pane, DEMO account of the test account note), product EURUSD selected alone, date range from 2026-06-12. The scan started by itself after the forward scan (decision 1209-B9.1 = A). An XHR logger in the page recorded the end of each `sync` request; the time between two ends is the chunk time (scan in the Web Worker plus one write of about 0.1 s). The scan wrote formation history records of the DEMO account (normal use of the page, no order). Load average of the Mac during the run: 3.8 (1 minute) to 8.7 (5 minutes).

| Step | Time |
|---|---|
| Forward step (5 candle requests, nothing to scan) | 0.6 s |
| Candle load for the whole range (5 timeframes, 6 requests) | 3.3 s |
| Chunk 1 to 5 (30 days each) | 5.2 / 6.9 / 7.8 / 4.8 / 5.3 s (mean 6.0 s) |
| Chunk 6 (20.9 days) | 4.2 s |
| Whole backward scan of one product, 170 days | 38.2 s |
| Records written | 11 + 14 + 19 + 25 + 17 + 10 = 96 |

The strip estimated "about 40 seconds" at the start; the scan took 38 s. The mean chunk time in the browser (6.0 s) matches the Node measurement (6.3 s per chunk: 42–46 s over 7 chunks). The estimate constants stay (6.5 s per chunk, 3 s candle load per product). One product, one run: the spread between chunks (4.2 to 7.8 s) is large; with 20 products the total can differ more.

