---
date: 2026-12-13
author: Claude
type: fix
status: open
pr: [820]
features: [FRM-05, FRM-69, FRM-54]
areas: [frontend, tests, docs]
---

# ABCD-22 saw a close that was later than the asked time (1213-A5.1)

## Request
- Halil, 2026-12-13, 1213-A5.1 = A: repair the older defect that the review of 1208-A8 P8 found. Start when P8 is merged.

## Cause
- `closeBeyondStore` (`lib/formation/abcdChecks.ts`) kept `{ to, hit }` for each context and triple. `hit` had no index.
- A search for a late time found a close beyond the zone and stored `hit = true`. A later question for an earlier time did not scan again and returned `true`.
- The History scan asks in this order: `collectShown` scans all slices first, then `shownAtEntry` computes each trade at its entry candle. The verdict there was `invalid`, so the trade was not recorded.
- The defect did not need Extended AB=CD.
- `abcdStaged` in the same file was correct: it reads only the steps with `after <= last`.

## Fix
- The store keeps the index of the first candle with such a close: `{ to, hitIdx }`. The answer is `hitIdx !== null && hitIdx < last`. The scan continues from `to` and only while there is no hit. The amount of work does not change.
- `closedBeyondEarlier` is exported for one test of the boundary.
- `<=` in place of `<` changes no output of the search: for the last candle, `evaluateFull` measures the same close itself. Thus the boundary test reads the function directly.

## Other stores in `lib/formation/` that only grow forward
| Store | Result |
|---|---|
| `stageStore` (`abcdChecks.ts`) | Correct: each step has its candle, the answer reads `after <= last`. |
| `entryRuleStore` (`abcdChecks.ts`) | Correct for late then early: `asOfLast` hides a later decision. |
| `noPriority`, `endedTradesStore` (`abcdChecks.ts`) | Correct: each entry has a time and is compared with `bars[last].time`. |
| `endedStore`, `notEnteredStore` (`xabcd.ts`) | Correct: `endIdx < last`; ranges of candle numbers. |
| `endsRuns` (`libChecks.ts`), `peaksMemo` (`tdfForms.ts`), `zoneStore` (`harmonicEntry.ts`) | Correct: the answer is cut at the length of the view, or depends only on one close. |
| `harmonicHolds` (`abcdChecks.ts`) | Correct: one map for each environment (one time). |
| `lightMemo.brk` (`oboChecks.ts`, `tdfChecks.ts`) | Correct: it can hold a later break, but only the window path reads it again, and there a later break and no break both give no candidate. The bases of the last candle are new objects with an empty memo. |

Measurement: 110 formation fixtures, the last 30 candle closes, rules off, A and B (`scanFormations`, 19 800 comparisons for each code state). One context asked late then early, and early then late. Each context starts with an empty series memory (see "A trap for comparison tests").

| Differences between the shared and the new context (first one for each fixture, rule set, order and formation) | before | after |
|---|---|---|
| AB=CD, asked late then early (off 21, A 4, B 15) | 40 | 0 |
| Other formations; all formations asked early then late | 0 | 0 |

## Effect on the History
- Golden files did not change (`formation-scan-golden-lib.spec.ts`, 118 passed).
- History records of AB=CD, 110 formation fixtures and the two long H1 series, before → after: off 44 → 44, A 63 → 64, B 59 → 59.
- The new record: `trd-ref-d1-gbpusd`, D1, buy, entry candle of 2025-10-31, result breakeven, +0.22 R. Before, the History did not record it: at the entry it saw a close that came after the entry candle.
- With the setting off the defect occurs too. Measured: on three short series made by hand (an entry at level 1, later a close beyond the zone) the History of the old code is empty, the new code records the trade.
- Why the fixtures show no difference with the setting off (conclusion from the code, not measured): the History measures ABCD-22 late only for the candidate that a slice search shows. The slices are `HISTORY_DAYS` apart (H4: 120 days). A trade must still be shown at the end of a slice, after the close beyond the zone. Each History scan ends its last slice at the newest candle, thus a product that is scanned often can meet this more often than a fixture.

## Rule version (1213-A17.1, coordinator)
- `RULE_VERSION.ABCD` 11 → 12.
- Reason: `hooks/RULES.md` §4.20, "raise the version also when you know that the behavior changes in a case that no fixture covers". The History output changes. Without a higher version, ranges that are already scanned keep the missing trades.
- PR 816, 817 and 819 did not raise it, because they change the output only with Extended AB=CD on. With 12, a user with the setting on also gets the last 10 days scanned again with the new rules.

## Verification
- Failing test first: the new tests of `formation-abcd-close-sticky-lib.spec.ts` were red on the old store.
- The two "no look ahead" tests of `formation-rules-extended-lib.spec.ts` (P7, P8) now compare the whole candidate (checks, verdict, trade) with a new context. Before the fix they compared only some fields.
- `RULE_VERSION` does not change a golden hash (the records are hashed without `rule_version`).
- Mutations (local, source restored), red tests of 50: (1) the old store as on `main`: 6. (2) the answer without the index test: 6. (3) `<=` in place of `<`: 1 (the boundary test).

## A trap for comparison tests
- `shownTrade.ts` keeps a memory for each candle series (`SeriesMemo`). A new context with the same candles takes the earlier closes that another context calculated.
- Thus "a new context" in a test is not new. It can read the values that it must check.
- Call `clearShownMemo()` before each context that the test compares. The first version of the new tests and the first measurement did not do this (found by the review before the PR).

## Speed
The repair adds no work. Measured in one process with the old and the new code, full scan of the two long H1 series (with H4 and D1 from them):

| Calls of `closesBeyondZoneAt` in one scan (old = new, same hits) | off | A | B |
|---|---|---|---|
| EURUSD | 3 | 85 370 | 68 791 |
| XAUUSD | 4 | 107 414 | 92 421 |

| `runScan`, mean of 6, two long H1 fixtures, old → new, series memory empty for each scan | off | A | B |
|---|---|---|---|
| Only H1 | 1.35 → 1.24 s | 2.87 → 2.83 s | 2.67 → 2.64 s |

The old and the new code ran in turns in one process. Other sessions loaded the Mac (load average 5 to 20), thus the absolute values are higher than in the P8 table (0.72 / 2.16 / 1.93 s) and only the comparison of old and new counts.

## Open points
- [ ] Older behaviour, not changed (read from the code, not reproduced): `entryRuleOf` can name a different first reason for a dead candidate when an earlier time was asked before a later one. The trade and the verdict "invalid" are the same. Coordinator 1213-A23.1: no separate fix now. Reason: the trade and the verdict do not change, and the scan comparison above (110 fixtures, 19 800 comparisons for each code state) shows 0 differences after this fix. That comparison does not see the reason of a dead candidate, so the point stays open.
