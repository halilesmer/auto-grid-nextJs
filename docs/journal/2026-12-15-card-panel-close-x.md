# 1215-A1: an X closes the card panel and the favorites panel (UI-22)

## Decision
Halil, 2026-12-15: the card panel on the chart page gets an X at the top right. Before this change, only the "Kart" button in the right rail closed the panel. Halil approved the design (Artifact "Kart paneline kapatma X'i"). After the approval he asked for the same X on the favorites panel (1215-A1.1).

## Change
- `ChartSideRail.tsx`: the title row of the card panel (from 1024 px) has a ghost icon button with an X on its right side (`data-testid="chart-panel-close"`). The title row keeps its height (28 px); the button is 24 px.
- The X calls the same function as the "Kart" button of the rail. It closes only the card. The favorites panel stays open. The "Kart" button opens the card again on the last tab.
- New i18n keys `chart.card.close` and `chart.card.close.hint` (tr/en/de).
- Below 1024 px the floating card does not change. It has its own collapse button, and the phone layout is out of scope (2026-11-23).
- 1215-A1.1: the header of the favorites panel has the same X on its far right, right of the add button (`data-testid="favorites-panel-close"`). It calls the same function as the "Favoriler" button of the rail: it closes only the favorites, and an open card moves to the rail. New i18n keys `chart.favorites.close` and `chart.favorites.close.hint` (tr/en/de).
- The two X buttons are not on one line: the title row of the card is 28 px high, the header of the favorites is 38 px high. The X buttons are 5 px apart vertically. This change does not align the two headers.

## Verification
Two new UI-22 tests in `e2e/mocked/chart-one-chart.spec.ts`:

- The X is at the top right of the card panel. It closes only the card, and the "Kart" button opens the card again on the last tab.
- The X is at the top right of the favorites panel, right of the add button. It closes only the favorites, and the card stays open.

One run of `chart-one-chart.spec.ts` had one failure: "Panel und Leiste überdecken Chart und Preisachse nicht (1100 px, open)" (timeout of the price scale poll). The test opens only the card. The load average of the Mac was 49 at that time. The same test passed in 3 of 3 repeats.

![X in the card panel and in the favorites panel](images/2026-12-15-card-panel-close-x.png)
