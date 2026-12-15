# 1214-A2.3: head and shoulders, 2618 and Libra trades with the target behind the entry

Features: FRM-10, FRM-08, FRM-09, FRM-54. Rule version OBO 10 → 11, 2618 11 → 12, LIB 13 → 14.

## Symptom

After the trend continuation fix (1214-A2.1, PR 837, journal `2026-12-14-tdf-target-behind-entry.md`), a diagnosis examined the other formations with fixed targets. A scan of all 110 fixture files, candle by candle (18 582 candles for each formation), counted shown trades in state `open` or `tp1` with the target on the loss side of the entry ("ghost trades"):

| Formation | Ghost candles | Ghost trades | Valid |
|---|---|---|---|
| Head and shoulders (OBO) | 463 | 6 | 4 |
| 2618 | 562 | 19 | 0 |
| Libra (LIB) | 0 | 0 | – |
| Double top (CDT) | 0 | 0 | – |
| Trend continuation (TDF, control) | 0 | 0 | – |

Example `kei-buy-h4-02`: a valid head and shoulders buy enters at candle 60 at 175.39 with the target 174.81 (below the entry of a buy). The trade stayed "open" until the end of the series (157 candles) and kept the priority of a running trade.

## Root cause

- `tradeStatusOf` counts a target only on the profit side of the entry (1120-A35.1). A trade with the target behind the entry thus ends only at the stop. The selection (`tradeSearchOf`) keeps a running trade before the bases of the last candle.
- OBO (`oboChecks.ts`): target = neckline at the breakout candle ± head height h, entry = close of the breakout candle. There was no comparison. The target is behind the entry when the breakout candle closes farther than h beyond the neckline (a large breakout candle, `kei-buy-h4-02`, `abcd-breakc-h4-01`), or when a steep neckline moves the target (`crb-sell-h4-01`, `fib-levelprice-h1-01`).
- 2618 (`f2618Checks.ts`): entry = level 0.618 of the leg start → I, target = near edge of the fractal zone of I. When the zone reaches back more than 38.2 % of the leg from I (mostly the manipulation rule: the zone goes to the body edges of the neighbor candles), the target is behind the entry (`obo-sell-h4-01`: 0.715 of the leg; `trd-ref-d1-gbpcad`: 0.635).
- LIB (`lib.ts`): `chooseEntry` compared the CRV of the two entry edges with `crvOf`, which uses absolute values. A target behind an edge thus also had a positive CRV, and `chooseEntry` could select that edge. No fixture has an entered LIB trade with the target behind the entry (873 entered trades, smallest target margin 0.105 of the leg). But before the touch, the shown LIB candidate sometimes had such an edge as its waiting entry (see "Effect on the golden files").
- CDT: `confirmGeometry` closes the entry when the close reached the target; the geometry puts the target in front of the entry. Not changed.

## Rule book

- Head and shoulders: one target. "CRV check immediately after the close: if the close is far below the line and the CRV does not fit, no trade."
- 2618: "TP1 = fractal zone below the entry (zone at I)"; CRV at least 1:1. TP2 = −0.272 only after a breakout with volume; normally not used.

## Decisions (Halil, 2026-12-15, all A)

- 1214-A2.3.1 OBO: target behind the entry → no trade.
- 1214-A2.3.2 2618: target behind the entry → no trade (no change to −0.272).
- 1214-A2.3.3 The guard is in each formation, where the target is set. No common guard in `tradeStatusOf`. One function per formation feeds both the shown candidate (`evaluate` → `withTrade`) and the selection (`lightOf` → `tradeStatusOf`).
- 1214-A2.3.4 LIB: preventive guard in `chooseEntry`.

## Change

- OBO: `breakTradeOf` calculates entry, target, head height and `behind` for `evaluate` and `lightOf`.
- 2618: `tradeLevelsOf` calculates entry, target and `behind` for `evaluate` and `lightOf`. `lightOf` stores a base with the target behind as "no candidate" (`memo.ends`): the side of the target depends only on the candles up to the touch.
- LIB: `chooseEntry` counts an edge only if the target is on the profit side from that edge. If the target is behind both edges, it returns `null` (`Measure.behind`).
- Without a trade: `tp1 = null`, `reason.tp1 = 'targetBehind'`, no status. The trade block shows "the target lies behind the entry, no trade" (tr/en/de). OBO keeps the head height measure (Z-OBO-04) but has no target label (Z-OBO-05) and no target path (Z-OBO-08). 2618 shows only the stop in Z-2618-04 and has no target path (Z-2618-05). A LIB base without an entry edge has no drawings (the drawings need an edge). Before the touch, 2618 and LIB show no waiting entry line for such a base (`pendingEntryOf`).
- As in TDF: the base shows once, at the close of its entry candle. After that candle it is not a candidate (`lightOf` returns `null`; 2618 `measure` skips a touched current base). With the same number of failed conditions, such a base sorts after bases with a trade (`noTradeOf` in `compare`). Else, at its entry candle, it could show instead of a trade that enters in the same candle, and rule B would hide that trade.
- `tradeStatusOf` and the shared selection are not changed.

## Effect on the golden files

The golden files were written with the old code (`GOLDEN_FULL_DIR`, base 093f2a93) and with the new code, then compared key by key. 67 of 936 keys changed (59 scan keys, 4 walk keys, 4 record keys). Changed (key, formation) pairs: OBO 28, 2618 29, LIB 11. No other formation changed.

- OBO, 24 pairs: at the scan time the old code showed an OBO trade in state `open` with the target behind the entry.
- OBO, 4 record keys (`rec:`): `abcd-breakc-h4-01` (sell, entry candle 77) and `trd-ref-h4-audnzd` (buy, entry candle 223) lose the ghost record. `kei-buy-h4-02` and `kei-sell-h4-02` get two valid records (sell at candle 162, buy at candle 169). Before, the ghost from candle 60 held the priority until the end, and rule B hid these two trades at their entry candles.
- 2618, 26 pairs: at the scan time the old code showed a 2618 ghost.
- 2618, 3 pairs: the new code shows the base at its entry candle without a trade (`targetBehind`).
- LIB, 11 pairs: before the touch, the old code showed a LIB candidate whose waiting entry edge had the target behind it. None of these candidates had entered. The new code shows the other edge (target ahead, 5 pairs) or no entry (`targetBehind`, 6 pairs, 3 of them walk keys). Example `kei-form-h4-01@0.6`: sell, waiting entry 103.096, target 103.221; now entry 103.233. The LIB records did not change.

The plan expected no LIB change, because the diagnosis counted only entered trades. Decision 1214-A2.3.4 ("only an edge with the target ahead counts") changes the waiting entry before the touch too. Thus the rule version of LIB also increases (the rule version check requires it for a changed golden hash).

## Tests

- New: `e2e/mocked/formation-fixed-target-side-lib.spec.ts` (19 cases). OBO, 2618 and LIB each with a synthetic series for sell and buy (mirror): at the entry candle the reason `targetBehind` without target, status and target drawing; after it no candidate and no open trade. OBO counter test with the target ahead. Real series `kei-buy-h4-02` (OBO), `trd-ref-d1-gbpcad` and `obo-sell-h4-01` (2618), `crb-buy-h4-01` (LIB, candles 199 to 203). `chooseEntry` with the target ahead of both edges, between the edges and behind both. `pendingEntryOf` without a waiting line.
- With the old code, 15 of the first 17 cases failed (the 2 OBO counter tests passed). Without the sorting change in 2618 (`noTradeOf`), the `obo-sell-h4-01` case fails: at candle 229 the old code showed the 2618 buy without a trade instead of the sell candidate with the same number of failed conditions.

## Ghost scan

The scan ran once with `ghost-scan.mjs` on commit `ea9bb0d3` over all 110 fixtures (18582 candles). It is not part of CI.

| Formation | Shown trades | Open or TP1 | Ghost candles | Ghost trades | Target behind (any status) |
|---|---|---|---|---|---|
| 2618 | 2112 | 1616 | 0 | 0 | 0 |
| OBO | 6421 | 6057 | 0 | 0 | 0 |
| LIB | 5265 | 4498 | 0 | 0 | 0 |
| CDT | 840 | 717 | 0 | 0 | 0 |
| TDF | 8791 | 8073 | 0 | 0 | 0 |

No formation shows a trade whose target is behind its entry.

## Lesson

A count of entered trades does not show every effect of a change in the entry selection. The candidate before the entry also shows the entry and the target. Compare the full output of the old and the new code (`GOLDEN_FULL_DIR`) before you predict which golden hashes change.

## Open items

- Trades with the target ahead but a CRV below 1 (LIB: 7 of 873) are not part of this change.
- OBO rule book: "head height shorter than the stop distance → no trade". Not part of this change.
- The rule of 1214-A2.3.3 does not cover CDT; the diagnosis found no case there.
- The higher rule versions make the history window scan OBO, 2618 and LIB again only for the last 10 days of each product (`hooks/RULES.md` §4.20). An older stored record with a ghost trade keeps its old state; `openRows` does not count a record of an old rule version as open.
