---
date: 2026-12-03
author: Claude
type: decision
status: open
pr: []
features: [FRM-54, FRM-55, FRM-39, FRM-10]
areas: [frontend]
---

# OBO on the shared trade core (1203-P1, step 3)

## Request
Plan 1203-P1 gives OBO, LIB, CDT, 2618 and TDF a trade status, one formation in each PR. OBO is the first. The shared core (PR 737) has no caller until now. After this PR an OBO trade has an entry candle and a status. A trade that has ended leaves the current list and enters the record (Geçmiş). The later formations copy this PR.

Decisions that apply (Halil, 2026-12-03): 1203-P1.1 a (status `target`), P1.2 (fixed target), P1.3 (ATR of the entry candle for an entry on a close), P1.4 = c and P1.5 = b (P1.13), design 1203-D1.1 to D1.3.

## Changes
- `oboChecks.ts` `evaluate`: the trade has `entryIdx = brk` (the break candle), the stop is the tip of the right shoulder, the one fixed target is neckline − h (no TP2). The run is `{ entryIdx: brk, fixed: true, entryBy: 'close' }`; `withTrade` computes `trade.status` with `tradeStatusOf`. The emergency stop (Not-SL) uses the ATR of the break candle from the entry on (before: the last candle). Before the entry `input.single` makes the card say "Hedef".
- `analyzeObo` selects with `tradeSearchOf` (full parity with `analyzeXabcd`, P1.4 c). `measure` gives the bases of the last candle and the earlier bases of the history window. Order among the bases of the last candle is as before: fewest broken form rules, then a finished right shoulder, then the youngest.
- Earlier bases (P1.5 b): `basesOf` runs on the candles up to each time at which a fractal becomes final (fractal candle + neighbors), on both sides. A base found this way is measured only when its neckline break exists before the last candle. All its points and its entry stay fixed from the break on (LS, N1, K, N2 and RS lie before the break, the break candle is the first close beyond the neckline). So no extra freezing is needed, unlike the harmonics (`evaluateFrozenD`).
- Shared core, two additions in `tradeSelect.ts`: `finalize` (optional; `measure` may return light candidates, the shown one is replaced by the full one before `recordShown`) and `earlierIndexOf` (an index of earlier bases for each context that computes only the new change candles; `earlierBases` stays for the synthetic test and as a reference). OBO uses both: bases that are not shown cost only points, entry, stop, target and status.
- Identity of a trade: side, entry candle, entry and the points `LS`, `N1`, `K`, `N2`, `RS` (`OBO_IDENTITY`). `B` is not in it: it is missing while the break is held (`pointHeld`).
- `HISTORY_FORMS` contains OBO. `RULE_VERSION.OBO` 2 → 3, `tradeSelect.ts` is in the file list of OBO.
- Card (`FormationTrade.tsx`, `tradeView.ts`): the view for one target gets the note `formation.trade.targetNote.obo` ("neckline − head-to-shoulder height") under the target value, tr/en/de. Each later formation adds its own note to `TARGET_NOTE`.

## Evidence
- Red at `main` before the change: the OBO cases of `formation-ended-trade-drop-lib.spec.ts` (stop and target, sell and buy, one real EURUSD H1 series) and the OBO counter of `formation-history-lib.spec.ts`.
- `formation-history-lib.spec.ts`: the oracle (`scanFormations` at every close) and `shownTrades` give the same OBO set on the synthetic series, the OBO fixtures and the real series.
- Real data: the only valid OBO trade on the real candles is EURUSD H1 (sell, entry candle 171, target in candle 193). A stop on real candles exists in the same series (entry 216, stop 221), but its verdict is invalid.

## Behavior change in an existing test
`obo-gone-h4-01` (`formation-obo-lib.spec.ts`): the file has a running buy trade (entry 1766980800, invalid verdict) while a valid sell trade enters in the last candle. The shared selection gives priority to the running trade (1121-A1.3), so `analyzeObo` no longer shows the sell trade there; rule B hides it afterwards. The two rows now give their points to `checkOboCandidate` and check the verdict rules as before.

## Golden
818 scan keys (110 fixtures × 4 cuts × 2 trend settings), compared before and after with the full result of each scan:
- Hits of other formations: 0 differences. In the page and walk runs the hash differs only by the OBO hits (without them it is equal).
- OBO, class (a), 514 keys: only `trade.status`, `entryIdx`, `single` and `emergencyStop` are new or changed (ATR of the break candle).
- Class (b), 302 keys, by cause: 44 an ended trade left the list (`finishedBefore`); 54 a trade that was not shown at its entry close is hidden (rule B), 2 of them without any other candidate (below); 202 a running trade on an earlier base keeps the place (priority for the running trade, 1121-A1.3). The last class is the expected effect of P1.4 c (the measurement journal: a running trade is replaced in 57 % of the cases). It is a new class in the golden list; Halil accepted P1.4 c with it.
- Two hits left the result: `fib-retrace-h4-01@1` and `@1#default` (the same fixture, two trend settings). OBO entered in candle 69, the trade runs (status open, last candle 77, verdict invalid). The search did not show it at its entry close, so rule B hides it, and the fixture has no other OBO candidate. Before, the card showed this trade.

## Scan cost (accepted: Halil, 2026-12-03, 1203-P1.14 = 1)
Same machine, nested A/B runs:
- Page scan (four time frames, mock candles, 3 products, runs 2 and 3 of each product): 380 → 525 ms (+39 %); the first scan of a product 612 → 788 ms. First measurement before the trend run: 390 → 565 ms (+45 %).
- Fixture scans (110 fixtures × 4 cuts): 8.2 → 10.2 s (+25 %).
- Work of one page scan: 171 searches, 167 of them `tradeAt` (rule B for each running trade of an earlier base), 6 454 light candidates, 3 232 base sets for the earlier-base index. Full measurements: 171 (before: about 10).
Cause: the earlier bases and rule B. Without the earlier-base search the cost is +3 %.
Tried, kept: light candidates for bases that are not shown (`lightOf`, the full candidate only for the shown one, `finalize` in `tradeSearchOf`); one index of earlier bases for each context (`earlierIndexOf`: `earlierBases` re-ran every candle of the window at each search, 2.1× the cost); a run of the trend for each series (`trendDirAt` with `TrendRun`: `formationTrendDir` builds the whole trend again for each candle, OBO-01 was half the cost of a measurement and doubled the trend candles of a page scan, 120 000 → 255 000; now 120 000 to 128 000, limit 200 000 in the golden spec); shared form states (`formStates`) so that `misses` of a light candidate counts the same states as the full one.
Tried, rejected: a cache of `tradeAt` over several scans (the page builds a new context for each scan, `scanRun.ts`). Prototype with a key of symbol, trend settings, time frame, close and a digest of all loaded candles up to the close: the second and the third scan 550 → 450 ms (+15 to 25 % over 390), the first scan unchanged. It does not reach the 10 % limit and needs rules for invalidation (a gap filled in, other time frames, settings, rule version and code, memory limit).
Note for the next formations (LIB, CDT, 2618, TDF): measure the whole page scan against the base before OBO (about 390 ms for the mock page scan above). If the total grows to more than 2×, write to the coordinator.

## Open
- The page scan cost above (accepted).
