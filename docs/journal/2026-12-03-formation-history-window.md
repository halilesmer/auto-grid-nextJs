---
date: 2026-12-03
author: Claude
type: feature
status: done
pr: []
features: [FRM-55]
areas: [frontend]
---

# Formation history: the "Geçmiş" window (1202-A3, PR 4)

## Request
Halil, 2026-12-02: the favourites button "Geçmiş" opens a small movable window (design board 4, option B, 1202-A3.7). It reads the record that the worker keeps (FRM-54), per setting set. The favourites list stays as it is. A row click opens the chart at the close of the ending candle (1202-A3.22). The card says "bitti · result" in place of "geçerli" for a finished trade.

## Solution
| File | Change |
|---|---|
| `services/formationHistoryApi.ts` | `sets`, `trades` (all pages), `sync` for `/formation-history/{id}`. |
| `store/useFormationHistoryStore.ts` | Persisted copy per account (3 sets, 1500 slim rows each); status, progress, failed products; chosen set. |
| `hooks/useFormationHistorySync.ts` | Runs only while the window is open (1202-A3.20). Web Lock `grid-formation-history`, one tab scans, the others read after a BroadcastChannel note. Per product: cursor (oldest valid cursor of the six forms, else 10 days back) → load candles with lead → `historyScan.worker.ts` (`historyTrades` + `recheck` of open records) → `POST sync`. Cursor moves only to the start of the first hole (`complete_to`). Account change or close aborts. |
| `lib/formation/historyView.ts` | Pure: `setKeyOf` (fingerprint + entry rule), row filters and counts, `scanFrom`, `endedLabelOf` for the card. |
| `components/formation/FormationHistoryWindow.tsx` | Window on the existing `Modal` (UI-32), `HistorySetPicker`, timeframe strip, form buttons, table, footer (updated minutes, "kısmi", progress, unreachable). Empty and error states differ. |
| `CandidateList.tsx` (`EndedPill`), `FormationStatusChip.tsx` | A finished valid trade shows icon and word in place of "geçerli": "bitti · stop" in the candidate list, "bitti · stop −1,00" / "bitti · TP1 ve TP2 +1,31" on the status button. Other verdicts stay as they are. |
| `FormationFavoritesBar.tsx`, `OneChart.tsx` | "Geçmiş" button next to "Zorunlu şartlar" and "Takip"; row click sets symbol, form, timeframe and `?at=`. |

## Decisions and gaps
- An older setting set is scanned to today with its stored settings; the current setting does not change (1202-A3.6.4.2).
- The window is a `Modal`, so it closes on a row click and on Escape. The chart behind it stays covered while it is open.
- Old records of a form whose rule version rose are not re-checked one by one (plan 3.5): the form's cursor is treated as missing (10 days back) and old rows get the "eski kural sürümü" label. The per-record re-check stays open.
- The "Geçmiş" tag beside the product name in board 3 is not built.
- Live check 2026-12-03 passed on the DEMO account through the new Cloudflare Tunnel address: the window scanned 3 products, wrote to the worker and listed 4 rows (details: `2026-12-02-formation-history-store.md`).

## Tests
`@FRM-55`: `formation-history-ui-lib.spec.ts` (keys, counts, `scanFrom`, card label), `formation-history-ui.spec.ts` (rows, old-rule label, partial line, `?at=` on click, empty vs error, browser copy, first scan writes sync and cursor).

## Screenshots (dark, mocked data)
![window 1440](images/2026-12-03-formation-history-window-1440-dark.png)
![window 1920](images/2026-12-03-formation-history-window-1920-dark.png)
![card 1440](images/2026-12-03-formation-history-card-ended-1440-dark.png)
![card 1920](images/2026-12-03-formation-history-card-ended-1920-dark.png)
