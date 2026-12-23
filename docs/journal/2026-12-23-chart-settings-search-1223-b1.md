---
date: 2026-12-23
author: Claude
type: feature
status: open
pr: [909]
features: [UI-38]
areas: [frontend]
---

# Search box in the chart settings

## Request

Halil asked for a search box for all headings of the chart settings (1223-B1). He approved the clickable design on 2026-12-23.

## Solution

| File | Change |
|---|---|
| `components/chart-workspace/SettingsDialog.tsx` | Search box in the left menu, results, hit counts, empty state, "Göster" |
| `components/chart-workspace/SettingsSearch.tsx` | `SettingsSearchContext`, `SearchItem`, `Highlight` |
| `lib/chart-workspace/settingsSearch.ts` | Match without regard to case and Turkish letters |
| `FormationLineTable`, `FormationEntryBlock`, `ContextOverlays` | Each section filters itself |

## Why

Each section filters itself, because the dialog gets these sections as ready components. The dialog reads the hit counts from the `data-search-item` elements. Thus it does not keep a second list of settings.

## Verification

`scripts/features/precheck.sh`: OK, e2e ran=6843 passed=6843 failed=0.

## Open points

- [ ] Halil: examine the search in the browser.

## Lessons

- A new block in "Auto Grid katmanları" must read `filter` and put each result in a `SearchItem`. Else it shows all its content in each search.
- Do not wrap a text input in `Tooltip`. The tooltip stays open while the user types and takes the first Escape. Use `InfoHint` in a `data-tooltip-scope` container.
