---
date: 2026-12-01
author: Claude
type: decision
status: closed
features: [FRM-13, FRM-08]
areas: [frontend]
---

# Hide a Butterfly whose B does not happen (1201-A2.1, 1201-A3)

## Request
On an XAUUSD M15 chart the search drew a Butterfly with the label "Geçersiz · B 0,421 < 0,786". `analyzeXabcd` always returns the base with the fewest misses out of the last 6 turning points, even when none of them holds. Halil (2026-12-01, 1201-A2.1): "B noktası gerçekleşmiyorsa formasyon hiç gösterilmemeli."

## Decision
"B did not happen" means BUT-02 is unmet OR BUT-03 is met (B touched 0.886). The coordinator proposed this (1201-A3.2); Halil did not object. No new UI: only the drawing goes away.

## Solution
`analyzeBut` in `butChecks.ts`:
- `misses` adds 100 for a candidate whose B fails. A base with a good B always ranks before a base with a bad B, so an older base with a good B is shown when the newest base has a bad B.
- When the best base of a time frame still fails B, the result is `empty(tf)` (no points). `scan.ts` does not count a candidate without points as a hit, so the chart, the Favoriler counter, the "near" state and the alarm all drop it.
- `checkButCandidate` (points typed by hand) is unchanged: BUT-02 stays unmet and the verdict stays `invalid`. `xabcd.ts` and `dArrow.ts` are untouched; the other harmonic patterns do not change.

## Measurement
Scan golden record (`formation-scan-golden.json`) rewritten (`GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000 ... --workers=1`). Full JSON before and after for all 826 keys compared: 580 keys changed, 533 BUT hits removed in the scan results (plus 422 in the candle-by-candle walks of 5 fixtures), 0 changes in any other formation, 0 changes in the BUT hits that stay. Every BUT hit that stays has BUT-02 met and BUT-03 unmet.

## Tests (FRM-13, `formation-but-lib.spec.ts`)
New: B 0.7 and B 0.9 give a candidate without points; `checkButCandidate` with B 0.7 stays `invalid`; an older base with a good B is shown over a newer base with a bad B (first red for the first two, the third was already green with the old ranking, so it guards the new ranking only; the older base has one miss, the newer bases have 100 or more).
Changed, with the reason: `but-buy-h4-01` and `but-bad-h4-01` were negative cases through the search (B 0.905 and B beyond X). The search does not show them any more, so they now measure the same points through `checkButCandidate` (same states, same verdict) and assert that the search does not show them. The `but-bad-h4-01` case "the trade shown at entry stays the same" (1122-A3.2) used a Butterfly that is now hidden at entry and later; the test now asserts that. The rule itself stays covered by the harmonic specs for shown-at-entry and base-freeze with the other patterns. Nothing was loosened without a stated reason.

## Other specs that used a Butterfly with a bad B
The first precheck run found 10 red tests in 6 other specs. Each one used a real Butterfly whose B misses 0.786 (BUT-02 unmet) as its example. They were changed with the reason, not loosened:
- `formation-d-arrow-lib` (3 cases, "reason at B", "other reason"): the same points go through `checkButCandidate` (option `manual` of `modelAt`).
- `formation-d-arrow` (page, `invalid` and `invalidShort`): the page now shows another base with a good B that is invalid for another reason (badge only, no reason at B).
- `formation-harmonic-ended-ghost-lib`, `formation-harmonic-shown-at-entry-lib`, `formation-harmonic-x-window-lib` (Butterfly case): the trade is never shown, at entry or later. The rule itself stays covered by the Gartley, Bat and Crab cases of the same files.
- `formation-harmonic-vanish-lib`: the count of checked running trades fell from above 50 to 47 (bound now 40); the empty-time-frame case accepts a Butterfly result without points.
`formation-page` FRM-42 failed once in the precheck run and passed alone (flaky, not related).

## Not verified
The 1201 chart of Halil (XAUUSD M15) was not re-checked by eye; the candles are not in the repo.
