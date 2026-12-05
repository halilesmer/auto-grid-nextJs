---
date: 2026-12-05
author: Claude
type: decision
status: open
pr: []
features: [SYS-19, FRM-54, FRM-55, FRM-08]
areas: [frontend, hooks, tests]
---

# Rule version only for the formation whose output changed

## Request
Halil waited in the history window ("4 / 11 ürün taranıyor"). A change in a shared file raised the rule version of all formations, and each raised version scans the history again. Task 1206-A2.1: scan again only the formations that really changed. Do not change the window. Halil approved path (a) and the new text of `hooks/RULES.md` §4.20 on 2026-12-05.

## Cause
- The check (SYS-19) accepted `Rule-Version: unchanged <FORM>` only when the golden hashes with the prefix of that formation did not change. A golden key is a fixture, and its hash holds the hits of all formations on that fixture. The prefixes `trd`, `fib`, `sig`, `frz` and `page` counted for all formations.
- Result: a TDF change changed keys with a shared prefix, and the check required a raise for all eleven formations (PR 763, same as PR 759).
- The history scan made the cost larger. When one formation had an old cursor, `scanFrom` went back 10 days for the product, and one pass computed all formations.

## Solution
| File | Change |
|---|---|
| `e2e/mocked/formation-scan-golden-lib.spec.ts` | Also writes `e2e/fixtures/formation-form-golden.json`: for each key (fixture and time, page run, candle walk) one hash for each formation from its hits, and for each fixture (`rec:<fixture>`) one hash for each formation from `historyTrades`. The hits are necessary: no fixture has a valid Cypher, so the record hash alone does not see Cypher. The record hash does not include `rule_version`; otherwise each raise changed the hash that the check reads (found in the PR 763 replay below). Same command as before (`GOLDEN_UPDATE=1 … --workers=1`). |
| `scripts/features/rule-version-check.mjs` | The file trigger stays. The decision comes from the golden of each formation: a changed hash requires a higher version (exit 1 names the formation and the key); equal hashes need no raise (note on stdout). Only keys on both sides count (a new fixture does not). Keys of a fixture whose data file the push changes do not count. The commit line stays permitted, but it does not override a changed hash. Fallback while `origin/main` has no golden of each formation: the old prefix rule. |
| `scan.ts`, `history.ts`, `historyScanRun.ts` | `scanFormations(ctx, t, forms?)` and `historyTrades(ctx, from, to, forms?)`: only these formations give hits. Their dependencies (Cypher and Libra use Gartley, Bat and Cypher) compute as before. |
| `historyView.ts`, `useFormationHistorySync.ts` | `scanPlan` gives the stale formations (no cursor, or an old version) and the oldest current cursor. `scanForms`: if the current cursors are already at `to` (no new candle), the scan uses only the stale formations, and the sync sends only their versions. If the current formations have new candles too, one combined pass as before (two passes cost more than one). |
| `hooks/RULES.md` §4.20 | Text approved by Halil. |

The worker did not change. It moves only the cursors of the formations in `versions`, so a sync with fewer formations is compatible. No data is lost: old records keep their version label ("eski kural").

## Evidence
- Red first: `formation-history-lib` (list = full scan filtered), `formation-history-ui-lib` (`scanPlan`/`scanForms`), `test_rule_version_check.sh` (7 new cases red, then green), golden spec without the new file red. The browser test `formation-history-ui.spec.ts` (only GAR is sent after a lower GAR cursor version) was written after the code.
- Replay of PR 763 (TDF on the shared trade core, head `54a269aa`, base `362317af`): the same golden spec on its code against this branch. Changed hashes: hits TDF 826 keys, OBO 8, LIB 1; records OBO 13, LIB 8, 2618 4. So the new check requires a raise for TDF, OBO, LIB and 2618 only. PR 763 raised all eleven. 2618 changed only in the records, which shows that the record part is necessary. PR 763 also gives CDT "valid first" (1205-A1.3), but no CDT hash changed: either no fixture has that case for CDT, or CDT output does not change. This is the coverage risk below.
- Replay of four earlier raises (the same golden spec at the parent and at the merge commit of each PR):

| PR | Raised by the PR | Hash changed (new check requires) | Code check of the difference |
|---|---|---|---|
| 744 (TDF mast) | TDF | TDF (hits 543) | Same. |
| 746 (Libra points) | CYP, LIB, OBO | LIB (hits 705, records 89), CYP (hits 10) | OBO imports only `innerLevels` and `swingsAfter` from `lib.ts`; the PR did not change them. OBO raise was not necessary. |
| 756 (CDT-06) | all 11 | CDT (hits 32), 2618 (hits 5) | The PR text says the only changed checks are CDT-06 and 2618-01. Same. |
| 759 (CDT-13) | all 11 | CDT (hits 716, records 1) | `reversal.ts`: `reversalCandleAt` became a wrapper of `scanReversals` with the same result; `reversalCandlesAt` is new and only CDT uses it. Same. |

  No case where a formation really changed and the new check did not require a raise.
- Old golden `formation-scan-golden.json` did not change after `GOLDEN_UPDATE`: the change does not alter scan output.
- Measurement, Node, mock candles of 4 timeframes as the page loads them, one product, best of 3 runs, CPU only (no candle download). Saturday, `from` = 10 days back:

| Case | ms per product | 11 products |
|---|---|---|
| Before (origin/main), any raised version: all formations | 5 167–5 648 | 57–62 s |
| Before, weekday increment, all formations | 5 245 | 58 s |
| After, only ABCD raised | 32 | 0.4 s |
| After, only GAR | 196 | 2.2 s |
| After, only BUT / CRB | 161 / 73 | 1.8 / 0.8 s |
| After, only CDT / OBO / BAT | 260 / 474 / 546 | 2.9 / 5.2 / 6.0 s |
| After, only CYP / LIB | 903 / 1 170 | 9.9 / 12.9 s |
| After, only 2618 | 1 854 | 20.4 s |

The Mac load average was 7 to 20 during the runs (other sessions), so the values are rough.

## Risks and open items
- A behavior change that no fixture covers (for example only in a context with several timeframes) does not require a raise. Old records in the old window then keep the current version label. The developer must raise the version manually in this case (§4.20).
- Coverage gap seen in the PR 763 replay: PR 763 applies "valid first" (1205-A1.3) also to CDT, but no CDT hash changed. It is not known whether a fixture has that case for CDT. If it changes CDT output, PR 763 must raise CDT manually.
- On weekdays each open of the window still scans each product with all formations (about 5 s per product here), with or without a version raise. The scan is two `scanFormations` calls for a 10-day window and also for a 1-hour window. This PR does not change that.
- `scanSymbol` downloads the candles of 4 timeframes before it knows that there is no new candle. Separate item.
- Parallel PRs that change the golden must also write the new file (same command).
