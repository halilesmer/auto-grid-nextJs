---
date: 2026-12-03
author: Claude
type: decision
status: open
pr: [745]
features: [FRM-54, FRM-06, FRM-39]
areas: [frontend]
---

# CDT on the shared trade core (1203-P1, step 5)

## Request
Plan 1203-P1 gives OBO, LIB, CDT, 2618 and TDF a trade status, one formation in each PR. OBO (PR 742) and LIB (PR 743) are done. CDT (double top and double bottom) is third and follows the same pattern. After this PR a CDT trade has an entry candle and a status. A trade that has ended leaves the current list and enters the record (Geçmiş).

Decisions that apply (Halil, 2026-12-03): 1203-P1.1 a (status `target`), P1.2 (fixed target), P1.3 (entry on a touch: ATR of the candle before), P1.4 = c and P1.5 = b (P1.13), P1.7 a (stop exception CDT-15), P1.8 a (no entry on the CDT-13 path in the first delivery), P1.14 (cost), design 1203-D1.1 to D1.3.

## Changes
- `cdtChecks.ts`: the entry is the near edge of the zone of H1, and it counts only with a touch. The entry candle is the first candle after the start of N whose wick reaches this edge (`tradeGeometry`). Before this PR the measurement gave the entry price before H2 touched the zone (4 233 evaluations in the measurement of step 1). Now such a candidate has `entry = null`, no `entryIdx`, and the reason `CDT-05`. The entry stays tied to CDT-12 (RSI extreme at H1); without it the reason is `CDT-12` as before.
- Stop = outer edge of the zone of H1. The close stop is not the general rule: it is the exception CDT-15 (1203-P1.7). A close beyond the stop is no stop when the candle is not volume-strong and the extension from the start of the impulse is still under 0.272 of the impulse. A candle with unknown volume (no lead-in for SIG-34, `null`) is no stop either: the trade stays open. The rule is data in the status (`stopException`: kind `CDT-15`, H1 time, H1 price, impulse length, extension), so `recheck` computes it again from a record. `cdtStopException.ts` binds it with `defineStopException` when the module loads (`cdtChecks.ts` loads it; `history.ts` reaches it through `scan.ts`). It applies to the close stop only, not to the emergency stop (Not-SL).
- Not-SL: with the ATR of the candle before the touch (entry on a touch, 1203-P1.3). One fixed target = near edge of the fractal zone at N, no TP2.
- Frozen at the entry: H2 up to the touch and N for this H2 (`correctionLow`) do not move after the touch, so entry, stop and target stay the same at every later close. A candidate that is not entered (no touch, or no RSI extreme) keeps the target from today's N.
- Identity of a trade: side, entry candle, entry and the point `H1` (`CDT_IDENTITY`). `H2` is not in it: it moves after the entry (measurement of step 1, "Open").
- `analyzeCdt` selects with `tradeSearchOf` (full parity with `analyzeXabcd`). A base is a pair: H1 and the first turning point after it (the start of N). The bases of the last candle are measured in full (the selection counts their broken rules, as before). The earlier bases in the history window are light candidates (points and trade, no checks, `lightOf`). They count only with a touch inside the window and before the last candle. The pairs of an earlier candle come from the spans of the trend (`pairsAt`, `pairsSweep` in `cdtBase.ts`): a pivot is alive from `from` to `to`. A test shows that they equal the pairs of the environment of every earlier candle.
- `evaluateCdt` (used by 2618) computes the checks only, without the trade block. 2618 reads only the CDT conditions, so its hits do not change.
- `cdtBase.ts` is new. It holds copies of `correctionLow`, `extremeAfter` and `impulseStart` and the pair functions. `cdt.ts` stays as it is: it is in the file lists of eight formations (ABCD, GAR, BAT, CYP, LIB, OBO, TDF, 2618), so a change there would raise eight rule versions (same reason as `trendDirAt.ts` in the LIB PR). Merging the copies is a later step together with a version change.
- `HISTORY_FORMS` contains CDT. `RULE_VERSION`: CDT 1 → 2 and 2618 2 → 3. 2618 reads `cdtChecks.ts` (through `evaluateCdt`) and the golden hash of its keys changes only because the scan result contains the CDT hits; its own hits are equal in all 818 keys. The escape line `Rule-Version: unchanged 2618` was tried and the hook refused it (golden hash changed), so 2618 goes up (plan §8). The cursor of recorded 2618 trades resets; 2618 is not in `HISTORY_FORMS` yet, so no record is lost. `RULE_FILES` of CDT and 2618 list `cdtBase.ts`, `cdtStopException.ts`, `tradeSelect.ts`, `serverTime.ts` (and `shownTrade.ts` for CDT).
- N is a point only when its fractal is finished (CDT-03 ☑, FRM-18). Otherwise `points` has no `N`, and the drawings at N (`Z-CDT-03`, `Z-CDT-06`) are not drawn. The verdict does not change (it is measured with the drawings, as before). Root cause: the old code showed the best pair by broken rules, and on the real fixtures this was a pair with a finished N, so the rule of `formation-penultimate-early.spec.ts` held by chance. When an ended trade leaves the list (1202-A3.1), the next pair is shown, and its N can be young (`cdt-bottom-h4-01` at candle 88, `cdt-top-h4-02` at candle 176). The spec was red without this change (precheck) and is unchanged. Decision of the coordinator, 2026-12-04: apply the rule, do not narrow the test.
- Card: the note `formation.trade.targetNote.cdt` ("near edge of the zone of the pullback low or high (N)") under the target value, tr/en/de.

## Evidence
- Red at `main` before the change: the four CDT cases of `formation-ended-trade-drop-lib.spec.ts` (synthetic series: stop and target, sell and buy). After: green, and a real series (XAUUSD M15) with a buy that touches in candle 529 and stops in candle 577, and a sell that touches in candle 728 (valid) and reaches the target in candle 752. The same trades are in the series XAUUSD H4 + H1 + M15.
- The stop case proves CDT-15: candle 35 closes at 130.4 above H1 (130) without a volume-strong candle, and the trade stays open; candle 36 is volume-strong and closes above: stop. With the general close stop the trade would end in candle 35.
- `formation-history-lib.spec.ts`: the oracle (`scanFormations` at every close) and `shownTrades` give the same CDT set on four synthetic series, the four CDT fixtures and the real XAUUSD series. This needed the earlier bases from the spans: with the change times at "fractal + 2" a pivot that the trend draws a candle later was missed (a valid XAUUSD trade was lost).
- `formation-cdt-record-lib.spec.ts`: `recheck(toRecord(...))` equals the full analysis on every piece of the series (synthetic stop with the exception, target, mirrored, and the two real trades).
- `formation-cdt-lib.spec.ts`: three new tests (no touch: no entry; touch in candle 34: entry candle, one target, status open; no RSI extreme: no entry).

## Behavior change in existing tests
`formation-cdt-lib.spec.ts`, the real series:
- `cdt-bottom-h4-01` at 2025-10-13 12:00: the pair with CDT-15 ☑ had entered in candle 82 and stopped in candle 83. It is no candidate any more at candle 87 (1202-A3.1). The test now looks at 2025-10-11 00:00, the close of the end candle, where the end shows once.
- `cdt-top-h4-02` at 2025-11-11 08:00 (CDT-04 ☐, depth 0.26): the pair entered in candle 215 and reached the target in candle 216. At the close of candle 215 the search showed another pair, so rule B hides this trade (1122-A3.2). The test measures the pair with its own points (`checkCdtCandidate`), which still shows the missing depth.

## Golden
818 scan keys (110 fixtures × 4 cuts × 2 trend settings), 5 walk runs and 3 page runs, compared before and after with the full result of each scan (`GOLDEN_FULL_DIR`):
- Hits of other formations: 0 differences (2618 and CYP included).
- CDT, class (a), 671 keys: only `trade.status`, `entryIdx`, `single` and `emergencyStop` are new or changed.
- CDT, class (a2), 66 keys: the entry of a candidate without a touch is gone (`entry` null, reason `CDT-05`; before it was the near edge of the zone). Nothing else changes. This is the correction asked for in step 1 (the entry only with a touch).
- CDT, class (b), 77 keys (one CDT hit each), by cause; each key has one cause, tested in this order: 60 an ended trade left the list (`finishedBefore`); 9 a running trade of an earlier base keeps the place (priority, 1121-A1.3); 8 an entered trade that was not shown at its entry close is hidden (rule B); 0 other cause. The causes were derived from the old hit and its status on the candles of the key (`tradeStatusOf` through `checkCdtCandidate`), not by a switch in the code.
- Class (c), "N not set on an unfinished fractal (FRM-18)": 24 keys and 11 walk steps. Only `points.N` and the two drawings at N are missing. The verdict and `invalidBy` are the same in all of them.
- Walk runs: 60 of 600 steps and page runs: 3 of 3 have class (b) hits (not counted by cause). 4 keys are equal.

## Scan cost (P1.14)
Same machine, nested A/B/C runs, three rounds (the machine was not idle, so the numbers are rough): page scan (four time frames, mock candles, 3 products, runs 2 and 3 of each), mean of the rounds.

| Tree | Page scan |
|---|---|
| before OBO (`e5c8ef9d`) | about 455 ms (390 in the quiet rounds) |
| `main` with OBO and LIB (`1931e19b`) | about 696 ms |
| this change | about 754 ms |

Against the base before OBO the page scan is 1.66× (limit 2×); against `main` it is 1.08×. The first version of the earlier bases built an environment for each change time and cost about 50 ms more on a page; the spans of the trend replaced it. 2618 and TDF still add cost.

## Open
- CDT-13 entry (the confirmation candle without an RSI extreme): no entry in the first delivery (1203-P1.8 a). A question for Halil if most CDT trades should come from this path.
- The earlier-base pairs depend on the spans of the trend. A change of the trend code (`trd.ts`) that changes the pivots of a prefix must keep `spans` correct; the test `formation-cdt-record-lib.spec.ts` (pairs from the spans) shows it.
- The copies in `cdtBase.ts` (`correctionLow`, `extremeAfter`, `impulseStart`) must follow `cdt.ts` until they are merged.
