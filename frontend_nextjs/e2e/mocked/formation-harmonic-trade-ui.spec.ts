/**
 * Seite /chart (Modus Formation), Handelsblock einer Gartley: Stand offen, TP1, TP1 und TP2, Stop – TP2-Zeile, Statuszeile, Stop am Einstieg
 * und Ergebnis-Kasten wie bei AB=CD. Kerzen sind synthetisch (zig), das Auge sieht je Stand und Thema den ganzen Block.
 * Butterfly (1216-A14.1.2): SIG-38 sperrt den Einstieg an der Berührung, der Block zeigt „Dönüş mumu bekleniyor“ mit dem Grund, die Formation ist im Aufbau.
 * FRM-39 Handelsblock
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { seedFixtureTrend } from '../fixtures/formation-trend';
import { H4, zig, type Row } from '../fixtures/formation-rows';
import { atOf, harmonic } from '../fixtures/formation-harmonic';

test.beforeEach(({ page }) => seedFixtureTrend(page));

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`;
const T0 = 1_760_000_000 - (1_760_000_000 % H4);
const GAR = zig([100, 130, 111.46, 122.92, 106.41], [18, 4, 4, 4], 3);

// Kauf-Preise: Einstieg 106,417, TP1 ≈ 115,42, TP2 ≈ 120,99, Stop ≈ 97,41
const STATES: Record<string, Row[]> = {
  open: [[107.5, 108.5, 106.7, 107.5]],
  tp1: [[107.5, 116, 106.7, 115.6]],
  tp12: [
    [107.5, 116, 106.7, 115.6],
    [115.6, 121.6, 115.2, 121.4],
  ],
  stopped: [[107.5, 108, 95, 96.5]],
};

async function show(page: Page, worker: MockWorker, extra: Row[]) {
  const rows = [...GAR, ...extra].map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 100, 100, 100, 100]] };
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await page.getByTestId('chart-card-tab-conditions').click();
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
}

for (const theme of ['dark', 'light']) {
  for (const [name, extra] of Object.entries(STATES)) {
    test(`Gartley (${theme}): Handelsblock im Stand ${name}`, { tag: '@FRM-39' }, async ({ page, worker }) => {
      await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      await show(page, worker, extra);
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/);
      else await expect(page.locator('html')).not.toHaveClass(/dark/);
      const block = page.getByTestId('trade-block');
      await expect(block).toBeVisible();
      await expect(block.getByTestId('trade-status')).toHaveAttribute('data-status', name === 'stopped' ? 'stopped' : name);
      if (name === 'open') {
        // „Seviye 1“ gehört zu AB=CD: bei Harmoniken steht der Einstieg am D-Level
        await expect(block.getByTestId('trade-status')).toContainText(msg('formation.trade.status.open.sub.harmonic'));
        await expect(block.getByTestId('trade-status')).not.toContainText(/seviye 1|level 1/i);
      }
      await expect(block.getByTestId('trade-outcomes')).toBeVisible();
      await block.scrollIntoViewIfNeeded();
      await block.screenshot({ path: test.info().outputPath(`gartley-${name}-${theme}.png`) });
    });
  }
}

// Kauf-Butterfly X 100, A 130, B 106, C 120.16, D 91.8 mit langem Zug C → D (RSI(7) am D im Extrem), wie formation-but-crb-p3-lib.spec.ts
const BUT_LEGS = [10, 30, 6, 40];
const BUT_AT = atOf(BUT_LEGS);

/** Volumenstarke Kerze gegen den Kauf in Zeile `k`, ohne das D-Level zu berühren */
function withWide(base: Row[], k: number): Row[] {
  const [, h, l] = base[k];
  const top = h + 8 * (h - l);
  const out = base.map((r) => [...r] as Row);
  out[k] = [top, top + 0.1, l, l + 0.01];
  return out;
}

test('Butterfly: volumenstarke Kerze gegen den Trade vor der Berührung → „Dönüş mumu bekleniyor“, im Aufbau (1216-A14.1.2)', { tag: '@FRM-39' }, async ({ page, worker }) => {
  const rows = withWide(harmonic([100, 130, 106, 120.16, 91.8], BUT_LEGS), BUT_AT.d! - 1).map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 100, 100, 100, 100]] };
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=BUT`);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  await page.getByTestId('chart-card-tab-conditions').click();
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
  const block = page.getByTestId('trade-block');
  const line = block.getByTestId('trade-status');
  await expect(line).toHaveAttribute('data-block', 'sig38');
  await expect(line).toHaveAttribute('data-status', 'wait');
  await expect(line).toContainText(msg('formation.trade.status.wait'));
  await expect(block.getByTestId('trade-status-sub')).toContainText(msg('formation.trade.status.wait.sig38'));
  // kein Wert an Einstieg, Stop und TP1; die Formation steht im Aufbau, nicht gültig ohne Einstieg
  await expect(block.getByTestId('trade-stop')).toHaveText('—');
  await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
  await block.scrollIntoViewIfNeeded();
  await block.screenshot({ path: test.info().outputPath('butterfly-sig38-wait.png') });
});
