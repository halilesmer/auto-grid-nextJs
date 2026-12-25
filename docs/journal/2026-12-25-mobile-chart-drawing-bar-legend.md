---
date: 2026-12-25
author: Claude
type: decision
status: open
pr: [916]
features: [UI-39]
areas: [frontend]
---

# Phone chart: drawing bar, indicator rows, pane buttons (1224-A18.4)

## Request
Fourth step of the plan 1224-A18 (see `2026-12-24-mobile-chart-frame.md`). The toolbar of a selected drawing, the indicator names and the pane buttons must work on the phone as in design B.

## Decisions
| Topic | Decision |
|---|---|
| Toolbar of a drawing | It takes the place of the bottom row. With hidden buttons it is above the time axis. Popups open above it. |
| Indicator row | Color, name and value only. The whole row is the button of the menu. Hide, settings and delete are in the menu. |
| Pane buttons | Not in the chart. A row at the bottom of the same menu: collapse, maximize, remove pane, up, down. |

## Deviations from the design and the decisions
- At 844 × 390 an oscillator pane is about 26 px high. Its row is as high as the pane, not 34 px. Two rows of 34 px covered each other.
- The design has no "up" and "down". The web page has them, thus the menu has them.
- At 844 × 390 an open pane is lower than a collapsed pane (32 px). This is the same as before.

## Findings
| Finding | Correction | Test |
|---|---|---|
| The toolbar stayed during a drag with the finger. The workspace starts a drag only for the drawing below the pointer, and the touch controller sent the press without a move before it. | The controller sends a move (hover) before the press. | yes |
| After a tap the browser keeps a "mouse" at that spot. A button that appeared below it showed its hint. | The tooltip ignores a hover in the phone layout on a screen without hover. | yes |
| A long indicator row did not wrap. The wrapper of the tooltip did not shrink. | The row passes the classes to the wrapper. | yes |
| In a maximized pane the row covered the symbol line and the price row. | The row starts below them. | yes |
| The helper of the touch test found its "empty point" in the RSI pane after the pane tiles were removed. The pane has no candle right of the last one. | The helper stays in the price pane. | - |

## Changed older tests
| Test | Change |
|---|---|
| `chart-workspace.spec.ts`, pane actions at 375 px | It uses the buttons in the menu. |
| `chart-workspace.spec.ts`, legend at 375 px | It measures with visible buttons. The rows have no side buttons, thus the check of their position is weak. |
| `chart-hover.spec.ts`, touch device | Tablet size. The phone has no row buttons. |

## Lessons
- On a touch screen the magnet moves a new point to a candle. A test that taps a drawing again must switch the magnet off.
- A disabled button has the wrapper of its tooltip above it. `elementFromPoint` returns the wrapper.
- Text of a drawing is beside its point. Try more than one position.

## Open
- Real iPhone and Android: not tested.
- The row of the lowest pane covers a part of the TradingView logo. Fixed by PR 917.
