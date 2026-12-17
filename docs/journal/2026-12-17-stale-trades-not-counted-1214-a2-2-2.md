# 1214-A2.2.2: trades that the new rule does not open are not counted

Features: FRM-55, BKT-35. Front end only: `historyView.ts`, `FormationHistoryWindow.tsx`, `FormationBacktest.tsx`, `formation.ts` (i18n). No worker change, no detection change, `RULE_VERSION` and golden unchanged.

## Problem

PR 856 decided that a trade with reward/risk below 1 is not opened (1214-A2.2.1) and raised `RULE_VERSION` of all 11 formations. The history stores each trade with the `rule_version` that found it. After a version change, the page scans the range again with the new rule. The worker updates a record with the same key only for a higher version (`_upsert_cursor` / `_upsert_trade`). A trade that the new rule no longer finds stays with its old version. The Backtest tab counted these records without a label.

Measurement on the test account: 28 of 143 records had a ratio below 1, 24 of them ended.

## Decision (Halil, 2026-12-17: "A: sayılmasın")

A record is **stale** when its `rule_version` is lower than `RULE_VERSION[form]` and its time lies in the range that the cursor with the current version scanned for the same (symbol, formation). The new rule did not open this trade.

- A stale record is in no count and no result of the Backtest tab.
- In the "Geçmiş" window it stays as a faded row (opacity 45 %, result struck through) with a grey tag "yeni kural açmıyor" (tr; en "new rule does not open"; de "neue Regel eröffnet nicht") and a hint. It is in no number of the window (`tfCounts`, `formCounts`).
- An old record outside that range (not scanned with the new rule yet) counts as before and keeps the yellow tag "eski kural sürümü". The Backtest does not become empty after each rule change.
- Open old records stay hidden (`openRows`, as before).
- No record is deleted. The data on the worker does not change.

## Measure: which time, which cursor field

Time: **`valid_at`** (close of the entry candle). `historyTrades` (history.ts) takes a trade into a scan window `(from, to]` when `shown.validAt > from` (and `validAt ≤ to`, in `collectShown`). A second path takes trades that ended in the window (`end_time > from`) with an earlier `valid_at`: the scan writes them only if they were shown, but their `valid_at` is outside the window. For these the new scan could rewrite the record or not, and the cursor does not tell which. So they are **not** stale (safe side).

Cursor range: **`(scanned_from, min(scanned_to, partial_from)]`**.
- The worker resets the cursor when the version rises (`INSERT OR REPLACE` with the first packet) and then widens it with `min(scanned_from)` and `max(complete_to)`. So `scanned_from`/`scanned_to` of a cursor with the current version is the range that the current rule scanned. A cursor with an older version is not used: its range was scanned with the old rule.
- `scanned_to` already stores `complete_to`. `partial_from` marks the start of data with missing candles; the merge can leave it below `scanned_to`. A trade in the partial part is not stale (the new scan may have missed it).
- Lower bound exclusive, upper bound inclusive, like `validAt > from` and `validAt ≤ to`.

No current cursor for (symbol, formation) means no stale record.

## Change

- `historyView.ts`: `isStaleRow(row, cursors)` and `liveRows(rows, cursors)` (pure).
- `FormationBacktest.tsx`: `allRows` = `liveRows(endedRows(...), cursors)`. The cursors of the full read are kept with the rows (`full.cursors`).
- `FormationHistoryWindow.tsx`: table rows from all ended records; counts from `liveRows`. Stale row: faded, tag with `Tooltip`, struck-through result. The yellow tag shows only for a record that is old but not stale.
- `formation.ts`: `formation.hist.stale`, `formation.hist.stale.hint` (tr, en, de, the languages of the file).
- Test fixtures: the trades of the specs that seed cursors with version 99 get `rule_version: 99`. With version 1 they would be stale and fall out of every count.

## Tests

- Lib (`formation-history-ui-lib.spec.ts`, @FRM-55): (a) old version in the range of the current cursor = stale; (b) old version outside the range or in the partial part = counted; (c) current version = counted; (d) no cursor with the current version = counted; (e) open old record stays hidden.
- E2E with the mock worker: `formation-history-ui.spec.ts` (stale row: faded, grey tag, hint, counts without it; yellow tag outside the range) and `backtest-formation.spec.ts` (@BKT-35: stale trades are not in the counts of the filters).
- Screenshots (1440 px, light and dark): see below.

![Geçmiş window, light, 1440 px](images/stale-trades-history-light.png)
![Geçmiş window, dark, 1440 px](images/stale-trades-history-dark.png)

Rows from top: Gartley (live, counted), Crab (stale), Butterfly (stale, struck-through result), Bat (old rule version outside the scanned range: yellow tag, counted). The tab "Hepsi" shows 2: only the live row and the Bat row count. The demo account name is a fixture; no account number is visible.

## Results

- `formation-history-ui-lib.spec.ts`, `formation-history-ui.spec.ts`, `backtest-formation.spec.ts`, `backtest-formation-views.spec.ts`, `formation-rules-storage.spec.ts`, `backtest-apply.spec.ts`, `backtest-backward-scan.spec.ts`: green after the fixture change.
- First run showed 16 red tests. Cause: the fixtures seeded trades with `rule_version: 1` under cursors of the current version, so the new rule marked them stale (the rule works as designed). The fixture trades now carry `rule_version: 99`; no expectation was loosened.
- `formation-rules-storage.spec.ts:132` failed once in a loaded run (3258 ms against a 3000 ms limit); it passed alone in the next run.
