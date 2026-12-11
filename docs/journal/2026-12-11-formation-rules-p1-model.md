---
date: 2026-12-11
author: Claude
type: feature
status: open
pr: []
features: [FRM-64]
areas: [frontend, tests]
---

# Formation rules settings, P1: rules model without UI (1208-A8)

## Request
- P1 of the approved plan `2026-12-11-formation-rules-settings-plan.md`: a model for the rule settings and its injection into the checks. No UI, no storage, no worker change.

## Change
- New `frontend_nextjs/src/lib/formation/rules.ts`: `FormationRules`, `DEFAULT_FORMATION_RULES` (the constants of `params.ts`), `sanitizeFormationRules`, `rulesFingerprint`.
- `FormationContext` takes `rules`; `Env` carries them. The checks read `env.rules`. The scan requests (`scanRun`, `historyScanRun`, `backwardScan`) pass them on. No caller sets them yet, so the app behaves as before.
- `settingsKey` contains `rules` only when they differ from the defaults. With the defaults the key is the key of before.
- `rulesFingerprint` is empty for the defaults. Otherwise it is a list like `ac:0.886/gc:abcd`, only the settings that differ, without `|`. The worker accepts a history set key only with `^[A-Za-z0-9_.:|/+-]{1,200}$` (1211-A27.2).
- `RULE_VERSION` does not change.

## Behavior of the non-default values
| Setting | Behavior |
|---|---|
| AB=CD deepest C | ABCD-06, the choice of the points, the C leg and the lower-timeframe AB=CD use the value. At 100 % there is no ABCD-06 row; ABCD-05 stays. |
| Gartley "follow AB=CD" | GAR-08 also needs C not deeper than the AB=CD value. C at 0.886 or deeper is excluded as before (GAR-16). |
| Butterfly and Crab "only RSI" | If the RSI is not extreme at the touch, there is no trade and the trade block names BUT-13 or CRB-13. The verdict comes from the checks. |
| Butterfly and Crab "no condition" | Entry on the touch. SIG-38 still blocks it, as it blocks each entry on the touch. |
| Libra in M15 without the H4 trend | LIB-07 in M15 is then a bonus row with the measured H4 direction. It does not count for the choice of the points, the entry or the verdict. |

Some settings also change other rows, because those rows read the verdict of the changed formation: the Gartley option reaches ABCD-16 (stop anchor and large target of AB=CD) and LIB-10; the Libra switches reach CYP-10 on M15.

## Why
- Coordinator decision 1211-A28.1 (derived from 1211-B9.1): with "only RSI" and an RSI that is not extreme at the first touch of D, there is no trade. The trade block names BUT-13 or CRB-13 and the verdict comes from the checks. It is the behavior of the SIG-38 block: the decision is made at the first touch, a later extreme RSI makes no entry. A state "forming" was rejected, because it could never end.

## Caches
- Caches with a `FormationContext`, `Env` or `Candidate` key are new for each context, so for each set of rules.
- Caches with a bar array, bar or trend model key hold no value that depends on a rule: `wideMemo` (`batChecks`), `seriesOf` (`cdtStopException`), `fractalCache` and `scanCache` (`frz`), `endsRuns` (`libChecks`), `spanIndex` and `sortedSpans` (`f2618Base`).
- `lightMemo` (`oboChecks`) has a base object as key. The base objects come from `basesOf` (new objects on each call) or from the index of one context, so the cache is not shared between two sets of rules.

## Verification
- New `e2e/mocked/formation-rules-lib.spec.ts`: red before the change (13 failed, 4 passed), green after it.
- The two golden files (`formation-scan-golden.json`, `formation-form-golden.json`) did not change.
- Test fixtures that build a partial `Env` got `rules`; `formation-harmonic.ts` got an option `rules`.

## Open points
- [ ] P2 must also change `components/formation/FormationHistoryWindow.tsx`: it selects the history set with `setKeyOf` and `parseSettings` (1211-A27.1).
- [ ] P3/P4: the texts of ABCD-06 and GAR-08 name fixed values. With a non-default value the card text is not exact.
- [ ] P2 to P6.
