---
date: 2026-12-07
author: Claude
type: decision
status: closed
pr: []
features: [FRM-29]
areas: [frontend, tests]
---

# Favorites: a valid formation stays until its trade ends

## Request
Decisions 1207-A2 and 1207-A2.1 (Halil, 2026-12-07, design artifact "Favoriler: Zorunlu şartlar önce, zaman dilimi sonra"):
- In "Zorunlu şartlar", every formation on every timeframe stays in the list until its trade ends. Then it moves to "Geçmiş".
- 1207-A2.1.1: a formation with a TP3 stays until TP3 (option A). It does not end at TP2.
- The timeframe is not mandatory. The order is: kind, formation, timeframe.
- New valid products go to the top of the list and have a mark.

## Diagnosis (before)
- The favorites search (`FormationScanRunner`) runs on each new M15 candle for all four timeframes. The buttons only filter the result.
- Each run replaced the result of a product (`useFavoritesScanStore.put`). The search keeps one candidate for each formation and timeframe. A valid hit therefore left the list when a newer candidate replaced it or when a rule failed, also when its trade was still open.
- The table kept the order of the favorites list. There was no sort.

## Change
- The source of "still open" is the record of "Geçmiş" (FRM-54). It already calculates the trade state and `isEnded` (stop, breakeven after TP1, TP2 without an open TP3, TP3, target). Thus decision A2.1.1 needs no new rule.
- `historyView.openRows`: trades that did not end and that have the current rule version. The browser copy of the record now keeps these rows first (`useFormationHistorySync`), the "Geçmiş" window still shows only ended rows.
- `OneChart` runs the record sync while the favorites list is open, again after each favorites scan (`tick` = last M15 slot). With the list closed, the sync does not run: the first precheck showed 16 instead of 4 rate requests in the FRM-30 alarm tests when the sync ran in each tab all the time.
- `scan.withOpenTrades`: open trades become valid pairs of the favorites result, with `validAt`.
- `scan.favoriteSymbols`: with "Zorunlu şartlar", products with a valid formation come first, the newest `validAt` first. A valid hit that the record does not know yet counts as the newest. The other products keep the list order.
- Panel: kind row, formation row, timeframe row. No "Hepsi" button; no timeframe = all four. A timeframe without the formation is disabled. The chart changes its timeframe only on a product click (`favoriteTarget`). The stored view changed from `allTimeframes` to `tf` (old entries read as "all").
- Row: mark "YENİ" when the hit is new in the latest scan (not recorded yet, or `validAt` in the current M15 slot), and the age since `validAt`.
- i18n tr/en/de for the new texts and hints.

## Evidence
See the PR: tsc, lint, e2e FRM-29, FRM-51, FRM-55.

## Open
- The record covers the 11 formations of `HISTORY_FORMS` (all formations of the search today). A new formation outside this list would leave the list as before.
- Halil's visual check on the live page.
