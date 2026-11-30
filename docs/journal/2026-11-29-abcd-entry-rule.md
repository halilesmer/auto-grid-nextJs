---
date: 2026-11-29
author: Claude
type: decision
status: closed
pr: []
features: [FRM-05, FRM-18, FRM-08]
areas: [frontend, tests]
---

# AB=CD: a trade opens only when the candidate is valid at the entry candle (1126-A20.2.1.2)

## Request
A year of XAUUSD (H1, H4, D1) opened 26 AB=CD trades and EURUSD opened 23, but only 2 and 2 of them were valid at the entry candle. The rule book allows an entry only on a valid candidate: with RSI at the extreme, at level 1; without it, after the reversal candle (ABCD-20). This change ties the trade to that entry condition. The decision is an assumption: the rule book is clear on this point (Lehrregel Einstieg, E-3 (d)), so the coordinator applied its wording; Halil approved the start on 2026-11-29. Decision 1126-A20.2.1.2, with nine answers on 2026-11-30.

## Change
- `abcdChecks.ts`, `entryChecksAt` (new): the checks that make a candidate invalid at a candle (`causesInvalid`), in cheap order with early exits: shape, ABCD-25, ABCD-26, ABCD-23, ABCD-03, RSI, ABCD-21 (counter-trend without divergence), ABCD-24, then ABCD-10 and ABCD-22. Zones are built only if ABCD-10 or ABCD-22 can decide (the zone is read only after the cheap tests: a confluence level near level 1 already satisfies ABCD-10; a close beyond level 1 ± near is the precondition for ABCD-22). ABCD-20 first looks only at the band around D; zones are used only if a strong engulf misses the band.
- `abcdChecks.ts`, `entryRuleOf` (new): per triple and context, one stored decision: `entered` (RSI path at the level 1 candle, or reversal path at the first candle from level 1 with ABCD-20 ☑), `waiting`, `dead`. A decision that depends only on candles up to the decision candle is stored; an earlier close sees `waiting`. The first exclusion before the reversal candle is final.
- `abcdChecks.ts`, `turnTradeOf` (new): reversal path trade. Entry is the close of the reversal candle; stop is the entry distance to TP1 on the other side (1:1), TP1 from the target fib at that candle (start A with divergence or harmonic D, else C). If TP1 is not on the profit side of the entry, there is no trade (decision 4). Close stop and emergency stop (HDL-41, ATR of the entry candle) stay as before.
- `tradeOnlyOf`, `evaluateFull`: both use the rule, so the choice and the full measurement stay equal. After the entry, ABCD-17, ABCD-18 and ABCD-20 keep the state of the entry candle (assumption 1126-A20.2.1.2.2); all other exclusions change the verdict later as before, and the trade block stays (open question 1 below). A waiting candidate has the verdict `forming` and no trade ("not formed yet", reason ABCD-20, no new text). A dead candidate has no trade; its verdict comes from the current checks (decision 3).
- `analyzeAbcd`: the first entry candle from the shape is only a lower bound now (the reversal path enters later); the queue is measured in that order and the earliest real entry wins (ties: queue order). The seam `options.entryRule = false` measures the search mechanics without the rule; only the tests of that mechanics use it (ghost, vanish, overshoot, frozen-from).
- `checkAbcdCandidate` (own points) and early reversal (`earlyReversal.ts`), the C leg and `proportionLost` keep their meaning. No visible text, label or UI component changed.
- `cdt.ts` (approved by the coordinator, 7): `abcdIsCdt` and `cdtCore` take an optional `dirAt(idx)`. On the entry path the trend direction at D comes from the prefix trend of the context (equal to `formationTrend(view, idx)`, see FRM-18) and not from a new `buildTrend` per environment. Without the argument nothing changes.
- `tradeStatus.ts`: optional `extreme` (the outer wick up to the entry candle; the reversal path starts the targets from it).
- `scan.ts`: `ABCD: (ctx, t) => analyzeAbcd(ctx, t)` (the third argument of an analyzer is the results map, not options).

## Cost (work counters, Node, three page runs; load 3 to 6)
The work limits of `formation-scan-golden-lib.spec.ts` are unchanged.

| Counter | before (main) | first prototype | this change |
|---|---|---|---|
| `abcdFull` | 3 | 3 | 3 |
| `evaluated`, `keyBuilds` | same | same | same |
| `trendSteps` | 127 113 to 137 966 | 174 818 to 184 105 | 120 259 to 130 053 |
| scan ms (warm) | 343 to 393 | 738 to 796 | 482 to 524 |
| zone builds in the rule | 0 | 55 to 57 | 19 to 21 |

- Cause of the extra trend steps (counted per call site): about 52 000 of 61 000 came from ABCD-24 (`formationTrendDir` builds the trend again for each new view). The optional `dirAt` removes them.
- The wait scan (every candle from level 1 until the reversal candle) used the zone environment on every candle (36 of 55 builds). Now it uses zone-free checks, and zones only when a reversal candle exists or the verdict is shown (`exact`). For the choice, `waiting` and `dead` are the same (no trade), so the order of the zone exclusions does not matter there.
- Remaining extra time (about 115 ms): 19 to 21 zone builds at the RSI path entry candle. A CPU profile shows 77 % of `analyzeFrz` in `scanZone` and `counterAfter` (each fractal scans forward for broken zones). Making `FrzZone.candidate` lazy changed nothing (tried, not kept). Next step: a scan cache in `frz.ts`; separate job (coordinator decision 8), not in this PR.
- Year walk (one context, `shareEnv`, H1 + H4 + D1 built from H1 with UTC 4 hour buckets): XAUUSD 236 s (base 235 s), EURUSD 264 s (base 238 s).

## Evidence
- New `formation-abcd-entry-rule-lib.spec.ts` (@FRM-05, real candles, hand-checked values): XAUUSD 17 Jul 2026 16:00 buy, reversal path (entry 3997.47 = the close, stop 3942.36, 1:1; "forming" without trade one candle before; TP1 five days later) and its mirror as a sell; XAUUSD 7 Oct 2026 15:00 buy and 9 Oct 2026 07:00 sell, RSI path at level 1 (the second is invalid two candles later by ABCD-22 and ABCD-23, the trade block stays); EURUSD 1 Jun 2026 16:00 buy 1.16201 (ABCD-17 and ABCD-18 as at the entry until TP2); XAUUSD 13 Apr 2026 01:00 buy (ABCD-23 at the entry: no trade); XAUUSD 16 Sep 2026 sell (forming at 06:00 and 08:00, ABCD-22 at 09:00: no trade).
- New `formation-abcd-entry-checks-lib.spec.ts` (@FRM-18): `entryChecksAt` decides "invalid" like the full measurement with zones, for every triple of the choice on the first candles from level 1, on all formation fixtures with two trend settings and on the two long series (1151 comparisons, 945 invalid).
- `formation-abcd-trade-only-lib.spec.ts`: equal with the rule on (110 of 110).
- Year walk with the rule (H1 candidates, H1 + H4 + D1): XAUUSD gives the three trades of the acceptance list (17 Jul 2026 16:00 buy 3997.47 stop 3942.36, TP1+TP2; 7 Oct 2026 15:00 buy 4061.99, TP1+TP2; 9 Oct 2026 07:00 sell 4186.73, closed at the entry) plus one H4 trade (18 Mar 2026 16:00 buy 4816.24, stopped); the coordinator's walk records only H1 candidates, so the H4 trade cannot be compared. EURUSD gives the three trades of the list (1 Jun 2026 16:00 buy 1.16201, TP1+TP2; 28 Aug 2026 17:00 buy 1.16145, stopped; 1 Oct 2026 10:00 buy 1.12962, stopped) and nothing else. The base code opened 33 and 28 trades. My H4 and D1 bars are UTC buckets of H1; the broker bars may differ at the day edge.
- Existing lib tests: the tests of the search mechanics (ghost, vanish classes, overshoot, frozen-from, vanish) use `entryRule: false`; their premise is a trade that is invalid at the entry. Two tests of `formation-abcd-lib.spec.ts` changed their expected values (sig-diverg-h4-01 sell: verdict `forming` and no trade; sig-diverg-h4-01 buy: the shown candidate has no trade, because ABCD-22 holds at the entry).

## Page tests (`formation-trade.spec.ts`, @FRM-39)
- 8 tests moved to a valid trade of `abcd-buy-h4-02` (buy, A 0.82805, B 0.82106, C 0.82538, entry 0.81839 at level 1, stop 0.81571982; open at 1751904000, TP1 at 1751947200, TP1+TP2 at 1751961600). They show a trade block that is valid with the rule on, so the production path is covered by page tests. Hand values changed with the data (TP1 so far +0,41; with TP2 +1,16).
- 13 tests check the drawing of a trade block that was invalid at the entry: big target, Yeniden giriş, C leg, "harmonic D broken" hint (`crb-buy-h4-01`, `crb-form-h4-01` with synthetic candles, `abcd-neg-h4-01`). The fixtures have no valid trade with these features. These 13 run with the entry rule off: `FormationContext` has the option `entryRule` (default on); the page reads a switch from `localStorage` only in the mocked e2e build (`NEXT_PUBLIC_E2E_SWITCHES=1` in `playwright.config.ts`; it is not a secret). Without the flag (Vercel, production) the code never reads the storage, so a user cannot turn the rule off. Only these 13 tests set it (`ruleOff`, one `addInitScript` each). Open work: find a valid fixture with these features and remove the switch.

## Golden record (`formation-scan-golden.json`)
184 of 818 hashes changed (180 scan hashes and 4 walk hashes); the three page hashes and all other formations are equal (no difference outside AB=CD, checked by comparing the full hit lists). Classes, with a real example each (all H4 fixtures):
- 67, trade removed, verdict stays invalid: the trade entered at level 1 although the candidate was invalid there. `abcd-buy-h4-02@0.6#default`: buy, A 18 Jun 2025 16:00, C 20 Jun 2025 08:00, ABCD-10 ☑ (no zone near level 1), entry 0.81348 with TP1+TP2 before; now no trade.
- 33 and 18 and 11, another triple is shown: the first triple of the choice has no trade now, so the search shows the next. `abcd-breakc-h4-01@0.6`: before sell A 24 Jun 2026 16:00 with entry 1.36909 (invalid by ABCD-10, ABCD-20, ABCD-23), now sell A 28 Jul 2026 12:00 (invalid by ABCD-23, no trade). `but-bad-h4-01@0.6`: the invalid sell (ABCD-20, ABCD-22) gives way to a triple that is `forming`.
- 9 and 4, trade removed because the candidate waits: the verdict is `forming`, not `invalid`. `cdt-bottom-h4-01@1`: buy A 16 Oct 2025 12:00, ABCD-20 was the only reason for `invalid` and the entry 0.90732 existed; now `forming` and no trade (no reversal candle yet).
- 8, same trade, checks frozen: `bat-buy-h4-01@0.6` and others, ABCD-17, ABCD-18 and ABCD-20 show the entry candle state.
- 5, verdict `invalid` to `valid`: `cyp-buy-h4-01@0.8`: sell A 15 Dec 2025 08:00, entry 1.17804 with TP1+TP2; ABCD-20 was a required ☐ only because D moved on after the entry; with the RSI at the entry it is a bonus.
- 8 hits removed and 8 hits added: a triple without trade can now leave the choice at once through `proportionLost` (its D goes beyond 1.618 × AB), where before only a trade that had ended did; the next triple appears instead (`but-bad-h4-01@1`: the buy A 14 Nov 2025 16:00 leaves; `but-buy-h4-01@0.8`: the buy A 9 Jan 2026 16:00 appears). This is the widening of `proportionLost` (decision 5): the meaning stays, the set of triples it can reach grows.
- 1, valid but no trade: `sig-nosignal-h4-01@0.8`: buy A 13 Nov 2025 04:00 is `valid` (current checks) but dead at the entry (decision 3); before it had entry 109.564 with TP1+TP2.
- Other single cases of "other triple shown" (6 hashes) belong to the same cause as the 33.

## Decisions of the coordinator (2026-11-30) and open items
1. D makes a new extreme and RSI enters the extreme while waiting: keep waiting for the reversal candle.
2. The definition of ABCD-03 does not change (a candidate with ABCD-03 ☐ at the entry still counts as valid; no case in the measurements).
3. A dead triple has the verdict of the current checks (it can be `valid` without a trade).
4. TP1 not on the profit side at the reversal close: no trade.
5. `proportionLost` gets a wider reach (see above); eight hits disappear.
6. `checkAbcdCandidate` (own points) keeps the entry at level 1.
7. `cdt.ts` takes an optional `dirAt`; equality shown by the FRM-18 test above and by the unchanged hashes of all other formations.
8. Open work (not here): a scan cache for broken zones in `frz.ts` (about 115 ms of the page run).
9. Open question for Halil: only ABCD-17, ABCD-18 and ABCD-20 freeze after the entry. EURUSD 1 Jun 2026 16:00 buy is valid at the entry and `invalid` (ABCD-19, ABCD-21, ABCD-22) on 4 Jun 2026 with its trade block still shown. Should the whole verdict freeze at the entry? That is a separate decision.

## Rule for the next change
A change in `entryChecksAt`, `entryRuleOf` or `turnTradeOf` runs `formation-abcd-entry-checks-lib.spec.ts`, `formation-abcd-entry-rule-lib.spec.ts`, `formation-abcd-trade-only-lib.spec.ts`, `formation-scan-golden-lib.spec.ts` and `formation-bases-sweep-lib.spec.ts`. A new check that can make a candidate invalid is added to `entryChecksAt` and to its test at the same time.
