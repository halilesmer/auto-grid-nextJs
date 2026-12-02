---
date: 2026-12-01
author: Claude
type: change
status: done
pr: [712]
features: [FRM-49, FRM-44, FRM-50]
areas: [frontend]
---

# D arrow and entry line (D oku 1201-A1)

## Request
Halil found the formation markers hard to read: the blue "D hedefi" line, the arrow in the color of the trade side and the red SAT/AL box said the same price in three ways, and the entry line only existed after the trade opened. A design (Artifact "D oku ve giriş çizgisi", version 2, with a settings panel) was approved on 2026-12-01. Decision codes: 1201-A1.1 to 1201-A1.8.2.

## Defects (A1.6, A1.7)
Both were found by reading code. A failing test came first: `formation-entry-level-lib.spec.ts` (red output: all four cases failed at `expectedD`).

| Code | Symptom | Root cause |
|---|---|---|
| A1.6 | Gartley and Bat showed AB=CD 1 as the expected D (box, blue line). The trade opens at AB −0.272 (Gartley) and XA 0.886 (Bat). | `expectedD` (`drawingLayout.ts`) took the first `hline` (Z-GAR-04 and Z-BAT-04 are AB=CD 1) before the Fib of the formation. `layoutDArrow` used `exp?.price ?? dLevel?.price`, so the arrow followed the wrong price too. |
| A1.7 | Crab drew no D line, no arrow and no box. Cypher had no D level in the arrow rules. | `RULES.CRB` and `RULES.CYP` in `dArrow.ts` had no `dFib`. Crab has no `hline` or `zone` to fall back on. |

Fix: one function, `entryLevelOf` (`entryLevel.ts`), gives the price for `expectedD`, the arrow, the D? ring and the badges. It reads the Fib of the formation first (`ENTRY_FIB`): BUT XA 1.272, GAR AB −0.272, BAT XA 0.886, CRB XA 1.618 (`Z-CRB-01` level 5), CYP XC 0.786 (`Z-CYP-02` level 0). The test compares the price with the formula of each `*Checks.ts` (`dTarget`, `dLevel`, entry).

## Decisions in the code
- A1.1: the blue D line is now the entry line ("Giriş · D = XA 1,272"). It is dashed before price arrives and solid in an open trade. An invalid pattern draws no entry line. The reason drawing at B stays.
- A1.2: a status label at the end of the line replaces the SAT/AL box by default. States: bekliyor, yakın (pulse), önce B kırılmalı, açık, İşlem yok. The tip text of the arrow moved to the label.
- A1.3: the arrow is gray and measures from the live price (`running.close`; the last closed candle when the chart shows a past state). The pips are written next to the arrow.
- A1.4: the D? ring sits on the entry line. The measured extreme after C is a gray dot ("en yüksek" or "en düşük").
- A1.5: only formations whose last point is D (`FINAL_POINT === 'D'`). Stop is red, targets are green, the area between is tinted. The groups `D-ENTRY` (Cypher entry line), `D-LEVEL` (thin gray D level for Butterfly and Crab) and `D-FILL` are layout groups, not new drawing IDs. No change to the rule book.
- A1.8: every option is in the settings. The menu of each mark is `FormationEntryMenu` in `FormationLineMenu.tsx`. The block "Giriş ve D oku" in the chart settings (next to the line table) uses the same option list (`entryOptions.ts`).

## Where the settings live
- Color, type, width and visibility: four new line roles in `lineStyle.ts` (`entry`, `distance`, `stop`, `takeProfit`). An old record without them falls back to the defaults (`sanitizeFormationStyle`).
- All other options: `EntrySettings` in `entrySettings.ts`, cleaned by `sanitizeEntrySettings`.
- Both are in one user preference: `formation_style` = `{ style, entry }` (`chartPrefsBridge.ts`, `useAnalysisPrefsStore.ts`). The worker needs no new key. The browser also keeps a copy in `grid-robot-analysis-prefs`.
- The "today" look stays as an option set: status `pill`, arrow color `side`, measure `close`, D? at the `extreme`.

## Tests
- `formation-entry-level-lib.spec.ts`: one source of the entry price (red before, green after).
- `formation-entry-settings-lib.spec.ts`: every state with the defaults, every option at least once, sanitize.
- `formation-entry-ui.spec.ts`: page defaults, mark menu, settings block, persistence after reload, reset to default.
- `formation-d-arrow.spec.ts` runs the old five states with the "today" option set. The state "D formed" now shows the open label.
- `formation-line-menu.spec.ts`: the table has 12 rows (four new roles).

## Pictures
Mock chart (E2E data), no account number on the screen. The view is zoomed to the formation (wheel zoom, then "latest bar").

- ![Butterfly, waiting, light, 1440 px (defaults)](images/2026-12-01-d-arrow-but-wait-light-1440.png) Butterfly, waiting, light, 1440 px (defaults)
- ![Butterfly, waiting, dark, 1920 px](images/2026-12-01-d-arrow-but-wait-dark-1920.png) Butterfly, waiting, dark, 1920 px
- ![Butterfly, waiting, light, 2560 px](images/2026-12-01-d-arrow-but-wait-light-2560.png) Butterfly, waiting, light, 2560 px
- ![Butterfly, waiting, option set "today" (box, side-colored arrow, measure from close)](images/2026-12-01-d-arrow-but-wait-today-light-1440.png) Butterfly, waiting, option set "today" (box, side-colored arrow, measure from close)
- ![Butterfly, B must break first](images/2026-12-01-d-arrow-but-bbreak-light-1440.png) Butterfly, B must break first
- ![Butterfly, invalid (reason drawing at B stays)](images/2026-12-01-d-arrow-but-invalid-light-1440.png) Butterfly, invalid (reason drawing at B stays)
- ![Gartley, waiting (entry AB -0,272, not AB=CD 1)](images/2026-12-01-d-arrow-gar-wait-light-1440.png) Gartley, waiting (entry AB -0,272, not AB=CD 1)
- ![Gartley, open trade, light](images/2026-12-01-d-arrow-gar-open-light-1440.png) Gartley, open trade, light
- ![Gartley, open trade, dark](images/2026-12-01-d-arrow-gar-open-dark-1440.png) Gartley, open trade, dark
- ![Crab, waiting (D line now drawn: XA 1,618)](images/2026-12-01-d-arrow-crb-wait-light-1440.png) Crab, waiting (D line now drawn: XA 1,618)
- ![Crab, B must break first, with the D line and the axis price](images/2026-12-01-d-arrow-crb-bbreak-light-1440.png) Crab, B must break first, with the D line and the axis price
- ![Crab, open trade: stop red, targets green, tinted areas, thin gray D level, label "açık"](images/2026-12-01-d-arrow-crb-open-light-1440.png) Crab, open trade: stop red, targets green, tinted areas, thin gray D level, label "açık"
- ![Cypher, trade drawings, light](images/2026-12-01-d-arrow-cyp-trade-light-1440.png) Cypher, trade drawings, light
- ![Cypher, trade drawings, dark](images/2026-12-01-d-arrow-cyp-trade-dark-1440.png) Cypher, trade drawings, dark

## Open
- Eye check of Halil in the live chart, phone not in scope (13–26 inch only).
