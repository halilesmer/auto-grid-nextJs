---
date: 2026-12-13
author: Claude
type: fix
status: done
features: [BKT-38, ANA-10]
areas: [frontend, worker]
---

# Backtest no longer waits for the broker clock

## Request

Decision 1213-A1.1: `/backtest` must work when the market is closed, with no warning.

## Why

The worker measures the clock offset from a fresh tick. On a weekend there is no fresh tick, so `/clock` gave no offset. The warning showed, and the run button waited for the clock. `/clock` did not use the offset log at all.

## Changes

| Item | Change |
|---|---|
| 1213-A1.1.1 | No clock warning on `/backtest` (Grid and Formasyon). Chart and Statistik keep it. |
| 1213-A1.1.2 | `/clock` without a measurement returns the last logged offset of the server (max. 30 days old, `source: "log"`, `reliable: false`). Without a log it returns null and the backtest uses UTC. |
| 1213-A1.1.3 | The run button, the deal archive and the formation search do not wait for the clock. |

## Decisions

- `reliable` keeps its meaning. Only the backtest reads an offset with `reliable: false`.
- The worker drops a logged offset outside UTC-12 to UTC+14. An old tick on exactly whole hours can pass the reliability test of `broker_offset()`.

## Open points

- The live check on the VPS is not done. The worker runs only there.
