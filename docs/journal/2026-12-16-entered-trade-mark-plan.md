---
date: 2026-12-16
author: Claude
type: plan
status: done
pr: [868, 871, 873, 875]
features: [FRM-77, FRM-78, FRM-79]
areas: [frontend, worker, tests]
---

# Plan: "I entered this trade" mark and list

## Request

The project owner wants two items on the chart page (1216-A9):

1. Mark a formation candidate as "I gave an order" or "I entered this trade".
2. See all the products with a marked order or trade in one list.

The design is approved. The plan is approved (project owner, 2026-12-17). It has three stages; each stage is one PR.

Design canvas: `https://claude.ai/artifact/SKLm2kBFgReqxhujT2hRx6`.

| Stage | Approved design pages |
|---|---|
| 1 (FRM-77) | B1 (part 1 "Kartta soru balonu", part 2 "Kartta", part 4 list), E1 (two balloons, moved entry), A912 option A (exit balloon), A93 option C (section "Biten") |
| 2 (FRM-78) | B1 (part 1 "Grafikte giriş etiketi", part 2 "Grafikte"), A912 option A (same exits as the card) |
| 3 (FRM-79) | B1 (part 1 "MT5'ten kendiliğinden", table 3, MT5 rows of the list), A97 option C (pending MT5 order on the card), A98 option C, A914 option A, A910 option B (settings section, field 1216-A9.10.1, window 1216-A9.10.2) |

Do not use the pages O1 to O5, E0, E2 to E4 and A911 as a design: they show options that were not selected.

## Decisions

| Code | Decision | By | Date |
|---|---|---|---|
| 1216-A9.1 | Proposal 1 (balloon on the card), proposal 4 (mark from the entry label on the chart) and proposal 5 (MT5 match) together. | project owner | 2026-12-16 |
| 1216-A9.4 | The combined design B1. | project owner | 2026-12-16 |
| 1216-A9.5 | MT5 match rules, B1 table 3 (see below). | project owner | 2026-12-16 |
| 1216-A9.6 | No strip above the chart. The list is only in the card, in a new tab "Girdiklerim". The tab starts with "Bütün ürünler". The counter counts open trades. A click on a row moves the card and the chart to that product. | project owner | 2026-12-16 |
| 1216-A9.2 = B | The worker keeps the marks. A mark belongs to the user (`Principal`), not to an account. The list is the same on each device and for each selected account. An MT5 row shows the account name, not the account number. | project owner | 2026-12-16 |
| 1216-A9.3 = C | An ended trade moves to the section "Biten" and shows its result. "Temizle" removes it from the list only. The trade stays in the "Girdiklerim" filter of the history window. | project owner | 2026-12-16 |
| 1216-A9.11.1 = E1 | Two balloons. Before the entry: "Bu girişe emir verdiniz mi?". After the entry: "Bu işleme girdiniz mi?". When the price reaches the entry, an order mark becomes "işlemdesiniz" without a question. The list gets a section "Bekleyen emirler". If the entry moves before the fill, the card asks "Giriş X → Y oldu. Emrinizi taşıdınız mı?" (Taşıdım / Eski yerde kalsın / İptal ettim). | project owner | 2026-12-16 |
| 1216-A9.12 = A | A click on a marked pill opens the exit balloon. Order: "Emri iptal ettim". Manual trade: "İşlemden çıktım" and "Yanlış işaretledim". Trade from a filled order: "İşlemden çıktım" and "Emrim dolmadı". The balloon shows the current result. A button that deletes without a trace needs a second (confirm) step. | project owner | 2026-12-16 |
| 1216-A9.14 = A | For the admin key, "my accounts" are the accounts with an empty `owner`. An account of another user is not in the list of the admin. | project owner | 2026-12-17 |
| 1216-A9.7 = C | The match runs in the browser (the scan runs only in the browser). In stage 3 the worker reads MT5 only on request (about each 30 s while the page is open). | project owner | 2026-12-17 |
| 1216-A9.7.1 | The worker also gives the manual positions that closed since the last read, from the MT5 deals. A position that opened and closed while no page was open thus goes to "Biten". | project owner | 2026-12-17 |
| 1216-A9.7.2 | A background read while no page is open comes with the notice work, not in stage 3. Write the read code so that the notice work can use it again. | project owner | 2026-12-17 |
| 1216-A9.8 = C | The worker reads positions, orders and deals in a separate reader process: a new job in `JOBS` and its own lane in `LANES` of `mt5_reader.py`. The single MT5 connection of the API process (`_MT5_LOCK`, account change with shutdown and initialize) and the live WebSocket stream do not change. A read that times out skips that account. | project owner | 2026-12-17 |
| 1216-A9.9 = A | SQLite `data/entered_trades.sqlite`, rows per user. | project owner | 2026-12-17 |
| 1216-A9.10 = B | The ratio (default 0.5) is in a new personal settings section "Girdiklerim": the fifth section of the group `personal` in `SettingsDialog.tsx`, badge `user`, own key `entered_match`. The key is not in `formation_rules` and not in `rulesFingerprint()`. A choice saves at once. A gear in the tab "Girdiklerim" opens this section and flashes the field (pattern of `useSettingsDialogStore.showRules` and `data-setting`). | project owner | 2026-12-17 |
| 1216-A9.10.1 | The field: four choice buttons 0.25 / 0.5 / 0.75 / 1 (as the choices in the formation rules), no "Kural kitabı" tag. After a change, only positions without a link match with the new ratio. | project owner | 2026-12-17 |
| 1216-A9.10.2 | Window "Formasyona bağla": candidates with the same symbol and side, nearest entry first. Each candidate shows its reason tag ("eşik dışında", "pozisyondan sonra geçerli oldu", "Hayır demiştin"); a tag does not block the choice. The ratio is not a limit for a manual link. Buttons "Bağla" and "Formasyonsuz kalsın". Footer "Kendiliğinden bağlama eşiği: 0,5 · Değiştir". An empty text when the symbol is not scanned (not a favorite, alarm off). | project owner | 2026-12-17 |
| 1216-A9.13 = A | The "Girdiklerim" filter of the history window shows the marks themselves (`scope=all`), not the account history rows with a mark key. | project owner | 2026-12-17 |

1216-A9.5, MT5 match rules (B1 table 3, with 1216-A9.11):

| Event | Result |
|---|---|
| Position in MT5, one matching candidate | Link without a question ("işlemdesiniz · MT5"). Lot and profit come from MT5. |
| Position in MT5, more than one matching candidate | The card asks "Bu pozisyon hangi formasyonun?". If one candidate has a manual mark, link to it without a question. |
| Position in MT5, no matching candidate | A row without a formation, with the button "Formasyona bağla". |
| Manual mark first, matching position later | The mark gets the link. The mark time stays. Lot and profit are added. |
| Manual mark, no position in MT5 | The manual mark stays. The status comes from the formation. |
| The user answered "Hayır" for this candidate | Do not link the position to it. The position gets a row without a formation. |
| The position closed in MT5 | The row moves to "Biten". The result is the real MT5 profit. A linked trade stays open until the position closes, also after a formation stop or target. |
| Manual pending order in MT5 (1216-A9.11) | Same rules: "emir · MT5". When it fills: "işlemdesiniz · MT5". When it is cancelled: the mark goes away. |

- A matching candidate has the same symbol and the same side. The position opened after the formation became valid (`valid_at`). The open price is nearer to the entry than the ratio × the stop distance. The ratio is the setting of 1216-A9.10.
- Accounts: accounts on the worker that belong to the user; for the admin key, accounts with an empty `owner` (1216-A9.14). Robot grid positions and orders (magic 200000–200999) do not count. The worker only reads MT5. It does not open, change or close orders.

1216-A9.3, end rules:

| Mark | Ends when | Result |
|---|---|---|
| Manual trade | The formation hits its stop, the breakeven stop or its last target | pips |
| Linked to MT5 | The position closes in MT5 | money (account currency) |
| Any trade | TP1 or TP2 is taken | not ended, the trade stays open |
| Any trade | "İşlemden çıktım" | ended at the current price |
| Manual trade | "Yanlış işaretledim" (after confirm) | deleted, no trace |
| Order | "Emri iptal ettim" (after confirm) | deleted, no trace |
| Trade from a filled order | "Emrim dolmadı" | the fill is undone and the mark is deleted |

Balloons: only a click on the pill of the selected, valid, not ended candidate opens a balloon. On a candidate that is not selected, the first click only selects it (as today). The pill hint: "İşleme girdiyseniz tıklayın." Trade identity: formation · timeframe · symbol · side · entry time · entry price.

## Comparison: live code and design

### To remove

None. The design removes nothing (closed list).

### To keep (live, not shown in the prototype)

| Item | Where |
|---|---|
| Perfect AB=CD, extended AB=CD and veto badges on the candidate button | `CandidateList.tsx` |
| The ended pill ("bitti · sonuç") instead of the verdict pill | `CandidateList.tsx` (`EndedPill`) |
| The candidate tooltip (formation, timeframe, badge hints) | `CandidateList.tsx` |
| The tab "Favoriler" (below lg it is a card tab) and the open or closed state of each panel | `useFormationSidebar.ts`, `ChartCard.tsx` |
| The formation strip per product, the chart card and the favorite row of FRM-76 (PR 866, 867) | `ChartCard.tsx`, `FavoritesSidebar.tsx` |
| The full trade block: veto row, early entry, stop reason, CRV, outcomes, re-entry, C leg | `FormationTrade.tsx` |
| The rules shortcut and the checklist below the trade block | `FormationConditions.tsx` |
| The badge and entry tag in one card (1216-A6, PR 861) | `FormationLayer.tsx`, `labelFit.ts`, `dArrow.ts` |
| History window: set picker, timeframe and formation filters, old-rule note, partial symbols | `FormationHistoryWindow.tsx` |
| The account history (per account, per settings set) and its scan | `formation_history.py`, `useFormationHistorySync.ts` |
| The four personal settings sections, "Uygula ve yeniden tara" and "Kural kitabına dön" of the formation rules | `SettingsDialog.tsx`, `FormationRulesSection.tsx` |

### Prototype parts and the live components

| Prototype | Live component |
|---|---|
| Candidate chip "↑ Alış · geçerli" | `CandidateList` button with `VerdictPill` |
| Balloons "Bu girişe emir verdiniz mi?", "Bu işleme girdiniz mi?", exit balloon, "Giriş X → Y oldu" | new popover at the pill (`EnteredTradeAsk.tsx`) |
| Card tabs "… · Girdiklerim" | `ChartCard.tsx` through `FloatingCard` tabs |
| Line "Elle işaretlendi, 14:32", "Emriniz 14:05'te doldu" and the MT5 row | new rows in `FormationConditions.tsx`, above `FormationTrade` |
| "Kurallar nedir? · Kuralları ayarla" | `FormationRulesShortcut` (no change) |
| Entry label on the chart | the badge and tag card of `FormationLayer.tsx` (stage 2) |
| History window, filter "Girdiklerim" | `FormationHistoryWindow.tsx` filter row |
| Settings section "Girdiklerim" | a new section in `SettingsDialog.tsx` (stage 3) |
| Window "Formasyona bağla" | a new window (`EnteredBindWindow.tsx`, stage 3) |

### Where the data comes from

| Data | Source today | Source after the plan |
|---|---|---|
| Candidate, verdict, trade levels | `useFormationScan` (chart symbol) and the favorites scan | same |
| Trade identity | `tradeKey()` in `shownTrade.ts` + `toRecord()` in `history.ts`: `form|tf|symbol|side|entryTime|entry` | same key for a trade mark |
| Identity before the entry | `pointsKey()` in `shownTrade.ts` | order key `form|tf|symbol|side|<pointsKey>` |
| Status of a trade after the entry | `recheck(rec, bars)` in `history.ts` from `run` and candles | same function, for each open manual trade |
| Current price | `/market/{account_id}/quotes` (FRM-29) | same |
| Marks | none | worker, per user (stage 1) |
| Manual MT5 positions, orders, closed deals | none (`grid_metrics.py` lists robot positions only) | worker reader job (stage 3) |

## Architecture findings (from the code)

1. `recheck()` calculates the status of a trade again from its stored `run` and the candles, without a scan. A mark that stores a copy of the trade (the `HistoryTradeModel` fields) thus gets its status for any symbol and at any later time. A closed browser only delays the status; the end time stays correct.
2. A trade key exists only after the entry. `enteredTrade()` and `tradeKey()` return `null` before `entryIdx` exists. Thus an order mark uses the points key and moves to the trade key at the fill (1216-A9.11.1).
3. The scan runs in the browser only. The worker has no scan engine.
4. The API process has one MT5 connection. It changes the account with shutdown and initialize under `_MT5_LOCK`. The live stream reads the account that is connected at that time. The reader processes of `mt5_reader.py` have their own connections (1216-A9.8).
5. The bot metrics file (`met_<id>.json`) lists only robot positions. It exists only while the bot runs.
6. `user_prefs.py` limits a value to 8 KB and a file to 128 KB. This is enough for `entered_match`, not for the marks.
7. The project has three languages: tr, en, de (`LOCALES` in `src/i18n/config.ts`).

## Stage 1 (PR 1, FRM-77): balloons, tab "Girdiklerim", marks on the worker

Model: Sonnet / medium. Design: B1, E1, A912 option A, A93 option C.

**Changes:**

- Worker: SQLite store `data/entered_trades.sqlite` and the routes `/me/entered-trades`. The key of a row is (`user_id`, `key`). The user comes from the `Principal`, never from the path.
- Card, before the entry: the pill of the selected, valid candidate opens "Bu girişe emir verdiniz mi?". "Evet, emir verdim" writes an order mark (key `form|tf|symbol|side|<pointsKey>`, order price = the entry). The pill shows "emir verildi · <price>" with a dashed border.
- Card, after the entry: the pill opens "Bu işleme girdiniz mi?". "Evet, girdim" writes a trade mark (trade key). "Hayır" writes a declined mark.
- Fill: when the scan shows the entered trade of an order mark (same points key, entry = order price), the browser moves the mark to the trade key, keeps the mark time and writes the fill time ("Emriniz 14:05'te doldu (kendiliğinden)").
- Moved entry: when the entry of an order mark changes before the fill, the card shows "Giriş X → Y oldu. Emrinizi taşıdınız mı?". "Taşıdım" sets the order price to Y. "Eski yerde kalsın" keeps X (the mark fills only at X). "İptal ettim" deletes the mark.
- Exit balloon (1216-A9.12 = A): a click on a marked pill opens the exits of its state and the current result (price and pips). "Yanlış işaretledim" and "Emri iptal ettim" ask for a confirm step.
- A marked candidate that is no longer valid keeps its mark and shows a warning.
- Tab "Girdiklerim": counter of open trades, header "Bütün ürünler · N emir, N açık, N bitti", sections "Bekleyen emirler", open trades, "Biten" with "Temizle". A row click sets symbol, timeframe and formation (`setSymbol`, then `setView`) and selects the candidate.
- Status: the browser rechecks each open manual trade with `recheck()` at each M15 scan slot and when the tab opens, and writes the new status to the worker. The status goes only forward (open → TP1 → TP2 → ended).
- History window: filter chip "Girdiklerim", source = the marks (`scope=all`).

**Do not touch:** `FormationLayer.tsx`, `labelFit.ts`, `dArrow.ts`, `drawingLayout.ts`, `i18n/messages/entryLine.ts`; `formation_history.py`, `formation_history_db.py` and `HistoryTradeModel` (reuse the model, do not change it); `setKeyOf()` and `rulesFingerprint()`; MT5 code; rule files.

**Files:**

| File | Change |
|---|---|
| `worker_python/src/utils/entered_trades_db.py` | new: schema, upsert, order → trade move, forward-only status, delete, clear, retention 2 years |
| `worker_python/src/utils/paths.py` | `get_entered_trades_db_path()` |
| `worker_python/src/api/entered_trades.py` | new routes (table below) |
| `worker_python/src/api/models.py` | new models (table below) |
| `worker_python/main.py` | include the router |
| `frontend_nextjs/src/services/enteredTradesApi.ts` | new API client |
| `frontend_nextjs/src/store/useEnteredTradesStore.ts` | new store (marks by key, load state) |
| `frontend_nextjs/src/lib/formation/enteredTrade.ts` | new pure functions: order key and trade key of a hit, fill and moved-entry rules, pips of a result, list sections, counters, "which balloon" rule |
| `frontend_nextjs/src/hooks/useEnteredTradesSync.ts` | new: load, fill check, recheck of open manual trades, status write |
| `frontend_nextjs/src/hooks/useFormationSidebar.ts` | `CardTab` gets `'entered'`; `isCardTab` and `CARD_TABS` |
| `frontend_nextjs/src/components/chart-page/ChartCard.tsx` | new tab with counter |
| `frontend_nextjs/src/components/formation/EnteredTradesTab.tsx` | new list |
| `frontend_nextjs/src/components/formation/EnteredTradeAsk.tsx` | new balloons (order, trade, exit, moved entry, confirm step) |
| `frontend_nextjs/src/components/formation/CandidateList.tsx` | pill as its own button on the selected candidate (no button in a button); pills "emir verildi", "işlemdesiniz", "giriş değişti" |
| `frontend_nextjs/src/components/formation/FormationConditions.tsx` | mark line and warning above `FormationTrade` |
| `frontend_nextjs/src/components/formation/FormationHistoryWindow.tsx`, `src/lib/formation/historyView.ts` | filter "Girdiklerim" |
| `frontend_nextjs/src/components/chart-page/OneChart.tsx` | wiring: tab content, row click |
| `frontend_nextjs/src/i18n/messages/entered.ts` (+ `messages/index.ts`) | new texts, tr/en/de |
| `frontend_nextjs/e2e/fixtures/mock-worker.ts` | mock of the new routes |
| `docs/features/features.yaml`, `docs/features/FEATURES.md` | FRM-77 |

**Worker routes (all with `get_principal`; the user id goes through `safe_user_id`):**

| Route | Body / answer | Purpose |
|---|---|---|
| `GET /me/entered-trades?scope=list\|all` | `{marks: EnteredTrade[]}` | `list`: not cleared; `all`: also cleared (history filter) |
| `POST /me/entered-trades` | `EnteredTradeModel` | order mark, trade mark or declined mark; upsert by key |
| `POST /me/entered-trades/fill` | `EnteredFillModel` | move an order mark to its trade key (atomic) |
| `POST /me/entered-trades/order-price` | `{key, price}` | "Taşıdım": new order price |
| `POST /me/entered-trades/status` | `{items: EnteredStatusModel[]}` (max. 500) | forward-only status from the recheck |
| `POST /me/entered-trades/exit` | `EnteredExitModel` | "İşlemden çıktım": end at a price and time |
| `POST /me/entered-trades/unfill` | `{key}` | "Emrim dolmadı": delete the mark that came from a fill |
| `DELETE /me/entered-trades?key=…` | — | "Yanlış işaretledim", "Emri iptal ettim", "İptal ettim": delete, no trace |
| `POST /me/entered-trades/clear` | — | "Temizle": set `cleared` on all ended rows |

**Pydantic models (`models.py`):**

| Model | Fields |
|---|---|
| `EnteredTradeModel` | `kind: Literal["order", "trade"]`, `state: Literal["entered", "declined"]`, `source: Literal["card", "chart"]`, `marked_at: int`; for `order`: `order_key`, `symbol`, `form`, `tf`, `side`, `order_price`; for `trade`: `trade: HistoryTradeModel` |
| `EnteredFillModel` | `order_key`, `trade: HistoryTradeModel`, `filled_at: int` |
| `EnteredStatusModel` | `key`, `status`, `big_open`, `reentry_open`, `end_time`, `stop_by`, `result_r`, `result_pips: float \| None`, `checked_to` |
| `EnteredExitModel` | `key`, `price: float` (no inf/NaN), `time: int`, `result_pips: float` |

Limits: max. 2000 rows per user (cleared rows included); key max. 300 characters (as in `HistoryTradeModel`); answer 413 above the limit.

**i18n keys (new file `entered.ts`, tr/en/de; each button has a `hint`):**

| Key | tr |
|---|---|
| `entered.pill.ask.hint` | İşleme girdiyseniz tıklayın. |
| `entered.pill.order` / `.hint` | emir verildi · {price} / Bu girişe emir verdiniz. Tıklayınca emri iptal edebilirsiniz. |
| `entered.pill.in` / `.hint` | işlemdesiniz / Bu işleme girdiniz. Tıklayınca işlemden çıkabilirsiniz. |
| `entered.pill.moved` | giriş değişti |
| `entered.askOrder.title` | Bu girişe emir verdiniz mi? |
| `entered.askOrder.yes` / `.hint` | Evet, emir verdim / Emri Girdiklerim'in Bekleyen emirler bölümüne ekler; fiyat girişe gelince işlem sayılır. |
| `entered.ask.title` | Bu işleme girdiniz mi? |
| `entered.ask.yes` / `.hint` | Evet, girdim / İşlemi Girdiklerim listesine ekler. |
| `entered.ask.no` / `.hint` | Hayır / Bu aday için bir daha sormaz; MT5 pozisyonu bu adaya kendiliğinden bağlanmaz. |
| `entered.mark.manual` | Elle işaretlendi, {time} |
| `entered.mark.order` | Emir {time}'te işaretlendi |
| `entered.mark.filled` | Emriniz {time}'te doldu (kendiliğinden) |
| `entered.mark.waiting` | Emriniz {price}'de bekliyor |
| `entered.mark.distance` | Fiyat girişe {pips} pip uzakta |
| `entered.mark.now` | Şu an {price} · {pips} pip |
| `entered.mark.invalid` | Bu aday artık geçerli değil; işaretiniz duruyor. |
| `entered.moved.title` | Giriş {from} → {to} oldu. Emrinizi taşıdınız mı? |
| `entered.moved.moved` / `.hint` | Taşıdım / Emir yeni girişe geçer. |
| `entered.moved.keep` / `.hint` | Eski yerde kalsın / Emir eski fiyatta bekler. |
| `entered.moved.cancel` / `.hint` | İptal ettim / Emri iz bırakmadan siler. |
| `entered.exit` / `.hint` | İşlemden çıktım / İşlemi şimdiki fiyatla bitirir; satır Biten bölümüne iner. |
| `entered.wrong` / `.hint` | Yanlış işaretledim / İşareti iz bırakmadan siler. |
| `entered.orderCancel` / `.hint` | Emri iptal ettim / Emri iz bırakmadan siler. |
| `entered.notFilled` / `.hint` | Emrim dolmadı / Kendiliğinden dolan emri geri alır ve işareti siler. |
| `entered.confirm.title` / `.yes` / `.no` | Emin misiniz? Bu iz bırakmadan silinir. / Sil / Vazgeç |
| `chart.card.entered` / `.hint` | Girdiklerim / İşleme girdiğiniz bütün ürünler; sayı açık işlemleri sayar. |
| `entered.list.all` | Bütün ürünler · {orders} emir, {open} açık, {ended} bitti |
| `entered.list.orders` | Bekleyen emirler · {count} |
| `entered.list.ended` | Biten · {count} |
| `entered.list.clear` / `.hint` | Temizle / Biten işlemleri bu listeden kaldırır; Geçmiş penceresinde kalırlar. |
| `entered.list.row.hint` | Kartı ve grafiği bu ürüne geçirir. |
| `entered.list.empty` | Henüz işaretli işlem yok. |
| `entered.result.stop`, `.breakeven`, `.target`, `.exit` | stop / başa baş / hedef / çıktınız |
| `entered.source.card`, `.chart` | elle · balon / elle · grafik |
| `formation.hist.filter.entered` / `.hint` | Girdiklerim / Yalnız işaretlediğiniz işlemleri gösterir. |

**Tests (`@FRM-77`):**

| Tier | File | Checks |
|---|---|---|
| api | `worker_python/tests/api/test_entered_trades.py` | user A does not see the marks of user B; the admin has its own rows; delete leaves no row; fill moves order → trade and keeps `marked_at`; unfill deletes; clear hides from `list`, keeps in `all`; status goes only forward; an ended row does not reopen; 413 at the limit; 422 for a bad key or NaN |
| e2e (lib) | `frontend_nextjs/e2e/mocked/formation-entered-lib.spec.ts` | order key and trade key of a hit (trade key equals `toRecord`); fill rule; moved-entry rule; pips of stop, breakeven, target, exit (5 and 3 digits); TP1 and TP2 stay open; sections and counters; "which balloon" rule |
| e2e (UI) | `frontend_nextjs/e2e/mocked/formation-entered.spec.ts` | the first click selects, a click on the pill opens a balloon; order balloon before the entry, trade balloon after; no balloon on an invalid, forming or ended candidate; fill without a question; moved entry; exit balloons with confirm step; "Temizle"; history filter; row click changes the symbol |
| manual | — | Mac, 13 to 26 inch, light and dark: balloons, tab, list |

**Done when:**

- [x] `scripts/features/run.sh FRM-77` passes (api and e2e) (PR 871).
- [x] `scripts/features/precheck.sh` passes before the first push (PR 871).
- [ ] A mark made in one browser profile shows in a second profile with the same user key (manual check, DEMO account A). Open: see "Open points".
- [x] `git diff --stat origin/main` shows no file of "Do not touch" (PR 871).

## Stage 2 (PR 2, FRM-78): mark from the entry label on the chart

Model: Sonnet / medium. Design: B1 (chart parts), A912 option A. The 1216-A6 work is merged (PR 861, 2026-12-16): read `docs/journal/2026-12-16-badge-tag-one-card.md` first.

**Changes:**

- The badge and tag card of the entry line becomes clickable (pointer cursor). A click opens a menu with the same choices as the card balloon of that state: "İşleme girdim" (or the order question before the entry) and "Koşulları göster"; on a marked trade the exits of 1216-A9.12.
- The entry line of a marked trade is thicker and dark. Its tag shows "işlemdesiniz".
- The menu uses the store and the routes of stage 1 (`source: "chart"`).

**Do not touch:** worker; the store API of stage 1; the line style settings of the user (the marked style is an override only while the mark exists).

**Files:** `FormationLayer.tsx`, `labelFit.ts`, `dArrow.ts`, `drawingLayout.ts` (hit area of the card), `FormationLineMenu.tsx` or `ui/context-menu.tsx` (menu), `i18n/messages/entered.ts`, `docs/features/features.yaml`.

**i18n keys (tr/en/de, with hints):** `entered.menu.enter` / `.hint`, `entered.menu.order` / `.hint`, `entered.menu.conditions` / `.hint`, `entered.tag.in`; reuse `entered.exit`, `entered.wrong`, `entered.orderCancel`, `entered.notFilled`.

**Tests (`@FRM-78`):** e2e `formation-entered-chart.spec.ts` (call `chartReady(page)` first): click the card → menu; "İşleme girdim" → card pill and counter change; the line width grows; "Yanlış işaretledim" with confirm restores the line. Manual: hit area at 13 inch and 26 inch.

**Done when:** `scripts/features/run.sh FRM-78` passes; precheck passes; a mark from the chart and a mark from the card are the same row (one key).

## Stage 3 (PR 3, FRM-79): MT5 positions, orders and match

Model: Sonnet / medium for the code. Opus / high for `/security-review` (`hooks/RULES.md` §9: account access). Design: B1 MT5 parts, A97 option C, A98 option C, A914 option A, A910 option B.

**Changes:**

- Worker reader job (1216-A9.8 = C): a new job `account_snapshot` in `JOBS` and a new lane `account` (1 process) in `LANES` of `mt5_reader.py`. The job connects to one account in data query mode (`mt5_market._connected`, `_check_account`) and returns its manual positions (`positions_get`), manual pending orders (`orders_get`) and the closed manual positions since a time (`history_deals_get`), magic not in 200000–200999. Write the job so that a later background loop (1216-A9.7.2) can call it.
- Worker route `GET /me/positions`: one job call per account of the user, with a timeout; a timed-out or busy account is skipped and gets `ok: false`. Cache 15 s per account. The answer has the account name, never the login or the server.
- Closed positions (1216-A9.7.1): the worker keeps a deals cursor per (user, account) in `entered_trades.sqlite` and returns the manual positions that closed after the cursor, with the MT5 result. The first read starts at the time of that read (no backfill).
- Links: (account, ticket) → key, or no formation, or declined. One ticket has max. one link. A linked ticket that closed gets the MT5 result and its row moves to "Biten".
- Browser match (1216-A9.7 = C): `mt5Match.ts` applies 1216-A9.5 to positions and orders, with the candidates that the browser knows (chart scan, favorites scan, marks). It writes the links to the worker. The page asks each 30 s while it is open.
- Card: MT5 row (lot, profit), pills "emir · MT5" and "işlemdesiniz · MT5", balloon "Bu pozisyon hangi formasyonun?", link "Yanlış eşleşme".
- List: source chips, account name, rows without a formation, "Formasyona bağla".
- Window "Formasyona bağla" (1216-A9.10.2).
- Settings section "Girdiklerim" (1216-A9.10 = B, 1216-A9.10.1): `GROUPS.personal` gets a fifth section `entered`, badge `user`; `PrefKey` gets `entered_match` (`{ratio: 0.25 | 0.5 | 0.75 | 1}`, default 0.5); a choice saves at once with a toast. A gear in the tab "Girdiklerim" and "Değiştir" in the bind window open this section and flash the field (`data-setting="enteredRatio"`).

**Do not touch:** order functions (`grid_orders.py`, `trade_utils.py`); the bot and its metrics file; the API process connection (`_MT5_LOCK`) and `ws_server.py`; `formation_rules` and `rulesFingerprint()`; the rows of other users.

**Files:**

| File | Change |
|---|---|
| `worker_python/src/utils/manual_positions.py` | new: collect positions, orders and closed deals of one account |
| `worker_python/src/utils/mt5_reader.py` | job `account_snapshot`, lane `account` |
| `worker_python/src/api/entered_trades.py` | `GET /me/positions`, `POST` and `DELETE /me/entered-trades/links` |
| `worker_python/src/utils/entered_trades_db.py` | tables `links` and `deal_cursors` |
| `worker_python/src/api/models.py` | `PositionModel`, `PendingOrderModel`, `ClosedPositionModel` (answers), `PositionLinkModel` |
| `frontend_nextjs/src/lib/formation/mt5Match.ts` | new pure matcher (rules of 1216-A9.5) |
| `frontend_nextjs/src/hooks/useEnteredPositions.ts` | read `/me/positions` each 30 s while the chart page is open |
| `EnteredTradesTab.tsx`, `EnteredTradeAsk.tsx`, `FormationConditions.tsx` | MT5 rows, choice balloon, "Yanlış eşleşme" |
| `frontend_nextjs/src/components/formation/EnteredBindWindow.tsx` | new window "Formasyona bağla" |
| `frontend_nextjs/src/components/settings/SettingsDialog.tsx`, new `EnteredSection.tsx` | fifth personal section |
| `frontend_nextjs/src/store/useUserPrefsStore.ts`, `useSettingsDialogStore.ts` | `entered_match`; open the section with a target field |
| `frontend_nextjs/src/i18n/messages/entered.ts`, `settingsDialog.ts` | new texts |

**Routes:**

| Route | Purpose | Access rule |
|---|---|---|
| `GET /me/positions` | `{accounts: [{account_id, name, ok, error, currency, positions: [...], orders: [...], closed: [...]}]}`; position: `{ticket, symbol, side, volume, price_open, time, profit}`; order: `{ticket, symbol, side, type, volume, price, time}`; closed: `{ticket, symbol, side, volume, price_open, price_close, time_open, time_close, profit}` | user: accounts with `owner` = user id; admin: accounts with an empty `owner` (1216-A9.14) |
| `POST /me/entered-trades/links` | `{account_id, ticket, key: str \| None, declined: bool, manual: bool}` | `account_id` is one of these accounts; the ticket is a manual position or order of that account (from the last snapshot) |
| `DELETE /me/entered-trades/links?account_id=…&ticket=…` | "Yanlış eşleşme": remove the link | same |

**i18n keys (tr/en/de, with hints):**

| Key | tr |
|---|---|
| `entered.mt5.found` | MT5'te açık pozisyon bulundu ve bu adaya bağlandı: {text} |
| `entered.mt5.row` | MT5 · {lot} lot |
| `entered.mt5.wrong` / `.hint` | Yanlış eşleşme / Bağı kaldırır; pozisyon listede formasyonsuz kalır. |
| `entered.pill.mt5Order`, `entered.pill.mt5In` | emir · MT5 / işlemdesiniz · MT5 |
| `entered.choose.title` | Bu pozisyon hangi formasyonun? |
| `entered.choose.link` / `.hint` | Bağla / Pozisyonu seçili formasyona bağlar. |
| `entered.choose.none` / `.hint` | Hiçbiri / Pozisyon formasyonsuz kalır. |
| `entered.source.mt5`, `entered.source.mt5Manual` | MT5 / MT5 · elle bağlandı |
| `entered.list.noForm` | formasyonsuz |
| `entered.list.bind` / `.hint` | Formasyona bağla / Bu pozisyonu bir formasyona bağlamak için adayları gösterir. |
| `entered.list.gear.hint` | Girdiklerim ayarlarını açar. |
| `entered.bind.title` | Formasyona bağla |
| `entered.bind.order` | Aynı ürün, aynı yön · girişe en yakın üstte |
| `entered.bind.ratio` | stop mesafesinin {ratio}'i |
| `entered.bind.reason.outside`, `.afterOpen`, `.declined` | eşik {ratio}'in dışında / pozisyondan sonra geçerli oldu ({time}) / “Hayır” demiştin; seçersen cevabın kalkar |
| `entered.bind.link` / `.hint` | Bağla / Pozisyonu seçili adaya bağlar. |
| `entered.bind.keep` / `.hint` | Formasyonsuz kalsın / Pencereyi kapatır; satır olduğu gibi kalır. |
| `entered.bind.footer` | Kendiliğinden bağlama eşiği: {ratio} |
| `entered.bind.change` / `.hint` | Değiştir / Ayarlar › Girdiklerim'i açar. |
| `entered.bind.notScanned` | {symbol} taranmıyor: favorilerinde değil, alarmı kapalı. Favorilere eklersen sonraki taramadan sonra adaylar burada çıkar. |
| `entered.bind.close` / `.hint` | Kapat / Pencereyi kapatır. |
| `sdlg.sec.entered` / `.hint` | Girdiklerim / Girdiğiniz işlemlerin ve MT5 eşleşmesinin ayarları. |
| `sdlg.sec.entered.summary` | eşik {ratio} |
| `entered.settings.ratio` / `.hint` | MT5 eşleşme eşiği / Açılış fiyatı girişe stop mesafesinin bu katından yakınsa pozisyon adaya kendiliğinden bağlanır. |
| `entered.settings.ratio.toast` | MT5 eşleşme eşiği: {ratio} |

**Tests (`@FRM-79`):**

| Tier | File | Checks |
|---|---|---|
| unit | `worker_python/tests/unit/test_manual_positions.py` | `fake_mt5`: robot magic is not listed; orders and closed deals since a time; a closed ticket gives its result |
| unit | `worker_python/tests/unit/test_mt5_reader_account.py` | the job runs in the lane `account`; a timeout skips the account; the API lock is not taken |
| api | `worker_python/tests/api/test_entered_positions.py` | user A gets no data of an account of user B; the admin gets only accounts with an empty `owner`; no login and no server in the answer; link to a foreign account → 404; one ticket, one link; the deals cursor moves forward |
| e2e (lib) | `formation-entered-match-lib.spec.ts` | the rows of 1216-A9.5 (orders included); ratio from the setting; "Hayır" blocks the auto link; a new ratio changes only positions without a link |
| e2e (UI) | `formation-entered-mt5.spec.ts` | MT5 row, choice balloon, "Yanlış eşleşme", row without a formation, bind window (order, reason tags, empty text), settings section and gear flash |
| live | read-only, DEMO account A | `/me/positions` reads a manual position by account name; no order request |

**Done when:** `scripts/features/run.sh FRM-79` passes; precheck passes; `/security-review` has no open finding; a live read on DEMO account A shows a manual position by account name and the live stream did not change account during the read.

## Open points

- [x] Stage 1 (FRM-77), PR 871.
- [x] Stage 2 (FRM-78), PR 873.
- [x] Stage 3 (FRM-79) with `/security-review`, PR 875 (no open finding).
- [ ] Notice work: background read while no page is open (1216-A9.7.2), with the job of stage 3.
- [x] The candles for the recheck come from the selected account. A symbol name that is different at another broker gives no status: the mark stays as it was written. Result from the code; not tried live.
- [x] An order mark on a symbol that no scan covers fills only when a scan of that symbol runs. The fill time comes from the entry candle, so it is correct also for a product that is not on the chart. Result from the code; not tried live.

## Open points after stage 3

- [ ] The same mark in two browser profiles: manual check. The worker is on the VPS now.
- [ ] A live line check on DEMO account A with a manual position (`e2e/live/entered-positions.spec.ts`; the read answered 200 with no position).
- [ ] The order balloon, the moved entry and the menu "Emir verdim" on the chart have no UI test: no fixture with a candidate that is not entered.
- [ ] The distance in a row of "Girdiklerim" shows only for the product that is open on the chart. It can use the favorite prices.
- [ ] Background read while no page is open, and the notice (1216-A9.7.2): comes with the notice work. The job `account_snapshot` is ready for it.
- [ ] The eye check of FRM-77, FRM-78 and FRM-79 at 13 to 26 inch (project owner).
