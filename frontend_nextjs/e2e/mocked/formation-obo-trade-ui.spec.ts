/**
 * Seite /chart (Modus Formation), Handelsblock eines Handels mit einem Ziel (1203-P1 Schritt 3): OBO im Stand offen, Ziel erreicht und Stop.
 * Entwurf 1203-D1.1 bis D1.3: Etikett „Hedef“ statt TP1, Hinweis auf die Herkunft des Ziels (`trade.targetNote.obo`), Zielzustand ✓ / „gelmedi“,
 * zwei Ergebnis-Kästen (Stop −1, Ziel = CRV), keine TP2-Zeile. Kerzen sind synthetisch (Reihe aus formation-obo-lib.spec.ts: Verkauf, Nackenbruch auf Kerze 73,
 * Einstieg 116,5, Stop = rechte Schulter 136, Ziel 92,375). Das Auge sieht je Stand und Thema den ganzen Block.
 * FRM-39 Handelsblock, FRM-10 Kopf-Schulter
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { seedFixtureTrend } from '../fixtures/formation-trend';
import { H4, patched, plain, zig, type Row } from '../fixtures/formation-rows';

test.beforeEach(({ page }) => seedFixtureTrend(page));

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=OBO`;
const T0 = 1_760_000_000 - (1_760_000_000 % H4);
const LEAD: Row[] = Array.from({ length: 40 }, () => plain(100, 100));
const BASE: Row[] = (() => {
  const rows = [...LEAD, ...zig([100, 120, 108, 135, 120, 150, 121, 136, 110], 4, 3)];
  return patched(rows, 73, [rows[73][0], rows[73][0] + 0.1, 108, 116.5]);
})();

// Verkauf: Einstieg 116,5, Stop 136, Ziel 92,375; der Schluss der letzten Basiskerze liegt bei 111,5
const STATES: Record<'open' | 'target' | 'stopped', Row[]> = {
  open: [],
  target: [[111.5, 111.6, 90, 91]],
  stopped: [[111.5, 138, 111.4, 137.5]],
};

async function show(page: Page, worker: MockWorker, extra: Row[]) {
  const rows = [...BASE, ...extra].map((r, i) => [T0 + i * H4, r[0], r[1], r[2], r[3]]);
  const now = T0 + rows.length * H4;
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, 100, 100, 100, 100]] };
  await page.goto(URL);
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
  // GEÇİCİ ölçüm (1205-A2.2): CI'da tarama süresi; birleşmeden önce kaldırılır
  console.log('SCANMS', test.info().file.split('/').pop(), test.info().title, await page.getByTestId('chart-page').getAttribute('data-scan-ms'));
  await page.getByTestId('chart-card-tab-conditions').click();
  await expect(page.getByTestId('candidate-item').first()).toBeVisible();
}

for (const theme of ['dark', 'light']) {
  for (const [name, extra] of Object.entries(STATES)) {
    test(`OBO (${theme}): Handelsblock mit einem Ziel im Stand ${name}`, { tag: ['@FRM-39', '@FRM-10'] }, async ({ page, worker }) => {
      await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      await show(page, worker, extra);
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/);
      else await expect(page.locator('html')).not.toHaveClass(/dark/);
      const block = page.getByTestId('trade-block');
      await expect(block).toBeVisible();
      await expect(block).toHaveAttribute('data-side', 'sell');
      // Statuszeile: Titel je Stand, Zusatzzeile bei „offen“
      await expect(block.getByTestId('trade-status')).toHaveAttribute('data-status', name);
      if (name === 'open') await expect(block.getByTestId('trade-status')).toContainText(msg('formation.trade.status.open.sub.single'));
      if (name === 'target') await expect(block.getByTestId('trade-status')).toContainText(msg('formation.trade.status.target'));
      // Ziel: Etikett „Hedef“ (nicht TP1), Herkunft des Ziels, Zustand ✓ alındı / gelmedi (D1.3)
      const label = block.getByTestId('trade-tp1').locator('xpath=ancestor::div[1]');
      await expect(label).toContainText(msg('formation.trade.target'));
      await expect(label).not.toContainText('TP1');
      await expect(block.getByTestId('trade-tp1-note')).toContainText(msg('formation.trade.targetNote.obo'));
      if (name === 'target') {
        await expect(block.getByTestId('trade-tp1')).toContainText('✓');
        await expect(block.getByTestId('trade-tp1-state')).toContainText(msg('formation.trade.target.taken'));
      } else if (name === 'stopped') {
        await expect(block.getByTestId('trade-tp1-state')).toContainText(msg('formation.trade.target.missed'));
      } else await expect(block.getByTestId('trade-tp1-state')).toHaveCount(0);
      // Ein Ziel: keine TP2-Zeile, zwei Ergebnis-Kästen (Stop und Ziel)
      await expect(block.getByTestId('trade-tp2')).toHaveCount(0);
      await expect(block.getByTestId('trade-outcomes')).toHaveAttribute('data-single', 'true');
      await expect(block.getByTestId('trade-outcome-stop')).toBeVisible();
      await expect(block.getByTestId('trade-outcome-target')).toBeVisible();
      await expect(block.getByTestId('trade-outcome-stop')).toHaveAttribute('data-active', name === 'stopped' ? 'true' : 'false');
      await expect(block.getByTestId('trade-outcome-target')).toHaveAttribute('data-active', name === 'target' ? 'true' : 'false');
      await block.scrollIntoViewIfNeeded();
      await block.screenshot({ path: test.info().outputPath(`obo-${name}-${theme}.png`) });
    });
  }
}
