---
date: 2026-12-12
author: Claude
type: feature
status: open
pr: [814]
features: [FRM-67]
areas: [frontend, tests, docs]
---

# Formation rules settings, P4: shortcut in the formation card (1208-A8)

## Request
- P4 of the approved plan `2026-12-11-formation-rules-settings-plan.md` (1211-B1.1, 1211-B3.1): a header button and a gear icon that open the section "Formasyon kuralları", and the chip "Kural kitabından N fark" in the formation card.
- Also the two open items of P1 and P3: the texts of ABCD-06 and GAR-08 name fixed values; one English quotation mark (1212-A1.3).

## Change
- `components/formation/FormationRulesShortcut.tsx` (new): the card head row (chip and button) and the gear.
- `FormationConditions.tsx` shows the head row below the candidate list, above the trade block. `FormationChecklist.tsx` shows the gear in the last column of a rule row.
- `lib/formation/rules.ts`: `FormationRulesTab` (moved from the section component), `formRulesTab`, `ruleSettingOf`, `rulesDiffCountFor`.
- `store/useSettingsDialogStore.ts`: `showRules(target)`, `ruleTarget`, `clearRuleTarget`. `show`, `hide` and `setSection` drop an open target.
- `SettingsDialog.tsx` selects the tab of the target. `FormationRulesSection.tsx` scrolls to the setting, focuses it, frames it for 3 s and clears the target.
- `lib/formation/ruleTexts.ts`: `ruleText(locale, id, rules)`. ABCD-06 and GAR-08 name the applied values in the card, in the chart hint (`FormationLayer`) and in the image of the formation (`shotData`). With the default rules the texts are unchanged.

## Decisions
- The head row is in the conditions tab, not in the card title: the title bar is 288 px wide and holds the symbol and the formation name. The row is there only when a candidate exists.
- A click on the chip does the same as the header button.
- The chip counts the applied rules, not the draft, and only the settings that the formation reads itself:
  - Gartley counts the AB=CD depth only when `gartleyC` is `abcd`.
  - Libra does not count the H4 sub-switch while Libra in M15 is off.
  - Effects through the rows of another formation are not counted (ABCD-16 and LIB-10 read the Gartley verdict, CYP-10 reads the Libra switches on M15). Cypher has no setting and shows no chip.
- GAR-08 with `abcd` and a depth of 88.6% or 100% says "below Fib 0.886", not "at most": GAR-16 excludes 0.886.
- The gear is on each row of the list in the task, on each timeframe. LIB-07 has an effect of the setting only in M15.
- A locked sub-switch cannot take the focus. Its frame takes the focus.
- The prototype also shows a mark "senin ayarın" on a rule row. It is not in the plan and not built.

## Verification
- Failing test first: with the tests and without the code, 24 of 29 browser tests failed and 5 passed (the tests "no button, no chip" for Bat, Cypher, 2618, CDT and the default). This run used `typescript.ignoreBuildErrors` in `next.config.ts` so that the build could start; the line was removed after the run and is not in a commit. The lib tests failed in `tsc` (missing exports).
- Mutations (local, source restored): (1) Libra counts the H4 switch always: 2 failed. (2) The window ignores the tab of the target: 17 failed. (3) The checklist calls `ruleText` without the rules: 2 failed.
- The test FRM-19 "values flush right" failed with the gear before the value in the DOM. The gear now follows the value in the DOM and stands before it with `order-first`. The test did not change.
- Review before the PR (`reviewer`) found two defects. Both got a red test first, then the fix: (1) a locked section (preferences not loaded) kept the focus away from the setting, because the selector did not see the disabled `fieldset` (`:not(:disabled)`); (2) on a low screen the sticky footer covered 18 px of the marked setting (`scrollIntoView` with `block: 'center'`). The height test uses 720, 640 and 560 px. At 500 px, which is below the 13 inch target, 13 px stay covered.
- Golden files and `RULE_VERSION` did not change.

| Card (light) | Marked setting (light) |
|---|---|
| ![card light](images/2026-12-12-formation-rules-p4-card-light.png) | ![marked light](images/2026-12-12-formation-rules-p4-marked-light.png) |

| Card (dark) | Marked setting (dark) |
|---|---|
| ![card dark](images/2026-12-12-formation-rules-p4-card-dark.png) | ![marked dark](images/2026-12-12-formation-rules-p4-marked-dark.png) |

## Open points
- [ ] Eye check on the real app (13 to 26 inch).
- [ ] The mark "senin ayarın" of the prototype.
- [ ] P5 (Perfect AB=CD), P6 (Extended AB=CD).
