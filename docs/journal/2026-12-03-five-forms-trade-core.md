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
- Stop exception (1203-P1.7): `stopException: { kind, params }` is data, so `recheck` can compute it again. `defineStopException(kind, rule)` binds the rule (the CDT module will bind CDT-15). An unknown kind throws an error. The exception applies only to the close stop, not to the emergency stop.
- `TradeRun` holds `fixed` or `from`/`targets`, and `stopException`. `rerun(run, bars)` computes the status from a stored run. `recheck` uses it.
- `tradeApply.ts` `withTrade`: a run `{ entryIdx, fixed: true, entryBy, stopException? }` takes the targets from `input.tp1` and `input.tp2`. ATR of the emergency stop: entry on a close (`close`, OBO and TDF) uses the entry candle; entry on a touch (`touch`, CDT, LIB, 2618) uses the candle before. Without `tp1` there is no status (a trade without a target has no end). A trade with one target gets `trade.single`.
- `history.ts`: `isEnded` counts `target` as ended. `resultR` with one target: stop −1, target (target − entry) / risk. `toRecord` writes `tp1` from the fixed target and `tp2 = null`. `HISTORY_FORMS` does not change; each formation PR adds its code.
- `tradeSelect.ts` (new): `tradeSearchOf(ctx, { form, points, compare, misses, measure })` is the selection of `analyzeXabcd` for any formation. The formation measures its bases (`measure`: today's bases and earlier bases). The helper applies `finishedBefore`, rule B (lazy: only for an entered candidate that would be shown), priority for a running trade (also on an earlier base, inside the history window from the entry), the same-candle rule (1202-A3.2.3), the ghost rule, `recordShown`, `noteTrade` and `ledger.tradeAt`. `points` names the points of the trade identity. Points that move after the entry (CDT `H2`) must not be in this list (measurement journal, "Open"). `earlierBases` gives the bases of earlier candles in the window, youngest first, each one time.
- `shownTrade.ts`: `pointsKey`, `recordShown`, `noteTrade` and `frozenOf` take the point names as an optional argument. The default is X, A, B, C, so the harmonics and AB=CD do not change.
- `tradeView.ts` (new) and `FormationTrade.tsx`: the card of a trade with one target, as in the approved design: label "Hedef", status row (open / target hit / stopped), target state ✓ or "gelmedi", two result boxes (stop −1, target = CRV). Texts for TP2, shares and breakeven do not show. Own hints for the CRV and the results.
- Geçmiş: result kind `target` ("hedef alındı", ✓). The candidate pill and the status chip use the same word.
- Worker: status `target` in `HistoryTradeModel` and in `is_ended`. The model validator now uses `is_ended` of the database module (one table).
- i18n: new keys in tr, en, de (`formation.trade.target`, `…status.target`, `…status.open.sub.single`, `…crv.single`, `…outcome.target`, `formation.hist.result.target`, hints).

## Not changed
- `analyzeXabcd` and `abcdChecks.ts`. The harmonic and AB=CD paths of `tradeStatusOf` and `withTrade` give the same values.
- The worker database schema (only the status list and the validator).

## Evidence
- Red before the change: the new specs failed (modules `tradeSelect` and `tradeView` did not exist; worker: 3 failed, 59 passed). After: 25 of 25 new frontend tests passed, worker history tests 62 of 62.
- Mutation check: with the "new extreme" rule back on for fixed targets, or rule B removed, 6 tests failed.
- Golden: see the PR (golden spec and work counters of the harmonic and AB=CD scans, compared with the base).

## Open
- The card of a trade with one target has no e2e test on the page yet, because no formation gives such a trade. The OBO PR adds it. The view model has a unit test.
- The per-formation target notes of the design (`trade.targetNote.*`) come with each formation PR.
- The CDT PR binds CDT-15 with `defineStopException`. The rule must be bound when the module loads, also in the record worker (`historyScan.worker.ts` loads `scan.ts`, which loads all checks).
- `measure` of each formation must freeze the entry and the points of an earlier base at the entry candle, as `evaluateFrozenD` does for the harmonics. The helper does not do this.
