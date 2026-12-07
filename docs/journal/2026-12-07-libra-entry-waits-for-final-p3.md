---
date: 2026-12-07
author: Claude
type: decision
status: closed
pr: []
features: [FRM-09, FRM-54]
areas: [frontend]
---

# Libra: the entry waits for the final P3 (1203-P1.15, 1207-A7)

## Request
Plan 1203-P1, item P1.15: does the Libra (LIB) entry wait for the final P3? P3 is a fractal. A fractal is final only at the close of the candle P3 + 2 (two right neighbors, `fractalDone`). The owner decided the same question for TDF (1205-A1.1, "B: bir mum kaydır") and asked for the same principle for Libra in a separate PR. The coordinator decided the Libra details (1207-A7.1 to A7.3) with the authority 1206-A23.

## Before this change
- `measureOf` ignores a touch while P3 is not final. With the candles up to a later close, `measureTouch` finds the first touch from P3 + 1. So the touch candle K could be P3 + 1 or P3 + 2, before the close that makes P3 final ("ripe close", candle R = P3 + 2).
- The entry was the touch candle (`entryBy: 'touch'`, price = selected edge).
- Touch in P3 + 1: at the close of K, P3 was not final, so rule B (a trade that is not shown at its entry close is never shown) hid the trade. This is option A, which the owner rejected for TDF.
- Touch in P3 + 2: the trade was shown at the close of R with the entry in R at the edge. The touch occurred inside the candle, before the close that made P3 final. This is option C (back-dated entry), which the owner also rejected for TDF.

## Measurement (110 fixtures and 3 real series)
A base is (P1, P2, P3) with a touch in the full series. The verdict is the verdict of `evaluate` at the close of max(K, R) (only the candles up to that close).
- Bases with a touch: 8542. Valid: 599 (520 different trades): K = P3 + 1: 52, K = P3 + 2: 76, later: 392.
- The 3 real series (EURUSD H1, EURUSD H4, XAUUSD M15) have no valid Libra (M15 is always invalid by LIB-16).
- Record (`historyTrades`, LIB) before this change: 282 trades. K = P3 + 1: 0 (hidden by rule B), K = P3 + 2: 53 (19 %), later: 229.
- With the principle (close of R beyond the selected edge, `closesBeyond`):
  - K = P3 + 1: 12 of 52 get an entry (one candle later), 40 are false touches.
  - K = P3 + 2: 37 of 76 get an entry (same candle, at its close), 39 are false touches. Of the 53 recorded trades, 21 stay (entry price = close) and 32 go out of the record.
- 46 of the 49 bases that get an entry are invalid in the full series, all by LIB-13 (a later close beyond P2, mostly the stop).

## Decisions
- 1207-A7.1 (= proposal P1.15.1): a touch in P3 + 1 and a touch in P3 + 2 both come before the final P3. The entry is the close of R, the price is that close (`entryBy: 'close'`, emergency stop with the ATR of R, as OBO and TDF). Condition: the close of R is beyond the selected edge (sell: above, buy: below). If it is not, there is no entry, and a later touch does not count (it is not the first touch; TDF: a later close beyond the edge is not a new break). Stop (P2) and target do not change. Reason (coordinator): the old display of K = P3 + 2 is the same as C; to move only P3 + 1 would leave two different rules.
- 1207-A7.2 (= P1.15.2): the move applies only to a base that is valid at the ripe close (as 1205-A1.2 for TDF). For this verdict, LIB-13 counts only the closes up to R. All other states are fixed by the touch. Every other base keeps the touch as the entry, as before.
- 1207-A7.3 (= P1.15.3): a base without an entry (false touch) keeps K and has no E and no trade (`trade.entry = null`, `reason.entry = 'LIB-12'`). CYP-10 needs E and K, so it does not count such a Libra. LIB-11 stays the CRV at the selected edge.

### Difference to TDF (1205-A1.2)
TDF decides the move with the verdict of the current measurement. For TDF this is stable, because no TDF rule reads candles after the entry. For Libra it is not stable: LIB-13 (a close beyond the wick of P2) is an exclusion that reads every candle up to the last one, and after the entry it is the same condition as the Libra stop. With the current verdict, 46 of 49 moved entries go back to the touch in a later view, after the stop. Then the trade key changes, and the stopped trade goes out of the record and out of the display. With the verdict at the ripe close (LIB-13 up to R), the trade stays and the record shows it as "stopped" (coordinator, 1207-A7.2).

## Changes
- `libChecks.ts`: `enterOf` gives the entry of the trade (`Measure.enter`: candle, price, kind). `formStates` takes an optional last candle for LIB-13 (`upTo`). `measureOf` takes the trend direction (`trendAt`), because the verdict at the ripe close needs LIB-02.
- `evaluate`: E = entry of the trade after the touch (no E without an entry), before the touch the selected edge at the last candle as before. Trade block and run from `enter`. The line Z-LIB-06 goes through the entry (without an entry, through the touch).
- `lightOf` (selection and earlier bases): the trade comes from the same `enter`. An earlier base counts only with an entry in the history window and before the last candle.
- `lib.ts`: `closedBeyondP2` takes an optional last candle.

## Evidence
- New test file `e2e/mocked/formation-lib-ripe-lib.spec.ts` (@FRM-09, @FRM-54), cases from the measurement:
  - `trd-ref-d1-usdjpy` (buy, D1): touch in P3 + 1, close of R beyond the edge → entry R at its close.
  - `obo-gone-h4-01` (buy): touch in R → entry at the close of R, not at the edge 0.79148668.
  - `cyp-lib-h4-01` (sell): close of R not beyond the edge → no entry, K stays, no E; also with all candles (a later touch in candle 41 does not count).
  - `obo-buy-h4-01` (buy): valid at R, invalid later by LIB-13 → the entry stays R, the status is "stopped".
  - No look-ahead: other candles after R change neither the entry nor the missing entry.
  - `obo-buy-h4-01` with P1 88, P2 91: not valid at R → the touch stays the entry, as before.
  - Record of six fixtures: no LIB trade enters before R; an entry in R is at its close. `enc-buy-h4-01`: the trade with the entry in candle 231 (104.52611, close of R back above the edge) is not in the record any more.
- Red at `main`: 6 of the 7 first tests (the guard "not valid at R" is green on both).

## Golden

## Scan cost

## Open
