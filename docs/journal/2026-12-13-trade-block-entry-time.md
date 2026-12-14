---
date: 2026-12-13
author: Claude
type: feature
status: open
pr: [830]
features: [FRM-72]
areas: [frontend, tests, docs]
---

# Trade block: time of the entry and green entry price (1213-A30)

## Request
- Halil wants to see when a required ("Zorunlu şartlar") formation became valid. The design artifact had five options; Halil selected option C (the time line below the status row). He also asked that the entry price becomes green when the entry is reached.

## Change
| File | Change |
|---|---|
| `lib/formation/tradeStatus.ts` | `tradeStatusOf` adds `entryTime` (open time of the entry candle) and `endTime` (open time of candle `endIdx`) to the status. Both are optional, so statuses that tests build by hand stay valid. |
| `components/formation/FormationTrade.tsx` | Below the status text: "giriş <day month time> · <N sa önce>". When the trade ended: "giriş … · bitiş …". The times are the close of the candle (open + timeframe), in chart time (MT5 seconds as UTC), like the history window. The tooltip gives the full date. The entry price is green when the trade has a status. |
| `components/formation/ageText.ts` | The age text of the favorites list moved here, so the card and the list use the same words. |
| `FormationConditions.tsx`, `chart-page/OneChart.tsx` | `nowSec` (broker clock of the page) goes to the card. Without it, the line shows the time only. |
| `i18n/messages/formation.ts`, `hints.ts` | Texts and tooltips in tr, en, de. |
| `docs/features/features.yaml`, `e2e/mocked/formation-trade.spec.ts` | FRM-72 with four tests. |
| `e2e/fixtures/formation-*-golden.json`, `lib/formation/ruleVersion.ts` | The golden spec hashes the full scan result, so the two new status fields changed every hash. The goldens are written again, and `RULE_VERSION` of all 11 formations goes up by 1 (SYS-19). Detection does not change. |

## Decisions
- 1213-A30.1 (Halil): option C.
- 1213-A30.2 (Claude, recommended and not refused): the time is the close of the entry candle, the moment "geçerli". The favorites age uses the same moment.
- 1213-A30.3/A30.4 (Claude, not answered): the entry uses the same green as the target; an ended trade shows the end time.

- 1213-A30.5 (Claude): the times travel in the scan result, because the scan runs in a web worker and the `runs` WeakMap does not cross `postMessage`. Effect of the version raise: the history window scans each formation once again for the last 10 days of each product; the stored entries get the same result.

## Lessons
- A field added to `TradeStatus` changes the golden hashes of all formations. Run `formation-scan-golden-lib.spec.ts` before the push, not only the spec of the feature.
- `GOLDEN_UPDATE=1` writes `__keyBuildsMax` and `__evaluatedMax` from `KEY_MAX` and `EVALUATED_MAX`; without them both become 0 and the three page runs fail. Set them to the values on `main` (here 75000 and 6600).

## Open
- Eye check on /chart (13–26 inch, light and dark).
- The project has three languages (tr, en, de). The global rule names six; only the three that exist were added.
- The age does not tick by itself; it updates when the card renders again (each scan).
