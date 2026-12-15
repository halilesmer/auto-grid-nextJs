# 1215-A1: an X closes the card panel (UI-22)

## Decision
Halil, 2026-12-15: the card panel on the chart page gets an X at the top right. Before this change, only the "Kart" button in the right rail closed the panel. Halil approved the design (Artifact "Kart paneline kapatma X'i").

## Change
- `ChartSideRail.tsx`: the title row of the card panel (from 1024 px) has a ghost icon button with an X on its right side (`data-testid="chart-panel-close"`). The title row keeps its height (28 px); the button is 24 px.
- The X calls the same function as the "Kart" button of the rail. It closes only the card. The favorites panel stays open. The "Kart" button opens the card again on the last tab.
- New i18n keys `chart.card.close` and `chart.card.close.hint` (tr/en/de).
- Below 1024 px the floating card does not change. It has its own collapse button, and the phone layout is out of scope (2026-11-23).
- The favorites panel has no X. Halil did not ask for it (open question 1215-A1.1).

## Verification
New UI-22 test in `e2e/mocked/chart-one-chart.spec.ts`: the X is at the top right of the card panel, it closes only the card, and the "Kart" button opens the card again on the last tab.

![X in the card panel](images/2026-12-15-card-panel-close-x.png)
