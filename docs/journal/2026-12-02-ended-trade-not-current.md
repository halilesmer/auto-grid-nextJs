---
date: 2026-12-02
author: Claude
type: fix
status: open
pr: [721]
features: [FRM-07, FRM-05, FRM-08]
areas: [frontend]
---

# An ended trade does not hold the place of the current formation (1202-A3.1)

## Request
Halil, 2026-12-02: the formation search always looks for the current formation. An ended formation does not hold the place of a current candidate.

Defect (live, EURUSD H4 Butterfly): the entry was at XA 1.272. The trade stopped with a close beyond the stop. After that, no new pivot came. The card still said "valid" with "Stop oldu". The favorites counted it under "Zorunlu şartlar" (4h badge).

Definition of "ended" (1202-A3.1, Halil approved): `stopped`, `tp12`, `tp123` and `breakeven`. `open` and `tp1` stay current, because the remaining half is open. Detail: with the big AB=CD target, `tp12` does not end the trade (the last third stays open at the entry, `status.endIdx` is not set). Thus it stays current. The coordinator confirmed this.

Second detail (re-entry, 1114-A4.4; coordinator decision A): an AB=CD with `tp12` also stays current while its re-entry window is open, that is, an Engulf zone at D of the trade side is not consumed by a close beyond its far edge. Then a new trade is possible, the same reason as the open remainder of the big target. `stopped`, `breakeven` and `tp123` always end. Reason: the "Yeniden giriş" section of the trade block shows the re-entry after TP1 and TP2; without this exception the first version of the fix removed the AB=CD one candle after TP2, and the section could not show (7 page tests in `formation-trade.spec.ts` failed). Harmonics have no re-entry, so the exception applies only to AB=CD.

## Root cause
- Harmonics (`analyzeXabcd`, `xabcd.ts`): an entered trade has priority while it runs (1121-A1.3). When it ends, the priority stops. But the candidate without priority is `bestRecent`: the base with the fewest form misses among the last `lookbackPivots` pivots. `bestRecent` did not skip the base of an ended trade. Without a new pivot, this base stayed the best base, and the search showed the ended trade as the current candidate.
- AB=CD (`analyzeAbcd`, `abcdChecks.ts`): the same. The choice in `selectOrder` skipped an ended trade only when the proportion was lost (1123-A, CD > 1.618 × AB). A trade that stopped with D inside 1.618 × AB, or that ended at the targets, stayed the choice.

## Fix
- New function `finishedBefore(c, last)` in `shownTrade.ts`: an entered trade with `status.endIdx < last`.
- Harmonics: `bestRecent` and the selections after "hidden" and "ghost" skip such a candidate. The search shows the next best base or no candidate.
- AB=CD: the choice skips such a triple (together with `proportionLost`). The search shows the next triple or no candidate. The decision is in one function, `abcdFinishedBefore` (`abcdChecks.ts`); the record of ended formations (next step) reads it too.
- Re-entry window: `reentryWindowOpen` in `reentry.ts`. It uses the same zone rule as the re-entry itself (`reentryZones`, extracted from `reentryOf`, not copied): zones of the trade side that formed before D and touch the D candle, without a later close beyond the far edge.
- A trade that ends in the last candle stays: the end shows one time (1120-A42.1).

## Evidence
- New test `formation-ended-trade-drop-lib.spec.ts`: Butterfly buy and sell, Gartley buy and AB=CD sell on hand-made series (entry, stop, then no new pivot), and a protection test on real EURUSD H1/H4 candles for all five harmonics. On the old code all 5 tests failed (Butterfly: "valid" with `stopped` in the two candles after the end; real candles: 58 stale results). With the fix, all 5 pass.
- Four fixture tests expected an ended trade (hours or days after its end): `cyp-sell-h4-01`, `cyp-lib-h4-01`, `cyp-lib-h4-02` (`formation-cyp-lib.spec.ts`) and the Bat M15 case in `formation-target-loss-side-lib.spec.ts`. The first, second and fourth now measure at the close of the end candle (same formation, same check states). The third now expects no candidate in place of the ended sell Cypher. These tests encoded the behavior that Halil rejected (1202-A3.5); the coordinator approved the changes.
- Golden record (`formation-scan-golden.json`, separate commit, §4.10): 331 keys changed (113 tests). A proof compared every hit of every key, old code against new code, with the full key set of the golden dump. The new results contain 0 hits with a trade that ended before the last candle; the old results contained 1031. In 303 keys, each changed hit is an old candidate with an ended trade that the new code does not show. The work limits (`__keyBuildsMax` 75000, `__evaluatedMax` 6000) did not change. The re-entry exception changed no hash: the proof counts the hits with an AB=CD whose trade ended after TP2 with an open re-entry window as a separate class, and the class is empty in all golden keys; a second record gave the same file. The exception is covered by the page tests of the re-entry section and by the new test.

## Cost
The re-entry check runs only for an AB=CD with `tp12` that ended before the last candle (`engulfZones` is cached per candle array). Measured with the old and the new code in the same process, alternating, 8 rounds, under heavy load from other sessions (load average 17 to 27 on 8 cores): median ratio new/old 0.92 for three page scans (`runScan`, used by the page and the favorites), 0.82 for `scanFormations` on all 110 fixtures; ratio of the best runs 0.98 and 0.81. No increase is visible.

## Secondary effect through rule B (1122-A3.2)
In the other 28 keys, 42 more hits changed. They come from rule B: a trade that the search did not show at the close of its entry candle is never shown. "Shown at that close" is the result of the same search. Before the fix, at the entry close of some trades the search showed an ended trade, so those trades counted as hidden. Now the search shows the current base at that close, so the trade is shown at its entry and stays visible. In a chain, this can also hide a trade that was visible before: another trade now has priority at its entry close.
- 26 hits: a trade that was hidden before is now shown (this is the purpose of 1202-A3.1: the current candidate does not stay behind an ended trade).
- 11 hits: a trade that was shown before is now hidden. These are two trades: GAR H1 sell (entry 2025-12-03 21:00) in `fib-levelprice-h1-01`, and CYP H4 buy (entry 2025-12-04 12:00) in the walk of `bat-sell-h4-01` (candles 280 to 289). Halil checks these by eye.
- 3 hits: a different trade. 2 hits: Libra candidates without a trade that depend on the Cypher.
Examples (Gartley at the entry close, old → new): `abcd-buy-h4-02` 2025-06-13 04:00, a buy that ended with TP2 on 2025-06-11 → the buy that entered on 2025-06-13; `obo-buy-h4-01` 2025-10-22 20:00, a sell that ended with TP2 on 2025-10-21 → the buy that entered on 2025-10-22; `fib-levelprice-h1-01` 2025-12-03 22:00, the sell that entered in the last candle → a sell that ends in the last candle (its end shows one time), so the 21:00 entry is now hidden.
This is consistent: rule B and 1202-A3.1 are both decisions of Halil, and the new results never show an ended trade. The coordinator approved the record.

## Open
- Eye check by Halil: the two trades that are now hidden (11 hits, see above) and the live EURUSD H4 Butterfly after the merge.
- Favorites "Geçmiş" mode and the record of ended formations: separate step (coordinator session).
