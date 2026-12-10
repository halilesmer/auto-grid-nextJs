---
date: 2026-12-10
author: Claude
type: decision
status: open
pr: []
features: [FRM-07, FRM-13, FRM-14, FRM-54]
areas: [frontend, tests, docs]
---

# Harmonic formations: list and verdict freeze at the entry candle (1209-A36)

## Decision (Halil, 2026-12-10, option A)
A Gartley, Bat, Butterfly, Crab or Cypher with an entry keeps `checks`, `verdict` and `invalidBy` as measured at the close of the entry candle. Events after the entry show only in the trade block (stop, emergency stop, TP1, TP2). Same rule as AB=CD (1130-A1.1, `2026-11-30-abcd-verdict-freeze.md`).

## Reason
A close beyond X after the entry (GAR-18, BAT-17) or a changed zone (GAR-10) turned a shown, entered trade into `invalid` on the chart. The history list already read the verdict at the entry close (1202-A3.17), so chart and history could differ.

## Change
- `xabcd.ts`, `frozenVerdict`: called at the end of `candidateOfBase` (the one place for the search of all five formations). If the candidate has an entry before the last candle and the trade did not end before the last candle, the same X, A, B, C are measured in the environment of the entry candle (D = outermost wick up to that candle). `checks`, `verdict` and `invalidBy` come from it. Trade block and drawings stay as today. The `drawings` list of each check is rebuilt from the current drawings.
- Two stages. First each entered candidate is measured without zones (`buildEnvWithoutZones`): in the harmonic forms zones only feed bonus rows, so verdict and `invalidBy` do not need them. Only the candidate that the search shows is measured again with the zones of the entry candle (`entryZones`).
- The choice of the base (`misses`) still reads the running candidate (`rankSource`, as in 1124-A2.1). The priority "valid first" (1207-A8) reads the frozen verdict.
- If there is no environment, or the entry candle is not its last candle, the candidate stays as measured.
- Own points (`check…Candidate`) do not freeze. This follows AB=CD (`checkAbcdCandidate` has no entry rule).
- `cypChecks.ts`: the measurement with zones at the entry reads the Libra results of the entry close (CYP-10, bonus), once per context and time, without the Gartley and Bat search (it only feeds LIB-10, a bonus row).
- Not changed: entry, trade, `evaluateFrozenD`, SIG-38.

## Measurement: verdict changes after the entry (all formation fixtures, candle by candle)
Method: for each fixture and each candle close, `scanFormations` (10 formations, without AB=CD). A shown candidate with an entry is compared with the candidate that was shown at the close of its entry candle.

| Formation | Followed trades | Verdict changed, before | Verdict changed, after | Rules of the change |
|---|---|---|---|---|
| Gartley | 889 | 15 | 0 | GAR-18 |
| Bat | 577 | 16 | 0 | BAT-17 |
| Butterfly | 2 | 0 | 0 | |
| Crab | 39 | 0 | 0 | |
| Cypher | 987 | 0 | 0 | |
| CDT | 115 | 39 | 39 (not changed) | CDT-15 (valid to invalid); CDT-03, CDT-04, CDT-06 and others (invalid to valid) |
| Libra | 843 | 106 | 106 (not changed) | LIB-13 |
| Head and shoulders (OBO) | 391 | 41 | 41 (not changed) | OBO-13 |
| TDF | 516 | 4 | 4 (not changed) | TDF-05 (forming to invalid) |
| 2618 | 493 | 6 | 6 (not changed) | 2618-01, 2618-03 (invalid to valid) |

Before the change, only the list (not the verdict) also changed after the entry for Gartley 421, Bat 266, Butterfly 1, Crab 17 and Cypher 348 trades. After the change: 0.

CDT, Libra, OBO, TDF and 2618 do not freeze. This is an open question for Halil.

## Cost
The first version measured each entered candidate with zones and, for Cypher, with a full Libra search at the entry. A cold page scan (three mock series, all timeframes) then cost 55 to 145 ms more (about 550 to 750 ms before). The two stages and the Libra search without harmonics remove this.

Final version, Node, `scanFormations`, old and new run one after the other, three rounds, load 2 to 5:

| Case | Cold before / after (ms) | Warm before / after (ms) |
|---|---|---|
| Page scan USOUSD 12 Nov 16:21 (median of 5 runs, 3 rounds) | 632 to 644 / 646 to 667 | |
| Page scan EURUSD 12 Nov 05:00 | 605 to 672 / 623 to 732 | |
| Page scan EURUSD 12 Nov 14:00 | 548 to 578 / 558 to 565 | |
| Fixtures with an entered harmonic (six closes) | 8 to 143 / 11 to 161 | 3 to 28 / 3 to 32 |

Page scans: about +12 ms in the median, with one noisy series. Single closes: 0 to 6 ms more, below the 20 ms line.

## Tests
- New: `formation-harmonic-verdict-freeze-lib.spec.ts`.
- Changed expectations (class: after the entry): `formation-gar-bat-lib` (gar-sell-h4-01: GAR-18 stays ☐, verdict stays `valid`), `formation-harmonic-valid-first-lib` (abcd-breakc-h4-01 Gartley, candles 709 to 718 stay `valid`), `formation-cyp-lib` (cyp-bad-h4-01: CYP-08, a bonus row, shows its entry state ☐).
- Changed input, same expectation: `formation-settle-lib` (Cypher D1: the hand-made W1 series now ends before the D1 series; before, it started at the same time, so at the entry W1 was too short).
- Coverage restored (1210-A11.1): `formation-harmonic-x-window-lib` has a real Bat (X leaves the window, end shown once) and a hand-made Crab (D before the window, entry inside, `entryAfterD`). Both fail without their code path (checked by switching it off for one run).

## Versions
- `RULE_VERSION`: GAR 8, BAT 9, BUT 7, CRB 8, CYP 10 (their golden hashes changed). ABCD 11 and LIB 11: ABCD-16 reads the Gartley and Bat verdict, LIB-09 and LIB-10 read Cypher, Gartley and Bat (`hooks/RULES.md` §4.20); no fixture hash of ABCD or LIB changed.
- Golden: 206 of 826 full dumps differ. Only `checks`, `verdict` and `invalidBy` differ (no trade, point or drawing, no hit appears or goes). All verdict changes are `invalid` to `valid` (Gartley 26, Bat 18 hits). The history records (`rec:` keys) are equal.

## Rule for the next change
A change in `frozenVerdict` or in a harmonic `evaluate` runs `formation-harmonic-verdict-freeze-lib`, `formation-harmonic-valid-first-lib`, `formation-history-lib` and `formation-scan-golden-lib`.
