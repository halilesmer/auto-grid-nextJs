# FRZ scan cache (1130-A1.3)

Date: 2026-11-30. Follow-up of `2026-11-29-abcd-entry-rule.md` (section "Cost", decision 8).

## Problem
The AB=CD entry rule built 19 to 21 zone environments at the RSI path entry candle. `analyzeFrz` is called for many views of one series (each view `view(tf, t)` is the front part of the full series). Each call found all fractals again and scanned forward from each fractal.

## Change (`frz.ts`, `frzChecks.ts`; results equal, only speed changes)
1. `scanZone` keeps a cache. Key: the object of candle `from` (WeakMap, so the entry goes away with the series), then side, wick end, top and bottom (number compare). The entry holds the scan up to `k`: first break, back break and the indices of wick breaches. A view with `n` candles reads only what is before `n` (the `asOf` cut is `bars.length`); if `k < n`, it scans on. A shorter view reads from the history and changes nothing.
2. `fractalIndices` keeps a cache. Key: the first candle object of the series (WeakMap) and the side. Whether candle `i` is a fractal depends only on candles `i-N` to `i+N`, so the list stays true for each longer view. A longer view tests only the new candles; a shorter view returns the front part.
3. Both caches are invalid when the candle objects at the check points (`from` or the first candle, and the last used index) are not the same objects as before (new context, new `gapBefore`). Then the entry starts again. Candles are never changed.
4. `countTests`: `counterAfter` uses bisection when the counter list is ascending (checked once per call), and the full pass as before when it is not (`formation-scan-speed-lib.spec.ts` tests unsorted lists).
5. `analyzeFrz`, reversed zones: the choice (break without back break, sort, limit) now uses only the scan. Tests and retests (`makeGroup`) run only for the chosen zones, not for each fractal.

Not changed: `abcdChecks.ts`, the drawing, `formation-scan-golden.json` (0 lines of diff).

## Measurement
Node, three page runs of `formation-scan-golden-lib.spec.ts` (USOUSD 16:21, EURUSD 05:00, EURUSD 14:00), warm (rounds 2 to 5 of 5). Before and after ran one after the other in the same session (files swapped with `git show HEAD:`), hashes equal in all runs. Machine load (1 minute average) 4.4 to 4.9, with other sessions running, so the numbers are higher than the table of the entry rule journal (load 3 to 6, 343 to 393 ms).

| Run | before (ms, 3 pages) | after (ms, 3 pages) |
|---|---|---|
| pair 1 | 580–796 | 429–494 |
| pair 2 | 582–701 | 437–611 (warm: 437–594) |

Mean of the warm rounds: before about 630 ms, after about 480 ms per page (about 150 ms less, 24 %). This is more than the 115 ms the entry rule added. The absolute old range 343 to 393 ms is not reached on this machine load; the gain is measured as a pair. The cache alone (first prototype, only `scanZone`) gave 5 to 8 %; most of the gain is from points 2 and 5.

## Evidence
- `formation-scan-golden-lib.spec.ts` passes with the unchanged golden file; the five specs of "Rule for the next change" of the entry rule journal pass (346 tests).

## Do candle objects change in place? (checked, coordinator question)
No code changes a candle object that reaches `FormationContext`.
- The page search runs in a Web Worker: `useFormationScan.ts:128` and `:142` send the request with `postMessage`, which copies the candles. Each search gets new objects, so the caches work inside one search only (and a Worker that lives long holds nothing, see below).
- The main thread path (`FormationScanRunner.tsx:103`, `scanRun.ts:26`) builds a new context per search from freshly loaded candles (`loadAll` in `useMarketRates.ts`, new objects from `barsOf`).
- Live update: `subscribeTick` (`useMarketRates.ts:284`) is a 60 second timer for a tail reload, not a price tick. `mergeTail` (`candles.ts:184` to `:190`) puts new objects in place of the tail, including the running candle; it does not write into an old one.
- The only in-place writes on candles near this code are `calendarBars.ts:53` to `:56` (the `cur` object was created in `groupDaily` line 58 of the same call, before any context sees it) and `chart-workspace/indicators.ts:259` and the backtest brokers (own copies, they never reach `FormationContext`).
- Guard anyway: both caches compare the candle object at the check points (`from` or first candle, and the last used index) with the object they saw. A replaced running candle is a new object, so the entry starts again. New test `formation-frz-scan-cache-lib.spec.ts` (@FRM-08): cache equals the plain calculation for view lengths in any order (both sides), and a replaced last candle with other values gives the plain result.

## Memory
Both caches are `WeakMap`s keyed by a candle object (`frz.ts:69` `fractalCache`, `frz.ts:195` `scanCache`). An entry is freed when the series is freed, so a page that stays open does not grow. Inside one series the list per anchor candle is short (one entry per distinct zone rectangle); the scan history per entry is the list of wick breach indices.
