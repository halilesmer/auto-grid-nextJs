---
date: 2026-12-09
author: Claude
type: feature
status: open
pr: []
features: [FRM-05]
areas: [frontend, tests, docs]
---

# ABCD-28: D near a BC inversion

## Request
- Part of the formation review 1208-A4. Decision 6.2.6 = A (Halil, 2026-12-08): a new bonus rule ABCD-28, "D is near a BC inversion of 1.618, 2.0 or 2.618".
- The levels are an assumption of Claude. In a pure AB=CD, D is at the BC inversion 1/r (r = retracement of C).
- Decision 6.2.1: ABCD-10 stays a required rule.
- 6.2.7: test whether a wick beyond C after C, before the trend turns, is detected.

## Solution
| File | Change |
|---|---|
| `lib/formation/abcdChecks.ts` | `ABCD-28` (bonus, assumption). Target of level k: D = C + k × (B − C). D is "near" when the distance is at most `nearAtr` × ATR(14). |
| `lib/formation/params.ts` | `ABCD_PARAMS.bcInversion = [1.618, 2, 2.618]`. |
| `lib/formation/ruleTexts.ts` | Rule text in tr, en and de. |
| `lib/formation/ruleVersion.ts` | ABCD 8 to 9. The golden hash of ABCD changed. |
| `docs/formation-rules-explainer.md` | Section 8 says the rule is in the code. |

- D and the ATR are the same as in ABCD-11: the outermost wick D and the ATR of the formation timeframe at that candle.
- Without D or without ATR the rule cannot be measured. The value is the factor k of the nearest level.
- The rule is a counter only. Verdict, entry, stop and target do not change.

## Measurements
Dumps before and after (`GOLDEN_FULL_DIR`, 826 files). After ABCD-28 is removed from the new dumps, they are equal to the old dumps: 0 differences in verdict, `invalidBy`, trade, drawings and other checks.

| Timeframe | ABCD-28 met | unmet | unmeasurable |
|---|---|---|---|
| H4 | 360 | 870 | 0 |
| D1 | 16 | 43 | 0 |
| H1 | 2 | 7 | 0 |
| M15 | 0 | 3 | 0 |

The numbers count candidate entries in the dumps (fixture runs and candle-by-candle runs), not different candidates. Every fixture has an ATR; the unmeasurable case is tested with a synthetic series.

## 6.2.7: wick beyond C before the trend turns
- Series: A 100, B 130, C 114 (sell), D 144; one candle in the D leg gets a low of 113 (below C) and keeps its close.
- With fixed points (`checkAbcdCandidate`) ABCD-02 stays met and ABCD-26 stays unmet. This is by design: the function measures the points as given.
- In the search (`analyzeAbcd`) the trend model takes the wick as the new turning point: C moves to 113 at the wick candle (the 1st, 2nd or 4th candle after C). Without the wick, C stays 114. A wick after D does not move C.
- Result: no open gap. Halil was not asked for a decision. Regression tests in `formation-abcd-lib` (`6.2.7: C in der Suche`).

## Changed test expectations
None. New cases in `formation-abcd-lib` (6.2.7 search tests and ABCD-28: three levels, the border of 0.5 ATR inside and outside, not measurable, value, mirror, bonus kind).

## Open points
- [ ] The rule book needs a line for ABCD-28 (the file is outside the repository).
