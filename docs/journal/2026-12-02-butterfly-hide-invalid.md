---
date: 2026-12-02
author: Claude
type: decision
status: closed
features: [FRM-13, FRM-08]
areas: [frontend]
---

# Hide every invalid Butterfly (1202-A1.1)

## Request
PR 713 hid a Butterfly whose B does not hold (BUT-02 unmet or BUT-03 met). The trade block (`withTrade`, `tradeApply.ts`) does not look at the verdict. When D touches 1.272, an invalid Butterfly still produced entry, stop and target. Measured by the coordinator (main v0.7.754, `long-leg-xauusd-h1` + `long-leg-eurusd-h1`, every close, own entry candle and price): 123 of 151 Butterfly trades came from an invalid formation (BUT-05 59, BUT-01 30, BUT-01+05 27, BUT-04 7); 28 from a valid one.

## Decision
Halil (2026-12-02, option A, 1202-A1.1): "A, hiç gösterilmesin". A Butterfly with the verdict `invalid` (a required rule BUT-01, BUT-02 or BUT-04 unmet, or an exclusion BUT-03 or BUT-05 met) is shown nowhere: chart, list, Favoriler counter, "near" state, trade panel, alarm. Pending rules (BUT-06 B break, BUT-07 D reached) give `forming`; those stay visible. Design approval: the decision page. No new UI text. Only the Butterfly: Gartley, Bat, Crab and Cypher do not change. `checkButCandidate` (points typed by hand) does not change.

## Solution
- `butChecks.ts`: `analyzeBut` passes `isInvalid` (`candidate.verdict === 'invalid'`) to `analyzeXabcd`. The B filter of PR 713 is a special case of it and is gone (`bFails`, `B_PENALTY`).
- `xabcd.ts`: `analyzeXabcd` has a new optional parameter `drop`. A dropped candidate leaves the choice early: best base, base of a running trade (`kept`), the base that replaces a hidden trade. Without `drop` nothing changes (other callers do not pass it).

## Why not only a filter after the search
`analyzeXabcd` gives a running trade priority (`kept`). An invalid base with an open trade then wins, a filter after the search empties the result, and a valid base at the same time is not shown. I compared both variants (filter after the search against `drop`) on the same data:
- Scan golden corpus (`e2e/fixtures/formation`, 826 keys): 4 files differ, 14 more Butterfly hits with `drop`.
- `long-leg-xauusd-h1`, every H1 close, time frames H1, H4, D1 (17 700 results): 0 differences.
- `long-leg-eurusd-h1`, same (18 678 results): 40 results where the filter alone gives an empty result and `drop` gives a valid or forming base. In all other results the two variants are equal (0 differences among non-empty results). No invalid candidate with points remained (0 of 36 378).
The count is not zero, so `drop` is needed.

## `B_PENALTY`
Removed. `misses` counts the unmet form rules and the met point exclusions, the same set that makes the verdict `invalid`. A candidate that survives `drop` has 0 misses, so the 100 points can never decide a ranking. Ties between valid bases stay as before (the youngest base wins). The golden record confirms that nothing else moved. One reservation: `settle` can still change a verdict after `misses`; I did not find a case in the data, and `drop` looks at the final verdict.

## Measurement: golden record
`formation-scan-golden.json` rewritten (`GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000 ... --workers=1`). Full JSON before (main) and after for all 826 files compared: 143 changed, all 143 only in the Butterfly candidates (the same JSON after removing every `BUT` hit), 0 changes in other formations; net 140 Butterfly hits fewer (143 files changed; a file can also swap one hit for another, so the net count is lower than the file count).

## Tests
`formation-but-lib.spec.ts` (@FRM-13): new cases: C 0.9 (BUT-05), C 0.3 and C 0.005 under the 0.382 level (BUT-04), B 0.9, B 0.7 give a result without points and the same points are `invalid` with the right `invalidBy` through `checkButCandidate`; BUT-01 + BUT-05 together; a pending Butterfly (D short, no close under B) stays `forming` with points; an older valid base is shown when the newer bases are invalid (this one was green before, it guards the ranking). Red first for the 3 new hiding cases. BUT-01 alone has no hand-made series in the search; it is covered by the golden record and the real-candle cases.
Changed, with the reason: `but-bad-h4-02` (C 0.264) was shown as invalid by the search; it now measures the same points through `checkButCandidate` (sell, `manualAt` got a `sell` option) and asserts that the search shows another, not invalid base. `formation-d-arrow-lib` (text in tr, en, de): three cases used invalid Butterflies from the search; they now use the existing hand-typed points (`LANG_MANUAL`, `KURZ_MANUAL`, `OTHER_MANUAL`, moved to module level) with the same checks. No expectation was loosened.

Page spec `formation-d-arrow.spec.ts` (FRM-49): the first precheck had 3 red cases (`invalidShort`, `invalid`, and the label-overlap case of `invalid`). On the page the search now shows another, not invalid base: `invalidShort` shows a Butterfly that waits for the B break (state `bBreak`), `invalid` shows a running trade of a valid base (state `open`, status tag only). The expectations follow the new picture; the badge "Geçersiz" and the reason at B stay covered for hand-typed points in `formation-d-arrow-lib.spec.ts`.

## Precheck
`precheck.sh`: catalog, worker, lint, tsc green; e2e 5018 run, 3 red (the page cases above, fixed), 1 flaky (`chart-hover.spec.ts:54`, ANA-22, passed on retry; no Butterfly code in it). After the fix `formation-d-arrow.spec.ts` ran alone: 23 passed. No second full precheck; CI runs the whole set.

## Not verified
By eye on the chart.
