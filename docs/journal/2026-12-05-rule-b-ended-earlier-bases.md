---
date: 2026-12-05
author: Claude
type: fix
status: open
pr: [765]
features: [FRM-59, FRM-56, FRM-57, FRM-08]
areas: [frontend, tests]
---

# Rule B: ended earlier bases are measured only once

## Request
Plan 1203-P1 connects five formations to the shared trade core. TDF is the last one (draft PR 763). Its cold scan is too slow for CI: 41 tests failed and 6 were flaky, all at the 7 s wait for the scan. On the Mac the browser M15 cold scan took 1.89–2.04 s (main 1.17–1.24 s). Decision 1205-A2.5 (Halil, 2026-12-05, "A"): design the rule B searches of earlier closes again, in a separate PR, with an equal golden. Target: branch + TDF about 1.5 s in the Mac browser.

## Cause
- Symptom: rule B (1122-A3.2) runs a full search at the close of each earlier entry. On the M15 mock page with TDF this is about 1700 searches in one cold scan.
- How it was found: exclusive timers in `tradeSearchOf` (measure, selection, ledger) and in the earlier loops of TDF and 2618, then counters of the earlier candidates by state.
- The first estimate of the brief was wrong. The brief expected the environment build (about 1.7 ms per search, `sma`). After PR 761 (`TrendTape`) the environment of all earlier searches costs 5 ms in total.
- Root cause: each earlier search got all earlier bases of its history window from the formation (TDF about 225 per search, 2618 about 390). The formation measured each one, and the selection filtered, sorted and noted each one.
  - On the M15 page with TDF, 95 % of these candidates had a trade that ended before the last candle: TDF 233 174 of 246 634, 2618 147 998 of 161 285.
  - An ended candidate is never in the priority list (`open`). Only the ghost rule and the ledger read it.
  - The running candidates were few: about 10 per search for TDF, about 26 for 2618.
  - Time share (Node, branch + TDF, one cold scan of 1.64 s): the earlier searches took about 0.84 s. Of this, the work on earlier candidates (index query, formation loop, selection, ledger) took about 0.74 s.

## Solution
| File | Change |
|---|---|
| `tradeSelect.ts` | `EarlierSpec.frozenEnd`: the formation promises that an ended trade stays ended (its `memo.done`). The index records the end candle and the entry candle of an ended trade (`Seen.ended`, `Seen.entry`). New `EarlierIndex.measure(query, light)`: it measures only the bases without a recorded end before the last candle (`active`). The other bases keep their place in the window (base and `young`, in parallel lists); `all()` sorts all places and measures the rest with the same `light`; `ended(entryIdx)` measures only the places whose ended trade has this entry candle. `Measured` gets `all` and `ended`. The selection takes `open` from `earlier`; the ghost rule reads `ended(entryIdx)`. Counter `completed` (full lists built). Switch `earlierLazy` for the equivalence test. |
| `tradeSelect.ts` | The index queries of a measurement are recorded (`record`). The ledger replay plays them back (`replay`): the same bases in the same order, also when the index was built again in between. |
| `shownTrade.ts` | `deferMeasured`: an isolated context (formation history) notes at once, as before. Another context (the page) stores a replay of an earlier search instead of the lists. The replay measures again when somebody reads the ledger. `isolatedShown`. |
| `oboChecks.ts` | The earlier measurement uses `index.measure` with `frozenEnd`. |
| `f2618Checks.ts` | The earlier loop skips a candidate whose `memo.done` ended before the last candle. It keeps the skipped candidate for the ghost rule when `lightOf` would return it (touch in the history window and before the last candle). The full list runs the loop again and takes the candidates that it already measured. |
| `formation-earlier-lazy-lib.spec.ts` | New test FRM-59: work counter and equivalence. |

LIB and CDT do not change: their light candidates have no `memo.done`, and they have few earlier searches.

## Why
The result does not change, for these reasons:
- `tradeAt(t)` is still the full selection at close t. The number of earlier searches does not change.
- An ended trade stays ended. When `light` returns a trade that ended before the last candle, the formation keeps this candidate (`memo.done`, the same condition). Every measurement with a last candle after the end returns this candidate or none. The formations already use this contract. Thus a base with a recorded end before the last candle gives no running candidate.
- `earlier` is the full list without these bases, in the same order (same `young` and `seq`). Thus `open` is the same array, and the priority, the same-candle rule and the tie order are the same.
- The ghost rule reads only ended candidates with the entry candle of the checked trade. `ended(entryIdx)` gives all candidates of the full list with that entry candle and an end before the last candle: an unmeasured place has a recorded ended trade, and its entry candle does not change (`memo.done`). The order does not matter for the ghost rule (`some`).
- The ledger reads the full list. In an isolated context `all()` measures it directly after the measurement, with the environment of the search, as before.
- The ledger replay uses the recorded queries. Thus it gets the same bases in the same order, also after a new build of the index (an earlier window resets the index, and `seq` then follows the new build).
- The history (`history.ts`) isolates its context. There each search notes at once, as before.

Rejected alternatives:
- One forward pass over the series (brief). The profile showed no shared work that a forward pass removes: the environment is already cheap, the recursion already completes in ascending order, and each close still needs its own selection.
- Fewer rule B searches (a short cut over earlier priority trades). It needs the ghost rule, the valid-first rule of TDF (1205-A1.3) and the `misses` tie break at each close. This breaks full parity (1203-P1.4 c).
- No ledger notes in page contexts. This changes an API (rejected in PR 761 too).

## Verification
- Red test first: `formation-earlier-lazy-lib.spec.ts` (work) failed on main: 298.6 earlier candidates per search (limit 40; 184 842 / 619). On this branch: 36.1 (22 363 / 619). The full list was built in 79 of 619 searches.
- Equivalence (`formation-earlier-lazy-lib.spec.ts`): 20 fixtures, EURUSD H1, EURUSD H4, XAUUSD M15 and XAUUSD H4+H1+M15. Each close of the window, for each core formation, asked ascending, descending and in random order. Shown trade, ledger (order and content) and `shownTrades` equal to the path without the short cut. Passed on this branch and on branch + TDF.
- Mutation: the index skipped a base whose trade ends exactly in the last candle (`ended > last` instead of `>=`). The equivalence test failed (`obo-buy-h4-01`, descending: shown trade).
- Full golden: `GOLDEN_UPDATE=1 GOLDEN_FULL_DIR=<dir> KEY_MAX=75000 EVALUATED_MAX=6000 npx playwright test formation-scan-golden-lib --workers=1` in four trees: main, this branch, main + TDF (`54a269aa` + `9481fe25`) and this branch + TDF. 118 passed in each tree, 826 result files each. `diff -r` main ↔ branch: no difference. `diff -r` main + TDF ↔ branch + TDF: no difference. The golden file did not change in any tree.
- After the rebase on PR 764 (`afb458df`): the same `GOLDEN_UPDATE` command, 118 passed. `formation-scan-golden.json` and `formation-form-golden.json` did not change. `rule-version-check.mjs`: no new rule version needed for any formation.
- Deferred ledger: a new test reads the ledger of a page context after the scan. The result is equal to the ledger read at once, also when the last two candles of each time frame change in place, and also when a new context with the next candle scans first.
- All `formation-*-lib` tests, with the history oracle: 2953 passed on this branch, 2989 passed on branch + TDF.
- Work counter (M15 mock page, cold scan): earlier candidates per search main 298.6, this branch 36.1, branch + TDF 21.2 (36 543 / 1727; main + TDF 250.0). Full lists built: 8 of 619 searches, with TDF 12 of 1727 (before the ghost change: 818 of 1727). The limit 40 is the number of running candidates per search (about 26 for 2618, about 10 for TDF) with a margin, far below the value before.

### Cost (Node)
Tool as in `2026-12-05-trend-tape-cold-scan.md`: four pages (three real page times and the M15 mock page), `DEFAULT_TREND_SETTINGS`, 2 warm-up runs, best of 3. The five trees ran one after the other in 3 rounds. The table shows the sum of the per-page minimum (M15 page in brackets). TDF trees are on the base before PR 764.

| Tree | Cold | Next candle | Same data |
|---|---|---|---|
| Before OBO (`e5c8ef9d`) | 901 (236) ms | 859 (218) ms | 722 (187) ms |
| main (`d2a3ac8d`) | 2468 (646) ms | 1069 (272) ms | 1045 (264) ms |
| This branch | 2217 (558) ms | 1120 (278) ms | 1077 (273) ms |
| main + TDF | 4137 (1059) ms | 1635 (408) ms | 1618 (408) ms |
| This branch + TDF | 3886 (970) ms | 1654 (421) ms | 1676 (428) ms |

- Cold: −10 % on main, −6 % with TDF. Next candle and same data: +1 to +5 % (recording of the index queries and the parallel place lists; few earlier searches run in these modes).

### Cost (browser)
M15 mock page, fixed clock 2026-12-04 12:21 UTC, production build of each tree, `data-scan-ms` of the first scan, 2 Playwright workers, 6 runs. Two series; the second in reverse order. In the second series the load average rose to about 7 during the last two trees (another session).

| Tree | Series 1 | Series 2 |
|---|---|---|
| main | 1159–1228 ms | 1408–1470 ms |
| This branch | 1036–1138 ms | 1244–1413 ms |
| main + TDF | 1987–2120 ms | 1983–2171 ms |
| This branch + TDF | 1837–1950 ms | 1722–1831 ms |

The target (branch + TDF about 1.5 s) is not met. The gain is 8 to 13 %.

### What remains of the cold cost (branch + TDF)
V8 sample profile of one cold scan of the M15 page (about 1.54 s with the profiler); the earlier searches take about 0.64 s:
- TDF measurement of today's bases at each earlier close (`lightOf` → `measureShared`): about 0.2 s.
- 2618 earlier loop over pairs, H2 and impulse ends (`collect`): about 0.17 s. It visits each candidate, also the skipped ones.
- Harmonic searches of earlier closes (`xabcd.ts`, own rule B, not changed): about 0.36 s in total.
- Index build (`basesAt` at the change candles of TDF): about 0.11 s.

## Open points
- [ ] TDF branch: rebase on this PR (and on PR 764). The TDF measurement uses `index.measure` with `frozenEnd` and returns `all` and `ended` (patch in the shared notes, `1205-A2.5-olcum/`). Then measure CI again.
- [ ] Target 1.5 s not met. Candidates for the next step: today's TDF bases at earlier closes, the 2618 loop (a cursor that skips ended impulse ends), the harmonic searches of earlier closes.

## Lessons
- Measure again before a structural change. The brief named the cost of PR 761's time; after PR 761 the cost was in another place.
- Count the candidates by state, not only by number. The split "ended / running" showed the redundant work at once.
- Count each lazy path too. The first version built the full list in half of the TDF searches (ghost rule), so the gain was almost zero until the counter `completed` showed it.
- An exclusive timer shows where time is spent, not what a change removes. The timer put 0.74 s on earlier candidates; the change removed about 0.12 s, because most of that time was the index walk and the formation loops, which still run.
