# 1214-A2.8: a double bottom with entry = stop gave +3.8e13 R; one entry gate for all trades

Features: FRM-39. Plan 1214-A2.

## Symptom

During the measurement of trades with a reward-to-risk ratio below 1 (1214-A2.2), the history scan of 10 symbols over 40 days (188 records) showed one record with +38 235 560 836 375 R. The record was a double bottom buy on USDCAD H1: H1 at 1.41893, N at 1.42913, H2 at 1.41754. Entry 1.41979, stop 1.41979, target 1.42828, status `target`. The history writes `result_r`, and the backtest Formation tab adds it. One record made the total of the backtest wrong.

## Root cause

- The double top/bottom takes the entry from the near edge and the stop from the far edge of the zone of H1 (`cdtChecks.ts`, `tradeGeometry`).
- The H1 candle has a lower wick of 0.00086 and a body of 0.00022. The wick is more than 2 × the body, so the zone follows FRZ-16 (manipulation wick): from the body edge of the fractal candle to the outermost body edge of its two direct neighbours (`frz.ts`, `zoneGeometry`).
- The right neighbour opened at the close of the fractal candle (1.41979) and went up. Its body edge was the same price as the body edge of the fractal candle. The body edge of the left neighbour was further in. Thus the zone had the height 0, and entry = stop.
- With raw candles, entry and stop were the same number. The risk was 0, and `tradeMetrics` gave `null` (no result). The defect was there before, but it was not visible.
- With clean candles (PR #839), the close of the fractal candle is the decimal number 1.4197899999999999, and the open of the right candle is 1.41979. The risk became 2.2e-16. `tradeMetrics` accepted it. The result was the target distance divided by 2.2e-16.

## Measurement

Fractal candles with a FRZ-16 zone of height 0 (code of 2026-12-15):

| Data | Fractal zones | FRZ-16 zones | Height 0 |
|---|---|---|---|
| Fixtures (`e2e/fixtures/formation`, 110 files) | 23 699 | 5 067 | 806 (3.4 % of all zones) |
| Live USDCAD M5 to H4 (clean candles) | 6 835 | 1 388 | 490 (7.2 %) |

In forex, a candle often opens at the close of the previous candle. Thus a zone of height 0 is frequent. FRZ-16 zones with a height of 1 point also occur (for example 1.17396 to 1.17397 in `gar-buy-h4-01`).

Trades in the fixtures with a stop on the entry or on the wrong side of the entry (history records and scan hits, all formations):

| Code | Records with entry = stop | Scan hits with stop on the wrong side |
|---|---|---|
| `main` before this change | 2 (double top/bottom, `abcd-neg-h4-01`, `frz-resist-h4-02`) | 1 (trend continuation, `cyp-bad-h4-02`) |
| This change | 0 | 0 |

## Decision

- Scope B (coordinator, 1214-A2.8): only the entry gate. The zones stay as they are. A wider FRZ-16 zone is a rule decision for Halil (open point 1214-A2.8.2). A change of the zone width changes all 11 formations (about 59 golden fixtures).
- The gate is one function for all formations: `entryGate` in `lib/formation/trade.ts`. Later gates (ratio below 1, spread, invalid formation; 1214-A2.2.1, A2.8.1) go into the same function, not into its callers.

## Change

| File | Change |
|---|---|
| `lib/formation/trade.ts` | `samePrice(a, b)`: two prices are the same when they differ by not more than 1e-9 of the price (the error of the decimal number). `entryGate(trade, side)` gives `'noRisk'` when the stop is not on the loss side of the entry or is the same price as the entry; else `null`. `tradeMetrics` and `crvOf` give `null` for the same price. |
| `lib/formation/tradeApply.ts` | `withTrade` asks `entryGate`. With a reason, the trade has no entry and no status. The reason is `entry: 'noRisk'`. Stop and target stay visible. |
| `cdtChecks.ts`, `f2618Checks.ts`, `tdfChecks.ts`, `libChecks.ts`, `oboChecks.ts`, `abcdChecks.ts` | The light candidates (earlier bases, the light AB=CD trade) build their trade without `withTrade`. They ask `entryGate` too. Without this, the trade ledger and the scan give different trades (the history equivalence test found this). |
| `components/formation/FormationTrade.tsx`, `i18n/messages/formation.ts` | Reason text for `noRisk` (tr, en, de). |

Prices are on whole points. A risk below 1 point is therefore 0, and `samePrice` finds it. A risk of 1 point or more stays a trade.

## Tests

- `formation-trade-lib.spec.ts`: entry 1.41979 and stop 1.4197899999999999 give no ratio and no result in R (red before the change: ratio 3.8e13). `entryGate` cases. `withTrade` without risk has no entry, no status, and the reason `noRisk`.
- The KEI base of the line tests closes exactly at the zone edge of H2 (entry = stop). Before, the test expected an entry. Now it expects no entry with the reason `noRisk`.

## Golden and rule version

The golden update changed the output of 4 formations. `RULE_VERSION` increases for these 4 only (`rule-version-check.mjs` is green):

| Formation | Version | Example in the golden | What changed |
|---|---|---|---|
| Double top/bottom | 8 → 9 | `abcd-neg-h4-01`, `frz-resist-h4-02` | Candidates with a zone of height 0 have no entry (`noRisk`). |
| 2618 | 12 → 13 | `obo-buy-h4-01@0.4` | A buy with the stop above the entry has no entry (`noRisk`). |
| Head and shoulders | 11 → 12 | `walk:abcd-breakc-h4-01` | Candle-by-candle walk only. |
| Trend continuation | 11 → 12 | `tdf-flag-h4-02@0.6` and 15 more keys | See below. |

AB=CD, Libra and the 5 harmonic formations call the gate too, but their golden output did not change. Their versions stay.

Trend continuation, `tdf-flag-h4-02` at 60 % of the candles: before this change, the scan showed an open buy with entry 183.268 and stop 183.246. The base that existed at the entry candle (a flag without its last point C2) had the stop 183.455, above the entry. That light trade counted as the running trade. The full evaluation then showed the stop of a base whose C2 was complete only after the break (183.246), which is a ghost stop (see 1214-A2). Now the gate removes the trade of the real base, and the scan shows the best base of the last candle (forming, `TDF-04`).

## Verification

After the merge (PR #848, 2026-12-16), the history scan ran with the live worker (clean candles, 40 days, window end 2026-12-16 00:00 UTC). The same data ran with the code before the merge and with the code after the merge:

| Symbol | Records before | Records after | Largest result after | Records with a result above 20 R |
|---|---|---|---|---|
| USDCAD | 13 | 12 | 2.73 R | 0 |
| EURGBP | 23 | 22 | 2.79 R | 0 |

Each symbol lost one record, and both records had entry = stop:

- USDCAD: the double bottom buy of the symptom (entry and stop 1.41979, +3.8e13 R).
- EURGBP: a double top sell on H1, entry 2026-12-15 09:00 UTC, entry and stop 0.83669, status `stopped`, no result.

Each other record is the same as before the merge.

## Open points

- [ ] 1214-A2.8.2: FRZ-16 zones with the height 0 or 1 point (3.4 % of the fixture zones, 7.2 % of the live USDCAD zones). Options: widen them as FRZ-14 does, or apply the FRZ-13 threshold to FRZ-16. Halil decides.
- [ ] 1214-A2.8.1: two fixture records have a real risk of 1 point or 50 points (DAX 0.5) and a result of 163 R and 146 R (`tdf-box-h4-01`, `fib-levelprice-h1-01`, double top/bottom). Proposal: the risk at the entry is at least the spread. Halil decides; the gate is `entryGate`.
