---
date: 2026-12-04
author: Claude
type: measurement
status: closed
pr: [750]
features: [NWS-02]
areas: [worker, frontend]
---

# Gold arrow accuracy: two years of calendar history against XAUUSD (NWS-02)

## Request

Halil asked how accurate the gold (XAU) arrows in the news card are (`goldArrowOf` in `frontend_nextjs/src/lib/news.ts`, decision in `2026-11-19-news-gold-arrow.md`). A pilot of one week looked good for USD news and weak for indirect news. Halil approved a measurement of about two years.

## Pilot (29 Nov – 4 Dec 2026)

- Method: move of XAUUSD M1 from the open of the release minute to the close 1, 5, 15 and 60 minutes later. A move of 0.30 USD or less does not count. Arrows in the same minute count as one vote (sign of the sum).
- USD, importance moderate and high, 8 minutes: 8 of 8 right after 5 minutes, 7 of 8 after 15, 6 of 8 after 1, 6 of 7 after 60.
- Indirect arrows (38 minutes): about 50 %. USD importance low: about 50 %.
- Sample too small. The long measurement below does not repeat the 8 of 8.

## Data and method

| Item | Value |
|---|---|
| Calendar | MT5 `CalendarValueHistory`, 2024-10-01 to 2026-12-04, 30 863 values, no error codes. Dumped once by the new service `worker_python/ops/mt5/AutoGridCalendarDump.mq5` (JSON lines in `Common\Files`, server-time epochs). The live service is unchanged. |
| Price | XAUUSD M1 from the worker (`/api/market/{id}/rates`), DEMO account A, 772 383 bars, one missing range. Candle times and calendar times are both server time, so no UTC conversion is needed. |
| Time check | Mean absolute 1-minute candle at the release minute of high USD events: 2.73 USD. One minute before: 0.94. One minute after: 1.70. The clocks match. |
| Arrow | Same rule as `goldArrowOf`: only released values with `impact_type` positive or negative; USD positive gives gold down; EUR, GBP, JPY, CAD, CHF positive gives gold up. Only `time_mode` = `datetime`. Together 10 548 arrows in 3 519 minutes. |
| Hit | Direction of the move equals the arrow, move larger than 0.30 USD. One vote per minute (sign of the sum of the arrows in the group). |
| Measure A | Open of the release minute to the close after 1, 5, 15, 60 minutes (like the pilot). It contains the release spike itself, so a user cannot trade it. |
| Measure B | Close of the release minute to the close 5, 15, 60 minutes after the release. This is what a user sees after the arrow appears. |
| p | Exact two-sided binomial test against 50 %. The base rate (share of up moves in minutes without any timed event, same time of day, ±30 minutes) is 49.8–50.4 %; a test against it gives the same p to the third digit, so there is no drift effect. |

Cell format: hit rate (n; p). About 80 cells were tested, so about 4 p-values below 0.05 are chance. Read single cells with care.

## Result: groups (measure A)

| Group | Events / minutes | 1 min | 5 min | 15 min | 60 min |
|---|---|---|---|---|---|
| USD high | 826 / 536 | 53.6 % (405; 0.164) | 52.9 % (442; 0.234) | 53.8 % (463; 0.114) | 49.7 % (475; 0.927) |
| USD moderate | 1326 / 726 | 51.1 % (524; 0.631) | 56.4 % (590; 0.002) | 50.2 % (610; 0.968) | 52.9 % (613; 0.170) |
| USD low | 2212 / 889 | 51.7 % (636; 0.405) | 54.4 % (724; 0.019) | 49.1 % (742; 0.633) | 50.7 % (754; 0.743) |
| USD moderate + high | 2152 / 833 | 54.1 % (547; 0.060) | 56.3 % (615; 0.002) | 51.8 % (635; 0.383) | 51.9 % (644; 0.365) |
| USD moderate + high, dollar data only | 1926 / 720 | 55.6 % (500; 0.014) | 56.3 % (561; 0.003) | 51.8 % (581; 0.407) | 52.0 % (588; 0.343) |
| USD, all importances, no dollar data (EIA, Baker Hughes, CFTC) | 1014 / 224 | 51.9 % (158; 0.691) | 53.2 % (188; 0.422) | 45.5 % (191; 0.247) | 52.6 % (190; 0.514) |
| EUR moderate + high | 1248 / 756 | 49.1 % (491; 0.718) | 45.6 % (579; 0.038) | 48.7 % (632; 0.551) | 47.5 % (636; 0.219) |
| GBP moderate + high | 403 / 194 | 53.7 % (121; 0.467) | 47.3 % (146; 0.563) | 49.7 % (155; 1.000) | 46.6 % (161; 0.431) |
| JPY moderate + high | 542 / 285 | 51.8 % (139; 0.735) | 55.5 % (191; 0.148) | 50.9 % (214; 0.838) | 50.9 % (220; 0.840) |
| CAD moderate + high | 417 / 264 | 48.4 % (190; 0.717) | 49.8 % (215; 1.000) | 51.6 % (221; 0.687) | 45.9 % (231; 0.236) |
| CHF moderate + high | 84 / 74 | 46.2 % (52; 0.678) | 44.6 % (65; 0.457) | 42.4 % (66; 0.268) | 44.9 % (69; 0.470) |
| All indirect (5 currencies), moderate + high | 2694 / 1526 | 49.8 % (962; 0.923) | 48.1 % (1161; 0.197) | 49.4 % (1244; 0.712) | 47.5 % (1272; 0.077) |
| All indirect, all importances | 6184 / 2544 | 50.8 % (1597; 0.548) | 49.5 % (1910; 0.697) | 51.0 % (2063; 0.367) | 49.6 % (2120; 0.728) |
| All arrows, moderate + high | 4846 / 2225 | 51.3 % (1418; 0.326) | 50.8 % (1674; 0.541) | 50.2 % (1769; 0.887) | 48.8 % (1802; 0.311) |

USD sectors (dollar data, moderate + high):

| Sector | Events / minutes | 1 min | 5 min | 15 min | 60 min |
|---|---|---|---|---|---|
| business | 456 / 266 | 58.0 % (188; 0.034) | 58.0 % (207; 0.026) | 55.3 % (208; 0.145) | 49.1 % (218; 0.839) |
| jobs | 433 / 180 | 61.4 % (114; 0.019) | 56.3 % (126; 0.181) | 52.2 % (134; 0.666) | 51.5 % (136; 0.797) |
| consumer | 315 / 197 | 54.1 % (148; 0.366) | 57.6 % (165; 0.061) | 52.3 % (172; 0.594) | 57.1 % (175; 0.069) |
| housing | 256 / 137 | 52.5 % (99; 0.688) | 54.7 % (106; 0.382) | 50.5 % (111; 1.000) | 50.4 % (115; 1.000) |
| prices | 329 / 143 | 50.0 % (88; 1.000) | 49.5 % (101; 1.000) | 47.6 % (105; 0.696) | 47.3 % (112; 0.637) |
| trade | 54 / 54 | 33.3 % (39; 0.053) | 59.2 % (49; 0.253) | 57.7 % (52; 0.332) | 58.5 % (53; 0.272) |

gdp, money and government have 41, 23 and 19 events: too few to read.

## Result: after the release minute (measure B)

| Group | 5 min | 15 min | 60 min |
|---|---|---|---|
| USD moderate + high | 55.1 % (595; 0.014) | 52.0 % (627; 0.338) | 51.2 % (642; 0.554) |
| USD moderate + high, dollar data only | 55.1 % (541; 0.020) | 51.7 % (575; 0.453) | 51.3 % (587; 0.563) |
| USD high | 52.4 % (439; 0.340) | 53.3 % (456; 0.174) | 48.4 % (473; 0.520) |
| USD low | 53.6 % (704; 0.065) | 48.2 % (742; 0.359) | 49.3 % (752; 0.743) |
| All indirect, moderate + high | 47.5 % (1155; 0.099) | 49.0 % (1240; 0.478) | 47.3 % (1279; 0.057) |
| All indirect, all importances | 48.6 % (1898; 0.242) | 50.5 % (2037; 0.642) | 49.6 % (2129; 0.713) |

The USD edge stays after the release spike at 5 minutes (55 %), and it is gone at 15 and 60 minutes. The indirect arrows show no edge in any cell; their point estimates lie below 50 %.

## Conflicting arrows in one minute

1 329 of the 3 519 minutes with an arrow (38 %) hold arrows of both directions. Only 137 of them mix USD with another currency; 538 of the 1 136 minutes with a USD arrow (47 %) conflict inside USD itself (several USD values in the same minute).

| Horizon | Each single arrow (n) | Majority of the minute, ties left out (n) |
|---|---|---|
| 1 min | 50.3 % (5 363) | 48.8 % (688) |
| 5 min | 51.3 % (6 240) | 52.9 % (801) |
| 15 min | 50.4 % (6 579) | 52.1 % (850) |
| 60 min | 50.4 % (6 808) | 50.3 % (869) |

Neither rule is better than the other; both are close to a coin flip in conflict minutes.

## Surprise size, periods, USD value without a dollar link

- Surprise size ((actual − forecast) divided by the standard deviation of that event, USD, dollar data, 1 926 events, three equal classes): hit rate at 5 minutes 52.0 / 56.6 / 52.9 % from small to large, no trend. The mean absolute 5-minute move rises a little: 3.56 / 3.74 / 3.92 USD. The surprise does not predict the direction better; it predicts only a slightly larger move.
- The `impact_type` of the calendar agrees with the sign of actual − forecast in 2 838 of 4 364 USD values with a forecast (65 %); the rest are inverse indicators (jobless claims and similar) and are the reason for the field.
- Half years, USD moderate + high, dollar data, 5 minutes: 2024 H2 46.4 % (69), 2025 H1 53.6 % (138), 2025 H2 52.6 % (114), 2026 H1 61.9 % (134; p 0.007), 2026 H2 63.2 % (106; p 0.008). Indirect, moderate + high, 5 minutes: 46.5, 46.9, 48.6, 49.2, 48.6 %. The USD edge is not stable in size (n 70–140 per half year) but positive in four of five half years; the indirect result is below 50 % in all five.
- USD events without a dollar link (EIA oil stocks, Baker Hughes, CFTC positions) carry arrows too. 1 014 events: 51.9 / 53.2 / 45.5 / 52.6 %, no signal, wide error (about ±7 points).

## Recommendation

| # | Recommendation | Confidence |
|---|---|---|
| 1 | Remove the indirect arrows (EUR, GBP, JPY, CAD, CHF). n is 1 150–1 270 per horizon, so the 95 % interval is about ±2.9 points; an edge above 3 points is ruled out for moderate + high at 5 and 15 minutes. | High that there is no useful edge; medium that the indirect link is absent in general (DXY weights, one broker feed). |
| 2 | Keep the direct USD gold arrow, but say in the hint that it is a short-term, weak signal: about 55 % in the first 5 minutes after the release, nothing after 15 minutes. Do not sell it as a trade signal. | Medium to low. p is 0.002–0.003 in measure A, 0.014 in measure B. The strongest cell (p 0.002) does not pass the Bonferroni limit for about 80 tests (about 0.0006). The confidence rests on the result being above 50 % at more than one horizon and in 4 of 5 half years. The size is small and the effect is stronger in 2026 than in 2024–25. |
| 3 | Remove the gold arrow for USD values with no dollar link (EIA, Baker Hughes, CFTC; event codes start with `eia-`, `baker-hughes-`, `cftc-`, also `api-`). No signal and no reason for one. | Medium (wide error). |
| 4 | Importance low: no reason to separate it from moderate and high at 5 minutes (54.4 % against 56.3 %); keep as is. | Low. |
| 5 | One net arrow per minute does not help: the net rule is no better than the single arrows, and the conflicts stay after change 1 (538 of 1 136 USD minutes conflict inside USD). If the card must show one gold arrow per minute, show none (or a neutral mark) when the USD arrows disagree. This was not measured separately. | Low. |
| 6 | Do not scale the arrow by surprise size; it does not improve the direction. | Medium. |

No UI change in this PR: a visible change needs design approval first.

## Limits

- One broker feed (DEMO account A), one calendar source, about 26 months. The USD sample is 500–600 minutes per horizon.
- The 0.30 USD threshold removes small moves; it removes 25.0 / 12.0 / 6.6 / 3.8 % of the 3 519 minutes with an arrow at 1 / 5 / 15 / 60 minutes.
- `impact_type` and `actual` come from the history after the fact. A release value that MetaQuotes changed later is in the data in its final form.
- Only timed events (`time_mode` datetime). All-day and tentative events have no release minute.
- Raw data and the measurement scripts stay outside the repository.

## Code

`worker_python/ops/mt5/AutoGridCalendarDump.mq5`: one-shot service for a calendar history dump. Start: copy to `MQL5\Services`, compile in MetaEditor (F7; the SSH session cannot compile), Navigator → Services → refresh → start. It ends alone and writes `Common\Files\autogrid_calendar_dump.jsonl`. The parameter `FromTime` sets the first day.
