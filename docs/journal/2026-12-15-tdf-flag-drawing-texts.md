# 1214-A2.2: four misleading drawings and texts of trend continuation

Features: FRM-11, FRM-54. Rule version TDF 10 → 11. Golden hashes changed only for TDF (186 keys). Follows 1214-A2.1 (`2026-12-14-tdf-target-behind-entry.md`). The target calculation is unchanged.

Halil approved each option with a design Artifact, one decision at a time (2026-12-15).

## Changes

- **A2.2.1 mast label.** The flag mast rectangle (Z-TDF-02) is a measured move, not a zone. It has `label: 'mast'` and the text "Direk (ölçülen hareket)" (en "Mast (measured move)", de "Mast (gemessene Bewegung)"), drawn in the mark tone. The zone of H1 is still not drawn in a flag (option B was not chosen).
- **A2.2.2 flag line end.** Z-TDF-01a/01b end at the breakout candle. Without a breakout they run to the last candle. Before, they ran to the last candle always and crossed the whole chart for an old formation.
- **A2.2.3 status line.** An open trade of a flag (two targets) says "girişe ulaşıldı, TP1 bekliyor" (`formation.trade.status.open.sub.tdf`). It said "D seviyesine ulaşıldı", a harmonic term.
- **A2.2.4 target note.** The notes of box and triangle say "kırılma kenarından" (breakout edge), not "üst kenardan" (upper edge). The upper edge was wrong for a sell.

## Test

`formation-tdf-draw-lib.spec.ts`: label `mast`; line end at the breakout candle with candles after it; line end at the last candle without a breakout. Buy and mirrored sell.
