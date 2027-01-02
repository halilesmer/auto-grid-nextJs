/**
 * UI-40 Glocke des Formationsalarms in der App-Leiste (1225-A1): links neben „Haberler“, auf jeder Seite. Ab 1024 px steht sie auf
 * /chart in der rechten Leiste (UI-45, formation-alarm-rail.spec.ts).
 * Die Kopfleiste des Charts trägt auf dem Desktop weder Glocke noch den Knopf „Koşullar“; die Bedingungen öffnet die rechte Leiste.
 */
import type { Page } from '@playwright/test';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, LIVE_ID, expect, test, type MockWorker } from '../fixtures/test';

const CHART = `/chart?account=${DEMO_ID}&symbol=EURUSD`;
const bell = (page: Page) => page.getByTestId('formation-alarm');
const seed = (worker: MockWorker) => {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
};

test.describe('UI-40 Glocke in der App-Leiste', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Auf jeder Seite außer /chart steht genau eine Glocke links neben „Haberler“ und öffnet das Alarm-Menü ganz im Fenster', { tag: '@UI-40' }, async ({ page, worker }) => {
    seed(worker);
    for (const path of ['/', `/stats?account=${DEMO_ID}`, '/backtest']) {
      await page.goto(path);
      await expect(bell(page), path).toHaveCount(1);
      const inNav = page.getByTestId('app-nav').getByTestId('formation-alarm');
      await expect(inNav, path).toBeEnabled();
      const b = (await inNav.boundingBox())!;
      const news = (await page.getByTestId('news-button').boundingBox())!;
      expect(b.x + b.width, path).toBeLessThanOrEqual(news.x);
      expect(Math.abs(b.y + b.height / 2 - (news.y + news.height / 2)), path).toBeLessThanOrEqual(1);
      await inNav.click();
      const panel = page.getByRole('dialog', { name: msg('formation.alarm.menu') });
      await expect(panel, path).toBeVisible();
      await expect.poll(async () => { const r = (await panel.boundingBox())!; return r.x >= 0 && r.x + r.width <= 1440 && r.y + r.height <= 900; }, { message: path }).toBe(true);
      // Nichts liegt über dem Panel (Leisten und Panels des Charts haben eigene Ebenen)
      const onTop = await panel.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [[r.left + 12, r.bottom - 12], [r.right - 12, r.bottom - 12], [r.right - 12, r.top + 60], [r.left + r.width / 2, r.top + r.height / 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
      });
      expect(onTop, path).toBe(true);
      await page.keyboard.press('Escape');
      await expect(panel, path).toHaveCount(0);
    }
  });

  test('Die Kopfleiste des Charts hat keine Glocke und keinen Knopf „Koşullar“; die Karte zeigt die Bedingungen', { tag: '@UI-40' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(CHART);
    const bar = page.getByTestId('chart-topbar');
    await expect(bar.getByTestId('formation-shot')).toBeVisible();
    await expect(bar.getByTestId('formation-alarm')).toHaveCount(0);
    await expect(page.getByTestId('formation-status-chip')).toHaveCount(0);
    await expect(page.getByTestId('chart-card-tab-conditions')).toBeVisible();
    await page.getByTestId('chart-rail-card').click();
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    await page.getByTestId('chart-rail-card').click();
    await expect(page.getByTestId('chart-card-tab-conditions')).toBeVisible();
  });

  test('Ein Vergangenheits-Stand sperrt die Glocke nur auf der Chartseite', { tag: '@UI-40' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(`${CHART}&at=2025-10-23T04:00`);
    await expect(bell(page)).toBeDisabled();
    await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page).toHaveURL(/\/stats/);
    await expect(bell(page)).toBeEnabled();
  });

  test('Kontowechsel außerhalb des Charts: das + der Alarm-Tabelle bietet die Produkte des neuen Kontos an', { tag: '@UI-40' }, async ({ page, worker }) => {
    seed(worker);
    worker.state.symbolsByAccount[LIVE_ID] = worker.state.symbols.filter((s) => s.name === 'EURUSD').map((s) => ({ ...s, name: 'GBPUSDm' }));
    await page.goto(CHART);
    await expect(page.getByTestId('timeframe-select')).toBeVisible();
    await expect.poll(() => worker.callsTo('GET', new RegExp(`/symbols/${DEMO_ID}$`)).length).toBeGreaterThan(0);
    await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page.getByTestId('stats-tab')).toBeVisible();
    await page.getByRole('combobox', { name: msg('account.select.aria') }).click();
    await page.getByRole('option', { name: /E2E Live/ }).click();
    await expect(page).toHaveURL(new RegExp(`account=${LIVE_ID}`));
    await bell(page).click();
    await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
    await page.getByTestId('alarm-add').click();
    await page.getByTestId('alarm-add-menu-extras').click();
    await expect(page.getByTestId('alarm-add-option-GBPUSDm')).toBeVisible();
    await expect(page.getByTestId('alarm-add-option-XAUUSD')).toHaveCount(0);
  });

  test('Telefon: im Chart steht die Glocke weiter in den Tastenzeilen, „Koşullar“ bleibt; andere Seiten sind unverändert', { tag: '@UI-40' }, async ({ page, worker }) => {
    seed(worker);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(CHART);
    await expect(page.getByTestId('chart-topbar').getByTestId('formation-alarm')).toBeVisible();
    await expect(bell(page)).toHaveCount(1);
    await expect(page.getByTestId('formation-status-chip')).toBeVisible();
    await page.goto('/');
    await expect(page.getByTestId('news-button')).toBeVisible();
    await expect(bell(page)).toBeHidden();
  });
});
