# 1214-A2.1: trend continuation trades with a target behind the entry stayed open

Features: FRM-11, FRM-54. Rule version TDF 9 → 10.

## Symptom

On 2026-12-14 Halil saw three trend continuation sells on H1:

- AUDCAD flag: entry 0.96555, TP1 0.96565. TP1 was 1 pip above the entry of a sell. The price fell more than 300 pips. One month later the trade block still showed "Açık" (open).
- EURUSD box: entry 1.10717, target 1.10761. The target was above the entry of a sell. The trade block showed "open, target pending", and the target arrow showed "hedefe 0,0 pip".
- NZDUSD flag: TP1 below the entry. This trade was correct.

The open trade kept the priority of a running trade. Thus the chart showed a formation from the middle of November, newer trend continuations did not show, and the favorites kept the product as "YENİ".

## Root cause

- `tradePartsOf` (`tdfChecks.ts`) set the targets without a comparison with the entry. Flag: TP1 = near edge of the zone of H1. Triangle and box: the height H from the breakout edge. When the breakout candle closes beyond this level, the target is behind the entry.
- `tradeStatusOf` counts a target only on the profit side of the entry (1120-A35.1), and it examines TP2 only after TP1. Thus a trade with TP1 behind the entry ends only at the stop.
- The same problem occurs when TP2 of a flag is behind the entry (a pause deeper than the mast, an invalid base). After TP1, the remainder stays open until a close beyond the entry.
- The CRV row showed "—" with "needs entry, stop and TP1", because `tradeMetrics` returns `null` when the reward is not positive. Thus the rule "CRV at least 1 at TP1, else no trade" did not show the problem.

Proof in this session: the real `tradeStatusOf` with the AUDCAD values and a price path that falls 350 pips returns `open`; with TP1 below the entry it returns `tp12`.

## Rule book

Trade section, all sub-forms: if target 1 does not cover the stop, aim for target 2. Flag: with very large candles, skip TP1 and take TP2.

## Change

- `tradePartsOf` compares each target with the entry:
  - First target behind the entry: the second target of the form is the one target (`firstBehind`). Flag: mast height (TP2). Triangle: the farther of the height H and the mast height. Box: AB=CD = mast height from the low of the pause (rule book, consolidation TP2). Bowl: no second target.
  - TP2 of a flag behind the entry: TP1 is the one target.
  - Both targets behind the entry: no trade (`reason.tp1 = 'behindEntry'`). The base shows once, at the close of its entry candle, as an ended trade does. After that candle it is not a candidate (`lightOf` returns `null`). With the same number of failed conditions, such a base sorts after the other bases (`compare`): else, at its entry candle, it could show instead of a trade of another sub-form that enters in the same candle, and rule B would hide that trade.
  - A flag without a mast has no TP2 and thus no trade, as before (reason `TDF-09`). The side of TP1 does not change this.
- The label Z-TDF-09 and the target arrow use the target of the trade. Without a trade status there is no target arrow (`openTargetOf`).
- The trade block shows the note "second target; the first target lies behind the entry" and the reason "the targets lie behind the entry, no trade" (tr/en/de). A flag with one target shows the note of TP1.

## Effect on the golden files

Only TDF hashes changed (313 of 936 keys in `formation-form-golden.json`). Before the sorting change from the review, 312 keys changed (300 scan keys, 12 record and walk keys); the sorting change added one key. An attribution run compared the old and the new code on the 297 scan keys of the fixture files (a "ghost" is a shown trade in state `open` or `tp1` with TP1 or TP2 behind the entry):

- 282 keys: at the scan time the old code showed a ghost, or the new code shows a trade with a moved target (`firstBehind`, a flag with one target) or `behindEntry`. Example `gar-buy-h4-01`: an invalid sell flag from candle 63 stayed in state `tp1` until candle 219, because TP2 was above the entry.
- 15 keys: the old code showed a ghost at earlier candles (between 28 and 221 candles). The ghost held the priority, so rule B hid the next base at its entry. Example `but-bad-h4-01`: a ghost from candle 162 held the priority until candle 190.
- The 3 keys of the page runs were not classified.

## Tests

- New: `e2e/mocked/formation-tdf-target-side-lib.spec.ts` (20 cases). Before the fix 14 of the first 15 cases failed; without the drop of a base with no trade, 3 cases fail; without the sorting change and without the flag-without-mast guard, one case each fails (`tdf-tri-h4-01` candle 168: the bowl without a trade showed instead of the box trade that entered in the same candle).
- Changed: `e2e/mocked/formation-valid-first-lib.spec.ts` moved from `tdf-tri-h4-01` to `tdf-tri-h4-02`. Its precondition on `tdf-tri-h4-01` was an invalid bowl that stayed open only because its target (0.58427) was below the entry of a buy (0.58617). That trade does not exist after this fix. On `tdf-tri-h4-02` an invalid box (entry 1.16659, target 1.16892, stop 1.15908) enters at candle 146 and still runs when a valid bowl breaks out at candle 151 (entry 1.16772, below the target of the box). The assertions stay as strict as before.

## Lesson

Examine a target against the entry where the target is set. The guard in `tradeStatusOf` (a target counts only on the profit side) did not correct the bad target: it only made the trade run until the stop, and the selection rules then kept the ghost trade on the chart.

## Open items

- A broken base without any target (`reason.tp1 = 'TDF-09'`, for example no mast) still stays a candidate after its break. Example: `gar-buy-h4-01` at candle 29 shows a base from candle 8. This change did not touch it.
- The higher rule version makes the history window scan TDF again only for the last 10 days of each product (`hooks/RULES.md` §4.20). An older stored TDF record keeps its old state, but `openRows` (`historyView.ts`) does not count a record of an old rule version as open, and the history window marks it as old.
- The same kind of problem can occur in other formations with fixed targets (OBO, LIB, CDT, 2618). Not examined.
- 1214-A2.2: drawing items (the pole rectangle has the label "Bölge", the flag lines extend to the last candle, the flag status text "D seviyesine ulaşıldı", the note "üst kenardan" for sells). Not part of this change.
