---
date: 2026-12-12
author: Claude
type: feature
status: open
pr: [815]
features: [FRM-68]
areas: [frontend, tests, docs]
---

# Formation rules settings, P5: Perfect AB=CD and the mark "senin ayarın" (1208-A8)

## Request
- P5 of the approved plan `2026-12-11-formation-rules-settings-plan.md` (1211-B5.1): the setting Perfect AB=CD (off / mark / only).
- Halil 2026-12-12, 1212-A12.1 = A: the mark "senin ayarın" of the approved prototype comes with P5.

## Change
- `rules.ts`: new field `abcdPerfect` (`off` default), fingerprint key `ap`, row ABCD-29 in `ROW_SETTINGS`, the AB=CD chip counts it, new `ruleChanged(form, id, rules)` for the mark.
- `abcdChecks.ts`: `isPerfect`; bonus row ABCD-29 only when the setting is not `off` and the AB=CD is Perfect; with `only` the search does not see the other AB=CD (not chosen, no priority, not in the trade ledger).
- `CandidateList.tsx`: label "Perfect". `FormationChecklist.tsx` and `FormationRulesShortcut.tsx`: mark `RuleYours` between the row text and the gear.
- `FormationRulesSection.tsx`, `FormationRuleDrawings.tsx`: card "Perfect AB=CD" with three options and a drawing in the AB=CD tab. Texts tr/en/de.

## Decisions
- 1212-A16.1 (coordinator): Perfect is |level 1 - (C + 1.618 x BC)| <= 0.5 ATR(14). The D that the price reached does not count. Perfect is a property of C, so a forming AB=CD shows with `only`.
- The label and the bonus row come together; an AB=CD that is not Perfect gets neither, so its bonus score does not change.
- ABCD-29 is not in `ABCD_CHECK_IDS`: with the default no output changes. Golden files and `RULE_VERSION` did not change.
- The mark follows the applied rules and the same list as the chip (`rulesDiffCountFor`): no mark on LIB-07 while Libra in M15 is off.

## Assumptions
- ATR: the ATR at D, as ABCD-28 takes it. Without a candle after C: the ATR of the last candle. After level 1 is reached, D is taken up to the first candle there, so later candles cannot change the result of a trade. Before that, the ATR moves with D, so an AB=CD at the edge of the tolerance can change.
- Without ATR the AB=CD is not Perfect.
- `only` filters the AB=CD formation only. It does not change the AB=CD inside other formations (C leg, lower-timeframe AB=CD) or the user's own points.
- With `only`, the existing fallback stays: if no valid triple exists, the last three turning points show as an invalid candidate, here only if they are Perfect.

## Verification
- Failing test first: `formation-rules-perfect-lib.spec.ts` 9 of 10 red, `formation-rules-perfect.spec.ts` 6 of 9 red before the code (the green ones guard what must not appear). The browser run used `typescript.ignoreBuildErrors` in `next.config.ts`; the line was removed and is in no commit.
- After the code, three tests of mine were wrong and were corrected: (1) the "forming, C at 70 %" series held a Perfect AB=CD of its own on B, C, D; (2) the history series had no zone at D, so no trade was recorded; (3) the Butterfly and Crab rows share one setting. The browser test for `only` counted candidates, but the card then shows another formation; it now counts AB=CD rows.
- Older tests got the new field: `formation-rules-lib`, `formation-rules-storage-lib` (now 4 x 3 x 2 x 4 x 16 combinations; longest set key 121 characters, limit 200), `formation-rules-settings` (two "Kural kitabı" labels in the AB=CD tab). No expectation was weakened.
- Mutations (local, source restored): (1) Perfect measures the reached D: 2 red. (2) `only` does not filter the choice: 3 red. (3) The mark ignores what counts for the formation: 1 red.

### Gartley drawing fix (1212-A19)
- In the Gartley drawing of P3 the letter "C" and the label "AB=CD %72,8" (also 78.6%) overlapped. The letter now stands left of its point; the label did not move (moved right, it overlapped "88,6%" at 78.6%).
- New check `e2e/fixtures/svg-text-overlap.ts` in `formation-rules-settings` (four depths) and `formation-rules-perfect`. Red before the fix.

| Before | After |
|---|---|
| ![before](images/2026-12-12-formation-rules-p5-gartley-before.png) | ![after](images/2026-12-12-formation-rules-p5-gartley-after.png) |

### Review before the PR (`reviewer`)
- Fixed: the upper pattern of the Perfect drawing did not have the ratios it names (C below its 61.8% line, CD not equal to AB).
- Fixed: the label "Perfect" had its own tooltip inside the tooltip of the candidate button; the hint is now part of the button hint.
- Kept: the mark "senin ayarın" does not look at the timeframe (for example OBO-14 on H4 with Head and Shoulders in M15 on). It follows the chip, as the task says.

| Settings (light) | Settings (dark) |
|---|---|
| ![settings light](images/2026-12-12-formation-rules-p5-settings-light.png) | ![settings dark](images/2026-12-12-formation-rules-p5-settings-dark.png) |

| Card with label (light) | Card with label (dark) |
|---|---|
| ![card light](images/2026-12-12-formation-rules-p5-card-light.png) | ![card dark](images/2026-12-12-formation-rules-p5-card-dark.png) |

| Row ABCD-29 (light) | Row ABCD-29 (dark) | Gartley row (light) | Gartley row (dark) |
|---|---|---|---|
| ![row light](images/2026-12-12-formation-rules-p5-row-light.png) | ![row dark](images/2026-12-12-formation-rules-p5-row-dark.png) | ![yours light](images/2026-12-12-formation-rules-p5-yours-light.png) | ![yours dark](images/2026-12-12-formation-rules-p5-yours-dark.png) |

## Open points
- [ ] Eye check on the real app (13 to 26 inch).
- [ ] P6 (Extended AB=CD): first one question to Halil (plan, "Assumptions to confirm").
