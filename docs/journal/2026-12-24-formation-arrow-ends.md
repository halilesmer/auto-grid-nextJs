---
date: 2026-12-24
author: Claude
type: feature
status: done
pr: [913]
features: [FRM-88, FRM-49, FRM-71, FRM-44]
areas: [frontend]
---

# Formation lines end in slanted arrows, not circles (1224-A20)

## Request
Some lines of the formations point to a target or to an entry, but ended only in a circle. Halil: "Ucu sadece yuvarlak. Ok hiç yok yani. Onu bul." After the first draft: "Buradaki oku da diğer yerlerdeki gibi çapraz hale getir. Bu çapraz hale getirme olayını global bir kural olarak belirle. Her yerde aynı olsun." Design approved on 2026-12-24.

## Decisions
| Code | Place | Now |
|---|---|---|
| A20.10 | Trend continuation, measure line `Z-TDF-03` | Orange arrowhead at the target |
| A20.11 | Head and shoulders, measure line `Z-OBO-04` | Orange arrowhead at the target |
| A20.12 | Butterfly, Crab, Cypher, B not broken: path to "D?" | Arrowhead at "D?" (the distance arrow goes to B) |
| A20.13 | Double top/bottom after the touch: "H2?" | Short arrow (34 px) from the price side to the edge |
| A20.14 | Formations added with the eye | With D: the path has the arrowhead. Without D: a pale arrow. |
| A20.15 | Trend continuation without an entry level: "B?" | Arrowhead at the last price |
| A20.16 | Link of the card "AL/SAT girişi" to the line | Small slanted arrow |
| A20.17 | Rule for all arrows | No arrow is vertical. It leans to the right: horizontal way = 30 % of the vertical way. The tip is exactly at the price. Arrows with two fixed ends go straight between them. |

The points of the structure (X, A, B, C, D, LS, K, RS, H1, LOW) stay circles. So do rings that an arrow already points to: "D?" with the distance arrow, the goal ring of an open trade.

## Solution
| File | Change |
|---|---|
| `lib/formation/drawingLayout.ts` | New primitive `head`. One home for the rule: `ARROW_SLANT`, `slantTo`, `shaftOf`, `headPoints`. `waitsForB` is the one source for "B not broken". `layoutExpectedD` returns `arrows` for added formations; `rings` holds only formed D points. |
| `lib/formation/dArrow.ts` | `marker.arrow` in the state `signal`. The red arrow at an invalid B is slanted too. |
| `components/formation/FormationLayer.tsx` | `ArrowMark` draws line and head for the marker, the added formations, the card link and the red arrow. |
| `components/chart-page/OneChart.tsx` | Legend: without an open trade the line says "from the last point to the target" (`targetLegendOf`). |

## Lessons
- An added formation with D had two rings at the same point, one of the path and one pale. A second arrow there would cover the first, so only the path has the head.
- The price of a double top comes from below, so the short arrow does too. The name "H2?" and the note stand on the other side.
- For a new arrow, use `slantTo`. Do not calculate a tip in the component.
- A new page test that waits for `data-scan-ms` must be in one list of `e2e/fixtures/scan-heavy.ts` (SYS-22). Measure it before the full precheck; the miss cost one full run. Measured here: 64–110 ms, light list.
