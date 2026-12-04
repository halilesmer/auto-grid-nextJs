---
date: 2026-12-04
author: Claude
type: fix
status: done
pr: [756]
features: [FRM-06, FRM-08, FRM-15, FRM-19]
areas: [frontend]
---

# Double top: no trend turn against the formation between H1 and H2 (CDT-06)

## Request
Halil showed a buy signal "Çift tepe/dip" on USDCAD H1. He said that it is not a double bottom: the part between the two bottoms
must not become a trend of its own (a trend line). The task: examine the CDT rules again (decision 1204-A2).

## Cause
The rule book has the rule. CDT-06, second sentence: if the trend of the formation time frame changed after H1 (TRD-17), the return
to the zone is not a CDT any more, but 2618.

The code did not measure this sentence. `cdtCore` in `frontend_nextjs/src/lib/formation/cdt.ts` read only the trend direction at
the H2 candle. On the USDCAD H1 chart the segment colors changed between the bottoms (up, down, up, down). A segment has the trend
color at its end point and a correction keeps the color (`trdPath.ts`, `trendSegments`). At H2 the trend was red again, thus CDT-06
was ☑ and the signal was shown.

Halil's first statement was "no fractal between the bottoms". That is not in the sources: the rule book source answered "yok" to the
question if a large consolidation between the tops shakes the formation (CDT E-8), and the course examples ignore the inner swings.
A trend turn is a different thing and agrees with both statements.

## Decision 1204-A3.2: which turn counts
The trend model (`buildTrend`, `trd.ts`) also records a change for a small zigzag inside a correction: the reference of a change is
the start of the last impulse, and that can be an inner turning point. Two readings were measured on the golden record (118 keys):

| Option | Rule | Golden keys changed |
|---|---|---|
| (a) every turn | any trend change with H1 < k ≤ H2 | 77 |
| (b) large turn | only a change whose reference lies before H1: a close beyond the start of the impulse to H1 | 50 |

Halil chose (b) on 2026-12-04. The first code for (b) also counted changes toward the formation (for a double top: from down to
up). That is not "a close beyond the start of the impulse to H1", and it dropped a documented 2618 case (`f2618-sell-h4-03`, AUDCHF
H4) and two T618 series. The final code counts only the change against the formation (double top: to down, double bottom: to up).

## Solution

| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/cdt.ts` | New `turnedBetween`: CDT-06 is ☐ when the trend model of the formation time frame has a change against the formation with H1 < k ≤ H2 and a reference before H1. Otherwise the old direction check at H2 applies. |
| `frontend_nextjs/src/lib/formation/ruleTexts.ts` | CDT-06 text in tr, en, de also says "has not turned since H1". |
| `frontend_nextjs/e2e/mocked/formation-cdt-lib.spec.ts` | New series `TURNED` (H1 130, fall to 95 closes below 100, 115, 90, rise closes above 115, H2 129.85): CDT-06 ☐, CDT-04, CDT-05 ☑, CDT-15 ☐; also in the mirror test. The inner counter move of the CDT-N case keeps CDT-06 ☑. |
| `frontend_nextjs/e2e/mocked/formation-page-lib.spec.ts` | Expected CDT-06 texts changed to the new texts. |
| `frontend_nextjs/e2e/mocked/formation-cdt-record-lib.spec.ts`, `formation-ended-trade-drop-lib.spec.ts` | The XAUUSD M15 buy with the touch in candle 529 (H1 472, N 518, stop in candle 577) is not a double bottom any more: the M15 trend turns up between H1 and H2 with a close above the start of the impulse to H1. The tests now expect CDT-06 ☐ on that pair and no trade at 529. The sell at 728 (target 752) is unchanged. The synthetic cases keep the stop path. |
| `frontend_nextjs/e2e/fixtures/formation-scan-golden.json` | 35 of 828 hashes changed (see Verification). |
| `frontend_nextjs/src/lib/formation/ruleVersion.ts` | `RULE_VERSION` +1 for 2618, ABCD, GAR, BAT, CYP, CDT, LIB, OBO, TDF (SYS-19: `cdt.ts` is in their rule files; the golden keys with a shared prefix changed, so the exception line is not possible). Only CDT, 2618 and ABCD can change; the others import only `nearEdge` from `cdt.ts`. |
| `docs/features/features.yaml` | FRM-06 description and test step name the new measurement. |

ABCD-24 uses `cdtCore` too (B = H1, D = H2) and gets the same rule. 2618-01 requires a CDT by the CDT form rules (CDT-01 to
CDT-06), thus a 2618 whose double top had a turn against it between H1 and H2 is not a 2618 any more.

## Verification
- Before the fix: the new case `TURNED` failed with CDT-06 "met" instead of "unmet"; the other 52 CDT tests passed.
- Golden record, after the rebase on `origin/main` (8df39711): the full results of the old and the new `cdt.ts` were written with
  `GOLDEN_FULL_DIR` and compared per candidate. 35 of 826 results changed. On candidates with the same points, the only changed
  checks are CDT-06 (☑ → ☐, 3 times) and 2618-01 (☑ → ☐, 2 times). All other differences are a different CDT or 2618 pair in the
  selection, because the old pair lost CDT-06. ABCD results did not change. The number of trades with an entry did not change for
  any formation in the changed results (2618: 137, LIB: 268, TDF: 161 …).
- The real series `f2618-sell-h4-03`, `t618-buy-h4-02` and `t618-bad-h4-01` keep their expectations (they failed only with the first,
  wider code for (b)).
- All `formation-*-lib.spec.ts` after the golden update: 2817 passed, 2 failed (the XAUUSD 529 tests). After their change, the CDT,
  CDT record and ended-trade specs: 80 of 80 passed.
- `scripts/features/precheck.sh`: PRECHECK OK, catalog, worker, lint, tsc, e2e 5183 of 5183 passed, 0 flaky.
- Not verified: the USDCAD H1 chart itself. The trend changes there are read from the segment colors of the screenshot, not from
  data.

## Lessons
- When a rule in the rule book has two sentences, check that the code measures both. A check that reads only the end state misses a
  change in the path to it.
- Do not start a test run in the same message as the edit that it must test. A run of 2736 passed tests was started together with
  the edit and most likely tested the old code; the precheck later showed 83 failures.
- When a decision page describes a rule in words, compare the code with the words before the golden update: the first code for (b)
  was wider than its description.
