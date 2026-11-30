---
date: 2026-11-30
author: Claude
type: decision
status: closed
pr: []
features: [FRM-05, FRM-08]
areas: [frontend, tests]
---

# AB=CD: the whole list and verdict freeze at the entry candle (1130-A1.1)

Follow-up of `2026-11-29-abcd-entry-rule.md`, open question 9.

## Decision (Halil, 2026-11-30, option A)
A candidate with an entry (`entryRuleOf` returns `entered`: RSI path at level 1, or reversal path at the reversal candle) keeps its whole list and verdict (`checks`, `verdict`, `invalidBy`) as measured at the entry candle. Events after the entry show only in the trade block: close stop, emergency stop, TP1, TP2. Candidates without an entry (`waiting`, `dead`, entry rule off) do not change.

## Reason
In the rule book the list is an entry list; the definition of ABCD-17 already names the entry form. The rule book describes the time after the entry as trade management ("Positionsführung", "Stop"): a close beyond the zone is the close stop; without a close, only the target fib moves to the new extreme. Decision 1124-A2.1 (D freezes when the trade ends) goes the same way.

## Change
- `abcdChecks.ts`, `evaluateFull`: new optional last parameter `forcedRule`. When the rule is `entered` and the entry candle is not the last candle, the function measures the same triple in the environment of the entry candle (`buildEnv(ctx, entry open + period, tf)`, with zones, `limit` = entry candle, rule forced, no `atEntry`) and takes `checks`, `verdict` and `invalidBy` from it. The `drawings` list of each check is rebuilt from the current drawings. Trade, drawings and targets come from today's measurement as before.
- Entry candle is the last candle: no second measurement (equal by definition).
- Not changed: `entryRuleOf`, `entryChecksAt`, the trade, the harmonic forms (GAR, BAT and the others). Open point: the same question for them is a separate decision.

## Readers of the verdict (effect)
- `alarm.ts:60`: an entered candidate no longer turns `invalid` after the entry, so it is not skipped later; the `valid` alarm is unchanged (the candidate was valid at the entry).
- `FormationStatusChip`, `CandidateList` (`VerdictPill`), `shotData`/`shotImage`: show `valid` for an entered candidate for the whole trade; the list in the card is the entry list. No new text.
- `dArrow.ts:158` (invalid causes) and `drawingLayout.ts`: an entered candidate is never `invalid` later, so no D arrow cause list after the entry; `forming` is not reached after the entry.
- `scan.ts` (`isFormed`, the order of hits): a candidate with an entry stays `valid`, so it stays in the formed group.

## Example (EURUSD H1, 1 Jun 2026 16:00 buy, entry 1.16201)
Before: 3 Jun 12:00 close = `invalid` by ABCD-19, ABCD-21, ABCD-22 (ABCD-14 and ABCD-15 ☑ to ☐, ABCD-19 required, ABCD-21 and ABCD-22 ☑). After: `valid`, list as at the entry (14 ☑, 15 ☑, 19 ☐ with score, 21 ☐, 22 ☐), trade block TP1+TP2.

## Tests that changed (a decision change, not a loosening)
- `formation-abcd-entry-rule-lib.spec.ts`, "XAUUSD 2026-10-09 07:00 Verkauf, RSI-Weg": two candles after the entry it expected `invalid` with ABCD-22 and ABCD-23. Now it expects `valid`, and the list and `invalidBy` equal the entry.
- New test in the same file (@FRM-05): EURUSD 1 Jun 2026 16:00 buy, at 3 Jun 12:00 `valid`, list equal to the entry, trade `tp12`.
- `formation-trade.spec.ts` (@FRM-39): no change needed in this run (see PR check list).

## Cost
**Page runs** (golden spec, three mock series, warm, 5 rounds, old and new alternate): `abcdFull` 3 and 3, `trendSteps` equal, scan time equal within noise. These runs have no entered candidate before the last candle, so they do not test the extra measurement.

**Real candles, one `analyzeAbcd(ctx, t)` call at a close that shows an entered candidate** (EURUSD and XAUUSD H1 with H4 and D1 built from H1 by UTC buckets, `DEFAULT_TREND_SETTINGS`; Node, 5 rounds, old and new run one after the other, two pairs; machine load 16 to 18, with other sessions running). "warm" is a repeated call on the same context (the case of a page that scans again); "cold" is a new context for each call (includes building the views, trend and zones).

| Close | warm old (ms) | warm new (ms) | extra warm | cold old (ms, rounds 2 to 5) | cold new (ms, rounds 2 to 5) | `abcdFull` old / new |
|---|---|---|---|---|---|---|
| EURUSD 2026-06-03 12:00 | 13 to 17 | 25 to 29 | about +12 | 509 to 553 | 526 to 576 | 4 / 6 |
| XAUUSD 2026-07-20 12:00 | 14 to 15 | 20 to 22 | about +7 | 47 to 54 | 53 to 55 | 4 / 5 |
| XAUUSD 2026-10-08 12:00 | 21 to 25 | 30 to 34 | about +10 | 83 to 91 | 96 to 124 | 4 / 5 |

The extra work is one to two full measurements of the triple (the entry environment, and again if the trade has ended), 7 to 12 ms per call when warm, below the 20 ms line of the coordinator. Cold calls differ by 0 to 30 ms and are dominated by the context build, so the extra is inside the noise of the load. No cache for the entry environment was tried: the extra is under the line, and `ABCD_FULL_MAX` 20 is far away (6 at most). If a later change needs the time, the first idea is to take the entry environment from the `entryEnvOf` cache (`buildEnv` builds zones again for each call).

## Golden record (`formation-scan-golden.json`)
19 of 828 hashes changed (18 scan hashes and 1 walk hash `walk:but-sell-h4-01`, 13 of its 120 steps). All changes are ABCD hits; no other formation and no trade block differs (checked by comparing the full hit lists before and after: 0 non-ABCD differences, 0 trade differences). Classes, with a real example:
- 9, verdict `invalid` to `valid` (the exclusion came after the entry): `bat-buy-h4-01@0.6`: sell A 18 Nov 2025 04:00 UTC was `invalid` by ABCD-23, at the entry ABCD-23 is ☐. Other causes in this class: ABCD-22 (`but-buy-h4-01@0.4`, `enc-form-h4-01@0.4`, `t618-sell-h4-01@1`), ABCD-10 (`cdt-top-h4-02@1#default`), ABCD-22 and ABCD-23 (`trd-ref-d1-gbpcad@0.4#default`).
- 9, verdict stays `valid`, list differs from the entry (bonus and measured values): `cyp-buy-h4-01@0.8`: ABCD-19 unmet to met (bonus), ABCD-22 and ABCD-13 values at the entry. `sig-rsi-h4-01@1#default` and `trd-line-d1-01@0.6`: ABCD-07 shows its entry state (☐; ABCD-07 is replaced by ABCD-08 and never makes a candidate invalid).
- Walk `but-sell-h4-01`: 13 steps differ; one verdict change `invalid` to `valid` (ABCD-22), the rest are list values.
Check values like ABCD-11 (distance) differ in most cases, because the list is measured at the entry candle.

## Open points
- Harmonic formations (GAR, BAT, BUT, CRB and others) still change their list after the entry. Same question, separate decision.
- The year walk (real candles, 6 H1 trades of the acceptance list: entry, stop, result) is covered by `formation-abcd-entry-rule-lib.spec.ts` for the trades in it; the trade code did not change and the golden shows 0 trade differences.

## Rule for the next change
A change in `entryChecksAt`, `entryRuleOf`, `turnTradeOf` or the freeze in `evaluateFull` runs the five specs of the entry-rule journal (`formation-abcd-entry-checks-lib`, `formation-abcd-entry-rule-lib`, `formation-abcd-trade-only-lib`, `formation-scan-golden-lib`, `formation-bases-sweep-lib`).
