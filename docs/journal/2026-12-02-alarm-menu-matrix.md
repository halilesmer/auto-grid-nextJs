---
date: 2026-12-02
author: Claude
type: change
status: done
pr: []
features: [FRM-52, FRM-53, FRM-32, FRM-43, USR-15]
areas: [frontend]
---

# Alarm menu as a matrix (1202-A3)

## Request
Halil approved the design on 2026-12-02 (artifact, boards V05, M11, M12 and "Main"): one table of products, stages and channels in the alarm menu, "Takip" as a new stage, and alarms for one product through a right click.

## What changed
- The menu is 520 px wide. Tabs: History on the left, Settings on the right. The menu always opens on History.
- Settings tab: the matrix (`AlarmMatrix.tsx`). Columns: Scope, All ("Hepsi"), Takip, Required rules, Target, Notification, Sound. Rows: "All favorites" and one row for each product with its own alarm.
- "Hepsi" has three states (`aria-checked` true, mixed, false). A row sets or clears all of its fields. The header does the same for all rows. A locked field (Notification without browser permission) stays as it is.
- Removed from the menu: the switch "Alarm: <product>", the chip list "Other alarm products", the sections Events and Channels.
- New stage "Takip" (`watch`): one alert when a formation enters Takip (definition FRM-51: leg C set, at least 3 required rules met, not valid). `Seen` has the new field `watch`. An old memory entry without `watch` takes the state of the next scan without an alert, so the update cannot send a flood of alerts.
- History has the new event "Takip'e girdi" (warning tone).
- `alarmScope.ts` holds the pure rules: the "Hepsi" state and `effectiveRule`. A product with its own row uses only that row, also when it is a favorite (board M12). One formation is never reported by two rows.
- Notices carry the channels (`channels`) of the row that reported them. `announce` shows a system notification and a sound only for notices whose row wants them.
- Right click (`SymbolAlarmMenu.tsx`): favorites list rows, rows of the symbol search list, and the free area of the chart (the target must be the chart canvas and no other menu may have taken the event). A product with its own row gets a bell icon in the lists.
- Scrollbars in the menu (`alarm-scroll` in `globals.css`): they show on hover and while scrolling. The global rule is unchanged.

## Where the values are stored (decision)
- Row "All favorites" = the old `prefs` (events, system, sound): worker `user_prefs` key `formation_alarm`. It belongs to the user, as before. `events.watch` is new. A value without it means off. The size stays far below the 8 KB limit.
- Rows of single products: `rules` in the browser entry `grid-robot-formation-alarm` (per account, as the product list `enabled`). A product in `enabled` without a rule inherits the "All favorites" row once, when the worker values are loaded (`FormationScanRunner`).
- The settings window tab "Formasyon alarmı" still edits the "All favorites" row. Its texts say so.

## Tests
- Unit (Playwright, no browser page): `formation-alarm-lib.spec.ts` (@FRM-52), `formation-alarm-history-lib.spec.ts`.
- E2E: `formation-alarm-matrix.spec.ts` (@FRM-52, @FRM-53). `formation-page.spec.ts` creates the alarm through the right click now.

## Not done
- "Add horizontal line" and "Reset chart" in board M12 are placeholders and are not built (task text).
