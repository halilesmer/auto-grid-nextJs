---
date: 2026-12-29
author: Claude
type: plan
status: open
features: [FRM-92, FRM-93, FRM-94]
areas: [worker, frontend, tests]
---

# Formation image in the Telegram message (1229-A2): decisions and measurement

## Request
The project owner wants the chart of the formation in the Telegram message (2026-12-29).

## Decisions
| Code | Decision |
|---|---|
| 1229-A2.2 | The image is a screenshot of the app chart in a hidden browser on the server. We do not write a second drawing. |
| 1229-A2.1.1 | The background follows the ChartFo theme of the user. Theme "system": light. |
| 1229-A2.1.2 | The image has no ratio labels and no ratio lines (AB, XA, BC, SI). Entry, stop and targets stay. |
| 1229-A2.3 | Image, text and button go in one message. The user can open and zoom the image. If the image fails, the text goes alone. |
| 1229-A2.4 | First version: single formation messages. The summary message and the TP/Stop messages stay text. |

Design: https://claude.ai/artifact/Dymx22fUXM6JVsX9iZaXu3

## Why a screenshot
The owner proposed it. We made both images of the same Butterfly from the same candles. The draft from `layoutDrawings` had no goal arrow, no price tags on the axis and no card header, because `FormationLayer.tsx` draws them. A second drawing must follow each change of the chart.

## First step: measurement (this change)
The load on the VPS is not known. `shot_browser.py` opens the start page of the app one time in Edge or Chrome, takes a picture and deletes it. It does not start when less than 1500 MB of memory is free.

## Defects found before the merge
| Defect | Correction |
|---|---|
| A browser starter can give the work to a second process and stop. The first version did not see the second process. | The measurement also finds processes by their `--user-data-dir`. |
| The first correction compared the folder name with the full command line. It stopped a shell that only contained the name. | Only the `--user-data-dir` argument counts. |
| An error page is also a correct PNG. | The page must answer before the browser starts. |
| Unexpected errors carried the path and the address. | The text names only the error type. |

## Verification
| Check | Result |
|---|---|
| `test_shot_browser.py`, `test_shot_browser_api.py` | passed, with a fake browser |
| Real headless Chromium on the Mac, `/chart` of the local app | 0.9 s to 1.1 s, peak 589 MB, 5 processes, no process stays |
| Full chart page with a formation, mocked worker, Mac | open 0.5 to 0.8 s, picture below 0.1 s |
| Image scaled to 1280 px and 800 px (Telegram sizes) | prices and labels are readable |

RSS counts shared memory more than one time, so the real use is lower.

## Result on the VPS (2026-12-29, after PR 966)
Edge is installed. The server has 4 cores and 8191 MB of memory.

| Run | Time | Sum of RSS | Free memory before | Lowest free memory | Decrease |
|---|---|---|---|---|---|
| 1 | 5.3 s | 813 MB | 4484 MB | 4070 MB | 414 MB |
| 2 | 4.0 s | 862 MB | 4510 MB | 4068 MB | 442 MB |
| 3 | 3.3 s | 832 MB | 4519 MB | 4155 MB | 364 MB |

After the runs, 4555 MB were free. Thus the browser does not keep memory.

Decision: the screenshot (1229-A2.2) stays. The server has sufficient memory for one browser at a time.

Limits of this measurement:
- It opened the start page, not a chart with a formation.
- The worker had restarted before the runs, and no alarm scan was active. The effect on the scan is not known.

## Open points
- [x] VPS: measure time and memory.
- [x] VPS: measure again with the chart page, also during an alarm scan.
- [ ] A real message on the phone of the owner.

## Second step: chart page and message (1229-A2.2 to A2.5)
| Part | Behavior |
|---|---|
| Page `/shot` | Draws one formation with the chart of the app. It has no connection, no key and no account. The worker gives candles and formation through `window.chartfoShot`. |
| `shot_browser.py` | Controls the browser through DevTools on 127.0.0.1 with a random port. |
| `telegram_shots.py` | Keeps formation and candles in memory from the scan until the message goes out. |
| `telegram_bot.py` | Sends image, text and button in one `sendPhoto` message. If there is no image, the text goes alone. |

Assumptions that Claude made (the owner gave full authority on 2026-12-29):
- After an image error, images stop for 15 minutes. The text continues.
- The memory keeps 24 formations for a maximum of 30 minutes.
- `TELEGRAM_FORMATION_IMAGE=0` on the server turns the images off.

## Defects found in the second step
| Defect | Correction |
|---|---|
| Without the ratio numbers, each ratio line got the label "Target". For the Libra, one of these lines was on the loss side of the entry. | The image does not draw the ratio lines. A test compares each target label with the entry. |
| The scan service put a new field into each notice. The notices were then different from the notices of the browser. | The position of the formation is in a separate list (`places`). |
| A browser that does not read its socket could stop the send thread, and thus all Telegram messages. | The watch thread stops the browser 2 seconds after the time limit. |
| A child process that started after the last sample stayed. | `close()` reads the process tree again. |
| A restart of the worker during an image left the browser and its folder. | The worker removes them at the start and before each memory check. |
| Telegram answer 429 ("wait") made the image go away and sent the text at once. | The message waits and keeps its image. |
| Notices of a summary message removed the image of a different user from the memory. | More than the limit of single notices in one turn: the entries of this turn go away. |
| On a computer with a high load, a short image had only one memory sample, from the start of the browser. The peak was then 0 MB. | `close()` takes one more sample before it stops the browser. |
| `psutil` can give `SystemError` for a process that is about to end (seen on macOS). The error stopped the watch thread. | The search ignores such a process. The tests passed 30 of 30 times with 10 copies at the same time. |

## Result on the VPS with the chart page (2026-12-30, after PR 974)
Nine images of real products (light and dark, 4 formations). All nine were made while an alarm scan was active: four in the first scan after the restart, five in the scan of 07:00.

| Value | Result |
|---|---|
| Time for one image | 2.5 s to 3.6 s (limit: 25 s) |
| Sum of RSS | 824 MB to 838 MB, 15 processes |
| Lowest free memory | 3267 MB (limit before the start: 1500 MB) |

| Alarm scan (14 products) | Duration |
|---|---|
| 06:00, no image | 68 s |
| 07:00, five images one after the other | 90 s |

The 07:00 scan stayed far below its limit of 15 minutes. The difference of 22 s is a high estimate: each measurement also does its own formation search, and a usual message does not. One pair of scans is not a statistic.

Four of the nine images were examined by eye: the numbers are only entry, targets, stop, pips and the price axis; there is no account data.
