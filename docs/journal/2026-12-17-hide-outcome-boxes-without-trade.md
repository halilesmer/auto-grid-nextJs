# 1214-A2.5.2: no outcome boxes on a card without a trade

Date: 2026-12-17. Follows PR 856 and PR 860 (`2026-12-16-second-entry-stop-label-and-card-images.md`, "Observations").

## Decision

Halil, 2026-12-17: option A, "hide". A formation card without a trade shows no "Sonuç (risk = 1)" boxes.

## Change

`FormationTrade.tsx` only (display). Both kinds of box (`trade-outcomes`: one target and several targets) need `!trade.blocked`.

- `blocked.by` = `crv`, `spread` or `invalid`, with or without `wait`: no boxes.
- Reward-to-risk row, entry, stop, target and the reversal-candle rule stay. The ratio row gives the reason.
- Second entry with a reversal candle (`trade.reversal`, no `blocked`): the boxes stay. They use the new entry and stop (ratio 2.79 in the image below).
- `noRisk`: the card does not show the status line (`blocked.by === 'noRisk'` is not a status), and the entry is `null`. `tradeMetrics` gives `null`, so `outcomesOf` and `singleOutcomesOf` gave no boxes before this change. The new guard changes nothing there.
- AB=CD early reversal card: no boxes before and after.

No detection, golden, `RULE_VERSION` or `trade.ts` change.

## Tests

- `formation-trade.spec.ts`, helper `expectNoTrade` (OBO and 2618 with ratio below 1): `trade-outcomes` count 0. Red before the change (OBO), green after.
- New `formation-trade-blocked-ui.spec.ts` (FRM-39, FRM-75): wait, spread, invalid (`tdf-bowl-h4-01`), and the second entry with synthetic H1 candles. Without the change the three "no trade" cases fail and the second-entry case passes. With the change all four pass.
- A trap in the second-entry fixture: flat H1 candles must stay above the target (1.381 for the sell), or the window closes with "target".

## Card images (mock worker, 1440 px, no account number)

| State | Light | Dark |
|---|---|---|
| Waiting for the reversal candle (ratio 0.43) | ![](images/outcomes-hidden-wait-light.png) | ![](images/outcomes-hidden-wait-dark.png) |
| No trade, stop closer than the spread | ![](images/outcomes-hidden-spread-light.png) | ![](images/outcomes-hidden-spread-dark.png) |
| No trade, pattern invalid at the entry | ![](images/outcomes-hidden-invalid-light.png) | ![](images/outcomes-hidden-invalid-dark.png) |
| Second entry open: the boxes stay | ![](images/outcomes-hidden-second-light.png) | ![](images/outcomes-hidden-second-dark.png) |

The "no trade, ratio below 1" card without `wait` is the AB=CD early reversal card and the OBO and 2618 cards in `formation-trade.spec.ts`; its look is the same as the spread card.
