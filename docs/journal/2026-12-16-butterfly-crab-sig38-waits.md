---
date: 2026-12-16
author: Claude
type: decision
status: open
pr: [862]
features: [FRM-13, FRM-14, FRM-39]
areas: [frontend, tests, rules]
---

# Butterfly and Crab wait after SIG-38 blocks entry

## Request
Halil saw a Butterfly (CADCHF H4, sell) with all 5 required rules met, the label "geçerli", a place in the "Zorunlu şartlar" list of the favorites, and no entry. He asked why. Decisions of 2026-12-16:
- 1216-A14.1 = A14.1.2: when SIG-38 blocks the entry at the touch, the formation waits for the reversal candle. Halil: "geçersiz demek halen bu formasyonun gerçekleşmeyeceği manasına gelmez".
- 1216-A14.1.2.1: the setting "at the touch" (`touch`) also waits for the reversal candle (recommendation of Claude, accepted with "Önerilerini gerçekleştir").
- Write the rule into the system, then examine all other formations against it.

## Cause
Diagnosis, not a defect in the old decision text. `harmonicEntry` returned `SIG38_NO_TRADE` when SIG-38 blocked the touch entry (decision 1209-A16.4, 2026-12-09). It did not try the reversal path. SIG-38 is not a check row of Butterfly or Crab, so the verdict stayed `valid`. The favorites tab "Zorunlu şartlar" lists formations by verdict only (`scan.ts`, `IN_MODE.valid`). Result: a valid formation in the list, with no entry. The same rule gives other results in other formations: AB=CD makes the formation invalid (ABCD-27), Gartley and Bat hide the candidate (rule B, 1122-A3.2).

## Solution
| File | Change |
|---|---|
| `frontend_nextjs/src/lib/formation/harmonicEntry.ts` | When SIG-38 blocks the touch entry, the code goes on to the reversal path (`firstTurn`). Without a reversal candle: no entry, reason `SIG38_WAIT`, `waiting: true` (verdict `forming`). With a reversal candle: entry at its close, stop 1:1, as the reversal path. The setting `rsi` has no reversal path and keeps `SIG38_NO_TRADE`. |
| `frontend_nextjs/src/lib/formation/xabcd.ts` | New reason `SIG38_WAIT = 'SIG-38.wait'`. |
| `frontend_nextjs/src/components/formation/FormationTrade.tsx` | With the reason `SIG38_WAIT`, the trade block shows the existing wait line "Dönüş mumu bekleniyor" (`data-block="sig38"`) with a new sub text and hint. Display only: `trade.blocked` is not set, so the selection (`tradeSelect.ts`, rule B) does not change. |
| `frontend_nextjs/src/lib/formation/ruleVersion.ts` | `BUT` 10 → 11, `CRB` 11 → 12: the golden of both formations changed (SYS-19, `hooks/RULES.md` §4.20). The history list checks the entries of these two formations again. |
| `frontend_nextjs/src/i18n/messages/formation.ts`, `hints.ts` | `formation.trade.status.wait.sig38` and `.hint` in tr, en, de. |
| `.claude/rules/formation-entry.md` | New rule: a rule that blocks the entry does not make the formation invalid, does not hide it and does not keep it valid without an entry; the formation stays forming and waits for the reversal candle. |
| `CLAUDE.md` | One line that points to the new rule. |
| `e2e/mocked/formation-but-crb-p3-lib.spec.ts` | SIG-38 tests changed with the decision (see Verification). New tests for the settings `touch` and `rsi`. |
| `e2e/mocked/formation-harmonic-trade-ui.spec.ts` | New UI test: Butterfly with SIG-38, wait line, verdict `forming`. |
| `docs/features/features.yaml` | FRM-13, FRM-14 and FRM-39 text. |

## Why
- A14.1.1 (SIG-38 as an exclusion row, formation invalid) was rejected: SIG-38 says that the price arrived at D with a strong candle against the trade. It does not say that D will not hold.
- The wait line uses the trade reason, not `trade.blocked`. `blocked` also controls the selection of the shown base and rule B (`tradeSelect.ts`, `shownTrade.ts`). A display-only line does not change these paths.
- Gartley and Bat were not changed in this PR. They have an exception (AB=CD and zone at D) and no reversal path. The audit of the other formations decides this per formation.

## Verification
- Failing test first: the 18 new or changed SIG-38 tests failed against the old `harmonicEntry.ts` (`18 failed, 4 passed`; the 4 that passed are the `rsi` setting and the reversal path, which did not change). With the change: `formation-but-crb-p3-lib.spec.ts` 86 passed.
- Changed expectations (decision, not a weaker test): before, SIG-38 with RSI at the extreme gave no trade and the reason `SIG-38`. Now the same series with a lower-timeframe engulf two candles later gives an entry at the close of that candle, and without the engulf the formation is `forming` with the reason `SIG38_WAIT`.
- All logic specs (`*-lib.spec.ts`, 4782 tests) before the test changes: 4762 passed, 20 failed. All 20 come from the decision:
  - 9 tests in `formation-but-lib.spec.ts` and `formation-crb-lib.spec.ts` expected `valid` for `BASE` (and Crab `DEEP`). Measured with the old and the new `harmonicEntry.ts`: old `valid` with the reason `SIG-38` and no entry, new `forming` with `SIG38_WAIT`. So these tests fixed the case that Halil decided against. Changed input, same expectation: the tests give an H1 series with a reversal engulf in the candle of D (`TURN_H1`), so the formation enters at the reversal candle and stays `valid`. Each verdict test also asserts that `BASE` without the reversal candle is `forming` with `SIG38_WAIT`. Result: 142 passed.
  - 11 golden tests (`formation-scan-golden-lib.spec.ts`). Regenerated with `KEY_MAX=75000 EVALUATED_MAX=6600 GOLDEN_UPDATE=1 … --workers=1` (118 passed). Per-formation golden (`formation-form-golden.json`, 936 keys): only BUT (4 keys) and CRB (7 keys) changed; no other formation changed. Work limits unchanged.

## Open points
- [ ] Audit of the other formations against `.claude/rules/formation-entry.md` (Gartley, Bat, AB=CD ABCD-27, and each other formation with an entry block). Halil, 2026-12-16: "diğer formasyonlarda aynı durumlar varsa oralarda da bu değişiklikleri yapalım".
- [ ] 1216-A14.3: AB=CD (ABCD-27) measures the touch candle and the candle before it; Butterfly and Crab measure only the candle before the touch.
- [ ] The setting `rsi` keeps a valid formation without an entry after SIG-38 (and when RSI is not at the extreme). This is a setting of Halil; the audit gives it to Halil as a question.
- [ ] The reversal path keeps a valid formation without a trade block when TP1 is already behind the close of the reversal candle (`harmonicEntry`, "Entscheidung 4", as AB=CD). This conflicts with the new rule. The audit gives it to Halil as a question.
- [ ] Eye check of the wait line on the live chart.

## Lessons
- A check that blocks an entry outside the check list must be visible in the verdict. Else the list says "all required rules met" and the trade block says "no entry".
- A change that changes the golden of a formation also needs a higher `RULE_VERSION` for it. Run `node scripts/features/rule-version-check.mjs` after the golden update and before the precheck: the precheck does not run it, the pre-push hook does.
