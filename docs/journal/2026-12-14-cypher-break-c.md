---
date: 2026-12-14
author: Claude
type: fix
status: done
pr: []
features: [FRM-12]
areas: [frontend]
---

# Cypher stays valid after the trend breaks C

## Request
After the C-break rule for Gartley, Bat, Butterfly and Crab (1213-A3, journal `2026-12-13-harmonic-break-c.md`), Halil asked to examine the other formations for the same defect. Cypher had it. Halil decided (1214-A1): add the same rule to Cypher.

## Cause
`cypChecks.ts` had no rule that looks at the price after C. The exclusions were only CYP-11 (close beyond the C limit) and CYP-15 (close beyond the B limit). D is the outermost wick after C (`extremeAfter`). Thus a Cypher stayed with a D that came after a new extreme beyond C.

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/cypChecks.ts` | New exclusion CYP-17 (assumption): `harmonicBreaksC(trend, s, freeze?.idx)`, the same as GAR-24. The limit is the entry candle (`harmonicFreeze`). Without an entry, each trend change after C counts. When ☑, the verdict is `invalid`. CYP-17 is not part of `misses`, the same as GAR-24. The `freeze` calculation moved before the verdict; its value did not change. |
| `ruleTexts.ts` | CYP-17 uses the text of GAR-24 (tr/en/de). |
| `e2e/mocked/formation-harmonic-break-c-lib.spec.ts` | Cypher case: X 100, A 130, B 115, C 139, L 110, H 148, D 108.35 (☑, invalid). The same points without L and H (☐). |

CYP-14 is not used again: it was removed in 1208-A9.1.

## Why
The same reading as ABCD-26 and 1213-A3. Only a trend change that the trend model confirms counts. A single wick beyond C does not count.

## Changed tests
- `formation-bat-cyp-p2-lib.spec.ts`: the list of rule IDs ends with CYP-17.
- Golden files: only the CYP hashes changed (701 keys). LIB (LIB-09 reads Cypher) did not change. RULE_VERSION: CYP 12.
- Test series: with H 142 (3 above C), the trend did not turn up after L, and CYP-17 stayed ☐. With H 148, the trend turned up at candle 89 with the reference C 139.

## Open
- Shoulder-head-shoulder (OBO): possible gap. The right shoulder does not have the "no peak beyond the head in between" check that the left side has (`obo.ts`). It is not measured whether this shows in a scan. Halil did not decide this.
- The gaps of 1213-A3 stay open (Gartley/Bat without a trend change, Crab with late pivot confirmation).

## Verification
- New Cypher test before the rule: failed. After the rule: 9 of 9 tests in the spec passed.
- All `*-lib.spec.ts` files (local config without web server): 4520 passed, 116 failed (115 golden, 1 `formation-bat-cyp-p2`). After the updates: golden, `formation-bat-cyp-p2` and the new spec passed (162 tests). `rule-version-check.mjs`: exit 0.
