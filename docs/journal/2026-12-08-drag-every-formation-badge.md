---
date: 2026-12-08
author: Claude
type: decision
status: closed
pr: [786]
features: [FRM-49]
areas: [frontend, tests]
---

# Every formation badge moves with the mouse

## Request
The project owner wants the badge "Butterfly ✓" to move like the badges "Libra · oluşuyor" and "Crab · oluşuyor". This applies to all formations.

## Decisions
| Code | Decision |
|---|---|
| 1208-A4.1 | Every badge of the expected point moves horizontally with the mouse: "Name · oluşuyor" and "Name ✓". The behavior of 1208-A3.5 does not change otherwise: a dashed line joins the badge to its ring, the offset is not saved, a move of less than 4 px is a click. |

## Cause
1208-A3.5 said "the badge of a forming formation". The code in `FormationLayer.tsx` accepted a drag only when `b.status === 'forming'`. A badge has two states only, `forming` and `valid`. A valid formation ("✓") therefore did not move.

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/components/formation/FormationLayer.tsx` | The condition `draggable` and the helper `badgeCursor` are removed. Each badge has the cursor `ew-resize` and `touch-action: none`. |
| `frontend_nextjs/e2e/mocked/formation-d-arrow.spec.ts` | New test: case "done" (Butterfly ✓ with an open trade, as in the screenshot of the request). The badge moves 200 px to the left, stays at the same height, and the dashed line shows. |
| `docs/features/features.yaml` | FRM-49 names both badge states. |

## Why
- All eleven formations use the same badge component, so one change applies to all of them.
- No design artifact: the visible behavior is the approved behavior of 1208-A3.5. Only the set of badges is larger.
- The cursor of a valid badge was `pointer` (not selected) or `default` (selected). It is now `ew-resize`, the same as a forming badge. A click without a move still selects the formation.

## Open points
- Visual check by the project owner on the live chart.
