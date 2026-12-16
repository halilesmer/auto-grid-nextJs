# 1214-A2.3.1 follow-up: stop label at the stop of the second entry, card images of the entry gate

Date: 2026-12-16. Follows PR 856 (`2026-12-16-entry-gate-crv-spread-second-entry.md`).

## Finding: the chart has no entry line for the forms with a second entry

PR 856 listed as an open point: "the chart entry line is drawn at the break price, not at the reversal entry". This session examined the code and the rendered page. The statement was not correct:

- OBO, TDF, CDT, Libra and 2618 have no entry line, entry label or entry pill when the trade is open. `layoutDArrow` gives an open model only to forms with the final point D, and to TDF and OBO the goal arrow (from LOW or B to the target, PR 854). `tradeExtras` in `drawingLayout.ts` and the price axis labels in `FormationLayer.tsx` are also only for forms with the final point D.
- The final point (B for OBO and TDF, H2 for CDT, K for Libra and 2618) stays at the break candle. It is a point of the structure, not the entry.

The real difference between card and chart was the stop: with a second entry the stop of the trade is beyond the engulfing zone (SIG-27), but the stop label of the chart (Z-OBO-06, Z-LIB-05, Z-2618-04) stayed at the stop of the formation.

## Change

`drawingLayout.ts`, label case: when the trade has a second entry (`trade.reversal`), a one-anchor label `stop` is drawn at `trade.stop`. Without a second entry nothing changes. The drawings themselves (rule files, golden) do not change, so `RULE_VERSION` stays.

Test: `formation-entry-gate-lib.spec.ts`, "Grafik: beim zweiten Einstieg steht die Stop-Schrift …" (FRM-75). Red before the change (y 186 = stop of the formation instead of 189).

## Text of the waiting state

The status line said the reason twice: "Dönüş mumu bekleniyor · kâr/zarar oranı 1'in altında; alt zaman diliminde dönüş mumu bekleniyor". The sub-line now gives only the reason: "doğrudan girişte kâr/zarar oranı 1'in altında" (en "reward-to-risk ratio below 1 at the direct entry", de "Chance-Risiko-Verhältnis beim direkten Einstieg unter 1"). The hint stays. Tests read the text with `msg()`.

## Card images (mock worker, 1440 px)

| State | Data | Light | Dark |
|---|---|---|---|
| No trade, ratio below 1 (AB=CD early reversal, 0.04) | `frz-support-h4-01` at 1759766400 with the two closes of `erTrend` | ![](images/entry-gate-crv-light.png) | ![](images/entry-gate-crv-dark.png) |
| No trade, stop closer than the spread | `tdf-bowl-h4-01` at 2026-01-23 16:00, spread 100 on the entry candle (sixth column of the mock series) | ![](images/entry-gate-spread-light.png) | ![](images/entry-gate-spread-dark.png) |
| No trade, pattern invalid at the entry (TDF-21) | `tdf-bowl-h4-01` at 2025-12-26 16:00 | ![](images/entry-gate-invalid-light.png) | ![](images/entry-gate-invalid-dark.png) |
| Waiting for the reversal candle (ratio 0.43) | `tdf-bowl-h4-01` at 2026-01-20 12:00 | ![](images/entry-gate-wait-light.png) | ![](images/entry-gate-wait-dark.png) |
| Open head and shoulders trade with the second entry (ratio 3.65): the stop label is at 1.4025, the stop of the card, not at the right shoulder 1.40667 | `cdt-flat-h4-01` (sell, break at candle 89, 2025-10-17 20:00; direct entry 1.40144, stop 1.40667, target 1.39646, ratio 0.95) at 2025-10-20 04:00, synthetic H1 candles: flat, then an engulfing pair at 01:00 and 02:00 (entry 1.4012, stop 1.4025) | ![](images/entry-gate-second-obo-light.png) | ![](images/entry-gate-second-obo-dark.png) |
| Open trend continuation trade with the second entry ("1 saatlik dönüş mumu", ratio 2.79); trend continuation has no stop label | `tdf-bowl-h4-01` at 2026-01-20 16:00, synthetic H1 candles: flat, then an engulfing pair at 13:00 and 14:00 (entry 1.3829, stop 1.3836) | ![](images/entry-gate-second-light.png) | ![](images/entry-gate-second-dark.png) |

The mock symbols have 3 digits, so the pip values on the card are not real values. In the AB=CD image the GER40 prices run as EURUSD; the large pip number of the chart pill comes from this.

## Observations (no change)

- The cards without a trade also show the result boxes ("stop −1,00", "hedef +x"). Decision 1214-A2.5.1 says that the values stay; it does not say if the result boxes are values. To remove them is a visible change and needs a decision.
- The spread gate applies only with an entry candle (`openEntry`). An AB=CD early reversal has no run, so its engulfing candle is not examined for the spread.
