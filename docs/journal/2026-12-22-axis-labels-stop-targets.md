# Price-axis labels for stop and targets (FRM-87, 1222-B1)

- **Decision (Halil, 2026-12-22):** stop and targets get the same axis label as the entry, as soon as the price exists, in all formations. The design was an Artifact and Halil approved it.
- **Before:** `FormationLayer.tsx` made stop and target labels only for D formations, when the trade was valid and had an entry.
- **Now:** `lib/formation/axisLevels.ts` gives the prices. It reads the `stop` and `target` label drawings and `trade.stop/tp1/tp2`. The drawn stop wins over `trade.stop` (stop moved after TP1), except for a reversal entry.
- **Not included:** the large AB=CD target has no label.
- **Test hook:** the labels are on the canvas, so `formation-overlay` has `data-axis-levels`.
