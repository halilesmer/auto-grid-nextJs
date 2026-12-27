---
date: 2026-12-27
author: Claude
type: feature
status: open
pr: [936]
features: [UI-42]
areas: [frontend]
---

# Search box in the app settings

## Request

Halil asked for a search for all settings in the settings window (1227-A2). He selected design A of three: the results take the place of the menu.

## Solution

| File | Change |
|---|---|
| `lib/settingsIndex.ts` | List of all settings: section, tab, title key, anchor selector |
| `components/settings/SettingsSearch.tsx` | Search box, results, keyboard, mark on the selected row |
| `components/settings/SettingsDialog.tsx` | Search in the menu column, section and tab jump |
| `i18n/messages/settingsSearch.ts` | Texts and synonyms (`sdlg.find.kw.<id>`), tr/en/de |

## Why

The dialog draws only the open section. Thus the search cannot read the page and keeps its own list. A test opens each entry and examines that its anchor exists. The test does not find a new setting that is not in the list.

Only personal settings and the connection status show a current value. The system values are not loaded before their tab opens (1227-A3.1).

The match uses `normalizeSearch` of the chart settings search (UI-38).

## Open points

- [ ] Halil: examine the search in the browser.

## Lessons

- A new setting in the app settings needs an entry in `lib/settingsIndex.ts` and a synonym key.
- `Button` has `sm:h-*` classes. A two-line button needs `h-auto sm:h-auto`.
