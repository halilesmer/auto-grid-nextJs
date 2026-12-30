---
date: 2026-12-29
author: Claude
type: fix
status: done
pr: [965]
features: [FRM-07, FRM-13, FRM-14, FRM-54, FRM-75, BKT-37, BKT-39]
areas: [frontend, tests]
---

# Formation entry at the candle close and gaps in the history scan (1227-A3.17, 40, 47 and 1229-A1.1)

## Request
Repair findings 17, 40 and 47 of the software audit (`2026-12-27-software-audit-two-passes.md`, 1227-A3), and the open point of PR 953: the scanner does not scan a marked gap again (`2026-12-28-data-layer-audit-findings.md`).

## Cause
| Item | Cause | Result before the fix |
|---|---|---|
| 17 | For the last closed candle, the zone check of the reversal candle used the environment of the scan time (`env.t`), not of the candle close. The scan also runs in the middle of an open H4 candle, and that environment has the newer H1 candles | A closed candle got an entry from candles that came after it. The wrong result stayed in the store of the context. The entry moved to the next candle later |
| 17 | `sig38VetoAtTouch` (Gartley, Bat) had the same pattern for the zone exception of SIG-38 | The block at the touch could change in the open candle |
| 40 | Three paths calculate the result of a trade. Only `runOutcomeCheck` stopped at missing candles. The backward scan (`recheckOpen`) and the forward scan (`runHistoryScan`, `historyTrades`) did not | A stop in the missing candles was not seen, and a target after the gap was written as the final result |
| 47 | The window of the second entry starts with the candle of the first entry. Each lower candle in it counted, also the ones before the touch | A target that the price had reached before the entry closed the window. There was no second entry |
| 1229-A1.1 | `backwardWindow` reads only `scanned_from`. A range with a mark (`partial_from`) counted as done | The mark stayed until the rule version increased |
| Review of this PR | `scanPlan` started 10 days ago when a rule version increased, also when a formation without the increase was last scanned before that | The worker refused each write for that product (409), thus the forward scan failed each time. The version increase of this PR would have caused it |

## Decisions
- `scanPlan` starts at the oldest current cursor when it is older than 10 days.
- 17: the environment of a candle is always the one of its close (`envAtClose` in `xabcd.ts`). Butterfly, Crab, Gartley and Bat use it for the reversal candle; Gartley and Bat use it for SIG-38.
- 40: one rule for the three paths, `barsBeforeGap` in `history.ts`. The candles stop at the start of the first gap after the entry; the entry candle always stays. The trade stays open with `checked_to` at the gap. This applies to all reasons of a gap, also `unavailable`: a permanent gap keeps the trade open.
- 47: the rulebook does not say what a target means that the price reaches before the entry in the same candle. Assumption (coordinator, 1227-A3): it does not count. The candles of the next lower timeframe give the order. If one lower candle has the entry and the target, the target counts only when the order is sure (the candle opens at or past the entry at the price that fills the order, or closes at or past the target). If no lower candle has the touch, the entry candle does not close the window with the target.
- 47: only one lower timeframe is read (SIG-28). M15 and M5 have a shorter history than H4, thus a deeper search would change old results when the data window moves.
- 1229-A1.1: "Uygula" in Backtest scans a marked gap again when it is in the selected range. The scan starts only when all candles from the mark to the recorded end are there. It writes 30-day pieces, then one closing write for the full range, because the worker removes the mark only with one complete write.
- 1229-A1.1: a gap that starts more than 12 months ago is not scanned again, because the candles are not loaded so far back. A gap after the end of the selected range also stays.
- 1229-A1.1: a scan that does not move past the gap is not tried again until the next M15 candle (`gapRetry.ts`, memory of the tab). This applies to the forward scan (Geçmiş, favorites) and to the marked gap.
- The Geçmiş window does not scan a gap that a backward scan left: that gap can need many 30-day pieces, and this window never does a backward scan (BKT-37). It closes the marks of its own forward scan, because it continues at the mark.

## Behavior that changes
- Butterfly, Crab, Gartley and Bat: between two closes there is no entry that the close did not give. A waiting formation can show its entry later than before, but the entry does not move.
- Double top or bottom, Libra and 2618: more second entries, when the price was at the target before the touch in the entry candle.
- History and Backtest: a trade with missing candles after its entry stays open. "Uygula" calculates it again when the candles are there.
- After an increase of the rule version, History and Backtest scan these seven formations again (Gartley, Bat, Butterfly, Crab, double top or bottom, Libra, 2618).

## Verification
| Check | Result |
|---|---|
| New tests before the fix (`run.sh e2e`, 1112 tests) | 17 failed, 1095 passed. 13 of them failed for the reason of the finding |
| The other 4 | Gartley, Bat and the two tests of the M15 pause failed because of the test data (target nearer than the entry; no `localStorage` in Node). The tests were corrected and seen red again: Gartley and Bat with the code of `main` give an entry 2 hours after the close (115.21 and 113.22), and without the pause the scan loads the candles two times |
| After the fix, without the M15 pause (1397 tests, golden tests included) | 1394 passed, 3 failed: Gartley and Bat (old test data) and the test of the pause (expected) |
| Golden files | No change: the fixtures have no such case. The rule versions increase because the output changes for real candles |
| Gartley and Bat with the corrected data, all four formations with the new code | Passed |
| Findings of the review (old start in `scanPlan`, gap out of the range or older than 12 months, mark at the recorded end, spread at the candle open) | 3 tests failed before the fix, passed after it |
| `precheck.sh` | catalog, worker tests, lint and tsc passed; e2e 7254 of 7255 passed. `chart-phone-touch.spec.ts:759` failed (known on this Mac, also on `main`) and passed alone |
| CI of this PR | `settings-revision.spec.ts:37` (PR 964) failed two times. The trace shows a race in the test: `openSetup` saw the old form still open after a save, did not click, and the card closed some milliseconds later. The test now waits until the card is closed. A delayed response (800 ms) did not show the race on the Mac |

## Open points
- The pause until the next M15 candle also applies when the worker only loads the missing candles (`syncing`). The next try can be up to 15 minutes later, although the candles come in some seconds. This follows the decision of the coordinator.
- The next three points are continued in `2026-12-29-entered-trades-candle-gap.md`.
- Records that already have a wrong result stay. The next scan of the range replaces a record only when the rule version of its formation is higher.
- The live path of entered trades and their alarms (`enteredAlarm.ts`, `useEnteredTradesSync.ts`, `enteredTrade.ts` with `recheckLive`) does not look at missing candles. It has the same pattern as finding 40.
- The trade selection of the search (`tradeSelect.ts`) also calculates the state of earlier trades across a gap. It decides which trade is shown, not what is written.
