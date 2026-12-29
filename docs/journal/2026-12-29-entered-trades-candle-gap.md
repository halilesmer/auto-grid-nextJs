---
date: 2026-12-29
author: Claude
type: fix
status: done
pr: [969]
features: [FRM-77, FRM-86, BKT-37, FRM-54]
areas: [frontend, worker, tests]
---

# Entered trades and missing candles, repair of old history records (1227-A3.40)

## Request
PR 965 gave one rule to the three history paths: no result is written from after a gap in the candles (`barsBeforeGap`, `2026-12-29-formation-entry-close-and-history-gap.md`). Four open points of that entry were left:
1. The trades that the user marked as entered, and their notifications, do not use the rule.
2. The trade selection of the search (`tradeSelect.ts`) also looks across a gap.
3. Three files show rows that are measured with the data of the scan time. Find out if one of them changes an entry or a result.
4. Old records with a wrong result stay in the history. Find out if a higher rule version repairs them.

## Cause
| Path | Cause | Result before the fix |
|---|---|---|
| Browser, `useEnteredTradesSync.ts` | `recheckLive` got all candles; the list `missing` of the answer was not read | A stop in the gap was not seen, and a target after the gap was written as the state of the mark. The worker accepts a state only forward, so the wrong end stayed |
| Browser, copy of the trade at the click (`recordOfHit`) | The candles of the chart came without `missing`. Without candles, the copy took the state of the scan, which also calculates across the gap | The mark could start with a wrong end |
| Scan service, `enteredCheck` (Telegram, bell) | The service had `missing` from `mergePages` but did not use it. `entered_alarm.py` waits for a gap only when the reason is temporary; it continues for `unavailable` | "TP1 reached" or "stop" was sent from candles after a permanent gap |

## Decisions
- 1: the same rule. The candles stop at the start of the first gap after the entry, for all reasons of a gap (also `syncing` and `unavailable`). The trade stays open there. When the candles come, the next run calculates it again.
- 1: the price of a closed MT5 position (FRM-86) does not need candles. That path did not change.
- 1: the scan now writes `gapAfterEntry` on the state of a trade when candles are missing after its entry. A copy with this field starts open, and the next run calculates it. This also applies when the chart has the candles: the chart does not read the ranges without checked prices (`clean_missing`), the scan does (finding of the review of this PR; test red, then green). The field is not in the golden files, and no rule version depends on it.
- 1: no change in the Python code. The pages with `missing` already get to the service.
- 2: `tradeSelect.ts` sees across the gap, but the rule does not fit there, and the file did not change. The selection decides which trade is shown, it does not write a result. A trade that stays open at a permanent gap would keep its priority: all later formations of that timeframe would be hidden, and the history would not record their trades. A measurement (trade A with its stop in the missing candle and its target after it, trade B later) shows B today; with the rule, A stays shown to the end of the data. Cypher, Gartley, Bat, Butterfly, Crab and AB=CD have their own selection and would behave differently.
- 4: a higher rule version repairs the records, thus the versions of the four formations that PR 965 did not raise go up by one: AB=CD 19, Cypher 16, head and shoulders 18, trend continuation 18.

## How a higher rule version repairs a record
| Step | Behavior |
|---|---|
| Forward scan (Geçmiş, favorites) | Starts again by itself for the last 10 days. The cursor of the formation starts again |
| "Uygula" in Backtest | Scans the selected range backwards from there, at most 365 days, in pieces of 30 days |
| Worker, `_upsert_trade` | A record with the same key and a higher version replaces the old one completely, also an ended one, also back to open. With the same version, a state moves only forward: the wrong end stays |
| A record that the new scan does not find | Is not deleted. In the scanned range it is hidden (`isStaleRow`). Outside, it stays with the label of the old rule |

Cost: approximately 37 to 46 s of processor time in the browser for each product and 182 days. One pass scans all formations with an old version together.

## Read only: rows measured at the scan time
| File | Affects entry or result? | Finding |
|---|---|---|
| `cdtChecks.ts` | **Yes** | `confirmGeometry` reads the confirmation candle of the lower timeframe (CDT-13) from the environment of the scan time and maps it to the last closed candle of the formation. In an open H4 candle, a new H1 confirmation candle gives an entry in the H4 candle before it. When the H4 candle closes, the entry moves to the correct candle. It is the same type of defect as 1227-A3.17 |
| `abcdChecks.ts` | No | The entry uses the environment of the candle close. When the entry candle is the last one, the rows ABCD-10, 12, 13, 20, 22 and 27 are measured with the zones of the scan time until the next close. The verdict of the card can change in that time |
| `xabcd.ts` | No | The entry uses `envAtClose` since PR 965. The reversal rows (GAR-23, BAT-19, BUT-16, CRB-16, CYP-16) are bonus rows |

Measurement (temporary test, not in the repository):
- Double top by hand, H4 with H1: the last closed H4 candle is number 35, and H1 makes the confirmation candle at 123 in the open candle 36. One hour after the close of candle 35: no entry. Two and three hours after it: valid, entry 123 in candle 35. After the close of candle 36: entry 123 in candle 36. The key of a trade contains its entry time, thus a mark or a notification from the open candle belongs to a trade that does not exist later.
- Real candles (XAUUSD H4, H1 and M15; EURUSD H4 and H1): 105 comparisons of a new entry between its close and the next close (19 entries of 8 formations). Entry, stop, target and verdict were the same in all of them. There was one double top in it and no AB=CD.

## Behavior that changes
- An entered trade with missing candles after its entry stays open in the list of the user. It moves to TP1, TP2 or stop when the candles are there.
- No Telegram message and no bell entry from after a gap. When the candles come, the correct event is sent one time.
- After this version, history and Backtest scan AB=CD, Cypher, head and shoulders and trend continuation again.

## Verification
| Check | Result |
|---|---|
| New tests before the fix, scan service (`pytest`, real service process) | 2 failed: "stop" and "TP1" were reported from after a permanent gap |
| New tests before the fix, browser (`run.sh e2e FRM-77`, `FRM-86`) | 8 failed: 2 with the page and the mock worker (`syncing`, `unavailable`), 2 for the copy and the scan field, 4 for `checkEntered`. The test of the scan field first failed because of its data (no daily candles, thus no valid Cypher); it passed after the correction together with the fix |
| Test of the closing price of MT5 | Passed before and after the fix |
| After the fix | FRM-77 29 passed, FRM-86 22 passed, BKT-37 24 passed, `test_entered_trades_alarm.py` with `test_formation_history_db.py` 95 passed |
| Repair by a higher rule version (`backtest-backward-scan-lib.spec.ts`, real Cypher, real scan) | A wrong "+2 R" of the version before becomes "stopped" with "Uygula" when the entry is older than 10 days. With the same version it stays wrong (control) |

## Open points
- `confirmGeometry` in `cdtChecks.ts` (see above) is not repaired here. The repair changes the output, thus it needs a higher rule version for double top and bottom.
- After a permanent gap (`unavailable`, for example more than 96 hours without candles for a stock index at Easter) an entered trade stays open and sends no TP or stop message. Only a closed MT5 position ends it, or the user removes it.
- The card and the chart still show the state that the search calculates across the gap, with the hint about missing candles. Only the mark, its copy and the notifications stop at the gap.
- A mark that already has a wrong end stays: the worker does not open an ended mark again.
- Wrong history records older than 10 days change only when the user presses "Uygula" in Backtest with a range that contains them. Until then, open trades of the four formations that are older than 10 days are not in the favorites list.
