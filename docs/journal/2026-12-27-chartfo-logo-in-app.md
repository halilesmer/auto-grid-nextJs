---
date: 2026-12-27
author: Claude
type: decision
status: open
pr: [934]
features: [UI-01, UI-03]
areas: [frontend]
---

# ChartFo logo in the app (1227-A1)

## Request
The project owner chose the logo "Harmonik kanat" (two triangles, the shape of an XABCD pattern) from ten proposals. The app must show it. For the header, the owner chose option A: the symbol alone, without a tile.

## Cause
The app had three different symbols, and none of them was the ChartFo logo.

| Place | Symbol before |
|---|---|
| Header and menu on the phone | Orange tile with the `Grid3x3` icon |
| `src/app/favicon.ico` | The triangle of the Next.js template |
| `public/icon-192.png`, `icon-512.png` | A robot with the letters "GB" |

The page declared the favicon and `icon-192.png` as tab icons. The browser selects one of them, so the tab showed the triangle or the robot.

## Solution
| File | Change |
|---|---|
| `src/components/layout/AppLogo.tsx` | New. Inline SVG with two paths, 32 px, `aria-hidden` |
| `src/components/layout/AppNav.tsx` | `HomeLink` shows `AppLogo`. The header and the menu on the phone use it |
| `src/app/globals.css` | New color `--logo-teal` for the two themes |
| `src/app/favicon.ico` | Logo in 16, 32 and 48 px |
| `public/icon-192.png`, `icon-512.png` | Logo on a dark tile with round corners |
| `public/icon-maskable-512.png` | New. Android cuts the icon to a circle. The logo is smaller, so that it stays in the safe area |
| `public/apple-icon-180.png` | New. Square without an alpha channel. iOS makes the round corners |

## Why
| Option for the header | Decision |
|---|---|
| A: symbol alone, theme colors | Chosen. The symbol is the largest in the same space, and the two themes show it clearly |
| B: dark tile, same as the app icon | Rejected. In the dark theme the tile has the color of the header |
| C: orange tile, symbol in one color | Rejected. The logo loses its two colors |

- The orange triangle uses `--primary`. This color is the same as the logo color in the two themes.
- The teal triangle has its own color. The logo needs `#6fa5a1` on a dark background, and `--secondary` is darker there (`#5f8787`).
- The name stays text (`APP_NAME`) in the font of the app. The wordmark of the logo files uses a different font.

## Verification
| Check | Result |
|---|---|
| `e2e/mocked/logs-ui.spec.ts`, UI-01: logo in the header with the correct colors in the two themes | Failed before the change, passed after it |
| Same file, UI-03: each declared icon exists and has the declared size; the icons for the phones have no alpha channel | Failed before the change, passed after it |
| `tsc --noEmit`, `eslint` on the changed files | No errors |
| Screenshots of the mocked app against the approved design: header and menu on the phone, dark and light | Same picture |
| Icon on a real iPhone and a real Android phone | Not verified. No device was available |

## Open points
- [ ] Look at the icon on a real iPhone and a real Android phone. Remove the old icon from the home screen and add the page again.
- [ ] No check for similar brands or trademarks was done.
