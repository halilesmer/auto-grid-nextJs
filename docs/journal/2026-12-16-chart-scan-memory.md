---
date: 2026-12-16
author: Claude
type: fix
status: open
pr: [857]
features: [FRM-48, FRM-29, UI-22, ANA-27]
areas: [frontend, tests]
---

# The chart remembers formation results per product

## Request
Halil: "Every time that I click a formation, the notes 'Formasyonlar arka planda aranıyor…' and 'Eski mumlar sola kaydırınca yüklenir' come up." Later: "When I go back to a product, the search starts again. Did the search not find all formations already?"

Decisions (decision Artifact https://claude.ai/artifact/AC8KdEL6hkt47cjz3dFg3s, all option A, Halil 2026-12-16):

| Code | Decision |
|---|---|
| 1216-A2.1 | The strip over the chart does not show the running search. It shows only the question and the error. |
| 1216-A2.2 | The chip "Eski mumlar sola kaydırınca yüklenir" goes away. The text does not move into a hint (artifact comments: "no need to give the hint", "no need to show this either"). |
| 1216-A2.3 | The chart remembers the result per product, and it uses the result of the favorites search. Both in this PR. |

Code overlap: another session used 1216-A2.1 on the same day for a different decision (status tag on a narrow formation, PR 855, `2026-12-16-entry-tag-narrow-formation.md`). In this entry, 1216-A2.x always means the decisions in the table above.

## Cause
Measured on localhost:3000 with the DEMO account, H4, range "Tümü" (MutationObserver on the test ids):

| Click | Strip "arka planda aranıyor" visible | Chip gone while candles load |
|---|---|---|
| Favorite EURUSD (first time) | 5.2 s | 1.2 s |
| Favorite XAUUSD again (searched 30 s before) | 5.6 s | 0.4 s |
| Formation ABCD on the same product | no strip | no change |

Only a click that changes the product starts a search. The formation buttons on the same product do not.

| # | Root cause |
|---|---|
| 1 | `useFormationAsk` keeps one key in `announced`. Each product change is "the first search" again, and the strip shows for the full search. |
| 2 | `sharedRates.ts` shares only a request that runs. It keeps no response. A product change drops the candles of five timeframes (D1, H4, H1, M15, M5). |
| 3 | `useFormationScan` binds the result to the candles of the current request (`settled.key`). A return to a product loads and searches from zero. |
| 4 | `FormationScanRunner` searches each favorite with the same candles and settings every M15 slot. It kept only `formedHits` for the list. The chart did not use its result. |
| 5 | The chip (1107-A21.12) shows when the first load is one page. With "Tümü" this is always true. The chip goes while the candles of a new product load, and then it comes back. |

The formations row ("Formasyonlar aranıyor…", 1117-C1.1 A) and the card ("Formasyonlar aranıyor…") showed the same search at the same time as the strip.

## Solution

| File | Change |
|---|---|
| `src/lib/formation/scanMemory.ts` (new) | Memory per tab. Key: account, product (upper case), `live` or the past moment, trend and rules key (`scanTrendKey`, one helper for the chart and the favorites search). A result holds hits, ATR, `scanAt`, `scanMs` and `digits`. Max. 40 results; when full, a past moment goes before a live result. An older `scanAt` does not replace a newer one. `useSyncExternalStore` API. |
| `src/hooks/useFormationScan.ts` | Writes each good result into the memory. New parameter `allowed`. When the search is allowed and the own result for the current candles is not there, the hook returns the remembered result (`loading` false, `fromMemory` true). The own search runs silently behind it. A live result counts only if it was saved in the running or the previous 15-minute window of the tab clock (`recallFreshScan`). The rule uses the time of saving, not the candle time: on a weekend the last candle is from Friday, and a result from one minute ago is still fresh. `digits` comes from the memory until the M15 candles of the chart are there. |
| `src/components/formation/FormationScanRunner.tsx` | Uses `runScan` (hits and ATR) and writes the full result into the memory (key `live`). An invalid scan is an error of the product, as before. |
| `src/components/chart-page/OneChart.tsx` | Gives `ask.confirmed` as `allowed`. Page attribute `data-scan-memory`. The data banner gets warnings only. |
| `src/components/chart-page/FormationAskStrip.tsx` | No `running` state any more. Key `formation.ask.running` and keyframes `ask-slide` removed. |
| `src/components/analysis/DataQualityBanner.tsx` | No chip and no note "gekürzt". Props `clipped`, `scroll`, `allHistory`, `chip` removed. Keys `analysis.data.scroll.*`, `analysis.data.clipped.*`, `analysis.data.chip.hint` removed (tr, en, de). |

## Why
- The memory is shown only when the search is allowed for the product (favorite, "Evet", link). Without consent the chart shows nothing from the memory. The question 1114-A1 stays as it is.
- The memory is shown before the own candles of the chart are there. Else the row said "aranıyor" for 0.4 to 1.2 s again.
- A remembered live result was saved max. 2 windows ago (up to 30 min). If a new M15 candle closed, the drawing changes when the own search ends. Halil accepted this cost with option A. An older result is not shown: the row says "aranıyor" as before. The favorites search writes each M15 candle, so favorites are always fresh.
- The result badge ("N aday · H4: n", 8 s) shows the remembered count at once. The count can differ from the own search if a new candle closed.
- The silent rescan at the M15 close now also keeps the old result until the new one is there. Before, the hits were empty for the time of the scan.
- Rejected: B (only the chart memory; a first click on a favorite still searched for 5 to 6 s) and C (strip and chip only; the row still said "aranıyor" on each return).

## Verification
- Red run on the old code: `4 failed`. Each failed at the new expectation: chip count 1, strip count 1, `formation-form-GAR` not visible after the return (M15 held), and after the favorite click (M15 held).
- First red run with the memory switched off: `3 failed` at the new expectations. This was not a proof of the memory (see the next item).
- The first version of the return test went back to a product that the page never searched (the setup product of this spec is EURUSD, not USOUSD). Temporary console lines showed this; the test now returns to EURUSD.
- First precheck: the catalog check failed. The FRM-48 text had an unescaped `"` inside a double-quoted YAML string. Fixed (`'true'`), `update_checklist.py --check` ok.
- Second precheck: the 3 new chart tests failed with the memory on. Cause: the first age rule compared the candle time of the search with the real clock. The fixtures of these specs end on 2025-11-17, so each remembered result was "old". In production the same rule would switch the memory off on each weekend (last candle on Friday). The memory-off red run above had therefore proved nothing. Fix: `savedAt` (tab clock at the time of saving) and `recallFreshScan` in the store snapshot (the React compiler lint does not allow `Date.now()` in the render). New lib tests for the window and the weekend.
- The consent test then still failed. Its setup was wrong: after "Hayır" on XAUUSD the chart requests no candles, so `useMarketRates` keeps the EURUSD state (`state.key` stays the same). Back on EURUSD the candles and the own result are there at once, without the memory. The test now searches XAUUSD with "Evet", so the chart has other candles before it goes back. The expectations did not change. Its last check was `not.toHaveAttribute('data-state', 'searching')` on the empty note; Playwright fails it when the note does not exist, and with remembered candidates it does not exist. It is now `toHaveCount(0)` (stricter: no "searching" and no "none" note).
- Green with the memory on: the 3 memory tests, all `@FRM-48` tests of `formation-ask.spec.ts`, `formation-page.spec.ts` and the lib spec (`19 passed`, then the consent test `1 passed`).
- Red run with the memory switched off in the hook (temporary line, removed), `--workers=1`: `3 failed`, each at its memory expectation (consent test line 146 `data-scan-memory` not `true`; return test line 1679 and favorite test line 1693 `formation-form-GAR` not visible).
- CI of PR 857, shard 4: `chart-toolbar.spec.ts` "Verknüpfte Ansichten und Tabs…" (ANA-17) failed twice. The second tab (`context.newPage()`) does not get the "Evet" init script of the page fixture, so it shows the question strip. The strip and the data chip are in the same overlay column; before 1216-A2.2 the chip (click-through) was above the strip and pushed it down. Now the strip is at the pixel where `drawLine` clicks (top bar + 60 px). With the wider Linux font of CI the strip reaches x = 457; on the Mac it ends before (the test was green there, also with the strip visible). The CI screencast showed the strip unchanged after the click and no line. Fix in the test: the second tab answers "Hayır" before it draws. The other second-tab tests do not click the chart.
- Review (`reviewer` agent): no critical finding. Fixed: `digits` in the memory, the age limit for live results, a test for "no result without consent", one helper for the trend key, past moments evicted first. Not changed: a result that arrives after its effect was cancelled is not remembered (a quick A → B → A within 5 s searches again).

## Open points
- [ ] Eye check by Halil on the live chart: favorites click, return to a product, no strip, no chip.
- [ ] Another tab without the favorites lock gets no favorites result (the lock tab sends only `formedHits` over the BroadcastChannel). Its chart memory works.
- [ ] A non-favorite product asks "Formasyonlar aransın mı?" again when another product was answered in between (1114-A1.3, the answer is not remembered). With the memory, "Evet" shows the result at once. Halil can decide if a product searched in this tab must count as consent.

## Lessons
- Do not compare a data time (candle, scan moment) with the wall clock for an age limit: fixtures with fixed dates and weekends break it. Use the time of saving.
- After each fix from a review, run the new tests again with the fix on, before the red run with the feature off. A red run proves only that the green run is green for the right reason.
- Before a decision about a note on the screen, look for the cause of the note. Here the strip was only the symptom; the cause was a search without memory.
