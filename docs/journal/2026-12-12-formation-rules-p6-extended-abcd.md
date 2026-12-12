---
date: 2026-12-12
author: Claude
type: feature
status: open
pr: [816]
features: [FRM-69]
areas: [frontend, tests, docs]
---

# Formation rules settings, P6: Extended AB=CD (1208-A8)

## Request
- P6 of the approved plan `2026-12-11-formation-rules-settings-plan.md` (1211-B6.1): the setting Extended AB=CD, default off.

## Decisions
- 1212-A20.1 (Halil, A): the event of ABCD-22, a close beyond the D zone, starts the step. With the setting on, this event does not make the candidate invalid. It moves the D target from level 1 to AB × 1.382, then to AB × 1.618. A close beyond the zone at 1.618, or `maxCdAb`, ends the candidate.
- 1212-A20.2 (assumption, Halil did not object): a candidate with a trade opened at the earlier level does not extend.
- 1212-A22.1 (coordinator, a result of A20.1): without a zone there is no event. Without a zone at level 1 the candidate does not extend. Without a zone at 1.382 it does not move to 1.618.
- 1212-A22.3 (coordinator): an extended candidate shows no early reversal and no C leg trade.
- 1212-A22.2 (Halil, 2026-12-12, A: "Devam" after the recommendation A): a candidate that another exclusion ended at level 1 also extends on a close beyond the zone. All exclusions are measured again at the new level. A test in `formation-rules-extended-lib.spec.ts` (commit 9b7d33cb) pins this: it is red if such a candidate does not extend. The condition of 1212-A31 (no merge before the answer) is closed.
- 1212-A26.1 (coordinator): row ABCD-30 is information only. It does not count in the required or bonus score, the verdict, `invalidBy`, the Favorites filter, the shared image or the alarm. Reason: Perfect is a confirmation and gives a bonus point; Extended is a state that says that level 1 did not hold.
- 1212-A29.1 (coordinator): the rule texts that say "level 1" stay. On an extended candidate the information row ABCD-30 says which level they measure (1.382 or 1.618), and so does the hint of the card label. Solved by the information row.

## Change
- `abcd.ts`: `AbcdPoints.stage` (ratio and trigger candle). `shapeOf` gives the level of the stage. Only candles after the trigger candle count as a touch and as an entry.
- `abcdChecks.ts`: `abcdStaged` walks the candles after C, each in its own environment, and finds the stage. Search, own points and history use it. All conditions then measure at the new level. The ABCD-22 event of one candle is now one function (`closesBeyondZoneAt`).
- Bonus zone at the new level: if no second level is near, the D zone is the tolerance band before the level, not the band down to the −0.272 extension.
- Row ABCD-30 (value = 1.382 or 1.618; display flag `Check.info`, mark "bilgi" in the card and in the shared image), card label "Uzayan AB=CD · ratio", chart lines for the passed levels.
- `rules.ts`: field `abcdExtended`, fingerprint key `ex`. Settings card with a switch and a drawing in the AB=CD tab. Texts tr/en/de.
- Trade block: an extended candidate names the reached D level ("D 1,382 seviyesine ulaşıldı"), not level 1. Seen in the first screenshots; a failing test came before the fix.
- Chart: the text of a passed level stands at the start of its line, left of B. At the right edge it was on the −0.272 fib text.

## Assumptions
- Entry at the new level counts only from candles after the trigger candle: the new level did not exist before its close.
- One candle can cause both steps (close beyond the zone at level 1 and at 1.382).
- "A trade was opened": with the entry rule, the rule opened the trade in an earlier candle. Own points have no entry rule: a touch in an earlier candle counts.
- Perfect (ABCD-29) stays a property of C: measured at level 1.
- D stays the outermost wick since C, also when it is the wick of the trigger candle. The targets, RSI and the reversal band are read at that wick. The trade status starts from the same D.
- A candle with a wick beyond 1.618 × AB ends the steps: without a trade the candidate drops anyway. For own points such a candle then gives no further step.

## Verification
- Failing test first: `formation-rules-extended-lib.spec.ts` 12 of 14 red before the code (the 2 green ones guard behaviour that must not change). Later red runs: the image count for row ABCD-30, the trade block text, the label overlap.
- One new test of mine pointed at the wrong element: the hint of a switch with a label is on the (i) icon, not on the switch. The test was corrected; no expectation was weakened.
- Older tests got the new field (`formation-rules-lib`, `formation-rules-storage-lib`, now 4 x 3 x 2 x 4 x 32 combinations).
- Golden files and `RULE_VERSION` did not change.
- Mutations (local, source restored): (1) the trigger candle and earlier candles count as entry: 1 red. (2) An open trade does not stop the step: 1 red. (3) Early reversal and C leg also on an extended candidate: 1 red. (4) The information row counts in the score: 2 red.

### Review before the PR (`reviewer`)
- Fixed: on an extended trade the chart showed a TP1 from the older D, the status counted TP1 from the entry candle. Failing test first.
- Fixed (speed): with the setting on, a scan was 3 to 4 times slower, the history scan (20 days) 20 to 40 times. Two changes with the same result: the zones of a candle are computed once per search context, and the walk ends at a wick beyond 1.618 × AB.
- Measured on the two long H1 fixtures (`runScan`, mean of 6; history 20 days): off 0.9 to 1.2 s and 0.1 to 0.4 s; on 2.2 to 2.4 s and 1.7 to 4.5 s. The default path has no extra work.
- Not changed here, older behaviour: `closedBeyondEarlier` can return a close beyond a zone that is later than the time it is asked for, when a later slice was measured first.

| Chart (light) | Chart (dark) |
|---|---|
| ![chart light](images/2026-12-12-formation-rules-p6-chart-light.png) | ![chart dark](images/2026-12-12-formation-rules-p6-chart-dark.png) |

| Settings (light) | Settings (dark) |
|---|---|
| ![settings light](images/2026-12-12-formation-rules-p6-settings-light.png) | ![settings dark](images/2026-12-12-formation-rules-p6-settings-dark.png) |

| Card (light) | Card (dark) |
|---|---|
| ![card light](images/2026-12-12-formation-rules-p6-card-light.png) | ![card dark](images/2026-12-12-formation-rules-p6-card-dark.png) |

## Open points
- [ ] Known limit of the 1212-A22.2 test: the case where the other exclusion and the close beyond the zone are on different candles has no test. It could not be built in a hand-made series. The test covers both events on the same candle.
- [ ] A wick beyond 1.618 × AB removes a candidate without a trade (`maxCdAb`, plan 1211-B6.1 "as today"). At stage 1.618 a trade with a later entry (reversal candle) is then strict. The coordinator asks Halil; no change here.
- [ ] Speed with the setting on (numbers above). About half is the zone work, half the entry rule of the extended candidates.
- [ ] `closedBeyondEarlier`: store the candle of the hit and compare it with the asked time (older behaviour, see above).
- [ ] Labels of other forming formations can cover chart labels at the right edge (also without this change).
- [ ] Eye check on the real app (13 to 26 inch).
