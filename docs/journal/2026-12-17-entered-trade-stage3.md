---
date: 2026-12-17
author: Claude
type: change
status: open
features: [FRM-79]
areas: [worker, frontend, tests]
---

# "I entered this trade", stage 3 (FRM-79)

Plan: `2026-12-16-entered-trade-mark-plan.md`, section "Stage 3". Stages 1 and 2: `2026-12-17-entered-trade-stage1.md`, `2026-12-17-entered-trade-stage2.md`.

## What was built

**Worker (read only).**

- `manual_positions.py` and the reader job `account_snapshot` in the new lane `account` of `mt5_reader.py`. The job connects in data query mode and reads manual positions, pending orders and closed manual positions. Robot magic 200000–200999 does not count. The API process connection (`_MT5_LOCK`) and the WebSocket stream do not change. The lane does not wait for a busy reader: the account is skipped.
- `GET /me/positions`: one job per account of the user (admin key: accounts with an empty `owner`). Cache 15 s per account. The answer holds the account name, never login, server or password. A busy account, a time out or a read error gives `ok: false` and a short code (`busy`, `timeout`, `unavailable`, `config`).
- `POST` and `DELETE /me/entered-trades/links`: one ticket has at most one link. A foreign account or a ticket that the last read did not show gives 404. "Yanlış eşleşme" keeps a row "no formation, declined", so the automatic match does not link the ticket again.
- `entered_trades.sqlite` has three new tables: `links`, `deal_cursors`, and `closed_positions`. The last one is not in the plan. It keeps closed positions for 30 days, so a page that was closed at the time still sees them.
- Deals cursor (1216-A9.7.1): it moves forward only. The first read does not read backward. Later reads start 24 hours before the cursor, because the broker clock and UTC differ and a close must not fall out. A ticket is stored once. On the first read, the positions that closed in that window are stored hidden, so the overlap does not bring old closes back.

**Browser.**

- `mt5Match.ts` has the rules of 1216-A9.5 as pure functions. Match: same symbol, same side, position opened after the candidate became valid, open price nearer to the entry than ratio × stop distance. Orders bind only to candidates that are not entered. One candidate: link without a question. More than one: the card asks, unless one has a manual mark. None: row without formation. "Hayır" blocks the automatic link of that candidate.
- `useEnteredMt5Store` keeps the answer, the links and the scan results that the chart scan and the favorites scan offer. `reconcile()` links, moves a link from the order key to the trade key at the fill, ends a linked mark when its position closes, and removes an MT5 order mark when the order is gone.
- A trade that is linked to an open position stays open when the formation hits stop or target (the status write skips the ended status). It ends when the position closes, with the MT5 result in money.
- Card: MT5 row (lots, profit, account name), pills "emir · MT5" and "işlemdesiniz · MT5", block "Bu pozisyon hangi formasyonun?", "Yanlış eşleşme". List: source chip "MT5" or "MT5 · elle bağlandı", account name, rows without formation with "Formasyona bağla", closed positions without formation (the last five), gear. Window "Formasyona bağla". Settings section "Girdiklerim" (key `entered_match`, 0.25 / 0.5 / 0.75 / 1, saved at once).

## Decisions I made (not in the plan)

- "Valid after" (`validFrom`): for an entered candidate, the start of the entry candle (a limit order fills inside that candle). For a candidate that is not entered, the time of its last anchor point. The plan says `valid_at`, which is the close of the entry candle and would reject every limit order that filled in the entry candle.
- Mark source `mt5` (worker model and TS type). A mark that an MT5 link created goes away with "Yanlış eşleşme". A manual mark stays.
- A position that matches a candidate that is not entered yet links to the order key. `fill` moves the link with the mark.
- The pending choice is a block in the card tab "Koşullar" and not a balloon on the pill, because the position has no pill.

## Tests

`worker_python/tests/unit/test_manual_positions.py`, `test_mt5_reader_account.py`, `tests/api/test_entered_positions.py`. `e2e/mocked/formation-entered-match-lib.spec.ts` and `formation-entered-mt5.spec.ts` (in `scan-heavy.ts`). Live: `e2e/live/entered-positions.spec.ts` (read only).

## Security review (`/security-review`, `hooks/RULES.md` §9)

No exploitable finding with high confidence. Checked: account access (user: own accounts; admin key: accounts with an empty owner; foreign account or ticket gives 404), the answer and the logs (no login, server, password or account number), read only (the job calls only `account_info`, `positions_get`, `orders_get`, `history_deals_get`, `symbols_get`, `symbol_info_tick`), SQL parameters, input bounds.

Fixed in the same PR (defense in depth and correctness):

- The snapshot cache keeps the identity of the account (owner, login, server) and compares it on each read. If an account is renamed, or deleted and created again with the same id for another owner, the old answer goes to nobody, and a link cannot use a ticket of the old answer.
- One reader per account (`mt5_reader.run(..., key=account_id)`). A hung terminal keeps only the reader of its own account busy; the other accounts answer at once. The process and log name hold a hash of the key, not the account id.
- A ticket above the SQLite range (2^63 − 1) gives 422, not 500. An `owner` that is not text does not give 500.

## Open points

- [ ] Live read on DEMO account A after the VPS has the worker (a manual position shows by account name; the stream did not change account).
- [ ] The overlap of 24 hours is a bound, not a measurement.
- [ ] The notice work (background read, 1216-A9.7.2) can call `account_snapshot` again as it is.
- [ ] Not tested in the UI: the block "Bu pozisyon hangi formasyonun?" (the lib test covers the rule; the fixture has one candidate).
