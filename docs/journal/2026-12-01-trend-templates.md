---
date: 2026-12-01
author: Claude
type: decision
status: open
features: [ANA-30, UI-27, USR-16]
areas: [frontend]
---

# Trend templates in the trend settings panel (1201-T1)

## Request
Halil wants to save sets of trend settings under a name and use them again, like the "Şablon" menu of the Fib settings window (2026-12-01, after the NZDUSD H1 check, [2026-12-01-trend-split-point-a-below-382.md](2026-12-01-trend-split-point-a-below-382.md)). He approved the design page (version 8) after five decisions.

## Decisions
- **1201-T1.1** No built-in template. The way back to the default is "Sıfırla".
- **1201-T1.2** An applied template is a draft like any slider change (FRM-42): the line changes, formations and the alarm change after "Yeniden ara"; "Geri al" restores. (`useTrendConfirm` is always true since 1107-A21.8, so there is no mode where it applies at once; the code path for `confirm === false` stays.)
- **1201-T1.3** Each menu row shows the name and a grey summary line: rule · size · EWO short/long and source · ATR · colour change · long leg. The full text is in the tooltip.
- **1201-T1.4** "Üzerine yaz" opens a separate confirm window with the current and the new summary. "İptal" returns to the save window and keeps the name.
- **1201-T1.5** The confirm lives in the shared `SaveTemplateModal`, so the Fib window gets it too (without summaries).

## Solution
- Storage: user_prefs key `analysis_trend_templates`, value `{ templates: { name: TrendSettings } }` (`lib/formation/trendTemplates.ts`). Reading runs every entry through `sanitizeTrendSettings`. `chartPrefsBridge.ts` and `useAnalysisPrefsStore` (`trendTemplates`, `saveTrendTemplate`, `deleteTrendTemplate`, `applyTrendTemplate`) write through `writeChartPref`, so the 8 KB limit, the "not loaded yet" refusal and the roll-back on error are the same as for the other chart prefs. A template is about 220 bytes; 20 fit well under 8 KB. The worker needs no change (key pattern `^[a-z0-9_-]{1,40}$`, 40 keys: this is key 14).
- One selected name like the Fib window (`picked` in the panel): apply and save select the row, a field change clears it, a delete of the selected row clears it. The tick shows only while the stored values still equal the panel (so another tab or "Geri al" cannot leave a stale tick). On open, the first template with equal values gets the tick. This avoids two ticks for two templates with the same values (found on the design page).
- The panel sits inside a `DropdownMenu` (trend button) and the save and delete windows are portals on `body`. A click in such a window counted as "outside" and closed the panel, which dropped the window with it. `dropdown-menu.tsx` now ignores mouse and Escape events whose target is in a dialog that does not contain the menu itself (`inOtherDialog`). The "Şablon" menu uses `floating` (top layer) so the scroll container of the trend panel does not clip it.
- `SaveTemplateModal` got `title`, `testPrefix` and `summaries`; the overwrite confirm has test ids `<prefix>-overwrite-confirm|current|next|cancel|ok`.
- The `cw.trend.reset.hint` text still described the old default (minimum size only, 2.5 ATR); it now names the real default.

## Tests
`e2e/mocked/trend-templates.spec.ts` (ANA-30): data (parse, equal values, summary, size), panel (save, one tick, apply as draft, overwrite with confirm and cancel, delete, templates from the worker). `chart-fib-settings.spec.ts` (UI-27): the overwrite confirm in the Fib window.
