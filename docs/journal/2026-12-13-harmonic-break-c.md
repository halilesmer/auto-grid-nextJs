---
date: 2026-12-13
author: Claude
type: fix
status: done
pr: []
features: [FRM-07, FRM-13, FRM-14]
areas: [frontend]
---

# Harmonics stay valid after the trend breaks C

## Request
Halil showed a USOUSD M15 chart with a Butterfly "geçerli" (valid, 5/5). After C, the price fell below B and X, then rose above B and C, and only after that it fell to D. B and C were at illogical places. He first thought that the formation settings had no effect. He then decided (1213-A3): add the ABCD-26 rule to the harmonics.

## Cause
- Formation settings work as designed. The chart line shows the draft (`trendDraft`). The search uses the applied setting (`trend`) only after "Yeniden ara". After the apply, the new trend path had the same X, A, B, C in this part of the chart, so the points did not move.
- `selectBases` takes C from the last 6 pivots (`lookbackPivots`), not only the last pivot. D is the outermost wick after C (`extremeAfter`), also when the trend path made more pivots after C.
- ABCD-26 (2026-11-14) makes an ABCD invalid when the trend turns against the D leg after C, with the reference at C or beyond. No harmonic had this rule. The Butterfly rules BUT-01 to BUT-07 look only at X, A, B, C, the close beyond B and the D level.
- In the chart case, the first low after C already reached Fib 1.272 of XA (estimate from the screenshot), but SIG-38 blocked the entry. Thus no trade ended the formation, and D moved with each new low to 5.27 × XA.

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/xabcd.ts` | New `harmonicBreaksC(trend, shape, entryIdx)`: `trendBreaksC` on the inner A, B, C. The limit is the entry candle of the trade. Without an entry, each trend change after C counts. |
| `garChecks.ts`, `batChecks.ts`, `butChecks.ts`, `crbChecks.ts` | New exclusions GAR-24, BAT-20, BUT-17, CRB-17 (assumption). When ☑, the verdict is `invalid`. They are not part of `misses` (the selection of the points), the same as GAR-18. The Butterfly search drops invalid candidates (1202-A1.1), so it shows the next base. |
| `ruleTexts.ts` | Text in tr/en/de: "The trend turned before the entry and broke C". |
| `e2e/mocked/formation-harmonic-break-c-lib.spec.ts` | Hand-built cases for the four forms, mirror case, break after the entry, and the search. |

## Why
- Same reading as ABCD-26: the trend model confirms the change with the closes of the user's setting. A single wick beyond C does not count.
- The limit is the entry, not the first touch of D. A touch without an entry (SIG-38, entry rule "rsi", target behind the reversal close) does not start a trade. Thus no trade end removes the formation, and without the rule it stays with a D that came after a new extreme beyond C.
- A break of C after the entry is the way to the target and does not count (test "BUT-17 ☐ … nach dem Einstieg").

## Open
- Gartley and Bat: D lies inside X → A. When the leg C → D does not break the trend reference, the trend does not turn towards D. A later rise beyond C then is no trend change, and GAR-24/BAT-20 stay ☐. A rule on a close beyond C would cover this case. Halil did not decide this.
- Crab: in the hand-built case with short legs (6 candles), the trend path confirmed the low after C late. Then the reference of the change was A, not C, and CRB-17 stayed ☐. This is the behavior of the trend model, the same for ABCD-26.
- Cypher has no such rule.
- No check on the real USOUSD M15 candles: the in-app browser has no worker connection. Halil checks the chart after the merge.

## Changed tests
- `formation-entry-level-lib.spec.ts` (FRM-49): the Bat case `bat-buy-h4-01` at 2025-10-21 08:00 was "forming" only because the candle 04:00 closed above C (150.845) and above the A pivot (150.971). That close turned the trend up, and only this change made A an impulse for BAT-01/02 (one candle earlier the Bat was invalid by BAT-01/02). Now BAT-20 makes it invalid. The case moves to 2025-12-11 20:00, a Bat that is forming without a break of C. The purpose of the test (entry level = XA 0.886) stays the same.
- `formation-but-lib`, `formation-crb-lib`, `formation-gar-a9-lib`, `formation-bat-cyp-p2-lib`: the lists of rule IDs, kinds and status contain the new rule.
- `formation-harmonic-valid-first-lib`: on `abcd-breakc-h4-01` (the ABCD-26 case) the Gartley at candle 709 was already invalid; GAR-24 is now in `invalidBy` too.
- Golden files: the hashes of CRB (721 keys), GAR (721), BAT (711), BUT (65) and ABCD (1, ABCD-16 reads Gartley and Bat) changed. RULE_VERSION: ABCD 13, GAR 9, BAT 10, BUT 8, CRB 9.

## Verification
- New spec before the change: 8 of 8 tests failed; the search showed the base X 100, A 130, B 106, C 120.16, D 91.8. After the change: 8 of 8 passed.
- All `*-lib.spec.ts` files after the change (local config without web server): 4501 passed, 130 failed. 117 were golden hashes (rewritten), 7 were `test-scripts-lib` (catalog check before FEATURES.md was regenerated), 6 were the tests above. After the updates, the 7 changed specs passed (428 tests) and the golden spec passed (118 tests).
- `GOLDEN_UPDATE=1` wrote `__keyBuildsMax` and `__evaluatedMax` as 0 (the command needs `KEY_MAX` and `EVALUATED_MAX`). The values from `main` (75000, 6600) are back; the page runs measured 42490 key builds.
- `scripts/features/precheck.sh`: catalog, worker, lint, tsc ok; e2e 6307 of 6310 passed, the 3 failures were the zero limits above. After the fix, `formation-scan-golden-lib.spec.ts` passed (118 tests).
