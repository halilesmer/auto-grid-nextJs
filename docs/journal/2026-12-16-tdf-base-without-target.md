# 1214-A14.3.1 and 1214-A14.5.1: a trend continuation base without a target, and the lower flag line

Features: FRM-11, FRM-54. Rule version TDF 12 → 13 (on top of PR 848, 1214-A2.8). Follows 1214-A2.1 (`2026-12-14-tdf-target-behind-entry.md`, open item "a broken base without any target") and 1214-A2.2 (`2026-12-15-tdf-flag-drawing-texts.md`).

Halil selected option A with a decision Artifact (2026-12-16, "A: düşsün").

## Problem

A base without a measurable target (reason `tp1 = 'TDF-09'`: a flag or bowl without a mast, a triangle without a pause, a box without a height) has no trade. After its breakout it stayed the current trend continuation candidate. A measurement on all 110 formation fixtures (candle by candle from candle 60, as the golden walk) found 280 such groups in 93 fixtures (box 142, bowl 121, flag 17). They stayed shown for 1802 candles after the breakout (median 5, maximum 35 candles, `but-buy-h4-01`). On the breakout candle such a base could be shown instead of a trade of another sub-form that entered on the same candle. Rule B (a trade that was not shown at the close of its entry candle stays hidden) then hid that trade permanently.

Example `tdf-flag-h4-02` (sell): at candle 174 an inverted bowl without a target breaks out. A sell flag enters on the same candle (entry 185.418, target 183.904, CRV 1.56) and reaches the target at candle 177. Before this change the bowl was shown from candle 174 to 181 and the flag trade never.

The rulebook does not say how long a broken base without a trade stays visible. It says a formation becomes active with the body close beyond the edge, and that there is no trade with CRV below 1 (HDL-02).

## Change

- `tdfChecks.ts`: `Parts.noGoal` (`Measured.target === null`). In `lightOf` a base with `noGoal` is treated as a base with both targets behind the entry (1214-A2.1): it shows only at the close of its breakout candle, it is sorted behind bases with a trade at an equal number of failed conditions (`noTradeOf`), and after that candle it is not a candidate. Earlier bases (index and `aliveAt`) without a trade were already excluded (`memo.never`).
- 1214-A14.5.1: Z-TDF-01a has two anchors, H1 and the line end (F1 is on the same straight line). A `trendline` drawing uses only its first two anchors (`drawingLayout.ts`), so the line ended at F1 on the screen. Decision 1214-A2.2.2 (the flag lines end at the breakout candle) is now true for the drawn line. `drawingLayout.ts` is unchanged; Z-OBO-02, Z-TDF-05 and Z-OBO-08 also have a third anchor that is not drawn (1214-A14.5.2, not part of this change). `entryLevel.ts` reads the line through the first two anchors; the line is the same.

## Tests

- New `e2e/mocked/formation-tdf-no-goal-lib.spec.ts`: flag without a mast, buy and mirrored sell, shown at the breakout candle with reason TDF-09 and not a candidate one candle later; real series `tdf-flag-h4-02`, candle 174 shows the flag trade, candles 175 to 177 keep it until the target and the bowl is not a candidate.
- `formation-tdf-draw-lib.spec.ts`: the drawn end (`layoutDrawings`) of Z-TDF-01a/01b is the breakout candle, and the last candle without a breakout.
- `formation-tdf-target-side-lib.spec.ts`: the case "flag without a mast" now reads the candidate at the breakout candle. One candle later the base is no longer a candidate (the decided behavior).
- Each guard was removed alone and the tests failed: without the drop 3 tests fail, without the `noTradeOf` change 2 tests fail, with three anchors for Z-TDF-01a 4 tests fail.

## Ghost scan

All 110 fixtures, candle by candle from candle 60 (18 582 candles per formation): no shown trade in state `open` or `tp1` with a target behind the entry, in OBO, LIB, CDT, 2618 and TDF. TDF shows a trade on 9272 candles (the scan ran on top of PR 848).

## Effect on the golden files

Only TDF hashes changed: 331 of 936 keys in `formation-form-golden.json` (325 scan keys, 5 walk keys, 1 record key), compared with `main` after PR 848. The limits `__keyBuildsMax` 75000 and `__evaluatedMax` 6600 are unchanged. A comparison of the full scan results of the old and the new code (`GOLDEN_FULL_DIR`) put each scan key in one class:

- (a) 64 keys: the new code shows a trade that the old code hid (a base without a target was shown at its entry candle, and rule B hid the trade). Example `crb-bad-h4-01`: a buy box from candle 128 (entry 109.192, CRV 0.62).
- (b) 94 keys: a base without a target is no longer shown after its breakout candle.
- (c) 163 keys: only the anchors of Z-TDF-01a changed (two anchors instead of three).
- (d) 4 keys (`crb-bad-h4-01@1#default`, `cyp-lib-h4-01@0.8#default`, `tdf-box-h4-01@0.4#default`, `trd-ref-h4-ger40@0.6#default`): a consequence of (a). A trade that the new code shows (entries at candles 128, 91, 73 and 398) still runs at the entry candle of a later trade and keeps the priority of a running trade. Rule B then hides the later trade (entries at candles 223, 167, 85 and 436), which the old code showed. A walk candle by candle on each key confirmed it.

The 5 walk keys (`abcd-breakc-h4-01`, `bat-sell-h4-01`, `but-sell-h4-01`, `crb-buy-h4-01`, `gar-buy-h4-01`) belong to fixtures with class (b) or (c) scan keys. The record key `rec:enc-bad-h4-01` is the one valid trade that was hidden before (a buy flag, entry at candle 86), now recorded.

## Open items

- 1214-A14.5.2: the third anchor of Z-OBO-02, Z-TDF-05 and Z-OBO-08 is not drawn.
- The higher rule version makes the history window scan TDF again for the last 10 days of each product (`hooks/RULES.md` §4.20).
