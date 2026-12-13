---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: []
features: [FRM-69]
areas: [frontend, tests, docs]
---

# Extended AB=CD: at level 1.618 the close decides, not the wick (1208-A8 P8)

## Request
- P6 left an open point: a wick beyond 1.618 × AB removed a candidate without a trade, also with Extended AB=CD on.
- Halil, 2026-12-13, 1212-A42.1 = B: at 1.618 the candidate drops on a close beyond the zone.

## Decisions
- 1212-A42.1 (Halil): B. Reason: the rule book gives no rule for 1.618. The nearest general rule is that a close breaks a zone (ABCD-22).
- 1213-A6 (coordinator): the exemption from the proportion rule applies only to a forming or valid candidate. An invalid candidate drops as before when its D is beyond 1.618 × AB. Reason: a dead candidate on the screen is against "the search always looks for the current formation" (Halil, 2026-12-02). The first wording of the brief ("each candidate without a trade") was too wide.
- 1213-A7 (coordinator): the stage walk stops when a candle of the formation timeframe closes beyond the line 1.618 × AB from C. Reasons: the rule looks at the close, not the wick (1212-A42.1); after such a close a target at 1.618 is behind the price; the scan is not two times slower. The stop only freezes the walk. It does not make the candidate invalid: the close beyond the zone at its stage does (ABCD-22), and then 1213-A6 applies.

## Measurement for 1213-A6
111 series (the formation fixtures and the two long H1 series), sampled candle closes, Extended AB=CD on. "Stale" = the shown candidate has no trade result and its D is more than 1.618 × AB from C.

| Rule | Stale / shown views | Largest D |
|---|---|---|
| Before this change | 0 / 4928 | - |
| A: no candidate without a trade drops on the wick | 1097 / 5407 (914 invalid) | 9.3 × AB |
| Trial: drop when a close broke the zone | 632 / 5258 | 8.2 × AB |
| B: exemption only for forming or valid (chosen) | 87 / 4957 | 3.5 × AB |

## Change
| File | Change |
|---|---|
| `lib/formation/abcdChecks.ts` | `abcdStaged`: the wick guard is gone. The walk stops when a candle closes beyond 1.618 × AB. `proportionLost`: a candidate without a trade is kept while it can still trade and is not invalid (`alive`), only with Extended AB=CD. |
| `lib/formation/params.ts` | Comment of `maxCdAb`. |
| `i18n/messages/formationRules.ts` | Description of the setting and the limit label of the drawing, tr/en/de. |
| `components/settings/FormationRuleDrawings.tsx` | Comment only. The drawing shows no wick, so it did not change. |

- With Extended AB=CD off, nothing changes. The rule for a finished trade (1123-A) is the same in both states.
- The stage walk does not depend on the selection. A candidate that the search drops can step later and come back when it is not invalid.

## Speed and the close stop
- Without the wick guard the walk ran to the end of the series. With the setting on, a scan was two times slower: A 1.84 → 4.1 s, B 1.68 → 3.5 s. A profile showed 66 % of the time in the zone calculation of `closesBeyondZoneAt`.
- The walk now stops on a close beyond 1.618 × AB. Result in 20 076 views for each entry mode: one view differs (`obo-gone-h4-01`, candle 241). There a zone formed after such a close and moved a candidate to 1.618. This step is now gone, and a test holds this case.
- `runScan`, mean of 6, two long H1 fixtures (EURUSD, XAUUSD), local Mac:

| Set | off | A | B |
|---|---|---|---|
| Before | 0.73 s | 1.84 s | 1.68 s |
| After, without the close stop | 0.72 s | 4.1 s | 3.5 s |
| After, with the close stop | 0.68 s | 1.96 s | 1.75 s |

## Observed behaviour
- At 1.382 and 1.618 a long wick often passes the zone near the level. Then the entry rule ends the candidate with ABCD-10, so it drops. It can come back at a later step.
- Change of the shown candidate from one candle to the next and back (A-B-A), 21 740 candle triples: 133 before, 130 after.
- With own points, a touch of the level counts as a trade (no entry rule). The wick candle therefore stops the steps there, as before.

## Review before the PR (`reviewer`)
- Fixed: the verdict of the last candle can show "valid" for a candidate that the entry rule had ended for good, or for an entry that opened no trade. `alive` now reads the entry rule first (`waiting` only). Failing test first. Before the fix, 78 of 337 far views were such dead candidates.
- After the fix, with every candle of the 111 series: 252 of 20 049 shown views have no trade result and D beyond 1.618 × AB. All are "forming". Largest D: 2.7 × AB.
- Fixed by the same change: the selection at an earlier candle could differ when a later candle was computed first (`closedBeyondEarlier` keeps a later close). The dead candidate is now stopped before the verdict. Forward and reverse order give the same selection in 20 961 views. `closedBeyondEarlier` itself did not change.
- Test (e) of the brief used a candidate that the entry rule had ended. It now uses a waiting candidate (the wick is on the candle that causes the step to 1.382).

## Verification
- Failing test first: three new tests in `formation-rules-extended-lib.spec.ts` were red before the code. The other new tests guard behaviour that must not change. The test for 1213-A7 came after the code; the mutation without the stop makes it red.
- Mutations (local, source restored), each at least 1 red: (1) the wick guard back: 1. (2) no exemption: 3. (3) each candidate without a trade is exempt: 3. (4) exemption also with the setting off: 1. (5) a finished trade can be exempt: 1. (6) the walk never stops: 1. (7) the walk stops on the wick in place of the close: 1. (8) no entry rule check: 1. (9) no verdict check after the entry rule: 1 (on data, 333 views change).
- The first test for (5) did not catch the mutation: a finished trade with a stop drops before the proportion rule. The case with an open re-entry window (`sig-diverg-h4-02`) catches it.
- One older test keeps its expectation and got a new title: the candidate now leaves the list because of the close, not because of the wick.
- Older behaviour, not changed: `closedBeyondEarlier` can see a close that is later than the time it is asked for. A new test found the same selection on a shared and on a fresh context for the new series.

- All engine specs (`*-lib.spec.ts`): 4599 passed. No golden file and no `RULE_VERSION` changed.
- 1213-A9 (coordinator review): the longer limit label of the drawing is now tested in tr, en and de: no text on text or on a zone, and no text outside the drawing (`textOutside` in `e2e/fixtures/svg-text-overlap.ts`). The German text is "Schluss jenseits: Ende".

| Drawing (light) | Drawing (dark) |
|---|---|
| ![light](images/2026-12-13-formation-rules-p8-extended-light.png) | ![dark](images/2026-12-13-formation-rules-p8-extended-dark.png) |

## Open points
- [ ] A waiting candidate with no zone at its level stays "forming" after closes beyond 1.618 × AB (14 of 20 049 views): no zone, so ABCD-22 cannot decide. The UI text says that a close beyond the D area drops the candidate.
- [ ] Eye check on the real app (13 to 26 inch).
