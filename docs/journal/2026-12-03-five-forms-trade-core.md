---
date: 2026-12-03
author: Claude
type: decision
status: done
pr: []
features: [FRM-54, FRM-55, FRM-39]
areas: [frontend, worker]
---

# Five formations: shared trade core (1203-P1, step 2)

## Request
Plan 1203-P1 gives a trade status to OBO, LIB, CDT, 2618 and TDF, one formation in each later PR. This step adds the shared core. No formation calls the core in this PR. Thus the golden hashes do not change.

Decisions that apply (Halil, 2026-12-03): 1203-P1.1 a (new status `target`), P1.2 (fixed targets), P1.3 (ATR candle of the emergency stop), P1.4 = c and P1.5 = b (P1.13: full selection parity with `analyzeXabcd`, earlier bases frozen at the entry), P1.7 a (stop exception for CDT), design 1203-D1.1 to D1.3 ("Hedef", ✓, "gelmedi").

## Changes
- `tradeStatus.ts`: `fixed: { tp1, tp2? }` gives fixed price targets. A fixed target does not move, and the rule "a candle with a new extreme does not count a target" does not apply. Without `tp2` the trade has one target: the target closes the full position, the status is `target`, and `endIdx` is set. The stop does not move to the entry. These rules stay: stop and target in one candle is a stop; the stop works on a close; the emergency stop works on a wick; a target counts only on the profit side; with two fixed targets the stop moves to the entry after TP1.
- Stop exception (1203-P1.7): `stopException: { kind, params }` is data, so `recheck` can compute it again. `defineStopException(kind, rule)` binds the rule (the CDT module will bind CDT-15). In a live status an unknown kind throws an error. `rerun` returns `null` for an unknown kind, so a record from a newer client stays as it is and the scan of the product continues. The exception applies only to the close stop, not to the emergency stop.
- `TradeRun` holds `fixed` or `from`/`targets`, and `stopException`. `rerun(run, bars)` computes the status from a stored run. `recheck` uses it.
- `tradeApply.ts` `withTrade`: a run `{ entryIdx, fixed: true, entryBy, stopException? }` takes the targets from `input.tp1` and `input.tp2`. ATR of the emergency stop: entry on a close (`close`, OBO and TDF) uses the entry candle; entry on a touch (`touch`, CDT, LIB, 2618) uses the candle before. Without `tp1` there is no status (a trade without a target has no end). A trade with one target gets `trade.single`. Before the entry there is no run, so the formation sets `input.single`; the card then also says "Hedef".
- `history.ts`: `isEnded` counts `target` as ended. `resultR` with one target: stop −1, target (target − entry) / risk. `toRecord` writes `tp1` from the fixed target and `tp2 = null`. `HISTORY_FORMS` does not change; each formation PR adds its code.
- `tradeSelect.ts` (new): `tradeSearchOf(ctx, { form, points, compare, misses, measure })` is the selection of `analyzeXabcd` for any formation. The formation measures its bases (`measure`: today's bases and earlier bases). The helper applies `finishedBefore`, rule B (lazy: only for an entered candidate that would be shown), priority for a running trade (on a current base always, as in `analyzeXabcd`; on an earlier base only with the entry inside the history window; at the same entry candle the frozen points first, then the fewest misses, then the order of `compare`), the same-candle rule (1202-A3.2.3), the ghost rule, `recordShown`, `noteTrade` and `ledger.tradeAt`. `points` names the points of the trade identity. Points that move after the entry (CDT `H2`) must not be in this list (measurement journal, "Open"). `earlierBases` gives the bases of earlier candles in the window, youngest first, each one time. It always looks at the first candle in the window, so a base that started before the window and reaches into it is not lost when the formation gives only the times of change.
- `shownTrade.ts`: `pointsKey`, `recordShown`, `noteTrade` and `frozenOf` take the point names as an optional argument. The default is X, A, B, C, so the harmonics and AB=CD do not change.
- `tradeView.ts` (new) and `FormationTrade.tsx`: the card of a trade with one target, as in the approved design: label "Hedef", status row (open / target hit / stopped), target state ✓ or "gelmedi", two result boxes (stop −1, target = CRV). Texts for TP2, shares and breakeven do not show. Own hints for the CRV and the results, own texts for "CRV missing" and the HDL-02 note (they said "TP1").
- Geçmiş: result kind `target` ("hedef alındı", ✓). The candidate pill and the status chip use the same word.
- Worker: status `target` in `HistoryTradeModel` and in `is_ended`. The model validator now uses `is_ended` of the database module (one table).
- i18n: new keys in tr, en, de (`formation.trade.target`, `…status.target`, `…status.open.sub.single`, `…crv.single`, `…outcome.target`, `formation.hist.result.target`, hints).

## Not changed
- `analyzeXabcd` and `abcdChecks.ts`. The harmonic and AB=CD paths of `tradeStatusOf` and `withTrade` give the same values.
- The worker database schema (only the status list and the validator).

## Evidence
- Red before the change: the new specs failed (modules `tradeSelect` and `tradeView` did not exist; worker: 3 failed, 59 passed). After: 25 of 25 new frontend tests passed, worker history tests 62 of 62.
- Review (reviewer agent): 4 findings fixed with a red test first (priority window only for earlier bases, `compare` order for ties, first window candle in `earlierBases`, unknown stop exception in `rerun`), plus `input.single` before the entry and the two "TP1" texts.
- Mutation check: with the "new extreme" rule back on for fixed targets, or rule B removed, 6 tests failed.
- Golden and cost: on 818 scans (110 fixtures × 4 cuts × 2 trend settings, as the golden spec) the work counters of the harmonic, AB=CD and trend scans (`xabcdWork`, `abcdWork.full`, `trendWork.steps`) and the hash of the full scan result are equal on the base and on this branch (0 differences). The golden file does not change.

## Open
- The card of a trade with one target has no e2e test on the page yet, because no formation gives such a trade. The OBO PR adds it. The view model has a unit test.
- The per-formation target notes of the design (`trade.targetNote.*`) come with each formation PR.
- The CDT PR binds CDT-15 with `defineStopException`. The rule must be bound when the module loads, also in the record worker (`historyScan.worker.ts` loads `scan.ts`, which loads all checks).
- `measure` of each formation must freeze the entry and the points of an earlier base at the entry candle, as `evaluateFrozenD` does for the harmonics. The helper does not do this.
