# 1214-A14.5.2.1 and 1214-A14.5.2.2: line ends of head and shoulders and of the triangle

Features: FRM-10, FRM-11. Rule version OBO 14 → 15, TDF 14 → 15 (on top of PR 856). Follows 1214-A14.5.1 (`2026-12-16-tdf-base-without-target.md`, open item 1214-A14.5.2).

## Problem

A `trendline` drawing uses only its first two anchors (`drawingLayout.ts`, `case 'trendline'`). Three drawings had a third anchor that was never drawn:

- Z-OBO-02 (neckline) ended at N2 on the screen, not at the breakout.
- Z-TDF-05 (lower triangle line) ended at L2.
- Z-OBO-08 (path to the target) had the anchors RS, B and a point at the target. The leg B → target is already drawn elsewhere: by the target arrow (`openTargetOf`) while the trade is open, and by the vertical part of Z-OBO-04 after the trade ended.

## Decisions (Halil, 2026-12-16, two decision pages)

- **1214-A14.5.2.1 = A:** the neckline (Z-OBO-02) and the triangle line (Z-TDF-05) end at the breakout candle. Without a breakout they run to the last candle. This is the same rule as the flag lines (1214-A2.2.2): two anchors, the second one at the line end.
- **1214-A14.5.2.2 = A:** the third anchor of Z-OBO-08 is removed. The anchors are `[RS, B]`. Nothing changes on the screen.

## Change

- `oboChecks.ts` (`drawingsOf`): `lineEnd = brk === null ? lastTime : bars[brk].time`; Z-OBO-02 has the anchors `[N1, lineEnd on the neckline]`; Z-OBO-08 has `[RS, B]`.
- `tdfChecks.ts` (`drawingsOf`): Z-TDF-05 has `[L1, lineEnd on the L1–L2 line]`.
- `ruleVersion.ts`: OBO and TDF + 1. The golden files are generated from the code.
- `drawingLayout.ts`, Z-OBO-04, Z-TDF-01a/01b/03, `entryGate` are not changed.

## Check of readers

A search for `anchors[1]` and `anchors[2]` finds readers only for Z-OBO-04 (`openTargetOf`), the fib extension and the entry drawings of other forms. No code reads the second or third anchor of Z-OBO-02, Z-OBO-08 or Z-TDF-05. `entryLevel.ts` (`slopedOf`) reads Z-OBO-02 through the first two anchors; the new anchors are on the same straight line, so the entry level does not change (tested).

## Tests

New `e2e/mocked/formation-line-ends-lib.spec.ts` (@FRM-10 @FRM-11, real series `obo-sell-h4-01` and `tdf-tri-h4-02`). Against the code of `main` 5 of the first 6 tests failed (the invariant about the entry level passes before and after; the seventh test, on `pendingEntryOf`, was added later and passes both ways). After the change all 7 pass. `formation-obo-lib.spec.ts` locked three anchors for Z-OBO-02; it now expects two (the decision 1214-A14.5.2.1).
- Golden difference against `main` (regenerated from the code with `KEY_MAX=75000 EVALUATED_MAX=6600`; the limits are unchanged): in `formation-form-golden.json` head and shoulders (OBO) changed in 409 of 936 keys and trend continuation (TDF) in 116 of 936; the other nine formations changed in 0. `formation-scan-golden.json` has one hash per key, so 469 of its 826 keys changed.
