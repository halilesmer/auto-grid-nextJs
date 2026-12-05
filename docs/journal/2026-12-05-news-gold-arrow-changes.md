---
date: 2026-12-05
author: Claude
type: decision
status: closed
pr: [757]
features: [NWS-02]
areas: [frontend]
---

# Gold arrow changes after the measurement (1204-A4)

## Request

Halil asked to design the recommendations of `2026-12-04-news-gold-arrow-measurement.md` and approved them one by one on 2026-12-05. The design was an Artifact: each decision with the row as it was and as it is now. Earlier decision: `2026-11-19-news-gold-arrow.md`.

## Decisions

| Code | Decision | Reason |
|---|---|---|
| 1204-A4.A | Remove the indirect gold arrows (EUR, GBP, JPY, CAD, CHF). Only USD rows carry the XAU chip. | Hit rate 47–51 % at all horizons; an edge above 3 points is ruled out. |
| 1204-A4.B | The hint of the USD gold arrow says what was measured: about 55 % right in the first 5 minutes after the release, no effect after 15 minutes, a weak short-term tendency, not a trade signal. It shows before and after the release. | Confidence medium to low (the best cell does not pass the Bonferroni limit), so the text does not call it a signal. Before the release the arrow was not measured; Halil approved the same text there. |
| 1204-A4.C | No XAU chip for USD values without a dollar link: `event_code` starts with `eia-`, `baker-hughes-`, `cftc-` or `api-`. The USD arrow of the row stays. | No signal, wide error (about ±7 points). |
| 1204-A4.D | If USD arrows of the same minute point in both directions, the chip shows only "XAU" (dashed border, no arrow). The hint says why. Halil chose this over hiding the chip. | 47 % of the USD minutes conflict. The choice was not measured; it only avoids a direction that the data does not support. |

## Limits

- The prefixes of C come from the measurement journal. The fixtures hold no real `event_code`, so the e2e test uses codes of that shape. The live check below confirms three of the four prefixes.
- D counts only the events that the card shows. An event hidden by the importance or the day filter does not cause a conflict.
- The 55 % is the result of one broker feed and about 26 months.

## Live check of the prefixes (2026-12-05)

After the merge of PR 757, Claude read a live `/api/news/events` answer (all USD events, all importances, 40 days back and 40 days ahead): 313 events, 196 different `event_code` values.

| Prefix | Live codes | Result |
|---|---|---|
| `eia-` | 12 (oil, gasoline and distillate stocks, natural gas storage, refinery values, the monthly short-term energy outlook) | Matches. |
| `baker-hughes-` | 2 (oil rig count, total rig count) | Matches. |
| `cftc-` | 11 (net positions: gold, crude oil, S&P 500, Nasdaq 100, metals, grains, natural gas) | Matches. |
| `api-` | 0 | The MT5 calendar has no API (American Petroleum Institute) event. The prefix catches nothing. The measurement did not examine it. It is harmless, so it stays. |

All live codes are lower case, as `goldArrowOf` expects.

The news panel on `localhost:3000` (filter: this month, all importances, 849 rows) showed the expected result:

- 18 rows without a dollar link have a USD arrow. None of them has the XAU chip.
- 103 USD rows have an arrow, and all of them have the XAU chip.
- No row of a different currency has the XAU chip.
- Minutes with USD arrows in both directions show the "XAU" chip without an arrow and the hint of 1204-A4.D.

Not measured and not changed: `wasde-report` (agriculture report) and the `tic-` capital flow values keep the gold arrow. The measurement did not examine them separately.

## Code

`goldArrowOf` and `goldMixedMinutes` in `frontend_nextjs/src/lib/news.ts`; chip in `NewsRow.tsx`; `goldMixed` comes from `NewsCard.tsx`. Removed: `news.gold.indirect`, the dashed border for indirect rows, `GoldArrow.direct`, `data-direct`. `news.gold.direct` is now `news.gold.hint`; new `news.gold.mixed` (tr/en/de). Tests: `e2e/mocked/news-card.spec.ts` (NWS-02).
