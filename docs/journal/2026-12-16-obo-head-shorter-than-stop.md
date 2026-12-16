# 1214-A14.2.1: no head-and-shoulders trade when the head height is shorter than the stop distance

Features: FRM-10, FRM-54. Rule version OBO 11 → 12. Halil chose option A on 2026-12-16 ("A: işlem yok"). The diagnosis recommended C (no change); Halil decided otherwise.

## Rule

The rulebook says in the trade section of head-and-shoulders: if the head height is shorter than the stop distance, there is no trade. The sentence has no rule ID in the rulebook. It is the geometric form of the 1:1 rule (CRV ≥ 1, HDL-02).

- Head height `h` = distance of the head to the neckline, measured under the head (E-5 a). This is the value `breakTradeOf` already computes.
- Stop distance = `|entry − right shoulder|`. Entry = close of the break candle.
- `h < stop distance` (strict) gives no trade. If both are equal, the trade stays.

## Change

`oboChecks.ts`: `breakTradeOf` returns `noTrade: 'targetBehind' | 'headShort' | null`. `targetBehind` (1214-A2.3.1) keeps its priority. Both reasons use the same path as 1214-A2.3.1:

- The trade block shows "no trade" and the reason line (`formation.trade.reason.headShort`, tr/en/de). No status, no target mark, no path to the target. The head measurement (Z-OBO-04) stays.
- The base shows only at the close of the break candle and is no candidate after it.
- At equal count of broken conditions, the base ranks behind bases with a trade (`noTradeOf`).

The reason has its own key. A later second entry (1214-A2.3.1, "reversal candle") must not read it as CRV < 1.

## Coordinator comment

The only difference between option A and option C is the second entry. Because the rule is a separate gate, a head-and-shoulders base with a short head must not open a trade through the approved second entry via the reversal candle (1214-A2.3.1, not yet implemented in the EURGBP coordinator). The gate carries its own reason (`headShort`) so that the CRV gate (HDL-02) does not trigger or hide it.

## Measurement (110 fixtures, every candle from 60)

Before: 227 shown trades, 28 with `h < stop distance` (all 28 with CRV < 1; 25 more trades with CRV < 1 and `h ≥ stop distance`). After: see the PR.

## Test

`formation-obo-head-short-lib.spec.ts`: buy and sell (mirror), real series `t618-buy-h4-01` candle 155, counter-test with a shorter stop distance. With the gate switched off, 5 of 7 tests fail.

## Check of the trades that disappear or appear (coordinator request)

After the change 27 of the 227 shown trades are gone and 4 are new. 26 of the gone trades are `h < stop distance` bases. Of the 28 such trades 2 keep their key: the same break candle now shows a sibling base with a trade (`noTradeOf`). One gone trade has `h ≥ stop distance`: EURUSD sell, `cyp-buy-h4-01`, entry candle 156 (h/stop 1.81). Per-candle comparison of the old and the new source (all candidates, running-trade priority, rule B flags):

- Old: at candle 131 to 155 a buy base (K 125, RS 128, break 131, `h < stop`) held the running-trade priority. The sell base K 148, RS 153, break 155 was therefore not shown at its entry candle and became hidden for good (rule B). At candle 156 the valid sell base K 145, RS 154 was the best candidate and was shown.
- New: the buy base K 125 is a no-trade base (`headShort`) and has no running trade. At candle 155 the real sell trade K 148 is shown and stays the shown trade. At candle 156 it ranks before the K 145 base, which is no longer shown.
- The `headShort` base is not in the candidate list at candle 155 or 156. No `headShort` base hides a trade of the same candle.

This is a harmless priority change (class 1): a real trade entering one candle earlier replaces a no-trade base that held the priority. The same holds for the four new trades: abcd-neg-h4-01 buy 130 (was behind buy 126), gar-bad-h4-01 sell 148 (behind sell 116), trd-ref-d1-eurusd buy 39 (behind buy 36), cyp-buy-h4-01 sell 155 (behind buy 131). Each old blocker is a `h < stop distance` trade.

## Golden

`formation-form-golden.json`: 61 keys changed, all only in the `OBO` hash (no other formation). `formation-scan-golden.json`: 42 keys changed, limits `__keyBuildsMax` 75000 and `__evaluatedMax` 6600 are the same. The 61 keys belong to 33 fixtures. 28 fixtures hold a trade that is gone or new in the scan above, or a `headShort` base. The other 5 changed only in the runs with the chart default (`#default`): bat-bad-h4-01 (@0.4), f2618-buy-h4-01 (@0.8), gar-buy-h4-01 (@0.8), obo-gone-h4-01 (@1), trd-ref-d1-usdjpy (@0.6 and @0.8). In each one the shown buy base had head height < stop distance (for example bat-bad: 117.09 < 117.73) and is now a no-trade base, ranked behind a base without trade or replaced by a real trade (usdjpy @0.8: sell, break 247). No real trade of the same candle is hidden by a `headShort` base. The check is per fixture, not per key.
