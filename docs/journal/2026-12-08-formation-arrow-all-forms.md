---
date: 2026-12-08
author: Claude
type: decision
status: open
pr: [785]
features: [FRM-49]
areas: [frontend, tests]
---

# Distance arrow for all eleven formations

## Request
The project owner wants the arrow of a forming formation for all formations, not only for the six with a point D.
Design: https://claude.ai/artifact/YJHChuBgYUg9BdUcRhUFYH. The design was approved 2026-12-08.

## Decisions
| Code | Decision |
|---|---|
| 1208-A3.1 | The ring has the name of the final point with a question mark: D?, K?, H2?, B?. |
| 1208-A3.1.1 | A tooltip opens on the ring. It tells how the entry occurs, the last close, the distance in pips and the missing required rules. |
| 1208-A3.2 | Head and shoulders and trend continuation show the note "close" at the ring. |
| 1208-A3.3 | Double top or bottom: the zone of H1 is touched and there is no entry. No arrow. The ring stays with a note. |
| 1208-A3.4 | The arrow is diagonal: horizontal distance = 30 % of the vertical distance. The ring moves to the right for this. The arrow head grows with the line width. This applies to all eleven formations. |
| 1208-A3.5 | The badge of a forming formation moves horizontally with the mouse. A dashed line joins it to the ring. The offset is not saved. A move of less than 4 px is a click. |

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/entryLevel.ts` | `pendingEntryOf`: the entry that CDT, LIB, OBO, TDF and 2618 wait for. `entryLevelOf` did not change. |
| `frontend_nextjs/src/lib/formation/drawingLayout.ts` | `ringSpot`: one position of the ring for drawing, badge and arrow. `expectedD` covers the five formations. |
| `frontend_nextjs/src/lib/formation/dArrow.ts` | Diagonal arrow, ring marker with note, tooltips of the five formations. |
| `frontend_nextjs/src/components/formation/FormationLayer.tsx` | Ring tooltip, sloped entry line, arrow head size, badge drag. |

| Formation | Target of the arrow | Entry |
|---|---|---|
| 2618 | Entry of the trade (0.618) | Touch |
| Libra | Entry of the trade (chosen edge) | Touch |
| Double top/bottom | Near edge of the zone of H1 (Z-CDT-01) | Touch, with RSI at H1 or a reversal candle |
| Head and shoulders | Neckline (Z-OBO-02), at the position of the ring | Close beyond the line |
| Trend continuation | Flag: upper line (Z-TDF-01a). Other forms: far edge of the zone of H1 (Z-TDF-04) | Close beyond the edge |

## Why
- **1208-A3.3, different text than the design.** The design says "waiting for RSI". The code measures the RSI at the past point H1 (CDT-12), so it cannot arrive later. After the touch the entry waits for a reversal candle (CDT-13, journal 2026-12-05-cdt-13-confirmation-entry). The note and the tooltip say "reversal candle". "Waiting for RSI" shows only when CDT-12 cannot be measured. Before the touch, the tooltip says if the RSI at H1 is there or not.
- The sloped neckline and flag line get the entry line along the line, not a horizontal line (as in the design).
- No arrow for trend continuation and head and shoulders when the last close is already beyond the edge, or when the trade already has an entry.
- Sloped line (neckline, flag): the ring is on the line at its position. The price in the text, on the axis and in the pips is the price at the next candle, so that zoom and scroll do not change it. The design table says "at the next candle". The line has two pieces, with a bend at the last candle, because the axis has no weekends on the left side.
- Trend continuation with an open shape (flag without C2, box without enough touches): the arrow shows, and the tooltip says that the shape must be complete first.
- The "D? zone" band collects only D levels. The new badges of the other five formations do not join it.
- The old stub "B?" from the zigzag to the last close is removed for these two formations, so that there is only one "B?". Head and shoulders keeps the dashed line from the right shoulder to the price.
- Visible effect on the harmonic formations: when one of the five formations is also forming on the same timeframe, there are two or more badges, and they stack at the right edge (the existing rule for more than one badge). The test `formation-page.spec.ts` (FRM-44) took the first badge as the badge of ABCD; it now takes the badge with the ID of ABCD.
- The entry price of the five formations is also on the price axis. The test `chart-price-scale.spec.ts` (UI-30) shows a forming double top and compares axis images, so it was flaky: the label came when the search ended. The test now waits for the end of the search.
- Invalid reasons, the open trade label, the stop and target areas and the B break stay with the six harmonic formations. This was not part of the request.

## Open points
- The formations were not examined with live data of the VPS.
- Double top or bottom: if the first reversal candle closes beyond the target or the stop, the code gives no entry later. The candidate does not tell this case apart, so the note still says "waiting for a reversal candle".
