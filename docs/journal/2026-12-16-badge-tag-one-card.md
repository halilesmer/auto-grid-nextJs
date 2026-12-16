---
date: 2026-12-16
author: Claude
type: feature
status: open
pr: [861]
features: [FRM-49]
areas: [frontend, tests]
---

# 1216-A6: formation badge and entry status tag become one card

## Request

On /chart the expected-D badge of the selected formation ("Libra · oluşuyor", `formation-d-badge`) and the status tag of the entry line ("▼ SAT girişi bekliyor · 286,1 pip", `formation-d-tag`) were two separate parts. Both could be dragged only left and right (1208-A3.5 for the badge, 1215-A6 for the tag; PR 847 and 855 journals say "horizontal only"). Halil approved the design on 2026-12-16 (Artifact "Rozet + giriş etiketi tek blok"). The rule applies to ALL formations, not only the Libra example of the design.

## Decisions (Halil, 2026-12-16)

| Code | Decision |
|---|---|
| A6.1 = B | One card. Option A ("two layers") is not built. |
| A6.2 | One link only: a dashed link goes from the card edge that faces the line, straight down to the line, with a dot at its end. The separate dashed line from the selected badge to the ring is gone. The ring (K?/D?/H2?/B?) stays. |
| A6.3 | A card that Halil placed by hand does not avoid texts. Menu item "Etiketi yerine al" (right click and double click menu of the status tag) returns it to the default place. |
| A6.4 | Badges of formations added with the eye have no entry tag: they stay single, stacked at the right edge as before, and can be dragged in all directions (dashed line to their ring). The badge of the selected formation leaves the stack and goes into the card. |
| A6.5 | The frame always ends with the text. Fixed padding: 10 px in the card, 8 px for a single badge. The width comes from the measured text (`textWidthOf`, PR 855), not from a character count. |
| Default place | Sell: card above the entry line. Buy: card below it, so on the side where D will form (before: on the side of the price). If there is no room, the other side. Horizontally: right edge 10 px right of the last candle, as before. |

## Solution

- **Card.** Corner radius 8, border `var(--info)` 1,3 px, fill `var(--card)`. Head row 21 px (dot 7 px in warning or success, formation name and state, 11 px, 600), 1 px divider, direction row 24 px. Total 46 px. Without a badge (invalid formation, state without badge) the card has the direction row only (24 px). `sizeCard` in `labelFit.ts` sets size and head from the measured widths; `separateLabels` calls it first.
- **Badge goes into the card.** `layoutExpectedD` has a new input `cardId`: that formation gets no badge in `badges` and does not count in the stack; it is returned as `head`. `FormationLayer` computes the D arrow first, because the card exists only when the arrow has a tag and the setting is not "Gösterme". The head group keeps `data-testid="formation-d-badge"` (with `data-in-card="true"`), so tests that read the name and state of the selected badge still work.
- **Side of D.** `tagOf` now sets `below = side === 'buy'`. `tag.below` is therefore the side of D, not the side of the price. Option A of PR 855 (`separateLabels`) and `placeTag` work with this value without change. Consequence: on a sell the level text ("Giriş · D = …", above the line) is on the same side as the card, so option A is needed more often. On a buy the card is below and the level text above.
- **Place by offset.** `TagOffset = { dx, dy }`. `dx` is the horizontal shift from the default place. `dy` is the distance of the card centre from the line at the card (so the card moves with the line when the chart scrolls or the scale changes); `null` means "default place, avoids texts". `placeTag(tag, offset, height)` (a number is still accepted and means `{ dx, dy: null }`). Over the whole width of the card 10 px stay between card and line (also on a sloped neck or flag line, `lineYAt`). If the card is dropped on the line, it goes to the side where its centre is. It stays in the candle pane (not RSI, not the price axis).
- **Keyboard.** `nudgeTag`: arrows 10 px, Shift 40 px. ← → keep `dy` as it is (a card at the default place still avoids texts, as in PR 855). ↑ ↓ set the place by hand. An arrow that moves the card toward the line jumps it over the line (10 px on the other side).
- **Mouse.** Drag in all directions from 4 px (shorter is a click). Cursor `move`.
- **Eye badges.** `badgeShift` is now `{ dx, dy }`, clamped to the candle pane. The dashed link goes from the nearest point on the badge edge to the ring, and shows when the badge does not cover the ring.
- **Obstacle test.** `pillOverlaps(p, o, r)` takes the corner radius. It tests the real rounded shape (two cross rectangles and four corner circles), radius 8 for the card and h/2 for old pill uses. We did not use a plain rectangle: the "12,3 pip" text near the card corner (PR 855 lesson) must not block option A.
- **Measured text.** `textWidthOf` now returns the exact width. The old slack of 2 px moved into the places that need it (level text and pips text in `separateLabels`), so the card ends with the text and not 4 px after it. Lib tests keep the estimate (`CHAR_PX`).
- **Left limit.** The card cannot go left of the start of the line (its link must stay on the line); at that place the link drops straight down from the card edge. Halil's coordinator accepted this.
- **Restore item.** "Etiketi yerine al" is disabled while the card is at the default place; its hint says why (`formation.tag.restore.disabled.hint`, `ContextMenuItem` has a new `disabled` prop).
- **Texts.** The three hints that said "left and right" now say "in all directions" (tr, en, de): `formation.dArrow.tag.move.hint`, `formation.expectedD.select.hint`, `formation.entry.status.hint`. New: `formation.tag.restore` and its hint.

| File | Change |
|---|---|
| `src/lib/formation/labelFit.ts` | `sizeCard`, `TagOffset`, `placeTag` 2D, `nudgeTag`, `pillOverlaps` with radius, `TextWidth` |
| `src/lib/formation/dArrow.ts` | `tagOf`: side of D, `EntryTag.head` |
| `src/lib/formation/drawingLayout.ts` | `cardId`, `head`, measured badge width |
| `src/components/formation/FormationLayer.tsx` | card, 2D drag and keys, eye badges 2D, restore |
| `src/components/formation/FormationLineMenu.tsx` | "Etiketi yerine al" |

## Verification

- Lib tests (`formation-entry-tag-lib.spec.ts`): 25 passed. New: card size, 2D drag, drop on the line, sloped line, pane limits, arrow keys with jump, obstacles with corner radius, default place for sell and buy, narrow formation (sell fixture, option A with the card, also with the head row: 46 px, exactly 10 px, link at the line start), and the default place for Libra, 2618, CDT, head-and-shoulders and trend continuation (`POINT_CASES`). The narrow tests use the sell case `but-sell-h4-01` at 2026-01-09T08:00: for a buy the level text is above the line and the card below, so the old buy case no longer meets option A.
- Page tests: `formation-entry-ui.spec.ts` (card, 2D drag, disabled restore item, sell card with the strict option A check after a zoom to a 150 px line, arrow keys, jump, "Etiketi yerine al", sell card above the line), `formation-d-arrow.spec.ts` and `formation-point-arrow.spec.ts` (drag of the card with the badge, "✓" head), `chart-formation-eye.spec.ts` (eye badge in 2D with the dashed link).
- The PR 855 step "drag 40 px down (horizontal only)" is replaced by the 2D drag.
- Lesson of PR 855 kept: page tests do not expect a fit of a few pixels (Mac 95 px, Linux 104 px level text); they compare with measured boxes (the card end is checked as "8 to 13,5 px right of the longest text").

## Open points

- [ ] Halil checks the card on the live chart (sell and buy, a moved card, the eye badges).
- [ ] The card is not saved: like the old tag and badge it keeps its place only while the chart stays open (key `${symbol}-${form}-${tf}`).
- [ ] The earlier journals (`2026-12-15-entry-status-tag-pill.md`, `2026-12-16-entry-tag-narrow-formation.md`) say "horizontal only" and "on the side of the price"; this entry replaces both statements.
