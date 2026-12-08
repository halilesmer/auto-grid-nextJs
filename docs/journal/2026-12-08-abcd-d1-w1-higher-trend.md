---
date: 2026-12-08
author: Claude
type: fix
status: done
pr: []
features: [FRM-05]
areas: [frontend, tests]
---

# AB=CD on D1 reads the W1 trend

## Request
- Halil checks all formations one by one (1208-A4). Requirement: each formation must work the same on all timeframes.
- A comparison of the AB=CD PDF of the rulebook with the code (1208-A6) found that AB=CD on D1 never reads a higher trend (1208-A6.3.1).

## Defect
- `abcdChecks.ts` took the higher trend from `neighborTf(env, tf, -1)`. Above D1 there is no context timeframe, so the result was `undefined`.
- Effect on D1 only: ABCD-14 was always unmeasurable, ABCD-21 never occurred, and ABCD-19 never became required.
- Example: a sell against the higher trend and without divergence was invalid on H4 (D1 trend), but valid on D1.
- W1 (built from D1, `2026-11-02-formation-w1-from-d1.md`) was already in every env. That entry did not change `neighborTf` on purpose and named only GAR-19 and CYP-02. AB=CD was outside its scope, not excluded by a decision.

## Solution
| File | Change |
|---|---|
| `lib/formation/abcdChecks.ts` | The higher trend for ABCD-14, ABCD-19 (conditional kind) and ABCD-21 comes from `higherTrendTf`: W1 above D1, otherwise `neighborTf`. Both places: the early check in `evaluate` and the check list. The Fibonacci legs of the higher timeframe (ABCD-15) stay on `neighborTf`, because W1 has no Fibonacci. |
| `e2e/mocked/formation-abcd-lib.spec.ts` | `run` accepts `tf: 'D1'` and W1 rows. Four new cases: the same rows as the H4 cases one level higher (W1 up + no divergence → ABCD-21 met and invalid; W1 up + divergence → ABCD-19 required; W1 down → ABCD-14 met; no W1 → unmeasurable). |
| `docs/features/features.yaml` | FRM-05 text and test list. |
| `lib/formation/ruleVersion.ts` | `RULE_VERSION.ABCD` 4 → 5 (the ABCD golden hash changed, `hooks/RULES.md` §4.20). |
| `e2e/fixtures/formation-scan-golden.json`, `formation-form-golden.json` | Rewritten (`GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000 ... --workers=1`). |

## Verification
- Red before the code: the three cases with W1 failed (ABCD-14 and ABCD-21 unmeasurable); the case without W1 passed.
- Green after: `formation-abcd-lib.spec.ts` 201 passed.
- Precheck before the golden update: 5765 passed, 3 failed. The 3 failures were the three page runs of `formation-scan-golden-lib.spec.ts` (all four timeframes, so D1 with W1). Only the ABCD hash changed; the 110 single-timeframe fixtures and the candle walks stayed equal.
- Full JSON before (old `abcdChecks.ts`) and after, compared hit by hit: 38 hits in each page run, before and after. In each run exactly one hit changed: the AB=CD buy on D1. ABCD-14 unmeasurable → unmet (buy against the W1 trend), ABCD-19 kind bonus → required (divergence met), ABCD-21 unmeasurable → unmet. The verdict stays invalid (other causes). No other formation, no other field.

## Open items from 1208-A6 (not in this change)
- 1208-A6.3.2: on D1, ABCD-12 counts the own D1 zone as a zone of the higher timeframe (`isHigher` includes D1). Other timeframes need a real higher zone.
- 1208-A6.3.3: the reversal candle (ABCD-20) is looked for on the formation timeframe and the next lower one; M15 has no lower one, so only M15 counts. The rulebook names M15/H1 as fixed timeframes.
- 1208-A6.3.4: timeframe numbers from the rulebook (zones per side D1/H4 2, H1 1, M15 1 as assumption; ABCD-25 M1/M5). These change only with a decision from Halil.
- 1208-A6.2: PDF items. BC inversion levels as a filter are neither in the rulebook nor in the code (6.2.6). Whether C must be the lowest point of the correction is only partly measured (ABCD-05, ABCD-26; 6.2.7). Halil says RSI and Wave are the same indicator (6.2.3); in the code they are different (`indicators.ts`: RSI(7) Wilder, Wave = SMA(5) − SMA(35) of the median price).
- Other formations also use `neighborTf` for a higher or lower timeframe (CDT, FIB, SIG, KEI). They are checked in their turn of 1208-A4.
