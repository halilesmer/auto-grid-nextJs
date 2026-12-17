---
date: 2026-12-17
author: Claude
type: change
status: done
features: [FRM-77]
areas: [frontend, worker, tests]
---

# "I entered this trade", stage 1 (FRM-77)

Plan: `2026-12-16-entered-trade-mark-plan.md`. This entry records what stage 1 built and what the code showed.

## What was built

- Worker: `data/entered_trades.sqlite`, routes `/me/entered-trades` (list, put, fill, order-price, status, exit, unfill, delete, clear). The user comes from the `Principal` (`safe_user_id`), never from the path.
- Card: the pill of the selected candidate is its own button and opens the balloon (order question before the entry, trade question after, exits, moved entry). The tab "Girdiklerim" lists all marks. The History window has a filter "Girdiklerim" (`scope=all`).
- Status of open manual trades: the browser rechecks them with `recheck()` when the tab opens and at each M15 slot, and writes the status to the worker. The worker accepts a status only forward.

## Decisions taken while building

1. **`run` travels with the status.** The map `runOf(status)` is lost when the scan result is copied out of the web worker. `scanRun.ts` now copies the `TradeRun` into `status.run` (new optional field of `TradeStatus`). The mark needs it for `recheck()`. A hit without `run` (old memory copy) cannot be marked as a trade.
2. **Trade key.** `form|tf|symbol|side|status.entryTime|entry`, the same string as `toRecord()` (the lib test compares both).
3. **Order key.** `form|tf|symbol|side|<all points except the last point of the form>`. The last point (`FINAL_POINT`) can be missing before the entry and can move after it. The price is not in the key. The fill rule also needs entry = order price.
4. **Fill only from today's search.** A past view (`?at=`) does not fill orders.
5. **"Eski yerde kalsın"** is stored at the worker (field `kept_price` of the mark, route `/keep-price`). A new order price (`/order-price`) clears it. Another device sees the same answer.
6. **Pips.** Only 3 and 5 digits give a pip (pip = 10 points), as in `FormationTrade`. For other digits (for example 2 digits) the mark stores no `result_pips` and the display shows a price difference (`formation.trade.away.price`), never "pip".
7. **Exit uses the current M15 price** of the search (`scan.running`). Without a price the exit button is disabled.

## Open points of the plan (checked)

- *A symbol name that differs at another broker gives no status.* True by design: `recheck` needs the candles of the selected account. A product the account does not know fails quietly and its mark stays as it was written.
- *An order mark on a product that no scan covers (not on the chart, not a favorite, alarm off).* The fill is detected when the chart search or the favorites search of that product runs (`FormationScanRunner` calls `fillFromHits` with the full hits; the favorites store alone is not enough, because it keeps no entry time). A product that no search covers waits until the user opens it. The fill time is correct, because it comes from the entry candle. No new UI was added.
- Not done in stage 1: marking from the chart label (stage 2), MT5 positions and the match (stage 3).

## Tests

- `worker_python/tests/api/test_entered_trades.py` (api).
- `frontend_nextjs/e2e/mocked/formation-entered-lib.spec.ts` and `formation-entered.spec.ts` (e2e).
- The old test of `candidate-item` now reads `aria-pressed` on the new select button (`candidate-select`), because the candidate is a group with two buttons now.

## Review fixes after the first push

- The row in "Girdiklerim" shows the state and the distance to the nearest level (`rowDistanceOf`): open trade = nearer of stop and TP1; after TP1 the text "stop at breakeven" plus the nearer of entry (as stop) and TP2; order = distance to the entry. Pip at 3 or 5 digits, else a price difference. The price is known only for the product of the chart; other rows show the state only.
- The balloon opens inside the card panel: its right edge does not pass the panel (`useEnteredCard.open`). UI test: balloon right edge <= panel right edge.

## Not verified in the UI

- The balloon "Bu girişe emir verdiniz mi?" (click the pill of a candidate that is valid before the entry) and the balloon "Emrinizi taşıdınız mı?" with three buttons have no UI test. A harmonic formation cannot be valid before its entry (the entry is the touch of the D level), and no fixture with a non-harmonic formation valid before the entry exists. Both paths are covered by the lib test (`pillOf`, `movedOf`) and by the store actions. The UI tests seed an order mark instead.
- The same mark in two browser profiles needs a worker on the VPS with this code. Not done.

## Visual check

Card with 5 tabs at 288 px, light and dark: the tab bar overflowed by 7 px ("Girdiklerim" was clipped). Tab padding went from `px-2` to `px-1.5`; the bar no longer scrolls. Balloons and the list were looked at in both themes. Target screens are 13–26 inch; phones are not measured.
