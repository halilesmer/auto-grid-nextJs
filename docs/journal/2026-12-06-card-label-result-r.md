---
date: 2026-12-06
author: Claude
type: feature
status: done
pr: []
features: [FRM-55]
areas: [frontend]
---

# Card label shows the result in R when the layout is narrow (1206-A17)

## Request

The approved design (1202-A3, board 3) shows "bitti · stop −1,00" in the top pill of the formation card. Live, the pill showed the R value only at 79 rem or more of `formation-main`; below that only the ✕ or ✓ symbol stayed.

## Decision

- Wide layout: no change. The pill (`status-ended`) keeps "bitti · result R".
- Narrow layout (13 inch): the symbol gets the signed R next to it (`status-ended-r`, for example "−1,00"). Red (`danger`) for a stop, green (`success`) for a target. The sign and the symbol also carry the meaning, not only the colour.
- No R value (`ended.r` is null): nothing is added. A target of a single-target trade has its CRV as R (`singleOutcomesOf`).
- The R value comes from `endedLabelOf` (`realizedOutcomesOf`: fill prices, half and half, one third with a big AB=CD target). The Geçmiş window is unchanged (1205-A3.1). The side row of the card keeps "bitti · result" without R, as in the design.
- No new text: the number uses `useFormat()`. The button hint and the accessible name already contained R.

## Test

`formation-history-ui.spec.ts` (`@FRM-55`, "Kart üst etiketi"): at 1440 px the narrow label shows "−1,00" with `text-danger`, the aria-label has the value; at 1920 px the pill has it and the narrow label is hidden. The test failed before the change (`status-ended-r` not found).
