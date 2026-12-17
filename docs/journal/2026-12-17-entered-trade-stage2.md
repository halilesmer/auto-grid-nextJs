---
date: 2026-12-17
author: Claude
type: change
status: done
features: [FRM-78]
areas: [frontend, tests]
---

# "I entered this trade", stage 2 (FRM-78)

Plan: `2026-12-16-entered-trade-mark-plan.md`, section "Stage 2". Stage 1 is in `2026-12-17-entered-trade-stage1.md`.

## What was built

- The entry card of the chart (badge and status tag in one card, 1216-A6) is clickable for the selected candidate that has a pill state. A click opens a menu at the pointer. A move of 4 px or more is still a drag. Enter and Space open it for the keyboard.
- The menu is the balloon of stage 1 (`EnteredTradeAsk`) with `source: "chart"`. One rule, one set of actions, one key. Before the entry: "Emir verdim" and "Koşulları göster". After the entry: "İşleme girdim" and "Koşulları göster". A marked candidate shows the same exits as the balloon (confirm step included). "Hayır" exists only in the card balloon.
- "Koşulları göster" closes the menu and opens the card tab "Koşullar" (`sidebar.showCard('conditions')`).
- A marked trade (`state: 'in'`): the entry line is 3 px, solid and in `var(--foreground)`; the tag shows "işlemdesiniz" (the text is set before `separateLabels`, so the card width is measured with it). The override lives only while the mark exists. The line style settings of the user are not changed.
- The tooltip of the card adds the hint of the pill state (`entered.pill.*.hint`).

- The menu stays inside the drawing area of the chart (`useEnteredCard.openAt`): its right edge is not past the overlay (before the price axis), and it moves up when there is no room below. The coordinator found in review that the first version lay over the price axis and the card panel.

## What the code showed

- After the entry, the entry line is not the level of the D arrow (`DArrowModel.level`, only before the entry) but the drawing primitive of role `entry` (`PrimView`). The override is in both places.
- The tag text `data-main` is on the group `formation-d-tag`, not on the card group.

## Tests

`e2e/mocked/formation-entered-chart.spec.ts` (`@FRM-78`, listed in `scan-heavy.ts`): menu from the card click, mark from the chart (`source: "chart"`), line width and tag text, card and chart write the same row, exits with confirm, drag opens no menu, "Koşulları göster", hit area and menu inside the window at 1440 and 2560 px. `run.sh FRM-78`: 4 passed.

## Visual check

1440×900 and 2560×1440, light and dark: menu open, thick line, tag "işlemdesiniz", exit menu. The menu stays inside the window (it can lie over the card panel).

## CI fix: TLS-01 and the version text

`tools-grid-risk.spec.ts` looked for `/7[.,]911/` on the whole page. The version label in the top bar (`app-nav-version`) read "v0.7.911" and matched the same pattern, so the strict mode of Playwright found two elements. The test broke on every PR while `main` had that version. The search now stays inside `grid-risk-page`; the number 7911 is still checked. A text search for a number can match the version text in the bar.

## Open points

- [ ] Halil checks the hit area on the live chart at 13 and 26 inch.
- [ ] Not tested in the UI: the menu before the entry ("Emir verdim") and the moved-entry menu (no fixture, as in stage 1). Both use the same actions as the balloon.
