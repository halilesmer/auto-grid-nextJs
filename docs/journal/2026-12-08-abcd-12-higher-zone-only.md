---
date: 2026-12-08
author: Claude
type: decision
status: done
pr: []
features: [FRM-05]
areas: [frontend, tests]
---

# ABCD-12 counts only zones of a higher timeframe

## Request
- 1208-A6.3.2, part of the formation review 1208-A4 (requirement: each formation works the same on all timeframes).
- On D1, ABCD-12 counted the own D1 zone as a zone of the higher timeframe. On H4, H1 and M15 only a zone of a higher timeframe counted.

## Cause
- The rulebook line of ABCD-12 says: the zone at D comes from the next higher timeframe "or from D1 and higher". The code read this literally: `isHigher` included D1 for every formation timeframe, also for D1 itself.
- The source of the line is a lesson example on H4, where D1 is the higher timeframe. The lesson does not count the own timeframe of the formation.
- The reason G10 in `reasons.ts` already counts only strictly higher timeframes.

## Decision
- **Decision (Halil, 2026-12-08, option A):** ABCD-12 counts only zones of a timeframe higher than the formation timeframe, on each timeframe the same rule. On D1 there is no such zone (W1 has no fractal zones, FRZ-27), so ABCD-12 is unmeasurable on D1. It is a bonus: the verdict does not change.
- Options not chosen: B (A plus fractal zones on W1; changes the W1 decision of 2026-11-02), C (keep the literal reading).
- M15 keeps the H4 zones: every higher timeframe counts. The literal rulebook text would count only H1 and D1 for M15.

## Solution
| File | Change |
|---|---|
| `lib/formation/abcdChecks.ts` | `isHigher` is only "rank lower than the formation timeframe". ABCD-12 is unmeasurable when no higher timeframe is loaded and no higher zone is near; on D1 always. |
| `e2e/mocked/formation-abcd-lib.spec.ts` | Two D1 cases: the own D1 zone meets ABCD-10, ABCD-12 stays unmeasurable; the same with W1 loaded. |
| `lib/formation/ruleVersion.ts` | `RULE_VERSION.ABCD` 5 → 6. |
| `e2e/fixtures/formation-scan-golden.json`, `formation-form-golden.json` | Rewritten (`GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000 ... --workers=1`). |
| `docs/features/features.yaml` | FRM-05 text and test list. |

## Verification
- Red before the code: both D1 cases failed (ABCD-12 met instead of unmeasurable).
- Green after: `formation-abcd-lib.spec.ts` 203 passed; `tsc --noEmit` and `eslint` on the changed files clean.
- Golden before the rewrite: 12 of 118 failed (9 D1 fixtures and the three page runs), only the ABCD hash.
- Full JSON of all 826 golden keys, old and new code, compared: 59 keys differ. The only difference in them is the state of ABCD-12: 28 × met → unmeasurable, 31 × unmet → unmeasurable. No other check, field, verdict, trade or formation. In `formation-form-golden.json` only the ABCD hash changed (59 of 936 keys).
- After the rewrite: `formation-scan-golden-lib.spec.ts` 118 passed.
- `scripts/features/precheck.sh` after the merge of `origin/main` (PR 787): catalog, worker, lint, tsc and e2e OK; e2e 5771 passed, 0 failed, 0 flaky.

## Open items
- 1208-A7 (Halil, 2026-12-08): after the formation review, in a separate session: an explanation of the formation rules (what a rule is, how required rules and bonus rules are set) as a page and at the formation as a button or tooltip. Visible UI: design first, i18n in all languages.
- The rulebook line of ABCD-12 still has the literal text "or D1 and higher". The decision above is the valid reading.
