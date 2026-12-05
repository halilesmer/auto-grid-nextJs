---
date: 2026-12-05
author: Claude
type: fix
status: open
pr: []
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
| `tradeSelect.ts` | `EarlierSpec.frozenEnd`: the formation promises that an ended trade stays ended (its `memo.done`). The index records the end candle of an ended trade (`Seen.ended`). New `EarlierIndex.measure(query, light)`: it measures only the bases without a recorded end before the last candle (`active`). The other bases keep their place in the window (`young`, `seq`); `all()` sorts all places and measures the rest with the same `light`. `Measured` gets `all`. The selection takes `open` from `earlier` and builds the full list only for the ghost rule. Counter `completed`. Switch `earlierLazy` for the equivalence test. |
| `tradeSelect.ts` | The index queries of a measurement are recorded (`record`). The ledger replay plays them back (`replay`): the same bases in the same order, also when the index was built again in between. |
| `shownTrade.ts` | `deferMeasured`: an isolated context (formation history) notes at once, as before. Another context (the page) stores a replay of an earlier search instead of the lists. The replay measures again when somebody reads the ledger. `isolatedShown`. |
| `oboChecks.ts` | The earlier measurement uses `index.measure` with `frozenEnd`. |
| `f2618Checks.ts` | The earlier loop skips a candidate whose `memo.done` ended before the last candle. The full list runs the loop again and takes the candidates that it already measured. |
| `formation-earlier-lazy-lib.spec.ts` | New test FRM-59: work counter and equivalence. |

LIB and CDT do not change: their light candidates have no `memo.done`, and they have few earlier searches.

## Why
The result does not change, for these reasons:
- `tradeAt(t)` is still the full selection at close t. The number of earlier searches does not change.
- An ended trade stays ended. When `light` returns a trade that ended before the last candle, the formation keeps this candidate (`memo.done`, the same condition). Every measurement with a last candle after the end returns this candidate or none. The formations already use this contract. Thus a base with a recorded end before the last candle gives no running candidate.
- `earlier` is the full list without these bases, in the same order (same `young` and `seq`). Thus `open` is the same array, and the priority, the same-candle rule and the tie order are the same.
- The ghost rule and the ledger read the full list. `all()` measures it with the environment of the search, before the next search changes anything.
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
- Golden (`--workers=1`, compare mode): 118 passed. All hashes of all formations are the same.
- TODO

### Cost
TODO

## Open points
- [ ] TDF branch: rebase on this PR. The TDF measurement uses `index.measure` with `frozenEnd` (patch in the shared notes, `1205-A2.5-olcum/`). Then measure CI again.

## Lessons
- Measure again before a structural change. The brief named the cost of PR 761's time; after PR 761 the cost was in another place.
- Count the candidates by state, not only by number. The split "ended / running" showed the redundant work at once.
