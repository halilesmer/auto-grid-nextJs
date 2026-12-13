---
date: 2026-12-12
author: Claude
type: feature
status: open
pr: []
features: [FRM-69]
areas: [frontend, tests, docs]
---

# Extended AB=CD: option for ended candidates (1208-A8 P7)

## Request
- Halil, 2026-12-12: make the choice 1212-A22.2 a setting, show it with drawings, default A ("bunu ayarlara da koy ve resimli olarak göstermek için kaydet. varsayılan a olsun").
- The choice: does a candidate that another rule ended at level 1 extend on a close beyond the zone?

## Decisions
- 1212-A22.2.1 (Halil approved the design, 2026-12-12): option B applies at each step. A candidate ended at 1.382 does not move to 1.618.
- 1212-A39.2 (coordinator): with Extended AB=CD off, the option stays visible, dimmed and disabled (the pattern of `libM15NeedsH4`).
- 1212-A43.1 (coordinator): on the candle that closes beyond the zone, a failed ABCD-10 is part of that close and does not end the candidate. The close breaks the zone that ABCD-10 used. At 1.382 and 1.618 there is usually no second support near the level, so a literal reading would make step 1.618 almost impossible with B. A failed ABCD-10 on an earlier candle ends the candidate.
- Rule of this PR: with Extended AB=CD off, the option has no effect. Thus it does not count in "N differences from the rule book" and not in the rule fingerprint. If it counted, a user who switches Extended off would not return to the rule book history set.

## Change
| File | Change |
|---|---|
| `lib/formation/rules.ts` | Field `abcdExtendEliminated` (default true), fingerprint key `ee`, one filter `deviates` for the count, the fingerprint and the card chip. |
| `lib/formation/abcdChecks.ts` | `eliminatedByOtherRule`: with option B, `abcdStaged` makes no step for an ended candidate. Search: the exclusion checks of the entry rule on each candle from the touch of the level to the trigger candle. Own points, or level not reached: the verdict at that candle. Only candles up to that candle. |
| `FormationRulesSection.tsx`, `FormationRuleDrawings.tsx` | Sub-option (two choices with hints) and a drawing for each choice. |
| `i18n/messages/formationRules.ts` | Texts tr/en/de. The tab hint and the switch hint now name the new items. |

- A candidate that only waits for the reversal candle is not ended. It extends with A and with B.
- The gear of row ABCD-30 still points to the main switch. Row ABCD-30 exists only on an extended candidate.

## Review before the PR (`reviewer`)
- Fixed: the stored choice B was lost after a reload while Extended AB=CD was off. The store compared two rule sets by their fingerprint, and this PR removed the field from the fingerprint. The store now compares each field. A browser test (reload) was red before the fix.
- Fixed (from the code, not reproduced with data): the check for option B read the first reason that the entry rule had stored, and that reason depends on which time was asked before. The check now measures each candle from the touch of the level itself and does not read the stored reason.
- Fixed: the texts of option B named only level 1. They now also say that a candidate ended at 1.382 does not move to 1.618.

## Observed behavior with B
- A wide candle against the trade often is also the candle that closes beyond the zone. If it touches the new level for the first time and the RSI is at the extreme, ABCD-27 ends the candidate on that candle. With B the candidate then stays. A test shows this case (`BEYOND_1382`).

## Verification
- Failing test first: five new engine tests were red before the code.
- `formation-rules-extended-lib.spec.ts` covers: same candle, other candles, step 1.382, clean candidates, own points, no look ahead, ABCD-10 on the trigger candle and on an earlier candle. This closes the "known limit" in the P6 entry.
- Mutations (local, source restored): (1) ABCD-10 exempt on each candle: 1 red. (2) ABCD-10 never exempt: 2 red. (3) Only the trigger candle is examined: 1 red.
- The older tests got only the new field. No combination count changed. `formation-rules-lib.spec.ts` has an empty value list for the new field, because it gives no fingerprint without Extended AB=CD.
- Golden files and `RULE_VERSION` did not change.
- Speed on the two long H1 fixtures (EURUSD, XAUUSD), one run each set, local Mac:

| Measure | off | A | B |
|---|---|---|---|
| `runScan`, mean of 6 | 0.6 s | 1.9 s | 1.7 to 1.8 s |
| History 20 days, AB=CD only, mean of 4 | 0.2 and 2.2 s | 1.9 and 5.7 s | 1.6 and 1.9 s |

B adds no cost over A: it stops the steps earlier.

| Option A (light) | Option A (dark) |
|---|---|
| ![a light](images/2026-12-12-formation-rules-p7-a-light.png) | ![a dark](images/2026-12-12-formation-rules-p7-a-dark.png) |

| Option B (light) | Option B (dark) |
|---|---|
| ![b light](images/2026-12-12-formation-rules-p7-b-light.png) | ![b dark](images/2026-12-12-formation-rules-p7-b-dark.png) |

## Open points
- [x] Older behavior, not changed: `closedBeyondEarlier` can return a close beyond a zone that is later than the time it is asked for. A new test found the same with the setting off. The test compares only the step and the trade. Repaired: `2026-12-13-abcd22-no-look-ahead`.
- [ ] Eye check on the real app (13 to 26 inch).
