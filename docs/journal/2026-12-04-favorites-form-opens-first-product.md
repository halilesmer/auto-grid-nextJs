---
date: 2026-12-04
author: Claude
type: decision
status: done
pr: []
features: [FRM-29]
areas: [frontend, tests]
---

# Favorites: a formation button opens the first product of the filtered table

## Request
Halil filters the favorites in steps: timeframe, then "Zorunlu şartlar" or "Takip", then a formation. The formation is the last step. When he selects it, the first product of the filtered table must open at once in the chart. Before this change the table changed, but the chart stayed on the previous product (example: "Libra" showed only EURGBP, but the chart stayed on AUDCAD).

## Change
- `OneChart.tsx`: the body of `openFavorite` is now `showFavorite(symbol, form, byFilter)`. `pickFavoriteForm` calls it with the first product of `favoriteSymbols(…, next)`.
- The formation button calls `showFavorite` directly, not `openFavorite`. Reason: `openFavorite` closes the card when the product is already open (1201-A1.2). The formation button must never close the card.
- Below 1024 px the formation button keeps the favorites panel open (a row click closes it, as before).
- A second click on the same formation removes the filter only; the product stays.
- The form is passed as an argument, because `filter` in the closure still has the old value in the same click.
- When no product matches (not possible from a visible button, but safe), the button sets only the formation, as before.
- Hints `formation.fav.form.hint` and `formation.fav.form.all.hint` (tr/en/de) say that the click opens the first product.

## Scope
Only the formation button opens a product. A change of timeframe or of "Zorunlu şartlar"/"Takip" while a formation filter is active does not open a product. If Halil wants this too, it is a separate decision.

## Test
`e2e/mocked/formation-page.spec.ts`, "Klick auf eine Formation öffnet das erste Produkt der gefilterten Tabelle" (@FRM-29): first product opens with its card, the second click keeps the product, a repeat on the open product keeps the card open.
