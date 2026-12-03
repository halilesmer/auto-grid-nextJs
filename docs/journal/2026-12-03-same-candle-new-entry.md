---
date: 2026-12-03
author: Claude
type: decision
status: done
pr: []
features: [FRM-07, FRM-39]
areas: [frontend]
---

# Formation search: a new entry in the end candle takes the place of the ended trade (1202-A3.2.3)

## Decision
Halil, 2026-12-03, decision 1202-A3.2.3 = B ("B: yeni giriş öne"): the trade with priority ends in the last candle, and in the same candle a trade of the same formation (same check function, same timeframe) enters on the best base. Then the search shows the new entry. The end of the old trade is in the formation history (worker record, 1202-A3), not on the chart.

Reasons: the search always shows the current formation (1202-A3.5, 1202-A3.1). Since 1202-A3 the end of a trade has its place in the "Geçmiş" window.

## Mechanism (before)
`analyzeXabcd` → `shownAt` (`src/lib/formation/xabcd.ts`) returned `kept ?? best`. `kept` is the trade with priority; it also holds a trade that ends in the last candle, because the end shows once (1120-A42.1). A trade that enters in the last candle has no priority; it can only be `best`. Thus the ended trade held the candle. At the next candle rule B (1122-A3.2, a trade that was not shown at the close of its entry candle is never shown) hid the new trade for its full life.

## Change
- `xabcd.ts`: when `kept` ends in the last candle and `best` (not hidden, not a ghost, not `drop`) carries a trade with `entryIdx === last`, the search shows `best`. In all other cases the priority does not change: an end in the last candle without a new entry in that candle still shows once.
- AB=CD (`analyzeAbcd`): same structure (`found ?? picked`), but the collision was not measured. The golden run had 0 changed AB=CD hits, and a random `zig` search (about 8 minutes, `entryRule: false`) found 0 cases. AB=CD stays as it was. Open item: if a case occurs, apply the same rule, but keep the priority after TP2 while the re-entry window is open (1114-A4.4, `abcdFinishedBefore`).
- FRM-39 history scan (`e2e/live/formation-history.spec.ts`, `e2e/fixtures/formation-vanish.ts`): a trade that ends in the last candle and vanishes counted as `candidateVanished`. Now `replacedInSameCandle` makes it a counter (`replacedInSameCandle`), not a violation, only if the scan at that time shows a trade of the same formation and timeframe with entry in that candle.
- `RULE_VERSION` 1 → 2 for 2618, ABCD, GAR, BAT, BUT, CRB, CYP, LIB, OBO, TDF: all forms that list `xabcd.ts` in `RULE_FILES`. The hook (SYS-19) treats the changed `page:` and `trd` golden keys as shared, so "Rule-Version: unchanged" is not possible. Hits changed only for GAR, BAT, CRB, CYP.

## Examples (candle index from 0)
| Fixture | Form | Before | After |
|---|---|---|---|
| `fib-levelprice-h1-01` (GER40 H1) | Gartley | The sell from candle 303 (X 12-01 10:00) ends at entry (breakeven) in candle 334 (12-03 21:00) and shows its end. The sell of base X 12-03 14:00 enters in candle 334 at 23783.13 and is never shown; candle 335 shows a buy base without entry. | Candle 334 shows the new sell (entry candle 334); candle 335 shows it open. |
| `bat-sell-h4-01` (EURJPY H4) | Cypher | The sell from candle 267 ends with TP1 and TP2 in candle 279 (12-04 12:00). The buy of base X 12-01 12:00 enters in candle 279 at 180.4097 and is never shown. | Candle 279 shows the new buy; it stays shown from candle 280 on (TP1 in 285, TP2 in 289). |

Both trades of both examples have the verdict "invalid". The worker record keeps only trades with the verdict "valid" at the close of the entry candle (1202-A3.17), so the "Geçmiş" window does not list them. `shownTrades` (before that filter) holds both trades of the Gartley example: the old one with status breakeven and end candle 334, the new one open.

## Golden difference
25 keys changed (`formation-scan-golden.json`). Each changed hit was compared with the full dump of the old and the new code (`GOLDEN_FULL_DIR`):
- 7 hits: same-candle collision in the last candle (old: trade ends in the last candle; new: trade enters in the last candle). Forms GAR, BAT, CRB, CYP.
- 35 hits in the four `walk:` keys: the new trade of a collision continues in the next candles.
- 19 hits in snapshot keys (including `page:EURUSD` and `page:USOUSD`): a trade that was hidden before is shown. Each was checked at the close of its entry candle with both versions: the old code shows a trade that ends in that candle, the new code shows this trade entering. So each is the continuation of a collision.
- Other classes: 0. Changed AB=CD hits: 0.

## Cost
Work counters over all fixtures (4 time points each, one process per version, order old, new, old, new): `evaluated` 221 308 → 220 670, `keyBuilds` 951 133 → 944 160, `bases` 199 707 → 199 284. Wall time was noisy under load (old 12.3 / 12.5 / 10.3 s, new 11.3 / 13.6 / 12.2 s, one outlier 26.1 s); median ratio about 1.05. The work limits `__keyBuildsMax` and `__evaluatedMax` stay the same and hold.

## Tests
`formation-same-candle-entry-lib.spec.ts` (@FRM-07): the two real cases, a `zig` Gartley series (buy from candle 23 ends in candle 29, a sell enters in candle 29), the history (`shownTrades`, `toRecord`) and `replacedInSameCandle`. Without the change: 5 of 5 red (the history test fails on the new trade); with it: 5 of 5 green.
