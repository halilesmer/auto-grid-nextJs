---
date: 2026-12-06
author: Claude
type: fix
status: open
pr: [766]
features: [FRM-60, FRM-08]
areas: [frontend, tests]
---

# Harmonics: the zone rows find the candle of a zone member once per candle list

## Request
Plan 1203-P1 connects five formations to the shared trade core. TDF is the last one (draft PR 763). Its cold scan is too slow for CI. PR 765 (FRM-59) removed about 10 % of the cold cost. Decision 1206-A4 (Halil, 2026-12-06, "A: one more speed step"): apply the technique of PR 765 to the rule B searches of the harmonics and AB=CD (`xabcd.ts`, `abcdChecks.ts`), in a separate PR, with an equal golden. Target: branch + TDF as near to 1.5 s as possible in the Mac browser (M15 cold scan). The profile of PR 765 put about 0.36 s on "harmonic searches of earlier closes".

## Cause
- How it was found: a V8 sample profile of one cold scan of the M15 mock page (main, `DEFAULT_TREND_SETTINGS`, `ZZ_COLD=1`) and temporary counters in `analyzeXabcd` (searches by kind, measurements by kind and time, skipped bases by reason).
- The brief's assumption was wrong. The rule B searches of the harmonics are small: in one cold scan 20 earlier searches (5 formations × 4 time frames), 16 running trades, about 56 ms. Ended bases and bases without entry are already marked once (`endedStore`, `notEnteredStore`: 4706 skips). The technique of PR 765 has no repeated work to remove there. AB=CD costs about 50 ms in total, most of it the environment build of the first formation.
- The 0.36 s are in the search of the current close. It measures each base of the history window with zones (`evaluateFrozenD`): about 2000 measurements on the M15 page (1105 bases of today's pivots, 877 earlier bases).
- Root cause: each measurement checks the zone row (GAR-10, BAT-11, BUT-12, CRB-12, CYP-09). For each member of each zone, `zoneRectAt` found the candle of its fractal with `bars.findIndex` over all candles. Cost per call: members × candles. In the profile: about 130 ms of self time in the two callbacks, the largest single part of the harmonics.
- Other parts (not changed): the Cypher analyzes the Libra a second time for CYP-10 (`librasOf`, about 70 ms in the profile, see open points). The rest (about 130 ms) is spread over about 2600 measurements: no single part above 25 ms.

## Solution
| File | Change |
|---|---|
| `xabcd.ts` | `zoneRectAt` takes the candle of a member from a table time → index (`indexByTime`). The table is built once per candle list and held in a `WeakMap`. Switch `zoneTimeIndex.on` for the equivalence test (`false`: `findIndex` as before). |
| `formation-zone-index-lib.spec.ts` | New test FRM-60: work counter and equivalence. |

## Why
The result does not change, for these reasons:
- For each time the table holds the first index with this time. This is the result of `findIndex`. A time that is not in the list gives `-1`, as before.
- The table is valid for exactly one list. The context copies the candles when it is built (`markGaps`), and each view is a new partial list (`FormationContext.view`, `slice`). Nothing appends a candle or changes the time of a candle after the build. The context also checks that the times increase strictly.
- The harmonics' priority, rule B, ghost rule and ledger do not change.

Rejected alternatives:
- Rule B short cut of PR 765 in `analyzeXabcd`: the measurement shows no repeated work (see Cause).
- Trade-only measurement of the history bases (as AB=CD `tradeOnlyOf`): each of the five formations has one evaluation that returns checks and trade together, and the ledger stores the full candidate. The change touches five rule files and the ledger contents.
- Zone-free measurement first: after the table, the zones cost about 5 ms. A zone-free measurement costs nearly the same as the full measurement.

## Verification
- Red test first: `formation-zone-index-lib.spec.ts` (work) failed on main: 200 calls with three members on 2000 candles read 1 191 000 candles (limit 4400). On this branch: 2600 reads (2000 for the table, then one per member and call), passed.
- Equivalence (`formation-zone-index-lib.spec.ts`): 11 harmonic fixtures, EURUSD H4 and XAUUSD H4+H1+M15. At each close of the window, the scan of the five harmonics (hits with checks, verdict and trade), asked ascending, descending and in random order; then the ledger of the harmonics, and the formation history (`shownTrades`). Equal to the path with `findIndex`. Passed (53 s).
- Mutation: the table was kept per first candle object instead of per list (all views of a series share the first candle, so a table of a short view was used for a longer view). The equivalence test failed (`gar-buy-h4-01`, ascending: first close).
- Full golden: `GOLDEN_FULL_DIR=<dir> npx playwright test formation-scan-golden-lib --workers=1` (compare mode, no `GOLDEN_UPDATE`) in four trees: main (`4718044f`), this branch, main + TDF (`00f101f4`) and this branch + TDF. 118 passed in each tree, 826 result files each. `diff -r` main ↔ branch: no difference. `diff -r` main + TDF ↔ branch + TDF: no difference.
- Then `GOLDEN_UPDATE=1 KEY_MAX=75000 EVALUATED_MAX=6000` on this branch: 118 passed. `formation-scan-golden.json` and `formation-form-golden.json` did not change. `rule-version-check.mjs --base origin/main`: exit 0, the golden of each formation is equal, no new rule version needed.
- All `formation-*-lib` tests, with the history oracle: 2960 passed on this branch (6.5 min), 2996 passed on this branch + TDF (13.7 min).

### Cost (Node)
Tool as in `2026-12-05-rule-b-ended-earlier-bases.md`: four pages (three real page times and the M15 mock page), `DEFAULT_TREND_SETTINGS`, 2 warm-up runs, best of 3. The four trees ran one after the other in 3 rounds. The table shows the sum of the per-page minimum (M15 page in brackets).

| Tree | Cold | Next candle | Same data |
|---|---|---|---|
| main (`4718044f`) | 2253 (568) ms | 1115 (281) ms | 1087 (275) ms |
| This branch | 2191 (547) ms | 1053 (264) ms | 1014 (256) ms |
| main + TDF (`00f101f4`) | 3893 (985) ms | 1678 (438) ms | 1635 (423) ms |
| This branch + TDF | 3665 (922) ms | 1620 (408) ms | 1599 (409) ms |

A fresh process with one cold scan of the M15 page (no warm-up, nearer to the browser worker; 4 rounds): main 909–976 ms, this branch 806–867 ms, main + TDF 1488–1512 ms, this branch + TDF 1351–1564 ms (one outlier; the other three 1351–1408 ms).

### Cost (browser)
M15 mock page, fixed clock 2026-12-04 12:21 UTC, production build of each tree, `data-scan-ms` of the first scan, 2 Playwright workers, 6 runs. Two series; the second in reverse order (load average about 4 in both).

| Tree | Series 1 | Series 2 |
|---|---|---|
| main | 1070–1164 ms | 1178–1300 ms |
| This branch | 892–1030 ms | 993–1214 ms |
| main + TDF | 1712–1816 ms | 1888–1940 ms |
| This branch + TDF | 1617–1739 ms | 1618–1793 ms |

The gain is 6 to 15 %. The target (branch + TDF about 1.5 s) is not met with this change alone.

Note: `next build` type-checks the files in `e2e/`. A temporary measurement spec that imports a name of another tree makes the build fail, and the browser run then reports no result at all. Keep only specs that compile in each measured tree.

## Open points
- [ ] TDF branch: no adaptation is necessary. The patch applies to the TDF branch without conflict (it changes only `xabcd.ts`).
- [ ] Cypher: CYP-10 analyzes the Libra a second time (`librasOf`, about 70 ms in the profile). A shared selection of both Libra runs must keep the recorded verdict of the shown trade (1202-A3.17) for each run; this needs its own equivalence test.
- [ ] Target 1.5 s not met: branch + TDF 1617–1793 ms. Next: the shared measurement of today's TDF bases (TDF session, about 0.2 s in the profile), then measure TDF in CI three times. Other candidates: the 2618 earlier loop (about 0.17 s) and the index build (about 0.11 s).

## Lessons
- Measure the parts by kind before you apply a known technique. The rule B searches of the harmonics were already cached; the cost was in the search of the current close.
- Look for linear searches in code that runs once per measurement. A `findIndex` over all candles is cheap once and expensive 2000 times.
