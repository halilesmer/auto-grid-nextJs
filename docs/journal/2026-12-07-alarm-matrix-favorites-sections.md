---
date: 2026-12-07
author: Claude
type: feature
status: closed
pr: []
features: [FRM-52, FRM-43]
areas: [frontend, tests]
---

# Alarm matrix: sections Favoriler and Eklenenler, add with +

## Request
Halil, 2026-12-07 (1207-A1 to A4): remove the second "Ayarlar" button in the alarm menu. It opened the trend panel inside the menu and split the window. Rename "Tüm favoriler" to "Favoriler". Show each favorite in the table. Add products that are not favorites with a + button. Show favorites and added products differently.

## Decisions
- Design 3 "İki bölüm ayırıcı" of 10 proposals (artifact "Alarm tablosu: 10 öneri"). Both sections open and close (comment by Halil). Each section heading has a +. The + above the matrix first asks for the section (comment by Halil).
- Variant A for the boxes of a favorite (artifact "Favori satırı kutuları"): a favorite without an own row shows the values of the Favoriler row as hollow boxes. A click creates the own row with the changed value. ↺ deletes the own row. The space for ↺ is always reserved, so the columns do not move (comment by Halil).
- Assumption 1207-A4.1: + in Favoriler adds the product to the favorites list on the worker (it also shows in the favorites bar).
- Assumption 1207-A4.2: the product list of + is the symbol list of the account (`useSettingsStore.symbolDetails`).

## Change
- `FormationAlarmMenu.tsx`: `TrendRow` has no button and no panel. The keys `formation.alarm.trend.settings(.hint)` are deleted.
- `AlarmMatrix.tsx`: sections with `aria-expanded`, state in `localStorage` key `grid-robot-alarm-sections`; a row per favorite (`data-own`, cells with `data-inherited`); section Eklenenler = own rows without favorite; `AddPicker` with search.
- `useFormationAlarm.ts`: `addRow(symbol, rule, quiet)`; the hook also returns `favorites` and `addRow`.
- i18n tr/en/de: the row name is "Favoriler / Favorites / Favoriten" in all texts that name it; new keys for sections, +, ↺ and the inherited box.

## Defect found during the work
A second `useSymbolDetails` instance clears `symbolDetails` in the store and loads again (`lastFetchedAccountRef` is per instance). The first version of the picker used it, so each open of the picker emptied the symbol list of the page. Now the picker reads the store and loads only when the store is empty.

## Evidence
- `scripts/features/run.sh e2e FRM-52`: 18 passed. `run.sh e2e FRM-43`: 5 passed.
- Screenshots of the menu (temporary Playwright spec) match design 3.

## Open
- Eye check by Halil in the live app.
