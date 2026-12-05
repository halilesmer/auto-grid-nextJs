---
date: 2026-12-05
author: Claude
type: decision
status: open
pr: []
features: [FRM-54, FRM-11, FRM-39]
areas: [frontend]
---

# TDF on the shared trade core (1203-P1, step 7)

## Request
Plan 1203-P1 gives OBO, LIB, CDT, 2618 and TDF a trade status, one formation in each PR. OBO (PR 742), LIB (743), CDT (745) and 2618 (748) are done. TDF (trend continuation: flag, rising triangle, bowl, consolidation) is the fifth and last. After this PR a TDF trade has an entry candle and a status. A trade that has ended leaves the current list and enters the record (Geçmiş).

Decisions that apply: 1203-P1.1 a (status `target`), P1.2 (fixed targets), P1.3 (entry on a close: ATR of the entry candle), P1.4 = c and P1.5 = b (P1.13), P1.11 (the flag has two targets, the other forms one), design 1203-D1.1 to D1.4, 1205-A1.1 (Halil, "B: bir mum kaydır", see below), 1205-A1.2 (the move only for a valid base), 1205-A1.3 (Halil, "C: geçerli öne geçer", see below) and 1205-A2.2 (Halil: a draft PR, the scan time is measured in CI before the merge).

## Changes
- `tdfChecks.ts`: the measurement of a base is split in `measureBase` (zones, impulse, break, pause, target, state of each rule) and `evaluate`/`judge` (checks, drawings, verdict). The light candidate (`lightOf`) takes points and trade from the same measurement, so the selection (`compare`, `misses`) and the shown candidate use the same numbers.
- Trade: entry = close of the entry candle, stop = far edge of the zone of the last opposite point of the sub-form (as before), emergency stop (Not-SL) with the ATR of the entry candle.
  - Flag: two fixed targets. TP1 = near edge of the zone of H1, TP2 = mast height (HDL-18 half and half, after TP1 the stop moves to the entry, HDL-15).
  - Triangle, bowl and consolidation: one fixed target (status `target`, P1.11.1 a, P1.11.2, P1.11.3). Consolidation TP1 stays as in the measurement of the base.
  - After the entry nothing excludes a TDF. So an ended TDF (stop or target) leaves the list for the first time (`finishedBefore`). Before this PR it stayed "valid".
- Selection: `analyzeTdf` uses `tradeSearchOf` (full parity with `analyzeXabcd`). The list of today's bases is ordered by sub-form (flag, triangle, bowl, box) and, inside one sub-form, in the order of the measurement. A stable sort with the old comparison (fewest broken rules, then valid before forming before invalid, then the youngest H1) gives the same result as the old two layers (best base of each sub-form, then best sub-form). Rank of the verdict needs the full candidate only when no rule is broken (a base with a broken rule is always invalid), so most bases stay light.
  - `forms` (best base of each sub-form) is built from the same list without the ended and hidden (rule B) trades. Only tests read it, the card shows the selected candidate.
- Earlier bases (P1.5 b): `earlierIndexOf` (per context and time frame), change times = a fractal becomes final (fractal + neighbors). An earlier base counts only if it existed at the close of its entry candle (`aliveAt`, the bases of the first k + 1 candles, once for each entry candle). Without this a base whose last point appeared after the break gave a ghost: the same trade with a different stop.
- Identity of a trade (`TDF_IDENTITY`): H1, C1, F1, L1, FLOOR. S, C2, H2, L2, LOW and HANDLE are not in it (the measurement 1203-P1 showed that the last point of a sequence moves, S moves with the trend). The bowl has H1 only; the other sub-forms carry more points, so the identity separates the sub-forms.
- `HISTORY_FORMS` contains TDF. `RULE_FILES` of TDF list `tradeSelect.ts`. `RULE_VERSION`: only the formations with a changed output go up by one (TDF 5 → 6, OBO 6 → 7, LIB 6 → 7, `2618` 6 → 7). The check of PR 764 (1206-A2.1) compares the golden of each formation (`formation-form-golden.json`): against `main`, 936 keys, TDF 826 keys change, OBO 21, LIB 9, `2618` 4 (only records `rec:`, through 1205-A1.3), the other seven formations 0. Their detection files change (shared files), but their output does not, so their version stays.
- Card: the note under the target value for each sub-form (`formation.trade.targetNote.tdf.*`, tr/en/de) and under TP1 and TP2 of the flag. The TP2 row and the two-target status come from the existing card (`trade.tp2`). D1.4: the line in Geçmiş does not show the sub-form.

## 1205-A1.1: entry moves one candle when the base is final one candle after the break
The last point of a base is a fractal, and a fractal is final only when its right neighbors exist. When the break candle K comes before that, the base does not exist at the close of K. Before this PR the trade of such a base was hidden by rule B (it was not shown at its entry close) and never shown.
- Decision (Halil, 1205-A1.1): entry = close of the first candle at which all points of the base are final (K + n; measured n = 1). That close must still be beyond the edge (same `closesBeyond` test). If it is not, this break gives no entry. The break is the first close beyond the edge, so a later close beyond the edge is not a new break. Entry price = that close, Not-SL with the ATR of that candle. Stop and target do not change. The volume rule (TDF-05) stays on the break candle K (`points.B`). When the base is final at the break (n = 0) nothing changes.
- Limit (1205-A1.2, Halil, accepted by the coordinator): the move applies only when the verdict of the base is `valid`. For every other base the entry stays the break candle as before (rule B hides it, but its trade is followed and ends the base like any trade).
- Why the limit: without it, degenerate triangles (H2 far above the zone of H1, the break is the next candle) entered at K + 1 with a far stop and a far target. They stayed open for months, and the priority of a running trade (1121-A1.3) showed them instead of later valid TDF. Example, EURUSD H1 (real series, `EURUSD_H1_0817_0831`): a buy triangle entered in candle 50 and was shown for 166 closes; the valid sell triangle with entry in candle 221 (the only valid TDF in the real series) was never shown. With "no rule broken" as the limit two valid trades were still lost (`abcd-neg-h4-01`, `but-buy-h4-01`: a base without volume at the break is invalid, but breaks no form rule). With "verdict valid" no valid trade is lost.
- A first version of the limit left a late base that is not valid without an entry. Then its trade was never followed, it never ended, and it stayed the best candidate and hid others. A regression test covers it (`TDF: eine ungültige Basis mit spät reifendem Punkt behält den Einstieg im Bruch …`): it is red when such a base has no entry.
- Does the verdict look ahead? The shown candidate at the close of K + 1 is measured with the candles up to that close. The record measures the same base again in a later scan with all candles. A test changes all candles after the entry candle and shows that the key and the verdict in the record stay the same. The record writes the verdict that the search showed at the close of the entry candle (`recordShown`), a later change of the verdict does not change it.

## 1205-A1.3: a valid candidate goes before an invalid running trade
The priority of a running trade (1121-A1.3) was made for the harmonics: a trade that was entered must not disappear. In the shared selection it also held for a trade whose verdict is invalid. In `tdf-tri-h4-01` an invalid bowl entered in candle 168 has a far stop, keeps running and hid the valid triangle that breaks out in candle 200 (FRM-18 and two tests of `formation-trade.spec.ts` were red in the precheck).
- Decision (Halil, 1205-A1.3 = C): when the best candidate of the last candle is valid, an invalid running trade has no priority. A valid running trade keeps it. Against an invalid or forming best candidate the invalid running trade also keeps it. The verdict is that of the full candidate (`finalize`); it is asked only when a running trade is checked, so no additional `tradeAt` is necessary.
- The loop over the running trades is sorted by entry candle and stops at the first kept trade. The invalid trade is skipped (`continue`), so a valid running trade that entered later still counts. A first version removed the kept trade after the loop; then the valid triangle (entry 200) after the invalid bowl (entry 168) was never examined, and the card showed a variant without a trade. A test covers this.
- Measured before the decision (option b: priority only for a trade shown valid at its entry close): valid TDF in the record 35 → 97, but 500 more rule B searches (`tradeAt` 1676 → 2176) and about 130 ms more cold scan; 560 golden files change. C: valid TDF 35 → 97, forming 12 → 12, invalid 325 → 323 (all shown trades, `shownTrades`); OBO 110 → 124, LIB 197 → 204, 2618 49 → 53, CDT 44 → 44 valid; harmonics unchanged. `tradeAt` 1676 → 1703 (other candidates are checked), the cold scan does not change. Invalid trades are not in Geçmiş: `historyTrades` keeps only trades shown with verdict `valid` at their entry close (`history.ts`).
- The harmonics and AB=CD use their own priority (`analyzeXabcd`, `analyzeAbcd`); C does not apply to them (see "Open").

## Evidence
- Red at `main`: all new TDF cases (26 tests in `formation-ended-trade-drop-lib.spec.ts` and `formation-tdf-record-lib.spec.ts`), green after.
  - Synthetic: flag stop, TP1 then rest at the entry, TP1 and TP2; triangle stop and one target; each buy and sell (mirror). Bowl with a late low: entry in K + 1, and no entry when K + 1 closes back (buy and sell).
  - Real series XAUUSD M15 (the valid TDF of the real series are open trades, so these cases are not valid): stop in candle 560, target in 699, TP1 in 728 and rest at the entry in 745.
- `formation-tdf-record-lib.spec.ts`: `recheck(toRecord(...))` equals the full analysis on every piece of the series, the flag has `tp2`, the other sub-forms none.
- `formation-history-lib.spec.ts`: the oracle (`scanFormations` at every close) and `shownTrades` give the same TDF set on the five synthetic paths (mirrored), the two late-bowl series, nine TDF fixtures and all other series of the test. The file has 6 tests (the oracle loops over the series inside a test). It needs 11 minutes on the Mac (19 minutes before the cost work).

## Behavior change in existing tests
- `formation-tdf-lib.spec.ts`, synthetic series: the tests that ask `analyzeTdf` for the verdict of a sub-form ran at t = 1e9 over the whole series. In these series the trade ends after the break (target or rest at the entry), so the base is no candidate any more (1202-A3.1). The series now end with the break candle (the entry is in the last candle, the same points and verdicts). Test of the mirrored flag with two time frames: both series end with the break candle.
- `tdf-bad-h4-02` (real series, triangle, TDF-16 ☐): the last point of the base (H2) is final two candles after the break and the verdict is invalid, so the entry stays the break and rule B never shows the trade. The test measures the base with its own points (`checkTdfCandidate`). The test checks the rule rows; the same measurement runs. Coordinator accepted this (1205-A1.1 thread). The other real series test (`tdf-bowl-h4-01`) is unchanged: with the move of the entry the bowl is shown again.
- `formation-trade.spec.ts`: all formations of the page now have a status after the entry, so the two tests for a trade before its entry use a TDF: `tdf-bad-h4-02` at the close of candle 168, a forming triangle (H1, L1, H2) without break. The first choice, `tdf-tri-h4-01` before the break, shows the invalid running bowl there (against a forming triangle it keeps the priority, 1205-A1.3). The assertions and the precondition (the block shows stop and target, no entry) did not change.
- `formation-valid-first-lib.spec.ts` (new): red without 1205-A1.3 (the invalid bowl is shown at the close of the break candle and one candle later), green with it; the second test is also red for the first version of the loop.

## Golden
- Written with `--workers=1`, `KEY_MAX=75000 EVALUATED_MAX=6000`, in two passes. The two passes give the same file and the same full results (`GOLDEN_FULL_DIR`, 826 files).
- Compared with `main` (full results of all 826 scans): OBO (8 files) and LIB (1 file) change only by 1205-A1.3, the other formations have no difference. TDF: 220 keys and 81 walk steps differ only in the trade fields (status, entry candle, one target, emergency stop, TP2); 4 keys also in the entry or its reason; 594 keys, 519 walk steps and 3 pages have a different list of hits (ended trades leave the list, rule B hides trades that were not shown at their entry close, 1205-A1.1 moves late entries).
- Effect of 1205-A1.1 with the limit 1205-A1.2 (measured before the cost work): 5 trades move their entry directly (K + 1); indirectly 9 trades change and the list of valid trades changes by +18 / −13 (another base becomes the best or ends earlier).
- 1205-A1.3 (compared with the same code without it, full results): TDF 68 files (71 scans), OBO 8, LIB 1, no other formation. 59 TDF scans, 7 OBO scans and the LIB scan are "a valid candidate went before an invalid running trade". The other 12 TDF scans and 1 OBO scan are indirect: at an earlier close the valid candidate was shown, so rule B remembers another trade as shown at its entry (a valid trade that was hidden before now runs, or another invalid trade runs).
- The cost work below changes no result: the full results of all 826 scans are equal before and after it (the WIP commit and the final code, `diff -r`).

## Scan cost (P1.14) and the cost work (1205-A2)
After PR 761 (trend tape) the cold scan of the M15 mock page took 3.5 to 3.9 s in the browser with TDF (main 1.0 to 1.2 s). TDF had 1700 searches (1676 for rule B) and 561 000 earlier candidates. The work below brings it down without a rule change; the selection is the same (counters `searches`, `tradeAt` and `earlier` are equal before and after).

| Tree (same Mac, M15 mock page, cold) | Browser `data-scan-ms`, 2 workers, 6 runs | Node, one cold scan in a new process |
|---|---|---|
| `main` | 1167 to 1237 ms | about 990 ms |
| this branch after the rebase on PR 761 | 3546 to 3861 ms | not measured |
| this branch, final | 1924 to 2156 ms (two series: 1943 to 2070, 1924 to 2156) | 1555 to 1625 ms |

The browser runs the scan in a new Web Worker, so the code is not optimized yet (cold JIT). A Node measurement after warm-up runs does not show this; one cold scan in a new process is about 0.8 times the browser value.

TDF code (`tdfChecks.ts`, `tdfForms.ts`):
- An earlier base that can never count is marked once (`LightMemo.never`): not alive at the close of its entry candle, or without a complete trade. The index gets only bases that can give a trade (`mayTrade`: a break in the whole series and alive at `max(break, maturity)`; break and maturity depend only on the candles up to there).
- The bases of a close change only at a change time (a fractal becomes final), so they are computed once for each change time (`basesUpTo`) and used by the index, `aliveAt` and the current bases.
- The measurement of a current base whose break and points are final is the same in a longer list (only the impulse can change: part of the key); it is shared between searches without zones (`measureShared`).
- The status of a trade with fixed targets changes only at TP1 and at the end; it is computed once over the whole series and once for each part (before and after TP1) (`statusOf`).
- The rank needs only the verdict (`verdictOf`, from `judge`); a search of an earlier close (rule B) keeps only trade, points and verdict, so it does not build the full candidate (`shownOf`).
- `peaks` continue from the last stored number of fractals; `zoneAt` stores the zone of a candle (the zone depends only on the candle and its neighbors).

Shared files (the coordinator agreed to each; `tradeSelect.ts` is the decision 1205-A1.3 above, the other three do not change a result):
- `tradeSelect.ts` `tradeSearchOf`: 1205-A1.3 in the loop over the running trades (`outranked`).
- `tradeSelect.ts` `earlierIndexOf(...).retire` (1205-A2, path 1): TDF takes out of the index an earlier base that never counts (`LightMemo.never`: not alive at the close of its entry candle, or without a complete trade). Both reasons are fixed, whatever close is asked, so the result does not depend on the order of the searches. The base goes out of every later query and step; the spans of the other bases, their order (`seq`) and `maxLen` stay. A rebuild of the index (an earlier window) forgets it, and TDF skips the base itself (`memo.never`). The test `formation-tdf-retire-lib.spec.ts` asks the closes of four series in a mixed and in a random order, with and without `retire`: same result, same counters `earlier`, `searches`, `tradeAt` and the same record for each request; `listed` is lower with `retire`.
- After PR 765 (1205-A2.5) TDF measures through `index.measure(...)` with `frozenEnd: true`, like OBO and 2618: an earlier base whose trade ended before the last candle is not measured again in later searches (`active`); the full list (`all`) and the bases of one entry candle (`ended`, for Hayalet) are measured only when needed. `retire` stays inside the light measurement.
- `shownTrade.ts` `noteInto`: the key of a noted candidate (`tf|tradeKey|pointsKey`) is built once for each candidate object (same time frame, same point names). The fields of the key do not change after a candidate is built (a search of the assignments shows only assignments inside the function that builds the candidate, before it returns). In tests `noteIdCheck` builds the key again and compares it (on in the golden and the history test; a test shows that it finds a change).
- `reasons.ts`: in an environment without zones (rule B) the views are a `LazyMap`, like trends and fibs: a view that nobody reads is not sliced. `LazyMap` now iterates in the order of construction. All readers use `get`/`has`; one test reads `keys()` and compares the order.
- `sig.ts` `recordPivots`: the record pivots of a divergence with a running maximum instead of a copy of the prefix for each pivot (O(P) instead of O(P²)). A property test compares old and new on 5000 random sequences (equal prices, one side only, empty, NaN).

Not done: lazy bonus rules in `measureBase` (the closures cost as much as they saved); excluding the never-counting keys from the index query through `current` (20 ms less, but the index work test FRM-56 `indexed ≤ 2·listed` fails).

## Open
- 1205-A2.2: the cold scan of the M15 mock page is about 2.0 s in the browser, at the limit of the condition (< 2 s). The PR is a draft; CI runs three times and the `data-scan-ms` of the tests that wait for a full scan with the default 7 s are logged (temporary log lines, removed before the merge). The rest of the TDF cost: measurement of current bases without a break (they depend on the last candle), the build of the index (one `sidedBases` for each change time), and the shared index query.
- 1205-A1.3 applies to the shared selection (OBO, LIB, CDT, 2618, TDF). The harmonics and AB=CD use their own priority rules (`analyzeXabcd`, `analyzeAbcd`); there an invalid running trade still goes before a valid candidate.
- Against a forming best candidate an invalid running trade still keeps the priority (1205-A1.3 as decided).
- Copies: no new copy files. The late-maturity function (`matureAt`) reads the points of a base; if the bases in `tdfForms.ts` get a new point, it must follow.
- P1.15 (Libra: does the entry wait for the final P3?) is a separate question and a separate PR.
