---
date: 2026-12-11
author: Claude
type: plan
status: open
pr: [810]
features: []
areas: [frontend, tests, docs]
---

# Formation rules settings: design and plan 1208-A8

## Request
- Part of the formation review 1208-A4. Item 1208-A8: a settings section where each user sets the numbers and switches of some formation rules.
- Each setting has a drawing that shows the effect of the option.
- The defaults are the values of the code today (the rule book values). With the defaults, no scan output changes.
- Halil approved the design on 2026-12-11. The design is a private artifact ("Formasyon ayarları (1208-A8) tasarımı"). This entry is the approved plan. No code is written in this PR.

## Decisions (Halil, 2026-12-11)

| Code | Topic | Decision |
|---|---|---|
| 1211-B1.1 | Location | C: a new section "Formasyon kuralları" in the personal group of the settings dialog, with one tab per formation group. Also a shortcut in the formation card: a header button opens the tab of the formation; a gear icon on a rule row opens the tab and marks the setting of that rule. |
| 1211-B2.1 | Storage and separation | A: per user on the VPS, as a user pref (same path as the trend settings). A fingerprint of the rules goes into the scan key, the history set key and the alarm key. `RULE_VERSION` stays code-only. |
| 1211-B3.1 | Rule book marker | A: each option with the rule book value has the label "Kural kitabı". The header shows "Kural kitabından N fark" and a button "Kural kitabına dön". The button changes only the draft. "Uygula ve yeniden tara" applies the draft. "Vazgeç" goes back to the last applied state. The formation card shows the same chip, but counts only the settings of its formation. |
| 1211-B4.1 | AB=CD: deepest C | A: four steps 72.8 % (rule book), 78.6 %, 88.6 %, 100 %. The setting changes ABCD-06 ("Level 1 reaches the −0.272 extension of AB", that is C ≤ 1 − 0.272). 100 % removes the rule. ABCD-05 (C does not pass A) stays. The −0.272 extension stays a D zone level and an early reversal level. |
| 1211-B5.1 | Perfect AB=CD | C: three states "Kapalı" (rule book), "İşaretle", "Yalnız Perfect". Perfect = an AB=CD with C at 0.618 of AB. Then Level 1 is at BC × 1.618 (1 / 0.618 = 1.618). Assumption (the source does not give a tolerance): Perfect when D is near BC × 1.618 with the ABCD-28 nearness (0.5 ATR). "İşaretle": all AB=CD stay; a Perfect AB=CD gets a label and a bonus row. "Yalnız Perfect": the other AB=CD are not shown, not alarmed and not in the history. |
| 1211-B6.1 | Extended AB=CD | A: when the price passes Level 1 without a reversal, the candidate becomes "Uzayan AB=CD". The D zone moves to AB × 1.382, then to AB × 1.618. Entry, stop and target use the AB=CD rules at the new level (assumption: the source gives no entry, stop or target). Beyond 1.618 the candidate drops, as today (`maxCdAb`). Default off. |
| 1211-B7.1 | Reciprocal AB=CD | A: phase 2. The definition is not clear (lesson notes only; the PDF pages 3–4 were not readable on this Mac). It is coded only after the definition is read from the PDF and Halil approves it. |
| 1211-B8.1 | Gartley: upper limit of C | A: "88.6 %" (rule book) or "AB=CD ayarıyla aynı". The second option follows the AB=CD C setting, but never goes above 88.6 %. The setting changes the upper limit of GAR-08. GAR-16 (C at 0.886 excludes) stays. |
| 1211-B9.1 | Butterfly and Crab entry | A: one of four options. (1) RSI extreme: entry on the touch; else entry at the close of a reversal candle in the lower timeframe (rule book, today). (2) Only RSI extreme. (3) Only the reversal candle. (4) No condition: entry on the touch. |
| (brief) | Libra in M15 | Switch "Libra'yı M15'te ara" (LIB-16, default on) and sub-switch "M15'te H4 trendi şart" (LIB-07, default on). |
| 1211-B10.1 | Head and shoulders and trend continuation in M15 | A: one switch each (OBO-14, TDF-08, default off = M15 excluded). When on, the other rules apply in M15. No extra condition. |
| 1211-B11.1 | PDF and lesson note rules not in the rule book | A: a separate design and plan (phase 2), one decision round and one PR per group. The tab is not shown in phase 1. |

## Phase 1 plan

All PRs are frontend only. The worker stores the value as a generic user pref (`PUT /me/prefs/{key}`, key pattern `^[a-z0-9_-]{1,40}$`, max. 40 keys per user, 8 KB per value). No worker model changes.

| PR | Content | Files (main) | Tests |
|---|---|---|---|
| P1 | Rules model and injection, no UI. New `FormationRules` type, `DEFAULT_FORMATION_RULES` (equal to today's constants), `sanitizeFormationRules`, `rulesFingerprint` (empty string for the defaults). `Env` gets `rules`. The checks read `env.rules` instead of the module constants. `FormationContext` gets the option `rules`; it enters `settingsKey` only when it is not the default. | new `lib/formation/rules.ts`; `params.ts` (constants stay as the default source); `reasons.ts` (`Env`); `context.ts`; `abcd.ts` (`depthOk`); `abcdChecks.ts` (triple choice, ABCD-06); `cLeg.ts` (depth row, follows the AB=CD setting); `garChecks.ts` (GAR-08); `harmonicEntry.ts` (entry path); `libChecks.ts` (LIB-07, LIB-16); `oboChecks.ts` (OBO-14); `tdfChecks.ts` (TDF-08); `scanRun.ts`, `backwardScan.ts`, `historyScanRun.ts` (pass the rules) | Unit: `DEFAULT_FORMATION_RULES` equals the constants in `params.ts`; `rulesFingerprint(DEFAULT) === ''`; sanitize drops unknown keys and bad values. Golden (`formation-form-golden.json`) must not change. One hand-calculated row per setting with a non-default value. |
| P2 | Storage and keys. Pref key `formation_rules` in `CHART_PREF_KEYS`. Store fields `formationRules`, draft, apply (as the trend settings). The fingerprint goes into `HistorySettings` and `setKeyOf`, the scan key in `useFormationScan`, the alarm `trendKey` and `currentTrendKey` in `FormationScanRunner`, the backward scan and the backtest. Old history records without `rules` parse as the defaults. A scan does not start before the pref is loaded. | `lib/chart-workspace/chartPrefs.ts`; `store/useAnalysisPrefsStore.ts`; `lib/formation/historyView.ts`; `hooks/useFormationScan.ts`; `hooks/useFormationHistorySync.ts`; `hooks/useFormationBackwardScan.ts`; `components/formation/FormationScanRunner.tsx`; `components/backtest/formation/FormationBacktest.tsx`; `components/chart-page/OneChart.tsx` | Unit: the set key with default rules is equal to the set key today. e2e: a non-default rule set gives a separate history set; back to the defaults shows the old records. An alarm run that started with old rules reports nothing. |
| P3 | Settings section "Formasyon kuralları" (tabs: AB=CD, Gartley, Butterfly ve Crab, Libra, Omuz-Baş-Omuz ve Trend devamı). Controls for the settings of P1 only. Drawings as React SVG with theme tokens. Rule book labels, difference counter, "Kural kitabına dön", "Vazgeç", "Uygula ve yeniden tara". All texts tr/en/de; each control has a `hint`. | `components/settings/SettingsDialog.tsx` (`GROUPS`, `SECTION_TABS`); new `components/settings/FormationRulesSection.tsx` and drawing parts; `store/useSettingsDialogStore.ts` (`SettingsSection`); `i18n/messages/*.ts`, `hints.ts`; `docs/features/features.yaml` (new FRM ID) | e2e: each control writes the pref and the scan uses it; reset and cancel; UI-07 tooltip coverage. |
| P4 | Card shortcut. Header button "Kuralları ayarla" and gear icon on rule rows that have a setting. `show('formationRules')` with the tab and the setting to mark. Chip "Kural kitabından N fark" per formation. | `components/formation/FormationChecklist.tsx`; the card header component; `store/useSettingsDialogStore.ts` (focus target); i18n, hints; `features.yaml` | e2e: the button opens the correct tab; the gear marks the setting; the chip counts only the settings of its formation. |
| P5 | Perfect AB=CD (three states). New bonus rule ID for Perfect, a label on the card, the filter for "Yalnız Perfect". | `lib/formation/rules.ts`; `abcdChecks.ts`; `ruleTexts.ts`; `FormationRulesSection.tsx`; i18n; `features.yaml` | Hand-calculated rows: C at 0.618 is Perfect; C at 0.70 is not. Golden must not change (default "Kapalı"). |
| P6 | Extended AB=CD. New candidate state "Uzayan AB=CD", D zone at 1.382 then 1.618, trade at the new level. | `abcd.ts`; `abcdChecks.ts`; `ruleTexts.ts`; formation label texts; `FormationRulesSection.tsx`; i18n; `features.yaml` | Hand-calculated rows for 1.0 → 1.382 and 1.382 → 1.618; beyond 1.618 drops. Golden must not change (default off). |

Order: P1 → P2 → P3. Then P4. P5 and P6 both change `abcdChecks.ts`, so they run one after the other, not in parallel.

### Golden and `RULE_VERSION`
- All defaults equal the code of today, so the golden hashes do not change in any PR of phase 1. If a golden hash changes, the PR has a defect.
- `RULE_VERSION` does not change for a setting. It changes only when the output with the defaults changes (`hooks/RULES.md` §4.20).

### Assumptions to confirm before P6
- "Passes Level 1 without a reversal": which existing condition marks this (for example a close beyond the ABCD-08 tolerance). P6 asks Halil one question with a drawing before the code.

## Why
- The trend settings already use the same path (user pref on the VPS, fingerprint in the history set key and in the alarm key). A second path is not necessary.
- A browser-only store was rejected: two devices of the same user can then show different formations, and an alarm can fire on one device only.
- One setting for all users was rejected: only an admin could then change it.
- Free numbers for the C depth were rejected: each small difference opens a new history set.
- A four-way choice for the Butterfly and Crab entry replaces three checkboxes: it cannot have an empty or a contradictory state.
- Reciprocal AB=CD and the PDF rules are not in phase 1: their definitions are not clear enough for code.

## Verification
- Design only. The prototype script passed `node --check`. The prototype was not opened in a browser in this session.
- The code references in this entry were read on `origin/main` v0.7.848.

## Open points
- [x] P1 to P6 (phase 1). Done: PR 811 to PR 816. Two steps were added later: P7 (PR 817) and P8 (PR 819).
- [ ] Phase 2: separate design and plan for the PDF and lesson note rules, Reciprocal AB=CD included.
- [x] Before P6: the "passes Level 1 without a reversal" condition (one question to Halil). Closed: 1212-A20.1 (Halil, A), a close beyond the D zone starts the step (`2026-12-12-formation-rules-p6-extended-abcd.md`).
