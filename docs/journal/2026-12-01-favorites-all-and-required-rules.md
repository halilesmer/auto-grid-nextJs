---
date: 2026-12-01
author: Claude
type: feature
status: open
pr: []
features: [FRM-29]
areas: [frontend, tests]
---

# Favorites: "Hepsi" and "Zorunlu şartlar" buttons

## Request
Halil, 2026-12-01: in the favorites panel of /chart, after a click on one timeframe, there was no way back to all timeframes. He asked for a "Hepsi" (all) button. In the same place he asked for a filter that shows only finished formations (all required rules met). The design went through an Artifact: first a checkbox, then a toggle button in the style of the chart timeframe selector (orange line at the bottom when pressed), named "Zorunlu şartlar". At the end all buttons in this area got one style. Halil approved the final design ("devam").

## Solution
- The favorites scan keeps each counted hit (the same rule as the badge of the single-product view, `countsAsHit`: valid, or forming with the penultimate point). A forming hit has the flag `forming: true`. A valid hit has no flag, so an old result (only valid hits, for example from another tab) gives the same counts.
- "Zorunlu şartlar" is pressed on the first visit: only valid hits count. This is the same result as before. Released, forming hits count too. Invalid hits never count.
- "Hepsi" counts all four timeframes. It filters the favorites only. The chart keeps its timeframe. A click on a timeframe ends "Hepsi" and moves the chart to that timeframe (as before).
- Row click with "Hepsi": the chart timeframe stays if the product has the formation there. If not, the highest timeframe with the formation opens (D1, H4, H1, M15).
- The browser keeps "Hepsi" and "Zorunlu şartlar" (`localStorage` key `grid-robot-favorites-view`). The formation filter is not kept (as before).
- All buttons (timeframes, "Hepsi", "Zorunlu şartlar", formations) use the look of `TimeframeSelect`: pressed = `bg-accent`, full text colour and a 2 px line in `primary` at the bottom. Released = card colour, muted text. The timeframes are one joined strip, because five separate buttons do not fit in the panel (about 288 px). The orange fill of the selected formation is gone. All count badges are green.

- Rebased onto PR 708 (1201-A1, the card opens on the left of the favorites; a second click on the same product closes it). `openFavorite` keeps that behaviour and uses `favoriteTarget` for the timeframe. The row hint and the FRM-29 catalog text describe both behaviours.

| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/scan.ts` | `FormedHit.forming`, `formedHits` keeps counted hits (valid wins), `FavoritesScope` (`tf` or `'ALL'`, `onlyValid`) for `formedSummary`, `timeframeCount`, `favoriteSymbols`; new `favoriteTarget` for the row click. `isFormed` removed. |
| `frontend_nextjs/src/hooks/useFavoritesView.ts` | New: "Hepsi" and "Zorunlu şartlar" in the browser (same pattern as `useFormationSidebar`). |
| `frontend_nextjs/src/components/formation/FormationFavoritesBar.tsx` | One button style; "Hepsi" segment; new `FavoritesOnlyValid`. |
| `frontend_nextjs/src/components/formation/FavoritesSidebar.tsx` | Slot for the "Zorunlu şartlar" row between timeframes and formations. |
| `frontend_nextjs/src/components/chart-page/OneChart.tsx` | Scope from the view; "Hepsi" does not change the chart; row click through `favoriteTarget`. |
| `frontend_nextjs/src/i18n/messages/formation.ts`, `hints.ts` | Texts and hints in tr, en and de. |

## Why
- "Hepsi" cannot be a chart timeframe: the chart shows one timeframe. So it is a mode of the favorites only.
- The scan keeps forming hits instead of a second scan: the hits are already there, the flag costs nothing.
- Default pressed: the favorites showed only valid formations before. Nothing changes until Halil releases the button.

## Verification
- `tsc --noEmit` and `eslint` on the changed files: no errors.
- `scripts/features/run.sh e2e FRM-29`: 24 passed (with the review fixes: 25 passed, together with a temporary width test).
- Width: a temporary test set a two-digit badge ("88") on all five timeframe buttons. With 6 px padding the strip needed 273 px and had 269 px; "D" was cut (the design had 7 px, which is 10 px more). With 5 px padding it needs 263 px of 263 px. The strip also scrolls (`overflow-x-auto`) instead of cutting.
- Screenshots of the panel in dark and light theme (1440 px, mocked worker): default view and "Hepsi" with "Zorunlu şartlar" released. They match the approved design.
- `precheck.sh` on the final code: OK (catalog, worker, lint, tsc, e2e: 4952 passed, 0 failed, 2 flaky). The 2 flaky tests are ANA-08 (`analysis-trades.spec.ts:101` and `:147`). They wait 7 s for `data-scan-ms` of the single-product scan, which this change does not touch. They passed on retry. The Mac was under load (the precheck waited 1699 s for the lock).
- After the rebase onto PR 708: `tsc --noEmit` has no errors, and `scripts/features/run.sh e2e FRM-29` gives 28 passed, together with the four card tests of PR 708. The full precheck ran before the rebase; CI runs it on the PR.

## Review
The `reviewer` agent found no critical problem. Applied: narrower strip (above), neutral empty text for one timeframe ("no formation" instead of "no formed formation", because forming hits can count now), updated comments in the scan store and runner, the guard for a chart without formation search moved into `favoriteTarget` (with a test), `favScope` as one `useMemo`. Not applied: a shared helper for `useFavoritesView` and `useFormationSidebar` (only two users).

## Open points
- [ ] Halil's check by eye on the live page (13 to 26 inch screen, light and dark theme).
