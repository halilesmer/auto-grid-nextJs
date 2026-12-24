/**
 * UI-11 Gemeinsame Chart-Ebenen (ChartView): System-RSI(7) steht auf jedem Chart, auch auf /chart frei
 * und im Setup-Modus. Sie werden aus den geschlossenen Kerzen des Charts gerechnet und lassen sich im Menü
 * „Ebenen“ (UI-13) ein- und ausschalten. Plan: docs/journal/2026-11-01-unified-chart-page.md.
 */
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';

const SETUP = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H1`;
const FREE = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=7d`;

async function openOverlays(page: Page) {
  await page.getByRole('button', { name: msg('cw.layers'), exact: true }).click();
}

/** Höhe jedes Chart-Bereichs in px, Kerzen-Bereich zuerst (lightweight-charts zeichnet eine Tabellenzeile je Bereich) */
const paneHeights = (page: Page) => page.getByTestId('chart-workspace').locator('table').first().evaluate(table =>
  [...table.querySelectorAll('tr')].filter(row => row.querySelector('canvas') && row.children.length === 3).map(row => Math.round(row.getBoundingClientRect().height)).slice(0, -1));

for (const [name, url] of [['frei', FREE], ['Setup', SETUP]] as const) {
  test.describe(`UI-11 ${name}`, () => {
    test('RSI(7) steht als System-Fenster unter den Kerzen', { tag: '@UI-11' }, async ({ page, worker }) => {
      void worker;
      await page.goto(url);
      const chart = page.getByTestId('analysis-chart');
      await expect(chart).toHaveAttribute('data-bars', /^[1-9]\d*$/);
      await expect(chart).toHaveAttribute('data-system-panes', '2');
      await expect(chart).toHaveAttribute('data-rsi-visible', 'true');
    });

    test('Der Schalter „RSI“ blendet das Fenster aus und wieder ein; es gibt keinen Wave-Schalter mehr', { tag: '@UI-11' }, async ({ page, worker }) => {
      void worker;
      await page.goto(url);
      const chart = page.getByTestId('analysis-chart');
      await expect(chart).toHaveAttribute('data-rsi-visible', 'true');
      await openOverlays(page);
      await expect(page.locator('#layer-wave')).toHaveCount(0);
      const rsi = page.locator('#layer-rsi');
      await expect(rsi).toHaveAttribute('aria-checked', 'true');
      await rsi.click();
      await expect(chart).toHaveAttribute('data-rsi-visible', 'false');
      await rsi.click();
      await expect(chart).toHaveAttribute('data-rsi-visible', 'true');
    });
  });
}

for (const [name, url] of [['frei', FREE], ['Setup', SETUP]] as const) {
  test.describe(`UI-11 ${name}: Ein Bereich pro Ebene`, () => {
    test('Eine ausgeschaltete Ebene belegt keinen Platz; beim Einschalten kommt ihr Bereich ganz nach unten', { tag: '@UI-11' }, async ({ page, worker }) => {
      worker.userPrefs.admin = { chart_osc_scope: { mode: 'product' } }; // USR-17: the pane order is a per-product record in this mode
      await page.goto(url);
      const chart = page.getByTestId('analysis-chart');
      await expect(chart).toHaveAttribute('data-system-panes', '2');
      await expect.poll(async () => (await paneHeights(page)).length).toBeGreaterThanOrEqual(2);
      const before = await paneHeights(page);
      await openOverlays(page);
      await page.locator('#layer-rsi').click();
      await expect(chart).toHaveAttribute('data-system-panes', '1');
      await expect.poll(async () => (await paneHeights(page)).length).toBe(before.length - 1);
      await expect.poll(async () => (await paneHeights(page))[0]).toBeGreaterThan(before[0]);
      await expect(page.locator('[data-system-row]')).toHaveCount(0);
      await page.locator('#layer-rsi').click();
      await expect(chart).toHaveAttribute('data-system-panes', '2');
      await expect.poll(async () => (await paneHeights(page)).length).toBe(before.length);
      // Neu eingeschaltet: RSI(7) steht unter dem EWO des Nutzers
      const rsi = (await page.locator('[data-system-row="rsi"]').boundingBox())!;
      const ewo = (await page.locator('[data-indicator-row="EWO"]').boundingBox())!;
      expect(rsi.y).toBeGreaterThan(ewo.y);
    });

    test('Eine gespeicherte, ausgeschaltete Ebene wird beim Laden gar nicht erst aufgebaut', { tag: '@UI-11' }, async ({ page, worker }) => {
      void worker;
      await page.goto(url);
      const chart = page.getByTestId('analysis-chart');
      await expect(chart).toHaveAttribute('data-system-panes', '2');
      const before = (await paneHeights(page)).length;
      await openOverlays(page);
      await page.locator('#layer-rsi').click();
      await expect(chart).toHaveAttribute('data-system-panes', '1');
      await page.reload();
      await expect(chart).toHaveAttribute('data-bars', /^[1-9]\d*$/);
      await expect(chart).toHaveAttribute('data-system-panes', '1');
      await expect.poll(async () => (await paneHeights(page)).length).toBe(before - 1);
      await expect(page.locator('[data-system-row="rsi"]')).toHaveCount(0);
    });
  });
}

test.describe('UI-11 Nutzer-Indikatoren', () => {
  test('Der erste Klick auf einen Ebenen-Schalter lässt RSI 14 und EWO eines neuen Charts stehen', { tag: '@UI-11' }, async ({ page, worker }) => {
    void worker;
    await page.goto(FREE);
    const values = page.getByTestId('workspace-indicator-values');
    await expect(values).toContainText('EWO');
    await expect(values).toContainText('RSI');
    await openOverlays(page);
    await page.locator('#layer-rsi').click();
    await page.locator('#layer-rsi').click();
    await expect(values).toContainText('EWO');
    await expect(values).toContainText('RSI');
    await page.reload();
    await expect(values).toContainText('EWO');
    await expect(values).toContainText('RSI');
  });
});

test.describe('UI-11 schmale Breite', () => {
  for (const [name, url] of [['frei', FREE], ['Setup', SETUP]] as const) {
    test(`${name}: unter 71 rem enden die Fenster über der Werkzeugkarte, darüber stehen sie neben der Kopfleiste`, { tag: '@UI-11' }, async ({ page, worker }) => {
      void worker;
      // The rule is about the chart width: the side bar of the one chart starts open from 1024 px and takes 288 px, so it is closed here
      await page.addInitScript(() => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify({ open: false, tab: 'conditions' })));
      for (const [width, narrow] of [[375, true], [720, true], [1440, false]] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(url);
        await expect(page.getByTestId('analysis-chart')).toHaveAttribute('data-system-panes', '2');
        const box = (id: string) => page.getByTestId(id).boundingBox().then(b => b!);
        const bottomOf = async (id: string) => { const b = await box(id); return b.y + b.height; };
        const workspaceBottom = await bottomOf('chart-workspace');
        if (width === 375) {
          // Telefon-Anordnung (UI-39): unter dem Chart steht die untere Tastenleiste, die geschlossene Karte nimmt keinen Platz
          await expect(page.getByTestId('chart-floating-card')).toHaveCount(0);
          await expect.poll(async () => (await box('phone-bottom')).y - (await bottomOf('analysis-chart'))).toBeGreaterThanOrEqual(0);
          expect((await box('phone-bottom')).y - (await bottomOf('analysis-chart'))).toBeLessThanOrEqual(24);
          expect((await box('analysis-chart')).height).toBeGreaterThan(300);
        } else if (narrow) {
          // Die Fläche endet über der Karte, die Lücke ist klein, und die Fläche ist nicht auf null gefallen
          await expect.poll(async () => (await box('workspace-toolbar')).y - (await bottomOf('analysis-chart'))).toBeGreaterThanOrEqual(0);
          // Die zugeklappte Setup-Karte hat einen eigenen Streifen über den Werkzeugen (--floating-card, UI-12)
          const card = await page.getByTestId('formation-main').evaluate(el => parseFloat(el.style.getPropertyValue('--floating-card')) || 0);
          // Obergrenze: höchstens die Höhe der Karte plus 4 px Abstand und 4 px Toleranz
          // Auch ein Symbol ohne Setup hat die Karte (mit dem Hinweis „kein Setup“, UI-22), also gilt die Grenze für beide
          expect(card).toBeLessThanOrEqual((await box('chart-floating-card')).height + 8);
          expect((await box('workspace-toolbar')).y - (await bottomOf('analysis-chart'))).toBeLessThanOrEqual(24 + card);
          expect((await box('analysis-chart')).height).toBeGreaterThan(300);
        } else await expect.poll(async () => workspaceBottom - (await bottomOf('analysis-chart'))).toBeLessThanOrEqual(1);
      }
    });
  }
});

/**
 * React meldet doppelte Schlüssel nur auf der Konsole, und nur im Dev-Build: im Produktions-Build dieses Laufs bleibt der Test grün.
 * Er greift gegen `next dev` (E2E_REUSE=1 E2E_PORT=<Port>, Server mit NEXT_PUBLIC_API_URL=http://mock-worker.test).
 */
for (const [name, url] of [['frei', FREE], ['Setup', SETUP], ['Formation', `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`]] as const) {
  test(`UI-11 ${name}: Legende meldet keine doppelten React-Schlüssel`, { tag: '@UI-11' }, async ({ page, worker }) => {
    void worker;
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(url);
    await expect(page.getByTestId('oscillator-controls')).toBeAttached();
    await expect(page.locator('[data-system-row="rsi"]')).toHaveCount(1);
    await page.waitForTimeout(500);
    expect(errors.filter(text => /same key/.test(text))).toEqual([]);
  });
}
