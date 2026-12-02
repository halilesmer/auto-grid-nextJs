---
date: 2026-12-02
author: Claude
type: change
status: done
pr: [717]
features: [UI-32, UI-21]
areas: [frontend]
---

# Movable windows (Pencereler 1201-A2)

## Request
Halil, 2026-12-01: every window must move to any place on the screen. The chart settings window (768 px, centered) covered the last candles and the formation. He approved the design (artifact, version 2) and changed three decisions: A2.3 (grab at any empty spot, not only the title), A2.5 (only the title must stay on screen), A2.10 (every "reset to default" asks first).

## What changed
- `Modal` and the native `<dialog>` of the account form use one hook, `useMovableWindow` (`ui/window-move.tsx`). The position is the CSS `translate` of the window, so the open animation (`transform`) is not touched. Focus trap, `openStack`, Escape, `claimEscape` and focus return are unchanged.
- Rules in the pure function `clampOffset` (`lib/windowPosition.ts`): the top edge never leaves the screen; the title row stays fully visible at the bottom; at least 140 px stay visible at the sides. A question window (`kind="question"`) stays fully on screen.
- The position is stored per window ID (not the title text) in `localStorage` key `grid-robot-window-positions`, as an offset from the screen center. It is not written to the worker. 18 windows have an ID.
- A drag starts at any element without an action. It does not start at a button, link, input, textarea, select, slider, scrollbar, `contenteditable`, `data-selectable` or `data-no-drag`. Less than 4 px is a click. After a drag the next click is dropped. Below 640 px width nothing moves.
- The grip (six dots) sits at the left of the title (`WindowGrip`). Arrow keys move 16 px (64 px with Shift), Home centers. A double click on the title row centers the window and deletes the stored position. `chrome={false}` windows (Fib settings, media preview) put `WindowGrip` and `data-window-header` in their own header.
- A question (`ConfirmModal`, save and overwrite template) opens at the center of the window that opened it (`windowEls` registry next to `openStack`). It does not store a position.
- The backdrop closes the window only when `pointerdown` and `click` both happened on the backdrop (A2.8).
- The backdrop stays transparent (UI-21). Not changed.

## A2.10: every reset asks first
New hook `useResetConfirm` (`ResetConfirm.tsx`) uses the existing `ConfirmModal`: title "Varsayılana dönülsün mü?", buttons "Vazgeç" and "Varsayılana dön" (primary). The info line says "Tamam ile kaydedilir, İptal ile geri alınır." (change waits for OK or Cancel of the window) or "Bu işlem hemen uygulanır.". A context menu closes first, then the question opens.

| Control | Key | Info line |
|---|---|---|
| Chart settings, template menu | `cw.reset` | later |
| Chart settings, toolbar | `cw.tbReset` | now |
| Toolbar group menu (found by grep) | `cw.tbReset`, `dock-reset` | now |
| Formation line menu | `formation.line.reset` | now |
| Entry mark menu (D arrow PR) | `formation.entry.reset.mark` | now |
| Line table, one row and all rows | `formation.line.table.reset`, `…resetAll` | later |
| Entry and D arrow block | `formation.entry.reset` | later |
| Trend line menu | `trendLine.reset` | now |
| Trend settings panel | `cw.trend.reset` | later, or now without confirm mode |
| Indicator settings | `ind.reset` | later |
| Fib settings, template menu | `fib.applyDefaults` | later |
| "Orijinal ayarlara dön" in Fib settings, floating bar, drawing context menu (found by grep) | `fib.presetReset` | now |
| Floating bar, defaults button (found by grep) | `fib.applyDefaults` | now |

"Save as default" (`ind.saveDefault`) does not ask. Out of scope: "Hesaptakine dön" in `GridRiskView` (`tools.reset`). It returns a value to the value read from the account, not to a default, and it deletes no stored setting.

## Evidence
Red first, on `origin/main` (temporary worktree, only the spec, the new i18n keys and the catalog added), `movable-windows.spec.ts`: 6 of 7 failed.

| Test | Fails on main with |
|---|---|
| Drag from empty spot moves the window | window did not move (error 120 px) |
| Position stays after reload | window did not move (error 150 px) |
| Title stays on screen (140 px) | no `data-window-header`, no drag |
| Double click centers, arrow keys, Home | grip button "Pencereyi taşı" not found |
| Question opens at the opener, fully on screen | question never opens (no reset question) |
| Toolbar reset asks first | question never opens |
| Drag released outside does not close | **passes on main** (a click after a drag goes to the common parent, so the old code did not close either); the test guards a regression |

The first run of `movable-windows-lib.spec.ts` on main fails because `windowPosition.ts` does not exist; that is not behavior evidence.

Green on the branch: `movable-windows.spec.ts` 7 of 7 and `movable-windows-lib.spec.ts` 4 of 4.

Defects found while the test was written:
- Four first-run failures were test errors: measuring the box during the open animation (scale 0.97 to 1), a test button that opened the indicator window, and a wrong box for the title check.
- One real defect (coordinator review): the first `clampOffset` moved the top edge out of the screen by the header offset (-25 px). The approved design keeps the top edge on screen; fixed to `minY = -baseTop` and covered in the test and in `movable-windows-lib.spec.ts`.

Existing tests that press a reset button now confirm the question (deliberate change; 15 places in 10 files): `chart-indicator-dialog`, `chart-trend-menu`, `chart-workspace` (2), `formation-line-menu`, `trend-templates`, `analysis-trend` (2), `chart-floating-bar-templates`, `chart-fib-settings` (3), `chart-toolbar-groups` (2), `chart-dock`. Helper: `e2e/fixtures/reset.ts`.

## Review findings (reviewer subagent), fixed
- A double click or a drag that came from a question or a nested `Modal` (React events pass through portals and the native `<dialog>`) moved or centered the parent window. A window now acts only when the nearest `dialog` / `[role=dialog]` of the target is itself; a press outside its rectangle (the `::backdrop` of the native dialog) does not drag.
- The title bottom limit now adds `scrollTop` (a scrolled window could be pushed below the screen).
- A drag released inside an `<iframe>` (PDF preview) ends when `pointermove` reports no button.
- `translate` is `none` at zero offset (a non-`none` `translate` makes a `position: fixed` child, such as a `Modal` inside the `<dialog>`, relative to the dialog).
- The layout effect no longer runs on every render (deps `[active, …]`; `ResizeObserver` and `resize` cover size changes).
- `center()` does nothing below 640 px; a double click on the grip centers too; the app settings window (`chrome={false}`) has its own grip and `data-window-header`; the media note, the indicator formula and the issued key are `data-selectable`; the preview image is not natively draggable.
- Known limit: a question opened from the account form (native `<dialog>`, not in `openStack`) opens at the screen center, not at the center of the moved dialog.

## Images
Chart settings moved to the right edge, the question over it, at 1440 and 1920 px, light and dark; Fib settings (own title) moved to the left edge. The mock account has no number.

![1440 light](images/2026-12-02-movable-windows-settings-question-1440-light.png)
![1440 dark](images/2026-12-02-movable-windows-settings-question-1440-dark.png)
![1920 light](images/2026-12-02-movable-windows-settings-question-1920-light.png)
![1920 dark](images/2026-12-02-movable-windows-settings-question-1920-dark.png)
![Fib 1440 light](images/2026-12-02-movable-windows-fib-1440-light.png)
![Fib 1920 dark](images/2026-12-02-movable-windows-fib-1920-dark.png)
