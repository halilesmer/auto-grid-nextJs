---
date: 2026-12-16
author: Claude
type: fix
status: closed
pr: []
features: [FRM-31]
areas: [frontend, tests]
---

# The live candle stays when the tail refresh comes after the start of the next candle

## Request
Item 1214-A14.1 of the coordinator "Trend devamı açıkları (1215-A14)": the test `chart-running-candle-gap.spec.ts:68` (FRM-31) fails at random. Open item of `2026-12-15-tdf-flag-drawing-texts`.

## Symptom
After `page.clock.fastForward('03:00')` the attribute `data-last-bar` of the chart stays at `latest - H` (1795010400) and does not go to `latest + H` (1795017600). The 7 s poll times out.

## Root cause
1. `fastForward('03:00')` also fires the 60 s timer of `useMarketRates` (`REFRESH_MS`). The timer loads the tail of the candles again (`refreshTail`).
2. The worker answers with `live_from = latest`: it still reports the candle of the previous hour as running. The mock worker always does this. The real worker does this until MT5 has the first tick of the new hour (and for the 30 s cache).
3. On a formation timeframe, `OneChart` removes the candle at `live_from` from the series. So the last closed candle of the new data is `latest - H`.
4. If the answer comes after the stream wrote the live candle of the next hour (`latest + H`), the data effect of `ChartCore` calls `setData` and sets `lastBar` to `latest - H`. The live effect then calls `liveBar(latest - H, now = latest + H + ...)`. That is two periods after the last bar, so `liveBar` returns null. All next prices also give null. The chart loses the live candle and the candle `latest` until the worker knows the new hour.
5. If the answer comes before the stream price, the test passes. Under load the request comes later, so the failure is more frequent.

This is a real defect in the product, not only in the test.

## Evidence
- Deterministic reproduction (old code, own port, `--trace=on`): the test held the tail request until the stream wrote `latest + H`, then released it. Result: `Received: "1795010400:1.0058999999999998"`, and five more prices did not change it.
- The new test `Saat dönümünden sonra gelen kuyruk yenilemesi canlı mumu silmez` does these steps. It failed 40 of 40 times with the old code.

## Fix
`ChartCore.tsx`: the live effect keeps the candles that the live price wrote after the last candle of the data (`streamTail`: view key, candles, and the data they stand on). When new data comes, it keeps the candles that are after the last candle of the new data, writes them again after `setData`, and `liveBar` continues from the last of them. When the server knows the new candles (the last candle of the data is at or after them), the candles of the server are used. A change of the view (symbol, timeframe) starts again without them. `data-last-bar` in the data effect now shows the last closed candle of the data, and the live effect sets it again.

## Runs (same spec file, own port, `--repeat-each=20 --retries=0`, alternating, load average 15 to 23)

| Run | After the fix (4 tests, port 3094) | Before the fix (3 old tests, port 3093) |
|---|---|---|
| 1 | 80 passed | 2 failed (`:68`, root cause), 58 passed |
| 2 | 80 passed | 4 failed (`:68`, root cause), 56 passed |
| 3 | 80 passed | 3 failed (`:68` root cause 1, `:68` and `:36` scan timeout 2), 57 passed |

`:68` after the fix: 60 of 60 passed. Before the fix: 52 of 60 passed (7 with the root cause, 1 with a scan timeout under load).

An earlier series before the fix (load 51 / 190 / 95) had 11 of 60 failures at `:68`: 6 with the root cause and 5 with `data-scan-ms=""` after 7 s. The scan timeouts come from very high load, not from this defect. They did not occur after the fix in the runs above.

## Changes
- `frontend_nextjs/src/components/analysis/chart/ChartCore.tsx`: `streamTail` instead of `lastBar`.
- `frontend_nextjs/e2e/mocked/chart-running-candle-gap.spec.ts`: new test (holds the tail request until after the start of the next candle). The three old tests are not changed.
- `docs/features/features.yaml` FRM-31: description and test line.

## Precheck: UI-07 failure under load
The first precheck failed at `tooltips.spec.ts:323` (UI-07, project `mocked-scan`): no tooltip after the click on (i), also on the retry. The precheck waited 6429 s for the lock; other sessions ran heavy jobs.
- The dashboard does not import `ChartCore` (no chart component on the page), so this change cannot touch the test.
- The test alone, `--repeat-each=10 --retries=0`, at load average 110: 1 failed, 9 passed on this branch.
- Then alternating, 3 × 10 per side, load average 14 to 38: branch base (`HEAD` with the old `ChartCore.tsx`) 30 of 30 passed, this branch 30 of 30 passed.
So the failure comes from the load, not from this change. Not fixed here.

## Open
None for this item. The open item in `2026-12-15-tdf-flag-drawing-texts` is closed by this entry.
