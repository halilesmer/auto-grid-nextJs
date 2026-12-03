---
date: 2026-12-03
author: Claude
type: fix
status: done
pr: []
features: [FRM-11, FRM-08]
areas: [frontend]
---

# TDF: the mast starts at a vertex of the trend path (1203-A2.1)

## Defect
Halil showed a trend continuation (bowl) on USDCHF H4. The rise started at about 0.8286. Before H1 (about 0.8482) the price made a small high and a small dip to about 0.8383. That dip did not reach 0.382 of the rise (about 0.8369). The green trend line on the chart had no vertex at the dip. But the formation put the mast start S at the dip.

Root cause: `impulseOf` in `tdf.ts` took S from the fractals: the outermost fractal of the opposite side between the previous fractal in trend direction and H1. Thus each small intermediate high cut the mast. The other formations use the trend path of the user since 1105-A5.1 (`2026-11-05-formation-follows-trend.md`). TDF used the trend path only for the trend direction (TDF-01) and the number of closes (TDF-06).

Rule book: TDF-10 says that the mast is the impulse of TDF-02. FIB-07 says that a counter move that does not reach 0.382 is not a correction; the impulse continues. A trend path with the rule "Fibo 382" (chart default) has no vertex at such a move.

Effect on the shown case (values read from the screen, about ±5 pips): mast 0.8383 → 0.8482 (about 99 pips). TP1 0.85488 = bowl low + mast agrees with this. With the mast from 0.8286 (about 196 pips) the 0.236 level is about 0.8436, the bowl low (about 0.8450) does not touch it, and TDF-21 is not met: the bowl is not valid. The candles were not loaded for this check (the browser pane has no worker connection).

## Decision
Halil, 2026-12-03, 1203-A2.1 (a): S is the last vertex of the opposite side in the trend path of the user before H1. H1 and the bowl low stay fractals: a bowl turns before 0.382, and the trend path does not draw so small turns.

## Changes
- `tdf.ts` `impulseOf(es, h1, pivots)`: S = last pivot with side `cs` and index before H1 in `env.trends.get(tf).pivots` (the same pivots that the chart draws). `prev` (TDF-18, previous correction) = the pivot in trend direction before S. If a pivot in trend direction lies between S and H1 and beyond H1, H1 is not an impulse end: no mast (TDF-02 ☐).
- `tdfChecks.ts`: gives the pivots of the trend model to `impulseOf`.
- `RULE_VERSION` TDF 2 → 3.
- Test `formation-tdf-lib.spec.ts` "Mastbeginn S ist der Wendepunkt des Trendzugs vor H1": the same series with a coarse trend (min. size 2 ATR, the dip is no vertex: S = 108, TDF-21 ☐) and the fine trend (0.5 ATR, the dip is a vertex: S = 135, TDF-21 ☑), buy and sell. It failed before the change (S on candle 59, not 50).
- Test "Kein Mastbeginn, wenn zwischen dem Wendepunkt und H1 ein Wendepunkt jenseits von H1 liegt": 108 → 172 → 166 → H1 169 → 163 with the coarse trend: no S, TDF-02 ☐, buy and sell. Without the check `beyond` it fails (S = 108).
- Real series `tdf-flag-h4-01`: with 0.5 to 1 ATR the trend path has a vertex one candle before H1, so the mast is 0.68 and the pause is deeper than 0.618 (TDF-07). With 1.25 to 2.5 ATR the documented S (1766102400) is a vertex and the flag is valid as before. The row has its own setting `trend: { minSize: 1.25 }`. The shared fixture setting is not changed (trend digest unchanged).
- Real series `tdf-bad-h4-02`: S is the same. TDF-18 now measures the previous leg of the trend path: ratio 0.81, ☑ (was ☐). The verdict stays invalid (TDF-16).
- Golden hashes (`formation-scan-golden.json`): 543 of 828 keys changed. Full dump before and after (`GOLDEN_FULL_DIR`) with the TDF hits removed: 826 of 826 files are equal, so no other formation changed. TDF on all fixture scans (818 TDF results): valid 107 → 139, forming 85 → 136, invalid 626 → 543, without S 21 → 77. A longer mast makes the depth of the pause smaller, so TDF-07 (deeper than 0.618) occurs less often.
- Test `formation-page.spec.ts` (FRM-27, "„Anzeigen“ in der Meldung …"): on the mock EURUSD H4 at `FORMING_NOW` a forming trend continuation now counts ("3 aday", was "2 aday"). The formation row is wider than 1280 px, so the dock moves the candidates button into the ˅ menu of the package (UI-17), and the direct click failed (element not visible). The test now opens the ˅ menu when the button is not visible and closes it after the choice (same pattern as `inTopbar` in `analysis.spec.ts`). The assertions did not change. With the old TDF code the test passed without this change.

## Lesson (golden update)
`GOLDEN_UPDATE=1` writes the file in `afterAll` of each worker. With more than one worker the last worker writes only its part (733 lines were lost). The limits `__keyBuildsMax` and `__evaluatedMax` come from `KEY_MAX` and `EVALUATED_MAX`; without them they become 0. Use:

```bash
KEY_MAX=75000 EVALUATED_MAX=6000 GOLDEN_UPDATE=1 npx playwright test e2e/mocked/formation-scan-golden-lib.spec.ts --project=mocked --workers=1
```

## Open
- Halil's eye check on the chart (USDCHF H4 bowl from 2026-12-03).
- LIB also selects its points only from fractals (`lib.ts`, `libChecks.ts`). Not examined (1203-A2.2).
- Plan 1203-P1 will put TDF on the shared trade core later; that step changes `tdfChecks.ts` again.
