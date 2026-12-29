---
date: 2026-12-29
author: Claude
type: plan
status: open
features: [FRM-92]
areas: [worker, tests]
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

## Open points
- [ ] VPS: `GET /api/system/shot-browser`, then `POST /api/system/shot-browser/measure`. If memory or time is not acceptable, go back to 1229-A2.2.
- [ ] Next step: a chart page that gets candles and formation from the worker, without an API key in the browser.
