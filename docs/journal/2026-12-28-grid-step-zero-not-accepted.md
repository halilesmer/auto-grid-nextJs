---
date: 2026-12-28
author: Claude
type: fix
status: open
pr: [944]
features: [ENG-36]
areas: [worker, frontend]
---

# A grid step of 0 put many orders at one price (1227-A3.7)

The audit `2026-12-27-software-audit-two-passes.md` found this defect (finding 7).

| Field | Detail |
|---|---|
| Symptom | The engine put up to 10 pending orders at one price |
| Trigger | The user cleared the field "grid step" and saved. The UI stored 0 and the worker accepted it |
| Root cause | `extract_zone_config` used `max(0.00001, step)`. This value is smaller than one point, so all levels round to the same price. With a loss-based distance, an amount of 0 or less became 1 point. The TypeScript twin did the same |
| Fix | The engine, the twin, the worker save route and the UI refuse an invalid step |

## Rules

| Place | Rule |
|---|---|
| Engine and twin | A step that is used and is not larger than 0, or is smaller than one point, raises an invalid-configuration error. The zone places no orders. The log gets one line until the reason changes |
| Worker save (`_check_steps`) | 422 only for a new or changed invalid step. The point check stays in the engine, because a save has no symbol data |
| UI | A field error, and no save of the setup or of all settings |
| Which fields | The fields that the engine reads (`step_fields_used`): none for fractal, the SELL step for SELL or BOTH without sync |

Decision 1228-A6.1 = B (coordinator, 2026-12-28): the worker refuses only new or changed invalid values. Reason: an old invalid zone in the file must not block the pause of a different zone. `_check_stored` does not call the new rule, so such a file stays readable.

## What an invalid zone does

It behaves like each other invalid configuration. Pending orders that exist stay and can fill. The engine places no new orders. `grid_order_manager` does not sync TP or SL for its positions and does not refill partial fills. The exit handling of the zone continues. Orders that were piled up before the update stay until the user removes them.

## Open points

- The default step 0.05 is smaller than one point for a symbol with a point above 0.05 (some indices). The engine now skips such a saved setup. Examine the live settings after the update.
- A SELL setup without sync reads the hidden SELL step, but its card shows only the grid step. The field was hidden before this change. The save message names the SELL field.
- `lib/analysis/levels.ts` still uses `max(0.00001, step)` for the chart preview.
