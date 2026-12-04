---
date: 2026-12-04
author: Claude
type: fix
status: open
pr: [749]
features: [FRM-56, FRM-54, FRM-08]
areas: [frontend, tests]
---

# Shared trade core: repeated work removed from the formation scan (1204-A2.5)

## Request
Plan 1203-P1 connects OBO, LIB, CDT, 2618 and TDF to the shared trade core (`tradeSelect.ts`, `shownTrade.ts`). After OBO, LIB and CDT the page scan took about two times as long as before OBO. The 2618 branch (PR 748) made it about five times as long, and about 25 e2e tests timed out in CI. The coordinator ordered one speed PR before 2618 (1204-A1.2 = A, 1204-A2.5). Condition: no result changes; the golden hashes of all formations stay the same.

## Root cause
- Rule B (1122-A3.2) calls the search again at the close of each earlier entry (`tradeAt`). On the four measured pages one scan makes 768 searches for OBO, LIB and CDT together; 704 of them are such earlier searches.
- Each search asked `earlierIndexOf` for the earlier bases in the history window and did all the work for each base again:
  - The index query looked at every base that the index ever saw (1.17 M entries on four pages).
  - Each earlier candidate got a ledger note (`noteTrade`: `tradeKey`, `pointsKey`, a string id) and an entry in the ghost table (`tradeKey`, `pointsKey`, a copied array). 84 % of these candidates had a trade that ended long before. The page scan never reads the ledger.
  - The formations built their indexes with a full pass over each prefix of the series at each change candle: OBO `peaksOf` and `innerExtreme` read all fractals of the series, LIB `endsOf` read all candles after P2, `pivotsSweep` and `pairsSweep` copied and sorted all live pivots.
  - CDT measures today's pairs in full in each search. `formationTrendDir` (CDT-06) built the trend again for each new view, because its memo is per view object.
- The cost grew faster than the number of candles (searches × bases).

## Measurement setup (use it from now on)
Measure the cost always with the page trend setting (`DEFAULT_TREND_SETTINGS`) and the M15 page of the mock worker, never only with the golden fixtures. The golden scan uses `fixtureTrend` (no split of the long leg). With `fixtureTrend` main looked like 1.7 × the base; with the page setting it is 2.04 ×. Plan decision P1.14 used the wrong number.

Tool: Node scan of four pages (three real page times and the M15 mock page), 2 warm-up runs, best of 3, 1 worker, four trees run one after the other in 3 rounds; the per-page minimum is added. The scripts are in the shared notes of the session (`1204-A2-olcum/`), not in the repository.

| Tree | Page 1 | Page 2 | Page 3 | M15 page | Total | × base |
|---|---|---|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 210 | 235 | 215 | 233 | 893 ms | 1.00 |
| main (`2e02f5b7`) | 438 | 458 | 443 | 487 | 1826 ms | 2.04 |
| This branch | 335 | 334 | 302 | 358 | 1329 ms | 1.49 |
| 2618 (`e92bce73`) rebased on this branch, local only | 970 | 1012 | 989 | 1078 | 4049 ms | 4.53 |

Target of the coordinator: main ≤ 1.5 × base (met: 1.49), 2618 ≤ 2 × base (not met: 4.53; before this PR about 4450 ms on main).

Growth (the same M15 mock series cut to 1/4, 1/2 and the full length, full scan, best of 4 runs in two rounds; candles D1/H4/H1/M15 275/262/349/434, 550/514/709/722, 1100/1030/1381/1394):

| Tree | 1/4 | 1/2 | Full | Full ÷ 1/2 |
|---|---|---|---|---|
| Before OBO | 88 ms | 136 ms | 218 ms | 1.6 |
| main | 111 ms | 222 ms | 458 ms | 2.1 |
| This branch | 105 ms | 205 ms | 355 ms | 1.7 |
| 2618 rebased | 139 ms | 436 ms | 942 ms | 2.2 |

The noise on the Mac was high (load 5 to 6 from other programs). Single runs varied up to 2 ×; only the minimum of interleaved runs is in the tables.

## Approach
All changes give the same output in the same order. Each one is a change of the algorithm, not of a rule.
- `earlierIndexOf` (`tradeSelect.ts`): all spans in one array sorted by start. A query finds the spans with start ≤ last − 1 with a binary search. It reads closed spans only while start > first − (longest closed span), and the open spans from a separate set. The order of the output stays: youngest first, on a tie the base that the index saw first (`seq`). The build loop uses stamp fields on the bases instead of a new set for each step.
- Ledger (`shownTrade.ts`): `deferNotes` keeps the measured lists and notes them when somebody reads `ledger.trades`, in the same order as before (`noteTrade` reads `trades` first, so a direct note comes after the deferred ones). After the first read the ledger notes at once again: `history.ts` walks `ledger.trades` with a live iterator and computes earlier closes in the loop (`tradeAt`); the old code added their new trades to the map during the loop, and the loop saw them. The first version of this PR kept deferring after the read and lost these trades in that pass (found in review; test "Defter okunduktan sonra …" in `formation-trade-select-lib.spec.ts` is red with that version and green at main and with the fix). At most 256 deferred lists for each ledger; then they are noted at once (the lists hold candles and environments).
- Ghost rule (`tradeSelect.ts`): the table of ended trades is built only when the rule is asked. It is grouped by entry candle; side and entry (as a string, as in `tradeKey`) select the same trades as the `tradeKey` string did. `pointsKey` is built only for these.
- OBO: `recentPeaksOf` gives the last `maxPeaks` points of `peaksOf` from the end (same merge of adjacent fractals, first on a tie). `innerExtreme` finds its range with a binary search. `fractalIndexView` gives the cached fractal list without a copy (and finds the end of a shorter view with a binary search). The index holds only bases with N1, N2 and RS: without them there is never a neck break, so `lightOf` returns `null` for an earlier base. A neck-break search without a break remembers how far it read (`noBreakTo`).
- LIB: the index holds only bases with P3 (without P3 no touch, so `null`). `endsAt` gives the running extremes after P2 once for each series. A fractal is finished only when its right neighbors exist; after that `probeFractal` reads the same candles, so the result is kept.
- CDT: CDT-06 reads the trend direction from `trendDirAt` (one `TrendRun` for each series), as LIB and OBO do. `trendDirAt.ts` is now in `RULE_FILES` of CDT and 2618.
- `pivotsSweep` (lib.ts) and `pairsSweep` (cdtBase.ts): the live spans stay sorted by (pivot candle, order of start). Live after candle k: start ≤ k and not end ≤ k; that is the same set as before.
- TDF: `recentPeaks` uses `recentPeaksOf`.

Tried and removed: a memo of `formationTrendDir` across views of the same series (`trdFormation.ts`). It gave no measurable gain, because H2 moves and the requested candles rarely repeat. A larger `MAX_RUNS` in `reasons.ts` did not change the trend steps either.

Not done, because the result could change: reuse of an ended light candidate of LIB or CDT across views (like the `done` memo of OBO). The light LIB candidate reads the pivots of the trend of the current view, and pivots can come and go later (spans), so equality is not proven.

## Evidence
- Red at main, green after: `formation-scan-work-lib.spec.ts` (FRM-56). M15 mock page with the page trend: main `indexed` 298 925 for `listed` 99 007 (3.0 ×, limit 2 ×). This branch: `indexed` 53 155 for `listed` 47 369 (1.1 ×). `listed` is smaller too, because the OBO and LIB indexes no longer hold bases that can never trade.
- Golden (`formation-scan-golden-lib.spec.ts`, 818 keys, both trend settings) unchanged, and all 2 819 tests of `formation-*-lib.spec.ts` pass after the last change (oracle equivalence `formation-history-lib.spec.ts`, ended-trade drop, record, trade select, rule files, trend run).
- On four pages the number of earlier candidates that the formations return (`tradeSelectWork.earlier`) is 88 351 before and after: the filters in the indexes drop only bases that never gave a candidate.
- `Rule-Version: unchanged` for all eleven formations (shared files); `scripts/features/rule-version-check.mjs` passes because no golden hash changed.

## 2618 after this PR (decision of the coordinator)
In the rebased 2618 tree the shared core is small: `shownAt` 56 ms self time. 2618 itself makes 2 314 searches and returns 705 673 earlier candidates on four pages (OBO, LIB and CDT together: 768 and 88 351). The top self times are garbage collection (about 2.5 s with the profiler), `f2618Checks` `measure` (694 ms), `lightOf` (295 ms) and the trade status that `lightOf` computes again for each earlier candidate (`tradeStatusOf`, `statusOf`, `status`: about 340 ms). The remaining work is in the 2618 measurement, not in the shared core.

## Open
- 2618: decision of the coordinator (target 2 × not met).
- TDF uses the shared core in a later PR; measure it with the page setting before the merge.
