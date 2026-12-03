---
date: 2026-12-02
author: Claude
type: feature
status: done
pr: []
features: [FRM-54]
areas: [frontend]
---

# Formation history: from the scan to the record (1202-A3, PR 3)

## Request
Halil, 2026-12-02: trades with met required rules are stored in the worker and the "Geçmiş" window reads them. PR 3 connects the scan to the record. Scope: library only. No sync hook, store, write to the worker or UI (PR 4). Decisions (Halil: "devam"): first delivery is AB=CD and five harmonics (1202-A3.16); "valid" means the verdict of the candidate shown at the entry close (1202-A3.17); only entered trades (1202-A3.18); a new rule version re-checks old records one by one and scans the last 10 days (1202-A3.19).

## Solution
| File | Change |
|---|---|
| `lib/formation/shownTrade.ts` | `Shown.verdict` (verdict shown at that close; `null` when the search only computed the trade). Trade ledger per context and formation code (`tradeLedgerOf`, `noteTrade`): every entered trade a search measures, with timeframe, entry and end time. The search never reads it, so analyzer results stay the same. |
| `lib/formation/xabcd.ts`, `abcdChecks.ts` | Write measured candidates into the ledger. AB=CD keeps the triple (`tripleOf`) and offers `abcdFullAt` (full measurement with zones at a later close). In the full run `recordShown` stores the verdict of the full candidate. |
| `lib/formation/tradeStatus.ts` | `tradeStatusOf` keeps its inputs (`TradeRun`) for `runOf(status)`. |
| `lib/formation/history.ts` | `shownTrades`, `historyTrades`, `recheck`, `isEnded`, `toRecord`, `resultR`. One `scanFormations` run per `HISTORY_DAYS` of the shortest timeframe, not one per close. |
| `e2e/mocked/formation-history-lib.spec.ts` | `@FRM-54`: equivalence, history = oracle, incremental = one shot, `recheck` = full analysis, `isEnded` table. |

Ended decision uses the existing functions only (`finishedBefore`, `abcdFinishedBefore` → `reentryWindowOpen`). `recheck` repeats the AB=CD re-entry test with `reentryWindowOpen` on the bars it is given (the engulf zones come from `wideRange(bars)`, same values as the view).

## Measured
- Equivalence (the slow oracle calls `scanFormations` at every close and collects entered trades whose entry candle is the last one): identical set, identical verdict. 110 golden fixtures: 2281 trades (177 valid), XAUUSD H4+H1+M15 in one context: 24, real EURUSD H1/H4 and XAUUSD M15: 29. Oracle 125 s, ledger path 4.7 s.
- 1202-A3.17: the verdict from `tradeAt` (harmonics: computed without zones) equals the verdict of the search with zones in every trade; for AB=CD the full measurement with zones (`abcdFullAt`) equals the search. No difference found, so no zoned scan is needed at the entry close.
- Ledger cost: counters inside the scan, 3 runs over all fixtures, 87 s: ledger 1.5 s, `runOf` 0.6 s = 2.4 % (an upper bound, the counters cost time too). Wall-clock A/B was noisy (±5 %).
- Golden hashes: 118/118 unchanged, so the commit message carries `Rule-Version: unchanged <FORM>` for all formations.

## Open
- CYP: none of the 110 fixtures has a valid Cypher. The test adds a synthetic Cypher (and its mirror) with a valid entered trade. Real-candle coverage: closed on 2026-12-03, see the entry below.
- Not covered by a test: `reentry_open` on a real AB=CD after TP2 (needs a series like crb-form-h4-01; the rule itself is tested in `formation-ended-trade-drop-lib.spec.ts`).
- `partial` is a parameter of `toRecord`; the sync hook (PR 4) decides it from missing candles.

## 2026-12-03: Cypher on real candles (1202-A3, open item closed)
- Search: all 110 fixtures in `e2e/fixtures/formation`, with the fixture trend and with `DEFAULT_TREND_SETTINGS`, with and without a D1 series. Without D1, CYP-02 cannot be measured, so a Cypher is never valid. No fixture has a real D1 series.
- With a D1 built from the real H4 candles of the fixture (UTC days, the last incomplete day dropped), exactly one valid entered Cypher exists: `cyp-buy-h4-01` (EURUSD H4), buy, entry 1765915200 at 1.17405376, stopped by a close at 1765958400, result −1 R.
- `bat-sell-h4-01` has 258 Cypher hits, all `invalid`. The earlier hint of a buy at 180.41 was not valid in any context tried.
- Test: `formation-history-lib.spec.ts`, tag `@FRM-54`. It checks ledger → `historyTrades` → `toRecord` → `recheck` on this series: fields, `rule_version`, `isEnded`, and an empty window after the end. Only a test and this note changed; no rule code.
- Limit: the D1 is derived from H4, not fetched. A Cypher on a real, separate D1 series is still not covered.
