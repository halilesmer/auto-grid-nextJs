---
date: 2026-12-04
author: Claude
type: fix
status: open
pr: [753]
features: [FRM-57, FRM-56, FRM-54, FRM-08, FRM-18]
areas: [frontend, tests]
---

# Rule B: earlier closes computed once for each series, not again in each scan (1204-A3.2)

## Request
The coordinator asked to remove the cost of the earlier searches of rule B (1122-A3.2) before TDF. With 2618 (PR 748) the page scan took 2.71 × the time before OBO. The brief proposed a walk forward along the series that keeps "the trade shown at this close" incrementally. Condition: no result changes; the golden hashes of all formations stay the same.

## Diagnosis
- In one scan, each earlier close is searched only one time. The context already keeps the result (`tradeAtOf`, `shownKeysOf`). Measured on the 2618 tree, M15 mock page, one scan: 2618 H1 made 300 searches at 300 different closes (closes 73 to 1380), OBO D1 made 141 searches at 141 closes. The number comes from the recursion of rule B (a search at close e asks for the closes of the entries in its window), and each of these closes is necessary.
- Thus a walk over each close costs more, not less: 2618 H1 has 1 307 closes in that range, and only 300 are necessary.
- The repeated work is between scans: the page makes a new `FormationContext` for each new candle (`scanRun.ts`, in the scan Web Worker), and all caches were keyed by the context (`WeakMap<FormationContext>`). Each scan computed all earlier closes again. main, M15 mock page: first scan 186 earlier searches (`tradeSelectWork.tradeAt`), one M15 candle later again 186.
- The coordinator accepted this diagnosis and the design below (2026-12-04).

## Approach
- `shownTrade.ts` keeps a memo for each series (`SeriesMemo`, at most 8 series, the most recent first). Key: the settings of the context (`FormationContext.settingsKey`), the search scope (form) and `${tf}|close`. Value: the `Shown` of that close.
- The first `shownKeysOf` of a new context compares its candles with each memo with the same settings. For each timeframe (W1 included) it finds the first candle that is different (time, open, high, low, close, `gapBefore`) or present in only one series. `limit` = the lowest close of these candles. The new context takes the entries with close < `limit`. A new candle, or a change of the candle that is not closed, makes the search compute only the tail. If the set of timeframes is different, the context takes nothing.
- Only the closes that `tradeAtOf` computes without zones go into the memo. The close of the search itself (with zones, `recordShown` after `shownAt`) does not. Thus a new context sees the same value that it computes without the memo. The search still writes its own close over a taken entry, as before.
- `history.ts` (`collectShown`) isolates its context (`isolateShown`): it does not read or write the memo. Reason: the trade ledger of the history needs the measurements of all earlier searches, and a taken close is not measured in that context.
- Counter for tests: `shownWork.computed` (closes that `tradeAtOf` computed) and `shownWork.reused` (closes taken from the memo). `clearShownMemo()` empties the memo (measurement and tests).

### Why the result stays the same
- An earlier close `e` uses only the candles with close ≤ `e` of all timeframes, without zones (`buildEnvWithoutZones`). The indicators are causal from the first candle (`sma`, Wilder RSI and ATR, range lookbacks), and the trend of a prefix is `prefixTrend`. Thus the same candles up to `e` and the same settings give the same `Shown`.
- Settings: `settingsKey` is a JSON string of the symbol and all options of the constructor, with the values in use (trend settings after `usableTrendSettings`, entry rule). A new option of the constructor goes into the key automatically. We selected this method and not "clear the memo when the settings object changes" because the scan reads no other settings: in `src/lib/formation/` there is no read of a store, of `localStorage` or of a user template (the only switch, `entryRuleOn`, goes into the context as `entryRule`). The e2e helper `ruleOff` is the same entry rule switch. Fib and ATR factors, emergency stop and volume rules are constants in the code (`params.ts`); a code change loads the module again and the memo starts empty.
- Risk that we examined: the tie order of `earlierIndexOf` (`seq`) depends on the queries in the context. The golden run takes the memo between the slices 1, 0.8, 0.6, 0.4 of the same fixture (they are prefixes of each other) and candle by candle: 60 078 closes came from the memo, 13 309 were computed, and no hash changed.

## Evidence
- Red at main, green after: `formation-shown-memo-lib.spec.ts` (FRM-57). main: first scan 186, next candle 186 (`expect(next.tradeAt) ≤ max(10, first / 20)` fails). This branch: next candle 0 earlier searches of OBO, LIB and CDT; for all formations (with AB=CD and the harmonics) 206 → 16 computed, 190 taken.
- Same result with and without the memo (FRM-57): the next candle scan, and five changed contexts after a scan with the default settings: trend setting (`ewoSource` `hl2`), entry rule off, other symbol with the same candles, other set of timeframes (no M15), and one changed H1 candle in the middle of the series. The first four take 0 entries. The last one takes only the closes before the changed candle. Each result is the same JSON as the same context without the memo.
- Golden (`formation-scan-golden-lib.spec.ts`, `KEY_MAX=75000 EVALUATED_MAX=6000`, 1 worker) and all `formation-*-lib.spec.ts` (oracle equivalence `formation-history-lib.spec.ts` included): 2 835 passed after the rebase on main with 2618 (`c771cdd1`), with 118 golden tests and no changed hash.
- Two tests were changed only to keep their measurement free of the memo: `formation-scan-share-lib.spec.ts` (FRM-18) counts candle views of two scans of the same series; the second scan took the closes of the first (7 249 views instead of 7 339). It now empties the memo before each scan. The FRM-57 tests empty it first, because other tests in the same process can scan the same series.
- `RULE_FILES` stay the same: `shownTrade.ts` uses `7 * DAY_SEC` for W1 and does not import `weekly.ts`. `Rule-Version: unchanged` for all eleven formations (shared files, golden the same).

## Measurement
Node scan of four pages (three real page times and the M15 mock page), page trend setting (`DEFAULT_TREND_SETTINGS`), 2 warm-up runs, best of 3, 1 worker, the trees interleaved in 3 rounds; the per-page minimum is added. Base = before OBO, cold. Modes:
- cold: memo empty before each run (first page load, each CI e2e test);
- next candle: scan at N − 1 (memo empty before), then the measured scan at N (the live page);
- same data: scan, then the measured scan of the same series.

After the 2618 merge (main `c771cdd1` with PR 748; this branch rebased on it). Load 2.3 to 3.9:

| Tree | cold | × base | next candle | × base | same data | × base |
|---|---|---|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 877 | 1.00 | 839 | 0.96 | 729 | 0.83 |
| main (`c771cdd1`, with 2618) | 2588 | 2.95 | 2482 | 2.83 | 2343 | 2.67 |
| This branch | 2463 | 2.81 | 1023 | 1.17 | 930 | 1.06 |

Per page (ms, pages 1 to 3 and the M15 mock page): main next candle 608 / 620 / 617 / 637, this branch next candle 258 / 253 / 257 / 255; main cold 708 / 616 / 590 / 674, this branch cold 621 / 594 / 602 / 646.

Target of the coordinator: main with 2618 ≤ 2 × base, ideally near 1.50 ×. Met for the live page (next candle 1.17 ×, same data 1.06 ×). Not met for the cold scan (2.81 ×; the difference to main is in the noise of the cold runs, this change does not act on it).

Growth (M15 mock series cut to 1/4, 1/2 and the full length, best of 4 runs in 3 rounds, ms):

| Tree | cold 1/4 | 1/2 | full | full ÷ 1/2 | next candle 1/4 | 1/2 | full | full ÷ 1/2 |
|---|---|---|---|---|---|---|---|---|
| Before OBO | 62 | 125 | 200 | 1.6 | 56 | 128 | 224 | 1.75 |
| main (with 2618) | 106 | 278 | 649 | 2.3 | 100 | 276 | 676 | 2.45 |
| This branch | 108 | 268 | 641 | 2.4 | 64 | 151 | 256 | 1.7 |

The same measurement before the 2618 merge (2618 as the local tree `dc764771`) gave the same picture: 2618 next candle 2.80 × → 1.14 ×, cold 2.96 × → 2.91 ×; main without 2618 next candle 1.44 × → 1.14 ×. The scripts and logs are in the shared notes of the session (`1204-A3.2-olcum/`).

## Limits
- **This change does not decrease the cold scan** (first page load, each CI e2e test, change of symbol or settings to a series that is not in the memo). The cold cost is in the `measure` work of each formation (2618: about 600 ms of its 840 ms on the M15 mock page; profile in the shared notes, 1204-A2). The coordinator handles it separately before TDF.
- The memo holds the candles of at most 8 series (the arrays of the contexts) and their `Shown` entries.
- A context that searched before `isolateShown` keeps its taken entries; `history.ts` isolates before its first search.

## Open
- Cold scan cost of 2618 and TDF: per formation, before TDF (coordinator).
