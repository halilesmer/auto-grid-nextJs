# The symbol list is fetched once per account (1219-A1.2, UI-36)

## Request
Halil, 2026-12-19, decision 1219-A1.2. Diagnosis: `docs/journal/2026-12-19-first-open-chart-and-chart-load-1219-a1.md`. After a click on the chart menu, the chart components asked for the symbol list five times and cleared the list that was already loaded. The candle request waits for the symbol details, so it started late.

## Cause
`useSymbolDetails` kept "already fetched for this account" in a `useRef` of each component. Each new instance saw an empty ref, set `symbolDetails` to `{}` and fetched the list again.

## Solution
- `useSettingsStore` has a new field `symbolsAccount`: the account to which `availableSymbols` and `symbolDetails` belong.
- The hook does nothing when the store holds a non-empty list of the selected account.
- When the account changes, the old list is cleared (guard against "Geçersiz Sembol") and `symbolsAccount` is set.
- One request per account: `fetchSymbolsOnce` keeps the running request in a module map. It writes the result into the store and is not tied to a component, so an unmount does not cancel it. A result of an old account is dropped (`symbolsAccount` differs).
- Kept: an empty list (MT5 off) is fetched again when `mt5_connected` changes. `isLoadingSymbols` and `symbolsError` are set as before. The loading flag is reset in the `finally` of the shared request, not in the effect cleanup. The old "endless Semboller yükleniyor" fault cannot return, because no effect depends on the loading state.
- No visible change. No new text.

## Verification
- E2E `e2e/mocked/symbols-dedupe.spec.ts` (@UI-36) against a production build with the mock worker. Request counts for `GET /api/symbols/<account>`:
  - Reload of `/chart`: before 2, after 1.
  - Chart → Statistics → Chart with the menu: before more than 0 new requests (test red), after 0 (test green).
- The mock answers at once, so the milliseconds are not a measure of the live case. The live measure (5 requests, 6 on a reload) is in the diagnosis entry.
- The machine load was 120 to 220 during the runs; time measurements under this load are not reliable and are not given.

## Not done
- Optional step: start the candle request before the symbol list is there. Not done. The candle request uses `accepted = details[urlSymbol]` to be sure that the symbol exists for this account and has its digits. With the fix the list is there at once when it is loaded; only a cold open waits for one request. Starting earlier would risk a request for a wrong account or an old symbol. No measurement shows that the gain is worth it.
