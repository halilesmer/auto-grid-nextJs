/**
 * UI-31 The eye of the selected formation on /chart hides and shows its drawing (1112-A1, changed by 1215-A1): the selection
 * and the card stay, the badge stays, the hidden state lives in the address (`hide=1`) and survives a reload,
 * a click on a name shows the formation again. A click on the name of the selected formation no longer hides it.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { groupZones, makeZone } from '../fixtures/data';
import { DEMO_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';

const bars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
// Gartley is valid at this time (the leftmost valid formation: it is selected at entry, 1215-A1.1)
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H4`;

function serve(worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = bars.filter((b) => b.time + 14400 <= NOW).map((b) => [b.time, b.open, b.high, b.low, b.close]);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[NOW - 900, last[4], last[4], last[4], last[4]]] };
}

async function open(page: Page, worker: MockWorker, url = URL) {
  serve(worker);
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(url);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
}

const btn = (page: Page, form: string) => page.getByTestId('chart-topbar').getByTestId(`formation-form-${form}`);
const eye = (page: Page, form: string) => page.getByTestId('chart-topbar').getByTestId(`formation-eye-${form}`);

test.describe('UI-31 Auge der gewählten Formation blendet die Zeichnung ein und aus', () => {
  test('Auge entfernt die Zeichnung, Auswahl und Badge bleiben, Adresse trägt, Name zeigt wieder', { tag: '@UI-31' }, async ({ page, worker }) => {
    await open(page, worker);
    const selected = page.getByTestId('chart-topbar').locator('button[data-testid^="formation-form-"][aria-pressed="true"]');
    await expect(selected).toHaveCount(1);
    const id = (await selected.getAttribute('data-testid'))!.replace('formation-form-', '');
    const badge = await btn(page, id).getByTestId('hit-badge').textContent();
    await expect(page.getByTestId('formation-overlay')).toBeVisible();
    await expect(page.getByTestId('formation-legend')).toBeAttached();
    await expect(eye(page, id)).toHaveAttribute('aria-pressed', 'true');

    await eye(page, id).click();
    await expect(page).toHaveURL(/hide=1/);
    await expect(page.getByTestId('formation-overlay')).toBeHidden();
    await expect(page.getByTestId('formation-legend')).toHaveCount(0);
    await expect(eye(page, id)).toHaveAttribute('aria-pressed', 'false');
    // the selection and the card stay (1215-A1.3)
    await expect(btn(page, id)).toHaveAttribute('aria-pressed', 'true');
    await expect(btn(page, id)).toHaveAttribute('data-hidden', '');
    await expect(btn(page, id).getByTestId('hit-badge')).toHaveText(badge!);

    await page.reload();
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(btn(page, id)).toHaveAttribute('data-hidden', '');
    await expect(page.getByTestId('formation-overlay')).toBeHidden();

    await eye(page, id).click();
    await expect(page).not.toHaveURL(/hide=1/);
    await expect(page.getByTestId('formation-overlay')).toBeVisible();
    await expect(eye(page, id)).toHaveAttribute('aria-pressed', 'true');

    // a click on the name of the selected formation does not hide it any more; on a hidden one it shows it again
    await btn(page, id).click();
    await expect(page).not.toHaveURL(/hide=1/);
    await expect(page.getByTestId('formation-overlay')).toBeVisible();
    await eye(page, id).click();
    await expect(page).toHaveURL(/hide=1/);
    await btn(page, id).click();
    await expect(page).not.toHaveURL(/hide=1/);
    await expect(page.getByTestId('formation-overlay')).toBeVisible();

    // another name selects its formation and drops `hide`
    await eye(page, id).click();
    const other = page.getByTestId('chart-topbar').locator(`button[data-testid^="formation-form-"]:not([data-testid="formation-form-${id}"])`).first();
    await other.click();
    await expect(page).not.toHaveURL(/hide=1/);
    await expect(other).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('formation-overlay')).toBeVisible();
  });
});
