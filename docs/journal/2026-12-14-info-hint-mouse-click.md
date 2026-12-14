---
date: 2026-12-14
author: Claude
type: fix
status: done
pr: []
features: [UI-07, ZON-22]
areas: [frontend]
---

# A mouse click on (i) did not open the hint

## Request
Halil: in the trend settings, the hint of "Kat" does not work. A click does nothing.

## Cause
`components/ui/tooltip.tsx` hid the tooltip on each `pointerdown`, and only a touch tap opened it on click (`touchToggle`). A mouse click on an (i) thus cancelled the hover delay (300 ms by default) and showed nothing. It did not open again until the pointer left the icon. This applied to all (i) icons and to the setup summary chips (ZON-22), not only to "Kat".

## Solution
The prop is now `clickOpens` (anchors that only explain). A mouse click opens the hint at once and keeps it open. A touch tap still toggles it. Buttons with a tooltip do not change: a click on them hides the hint.

## Verification
New test in `tooltips.spec.ts` (mouse click on (i)): failed before the change, passed after it. All 24 tests of the file passed.
