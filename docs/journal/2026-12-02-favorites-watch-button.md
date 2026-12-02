---
date: 2026-12-02
author: Claude
type: decision
status: open
pr: [716]
features: [FRM-51, FRM-29]
areas: [frontend]
---

# Favorites: button "Takip" beside "Zorunlu şartlar" (1202-A1)

## Request
Halil wants a second button "Takip" beside "Zorunlu şartlar" in the favorites sidebar (2026-12-02). A formation goes to "Takip" when its C leg is complete (if the formation has a C leg) and at least 3 of its required rules are met. Invalid formations are in neither list. He approved the design page (two artboards: clickable panel and a table of example formations).

## Decisions
- **1202-A1.1** The two buttons exclude each other: a click presses one and releases the other, a second click releases it. With both released, the favorites count all counted hits as before (valid, or forming with the penultimate point). A valid formation is only under "Zorunlu şartlar", not under "Takip".
- **1202-A1.2** Formations without a C point (Libra, head and shoulders, CDT, trend continuation, 2618) need only the 3 required rules, not their own penultimate point. This follows Halil's words "if the formation has a C leg". If such formations make noise in the list, the stricter rule (penultimate point, as `countsAsHit`) is the alternative.

## Solution
- `watchesHit` in `lib/formation/scan.ts`: verdict `forming`; if `PENULTIMATE_POINT[form]` contains C, the hit must count (`countsAsHit`, C is set); `checkScore(candidate).requiredMet >= WATCH_MIN_REQUIRED_MET` (3, `params.ts`). Inactive rules and bonus rules do not count.
- `formedHits` merges the hits of one formation and timeframe into one `FormedHit` with flags: `forming` (no valid hit), `watch` (a Takip hit), `watchOnly` (no counted hit; only possible for formations without C). A pair with a valid hit and a separate forming Takip hit shows under both buttons.
- `FavoritesScope.onlyValid` became `mode: 'valid' | 'watch' | 'all'`. `useFavoritesView` stores `mode` under the same localStorage key; an old entry with `onlyValid` still applies (true = valid, false = all).
- `FavoritesModes` replaces `FavoritesOnlyValid` and renders both chips (`fav-only-valid`, `fav-watch`) with the same shape. Texts in tr/en/de: Takip, Watch, Beobachten; the hints of "Zorunlu şartlar" and of the timeframe strip name the new button.

## Tests
`e2e/mocked/formation-favorites-watch-lib.spec.ts` (FRM-51): rule of `watchesHit`, flags of `formedHits`, filters per mode. `formation-page.spec.ts` (FRM-51): the buttons release each other, Takip shows the forming Bat of the mock and not the valid Gartley, the choice stays after reload, an old `onlyValid: false` entry means both released. `formation-favorites-lib.spec.ts` (FRM-29) uses `mode` now.

## Open
- Live check on the DEMO account: compare the Takip list with the checklist of the single view.
