---
date: 2026-12-05
author: Claude
type: feature
status: done
pr: [759]
features: [FRM-06, FRM-54]
areas: [frontend]
---

# Double top: entry with the confirmation candle (CDT-13)

## Request
On the CDT path where the RSI at the first top is not extreme (CDT-12 ☐), the code found the confirmation candle (CDT-13)
but computed no entry (decision 1203-P1.8 a). Halil chose to close this gap on 2026-12-05.

## Rules used
- Entry = close of the first engulf candle after the touch of the H1 zone (rule book E-1). The engulf can be in the formation
  time frame or in the next lower one. The one that closes first counts.
- Entry candle = the formation candle that holds the close of the engulf candle. H2 (outermost wick up to it) and N freeze there,
  like on the RSI path (1203-P1.5 b).
- ATR for the emergency stop: the entry candle when the engulf closes with the formation candle, else the candle before.
- Stop, target and the stop exception CDT-15 are the same as on the RSI path. No time limit. An M15 confirmation counts for an
  H1 formation (assumption).

## Decision 1205-B1.1 (a)
If the confirmation candle closes at the target or beyond it (or beyond the stop), there is no entry. The reason is CDT-13.
If the target is still ahead and the ratio is below 1, there is an entry and the usual warning shows (HDL-02).

## Change
- `reversal.ts`: `reversalCandlesAt` returns all engulf candles (`reversalCandleAt` still returns the first one). It uses only the price
  band around H2 for the place, without fractal zones. The zones change with time, and an earlier measurement found an entry that a later
  one lost (history test `formation-history-lib` failed). An entry must not change later.
- `cdtChecks.ts`: `confirmGeometry` walks the H2 segments from the touch and returns the entry geometry. `evaluate` and `lightOf`
  use it when CDT-12 is ☐. CDT-13 is ☑ when the entry exists, also if H2 moved on later. The reason without entry is CDT-13
  (was CDT-12) when CDT-12 is ☐.
- `ruleVersion.ts`: CDT 3 → 4. All other forms +1, because the golden hashes of every search include the CDT candidates and
  `reversal.ts` is in every list (SYS-19).

## Measurement
110 fixtures plus XAUUSD H4+H1+M15 and EURUSD H4+H1: 57 distinct candidates with CDT-12 ☐ and CDT-13 ☑, 10 of them valid.
8 of the 10 close at or beyond the target (no entry by decision (a)). One has ratio 0.85, one has 5.66 (M15 confirmation).
Golden: only CDT candidates changed. 1236 changes are the reason text CDT-12 → CDT-13. 5 candidates gained an entry
(cdt-flat-h4-01, enc-bad-h4-03, kei-bad-h4-01, sig-nosignal-h4-01, trd-ref-h4-ger40); they show as earlier bases with verdict invalid.

## Decision: state of CDT-13 and the reason without entry (coordinator review of PR 759)
First version: the reason was always CDT-13 when CDT-12 was ☐, and CDT-13 could be ☑ at the same time (a closing candle beyond the
target, or a hit with the fractal zones that the entry did not use). The user saw "CDT-13 ☑" and "no entry: CDT-13" together.
Choice: one place for both. When CDT-12 is ☐, CDT-13 uses only the price band around H2 (same as the entry).
- confirmation found and usable: CDT-13 ☑ and the entry.
- confirmation found, but it closes at the target or beyond, or beyond the stop: CDT-13 ☐ (no usable signal), reason CDT-13, the
  formation stays "forming".
- no touch of the H1 zone yet: the reason is CDT-05 (was CDT-12); CDT-13 can be ☑ then (engulf candle before the touch).
- CDT-12 ☑: CDT-13 is a bonus and keeps the full check with the zones.
A new reason text was not needed. Test: `formation-cdt-lib` ("CDT-13 ☑ and the reason CDT-13 exclude each other") on all fixtures
and three synthetic series, plus the past-target case (CDT-13 ☐).

## Measurement again, band only
Same 110 fixtures plus XAUUSD H4+H1+M15 and EURUSD H4+H1. 49 distinct candidates with CDT-12 ☐ and an engulf candle in the band
(57 with the zones before). 2 of them have an entry and are valid: ratio 0.85 (trd-ref-h4-audnzd) and 5.66 (XAUUSD, M15 confirmation
for an H1 formation), the same two as before. 12 are "forming" and close at or beyond the target; these are the 8 that were
"valid" with CDT-13 ☑ before (decision 1205-B1.1 (a): no entry) plus others. The other 35 are invalid. No candidate with an entry is past the target.

## Golden of the second version (only CDT candidates change)
Reason text: 379 × CDT-12 → CDT-05 (no touch yet), 857 × CDT-12 → CDT-13. Check CDT-13: 17 × ☑ → ☐ (the closing candle is at the target or
beyond) and 7 verdicts valid → forming for the same reason; 4 × ☐ → ☑ and 5 new entries in the same five fixtures as before (the shown pair
changes there, so a few other checks of those pairs differ: CDT-02, 05, 06, 08, 10, 12, 14, 16).

## Invalid candidates with a trade
`formation-ended-trade-drop-lib` (XAUUSD M15) now expects, for each candle 528, 529, 576, 577: the pair, the verdict, the entry.
Candle 529 and 576: invalid (CDT-06 ☐), entry in candle 529, open. 577: stopped. An invalid candidate with an entry is not new. In the
golden of main (before this change) the invalid candidates with an entry are: CDT 15, OBO 290, 2618 571, LIB 691, TDF 708, CYP 254,
BAT 173, GAR 255, CRB 145. Earlier bases come with verdict invalid by design. So the case is the same behavior as in the other forms.
Open question for Halil: should the chart show a trade of a pair that is not a double bottom (CDT-06 ☐)? It is not recorded in the history.

## Open
- Eye check on a live chart.
- Test `formation-cdt-lib`: the existing case "no RSI extreme, no entry" now expects the reason CDT-13 (changed by this decision).
- Test `formation-ended-trade-drop-lib` (XAUUSD M15): an earlier pair now has a confirmation entry and ends at its target. After that the
  search shows the next pair, the one with the touch in candle 529. That pair is not a double bottom (CDT-06 ☐), so it stays invalid and
  never enters the history. The test now checks this (verdict invalid, CDT-06) instead of "no entry". Halil should look at this case.
