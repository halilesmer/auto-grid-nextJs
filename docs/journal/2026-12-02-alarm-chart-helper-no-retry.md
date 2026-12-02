# Chart alarm right-click helper: retry loop removed (1202-A8.1)

**Cause of the earlier flake:** the right click landed in the RSI/EWO pane, which has its own menu. Commit 3da9f328 moved the click into the price pane (fy 0.3–0.5).

**Change:** `e2e/fixtures/chart-alarm.ts` no longer wraps the click in `toPass`. It waits for `data-alarm-symbol` on `free-chart-panel` (the chart knows its product), clicks once, then expects `symbol-alarm-menu` to be visible. A retry loop could hide a real defect.

**Evidence:** `CI=1 npx playwright test e2e/mocked/formation-alarm-matrix.spec.ts --grep @FRM-53 --repeat-each=10 --workers=4`: 40 passed. `precheck.sh`: 5065 passed, 0 flaky.
