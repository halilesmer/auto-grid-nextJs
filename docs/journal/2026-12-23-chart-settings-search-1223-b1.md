# Search in the chart settings (UI-38, 1223-B1)

Halil asked for a search box for all headings of the chart settings. He approved the clickable design on 2026-12-23: box at the top of the left menu, results with the real controls, hit counts per section, a "Göster" button.

- Each section filters itself. `SettingsSearchContext` (`components/chart-workspace/SettingsSearch.tsx`) gives the query. A new block in "Auto Grid katmanları" must read `filter` and put each result in a `SearchItem`; a block that does not do this shows all its content in each search.
- The dialog reads the hit counts from the `data-search-item` elements. It does not keep a second list of settings.
- Do not wrap a text input in `Tooltip`. A text input has `:focus-visible` after each focus, so the tooltip stays open while the user types, covers the results and takes the first Escape. Use `InfoHint` in a `data-tooltip-scope` container.
