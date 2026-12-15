# 1214-A2.1 follow-up: clean candle never leaves the range of the raw candle

Features: FRM-73. Follows `2026-12-15-rollover-clean-fill.md`.

## Finding (closing check of the coordinator, live read-only, EURGBP)

- 8 H1 candles had `ch` above the raw high. Example 2026-09-29 00:00: raw o/h/l/c 0.85696 / 0.8576 / 0.85679 / 0.85747, clean co/ch/cl 0.85785 / 0.85785 / 0.85747. The spread stayed 32 to 48 (median 10) for the whole hour, so all 12 M5 candles were marked. The branch "all marked" took the previous close (0.85785) as open, and the high went 2.5 pips above the raw high. This can make a false top fractal.
- 2 H1 candles had `cl` below the raw low. Example 2026-12-08 22:00: raw low 0.83482, M5 low 0.83472. No marked M5 was in the candle. The M5 history and the H1 history of the broker do not always agree, and the difference was sent as `cl`.
- Candles with a lowered high: H1 33, H4 29, D1 14.

## Decision (coordinator, technical)

1. A candle without a marked M5 stays raw: `co`, `ch`, `cl` are null. The sum of the M5 candles is not always the same as the raw candle.
2. The high never changes (`ch` always null). On the bid chart the rollover only pushes the bid down (bid = mid − spread/2); the measurement said "only lows". The jump on the ask side is in `ah`.
3. Limits: low ≤ `cl` ≤ min(`co`, close) and `cl` ≤ `co` ≤ high. They hold in the branch "all marked" too: open = min(previous close, raw high), low = max(raw low, min(close, open)).

## Change

`clean_columns` (`market_sync.py`) takes the raw high and low and follows the three points. The frontend needs no change: `barsOf` already uses the raw value where a column is null. Tests: unmarked candle, `ch` never, "all marked" with open ≤ raw high, M5 sum not equal to the raw candle (`cl` ≥ raw low), and the real hour 2026-09-29 00:00 (`rollover_wide_spread_hour.json`). The FRM-73 text is updated.
