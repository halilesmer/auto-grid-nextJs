---
date: 2026-12-15
author: Claude
type: feature
status: done
pr: [844]
features: [FRM-74]
areas: [frontend, tests]
---

# Formation alarm: timeframe columns and a movable window

## Request

Halil approved design 1215-A1: add the timeframes M15, H1, H4 and D1 to the alarm matrix, make the window wider and make it movable.

## Decisions (from the design)

| Code | Decision |
|---|---|
| A1.1 | Group "Zaman dilimleri" after "Kanallar". Existing columns do not move. |
| A1.2 | "Hepsi" selects stages and channels only. `setAll` and `allState` stay limited to `RULE_FIELDS`. |
| A1.3 | Default: all four timeframes on. After the update the behavior does not change. |
| A1.4 | Inheritance as for the other boxes: the Favorites row passes `tfs` to a favorite without its own row. |
| A1.5 | A product row with no timeframe shows "· bildirmez". |
| A1.6 | Panel width 520 → 760 px. History and settings tabs have the same height (at most 720 px). |
| A1.7 | Move with `useMovableWindow` (new option `anchored`) and `WindowGrip`; window id `formation-alarm`. |

## Change

- The scan is not changed: it reads all four timeframes as before. The filter acts only on the notice: `evaluateAlarm` stores a hit on a timeframe that is off, but does not report it. A later switch-on reports nothing back.
- `AlarmRule.tfs` and `AlarmPrefs.tfs` are new. A value without `tfs` reads as all four on.
- Worker row mask (`formation_alarm_rows`): bit 5–8 mean "off" (M15, H1, H4, D1). Old values 0–31 read as all four on, and a row with all four on keeps its old number. The worker stores the value as a JSON object and checks only size and type, so `worker_python/` did not change.
- `DropdownMenu` has the option `movableId`. The panel becomes a `dialog`, gets the drag handlers, and the bell trigger keeps the old behavior for every other menu. `clampOffset` takes an optional base position, because this panel hangs under the bell and not in the screen center.
- The arrow and Home keys of the drag handle no longer reach the menu key navigation of `DropdownMenu`.

## Check

- Unit and e2e tests with tag `@FRM-74` (`formation-alarm-lib.spec.ts`, `formation-alarm-tfs.spec.ts`). The old test of the panel width now expects 760 px.
