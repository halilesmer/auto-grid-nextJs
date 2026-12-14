# 1214-A1: a second click on a favorite ignored the chosen timeframe

Feature: FRM-29.

## Symptom

Halil selects 4h in the favorites panel and clicks a product: the chart shows H4. Halil then selects 1h and clicks the same product: the chart stays on H4.

## Root cause

`openFavorite` in `OneChart.tsx` closed the card on a second click on the product with the open card (1201-A1.2). It did not examine the timeframe filter.

## Change

The second click closes the card only if no timeframe filter is selected, or if the chart already shows the selected timeframe. In all other cases, the click opens the product in the selected timeframe. The timeframe buttons alone still do not change the chart (1207-A2).
