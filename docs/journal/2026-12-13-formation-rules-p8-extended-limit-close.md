---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: [819]
features: [FRM-69]
areas: [frontend, tests, docs]
---

# Extended AB=CD: at level 1.618 the close decides, not the wick (1208-A8 P8)

## Request
- P6 left an open point: a wick beyond 1.618 × AB removed a candidate without a trade, also with Extended AB=CD on.
- Halil, 2026-12-13, 1212-A42.1 = B: at 1.618 the candidate drops on a close beyond the zone.

## When a candidate without a trade leaves the list (Extended AB=CD on)
This is the current rule. The explanation window (E1) can take it from here.
The "line" is 1.618 × AB, measured from C. The "zone" is the zone at the level of the candidate, the same zone that ABCD-22 uses.

| Situation | Result |
|---|---|
| Only the wick goes beyond the line; the candidate is forming or valid | It stays. |
| A candle closes beyond the line; there is a zone at the level and the close is inside it | It stays. |
| A candle closes beyond the zone at the last level (1.618) | ABCD-22: invalid. It leaves the list. |
| A candle closes beyond the line and there is no zone at the level | It leaves the list. The line takes the place of the zone. |
| The entry rule ended it, or the entry opened no trade, or its verdict is invalid; its D is beyond the line | It leaves the list, as before. |

## Decisions
- 1212-A42.1 (Halil): B. Reason: the rule book gives no rule for 1.618. The nearest general rule is that a close breaks a zone (ABCD-22).
- 1213-A6 (coordinator): the exemption from the proportion rule applies only to a forming or valid candidate. Reason: a dead candidate on the screen is against "the search always looks for the current formation" (Halil, 2026-12-02). The first wording of the brief ("each candidate without a trade") was too wide.
- 1213-A7 (coordinator): the stage walk stops when a candle of the formation timeframe closes beyond the line. Reasons: the rule looks at the close, not the wick; after such a close a target at 1.618 is behind the price; the scan is not two times slower. The stop only freezes the walk. It does not make the candidate invalid.
- 1213-A10 (coordinator): a candidate with no zone at its level does not live after a close beyond the line. Reasons: there is a real close; without a zone the line takes its place; a candidate with its target behind the price would stay "forming" without end and hide the current formation. Before P8 the wick removed these candidates, so to keep them was a step back. The setting text does not change.

## Measurement
111 series (the formation fixtures and the two long H1 series), Extended AB=CD on. "Far" = the shown candidate has no trade result and its D is more than 1.618 × AB from C.

First measurement, sampled candle closes (basis for 1213-A6):

| Rule | Far / shown views | Largest D |
|---|---|---|
| Before this change | 0 / 4928 | - |
| A: no candidate without a trade drops on the wick | 1097 / 5407 (914 invalid) | 9.3 × AB |
| Trial: drop when a close broke the zone | 632 / 5258 | 8.2 × AB |
| B: exemption only for forming or valid | 87 / 4957 | 3.5 × AB |

Each candle close:

| State of the code | Far / shown views | Largest D |
|---|---|---|
| B | 337 / 20 076 (78 ended by the entry rule) | 3.5 × AB |
| B and the entry rule check | 252 / 20 049 (14 closed beyond the line with no zone) | 2.7 × AB |
| Final (with 1213-A10) | 237 / 20 043, all forming | 2.7 × AB |

In the final state 15 far views had a close beyond the line. All of them have a zone at the level and the close is inside it.

## Change
| File | Change |
|---|---|
| `lib/formation/abcdChecks.ts` | `abcdStaged`: the wick guard is gone; the walk stops on a close beyond the line. `proportionLost`: a candidate without a trade is kept while it lives (`alive`), only with Extended AB=CD. `alive`: the entry rule waits, no close beyond the line without a zone (`closedPastLineWithoutZone`), verdict not invalid. The zone selection of ABCD-22 is now one function (`levelZonesAt`). |
| `lib/formation/params.ts` | Comment of `maxCdAb`. |
| `i18n/messages/formationRules.ts` | Description of the setting and the limit label of the drawing, tr/en/de. |
| `components/settings/FormationRuleDrawings.tsx` | Comment only. The drawing shows no wick, so it did not change. |

- With Extended AB=CD off, nothing changes. The rule for a finished trade (1123-A) is the same in both states.
- The stage walk does not depend on the selection. A candidate that the search drops can step later and come back when it lives again.

## Speed and the close stop
- Without the wick guard the walk ran to the end of the series. With the setting on, a scan was two times slower. A profile showed 66 % of the time in the zone calculation of `closesBeyondZoneAt`. The close stop removes this.
- With the entry rule on, the close stop now changes no result (20 043 views), because 1213-A10 drops these candidates first. It only saves time. With the entry rule off (test switch) 18 of 19 719 views differ; a test holds one of them.
- `runScan`, mean of 6, two long H1 fixtures (EURUSD, XAUUSD), local Mac:

| State | off | A | B |
|---|---|---|---|
| Before P8 | 0.73 s | 1.84 s | 1.68 s |
| Without the close stop (final rules) | 0.68 s | 4.2 s | 3.6 s |
| Final | 0.72 s | 2.16 s | 1.93 s |

## Observed behaviour
- At 1.382 and 1.618 a long wick often passes the zone near the level. Then the entry rule ends the candidate with ABCD-10, so it drops. It can come back at a later step.
- Change of the shown candidate from one candle to the next and back (A-B-A), 21 740 candle triples: 133 before P8, 130 with rule B (not measured again after 1213-A10).
- With own points, a touch of the level counts as a trade (no entry rule). The wick candle therefore stops the steps there, as before.

## Review before the PR (`reviewer`)
- Fixed: the verdict of the last candle can show "valid" for a candidate that the entry rule had ended for good, or for an entry that opened no trade. `alive` now reads the entry rule first. Failing test first.
- Fixed by the same change: the selection at an earlier candle could differ when a later candle was computed first (`closedBeyondEarlier` keeps a later close). The dead candidate is now stopped before the verdict. Forward and reverse order gave the same selection in 20 961 views. `closedBeyondEarlier` itself did not change.
- Fixed by 1213-A10: a candidate with no zone at its level stayed "forming" after closes beyond the line.
- Test (e) of the brief used a candidate that the entry rule had ended. It now uses a waiting candidate (the wick is on the candle that causes the step to 1.382).

## Verification
- Failing test first for the three rules (wick, entry rule, no zone). The other new tests guard behaviour that must not change. The test for 1213-A7 came after the code; the mutation without the stop makes it red.
- Mutations (local, source restored), red tests: (1) the wick guard back: 2. (2) no exemption: 4. (3) each candidate without a trade is exempt: 6. (4) exemption also with the setting off: 1. (5) a finished trade can be exempt: 1. (6) the walk never stops: 1. (7) the walk stops on the wick in place of the close: 1. (8) no entry rule check: 2. (9) no verdict check after the entry rule: 1. (10) no line rule without a zone: 1. (11) the line rule also with a zone: 1.
- The first test for (5) did not catch the mutation: a finished trade with a stop drops before the proportion rule. The case with an open re-entry window (`sig-diverg-h4-02`) catches it.
- One older test keeps its expectation and got a new title: the candidate now leaves the list because of the close, not because of the wick.
- 1213-A9 (coordinator review): the longer limit label of the drawing is tested in tr, en and de: no text on text or on a zone, and no text outside the drawing (`textOutside` in `e2e/fixtures/svg-text-overlap.ts`). The German text is "Schluss jenseits: Ende".
- CI of PR 819 (shard 3/4) was red in that test: with the wider font on Linux the German label left the drawing (on the Mac it ended 2 px inside). The label is now right-aligned at the edge. Reproduced locally with a wider font before the fix; the local run without that font could not show it.
- No golden file and no `RULE_VERSION` changed.

| Drawing (light) | Drawing (dark) |
|---|---|
| ![light](images/2026-12-13-formation-rules-p8-extended-light.png) | ![dark](images/2026-12-13-formation-rules-p8-extended-dark.png) |

## Open points
- [x] Older behaviour, not changed: `closedBeyondEarlier` can see a close that is later than the time it is asked for (also with the setting off). Repaired: `2026-12-13-abcd22-no-look-ahead`.
- [ ] Eye check on the real app (13 to 26 inch).
