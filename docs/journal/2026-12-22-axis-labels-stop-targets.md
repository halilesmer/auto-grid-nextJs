# Price-axis labels for stop and targets (FRM-87, 1222-B1)

- **Decision (Halil, 2026-12-22):** stop and targets get the same axis label as the entry, as soon as the price exists, in all formations. The design was an Artifact and Halil approved it.
- **Before:** `FormationLayer.tsx` made stop and target labels only for D formations, when the trade was valid and had an entry.
- **Now:** `lib/formation/axisLevels.ts` gives the prices. It reads the `stop` and `target` label drawings and `trade.stop/tp1/tp2`. The drawn stop wins over `trade.stop` (stop moved after TP1), except for a reversal entry.
- **Not included:** the large AB=CD target has no label.
- **Test hook:** the labels are on the canvas, so `formation-overlay` has `data-axis-levels`.
- **Change (Halil, 2026-12-23, 1223-A1):** stop and target labels do not follow the line switches of stop and targets. Only "show prices on the axis" hides them. Cause of the report "labels are missing": the two lines were off in the saved chart style, and the first design hid the labels with the lines.
- **Test trap:** a seeded `grid-robot-analysis-prefs` with `version: 0` loses `formationStyle` in `migrate`. Seed `version: 1` to test a style.
