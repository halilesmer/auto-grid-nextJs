---
date: 2026-12-10
author: Claude
type: feature
status: open
pr: [806]
features: [FRM-07, FRM-12]
areas: [frontend, tests, docs]
---

# Bat and Cypher decisions 1208-A9, 1209-A13/A15/A21

## Request
- Part of the formation review 1208-A4, second step after Gartley (`2026-12-09-gartley-a9-decisions.md`).
- Requirement: each formation works the same on all timeframes.
- Decisions of Halil (2026-12-09): A9.1, A9.3, A13.1, A13.2, A13.3, A15.2, A21.2.

## Solution
| Decision | Change |
|---|---|
| A9.1 | BAT-16 and CYP-14 (M15 exclusion) are deleted. The IDs are not used again. `HARMONIC_PARAMS.excludedTimeframes` is deleted. |
| A13.1 | BAT-08 does not use the AB=CD limit (0.728). The lower limit (0.382, 1 pip) stays. The upper limit is BAT-15: BAT-08 does not hold if C is in the fractal zone of A (same form as GAR-08 and GAR-16). BAT-09 stays required. |
| A9.3 | BAT-17 already measures the timeframe of the formation (`closedBeyondX`). No code change. |
| A13.2 | BAT-18: trend of the next higher timeframe (W1 for D1). BAT-19: reversal candle after D in the next lower timeframe (M5 for M15). Both are `bonus` and `secondary`. |
| A13.3 | If an engulf with volume in the trade direction touches the D level, the stop moves to the far edge of the engulf zone. A candle close beyond it ends the trade. The stop only moves closer (HDL-14). It has no effect after TP1. Bat only. It uses the existing moved-stop mechanism (`defineStopTightening` in `tradeStatus.ts`, `stopMovedBy: 'engulf'`). The emergency stop stays active and visible; if one candle hits it and also closes beyond the engulf stop, the emergency stop applies (review before the PR). |
| A15.2 (SIG-38) | Applies at the Bat D. Exception: BAT-08 and BAT-11 both hold. The logic is shared with Gartley (`sig38BlocksAtTouch` in `xabcd.ts`). |
| A21.2 | CYP-16: reversal candle after D in the next lower timeframe (M5 for M15), `bonus`, `secondary`. SIG-38 does not apply to Cypher. |

- `RULE_VERSION`: BAT 8, CYP 9, ABCD 10, LIB 10. ABCD-16 reads the Gartley and Bat verdict; LIB-09 and LIB-10 read Cypher, Gartley and Bat (`hooks/RULES.md` §4.20). This also covers the Gartley change of PR 802, which did not raise ABCD and LIB.
- A bat that SIG-38 blocks at its entry close stays hidden at later closes (rule B, 1122-A3.2), the same as Gartley.

## Tests
- New: `e2e/mocked/formation-bat-cyp-p2-lib.spec.ts` (D1, H4, H1, M15). On `origin/main` 21 of its 27 tests fail.

## Effects on existing data
- `bat-bad-h4-01`: the search now selects a different candidate (sell, only BAT-14 does not hold, C 76.8 %). The test checks the old points with `checkBatCandidate`.
- `bat-sell-h4-02`: A13.3 ends the old running buy bat: the candle 2025-10-24 16:00 closes beyond the engulf stop. Before, it reached TP1 later (candle 2025-10-27 00:00) and was still running.

## Known limit
- The engulf stop can be at most 1 pip on the profit side of the entry (the zone touches D within the 1 pip tolerance). The rule says "close beyond the engulf", so the code does not change this.
