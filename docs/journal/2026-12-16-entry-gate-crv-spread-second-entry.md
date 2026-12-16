# 1214-A2.2, A2.3, A2.5, A2.8.1, A2.4: no trade below 1:1 or inside the spread, second entry with a reversal candle, no trade for a pattern that was invalid at the entry

Features: FRM-75, FRM-39. Plan 1214-A2 (EURGBP inverse head and shoulders review).

## Decisions (Halil, 2026-12-15)

| Code | Decision |
|---|---|
| 1214-A2.2.1 = A | A direct entry with a reward-to-risk ratio below 1 does not open (rule book HDL-02: "ratio ≥ 1 at TP1, else no trade"). Exactly 1 opens. |
| 1214-A2.3.1 = A | After that, a reversal candle in the lower timeframe can open a second entry (rule book SIG-29). |
| 1214-A2.8.1 = A | The risk at the entry must be at least the spread. A buy opens at the ask and its stop triggers at the bid (A2.1.2). |
| 1214-A2.5.1 = A | When the pattern is invalid at the entry candle, the trade card says "No trade" and gives the first rule that failed. |
| 1214-A2.4 | Text error, no decision: the veto text added "with the trend". The rule book (SIG-15, SIG-16) has no trend condition. |

## Change

| File | Change |
|---|---|
| `lib/formation/trade.ts` | `entryGate` has three reasons, in this order: `noRisk` (as before), `spread` (risk below the spread of the entry candle; exactly the spread opens; no gate without a spread value), `crv` (ratio below 1 at TP1, at the single target when there is no TP1; `CRV_EPS` lets exactly 1 pass). |
| `lib/formation/entryOpen.ts` (new) | `openEntry` is the one place that opens a trade, for `withTrade` and for the light candidates of OBO, TDF, CDT, LIB and 2618. After `crv` it runs `secondEntryOf` (OBO, TDF, CDT with the RSI entry, LIB, 2618). `usedUpBefore` tells when a base without a trade is used up. |
| `lib/formation/tradeApply.ts` | `withTrade` asks `openEntry`. Without an entry the trade keeps entry, stop and target and gets `blocked` (no status). With a reversal entry it gets the new entry and stop, the entry candle of the reversal and `reversal`. For harmonic patterns with fib targets the ratio uses TP1 at the entry (see "Cypher" below). |
| `lib/formation/sigChecks.ts` | `tradeSigChecks`: SIG-29 is met with a ratio of at least 1 or with the reversal entry. It no longer reads the last candle of the lower timeframe at the scan time. |
| `oboChecks.ts`, `tdfChecks.ts`, `libChecks.ts`, `cdtChecks.ts`, `f2618Checks.ts` | The light candidates use `openEntry`. A current base without a trade shows until the candle that uses it up, then it is no candidate (as the base without a target, 1214-A2.1, A2.3.1). The rank `noTradeOf` puts a base without a trade behind a base with a trade. |
| `lib/formation/abcdChecks.ts` | The light AB=CD trade measures the ratio at TP1 at the entry, as `withTrade` does. |
| `lib/formation/tradeSelect.ts` | A base whose `blocked.endIdx` is before the last candle is skipped, like a finished trade. |
| `lib/formation/scan.ts` | `invalidAtEntry`: a hit whose verdict is invalid and that has a status gets `blocked: { by: 'invalid', rule }`. The status stays on the hit, so selection, ledger, alarm and drawing do not change. |
| `lib/analysis/candles.ts`, `calendarBars.ts`, `types.ts` | `Bar.spread` = spread column `s` × point of the symbol (the smallest spread of the candle, BKT-19). A merged daily candle takes the smallest spread. |
| `components/formation/FormationTrade.tsx` | Without an entry a status line says "İşlem yok" with the reason, or "Dönüş mumu bekleniyor" while the window is open. The values stay. The yellow HDL-02 box is removed. After a reversal entry the line under the entry names the candle ("1 saatlik dönüş mumu"), and the entry time is the close of that candle. |
| `i18n/messages/formation.ts`, `hints.ts` | New texts (tr, en, de) and hints. The veto texts no longer name a trend direction. The HDL-02 box texts are removed. |
| `ruleVersion.ts` | `entryOpen.ts` is in the file list of each formation. Versions: see "Golden". |

## Second entry (A2.3.1)

- Only after `crv`. A base without a trade for another reason (no risk, spread, invalid at the entry, head shorter than the stop `headShort`, target behind the entry) has no second entry and is used up with its entry or break candle.
- Window: from the candle of the direct entry. For an entry on a close (OBO, TDF, LIB after maturity) from the next candle, because the ratio is known only at the close. The window closes without a trade when a wick of the lower timeframe reaches the target (when lower candles are missing: a wick of the formation candle) when a formation candle closes beyond the stop, or when a wick reaches the emergency stop (stop ± ATR known at the direct entry, HDL-41): where the direct trade would end. Without the emergency stop, a waiting base lived longer than its direct trade and stayed the current formation (golden `kei-buy-h4-02`).
- Reversal candle: a high-volume engulf of the lower timeframe in the trade direction (SIG-23 to SIG-25, `strongEngulfs`), with a wick in the area between entry and stop (SIG-26). Lower timeframe: `lowerTfOf` (D1 → H4, H4 → H1, H1 → M15, M15 → M5).
- Why the engulf and not `reversalCandlesAt`: the rule book gives the entry with an engulf at the close of the engulf candle and the stop beyond the engulf zone (SIG-23, SIG-27). `reversalCandlesAt` measures a band around one pattern point (CDT-13) and has no stop.
- Values: entry = close of the engulf candle; stop = outer edge of the engulf zone (SIG-27: buy from the open of the engulfed candle to the lowest low of the engulf candles); target unchanged. The gate measures again with the spread of the engulf candle. If it fails, the window closes without a trade.
- Entry candle: the formation candle that holds the close of the engulf candle. An engulf in a formation candle that is still open counts only at its close. The emergency stop uses the ATR of the candle before (as an entry inside a candle).
- Causal: each event depends only on candles up to it; the first event ends the search. The test computes each close forward and backward and gets the same result.
- CDT with the confirmation candle (1205-B1.1) has no second entry: that entry is already a reversal candle. Its sentence "below 1 the entry opens with the warning" is replaced by the gate.
- T618, ENC and KEI have no entry candle and no status. The gate removes their trade when the ratio is below 1; there is no second entry.

## Cypher

The first version measured the ratio of the Cypher with the running TP1. TP1 of the Cypher follows the outermost wick (fib C → D). A later wick moved TP1 and changed the decision after the entry: a trade that was open disappeared later (the Cypher tests found this). TP1 at the moment of the entry is the fib C → entry (D is at the entry level then), like `tp1AtEntry` of Gartley and Bat. With it, the harmonic patterns have a ratio of exactly 1 at the entry (stop 1:1 to TP1), and the gate does not change them.

## Lifetime of a base without a trade

| Reason | Used up with |
|---|---|
| `noRisk`, `spread`, `headShort`, target behind | the entry or break candle |
| `crv` with second entry | the candle that closes the window (target, stop, or a reversal candle whose new ratio fails) |
| `crv` without second entry | the entry candle |

The base shows once, at the close of that candle. After it, it is no current candidate (`usedUpBefore`, and in the light paths of OBO, TDF and LIB directly).

## Selection of a base without a trade

A base that waits for the reversal candle has no trade, but it can be the current formation. Two rules keep the trades of other bases as they were:

- Rule B (1122-A3.2) applies to the waiting base: when it was not the shown candidate at the close of its direct entry candle, it is never shown (`blockedKey` in `shownTrade.ts`: side, candle of the direct entry, entry price, like `tradeKey`). Without this rule, the golden showed trades with a ratio of 1 or more that disappeared: a waiting base whose direct trade had been hidden by rule B became the best base later and hid a trade of another base (example: `bat-sell-h4-01` at 80 %, chart default trend, trend continuation; the bowl trade at candle 212, ratio 6.88).
- In the candle of its direct entry (`TradeBlock.now`), a waiting base gives way to a trade of another base that enters in the same candle with the same number of failed conditions (`tradeSelect.ts`). Without this rule, rule B would hide that trade for ever (example: `gar-bad-h4-01`, trend continuation, candle 103).
- After that candle, a waiting base ranks like a base that is still forming. A base without a trade and without a second entry (`noRisk`, `spread`, window closed) ranks behind the bases with a trade, as the base without a target (1214-A2.3.1).

## Golden

The golden keys changed (826 dumps of `GOLDEN_FULL_DIR`, compared before and after with a script). Each changed hit is in one of these groups:

| Group | What changed |
|---|---|
| `blocked: invalid` | A trade with an invalid verdict at the entry gets the reason (1214-A2.5.1). The status stays on the hit. |
| `blocked: crv` | The trade had a ratio below 1 at the entry. It has no status now; it waits for the reversal candle or its window is closed. |
| SIG-29 only (harmonic patterns, AB=CD) | SIG-29 no longer reads the last candle of the lower timeframe; a ratio of exactly 1 is met. |
| Selection | The shown base changed. In each case checked, the trade that was shown before had a ratio below 1 at its entry candle, or that trade had hidden another trade by rule B. When it is removed, that other trade (ratio 1 or more) shows. |

The check of the selection group: 39 hits (17 trades) showed a trade with a ratio of 1 or more before and not after. For each trade the scan of the code before the change at the entry candle was read: the trade shown there had a ratio below 1 (0.16 to 0.92), or it was a twin with the same entry and a ratio below 1 (`cdt-flat-h4-01`, `obo-buy-h4-01`, `obo-libra-h4-01`), or a base without risk ranked first (`lib-zigzag-h4-01`, candle 92: now behind the trade that enters in the same candle).

The selection group also has twins: the trade shown at the entry candle had a ratio below 1, and a second base with the same entry (side, candle, price) and a ratio of 1 or more existed (`abcd-breakc-h4-01` candle 632: 0.47 and 1.02; `bat-sell-h4-01` candle 264: 0.88 and 1.20). Now the twin with the ratio of 1 or more is the trade, and it keeps the precedence of a running trade.

`RULE_VERSION` increases by 1 for all 11 formations: the golden of each formation changed (2618 13 → 14, ABCD 14 → 15, GAR 10 → 11, BAT 11 → 12, BUT 9 → 10, CRB 10 → 11, CYP 13 → 14, CDT 9 → 10, LIB 14 → 15, OBO 13 → 14, TDF 13 → 14). The harmonic patterns and AB=CD changed only in the SIG-29 row and the `invalid` reason.

## History, backtest and old records

- `historyTrades` records only trades with a status. A trade below 1:1, inside the spread, or invalid at the entry is not recorded, and the backtest Formation tab does not count it.
- `RULE_VERSION` increases for the formations whose golden output changed (`rule-version-check.mjs`). For each such formation the worker cursor starts again from the beginning (`_upsert_cursor`, version higher). A record with the same key is updated to the new version. A stored record that the new rule does not find again is not deleted: it keeps the old version, the history window shows the "old rule" badge (`isOldRule`), and the open list does not show it. Open point: `endedRows` (backtest Formation tab) does not filter old-rule records, so an old record below 1:1 that ended is still counted until it is removed.

## Tests

- `formation-entry-gate-lib.spec.ts` (new, FRM-75): gate at the limits (ratio exactly 1, also in decimals; risk exactly the spread), second entry (entry; ratio again below 1; target or stop before the engulf; no lower candles; formation candle still open; causal forward and backward), `withTrade`, `usedUpBefore`, `invalidAtEntry`.
- `formation-trade-lib.spec.ts`: SIG-29 is met at exactly 1 and with the reversal entry, not met below 1 without it. Before, a ratio below 1 without a lower timeframe gave "not measurable" (the last lower candle at the scan time).
- `formation-trade.spec.ts`: OBO and 2618 below 1:1 show the status line without entry instead of the HDL-02 box.
- `formation-trade.spec.ts`, early reversal of AB=CD: the candidate of `frz-support-h4-01` has a ratio of 0.04 (entry 24442.92, target 1 24450.97, stop 24249.97). The gate closes it, so these two tests now expect "no trade" with all values and texts of the early reversal block. Two new tests use the series of the library test "early reversal on real candles" with the engulfing close at 135.3 instead of 134 (ratio 1.13) and expect the status "early reversal". With an engulfing candle that must close above the high of the candle before it, the fixture cannot give a ratio of 1.
- `formation-trade.spec.ts`, tests with the entry rule switched off (`grid-e2e-entry-rule`): the switch removes the AB=CD entry rule (ABCD-10, ABCD-20, ABCD-22), but the verdict still names ABCD-20. `invalidAtEntry` ignores these three rules when the switch is off, so these tests show the trade status as before. Production always has the rule on.
- `formation-tdf-goal.spec.ts`: the two open trades had ratios of 0.43 and 0.98. New cases: `tdf-bowl-h4-01` at 2026-01-23 16:00 (sell bowl, 1.10) and `abcd-neg-h4-01` at 2025-07-11 08:00 (buy flag, 1.84). No fixture has an open valid sell flag with a ratio of 1 or more.

## Mock worker spread

The mock worker sent `s = 3` with `point = 0.001` for every candle, also for fixed fixture series. On EURUSD prices this is a spread of 30 pips, and the spread gate closed trades in page tests (for example the formation eye test: on XAUUSD a Gartley became valid and selected, because the Cypher trade that hid it was closed by the spread). Fixtures have no spread. The mock now sends `s = null` for a fixed series unless a row has a sixth column, the same as the worker for an unknown spread. Generated candles keep `s = 3`. With no spread there is no spread gate (A2.8.1).
