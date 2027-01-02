---
date: 2027-01-02
author: Claude
type: change
status: done
features: [UI-44, FRM-18, FRM-76]
areas: [frontend, tests]
---

# Timeframe bar: favorites, and green numbers for valid formations only

Halil asked for both. He approved the design on 2027-01-02.

## Green numbers

- Before: the badge of a timeframe counted valid hits and forming hits (`countsAsHit`). Example from the test data: one valid Gartley on H4, badge 5.
- Now: the badge counts the formations with all required rules met, one time per formation and timeframe (`stripTotals`).
- The same numbers go to the total on the table button, the row "Geçerli" of the card, the chips in the conditions panel, the phone buttons, and the chips and row total of a product in the favorites sidebar.
- Not changed: the badges on the formation names and the "candidates found" message. They count candidates, and their color or text says so. The badges of the favorites filters count products, and the buttons "Zorunlu şartlar" and "Takip" control them.

## Favorites

- Desktop: the bar shows the starred timeframes (default M15 H1 H4 D1). The arrow opens all nine.
- Halil (comment on the design): a timeframe without a star must not show in the bar. Thus the arrow shows the selected state, and its name and hint give the timeframe.
- The choice is in `localStorage` (`chartfo-analysis-prefs`, `tfFavorites`), per browser. The worker does not store it.
- The phone layout is not changed.

## Tests

- New: `e2e/mocked/chart-timeframe-favorites.spec.ts` (@UI-44).
- A test that selects a timeframe without a star uses `pickTimeframe` (`e2e/fixtures/timeframe.ts`).
