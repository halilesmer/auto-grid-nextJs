---
date: 2026-12-12
author: Claude
type: plan
status: done
pr: [818, 821, 823]
features: []
areas: [frontend, docs]
---

# Formation rules explainer: design and plan 1208-A7

## Request
- Part of the formation review 1208-A4. Item 1208-A7, Halil, 2026-12-08: "Formasyon kuralları nedir? Zorunlular nasıl belirlenir, tavsiye edilenler (takviye) nasıl belirlenir?"
- Two parts: an explainer, and an entry point where the formation is shown (the formation card).
- The explainer tells the current behaviour of the code. The source of the text is `docs/formation-rules-explainer.md`, compared with `settle.ts`, `score.ts`, `types.ts`, the `*Checks.ts` files and `ruleTexts.ts`.
- Halil approved the design on 2026-12-13. The design is a private artifact ("Formasyon kuralları nedir? (1208-A7) tasarımı"). This entry is the approved plan. This PR also corrects `docs/formation-rules-explainer.md` (decision 1212-B5.1). No code is written in this PR.

## Decisions (Halil, 2026-12-12 and 2026-12-13)

| Code | Topic | Decision |
|---|---|---|
| 1212-B1 | Where the explainer opens | C: a movable window "Formasyon kuralları nedir?". The card stays open and usable next to it. Each entry point opens the window at its own section. |
| 1212-B3.1 | Entry points on the card | C: both. (1) A button "Kurallar nedir?" in the card header row; the window opens at the top. (2) In-place entries: a "?" on each group header (Zorunlu, Takviye, Dışlama) opens "Genel › Kural türleri"; a link "Neden oluşuyor?" or "Neden geçersiz?" in the note box opens "Genel › Sonuç". |
| 1212-B4.1 | Content layout | B: two tabs. "Genel" holds what is the same for all formations. "Bu formasyonda: <name>" holds what changes per formation. The second tab follows the selected candidate of the card. |
| 1212-B5.1 | Notes against code | A, for all five items: the explainer tells the code; the notes file is corrected in this PR. See "Corrections to the notes" below. |
| 1212-B6.1 | Whole design | Approved as drawn (artifact board "Karar 1212-B6.1"). |

### Corrections to the notes (1212-B5.1)
- **B5.1.1 Waiting required rules.** Not only AB=CD: each formation has required rules that wait for an event (end point, touch, break, signal). When one of them is not met, the result is "oluşuyor". A required rule that builds the structure makes the result "geçersiz" when it is not met. Code: `causesInvalid` and the `forming` branch in each `*Checks.ts`.
- **B5.1.2 Gray row exceptions.** A gray (not measurable) required rule makes the result "oluşuyor", with three exceptions (`settle.ts`, `exemptFor`): rows marked "bu varyant için geçerli değil" do not count; Bat: BAT-01 gray does not hold the result when BAT-02 is met; double top or bottom: CDT-12 gray does not hold the result when CDT-13 is met.
- **B5.1.3 Veto rows.** SIG-15 and SIG-16 ("Son iki tepede/dipte Wave uyumsuzluğu → alış/satış yok") are in the exclusion group on trend continuation, head and shoulders, double top or bottom and Libra. They do not change the result. The row shows the "veto" mark and the trade block shows a warning (`tradeApply.ts`, `withTrade(..., veto)`).
- **B5.1.4 Bonus rules.** They do not change the result. On AB=CD, two bonus rules change the trade: with Wave divergence at D or a harmonic D, the target Fibonacci starts at A, not at C (`abcdChecks.ts`, target origin). Divergence adds target 3 (0.786). A harmonic D adds the big target.
- **B5.1.5 Stop.** The stop is 0.382 of the target Fibonacci beyond the entry (`tradeApply.ts`, `harmonicStop`). It is about 1.382 × CD only when the Fibonacci starts at C. When it starts at A, the stop is farther. The emergency stop is stop + 1 ATR(14).

## Content of the window

### Tab "Genel"
1. **Kural türleri.** Required, bonus, exclusion (✓ in the exclusion group = not triggered). Some rules change their kind with a condition (see the formation tab). The veto row (B5.1.3).
2. **Sonuç.** A table: a structure rule not met or an exclusion triggered → geçersiz; a waiting rule not met → oluşuyor; a required rule gray → oluşuyor; all required rules met and no exclusion → geçerli. A line that points to the formation tab for the exceptions.
3. **Satırdaki işaretler.** ✓, ✕, – (gray), / (not valid for this variant), "veto", "yalnızca yan kaynak", "varsayım", "senin ayarın", gear.
4. **Nasıl ölçülür.** Timeframes, manipulation wick, Wave and RSI (notes items 5 to 7).
5. **Senin ayarların.** The "Kural kitabı" label, the chip "Kural kitabından N fark", the "senin ayarın" mark, the gear, and a link that opens the settings tab of the formation (`showRules`). For Bat, Cypher, 2618 and double top or bottom: "Bu formasyonun ayarı yok; kural kitabının değerleri geçerli."

### Tab "Bu formasyonda: <name>"
For each of the 11 formations (AB=CD, Gartley, Bat, Butterfly, Crab, Cypher, double top or bottom, Libra, head and shoulders, trend continuation, 2618):
- which required rules build the structure and which wait (rule texts from `ruleTexts.ts`, the rule ID only as a small mark next to the text);
- the special cases (Bat and double top or bottom exceptions; Crab variants; 2618 invalid only by 2618-01, a counter-trend at the touch, or an exclusion);
- whether the veto row exists;
- whether the formation has settings.

AB=CD has more sections: rules whose kind depends on a condition (ABCD-19, ABCD-20), the persistent event (ABCD-22), the D-leg limits (corrected stop line), the effect of bonus rules on the trade (B5.1.4), BC inversion and Perfect AB=CD.

D-leg limits and the setting "Uzayan AB=CD" (coordinator 1213-A2, scope of 1212-B5.1 = A; code: `abcdStaged` in `abcdChecks.ts`, `abcdExtended` and `abcdExtendEliminated` in `rules.ts`, PR 816 and PR 817). E1 selects the text from the user's settings:
- Setting off (default): the table stays as it is today. A close beyond the zone (ABCD-22) makes the candidate invalid.
- Setting on: the close line becomes "the D target extends to 1.382, then to 1.618". The candidate is not invalid. The extension stops when a trade opened at the level. The row ABCD-30 ("Uzayan AB=CD") shows the step. One sentence tells the setting for eliminated candidates: A (default) = a candidate that another rule eliminated at the level also extends; B = it does not extend.
- The 1.618 line, decision 1212-A42.1 = B (Halil, 2026-12-13: "B — kapanışla düşsün"; coordinator 1213-A5). Setting on: "1,618 bölgesinin ötesinde kapanış adayı geçersiz yapar". A candidate without a trade does not drop on a wick at 1.618; it becomes invalid on a close beyond the zone at the last step (ABCD-22). Setting off: the line stays as today. The code change is the A8 step P8; E1 starts after P8 is merged and compares the text with the code.

## Plan

Frontend only. No worker change. No scan output changes, so the golden files must not change. The PRs start after the 1208-A8 PRs that change the card and the settings files are merged (P7 = PR 817 is merged on 2026-12-12; if a later A8 step opens, these PRs wait for it).

| PR | Content | Files (main) | Tests |
|---|---|---|---|
| E1 | The window. A movable window that does not block the card (no backdrop, the card stays clickable; the position is kept with a `windowId`). Two tabs, sections with anchors, open at a section. A small store: open, section, formation. The formation tab follows the selected candidate. The per-formation data (structure rules, waiting rules, exceptions, veto, settings) is one table in code that reads the rule IDs from the `*Checks.ts` lists where they are exported, and the texts from `ruleTexts.ts`. All texts in tr, en, de; each button and tab has a `hint`. | new `components/formation/FormationRulesHelpWindow.tsx`; new `lib/formation/rulesHelp.ts`; new `store/useFormationRulesHelpStore.ts`; `components/ui/modal.tsx` or `components/ui/window-move.tsx` (a modeless option, if `Modal` cannot be used without its backdrop); `components/chart-page/OneChart.tsx` (mount, like `FormationHistoryWindow`); new `i18n/messages/formationRulesHelp.ts` and `i18n/messages/index.ts`; `i18n/messages/hints.ts`; `docs/features/features.yaml` (new FRM ID) | Unit: the per-formation table has an entry for each of the 11 formations; each rule ID in it exists in `ruleTexts.ts`; the structure and waiting lists agree with `causesInvalid` on a hand-made candidate per formation. e2e: the window opens and moves; the card stays clickable; a candidate change updates the formation tab; UI-07 tooltip coverage; no visible text is a rule ID alone. |
| E2 | The entry points on the card. The header row is drawn for all 11 formations: "Kurallar nedir?" always; the chip and "Kuralları ayarla" only when the formation has a settings tab (as today). "?" on the three group headers. "Neden oluşuyor?" / "Neden geçersiz?" in the note box. The (i) legend writes "yalnızca yan kaynak" and "varsayım" in full (today "YK = …" and "V = …"). | `components/formation/FormationRulesShortcut.tsx`; `components/formation/FormationChecklist.tsx`; `i18n/messages/formation.ts`; `i18n/messages/hints.ts`; `docs/features/features.yaml` | e2e: each entry opens the correct section; Bat, Cypher, 2618 and double top or bottom show only "Kurallar nedir?"; the existing tests for the chip, the gear and "senin ayarın" stay green without change. |

Order: E1 → E2. E2 needs the store of E1.

## Kaldırılacaklar (to remove)
- The abbreviations in the (i) legend: "YK = yalnızca yan kaynak" and "V = varsayım" become the full words (tr, en, de). Nothing else is removed.

## Korunacaklar (to keep)
- Candidate buttons and the Perfect badge (`CandidateList`).
- The chip "Kural kitabından N fark" and the button "Kuralları ayarla" (`FormationRulesShortcut`).
- The score line "Zorunlu x/y (n ölçülemez) · Takviyeler" and its (i) legend (`FormationChecklist`).
- The note box and its texts (`formation.note.*`).
- The group headers and their open/close toggles; the note "✓ = tetiklenmedi".
- The row tooltip "Kural: {id}", the row marks (veto, secondary, assumption, inactive, "senin ayarın") and the gear (`RuleGear`, `RuleYours`).
- The trade block (`FormationTrade`).

## Why
- A window next to the card was chosen because the explainer teaches how to read the card; it is most useful when both are visible. A settings tab was rejected: four formations have no settings tab, and the dialog covers the card.
- Two tabs, because half of the answer to "how are required rules decided" depends on the formation.
- The explainer tells the code, because all five differences are deliberate decisions in the code (1130-A1.5, 1120-A35.1, A40.2).

## Verification
- Design only. The code references in this entry were read on `origin/main` v0.7.853 to v0.7.856.
- The rule texts in the design were compared with `ruleTexts.ts`; the structure and waiting lists with `causesInvalid` in `abcdChecks.ts`, `butChecks.ts`, `crbChecks.ts`, `cdtChecks.ts` and `f2618Checks.ts`.
- Not compared with code in this session: the timeframe and Wave lines of the notes (items 5 to 7). E1 compares each text with the code before it is written.

## Open points
- [x] E1, E2. Done: E1 = PR 821, E2 = PR 823. Coordinator 1213-A16.1: the button "Kurallar nedir?" moved from E2 to E1, else the window had no entry point.
- [x] E1: a modeless option for the movable window, if `Modal` cannot drop its backdrop. Done: `Modal` has the option `modeless` (PR 821).
- [x] E1: the 1.618 line of the D-leg table waits for 1212-A42.1. Closed: 1212-A42.1 = B (2026-12-13).
