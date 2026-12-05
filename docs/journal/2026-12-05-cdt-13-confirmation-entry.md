---
date: 2026-12-05
author: Claude
type: feature
status: done
pr: []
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

## Open
- Eye check on a live chart.
- Test `formation-cdt-lib`: the existing case "no RSI extreme, no entry" now expects the reason CDT-13 (changed by this decision).
- Test `formation-ended-trade-drop-lib` (XAUUSD M15): an earlier pair now has a confirmation entry and ends at its target. After that the
  search shows the next pair, the one with the touch in candle 529. That pair is not a double bottom (CDT-06 ☐), so it stays invalid and
  never enters the history. The test now checks this (verdict invalid, CDT-06) instead of "no entry". Halil should look at this case.
- The 57 candidates of the measurement used the zones in the place. With the band only, some can drop; not measured again.
