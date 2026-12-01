---
date: 2026-12-01
author: Claude
type: decision
status: closed
pr: []
features: [FRM-05, FRM-18, FRM-08]
areas: [frontend, tests]
---

# AB=CD: no entry against a high-volume candle (SIG-38, ABCD-27) (1130-A1.2)

## Decision
Halil, 2026-11-30, 1130-A1.2 = A (decision page with real candles). The rule book counts SIG-38 for AB=CD too: when the last closed candle at the entry is a high-volume candle against the trade (SIG-34: range at least 1.5 times the mean of the last 20 candles), there is no entry. The code did not check this for AB=CD. It does now, as the exclusion `ABCD-27`.

Measure, the same as 2618-10 (`wideAgainst` in `f2618.ts`): the touch candle `k1` and the candle before it. A falling candle is against a buy, a rising candle is against a sell.

## Rule
- **RSI path** (ABCD-17 or ABCD-18 met, entry at level 1 in `k1`): a high-volume candle against the trade in `k1` or `k1 - 1` excludes the candidate. No entry.
- **Reversal path** (ABCD-20): not affected. Assumption: the last closed candle is the reversal candle, and it runs in the trade direction, so SIG-38 does not apply.
- **Exception: first test of the zone at D** (ABCD-13 met: every zone near level 1 has no test before D). Assumption. Source: the rule book, its AB=CD example: an AB=CD without Gartley, first test, cross zone, RSI at the extreme; the text says a high-volume arrival changes nothing. GAR E-6 (a) reads the same.
- No measurable candle (volume unknown) is no exclusion.

## Change
- `entryChecksAt`: `sig38At` runs in the zone phase (`zoneChecks`) and only when the candle is high-volume against the trade, so the cheap path stays cheap. It returns `ABCD-27` as the invalid check.
- `entryRuleOf` needs no change: the zone phase at `k1` decides the entry, the dead entry keeps `ABCD-27`.
- `evaluateFull`: new row `ABCD-27` (exclusion, assumption). With an entry rule it follows the rule (dead with `ABCD-27` is met); without a rule it measures `sig38At` on the last candle, like `entryChecksAt`. After the entry the list stays frozen (1130-A1.1). The row is part of `causesInvalid`.
- `nearZonesOf`: the near zones of ABCD-13 moved out of `evaluateFull` into one function. ABCD-13 and the exception use the same source.
- `ruleTexts.ts`: text of `ABCD-27` in tr, en and de.
- ID: `ABCD-27` is the next free ABCD number, so the ABCD list stays in one scheme. The name SIG-38 stands in the text and here.

## Tests that changed with the decision
These are not loosened tests. The decision changed the expected result. Each old trade is now excluded by `ABCD-27`.

| Test | Before | After |
|---|---|---|
| `formation-abcd-entry-rule-lib.spec.ts` XAUUSD 2026-10-07 15:00 buy | trade, TP1 and TP2 | no trade, ABCD-27 met (`k1` 5.5 times, against) |
| same file, EURUSD 2026-06-01 16:00 buy (two tests) | trade to TP1 and TP2, list frozen | no trade, ABCD-27 met (`k1` 5.0 times). The frozen-list case stays in the XAUUSD 2026-10-09 test (1130-A1.1) |
| same file, XAUUSD 2026-03-18 16:00 H4 buy (PR 702) | trade, stopped | no trade, ABCD-27 met. `k1` 16:00 is 1.2 times (not high volume), the candle before (12:00, 2.8 times, against) decides |
| `formation-abcd-broken-shape-lib.spec.ts` positive control 2026-10-08 07:00 | trade 4061.99, TP1 | shape still holds (depth 0.658, same triple), `invalidBy` has `ABCD-27` (and `ABCD-10`), no trade |

New tests (`@FRM-05`, real candles unless noted):
- EURUSD 2026-08-28 17:00 buy (ABCD-18 path): `k1 - 1` 2.2 times and `k1` 11.5 times, both against: no trade.
- EURUSD 2026-10-01 10:00 buy: `k1` 1.9 times: no trade.
- XAUUSD 2026-07-17 16:00 buy, reversal path: ABCD-27 unmet, trade stays (the candle before, 15:00, is 2.1 times and falling, but the path does not look at it).
- `formation-abcd-lib.spec.ts`, hand-built (H4 rows): ABCD-27 met without a zone (`NO_ZONE_WIDE`), ABCD-27 unmet with the first test of a zone (`Z_FIRST_TEST`, ABCD-13 met), ABCD-27 unmet without a high-volume candle.

`formation-abcd-entry-checks-lib.spec.ts` (lean = full) passes unchanged: the full measure has the same row, so both give the same invalid state at `k1`.

## Measurement: acceptance list
Year walk as in `2026-11-30-abcd-entry-walk-h4-d1.md` (`analyzeAbcd` at each H1 close, H1 + H4 + D1, XAUUSD and EURUSD, 2025-11 to 2026-11).

Before (PR 698 state): 7 trades. After: **2 trades**.

| Symbol | TF | Time (UTC, open) | Side | Path | Now |
|---|---|---|---|---|---|
| XAUUSD | H1 | 2026-07-17 16:00 | buy | reversal | stays |
| XAUUSD | H1 | 2026-10-09 07:00 | sell | RSI | stays (`k1` 0.6 times) |
| XAUUSD | H1 | 2026-10-07 15:00 | buy | RSI | out: `k1` 5.5 times |
| XAUUSD | H4 | 2026-03-18 16:00 | buy | RSI | out: `k1 - 1` 2.8 times |
| EURUSD | H1 | 2026-06-01 16:00 | buy | RSI | out: `k1` 5.0 times |
| EURUSD | H1 | 2026-08-28 17:00 | buy | RSI | out: `k1 - 1` 2.2 and `k1` 11.5 times |
| EURUSD | H1 | 2026-10-01 10:00 | buy | RSI | out: `k1` 1.9 times |

- The walk shows no new triple. The XAUUSD walk lists 2 trades, the EURUSD walk none, D1 none.
- No trade in the year uses the first-test exception: none of the 7 has ABCD-13 met. The exception is covered by the hand-built case only. On the 110 formation fixtures (two trend settings, all `k1` of the chosen triples), 12 fixtures have a high-volume candle against the trade at `k1` with RSI path, and every one is excluded (no zone near level 1 with zero tests).
- `abcd-buy-h4-02` (EURUSD H4, buy 0.81839, 2025-07-07 12:00): `k1` and `k1 - 1` are not high volume, so SIG-38 keeps it. The page tests in `formation-trade.spec.ts` need no change.
- Raw data: `side-session-notes/.../1130-a1.2/w-new-xauusd.json`, `w-new-eurusd.json`, scripts `walk.spec.ts`, `probe.spec.ts`, `exc.spec.ts`.

## Golden record
`formation-scan-golden.json` rewritten (limits `__keyBuildsMax` 75000 and `__evaluatedMax` 6000 kept). Full results before and after compared with `GOLDEN_FULL_DIR` and `diff -r` (826 files):
- 724 files differ. 694 of them differ only by the new row `ABCD-27` in the check list of ABCD candidates.
- The other 30 differ also in content. In all 30 the changed candidates have `code: ABCD`; a comparison of the candidate objects (without the new row) finds no changed candidate of another formation. The content changes are the dropped trades (no `trade`, verdict `invalid`, `ABCD-27` in `invalidBy`) and, after a dropped trade, the next triple the search shows.
- No change outside AB=CD.

## Scan time (method of 2026-11-30-frz-scan-cache.md)
Three page runs (USOUSD 16:21, EURUSD 05:00, EURUSD 14:00), five rounds, warm mean of rounds 2 to 5, before and after one after the other in the same session, hashes checked in the golden spec. Load average 2.5 to 4.2.

| Run | before (ms) | after (ms) |
|---|---|---|
| pair 1 USOUSD / EURUSD / EURUSD | 409 / 360 / 370 | 411 / 322 / 324 |
| pair 2 USOUSD / EURUSD / EURUSD | 389 / 319 / 327 | 370 / 327 / 329 |

No measurable cost: the zone phase of ABCD-27 runs only when the candle at `k1` is high volume against the trade. The year walk takes 86 s (XAUUSD) and 101 s (EURUSD); in 2026-11-30 it took 265 s and 659 s (PR 701 sped it up; the number of trades also fell).

## Rule for the next change
Unchanged from `2026-11-29-abcd-entry-rule.md`: a change in `entryChecksAt`, `entryRuleOf` or `turnTradeOf` runs `formation-abcd-entry-checks-lib.spec.ts`, `formation-abcd-entry-rule-lib.spec.ts`, `formation-abcd-trade-only-lib.spec.ts`, `formation-scan-golden-lib.spec.ts` and `formation-bases-sweep-lib.spec.ts`. All five passed (349 tests).
