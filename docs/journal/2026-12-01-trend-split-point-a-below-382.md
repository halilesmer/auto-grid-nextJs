---
date: 2026-12-01
author: Claude
type: diagnosis
status: done
pr: []
features: [ANA-29, ANA-21]
areas: [frontend]
---

# Long-leg split: point A is always below Fibo 382

## Request
Halil set the trend line on NZDUSD H1: rule `welle382` (EWO + Fibo 382), EWO 3/57 from the close, ATR period 45, trend change after 1 close, long leg 2.618 × the previous leg. Question (1201-A1): does each point of the line hold the Fibo 382 condition, or does the line ignore it?

## Cause
How it was found:
- Candles: NZDUSD H1 from the worker, DEMO account A, read only. Window of the range "All" (5000 H1 slots): 3559 closed candles, 2026-05-11 to 2026-12-01.
- The line was built again with `buildTrend` (code of `5a546b98`) and the settings above. The points are the same as on Halil's screen (for example 0.55269, 0.56489, 0.54108).
- For each point: counter move divided by the previous leg (wick to wick, as in `wave382Rule`).

| Part of the line | Points below 0.382 |
|---|---|
| Visible part, 2026-10-28 to 2026-12-01 | 0 (lowest ratio 0.392: high 0.55331 at 2026-11-19 13:00) |
| Whole line (94 points) | 2 |

| Point (broker time) | Ratio | Previous leg | Added by |
|---|---|---|---|
| High 0.56608, 2026-06-25 19:00 | 0.144 | 0.58427 → 0.56303 | split, trigger 1 (C comes), at the candle of 2026-06-26 10:00 |
| High 0.57482, 2026-09-22 12:00 | 0.263 | 0.59016 → 0.56936 | split, trigger 2 (fallback), at the candle of 2026-09-29 21:00 |

Root cause: both points are point A of the long-leg split (`legSplitRule`, `trdSplit.ts`). When A is not S, the split adds L0 and A from the inner run (rule `welle`, ends of the EWO waves). The split checks the depth of C (0.382 to 0.728 of AB). It does not check the counter move L0 → A against the leg S → L0.

This is not a defect of the code. It follows from the rules: `wave382Rule` makes a leg long only when no counter move in it reaches 0.382 of the leg. A is a counter move inside that leg and has the side color on the EWO (inner run), thus its ratio is always below 0.382.

## Verification
| Check | Result |
|---|---|
| NZDUSD, `legMeasure` off | 70 points, 0 below 0.382 |
| Fixture `long-leg-xauusd-h1.json`, chart default | 219 points, 5 below 0.382; each one is point A of a split |
| Fixture `long-leg-eurusd-h1.json`, chart default | 254 points, 7 below 0.382; each one is point A of a split |
| Trial in a copy outside the repository: the split skips each A whose counter move is below 0.382 | No split in the three series. The points are the same as with `legMeasure` off (point by point: NZDUSD 70, XAUUSD 203, EURUSD 181). The ABCD that Halil drew on XAUUSD (4148.52, 3832.42, 3886.69, 3502.81, 3689.66, 3426.69) is gone. In that ABCD, A (3886.69) is 0.172 of the leg 4148.52 → 3832.42. |

The other settings, each changed alone on NZDUSD (the rest as Halil set them):

| Setting | Effect on the points |
|---|---|
| ATR period 14 instead of 45 | None. The ATR is used only by the long-leg measure "ATR multiple". |
| Minimum size 1 instead of 2.5 ATR | None. Rule `welle382` has no minimum size (`ruleHasNoSize`). |
| Trend change after 2 closes instead of 1 | None. Only the trend changes (the colors) are different. |
| EWO 5/35 instead of 3/57 | Different points (116 instead of 94), 3 below 0.382 |
| EWO source (high + low) / 2 instead of close | Different points (88 instead of 94), 1 below 0.382 |

Observation: the EWO pane of the chart is a separate indicator (5/35 on Halil's screen). It does not show the EWO of the trend line (3/57 from the close).

## Result
- The line holds the Fibo 382 condition at each point that the base rule adds. The long-leg split adds point A without the condition, and by the rules A is always below 0.382.
- "Each point holds 382" and "long-leg split" cannot both be true. For a strict 382 line, set "Uzun bacak" → measure "Kapalı" (off). No code change is necessary: a 382 check on A in the code gives the same line as "Kapalı".
- The decisions 1125-A2.2 (A is the first top that the ABCD holds) and 1126-A5 (inner points are the ends of the EWO waves) stay as they are.

## Lessons
- Before you report a 382 violation on the line, find out if the point comes from a split. Run `TrendRun` candle by candle and compare the points: a split changes more than one point at a time.
- To compare the line with the EWO by eye, set the EWO pane to the EWO lengths and the source of the trend settings.
