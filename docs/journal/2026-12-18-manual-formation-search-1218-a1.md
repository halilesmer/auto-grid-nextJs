---
date: 2026-12-18
author: Claude
type: decision
status: open
pr: [882]
features: [FRM-48, FRM-29, FRM-30, UI-22]
areas: [frontend, tests]
---

# Formation search starts by hand, per product and timeframe

## Request
Halil, 2026-12-18: the chart searched all four timeframes together, on its own (favorites) or after a question (other products). He wants a manual search per product and timeframe instead. Design approved in an Artifact the same day.

## Decisions

| Code | Decision |
|---|---|
| 1218-A1.1 | Products with the bell on (alarm) are still searched by itself on every new M15 candle. The alarm needs it. The runner (`FormationScanRunner`) searches only the alarm products now (bell, or "Alle Favoriten" in the alarm table). Favorites without a bell are not searched by themselves. |
| 1218-A1.2 | The question "{symbol} için formasyonlar aransın mı?" is gone (`FormationAskStrip`, `useFormationAsk`). Nothing searches when the page opens. A link with a known formation (`form=`) counts as a request for its timeframe (1118). |
| 1218-A1.3 | The chart loads the candles of the higher timeframes as context, but shows only the candidates of the searched timeframes. Only a searched timeframe counts as "searched". |

| 1218-A5.1 | One state. The chart, the favorites panel and the alarm search read and write the same marks (`useManualScanStore`: account, product, timeframe → time and state). The alarm run marks the four timeframes of a bell product as searched, so the timeframe buttons of the chart show the count and the time and not "–". "Last search" is the time of the newest write of the two ways. Test: `formation-ask.spec.ts` (1218-A5.1). |
| 1218-A5.2 | "Old" means: a candle of the own timeframe closed after the search (`isStaleResult`: M15 result with an M15 candle, H4 result with an H4 candle; not on every M15 candle). A bell product is searched on every new M15 candle, so it never shows "old". Test with `fakeNow` and `page.clock.fastForward`: M15 old after 20 minutes, H4 not. |
| 1218-A5.3 | The record of "Zorunlu şartlar" (`useFormationHistorySync`) refreshes on its own M15 schedule while the favorites list is open (`historySlot` in `OneChart.tsx`). It does not depend on the `doneAt` time of a favorites search any more. |

## Design
- One search belongs to a product and a timeframe (M15, H1, H4, D1). Marks live in `useManualScanStore` (only in the memory of the tab). A pair is `none`, `scanning`, `done` or `stale` (`lib/formation/manualScan.ts`). `stale`: a candle of that timeframe closed after the search. The result stays on screen.
- The chart search (`useFormationScan`) has a `trigger` counter. It searches only after a new request and not on every new candle. The result stays in the scan memory of the tab (1216-A2.3). The 15-minute freshness limit is gone: age shows as `stale` in the UI. A mark without a result behind it (for example after a change of the trend settings) counts as not searched.
- The favorites panel searches outside the chart (`lib/formation/manualRun.ts`). `scanSymbol` moved to `lib/formation/scanSymbol.ts`. The alarm search and the manual search share the load cache and the calculation. A manual search of one product calculates once and keeps only the hits of the asked timeframes (`useFavoritesScanStore.putTf`).
- The alarm run marks the four timeframes of its products as searched.

- New trend settings or rules ("Uygula ve yeniden tara"): the chart searches the timeframes that were searched again. A bell product gets the new result from the alarm run.
- A failed search of the chart keeps the marks without a result (they count as not searched) and the error alert stays until the next try.
- The e2e build (`NEXT_PUBLIC_E2E_SWITCHES`) searches all favorites by itself when the fixture asks (`window.__e2eScanFavorites`), because most tests need their results.

## Open
- Stale marks need a clock. The chart and the panel read the broker clock each 30 or 60 seconds.
- A search of the chart for a past moment (`at=`) has its own marks (scope = the moment) and never gets stale.
- The row search of the favorites panel does not compare alarm events (the alarm run does it on its next pass).
