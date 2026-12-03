---
date: 2026-12-03
author: Claude
type: decision
status: open
pr: [743]
features: [FRM-54, FRM-09, FRM-39]
areas: [frontend]
---

# LIB on the shared trade core (1203-P1, step 4)

## Request
Plan 1203-P1 gives OBO, LIB, CDT, 2618 and TDF a trade status, one formation in each PR. OBO (PR 742) was first. LIB is second and follows the same pattern. After this PR a LIB trade has an entry candle and a status. A trade that has ended leaves the current list and enters the record (Geçmiş).

Decisions that apply (Halil, 2026-12-03): 1203-P1.1 a (status `target`), P1.2 (fixed target), P1.3 (entry on a touch: ATR of the candle before), P1.4 = c and P1.5 = b (P1.13), P1.6 a (LIB has its own trade), P1.10 a (one target), design 1203-D1.1 to D1.3. The coordinator accepted the change of the CYP-10 bonus row and the CYP rule version 2 → 3 (message of 2026-12-03).

## Changes
- `libChecks.ts`: the trade has `entryIdx = s.touch.idx` (the candle that touches the chosen edge, E-2 a), the stop is P2, the one fixed target is the near edge of the zone of P3 (no TP2). The run is `{ entryIdx, fixed: true, entryBy: 'touch' }`, so the emergency stop (Not-SL) uses the ATR of the candle before the touch. A touch counts only when P3 is a finished fractal (as before), so a touch before that has no entry yet.
- `analyzeLib` selects with `tradeSearchOf` (full parity with `analyzeXabcd`). A base is a pair P1/P2 with one end P3. `measure` gives the bases of the last candle and the earlier bases of the history window (`earlierIndexOf`; the bases change where a fractal becomes final, on both sides). An earlier base counts only with a touch inside the window and before the last candle. P1, P2, P3 and the entry candle stay fixed from the touch on, so no extra freezing is needed.
- Light candidates (`lightOf`: points, entry, stop, target, status) for the selection; the full candidate (`evaluate`) only for the shown one (`finalize`). `formStates` gives the states that `misses` counts; `evaluate` and the light candidate read the same values. Order among the bases of the last candle is as before: fewest broken rules, then the youngest end (P3, else P2), then the first measured.
- LIB-09 and LIB-10 (Cypher, Gartley, Bat) are computed only for the measurement of the current candle. A search at an earlier close (rule B, `tradeAt`) does not need them (bonus rows, not in `misses`, not in the verdict).
- Identity of a trade: side, entry candle, entry and the points `P1`, `P2`, `P3` (`LIB_IDENTITY`).
- `trendDirAt.ts` is a copy of the trend run per series that OBO uses (`trendDirAt` in `oboChecks.ts`). LIB uses it for LIB-02. `oboChecks.ts` is not changed: moving the code would change an OBO file, and the golden hashes of OBO keys changed (they contain the LIB hits), so OBO would need a new version. `RULE_FILES` of LIB and CYP list `trendDirAt.ts` and `tradeSelect.ts`. Merging the two copies is a later step together with an OBO version change.
- `HISTORY_FORMS` contains LIB. `RULE_VERSION`: LIB 2 → 3, CYP 2 → 3 (`libChecks.ts` is in the file list of CYP, see Golden). OBO stays 3.
- Card: the note `formation.trade.targetNote.lib` ("near edge of the zone of the last turning point (P3)") under the target value, tr/en/de.

## Evidence
- Red at `main` before the change: the LIB cases of `formation-ended-trade-drop-lib.spec.ts` (stop and target, sell and buy, on synthetic series; one real series, EURUSD H1, touch in candle 196, target in candle 216) and, in `formation-history-lib.spec.ts`, the LIB trade counter and the LIB fixtures.
- `formation-history-lib.spec.ts`: the oracle (`scanFormations` at every close) and `shownTrades` give the same LIB set on the synthetic series, the LIB fixtures and the real series.
- The real series EURUSD H4 has a valid LIB (touch in candle 226, P3 final in candle 227, target in 227). Rule B hides it, because the touch candle did not show a trade (P3 was not final). It is in the golden class "rule B".

## Behavior change in an existing test
`formation-lib-lib.spec.ts`, real series `lib-buy-h4-01` at t = 1760976000: a running trade of an earlier base (P2 1760443200, P3 1760515200, touch in candle 115, status open, LIB-02 unmet) has priority over the younger base (P2 1760688000, P3 1760932800, forming). The search now shows the running trade (verdict invalid) where it showed the forming base before. This is the effect of P1.4 c (running trade has priority, 1121-A1.3), as `obo-gone-h4-01` in PR 742.

`formation-trade.spec.ts`, the two tests "Status: Harmonik und andere Formationen haben keine Statuszeile" and "Harmonik und andere Formationen: keine TP2-Zelle, kein Ergebnisfeld": they used LIB as the example of a formation without a status. LIB has one now, so they use TDF (fixture `tdf-flag-h4-02`), which has none yet. TDF must move to another example in step 7.

## Golden
818 scan keys (110 fixtures × 4 cuts × 2 trend settings) plus 5 walk runs and 3 page runs, compared before and after with the full result of each scan (`GOLDEN_FULL_DIR`):
- Hits of other formations: 0 differences, with one exception: CYP (below).
- LIB, class (a), 523 keys: only `trade.status`, `entryIdx`, `single` and `emergencyStop` (ATR of the candle before the touch) are new or changed.
- LIB, class (b), 285 keys (one LIB hit each), by cause; each key has one cause, tested in this order: 163 an ended trade left the list (`finishedBefore`); 62 a running trade of an earlier base keeps the place (priority, 1121-A1.3); 56 a trade that was not shown at its entry close is hidden (rule B), and 4 more of this kind where no other candidate remains; 0 same-candle cases, 0 other cause. The causes were derived from the old hit and its status on the candles of the key (`tradeStatusOf`), not by a switch in the code.
- Walk runs: 4 of 5 and page runs: 3 of 3 have class (b) hits (not counted by cause).
- CYP: the row `CYP-10` (bonus; it reads the Libra of the same time frame through `analyzeLib`) changes between unmet and met in 10 keys and 1 walk run (`abcd-buy-h4-02@0.6#default`, `cdt-bottom-h4-01@1`, `enc-buy-h4-02@0.8#default`, `frz-resist-h4-01@1`, `kei-bad-h4-03@1`, `kei-buy-h4-01@0.8`, `t618-bad-h4-02@0.8`, `t618-buy-h4-02@0.8`, `tdf-bad-h4-01@0.8`, `trd-ref-h4-ger40@0.8`; walk `bat-sell-h4-01`). The CYP verdict is `invalid` in all of them and stays so. The row follows the Libra that the card shows, which now comes from the shared selection. Coordinator decision: accept, CYP 2 → 3, do not keep the old selection for CYP-10. Effect of CYP 2 → 3: the cursor of recorded CYP trades resets, the records are checked again, and the label for an old rule version shows for them.

## Scan cost (P1.14)
Same machine, nested A/B/C runs, two rounds (the machine was not idle, so the numbers are rough): page scan (four time frames, mock candles, 3 products, runs 2 and 3 of each), mean of the two rounds.

| Tree | Page scan | Fixture scans (110 × 4 × 2) |
|---|---|---|
| before OBO (`e5c8ef9d`) | 405 ms | 11.8 s |
| `main` with OBO (`34f1cdaf`) | 590 ms | 15.5 s |
| this change | 663 ms | 18.0 s |

Against the base before OBO the page scan is 1.64× (limit 2×); against `main` it is 1.12×. CDT, 2618 and TDF still add cost, so little room is left under 2×.

## Open
- The page scan cost above: 1.64× of the base before OBO.
- The real series EURUSD H4 LIB (touch before P3 is final) is hidden by rule B. Whether the entry of a LIB trade should wait for the final P3 is a question for Halil (not decided here).
