---
date: 2026-12-11
author: Claude
type: decision
status: open
pr: []
features: [FRM-06, FRM-08, FRM-09, FRM-10, FRM-11, FRM-54]
areas: [frontend, tests, docs]
---

# Double top/bottom, Libra, head and shoulders, TDF and 2618: verdict freeze at the entry candle; CDT-07 W1, 2618-08 D1, Libra on M15

## Decisions (Halil, 2026-12-10)
- 1209-A22.2: CDT-07 reads W1 above D1. 2618-08 counts from H4 (H4 and D1).
- 1209-A22.1 = B: the Libra is open on M15. LIB-07 (H4 trend) is required there.
- 1209-A23.1: head and shoulders (OBO-14) and TDF (TDF-08) stay excluded below H1.
- 1210-A16.1 = A: the five formations freeze the check list at the entry, like AB=CD (1130-A1.1) and the harmonics (1209-A36, `2026-12-10-harmonic-verdict-freeze.md`).
- 1211-A14.1 = A (Halil, 2026-12-11: "A: hepsi donsun"): LIB-09 and LIB-10 freeze too, and the work limit `EVALUATED_MAX` of the golden page scans rises from 6000 to 6600.

## Change
- `cdtChecks.ts`: CDT-07 uses `higherTrendTf`. The Fib levels of CDT-10 still use `neighborTf` (W1 has no Fib).
- `params.ts`: `F2618_PARAMS.timeframes` is H4 and D1. `LIB_PARAMS.allowM15` is the one switch for the Libra on M15. `TDF_PARAMS.belowH1` has its own list `['M15']` (before: a reference to the Libra list).
- `ruleTexts.ts`: 2618-08 reads "H4 or D1"; LIB-16 reads "the timeframe is closed for this formation".
- `tradeSelect.ts` (one place for the five formations): if the shown candidate has an entry before the last candle and the trade did not end before the last candle, `checks`, `verdict`, `invalidBy` (OBO and TDF: also the point `B`, `pointHeld`, `heldPoint`) come from the entry candle. Trade block, other points and drawings stay as today. The choice of the base reads the running candidate; "valid first" (1205-A1.3) reads the frozen verdict.
- The measured base is the base that the search showed at the close of the entry candle (`pickedAt`), not the base of today. A trade can move to a base that did not exist at the entry (for example a flag whose second low matured later). A remeasure of the later base gave a different verdict than the history list (`gar-bad-h4-01` TDF).
- Zones: no verdict of these five formations reads a zone (CDT-13 required reads reversal candles only; TDF-09, 2618-07 and CDT-10 are bonus rows). The verdict-only step uses `buildEnvWithoutZones`; the shown candidate is measured with the zones of the entry candle.
- LIB-09 and LIB-10 of a frozen list read the Cypher, Gartley and Bat search of the entry close.
- The entry reading is computed once and remembered per series (`entryMemoOf` in `shownTrade.ts`, same invalidation as the shown keys of 1204-A3.2): key = formation, variant, time frame, zone flag, entry close; settings and the candles up to the close (all time frames with M5) must be equal. The scan worker lives on, but each message copies the candles, so an object key (like `fractalCache`) cannot work. At most 400 entries per series. `RULE_VERSION` is not part of the key: the memo is in memory only, and new rules are a new worker. The history scan (`isolateShown`) remembers nothing.
- Own points (`check…Candidate`) do not freeze.

## Measurement: followed trades with a change after the entry (110 formation fixtures, candle by candle)
Method as in `2026-12-10-harmonic-verdict-freeze.md`. A followed trade was shown at the close of its entry candle and again later. "Changed" counts the followed trades with at least one later difference.

| Formation | Followed before / after | Verdict changed before / after | List changed before / after |
|---|---|---|---|
| Double top and bottom (CDT) | 115 / 116 | 39 / 0 | 87 / 0 |
| Libra | 843 / 847 | 106 / 0 | 392 / 0 |
| Head and shoulders (OBO) | 391 / 391 | 41 / 0 | 220 / 0 |
| TDF | 516 / 518 | 4 / 0 | 319 / 0 |
| 2618 | 493 / 493 | 6 / 0 | 349 / 0 |

The "after" counts come from the version without the memo; the golden spec shows that the memo gives equal output.

"Valid first" (1205-A1.3) reads the frozen verdict, so in some cases a running trade keeps or loses its place. Evidence (the golden dumps and the history of the fixtures with this one line switched off): all changes of side, points, trade and drawings come from it (24 TDF hits and 1 Libra hit in the dumps, one TDF `B` point remains without it), and one double top trade enters the history of `enc-bad-h4-01` that was hidden before.

Two methods that were tested and rejected for LIB-09 and LIB-10:
- D: use the harmonics that the current scan found, cut to the entry candle. 63 of 847 followed Libra trades changed after the entry.
- Keep the two bonus rows live: cheaper, but against 1210-A16.1.

## Cost
Limit set by the coordinator: +20 ms per page scan in the steady state. Result: the steady cost is about +30 ms, so the data does not rule out that the limit is exceeded. Halil decided with these numbers (1211-A14.1). The first scan costs about +140 ms. The three mock series of the golden page scans, Node, one worker, load 4 to 9.

- Without the memo (a new search at each scan): median of three rounds, before and after: +88, +106, +103 ms. Almost all of it is the Cypher, Gartley and Bat search for LIB-09 and LIB-10 at the entry close.
- With the memo, freeze off and on in one process (24 new M15 candles per series, two runs): median difference per new candle +25, +12, -3 and +23, +32, -11 ms. Direct time in the new readings: 5 to 8 ms per candle on average.
- Whole change against the code before it, with an A/A control (old code against itself) in the same process, two runs of three series, 24 new M15 candles:
  - A/A median difference per new candle: +28, +2, -17, +8, +4, +44 ms.
  - Old against new: +39, -77, +62, +7, +33, +163 ms.
  - The noise of one median is about 45 ms. The data does not show that the +20 ms limit holds for the whole change.
- First scan (empty memo, also after the window start moves): old against new +148, +172, -18, +137, +197, +59 ms.
- Cold scan work counter (`xabcdWork.evaluated`): 4669 to 4801 before, 6127 to 6287 after. The cause is the search for LIB-09 and LIB-10 at the entry close. `EVALUATED_MAX` is now 6600 (1211-A14.1). The limit still catches a return to the 18 000 and more of PR 647/648.
- Window start: `src/hooks/useFormationScan.ts` (`dayEnd`, `to`) fixes `to` to the end of the broker day, `src/lib/formation/requests.ts` (`formationRequests`) sets `from = to - LOAD_DAYS`. The first candle moves once per broker day, not with each M15 candle, so the memo stays valid during the day.
- History window (`history.ts`, no memo): all five formations 6.2 to 7.5 s per series; new minus old -195, +368, +299 ms; A/A +766, +182, +360 ms (noise). The mock series have no Libra history record, so the Libra cost of this window is not exercised by data with records.

## Open
- The Libra cost of the formation history window is not tested with real data: the mock series have no Libra history record.

## Tests
- New: `formation-entry-freeze-lib.spec.ts` (CDT-07 W1, M15 rules, freeze and history agreement on one real series per formation, memo equal to a fresh computation).
- Changed expectations, class entry freeze: `formation-lib-lib` (two real rows: LIB-13 comes after the entry, verdict stays `valid`), `formation-ended-trade-drop-lib` (CDT candle 577: CDT-15 comes after the entry).
- Changed expectations, class 2618-08 on D1: `formation-2618-lib` (08 met on D1; the unmet case is M15).
- Changed expectations, class Libra on M15: `formation-lib-lib` (LIB-16 not met on M15; coverage rule for LIB-16).
- Changed input, same expectation: `formation-scan-share-lib` (LIB-09 and LIB-10: scan at the entry candle; later scans read the searches of the entry close, not the handed-over results).

## Versions and golden
- `RULE_VERSION`: 2618 10, CDT 7, LIB 12, OBO 9, TDF 8 (hashes changed); CYP 11 (CYP-10 reads the Libra verdict; no fixture hash of CYP changed). ABCD reads no changed formation.
- Golden: 483 of 826 full dumps differ. Hits that differ: TDF 720, 2618 187, OBO 135, CDT 44, LIB 28; none appears or goes. History hashes: only `rec:enc-bad-h4-01` (CDT).

## Rule for the next change
A change in the entry reading (`tradeSelect.ts`) or in an `evaluate` of the five formations runs `formation-entry-freeze-lib`, `formation-history-lib`, `formation-trade-select-lib` and `formation-scan-golden-lib`.
