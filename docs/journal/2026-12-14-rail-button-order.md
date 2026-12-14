# Chart page rail: the favorites button is above the card button (FRM-29)

## Decision
Halil, 2026-12-14: swap the two buttons of the right rail. "Favoriler" is on top, "Kart" is below it. The order of the panels does not change (chart, card, favorites, rail).

## Verification
The FRM-29 row-click test now examines the button order. It failed on the old code and passes on the new code.

![rail](images/2026-12-14-rail-button-order.png)
