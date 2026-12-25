/**
 * Seite /formasyon: Suche über alle Formationen und Zeiteinheiten, Zeiteinheit- und Formationsleiste mit Treffer-Badges,
 * Kandidaten-Liste, Checkliste und Chart-Overlay. Die Kerzen sind echte H4-Kerzen (e2e/fixtures/formation/gar-buy-h4-01.json),
 * die der Mock-Worker fest ausliefert; die Reihe endet am 2025-11-17 12:00 (Brokerzeit).
 * FRM-51 Favoriten-Knopf Takip · FRM-37 Seitenleiste mit Reitern · FRM-18 Leisten und Badges · FRM-19 Liste und Checkliste · FRM-20 Chart-Overlay · FRM-21 Hintergrundsuche · FRM-22 schmale Ansicht · FRM-25 freie Produktwahl · FRM-26 Bild der Formation · FRM-27 Formationsalarm · FRM-28 Favoriten-Fahne · FRM-29 Favoriten-Suche und Seitenleiste · FRM-31 laufende Kerze · FRM-32 Meldungsverlauf · FRM-35 Wave-Unterfenster · FRM-45 Schalter Formasyon çizimleri
 */
import { readFileSync } from 'node:fs';
import { noPriceClock } from '../fixtures/no-price-clock';
import { chartReady } from '../fixtures/chart-ready';
import { rightClickChartCanvas } from '../fixtures/chart-alarm';
import type { Page } from '@playwright/test';
import { parseFixture } from '../../src/lib/formation/fixture';
import { SCAN_FORMATIONS } from '../../src/lib/formation/scan';
import { groupZones, makeZone } from '../fixtures/data';
import { harmonic } from '../fixtures/formation-harmonic';
import { H4, barsOf, zig } from '../fixtures/formation-rows';
import { openCardTab } from '../fixtures/card';
import { msg, type MessageKey } from '../fixtures/i18n';
import { setLanguage } from '../fixtures/header';
import { DEMO_ID, LIVE_ID, ZONE_ID, expect, test, type MockWorker } from '../fixtures/test';
import { named, seedFixtureTrend, trendOf } from '../fixtures/formation-trend';

// Formationen rechnen auf dem Trendzug des Nutzers (FRM-41); die Fixtures zeigen ihre Formation mit FIXTURE_TREND
test.beforeEach(({ page }) => seedFixtureTrend(page, trendOf(fixtureBars)));
// Tests here move the fake clock by minutes: the price clock timer would run hundreds of times (ANA-28)
test.beforeEach(({ page }) => noPriceClock(page));


/** "Anzeigen" button of the alarm card. The "search done" card (1114-A1) has a button with the same Turkish name, so the locator skips that card */
const alarmShow = (page: Page) =>
  page.getByRole('status').filter({ hasNotText: msg('formation.ask.done', { symbol: '' }).replace(/^[:\s]+/, '') }).getByRole('button', { name: msg('formation.alarm.show'), exact: true });

const URL = `/chart?account=${DEMO_ID}&zone=${ZONE_ID}`;
const NOW = Date.UTC(2025, 10, 17, 12) / 1000;

const fixtureBars = named('e2e/fixtures/formation/gar-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/gar-buy-h4-01.json', 'utf-8')))).bars;
/** Kerzen der Fixture, die zum Zeitpunkt `now` geschlossen sind */
const rowsUntil = (now: number, bars = fixtureBars) => bars.filter((b) => b.time + 14400 <= now).map((b) => [b.time, b.open, b.high, b.low, b.close]);
/** Mit diesem Zeitpunkt steht in der Fixture ein ABCD im Aufbau: C ist da, das Ziel von D noch nicht erreicht */
const FORMING_NOW = 1761192000;
/** Verkauf-Deep-Crab mit B bei 0.967, gültig zum Zeitpunkt DEEP_CRAB_NOW (FRM-14) */
const deepCrabBars = named('e2e/fixtures/formation/crb-deep-h4-02.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/crb-deep-h4-02.json', 'utf-8')))).bars;
const DEEP_CRAB_NOW = Date.UTC(2025, 10, 26, 8) / 1000;

/** H4 aus der Fixture, M15 mit einer Kerze (legt den Suchzeitpunkt fest), die übrigen Zeiteinheiten leer */
function serveFixture(worker: MockWorker, now: number, bars = fixtureBars) {
  // Symbol der Zone = Symbol der Fixture, sonst passt die Pip-Größe (GAR-03) nicht zu den Kerzen
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const rows = rowsUntil(now, bars);
  const last = rows[rows.length - 1];
  worker.state.ratesSeries = { D1: [], H4: rows, H1: [], M15: [[now - 900, last[4], last[4], last[4], last[4]]] };
}

async function openPage(page: Page, worker: MockWorker, url = URL, now = NOW, bars = fixtureBars) {
  serveFixture(worker, now, bars);
  await seedFixtureTrend(page, trendOf(bars), true);
  await page.goto(url);
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  // Die Suche ist fertig, wenn ihre Rechenzeit am Seitenelement steht
  await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
}

/** Reserve unter dem Chart in px: unter 71 rem Containerbreite endet der Chart über der Werkzeugkarte (UI-11), sonst 0 */
const cardReserve = async (page: Page) => {
  const reserve = await page.getByTestId('chart-workspace').evaluate(el => parseFloat(el.style.getPropertyValue('--workspace-card')));
  // Die Reserve muss gesetzt sein, und der Chart endet über der Werkzeugkarte (nicht nur rechnerisch)
  expect(reserve).toBeGreaterThan(0);
  const chart = (await page.getByTestId('formation-chart').boundingBox())!, card = (await page.getByTestId('workspace-toolbar').boundingBox())!;
  expect(chart.y + chart.height).toBeLessThanOrEqual(card.y);
  // The closed setup card (1107-A21, step U4-4a) holds its own strip under lg: its height is reserved as well (`--floating-card`)
  const floating = await page.getByTestId('formation-main').evaluate(el => parseFloat(el.style.getPropertyValue('--floating-card')) || 0);
  return reserve + floating;
};

/** Das Alarmmenü öffnet auf dem Verlauf; Schalter, Formationen und Alarm-Produkte stehen auf dem Reiter Einstellungen */
async function openAlarmSettings(page: Page) {
  await page.getByTestId('formation-alarm').click();
  await page.getByRole('tab', { name: new RegExp(`^${msg('formation.alarm.tab.settings')}`) }).click();
}

test('Chart-Werkzeuge bleiben nach Formationswechsel ohne veraltete Chart-Zugriffe bedienbar', { tag: ['@ANA-17', '@FRM-20'] }, async ({ page, worker }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openPage(page, worker, `${URL}&form=GAR`);
  for (const form of ['BAT', 'ABCD', 'GAR']) {
    await page.getByTestId(`formation-form-${form}`).click();
    // ABCD is the default and is therefore omitted from the URL.
    await expect(page.getByTestId(`formation-form-${form}`)).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('workspace-settings').click();
    await expect(page.getByTestId('chart-workspace-settings')).toBeVisible();
    await page.getByRole('button', { name: msg('cw.cancel'), exact: true }).click();
  }
  expect(errors).toEqual([]);
});

test.describe('FRM-18 Zeiteinheit- und Formationsleiste', () => {
  test('Badges zählen gültige und im Aufbau stehende Treffer, ungültige zählen nicht', { tag: '@FRM-18' }, async ({ page, worker }) => {
    await openPage(page, worker);
    // Die Fixture liefert auf H4 eine gültige Gartley und eine Bat im Aufbau
    await expect(page.getByTestId('formation-form-GAR').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('formation-form-BAT').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('timeframe-H4').getByTestId('hit-badge')).toBeVisible();
    await expect(page.getByTestId('timeframe-M15').getByTestId('hit-badge')).toHaveCount(0);
  });

  test('Die Formationsreihe zeigt nur Treffer der gewählten Zeiteinheit; mit der Zeiteinheit H4 erscheint die Gartley', { tag: '@FRM-18' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&tf=M15`);
    await expect(page.getByTestId('formation-form-GAR')).toHaveCount(0);
    await expect(page.getByTestId('formation-forms-empty')).toContainText(msg('chart.formation.noneTf'));
    await page.getByTestId('timeframe-H4').click();
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('formation-form-GAR').click();
    await expect(page).toHaveURL(/form=GAR/);
  });

  test('Libra steht in der Leiste: gültige Kauf-Libra mit Badge, Checkliste und erreichtem Punkt K', { tag: ['@FRM-18', '@FRM-09'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/lib-gone-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/lib-gone-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=LIB`, 1763064000, bars);
    await expect(page.getByTestId('formation-form-LIB')).toContainText(msg('formation.form.LIB'));
    await expect(page.getByTestId('formation-form-LIB').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="LIB-12"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="LIB-13"]')).toHaveAttribute('data-state', 'clear');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-final-point', 'done');
  });

  test('Die Legende nennt den Zickzack nur, wenn die Formation ihn zeichnet: Libra ohne, Gartley mit', { tag: ['@FRM-19', '@FRM-09'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/lib-gone-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/lib-gone-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=LIB`, 1763064000, bars);
    await expect(page.getByTestId('candidate-item').first()).toBeVisible();
    await expect(page.getByTestId('formation-legend')).toContainText(msg('formation.legend.ratio'));
    await expect(page.getByTestId('formation-legend')).not.toContainText(msg('formation.legend.zigzag', { points: '' }).trim());
    await page.goto(`${URL}&form=GAR`);
    await expect(page.getByTestId('formation-legend')).toContainText(msg('formation.legend.zigzag', { points: '' }).trim());
  });

  test('Kopf-Schulter mit Bruch, aber nicht messbarer Pflicht: der Hinweis sagt „erreicht, Bestätigung steht aus“ und nennt die Regel', { tag: ['@FRM-19', '@FRM-10'] }, async ({ page, worker }) => {
    // Bruch vor Kerze 20: OBO-12 hat keine 20 Kerzen Vorlauf, das Urteil bleibt im Aufbau
    const start = 1760000000 - (1760000000 % H4);
    const rows = zig([100, 120, 108, 135, 120, 150, 121, 136, 110], 2, 3);
    const bars = barsOf(rows, H4, start);
    await openPage(page, worker, `${URL}&form=OBO`, start + rows.length * H4, bars);
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
    const note = page.getByTestId('formation-checklist').getByTestId('checklist-note');
    await expect(note).toContainText(msg('formation.note.held', { point: 'B' }));
    await expect(note).toContainText(msg('formation.note.unmeasurable', { ids: 'OBO-12' }));
    await expect(note).not.toContainText(msg('formation.note.forming', { point: 'B' }));
    // Der Chart zeigt B ebenfalls als erreicht: kein „B?“, kein offener Kreis, B an der Bruchkerze
    const overlay = page.getByTestId('formation-overlay');
    await expect(overlay.locator('text', { hasText: /^B$/ })).toHaveCount(1);
    await expect(overlay.locator('text', { hasText: 'B?' })).toHaveCount(0);
  });

  test('Kopf-Schulter steht in der Leiste: gültige OBO mit Badge, Checkliste und erreichtem Punkt B', { tag: ['@FRM-18', '@FRM-10'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/obo-sell-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/obo-sell-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=OBO`, 1763755200, bars);
    await expect(page.getByTestId('formation-form-OBO')).toContainText(msg('formation.form.OBO'));
    await expect(page.getByTestId('formation-form-OBO').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="OBO-11"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="OBO-13"]')).toHaveAttribute('data-state', 'clear');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-final-point', 'done');
  });

  test('Kopf-Schulter im Aufbau ohne fertige rechte Schulter bekommt kein Badge', { tag: ['@FRM-18', '@FRM-10'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/abcd-double-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/abcd-double-h4-01.json', 'utf-8')))).bars;
    // Zum Reihenende steht dort eine Kopf-Schulter im Aufbau mit LS, K und beiden Nackenpunkten, aber ohne rechte Schulter
    await openPage(page, worker, `${URL}&form=OBO`, bars[bars.length - 1].time + 14400, bars);
    await expect(page.getByTestId('formation-form-OBO')).toBeVisible();
    await expect(page.getByTestId('formation-form-OBO').getByTestId('hit-badge')).toHaveCount(0);
  });

  test('Trendfortsetzung steht in der Leiste: gültiges Dreieck mit Badge, Checkliste (fremde Unterform inaktiv) und erreichtem Punkt B', { tag: ['@FRM-18', '@FRM-11'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/tdf-tri-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/tdf-tri-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=TDF`, 1769644800, bars);
    await expect(page.getByTestId('formation-form-TDF')).toContainText(msg('formation.form.TDF'));
    await expect(page.getByTestId('formation-form-TDF').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="TDF-16"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="TDF-19"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="TDF-10"]')).toHaveAttribute('data-state', 'inactive');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-final-point', 'done');
  });

  test('2618 steht in der Leiste: gültiges 2618 mit Badge, Checkliste und erreichter Berührung K', { tag: ['@FRM-18', '@FRM-08'] }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/f2618-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/f2618-buy-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=2618`, 1761811200, bars);
    await expect(page.getByTestId('formation-form-2618')).toContainText(msg('formation.form.2618'));
    await expect(page.getByTestId('formation-form-2618').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="2618-05"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-testid="check-row"][data-rule-id="2618-09"]')).toHaveAttribute('data-state', 'clear');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-final-point', 'done');
  });

  test('Ohne Treffer steht der Leerzustand statt einer Checkliste', { tag: '@FRM-18' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&tf=M15`);
    await expect(page.getByTestId('formation-forms-empty')).toContainText(msg('chart.formation.noneTf'));
    await expect(page.getByTestId('formation-overlay')).toHaveCount(0);
    await expect(page.getByTestId('formation-checklist')).toHaveCount(0);
    await expect(page.getByTestId('candidate-empty')).toBeVisible();
  });
});

/** Die Legende der Checkliste steht in einem (i)-Tooltip; er geht beim Hover auf das Symbol auf */
async function showLegend(page: Page) {
  await page.getByTestId('checklist-legend-hint').getByTestId('field-hint').hover();
  return page.getByTestId('checklist-legend');
}

/** Stand der Seitenleiste vor dem ersten Laden setzen (sonst gilt der Startwert des ersten Besuchs) */
async function storeSidebar(page: Page, state: { open: boolean; tab: 'conditions' | 'favorites' | 'overview' | 'trades' }) {
  await page.addInitScript((value) => localStorage.setItem('grid-robot-formation-sidebar', JSON.stringify(value)), state);
}

/** Die Karte (U4-4b, ab lg Leiste + Panel seit 1107-A21.22): bei Bedarf öffnen und den Reiter wählen; Favoriten sind ab lg ein eigenes Panel */
async function showCardTab(page: Page, id: 'conditions' | 'favorites' | 'overview' | 'trades') {
  await openCardTab(page, id);
}

test.describe('FRM-19 Kandidaten-Liste und Checkliste', () => {
  test('Liste zeigt Urteil, Checkliste Pflicht/Verstärkung/Ausschluss mit Zählern und Zuständen', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const item = page.getByTestId('candidate-item');
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');

    const list = page.getByTestId('formation-checklist');
    await expect(list.getByTestId('group-required')).toBeVisible();
    await expect(list.getByTestId('group-bonus')).toBeVisible();
    await expect(list.getByTestId('group-exclusion')).toBeVisible();
    await expect(list.getByTestId('score-required')).toContainText(/\d+\/\d+/);
    // Zustand nie nur als Farbe: jede Zeile trägt ein Symbol mit Beschriftung
    const rows = list.getByTestId('check-row');
    expect(await rows.count()).toBeGreaterThan(10);
    // Ausschluss: ✓ heißt „nicht ausgelöst“; der Hinweis steht am Gruppenkopf und in der Legende
    await expect(list.getByTestId('exclusion-note')).toHaveText(msg('formation.group.exclusion.note'));
    await expect(await showLegend(page)).toContainText(msg('formation.legend.clear'));
    for (const state of ['met', 'unmet', 'clear']) {
      await expect(rows.and(page.locator(`[data-state="${state}"]`)).first().getByRole('img')).toHaveAttribute('aria-label', msg(`formation.state.${state}` as MessageKey));
    }
    // Marke „Annahme“ steht an Zeilen mit Status assumption
    await expect(list.getByTestId('check-row').getByText(msg('formation.mark.assumption'), { exact: true }).first()).toBeVisible();
  });

  test('Marken der Checkliste sind ausgeschriebene Wörter (mindestens 4 Zeichen), der Hinweis der Annahme nennt keine Datei', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const list = page.getByTestId('formation-checklist');
    const marks = list.getByTestId('check-row').locator('span.cursor-help').filter({ hasText: /\S/ });
    const count = await marks.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      expect((await marks.nth(i).innerText()).trim().length).toBeGreaterThanOrEqual(4);
    }
    const assumption = list.getByTestId('check-row').getByText(msg('formation.mark.assumption'), { exact: true }).first();
    await assumption.hover();
    const tip = page.getByRole('tooltip').filter({ hasText: msg('formation.mark.assumption.hint') });
    await expect(tip).toBeVisible();
    expect(await tip.innerText()).not.toContain('.ts');
  });

  test('Die Regel-ID steht nicht in der Zeile, sondern im Hinweis der Zeile (Hover und Tastaturfokus)', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const list = page.getByTestId('formation-checklist');
    const rows = list.getByTestId('check-row');
    const count = await rows.count();
    expect(count).toBeGreaterThan(10);
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const id = (await row.getAttribute('data-rule-id'))!;
      // Sichtbarer Text der Zeile ohne die Kennung (ohne ID-Muster am Ende wie „GAR-07“)
      expect(await row.innerText()).not.toContain(id);
    }
    const row = list.locator('[data-testid="check-row"][data-rule-id="GAR-03"]');
    await row.hover();
    await expect(page.getByRole('tooltip')).toHaveText(msg('formation.rule.id.hint', { id: 'GAR-03' }));
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await row.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tooltip')).toHaveText(msg('formation.rule.id.hint', { id: 'GAR-03' }));
  });

  test('Der Hinweis der Zeile öffnet links neben der Zeile und verdeckt keine Zeile (1440 px, Hover und Tastaturfokus)', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page, worker, `${URL}&form=GAR`);
    const list = page.getByTestId('formation-checklist');
    const rows = list.getByTestId('check-row');
    const row = list.locator('[data-testid="check-row"][data-rule-id="GAR-03"]');
    const check = async () => {
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeVisible();
      const tb = (await tip.boundingBox())!;
      const rb = (await row.boundingBox())!;
      expect(tb.x + tb.width).toBeLessThanOrEqual(rb.x);
      expect(tb.x).toBeGreaterThanOrEqual(0);
      expect(tb.y).toBeGreaterThanOrEqual(0);
      expect(tb.x + tb.width).toBeLessThanOrEqual(1440);
      expect(tb.y + tb.height).toBeLessThanOrEqual(900);
      const count = await rows.count();
      for (let i = 0; i < count; i++) {
        const b = (await rows.nth(i).boundingBox())!;
        const overlap = tb.x < b.x + b.width && tb.x + tb.width > b.x && tb.y < b.y + b.height && tb.y + tb.height > b.y;
        expect(overlap, `Zeile ${i}`).toBe(false);
      }
    };
    await row.hover();
    await check();
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await row.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await check();
  });

  test('Jede Zeile füllt die Breite der Liste und die Werte stehen bündig am rechten Rand (auch bei kurzem und langem Text)', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const list = page.getByTestId('formation-checklist');
    const rows = list.getByTestId('check-row');
    const count = await rows.count();
    // Zeilen mit Wert; der Wert ist die letzte Spalte der Zeile
    const measured: { textLen: number; valueRight: number; rowWidth: number; sectionWidth: number; rowRight: number; sectionRight: number }[] = [];
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const value = row.locator(':scope > span').last().locator('span');
      if ((await value.count()) === 0) continue;
      const [rb, vb, text, sb] = await Promise.all([
        row.boundingBox(),
        value.first().boundingBox(),
        row.locator(':scope > span').nth(1).innerText(),
        row.locator('xpath=ancestor::section[1]').boundingBox(),
      ]);
      measured.push({ textLen: text.length, valueRight: vb!.x + vb!.width, rowWidth: rb!.width, sectionWidth: sb!.width, rowRight: rb!.x + rb!.width, sectionRight: sb!.x + sb!.width });
    }
    expect(measured.length).toBeGreaterThanOrEqual(2);
    // Zeilen mit unterschiedlicher Textbreite
    expect(Math.max(...measured.map((m) => m.textLen)) - Math.min(...measured.map((m) => m.textLen))).toBeGreaterThan(20);
    const first = measured[0];
    for (const m of measured) {
      expect(Math.abs(m.rowWidth - m.sectionWidth)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.valueRight - first.valueRight)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.rowRight - m.sectionRight)).toBeLessThanOrEqual(1);
    }
  });

  test('Bat im Aufbau trägt das Urteil der Bibliothek, D ist bereits erreicht', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=BAT`);
    await expect(page.getByTestId('candidate-item').getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-final-point', 'done');
  });

  test('Nicht messbare Bedingung: gestricheltes Symbol mit Beschriftung', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=ABCD`);
    const row = page.locator('[data-testid="check-row"][data-rule-id="ABCD-14"]');
    await expect(row).toHaveAttribute('data-state', 'unmeasurable');
    await expect(row.getByRole('img')).toHaveAttribute('aria-label', msg('formation.state.unmeasurable'));
  });

  test('Deep Crab: Crab-Bedingungen sind grau mit „gilt nicht“, kein rotes Kreuz, Pflicht zählt ohne sie', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=CRB`, DEEP_CRAB_NOW, deepCrabBars);
    // 1209-A16.1 giriş kuralı: D ist berührt, ohne tiefere Zeiteinheit wartet der Einstieg auf die Umkehrkerze (im Aufbau); Variante und Pflicht gelten wie bisher
      await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
    const list = page.getByTestId('formation-checklist');
    for (const id of ['CRB-06', 'CRB-07', 'CRB-10']) {
      const row = list.locator(`[data-testid="check-row"][data-rule-id="${id}"]`);
      await expect(row).toHaveAttribute('data-state', 'inactive');
      await expect(row.getByRole('img')).toHaveAttribute('aria-label', msg('formation.state.inactive'));
      await expect(row).toContainText(msg('formation.mark.inactive'));
    }
    await expect(list.locator('[data-rule-id="CRB-08"]')).toHaveAttribute('data-state', 'met');
    await expect(list.locator('[data-state="excluded"]')).toHaveCount(0);
    await expect(list.getByTestId('score-required')).toContainText('5/5');
    await expect(list.getByTestId('score-bonus')).toContainText('/6');
    await expect(await showLegend(page)).toContainText(msg('formation.legend.inactive'));
    await list.locator('[data-rule-id="CRB-07"]').getByText(msg('formation.mark.inactive')).hover();
    await expect(page.getByText(msg('formation.mark.inactive.hint'))).toBeVisible();
  });

  test('Ungültige Crab mit fester Variante: der Hinweis nennt nur die verfehlte Pflicht, nicht die Bedingungen der anderen Variante', { tag: '@FRM-19' }, async ({ page, worker }) => {
    // Crab mit B an 0.6, aber C nur an 0.167 von A → B: CRB-02 fehlt, die inaktive Pflicht CRB-08 ist ebenfalls ☐
    const bars = barsOf(harmonic([100, 130, 112, 115, 81.4], [10, 40, 6, 3]), H4, 118_000 * H4);
    await openPage(page, worker, `${URL}&form=CRB`, bars[bars.length - 1].time + H4, bars);
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'invalid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-rule-id="CRB-08"]')).toHaveAttribute('data-state', 'inactive');
    await expect(list.getByText(msg('formation.note.invalid', { ids: 'CRB-02' }), { exact: true })).toBeVisible();
  });

  test('Ungültiges Doppeltop mit fehlendem Signal: der Hinweis nennt nur den ausgelösten Ausschluss CDT-15, nicht CDT-12 und CDT-13', { tag: '@FRM-19' }, async ({ page, worker }) => {
    const bars = named('e2e/fixtures/formation/cdt-top-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/cdt-top-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=CDT`, Date.UTC(2025, 9, 8, 0) / 1000, bars);
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'invalid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.locator('[data-rule-id="CDT-12"]')).toHaveAttribute('data-state', 'unmet');
    await expect(list.getByText(msg('formation.note.invalid', { ids: 'CDT-15' }), { exact: true })).toBeVisible();
  });

  test('Pflicht nicht messbar: der Treffer bleibt im Aufbau, der Hinweis nennt die Regel und hat einen Tooltip', { tag: '@FRM-19' }, async ({ page, worker }) => {
    // Kauf-Cypher mit allen Pflichten bis auf CYP-02: auf H4 fehlt die D1-Reihe, die Seite liefert sie hier leer
    const bars = named('e2e/fixtures/formation/cyp-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/cyp-buy-h4-01.json', 'utf-8')))).bars;
    await openPage(page, worker, `${URL}&form=CYP`, Date.UTC(2025, 11, 17, 0) / 1000, bars);
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
    const list = page.getByTestId('formation-checklist');
    await expect(list.getByText(msg('formation.note.unmeasurable', { ids: 'CYP-02' }), { exact: true })).toBeVisible();
    await list.getByTestId('checklist-note').getByTestId('field-hint').hover();
    await expect(page.getByText(msg('formation.note.unmeasurable.hint'))).toBeVisible();
  });

  test('Cypher auf D1: CYP-02 misst gegen W1 aus D1, gültig ohne Hinweis und ohne nicht messbare Pflicht', { tag: ['@FRM-19', '@FRM-34'] }, async ({ page, worker }) => {
    // Dieselben Kerzen als D1 gelesen; sie enden am heutigen Brokertag, weil die Seite nur die letzten 400 Tage als D1 zeigt. W1 entsteht daraus (Befund 16, Variante A)
    const fixture = named('e2e/fixtures/formation/cyp-buy-h4-01.json', parseFixture(JSON.parse(readFileSync('e2e/fixtures/formation/cyp-buy-h4-01.json', 'utf-8')))).bars;
    const count = fixture.findIndex((b) => b.time >= Date.UTC(2025, 11, 17, 0) / 1000);
    const now = Math.floor((Date.now() / 1000 + worker.state.brokerOffset) / 86400) * 86400;
    const rows = fixture.slice(0, count).map((b, i) => [now - (count - i) * 86400, b.open, b.high, b.low, b.close]);
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
    worker.state.ratesSeries = { D1: rows, H4: [], H1: [], M15: [[now - 900, rows[rows.length - 1][4], rows[rows.length - 1][4], rows[rows.length - 1][4], rows[rows.length - 1][4]]] };
    await seedFixtureTrend(page, trendOf(fixture), true);
    await page.goto(`${URL}&form=CYP&tf=D1`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByTestId('candidate-item').first().getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'valid');
    const list = page.getByTestId('formation-checklist');
    await expect(list.getByTestId('score-required')).not.toContainText(msg('formation.score.unmeasurable', { n: 1 }));
    await expect(list.getByTestId('checklist-note')).toHaveCount(0);
    await expect(list).not.toContainText(msg('formation.note.unmeasurable', { ids: 'CYP-02' }));
  });

  test('Ohne inaktive Zeile fehlt die Legendenzeile dazu', { tag: '@FRM-19' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const legend = await showLegend(page);
    await expect(legend).toContainText(msg('formation.legend.clear'));
    await expect(legend).not.toContainText(msg('formation.legend.inactive'));
  });
});

test.describe('FRM-45 Schalter Formasyon çizimleri', () => {
  test('Der Schalter steht in der Symbolleiste, blendet die Zeichnungen aus und ein und fehlt im Menü „Ebenen“', { tag: '@FRM-45' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const toggle = page.getByRole('button', { name: msg('cw.overlayFormations'), exact: true });
    const overlay = page.getByTestId('formation-overlay'), drawings = overlay.locator('[data-drawing]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(drawings.first()).toBeAttached();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(overlay).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay).toBeVisible();
    await page.getByRole('button', { name: msg('cw.layers'), exact: true }).click();
    await expect(page.locator('#layer-rsi')).toBeVisible();
    await expect(page.locator('#overlay-formations')).toHaveCount(0);
  });

  test('Auf einer Zeiteinheit ohne Formationen (M5) gibt es den Schalter nicht', { tag: '@FRM-45' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await page.goto(`/chart?account=${DEMO_ID}&symbol=EURUSD&tf=M5`);
    await expect(page.getByTestId('chart-workspace')).toBeVisible();
    await expect(page.getByRole('button', { name: msg('cw.overlayFormations'), exact: true })).toHaveCount(0);
  });
});

test.describe('FRM-20 Chart-Overlay und Hover', () => {
  // 1202-A2: lightweight-charts meldet keine Änderung der Preisachse. Bis 1202 folgte das Overlay nur Zeitachse und Größe:
  // nach einem Zug an der Preisachse standen die Punkte X–D an den alten Pixeln, bis etwas anderes neu zeichnete.
  test('Zug an der Preisachse: die Punkte der Formation folgen sofort den Kerzen', { tag: '@FRM-20' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPage(page, worker, `${URL}&form=GAR`);
    await chartReady(page);
    // The test reads the points of the drawn formation: it waits for the search itself (chartReady does not, 1206-A16 C)
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const points = page.getByTestId('formation-overlay').locator('circle:not([fill="none"])');
    expect(await points.count()).toBeGreaterThan(1);
    const ys = () => points.evaluateAll((els) => els.map((e) => Number(e.getAttribute('cy'))));
    const before = await ys();
    const box = (await page.getByTestId('analysis-chart').boundingBox())!;
    // Die rechte Preisachse sind die letzten ~60 px des Charts (chart-price-scale.spec.ts)
    const x = box.x + box.width - 25, y = box.y + box.height * 0.3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 120, { steps: 12 });
    await page.mouse.up();
    await page.mouse.move(2, 2);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const dragged = await ys();
    expect(Math.max(...dragged.map((v, i) => Math.abs(v - before[i]))), 'the points move with the new scale').toBeGreaterThan(10);
    // Wahrheit: eine Änderung der Darstellung (Cursor) zeichnet das Overlay sicher neu; die Punkte stehen schon dort
    await page.getByRole('button', { name: msg('cw.rail.cursor') }).click();
    await page.getByRole('button', { name: msg('cw.rail.arrow'), exact: true }).click();
    await page.waitForTimeout(400);
    const redrawn = await ys();
    dragged.forEach((v, i) => expect(Math.abs(v - redrawn[i])).toBeLessThanOrEqual(1));
    await page.screenshot({ path: test.info().outputPath('formation-price-axis-drag.png') });
  });

  test('ABCD im Aufbau: gestrichelter Weg, offener Kreis mit „?“, mögliche Zone, keine Umkehrkerzen-Marke', { tag: '@FRM-20' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=ABCD`, FORMING_NOW);
    await expect(page.getByTestId('candidate-item').getByTestId('verdict-pill')).toHaveAttribute('data-verdict', 'forming');
    const overlay = page.getByTestId('formation-overlay');
    await expect(overlay.locator('line[data-expected-path]')).toHaveCount(1);
    await expect(overlay.locator('circle[fill="none"]')).toHaveCount(1);
    await expect(overlay.locator('text', { hasText: 'D?' })).toHaveCount(1);
    await expect(overlay.locator('text', { hasText: msg('formation.draw.zonePossible', { tf: 'H4', up: 'D1' }) })).toHaveCount(1);
    // The reversal-candle mark is a small rect without fill (FormationLayer: tone `mark`, width ≤ 20 px, fill-opacity 0). Since the chart
    // opens with the latest candles (1118-A5.1), the possible zone ahead of the last candle can be 20 px or narrower too (measured 16 px,
    // fill-opacity 0.16): it has rounded corners as well, but it is no mark
    await expect(overlay.locator('[data-drawing] rect[rx="3"][fill-opacity="0"]')).toHaveCount(0);
  });

  for (const theme of ['light', 'dark']) {
    test(`ABCD im Aufbau: erwartetes D rechts der letzten Kerze mit Abzeichen, 375 px ohne Querscroll (${theme})`, { tag: '@FRM-44' }, async ({ page, worker }) => {
      await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      await openPage(page, worker, `${URL}&form=ABCD`, FORMING_NOW);
      const overlay = page.getByTestId('formation-overlay');
      await expect(overlay.locator('text', { hasText: 'D?' })).toHaveCount(1);
      // Das Abzeichen der gewählten ABCD, nicht das erste: seit 1208-A3 haben auch die übrigen Formationen im Aufbau (hier Libra) eines, das näher am Kurs vorn steht
      const badge = page.locator('[data-testid="formation-d-badge"][data-id="ABCD-H4"]');
      await expect(badge).toHaveAttribute('data-status', 'forming');
      // Der Stand steht als Text im Abzeichen, nicht nur in der Farbe
      await expect(badge).toContainText(`${msg('formation.form.ABCD')} · ${msg('formation.verdict.forming')}`);
      // 1216-A6: das Abzeichen der gewählten Formation steht in der Karte des Giriş-Schilds (Kopfzeile), ohne eigene Schaltfläche
      await expect(badge).toHaveAttribute('data-selected', 'true');
      // Das D liegt rechts der letzten Kerze: der gestrichelte Weg endet nicht an ihr
      const dashed = overlay.locator('line[data-expected-path]');
      const x2 = Number(await dashed.getAttribute('x2'));
      // Rechts aller bestätigten Punkte (A, B, C) und am erwarteten D steht das Abzeichen
      const pointXs = await overlay.locator('circle:not([fill="none"])').evaluateAll((els) => els.map((e) => Number(e.getAttribute('cx'))));
      expect(x2).toBeGreaterThan(Math.max(...pointXs));
      await page.screenshot({ path: test.info().outputPath(`formation-expected-d-${theme}.png`) });
      if (theme === 'light') {
        await page.setViewportSize({ width: 375, height: 812 });
        // Die Seitenleiste deckt den Chart bei 375 px ab: für das Bild schließen
        const chip = page.getByTestId('formation-status-chip');
        if ((await chip.getAttribute('aria-expanded')) === 'true') await chip.press('Enter');
        await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
        await expect(page.getByTestId('formation-d-badge').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: test.info().outputPath('formation-expected-d-mobile.png') });
      }
    });
  }

  for (const theme of ['light', 'dark']) {
    test(`Formationslinien: Zickzack grau und gestrichelt, D?-Ring in der Richtungsfarbe (${theme})`, { tag: '@FRM-46' }, async ({ page, worker }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 }));
      }, theme);
      // openPage legt einen alten Speicherstand (Version 0, nur Trend) an: ohne Stilfelder gilt die Vorgabe
      await openPage(page, worker, `${URL}&form=ABCD`, FORMING_NOW);
      const overlay = page.getByTestId('formation-overlay');
      const legs = overlay.locator('line[data-role="zigzag"]');
      expect(await legs.count()).toBeGreaterThan(1);
      for (const leg of await legs.all()) {
        await expect(leg).toHaveAttribute('stroke', 'var(--muted-foreground)');
        await expect(leg).toHaveAttribute('stroke-dasharray', '6 4');
        await expect(leg).toHaveAttribute('stroke-width', '2');
      }
      const expected = overlay.locator('line[data-expected-path]');
      await expect(expected).toHaveAttribute('stroke', 'var(--muted-foreground)');
      await expect(expected).toHaveAttribute('stroke-dasharray', '2 4');
      await expect(overlay.locator('circle[fill="none"]')).toHaveAttribute('stroke', /var\(--(success|danger)\)/);
      await expect(overlay.locator('text', { hasText: 'D?' })).toHaveAttribute('fill', /var\(--(success|danger)\)/);
      await page.screenshot({ path: test.info().outputPath(`formation-line-style-${theme}.png`) });
    });
  }

  test('Gespeicherter Linienstil: unsichtbare Rolle wird nicht gezeichnet, Dicke und Typ folgen dem Speicher', { tag: '@FRM-46' }, async ({ page, worker }) => {
    serveFixture(worker, FORMING_NOW);
    await seedFixtureTrend(page, trendOf(fixtureBars), true);
    // Nach dem Trend-Seed: Stilfelder in denselben Speicherstand schreiben (Version 1)
    await page.addInitScript(() => {
      const key = 'grid-robot-analysis-prefs';
      const style = { zigzag: { color: '#ff00ff', style: 'solid', width: 4, visible: true }, expected: { color: '', style: 'dotted', width: 2, visible: false } };
      const saved = JSON.parse(localStorage.getItem(key) ?? '{"state":{}}');
      localStorage.setItem(key, JSON.stringify({ state: { ...saved.state, formationStyle: style }, version: 1 }));
    });
    await page.goto(`${URL}&form=ABCD`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const overlay = page.getByTestId('formation-overlay');
    const leg = overlay.locator('line[data-role="zigzag"]').first();
    await expect(leg).toHaveAttribute('stroke', '#ff00ff');
    await expect(leg).toHaveAttribute('stroke-width', '4');
    await expect(leg).not.toHaveAttribute('stroke-dasharray', /.+/);
    await expect(overlay.locator('line[data-expected-path]')).toHaveCount(0);
    // Ring und Beschriftung bleiben in der Richtungsfarbe
    await expect(overlay.locator('circle[fill="none"]')).toHaveCount(1);
  });

  test('Zeichnungen liegen über dem Chart, Hover auf eine Zeile hebt ihre Zeichnungen hervor', { tag: ['@FRM-20', '@FRM-37'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const overlay = page.getByTestId('formation-overlay');
    await expect(overlay.locator('[data-drawing]').first()).toBeAttached();
    expect(await overlay.locator('[data-drawing]').count()).toBeGreaterThan(2);

    const row = page.locator('[data-testid="check-row"][data-rule-id="GAR-03"]');
    await row.hover();
    await expect(overlay.locator('[data-active="true"]').first()).toBeAttached();
    await expect(overlay.locator('[data-active="false"]').first()).toBeAttached();
    await page.mouse.move(0, 0);
    await expect(overlay.locator('[data-active="true"]')).toHaveCount(0);
  });

  test('Das Overlay endet vor der Preisachse', { tag: '@FRM-20' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const box = await page.getByTestId('formation-chart').boundingBox();
    const svg = await page.getByTestId('formation-overlay').boundingBox();
    expect(svg!.width).toBeGreaterThan(100);
    expect(svg!.width).toBeLessThan(box!.width - 20);
  });

  test('Das Umkehren der Preisachse zieht die Zeichnungen sofort mit', { tag: '@FRM-20' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const line = page.getByTestId('formation-overlay').locator('line').first();
    await expect(line).toBeAttached();
    const before = await line.getAttribute('y1');
    await page.getByTestId('workspace-settings').click();
    const modal = page.getByTestId('chart-workspace-settings');
    await modal.getByRole('button', { name: msg('cw.scales'), exact: true }).click();
    await modal.getByRole('checkbox', { name: msg('cw.invert') }).click();
    await expect.poll(() => line.getAttribute('y1')).not.toBe(before);
  });
});

test.describe('FRM-20 Ansicht des Formations-Charts', () => {
  // 1118-A5.1 = B (Halil, 2026-11-18, like TradingView): each opening shows the latest candles at the default bar spacing; the
  // zoom is not stored. Replaces the decision of 2026-10-31 (all candles, zoom stored per product).
  const range = (page: Page) => page.getByTestId('formation-chart').getAttribute('data-visible-range');
  const storedViews = (page: Page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('grid-robot-chart-workspaces-v1') || '{}').documents ?? {}).filter((d) => !!(d as { visibleTime?: unknown }).visibleTime).length);
  /** The chart rounds a view by at most one candle (14400 s) */
  const sameView = async (page: Page, expected: string | null) => {
    const [from, to] = (await range(page) ?? '0,0').split(',').map(Number), [wantFrom, wantTo] = (expected ?? '0,0').split(',').map(Number);
    return Math.max(Math.abs(from - wantFrom), Math.abs(to - wantTo)) <= 14400;
  };
  const zoomIn = async (page: Page) => {
    await page.waitForTimeout(400);
    const box = (await page.getByTestId('formation-chart').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -600);
  };
  /** The view after the search: it ends at the last candle (the running candle of the search) */
  const opened = async (page: Page) => {
    const last = rowsUntil(NOW).at(-1)![0];
    await expect.poll(async () => Number((await range(page))?.split(',')[1])).toBeGreaterThanOrEqual(last);
    return range(page);
  };

  test('Der Chart öffnet mit den letzten Kerzen wie nach „Ansicht zurücksetzen“', { tag: ['@FRM-20', '@ANA-19'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const start = await opened(page);
    // About 220 candles do not fit at the default spacing: the first candle is not in the view
    expect(Number(start!.split(',')[0])).toBeGreaterThan(rowsUntil(NOW)[0][0]);
    await zoomIn(page);
    await expect.poll(() => range(page)).not.toBe(start);
    await page.getByRole('button', { name: msg('cw.fit'), exact: true }).click();
    await expect.poll(() => range(page)).toBe(start);
  });

  test('Der Wechsel der Zeiteinheit öffnet wieder die Standardansicht, ein Zoom bleibt nicht', { tag: ['@FRM-20', '@ANA-19'] }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    const series = worker.state.ratesSeries as Record<string, number[][]>;
    // Same candles one hour apart: same number of points, other time axis
    const lastTime = series.H4[series.H4.length - 1][0];
    series.H1 = series.H4.map(([, ...prices], i) => [lastTime - (series.H4.length - 1 - i) * 3600, ...prices]);
    await page.goto(`${URL}&form=GAR`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const start = await opened(page);
    await zoomIn(page);
    await expect.poll(() => range(page)).not.toBe(start);

    await page.getByTestId('timeframe-H1').click();
    await expect(page.getByTestId('formation-chart')).toBeVisible();
    await page.waitForTimeout(400);
    await page.getByTestId('timeframe-H4').click();
    await expect(page.getByTestId('formation-chart')).toBeVisible();
    await expect.poll(() => sameView(page, start)).toBe(true);
    expect(await storedViews(page)).toBe(0);
  });

  test('Ein Klick auf eine andere Formation ändert die Ansicht nicht, auch mit Zoom', { tag: ['@FRM-20', '@ANA-19'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const start = await opened(page);
    await page.getByTestId('formation-form-BAT').click();
    await expect(page.getByTestId('formation-form-BAT')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => range(page)).toBe(start);
    await zoomIn(page);
    await expect.poll(() => range(page)).not.toBe(start);
    const zoomed = await range(page);
    await page.getByTestId('formation-form-GAR').click();
    await expect(page.getByTestId('formation-form-GAR')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);
    await expect.poll(() => sameView(page, zoomed)).toBe(true);
  });

  test('Der Zoom kommt nach dem Neuladen nicht zurück und wird nicht gespeichert', { tag: ['@FRM-20', '@ANA-19'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const start = await opened(page);
    await zoomIn(page);
    await expect.poll(() => range(page)).not.toBe(start);
    await page.waitForTimeout(500);
    expect(await storedViews(page)).toBe(0);
    await page.reload();
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect.poll(() => sameView(page, start)).toBe(true);
  });
});

test.describe('FRM-21 Hintergrundsuche', () => {
  test('Die Suche lädt alle vier Zeiteinheiten des Setup-Symbols', { tag: '@FRM-21' }, async ({ page, worker }) => {
    await openPage(page, worker);
    const calls = worker.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/rates'));
    for (const tf of ['D1', 'H4', 'H1', 'M15']) {
      expect(calls.some((c) => c.query.get('timeframe') === tf && c.query.get('symbol') === 'EURUSD')).toBe(true);
    }
  });

  for (const lang of ['tr', 'en'] as const) {
    test.describe(`ungültige Kerzen (${lang})`, () => {
      test.use({ appLocale: lang });
      test('Die Meldung erscheint in der gewählten Sprache, ohne die technische Meldung', { tag: '@FRM-21' }, async ({ page, worker }) => {
        serveFixture(worker, NOW);
        // Zwei vertauschte H4-Kerzen: die Zeit steigt nicht streng, die Suche bricht ab
        const series = worker.state.ratesSeries as Record<string, number[][]>;
        const rows = [...series.H4];
        [rows[10], rows[11]] = [rows[11], rows[10]];
        series.H4 = rows;
        await page.goto(URL);
        const alert = page.getByRole('alert').filter({ hasText: msg('formation.scan.failed', {}, lang) });
        await expect(alert).toContainText(msg('formation.scan.badData', {}, lang));
        await expect(alert).not.toContainText(/Index \d+/);
      });
    });
  }

  test('Ein Sprachwechsel übersetzt die stehende Fehlermeldung sofort', { tag: '@FRM-21' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    const series = worker.state.ratesSeries as Record<string, number[][]>;
    const rows = [...series.H4];
    [rows[10], rows[11]] = [rows[11], rows[10]];
    series.H4 = rows;
    await page.goto(URL);
    await expect(page.getByRole('alert').filter({ hasText: msg('formation.scan.failed') })).toContainText(msg('formation.scan.badData'));
    await setLanguage(page, 'en');
    await expect(page.getByRole('alert').filter({ hasText: msg('formation.scan.failed', {}, 'en') })).toContainText(msg('formation.scan.badData', {}, 'en'));
  });
});

test.describe('FRM-25 freie Produktwahl', () => {
  const symbolInput = (page: Page) => page.getByTestId('formation-symbol').getByRole('combobox');
  const ratesFor = (worker: MockWorker, symbol: string) =>
    worker.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/rates') && c.query.get('symbol') === symbol).map((c) => c.query.get('timeframe'));

  async function pick(page: Page, search: string, option: string) {
    await symbolInput(page).fill(search);
    await page.getByRole('option', { name: new RegExp(option) }).click();
  }

  test('Jedes gewählte Produkt wird auf allen vier Zeiteinheiten neu gesucht', { tag: '@FRM-25' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await expect(symbolInput(page)).toHaveValue('EURUSD');
    await expect(page.getByTestId('zone-select')).toHaveCount(0);

    await pick(page, 'gold', 'XAUUSD');
    await expect(page).toHaveURL(/symbol=XAUUSD/);
    await expect(page).not.toHaveURL(/zone=/);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    expect(ratesFor(worker, 'XAUUSD').sort()).toEqual(expect.arrayContaining(['D1', 'H1', 'H4', 'M15']));

    await pick(page, 'crude', 'USOUSD');
    await expect(page).toHaveURL(/symbol=USOUSD/);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    expect(ratesFor(worker, 'USOUSD').sort()).toEqual(expect.arrayContaining(['D1', 'H1', 'H4', 'M15']));
  });

  test('Beim Tippen liegt kein Hinweis über der Produktliste', { tag: '@FRM-25' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await symbolInput(page).click();
    await symbolInput(page).fill('gold');
    await expect(page.getByRole('option', { name: /XAUUSD/ })).toBeVisible();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  });

  test('Ein Konto ohne Setup kann ein Produkt wählen', { tag: '@FRM-25' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await page.goto(`/chart?account=${LIVE_ID}`);
    await expect(page.getByText(msg('formation.noSymbol.text'))).toBeVisible();
    await pick(page, 'euro', 'EURUSD');
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByText(msg('formation.noSymbol.text'))).toHaveCount(0);
  });

  test('Ein Kontowechsel löscht das gewählte Produkt', { tag: '@FRM-25' }, async ({ page, worker }) => {
    await openPage(page, worker, `/chart?account=${DEMO_ID}&symbol=XAUUSD`);
    await expect(symbolInput(page)).toHaveValue('XAUUSD');
    await page.getByRole('combobox', { name: msg('account.select.aria') }).click();
    await page.getByRole('option', { name: /LIVE/ }).click();
    await expect(page).toHaveURL(new RegExp(`account=${LIVE_ID}`));
    await expect(page).not.toHaveURL(/symbol=/);
    await expect(symbolInput(page)).toHaveValue('');
  });

  test('Text ohne Auswahl ändert das Produkt nicht', { tag: '@FRM-25' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await symbolInput(page).fill('gold');
    await symbolInput(page).blur();
    await expect(symbolInput(page)).toHaveValue('EURUSD');
    await expect(page).not.toHaveURL(/symbol=/);
  });

  test('Fokus und Verlassen starten bei Brokernamen in Kleinschreibung keine neue Suche', { tag: '@FRM-25' }, async ({ page, worker }) => {
    worker.state.symbols = worker.state.symbols.map((s) => (s.name === 'EURUSD' ? { ...s, name: 'EURUSDm' } : s));
    serveFixture(worker, NOW);
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSDm' })]) };
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(symbolInput(page)).toHaveValue('EURUSDM');
    // Der Listeneintrag zeigt: Die Symbole sind geladen, das Verlassen des Feldes vergleicht wirklich
    await symbolInput(page).click();
    await expect(page.getByRole('option', { name: /EURUSDm/ })).toBeVisible();
    await symbolInput(page).blur();
    // Eine ungewollte Übernahme käme erst mit dem nächsten Render, deshalb kurz warten statt sofort zu prüfen
    await page.waitForTimeout(300);
    await expect(page).not.toHaveURL(/symbol=/);
  });

  test('Die Liste zeigt, wenn MT5 keine Produkte liefert', { tag: '@FRM-25' }, async ({ page, worker }) => {
    worker.state.symbolsError = 'MT5 nicht erreichbar';
    await openPage(page, worker);
    await expect(page.getByTestId('formation-symbols-error')).toContainText('MT5 nicht erreichbar');
  });
});

test.describe('FRM-22 schmale Ansicht', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test('Bei 375 px ist die Karte zu; die Bedingungen öffnen über dem Chart und lassen sich schließen', { tag: ['@FRM-22', '@FRM-37'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const chart = await page.getByTestId('formation-chart').boundingBox();
    // UI-39: Tastenspalten links und rechts je 60 px, der Chart dazwischen
    expect(chart!.x).toBe(60);
    expect(chart!.width).toBe(375 - 2 * 60);
    const rail = await page.getByTestId('phone-left').boundingBox();
    expect(rail!.x).toBe(0);
    expect(rail!.width).toBe(60);
    // Die Kopfleiste steht über dem Chart (UI-12): der Chart beginnt an ihrer Unterkante
    const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
    expect(chart!.y).toBe(bar.y + bar.height);
    // Chart und untere Leiste füllen den Rest der Seite (UI-11)
    const tools = (await page.getByTestId('phone-bottom').boundingBox())!;
    expect(chart!.y + chart!.height).toBe(tools.y);
    expect(tools.y + tools.height).toBe(812);
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    const chip = page.getByTestId('formation-status-chip');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('formation-checklist')).toBeVisible();
    const card = (await page.getByTestId('chart-floating-card').boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(375);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath('formation-mobile-dark.png') });
    await chip.press('Enter');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('formation-checklist')).toHaveCount(0);
  });
});

test.describe('FRM-23 seitenfüllender Arbeitsbereich', () => {
  test.use({ viewport: { width: 1440, height: 900 }, appLocale: 'de' });
  test('Kopfleiste: Zeile 1 mit 38 px, Formationen in Zeile 2, Werkzeuge in der unteren Leiste des Charts', { tag: '@FRM-23' }, async ({ page, worker }) => {
    // Ohne Seitenleiste (U4-4b) ist der Chartbereich 1388 px breit (1440 − 52 Zeichenleiste), die Werkzeuge stehen in der Leiste (Schwelle 71rem = 1136 px)
    await storeSidebar(page, { open: false, tab: 'conditions' });
    await openPage(page, worker, `${URL}&form=GAR`);
    // Container 1388 px (< 91rem): zwei Zeilen (UI-15, A13.7). Zeile 1 ist 38 px hoch (Mindesthöhe, auch ohne Pakete in Zeile 1), Zeile 2 trägt die Zeiteinheiten und Formationen.
    // UI-17 S2: die Werkzeuge sind Pakete und stehen standardmäßig in der unteren Leiste des Charts, nicht mehr in der Kopfleiste (Mass vorher: Werkzeuge in Zeile 1, y 56–94)
    const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
    // 1440 − 52 (Zeichenleiste) − 40 (rechte Leiste, 1107-A21.22); vorher 1388
    expect(bar).toMatchObject({ x: 52, y: 56, width: 1348 });
    expect(bar.height).toBeLessThanOrEqual(70);
    const forms = (await page.getByTestId('formation-forms').boundingBox())!;
    // UI-17 S3: Zeile 2 ist eine DockRow (Mindesthöhe 28 px, Paketgruppe zentriert); Mass vorher 94, jetzt 96 (+2 px: Gruppenrahmen im Paket)
    expect(forms.y).toBe(96);
    const tools = (await page.getByTestId('workspace-toolbar').boundingBox())!;
    expect(tools.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(tools.x + tools.width).toBeLessThanOrEqual(1440);
    await expect(page.getByTestId('workspace-toolbar').getByRole('button', { name: msg('cw.indicators', {}, 'de') })).toBeVisible();
    const sizes = await page.getByTestId('chart-topbar').evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found = new Set<number>();
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (parent && walker.currentNode.textContent?.trim()) found.add(parseFloat(getComputedStyle(parent).fontSize));
      }
      return [...found];
    });
    expect(sizes.filter((size) => size > 12)).toEqual([]);
  });

  for (const theme of ['dark', 'light']) {
    test(`Chart und Bedienelemente bleiben innerhalb der Seite (${theme})`, { tag: '@FRM-23' }, async ({ page, worker }) => {
      await page.addInitScript((value) => localStorage.setItem('grid-robot-theme', JSON.stringify({ state: { theme: value }, version: 0 })), theme);
      // 1100 px: der Chartbereich ist schmaler als 71 rem, die Werkzeuge stehen als Karte unten (UI-11)
      await page.setViewportSize({ width: 1100, height: 900 });
      await openPage(page, worker, `${URL}&form=GAR`);
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/);
      else await expect(page.locator('html')).not.toHaveClass(/dark/);
      const chart = await page.getByTestId('formation-chart').boundingBox();
      // Das Panel ist offen (erster Besuch ab lg) und steht neben dem Chart: 1100 − 52 − 40 (Leiste) − 288 (Panel)
      // Hier ist der Container schmaler als 71 rem: der Chart endet über der Werkzeugkarte (UI-11), mit der Reserve füllt er die Seite
      expect({ ...chart, height: chart!.height + (await cardReserve(page)) }).toEqual({ x: 52, y: 56, width: 720, height: 844 });
      const rail = await page.getByTestId('drawing-toolbar').boundingBox();
      expect(rail).toEqual({ x: 0, y: 56, width: 52, height: 844 });
      expect(await page.getByTestId('app-nav').boundingBox()).toEqual({ x: 0, y: 0, width: 1100, height: 56 });
      for (const id of ['chart-topbar-row1', 'chart-topbar', 'formation-legend']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(chart!.x);
        expect(box!.y).toBeGreaterThanOrEqual(56);
        expect(box!.x + box!.width).toBeLessThanOrEqual(chart!.x + chart!.width);
        expect(box!.y + box!.height).toBeLessThanOrEqual(900);
      }
      // Das Panel liegt rechts neben dem Chart, nicht darüber (1107-A21.22)
      const sidebar = (await page.getByTestId('chart-panel').boundingBox())!;
      expect(sidebar.x).toBeGreaterThanOrEqual(chart!.x + chart!.width);
      expect(sidebar.x + sidebar.width).toBeLessThanOrEqual(1100);
      expect(sidebar.y).toBeGreaterThanOrEqual(56);
      expect(sidebar.y + sidebar.height).toBeLessThanOrEqual(900);
      const toolbar = await page.getByTestId('chart-topbar').boundingBox();
      const pointA = await page.getByTestId('formation-overlay').getByText('A', { exact: true }).boundingBox();
      expect(pointA!.y).toBeGreaterThan(toolbar!.y + toolbar!.height);
      // Die Checkliste scrollt unabhängig, das Chart-Canvas bleibt dabei an derselben Stelle.
      await page.getByTestId('group-exclusion').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('group-exclusion')).toBeInViewport();
      expect(await page.getByTestId('formation-chart').boundingBox()).toEqual(chart);
      await page.getByTestId('conditions-panel').evaluate((el) => { el.scrollTop = 0; });
      await page.screenshot({ path: test.info().outputPath(`formation-desktop-${theme}.png`) });
      const line = page.getByTestId('formation-overlay').locator('line').first();
      const xBefore = await line.getAttribute('x1');
      // Links vor dem ersten Formationspunkt liegt freie Chart-Fläche ohne interaktive SVG-Linien.
      // y 250 lies in the price pane; with the 2 : 1 pane heights (UI-11) y 450 falls on the buttons of the first oscillator pane
      await page.mouse.move(200, 250);
      await page.mouse.wheel(0, -250);
      await expect.poll(() => line.getAttribute('x1')).not.toBe(xBefore);
      if (theme === 'light') {
        await page.setViewportSize({ width: 375, height: 812 });
        await expect(page.getByTestId('formation-status-chip')).toBeInViewport();
        await page.screenshot({ path: test.info().outputPath('formation-mobile-light.png') });
        await page.setViewportSize({ width: 1100, height: 900 });
      }
      // Desktoplinks sind direkt in der Kopfzeile erreichbar.
      await expect(page.getByTestId('nav-menu')).toBeHidden();
      await expect(page.getByTestId('app-nav').getByRole('link', { name: msg('nav.chart', {}, 'de'), exact: true })).toBeVisible();
      // The statistics are the menu item /stats (UI-23)
      await page.getByTestId('app-nav').getByRole('link', { name: msg('nav.stats', {}, 'de'), exact: true }).click();
      await expect(page).toHaveURL(/\/stats/);
      await expect(page.getByTestId('chart-page')).toHaveCount(0);
    });
  }
});


test.describe('FRM-26 Formation als Bild festhalten', () => {
  test('PNG enthält Chart samt Formationszeichnungen, ohne Konto im Dateinamen', { tag: '@FRM-26' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const saveImage = async () => {
      await page.getByTestId('formation-shot').click();
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('formation-shot-download').click()]);
      return { name: download.suggestedFilename(), base64: readFileSync((await download.path())!).toString('base64') };
    };
    // Pixel in den Farben der Zeichnungen (Ziel, Zone, Verhältnisse) unterhalb des Kopfes und oberhalb der Fußzeile.
    // takeScreenshot() allein enthält sie nicht: sie stammen aus dem SVG-Overlay.
    const drawingPixels = (b64: string) => page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const probe = document.createElement('canvas').getContext('2d')!;
      const tokens = ['--warning', '--info', '--secondary'].map((token) => {
        probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
        probe.fillRect(0, 0, 1, 1);
        return Array.from(probe.getImageData(0, 0, 1, 1).data);
      });
      // Kopf (112 px) und Fußzeile (72 px) enthalten keine Zeichnungen: 56 und 36 CSS-Pixel bei doppelter Auflösung (shotImage.ts)
      const pixels = ctx.getImageData(0, 112, img.width, img.height - 112 - 72).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (tokens.some((c) => Math.abs(pixels[i] - c[0]) < 14 && Math.abs(pixels[i + 1] - c[1]) < 14 && Math.abs(pixels[i + 2] - c[2]) < 14)) count++;
      }
      return { width: img.width, height: img.height, count };
    }, b64);

    const withDrawings = await saveImage();
    expect(withDrawings.name).toMatch(/^formation-GAR-EURUSD-H4-\d{4}-\d{2}-\d{2}_\d{4}\.png$/);
    const full = await drawingPixels(withDrawings.base64);
    expect(full.width).toBe(2400);
    expect(full.height).toBeGreaterThan(1200);

    // Gleiche Seite ohne Overlay: der Unterschied sind die Zeichnungen
    await page.getByTestId('formation-overlay').evaluate((el) => { el.style.display = 'none'; });
    const bare = await drawingPixels((await saveImage()).base64);
    expect(full.count - bare.count).toBeGreaterThan(40);
  });

  test('Ohne Kandidat ist der Knopf deaktiviert', { tag: '@FRM-26' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&tf=M15`);
    await expect(page.getByTestId('formation-shot')).toBeDisabled();
  });

  test('Kopieren legt ein PNG in die Zwischenablage und meldet es', { tag: '@FRM-26' }, async ({ page, worker }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openPage(page, worker, `${URL}&form=GAR`);
    await page.getByTestId('formation-shot').click();
    await page.getByTestId('formation-shot-copy').click();
    await expect(page.getByText(msg('formation.shot.copied'))).toBeVisible();
    const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
    expect(types).toContain('image/png');
  });

  test('Bei 375 px bleibt der Knopf sichtbar, die Seite scrollt nicht quer', { tag: '@FRM-26' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPage(page, worker, `${URL}&form=GAR`);
    const box = await page.getByTestId('formation-shot').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

test.describe('FRM-27 Formationsalarm', () => {
  const openAlarm = async (page: Page) => {
    await openAlarmSettings(page);
    await expect(page.getByTestId('formation-alarm-panel')).toBeVisible();
  };
  /** `only`: Formationen, die gemeldet werden; die übrigen werden abgewählt */
  const enable = async (page: Page, only: string[] = []) => {
    // Seit 1202-A3 legt man den Alarm eines Produkts per Rechtsklick auf die freie Chartfläche an (Menü „Alarm oluştur“)
    await rightClickChartCanvas(page);
    await page.getByRole('menuitem', { name: new RegExp(`^${msg('formation.alarm.ctx.create')}`) }).click();
    await page.getByTestId('symbol-alarm-create').click();
    if (only.length > 0) {
      await openAlarm(page);
      for (const form of SCAN_FORMATIONS.filter((x) => !only.includes(x))) {
        await page.getByTestId(`formation-alarm-form-${form}`).click();
      }
      await page.keyboard.press('Escape');
    }
    await expect(page.getByTestId('formation-alarm')).toHaveAttribute('data-enabled', 'true');
  };
  const gartley = () => msg('formation.alarm.notice.both', { form: msg('formation.form.GAR'), side: msg('formation.side.buy'), symbol: 'EURUSD', tf: 'H4', point: 'D' });
  /** Die Suche des Produkts ist durch (alle vier Zeiteinheiten gelesen); seit FRM-84 merkt der Browser keinen Stand mehr */
  const scanned = (worker: MockWorker, symbol: string) => expect.poll(() => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === symbol).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
  /** Der Worker meldet Gartley EURUSD H4 (Zielpunkt und gültig) an alle offenen Verbindungen */
  const workerReports = (worker: MockWorker, over: Parameters<MockWorker['pushAlarm']>[1] = {}) => worker.pushAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'], ...over });

  test('Das Menü sagt, dass der Alarm auf jeder Seite läuft, solange die App offen ist', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    await expect(page.getByTestId('formation-alarm')).toHaveAttribute('data-enabled', 'false');
    await openAlarm(page);
    await expect(page.getByTestId('formation-alarm-banner')).toHaveText(msg('formation.alarm.pageOnly'));
  });

  test('Der Worker meldet eine Formation einmal als Karte; nach dem Neuladen kommt sie nicht noch einmal (FRM-84)', { tag: ['@FRM-27', '@FRM-84'] }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`, FORMING_NOW);
    await enable(page, ['GAR']);
    await scanned(worker, 'EURUSD');
    // Der Browser vergleicht nichts: ohne Meldung des Workers erscheint keine Karte
    await expect(page.getByText(gartley())).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');

    workerReports(worker);
    await expect(page.getByText(gartley())).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByText(gartley())).toHaveCount(1);

    // Nach dem Neuladen gilt die Meldung als gesehen (zuletzt gesehene Nummer im Browser)
    await page.reload();
    await expect(page.getByTestId('formation-alarm')).toHaveAttribute('data-enabled', 'true');
    await expect.poll(() => worker.callsTo('GET', '/api/me/formation-alarm/history').length).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    await expect(page.getByText(gartley())).toHaveCount(0);
  });

  test('„Anzeigen“ in der Meldung wählt Formation, Zeiteinheit und Kandidat im Chart', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`, FORMING_NOW);
    await enable(page, ['GAR']);
    await scanned(worker, 'EURUSD');
    // Auf eine andere Formation und Zeiteinheit wechseln, damit der Sprung sichtbar wird
    // At FORMING_NOW the Bat has no badge, so it is in the candidates menu (UI-25). Ist die Formationszeile zu schmal (UI-17), liegt der Menüknopf
    // im ˅-Menü des Pakets (seit 1203-A2.1 zählt dort eine Trendfortsetzung im Aufbau, die Zeile wird breiter)
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const forms = page.locator('[data-dock-pkg="formations"]');
    const direct = forms.getByTestId('formation-forms-more');
    const dockMore = forms.getByTestId('dock-more');
    await expect(direct.or(dockMore).filter({ visible: true }).first()).toBeVisible();
    if (await direct.isVisible()) await direct.click();
    else {
      await dockMore.click();
      await page.getByTestId('dock-more-menu').getByTestId('formation-forms-more').click();
    }
    await page.getByTestId('formation-more-BAT').click();
    // Das ˅-Menü zeichnet die Zeile ein zweites Mal; es bleibt offen (der Menüknopf hat aria-expanded) und wird geschlossen
    const dockMenu = page.getByTestId('dock-more-menu');
    if (await dockMenu.isVisible()) {
      await page.keyboard.press('Escape');
      await expect(dockMenu).toHaveCount(0);
    }
    await expect(page.getByTestId('formation-form-BAT')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('timeframe-H1').click();
    workerReports(worker);
    await expect(page.getByText(gartley())).toBeVisible();

    await alarmShow(page).click();
    await expect(page.getByTestId('formation-form-GAR')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('candidate-item').first().getByTestId('candidate-select')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Die Sammelmeldung hat keinen Anzeigen-Knopf', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`, FORMING_NOW);
    await enable(page);
    await scanned(worker, 'EURUSD');
    worker.pushAlarmMany(DEMO_ID, ['ABCD', 'GAR', 'BAT', 'CRB'].map((form) => ({ symbol: 'EURUSD', form, tf: 'H4', events: ['valid'], batch: 'many' })));
    await expect(page.getByText(msg('formation.alarm.notice.many', { count: 4 }))).toBeVisible();
    await expect(alarmShow(page)).toHaveCount(0);
  });

  test('Mehr als drei neue Treffer in einer Nachricht des Workers kommen als eine Sammelmeldung', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`, FORMING_NOW);
    await enable(page);
    await scanned(worker, 'EURUSD');
    worker.pushAlarmMany(DEMO_ID, ['ABCD', 'GAR', 'BAT', 'CRB'].map((form) => ({ symbol: 'EURUSD', form, tf: 'H4', events: ['valid'], batch: 'many' })));
    await expect(page.getByText(msg('formation.alarm.notice.many', { count: 4 }))).toBeVisible();
    await expect(page.getByText(gartley())).toHaveCount(0);
  });

  test('Ohne Meldung des Workers meldet die App nichts, auch wenn die Suche eine Formation findet', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await page.clock.install();
    await openPage(page, worker, `${URL}&form=GAR`, FORMING_NOW);
    serveFixture(worker, NOW);
    await page.clock.fastForward(4 * 60 * 60_000);
    await page.clock.runFor(1_000);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByText(gartley())).toHaveCount(0);
  });

  test('Bei 375 px bleibt die Glocke sichtbar, die Seite scrollt nicht quer', { tag: '@FRM-27' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPage(page, worker, `${URL}&form=GAR`);
    await openAlarm(page);
    for (const id of ['formation-alarm', 'formation-alarm-panel']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

test('Scheitert das erste Laden der Konten beim Neuladen, wird im Takt neu geladen und die Auswahl zeigt das Konto', { tag: '@FRM-29' }, async ({ page, worker }) => {
  await openPage(page, worker);
  let calls = 0;
  await page.route('**/api/accounts', (route) => (calls++ === 0 ? route.abort('failed') : route.fallback()));
  await page.reload();
  await expect(page.getByTestId('chart-topbar')).toBeVisible();
  await expect(page.getByRole('combobox', { name: msg('account.select.aria') })).toHaveText('E2E Demo', { timeout: 15_000 });
  // 1107-A21: the page, the navigation and the search runner each start the first load at once (the first one fails); once the list is there, nobody asks again
  expect(calls).toBeGreaterThanOrEqual(2);
  const settled = calls;
  await page.waitForTimeout(12_000);
  expect(calls).toBe(settled);
});

test.describe('FRM-28 Favoriten-Fahne', () => {
  const symbolInput = (page: Page) => page.getByTestId('formation-symbol').getByRole('combobox');
  const addName = (symbol: string) => msg('formation.favorite.add', { symbol });
  const removeName = (symbol: string) => msg('formation.favorite.remove', { symbol });
  const putCalls = (worker: MockWorker) => worker.calls.filter((c) => c.method === 'PUT' && c.path === `/api/favorites/${DEMO_ID}`);

  test('Die Fahne in der Pille setzt und entfernt den Favoriten und bleibt nach dem Neuladen', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await page.getByRole('button', { name: addName('EURUSD') }).click();
    await expect(page.getByRole('button', { name: removeName('EURUSD') })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual(['EURUSD']);

    await page.reload();
    await expect(page.getByRole('button', { name: removeName('EURUSD') })).toBeVisible();

    await page.getByRole('button', { name: removeName('EURUSD') }).click();
    await expect(page.getByRole('button', { name: addName('EURUSD') })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual([]);
  });

  test('Die Fahne in der Produktsuche wählt das Produkt nicht und lässt die Liste offen', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await symbolInput(page).fill('gold');
    await page.getByRole('button', { name: addName('XAUUSD') }).click();
    await expect(page.getByRole('option', { name: /XAUUSD/ })).toBeVisible();
    await expect(page).not.toHaveURL(/symbol=/);
    await expect(symbolInput(page)).toHaveValue('gold');
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual(['XAUUSD']);
    await expect(page.getByRole('button', { name: removeName('XAUUSD') })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Tab erreicht die Fahne, Enter wählt das Produkt', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await symbolInput(page).fill('gold');
    await symbolInput(page).press('Tab');
    const flag = page.getByRole('button', { name: addName('XAUUSD') });
    await expect(flag).toBeFocused();
    await flag.press('Enter');
    await expect.poll(() => worker.state.favorites[DEMO_ID]).toEqual(['XAUUSD']);
    await expect(page).not.toHaveURL(/symbol=/);

    await symbolInput(page).focus();
    await symbolInput(page).press('ArrowDown');
    await symbolInput(page).press('Enter');
    await expect(page).toHaveURL(/symbol=XAUUSD/);
  });

  test('Tab aus der Fahne schließt die Liste und stellt das Produkt wieder her', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await openPage(page, worker);
    await symbolInput(page).fill('gold');
    await symbolInput(page).press('Tab');
    const flag = page.getByRole('button', { name: addName('XAUUSD') });
    await expect(flag).toBeFocused();
    await flag.press('Tab');
    await expect(page.getByRole('button', { name: addName('EURUSD') })).toBeFocused();
    await expect(page.getByRole('option', { name: /XAUUSD/ })).toHaveCount(0);
    await expect(symbolInput(page)).toHaveValue('EURUSD');
    await expect(page).not.toHaveURL(/symbol=/);
  });

  test('Ein Speicherfehler setzt die Fahne zurück und zeigt eine Meldung', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await openPage(page, worker);
    worker.overrides.set(`PUT /api/favorites/${DEMO_ID}`, { status: 500, body: { detail: 'disk full' } });
    await page.getByRole('button', { name: addName('EURUSD') }).click();
    await expect(page.getByText('disk full')).toBeVisible();
    await expect(page.getByRole('button', { name: addName('EURUSD') })).toHaveAttribute('aria-pressed', 'false');
    expect(putCalls(worker)).toHaveLength(1);
  });

  test('Bei 375 px bleibt die Fahne sichtbar und die Seite scrollt nicht quer', { tag: '@FRM-28' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openPage(page, worker);
    await expect(page.getByRole('button', { name: addName('EURUSD') })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('FRM-29 Favoriten-Seitenleiste und Suche', () => {
  /** Die Mock-Kerzen gelten für jedes Produkt: jeder Favorit (hier 4-stellige Paare wie die Fixture) hat auf H4 eine gültige Gartley und eine Bat im Aufbau */
  async function openWithFavorites(page: Page, worker: MockWorker, favorites: string[], open = true, url = URL) {
    worker.state.favorites[DEMO_ID] = favorites;
    // The one chart draws only products of the broker list (1107-A21): the favorites need their symbols there
    const eur = worker.state.symbols.find((x) => x.name === 'EURUSD')!;
    worker.state.symbols = [...worker.state.symbols, ...favorites.filter((x) => !worker.state.symbols.some((y) => y.name === x)).map((name) => ({ ...eur, name, description: name }))];
    await openPage(page, worker, url);
    // 1218-A1: the favorites are searched by hand; the e2e build searches them by itself (OneChart, flag of the fixture)
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    if (open) await showCardTab(page, 'favorites');
  }
  const rowSymbols = (page: Page) => page.getByTestId('favorites-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')));

  test('Nur gebildete Formationen stehen in der Formations-Zeile, die Zahl ist die Zahl der Produkte', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    // Gartley ist gültig, Bat nur im Aufbau, ABCD fehlt
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('2');
    await expect(page.getByTestId('fav-form-BAT')).toHaveCount(0);
    await expect(page.getByTestId('fav-form-ABCD')).toHaveCount(0);
    await expect(page.getByTestId('fav-tf-H4').getByTestId('hit-badge')).toHaveText('2');
    await expect(page.getByTestId('fav-tf-D1').getByTestId('hit-badge')).toHaveCount(0);
  });

  // 1107-A21: the chart loads its own candles for a new timeframe; the filter starts no new search (scan runs of the page and of the favorites stay)
  // 1207-A2: the timeframe is an optional filter after kind and formation; the chart does not follow it
  test('Klick auf einen Zeitraum filtert ohne neue Suche und ohne den Chart zu wechseln', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const runs = await page.getByTestId('chart-page').getAttribute('data-scan-runs');
    const favoritesBefore = await page.getByTestId('chart-page').getAttribute('data-favorites-scan-ms');
    await page.getByTestId('fav-tf-H4').click();
    await expect(page.getByTestId('fav-tf-H4')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('fav-form-GAR')).toBeVisible();
    await page.getByTestId('fav-tf-H4').click();
    await expect(page.getByTestId('fav-tf-H4')).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(1000);
    expect(await page.getByTestId('chart-page').getAttribute('data-scan-runs')).toBe(runs);
    expect(await page.getByTestId('chart-page').getAttribute('data-favorites-scan-ms')).toBe(favoritesBefore);
  });

  // 1107-A21: the top bar always shows the nine timeframes and the formations of the symbol, so the favorites rows live in the sidebar tab only
  test('Die Zeilen stehen sichtbar nie doppelt: nur in der Seitenleiste, nie in der Kopfleiste', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD'], false);
    await expect(page.getByTestId('fav-form-GAR')).toHaveCount(0);
    await expect(page.getByTestId('favorites-panel')).toHaveCount(0);
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('favorites-panel').getByTestId('fav-form-GAR')).toBeVisible();
    await expect(page.getByTestId('fav-form-GAR')).toHaveCount(1);
    await expect(page.getByTestId('chart-topbar').getByTestId('fav-tf-H4')).toHaveCount(0);
    // Kamera und Glocke bleiben in der Kopfleiste
    await expect(page.getByTestId('chart-topbar-row1').getByTestId('formation-shot')).toBeVisible();
  });

  // FRM-76 (1216-A12.3): the strip of a favorite names the timeframes like the chart buttons
  test('Die Leiste einer Favoritenzeile nennt M15 H1 H4 D1, ein Klick auf eine Zelle öffnet diese Zeiteinheit', { tag: '@FRM-76' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD'], true, `${URL}&tf=H1`);
    await expect(page.getByTestId('timeframe-H1')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('favorites-strip-toggle').click();
    const strip = page.getByTestId('favorites-strip');
    const row = strip.getByTestId('strip-row-GAR');
    await expect(row.getByTestId('strip-cell-GAR-M15')).toHaveText('M15');
    await expect(row.getByTestId('strip-cell-GAR-H1')).toHaveText('H1');
    await expect(row.getByTestId('strip-cell-GAR-H4')).toHaveText('H4');
    await expect(row.getByTestId('strip-cell-GAR-D1')).toHaveText('D1');
    await expect(strip).not.toContainText(/\b(15m|1h|4h)\b/);
    await row.getByTestId('strip-cell-GAR-H4').click();
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page).toHaveURL(/form=GAR/);
  });

  test('Klick auf eine Formation filtert die Tabelle, ein zweiter Klick hebt den Filter auf', { tag: '@FRM-29' }, async ({ page, worker }) => {
    worker.state.ratesErrorSymbols = ['GBPUSD'];
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    expect(await rowSymbols(page)).toEqual(['EURUSD', 'GBPUSD']);
    await page.getByTestId('fav-form-GAR').click();
    await expect(page.getByTestId('fav-form-GAR')).toHaveAttribute('aria-pressed', 'true');
    expect(await rowSymbols(page)).toEqual(['EURUSD']);
    await page.getByTestId('fav-form-GAR').click();
    await expect(page.getByTestId('fav-form-GAR')).toHaveAttribute('aria-pressed', 'false');
    expect(await rowSymbols(page)).toEqual(['EURUSD', 'GBPUSD']);
  });

  // 1204: the formation is the last step of the filter; its first product opens without a row click, and the card stays open on a repeat
  test('Klick auf eine Formation öffnet das erste Produkt der gefilterten Tabelle', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['GBPUSD', 'EURUSD']);
    await expect(page).not.toHaveURL(/symbol=GBPUSD/);
    await page.getByTestId('fav-form-GAR').click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    await expect(page).toHaveURL(/form=GAR/);
    const first = page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]');
    await expect(first).toHaveAttribute('data-active', 'true');
    await expect(first).toHaveAttribute('data-card-open', 'true');
    // The second click removes the filter only: the product stays
    await page.getByTestId('fav-form-GAR').click();
    await expect(page.getByTestId('fav-form-GAR')).toHaveAttribute('aria-pressed', 'false');
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    // The same product again: the card does not close (a row click on it would close it)
    await page.getByTestId('fav-form-GAR').click();
    await expect(first).toHaveAttribute('data-card-open', 'true');
    await expect(page.getByTestId('favorites-sidebar')).toBeVisible();
  });

  test('Klick auf die Zeile öffnet Produkt, Formation und Zeitraum im Chart', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await page.getByTestId('fav-tf-H4').click();
    await page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"] button').nth(1).click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    await expect(page).toHaveURL(/form=GAR/);
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('formation-chart')).toBeVisible();
  });

  // 1201-A1: the card is its own panel on the left of the favorites
  const favRow = (page: Page, symbol: string) => page.locator(`[data-testid="favorites-row"][data-symbol="${symbol}"]`);
  const favPick = (page: Page, symbol: string) => favRow(page, symbol).locator('button').nth(1);

  test('Zeilenklick öffnet die Karte links neben den Favoriten, ein zweiter Klick auf dasselbe Produkt schließt sie (1201-A1.1, .2, .8)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await storeSidebar(page, { open: true, tab: 'favorites' });
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.getByTestId('chart-panel')).toHaveCount(1);
    await favPick(page, 'GBPUSD').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveAttribute('aria-selected', 'true');
    const card = (await page.locator('[data-panel="card"]').boundingBox())!;
    const favorites = (await page.locator('[data-panel="favorites"]').boundingBox())!;
    const rail = (await page.getByTestId('chart-rail').boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(favorites.x + 0.5);
    expect(favorites.x + favorites.width).toBeLessThanOrEqual(rail.x + 0.5);
    // Rail: the favorites button is above the card button
    const favButton = (await page.getByTestId('chart-rail-favorites').boundingBox())!;
    const cardButton = (await page.getByTestId('chart-rail-card').boundingBox())!;
    expect(favButton.y + favButton.height).toBeLessThanOrEqual(cardButton.y + 0.5);
    await expect(favPick(page, 'GBPUSD')).toHaveAttribute('aria-expanded', 'true');
    await expect(favPick(page, 'EURUSD')).toHaveAttribute('aria-expanded', 'false');
    await expect(favRow(page, 'GBPUSD')).toHaveAttribute('data-card-open', 'true');
    // Another product: the card stays open on the same tab
    await page.getByTestId('chart-card-tab-overview').click();
    await favPick(page, 'EURUSD').click();
    await expect(page).toHaveURL(/symbol=EURUSD/);
    await expect(page.getByTestId('chart-card-tab-overview')).toHaveAttribute('aria-selected', 'true');
    await expect(favPick(page, 'EURUSD')).toHaveAttribute('aria-expanded', 'true');
    // The same product again: the card closes; chart and selected row stay
    await favPick(page, 'EURUSD').click();
    await expect(page.locator('[data-panel="card"]')).toHaveCount(0);
    await expect(page).toHaveURL(/symbol=EURUSD/);
    await expect(favRow(page, 'EURUSD')).toHaveAttribute('data-active', 'true');
    await expect(favPick(page, 'EURUSD')).toHaveAttribute('aria-expanded', 'false');
    // A closed card opens on "conditions" again
    await favPick(page, 'EURUSD').click();
    await expect(page.locator('[data-panel="card"]')).toHaveCount(1);
  });

  test('Mit gewähltem Zeitraum wechselt der Klick auf das offene Produkt den Chart dorthin, statt die Karte zu schließen (1214-A1)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await storeSidebar(page, { open: true, tab: 'favorites' });
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await page.getByTestId('fav-tf-H4').click();
    await favPick(page, 'GBPUSD').click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-panel="card"]')).toHaveCount(1);
    await page.getByTestId('timeframe-H1').click();
    await expect(page).toHaveURL(/tf=H1/);
    // The chart shows another timeframe than the filter: the click brings it back, the card stays
    await favPick(page, 'GBPUSD').click();
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-panel="card"]')).toHaveCount(1);
    // Chart and filter agree now: the next click closes the card as before
    await favPick(page, 'GBPUSD').click();
    await expect(page.locator('[data-panel="card"]')).toHaveCount(0);
    await expect(page.getByTestId('timeframe-H4')).toHaveAttribute('aria-checked', 'true');
  });

  test('Schließen die Favoriten, rückt die offene Karte an die Leiste; zwei Panels machen den Chart um 616 px schmaler (1201-A1.6, .7)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await storeSidebar(page, { open: true, tab: 'favorites' });
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const mainWidth = async () => (await page.getByTestId('formation-main').boundingBox())!.width;
    expect(await mainWidth()).toBe(1440 - 328);
    await favPick(page, 'GBPUSD').click();
    await expect(page.getByTestId('chart-panel')).toHaveCount(2);
    await expect.poll(mainWidth).toBe(1440 - 616);
    await page.getByTestId('chart-rail-favorites').click();
    await expect(page.locator('[data-panel="favorites"]')).toHaveCount(0);
    await expect(page.locator('[data-panel="card"]')).toHaveCount(1);
    await expect.poll(mainWidth).toBe(1440 - 328);
    const card = (await page.locator('[data-panel="card"]').boundingBox())!;
    const rail = (await page.getByTestId('chart-rail').boundingBox())!;
    expect(card.x + card.width).toBeCloseTo(rail.x, 0);
  });

  test('Der alte Speicher {open, tab} wird weiter gelesen (1201-A1)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await storeSidebar(page, { open: true, tab: 'favorites' });
    await openWithFavorites(page, worker, ['EURUSD']);
    await expect(page.locator('[data-panel="favorites"]')).toHaveCount(1);
    await expect(page.locator('[data-panel="card"]')).toHaveCount(0);
    await page.getByTestId('chart-rail-card').click();
    const stored = JSON.parse((await page.evaluate(() => localStorage.getItem('grid-robot-formation-sidebar')))!);
    expect(stored).toMatchObject({ card: true, favorites: true, tab: 'conditions' });
  });

  test('Telefon (UI-39): „Favoriler“ öffnet und schließt die Karte auf Favoriten, „Kart“ auf ihrem letzten Reiter', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await openPage(page, worker);
    const favorites = page.getByTestId('phone-favorites'), card = page.getByTestId('chart-card-open');
    await card.click();
    await page.getByTestId('chart-card-tab-trades').click();
    await card.click();
    await expect(page.getByTestId('chart-card-tab-trades')).toHaveCount(0);
    await favorites.click();
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveAttribute('aria-selected', 'true');
    await favorites.click();
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveCount(0);
    await card.click();
    await expect(page.getByTestId('chart-card-tab-trades')).toHaveAttribute('aria-selected', 'true');
  });

  test('Unter 1024 px öffnet die schwebende Karte wieder auf ihrem letzten Reiter, auch Favoriten (1201-A1)', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await openPage(page, worker);
    const toggle = page.getByTestId('chart-card-open');
    await toggle.click();
    await page.getByTestId('chart-card-tab-favorites').click();
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveAttribute('aria-selected', 'true');
    await toggle.click();
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveCount(0);
    await toggle.click();
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveAttribute('aria-selected', 'true');
  });

  // 1207-A2: no timeframe = all four; a timeframe without a formation is locked; the choice stays; the chart keeps its timeframe
  test('Ohne Zeitraum zählen alle, Zeiträume ohne Formation sind gesperrt, die Wahl bleibt nach dem Neuladen', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.getByTestId('fav-tf-ALL')).toHaveCount(0);
    for (const tf of ['M15', 'H1', 'H4', 'D1']) await expect(page.getByTestId(`fav-tf-${tf}`)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('fav-tf-D1')).toBeDisabled();
    await expect(page.getByTestId('fav-tf-H4')).toBeEnabled();
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('2');
    await page.getByTestId('fav-tf-H4').click();
    await page.reload();
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('fav-tf-H4')).toHaveAttribute('aria-pressed', 'true');
    // Without a timeframe the row opens the highest timeframe with the formation (H4 is the default: the address leaves `tf` out)
    await page.getByTestId('fav-tf-H4').click();
    await page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"] button').nth(1).click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    await expect(page).toHaveURL(/form=GAR/);
    await expect(page).not.toHaveURL(/tf=/);
  });

  test('Die Zeilen der Favoriten stehen in der Reihenfolge Art, Formation, Zeitraum', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const top = (id: string) => page.getByTestId(id).evaluate((el) => el.getBoundingClientRect().top);
    const modes = await top('favorites-modes');
    const forms = await top('favorites-forms');
    const tfs = await top('favorites-timeframes');
    expect(modes).toBeLessThan(forms);
    expect(forms).toBeLessThan(tfs);
  });

  test('Zorunlu şartlar ist gedrückt; losgelassen zählen auch Formationen im Aufbau, und die Wahl bleibt', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const toggle = page.getByTestId('fav-only-valid');
    await expect(toggle).toHaveText(msg('formation.fav.onlyValid'));
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('fav-form-BAT')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // The Bat of H4 is forming: it counts now, as the badge of the single product view does
    await expect(page.getByTestId('fav-form-BAT').getByTestId('hit-badge')).toHaveText('2');
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('2');
    await page.getByTestId('fav-form-BAT').click();
    expect(await rowSymbols(page)).toEqual(['EURUSD', 'GBPUSD']);
    await page.reload();
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('fav-only-valid')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('fav-only-valid').click();
    await expect(page.getByTestId('fav-form-BAT')).toHaveCount(0);
  });

  test('Takip lässt Zorunlu şartlar los, zählt nur Formationen im Aufbau mit C und 3 Pflichtregeln, und die Wahl bleibt', { tag: '@FRM-51' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const watch = page.getByTestId('fav-watch');
    const valid = page.getByTestId('fav-only-valid');
    await expect(watch).toHaveText(msg('formation.fav.watch'));
    await expect(watch).toHaveAttribute('aria-pressed', 'false');
    await watch.click();
    await expect(watch).toHaveAttribute('aria-pressed', 'true');
    await expect(valid).toHaveAttribute('aria-pressed', 'false');
    // The valid Gartley of H4 belongs to Zorunlu şartlar only; the forming Bat has C and at least 3 required rules
    await expect(page.getByTestId('fav-form-GAR')).toHaveCount(0);
    await expect(page.getByTestId('fav-form-BAT').getByTestId('hit-badge')).toHaveText('2');
    await expect(page.getByTestId('fav-tf-H4').getByTestId('hit-badge')).toHaveText('2');
    expect(await page.getByTestId('fav-watch').evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(await valid.evaluate((el) => Math.round(el.getBoundingClientRect().height)));
    await page.reload();
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('fav-watch')).toHaveAttribute('aria-pressed', 'true');
    // Zorunlu şartlar releases Takip; a second click releases it, then all counted hits show
    await page.getByTestId('fav-only-valid').click();
    await expect(page.getByTestId('fav-watch')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('fav-form-BAT')).toHaveCount(0);
    await page.getByTestId('fav-only-valid').click();
    await expect(page.getByTestId('fav-only-valid')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('2');
    await expect(page.getByTestId('fav-form-BAT').getByTestId('hit-badge')).toHaveText('2');
  });

  test('Ein gespeicherter Stand vor Takip (onlyValid aus) gilt als beide Knöpfe los', { tag: '@FRM-51' }, async ({ page, worker }) => {
    await page.addInitScript(() => localStorage.setItem('grid-robot-favorites-view', JSON.stringify({ allTimeframes: false, onlyValid: false })));
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.getByTestId('fav-only-valid')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('fav-watch')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('fav-form-BAT').getByTestId('hit-badge')).toHaveText('2');
  });

  test('Alle Knöpfe der Favoriten haben eine Form: gedrückt mit Linie unten, gleich hoch', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await page.getByTestId('fav-form-GAR').click();
    await page.getByTestId('fav-tf-H4').click();
    const line = (id: string) => page.getByTestId(id).evaluate((el) => {
      const after = getComputedStyle(el, '::after');
      return { content: after.content, height: after.height };
    });
    for (const id of ['fav-tf-H4', 'fav-only-valid', 'fav-form-GAR']) expect(await line(id), id).toEqual({ content: '""', height: '2px' });
    for (const id of ['fav-tf-H1', 'fav-tf-D1']) expect((await line(id)).content, id).toBe('none');
    const height = (locator: ReturnType<Page['getByTestId']>) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().height));
    const strip = await height(page.getByTestId('fav-tf-H4').locator('xpath=ancestor::div[1]'));
    expect(await height(page.getByTestId('fav-only-valid'))).toBe(strip);
    expect(await height(page.getByTestId('fav-form-GAR'))).toBe(strip);
  });

  test('Ein Fehler bei einem Produkt stoppt die anderen nicht und die Zeile gilt als unvollständig', { tag: '@FRM-29' }, async ({ page, worker }) => {
    worker.state.ratesErrorSymbols = ['GBPUSD'];
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]').getByTestId('favorites-row-gap')).toHaveAttribute('data-gap', 'error');
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="EURUSD"]').getByTestId('favorites-row-gap')).toHaveCount(0);
    await expect(page.getByTestId('favorites-gaps')).toHaveText(msg('formation.fav.gaps', { count: 1 }));
  });

  test('Ein Fehler wird im nächsten Prüfschritt erneut versucht, nicht erst mit der nächsten Kerze', { tag: '@FRM-29' }, async ({ page, worker }) => {
    test.setTimeout(90_000);
    worker.state.ratesErrorSymbols = ['GBPUSD'];
    // 1218-A1: only products with the bell are searched by themselves (the next check retries them)
    await page.addInitScript(([key, value]) => localStorage.setItem(key as string, JSON.stringify(value)), ['grid-robot-formation-alarm', { enabled: [`${DEMO_ID}|GBPUSD`], rules: {}, favoritesEnabled: [] }] as const);
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]').getByTestId('favorites-row-gap')).toBeVisible();
    worker.state.ratesErrorSymbols = [];
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]').getByTestId('favorites-row-gap')).toHaveCount(0, { timeout: 45_000 });
  });

  test('Der Hinweis zu den Preisen gehört zum Konto und verschwindet beim Kontowechsel', { tag: '@FRM-29' }, async ({ page, worker }) => {
    worker.overrides.set(`GET /api/market/${DEMO_ID}/quotes`, { status: 500, body: { detail: 'down' } });
    worker.state.favorites[LIVE_ID] = ['EURUSD'];
    await openWithFavorites(page, worker, ['EURUSD']);
    await expect(page.getByTestId('favorites-quotes-failed')).toBeVisible();
    // Die Preise des anderen Kontos kommen erst später: bis dahin darf der Hinweis des alten Kontos nicht stehen
    worker.state.quotesDelayMs = 4000;
    await page.getByRole('combobox', { name: msg('account.select.aria') }).click();
    await page.getByRole('option', { name: /LIVE/ }).click();
    await expect(page).toHaveURL(new RegExp(`account=${LIVE_ID}`));
    // Kürzer als die Verzögerung: der Hinweis muss schon vorher weg sein, nicht erst mit den neuen Preisen
    await expect(page.getByTestId('favorites-quotes-failed')).toHaveCount(0, { timeout: 1500 });
  });

  test('Schlägt das erste Laden der Favoriten fehl, wird im Takt neu geladen und die Meldung erscheint nur einmal', { tag: '@FRM-29' }, async ({ page, worker }) => {
    test.setTimeout(90_000);
    worker.overrides.set(`GET /api/favorites/${DEMO_ID}`, { status: 500, body: { detail: 'down' } });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await page.goto(URL);
    await expect(page.getByText('down')).toHaveCount(1);
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('favorites-empty')).toBeVisible();
    worker.overrides.delete(`GET /api/favorites/${DEMO_ID}`);
    await expect(page.getByTestId('favorites-row')).toHaveCount(1, { timeout: 30_000 });
    expect(worker.callsTo('GET', `/api/favorites/${DEMO_ID}`).length).toBeGreaterThanOrEqual(2);
    await expect(page.getByText('down')).toHaveCount(0);
  });

  test('Preise und Änderung kommen vom Worker, fehlt ein Preis steht ein Strich', { tag: '@FRM-29' }, async ({ page, worker }) => {
    worker.state.quotes = { EURUSD: { last: 1.1, prev_close: 1.0, digits: 5 }, GBPUSD: null };
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const eur = page.locator('[data-testid="favorites-row"][data-symbol="EURUSD"]');
    await expect(eur).toContainText(/1[.,]10000/);
    await expect(eur).toContainText(/\+10[.,]00%/);
    await expect(page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"]')).toContainText('—');
  });

  test('Ohne Favoriten bleibt die Leiste wie bisher und die Seitenleiste verweist auf die Fahne', { tag: '@FRM-29' }, async ({ page, worker }) => {
    // Karte und Favoriten stehen jetzt zusammen offen (1201-A1.7): zwei Panels brauchen 616 px, der Chart braucht ein breites Fenster
    await page.setViewportSize({ width: 1600, height: 900 });
    await openPage(page, worker);
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('favorites-empty')).toHaveText(msg('formation.fav.empty'));
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
    expect(worker.callsTo('GET', /\/quotes$/)).toHaveLength(0);
  });

  test('Die Preise werden nur bei offener Seitenleiste abgefragt', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD'], false);
    expect(worker.callsTo('GET', /\/quotes$/)).toHaveLength(0);
    await showCardTab(page, 'favorites');
    await expect.poll(() => worker.callsTo('GET', /\/quotes$/).length).toBe(1);
  });

  test('Bei 375 px liegt die Seitenleiste über dem Chart, nichts scrollt quer', { tag: '@FRM-29' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    await expect(page.getByTestId('fav-form-GAR')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.locator('[data-testid="favorites-row"][data-symbol="GBPUSD"] button').nth(1).click();
    await expect(page.getByTestId('favorites-panel')).toHaveCount(0);
  });

  // 1216-A2.3: a product that was searched in this tab shows its formations at once; the new search runs silently behind them
  /** A full search runs beside the favorites search in a second Web Worker: on the CI runner it needs more than the 7 s of the default expect */
  const SCAN_WAIT = { timeout: 30_000 };
  /** Holds every M15 request from now on: a new search cannot end, so what the chart shows comes from the memory */
  const holdM15 = async (page: Page) => {
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/market\/[^/]+\/rates\?.*timeframe=M15/, async (route) => { await gate; await route.fallback(); });
    return release;
  };

  test('Zurück zu einem schon gesuchten Produkt: die Formationen stehen sofort, die Suche läuft still dahinter', { tag: '@FRM-48' }, async ({ page, worker }) => {
    // GBPUSD is the only favorite: the favorites search does not know the product of the setup (EURUSD), only the chart searched it
    await openWithFavorites(page, worker, ['GBPUSD']);
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
    await favRow(page, 'GBPUSD').locator('button').nth(1).click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    // 1218-A1: a search does not run again by itself behind a remembered result (no silent search on new candles)
    const release = await holdM15(page);
    const symbol = page.getByTestId('formation-symbol').getByRole('combobox');
    await symbol.fill('EURUSD');
    await page.getByRole('option', { name: /EURUSD/ }).click();
    await expect(page).toHaveURL(/symbol=EURUSD/);
    // The search of EURUSD cannot end (M15 is held), but its formations are there and the row does not say "searching"
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
    await expect(page.getByTestId('formation-forms-empty')).toHaveCount(0);
    release();
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
  });

  test('Klick auf einen Favoriten: das Ergebnis der Favoritensuche steht sofort im Chart', { tag: ['@FRM-48', '@FRM-29'] }, async ({ page, worker }) => {
    await openWithFavorites(page, worker, ['EURUSD', 'GBPUSD']);
    const release = await holdM15(page);
    await favRow(page, 'GBPUSD').locator('button').nth(1).click();
    await expect(page).toHaveURL(/symbol=GBPUSD/);
    // The chart never searched GBPUSD and cannot now (M15 is held): the formations come from the favorites search
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-memory', 'true');
    await expect(page.getByTestId('formation-forms-empty')).toHaveCount(0);
    release();
    await expect(page.getByTestId('formation-form-GAR')).toBeVisible();
  });
});

test.describe('FRM-30 Alarm für Favoriten und Alarm-Produkte auf jeder Seite', () => {
  const KEY = 'grid-robot-formation-alarm';
  const ALARM_URL = `/chart?account=${DEMO_ID}&tf=M15`;
  const gartley = (symbol: string) => msg('formation.alarm.notice.both', { form: msg('formation.form.GAR'), side: msg('formation.side.buy'), symbol, tf: 'H4', point: 'D' });
  const ratesCalls = (worker: MockWorker) => worker.callsTo('GET', /\/market\/.*\/rates$/).length;

  /** Eigene Zeilen des Demo-Kontos im Worker (1208-A1) */
  const alarmRows = (worker: MockWorker) => Object.keys((worker.userPrefs.admin?.formation_alarm_rows as Record<string, { rows?: object }> | undefined)?.[DEMO_ID]?.rows ?? {});
  /** Alter Alarm-Eintrag im Browser vor dem ersten Laden (die Übernahme schreibt ihn in den Worker); `memory` = gemerkter Stand je `${Konto}|${Symbol}` */
  async function seed(page: Page, stored: { active?: boolean; favoritesEnabled?: string[]; enabled?: string[]; memory?: Record<string, unknown>; forms?: string[]; system?: boolean; history?: Record<string, unknown[]>; account?: string }) {
    // Nur Gartley, damit jede Meldung einzeln kommt; `forms` wählt andere Formationen
    const { forms = ['GAR'], system = true, ...rest } = stored;
    const value = JSON.stringify({ prefs: { events: { valid: true, target: true }, forms, system }, enabled: [], memory: {}, favoritesEnabled: [], ...rest });
    await page.addInitScript(([key, json]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, json);
      // Der Service Worker ist in den Tests blockiert: Erlaubnis und Registrierung sind Attrappen, die Meldungen nur aufzeichnen
      const shown: unknown[] = [];
      (window as unknown as { __shown: unknown[] }).__shown = shown;
      Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
      navigator.serviceWorker.getRegistration = () =>
        Promise.resolve({
          showNotification: (title: string, options?: NotificationOptions) => {
            shown.push({ title, body: options?.body, tag: options?.tag, url: (options?.data as { url?: string } | undefined)?.url });
            return Promise.resolve();
          },
        } as unknown as ServiceWorkerRegistration);
    }, [KEY, value] as const);
  }
  const shown = (page: Page) => page.evaluate(() => (window as unknown as { __shown: { title: string; body: string; tag: string; url: string }[] }).__shown);
  /** Ein Durchlauf ist fertig, wenn alle vier Zeiteinheiten der Produkte abgerufen sind */
  const waitForPass = (worker: MockWorker, products: number, passes = 1) => expect.poll(() => ratesCalls(worker), { timeout: 15_000 }).toBeGreaterThanOrEqual(4 * products * passes);
  /** Die Suche des Produkts ist durch; seit FRM-84 merkt der Browser keinen Stand mehr */
  const scanned = (worker: MockWorker, symbol: string) => expect.poll(() => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === symbol).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
  /** Der Worker meldet Gartley H4 (gültig + Zielpunkt) mit Systemmeldung */
  const report = (worker: MockWorker, symbol: string) => worker.pushAlarm(DEMO_ID, { symbol, form: 'GAR', tf: 'H4', events: ['valid', 'target'], channels: { system: true } });
  /** Zur nächsten M15-Kerze mit neuen H4-Kerzen */
  // Die Suche liest H4 erst mit einer neuen H4-Kerze neu (1202-A12.9): neue Kerzen der Fixture kommen darum nach einer vollen H4-Kerze an
  const nextSlot = async (page: Page, worker: MockWorker) => {
    serveFixture(worker, NOW);
    await page.clock.fastForward(4 * 60 * 60_000);
    await page.clock.runFor(1_000);
  };

  test('Eine Meldung des Workers erscheint, während /chart offen ist, als Karte und als Systemmeldung', { tag: ['@FRM-30', '@FRM-84'] }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(ALARM_URL);
    await scanned(worker, 'EURUSD');
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    // Der Browser vergleicht nichts und meldet nichts von selbst
    await expect(page.getByText(gartley('EURUSD'))).toHaveCount(0);

    report(worker, 'EURUSD');
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
    await expect.poll(async () => (await shown(page)).length).toBe(1);
    const [note] = await shown(page);
    expect(note.title).toBe(msg('formation.alarm.system.both', { symbol: 'EURUSD' }));
    expect(note.body).toBe(msg('formation.alarm.system.detail', { form: msg('formation.form.GAR'), side: msg('formation.side.buy'), tf: 'H4' }));
    expect(note.tag).toContain('EURUSD');
    // Der Schlüssel trägt das Konto: gleiche Formation in zwei Konten ersetzt sich nicht
    expect(note.tag).toContain(DEMO_ID);
    expect(note.url).toBe(`/chart?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H4`);
  });

  test('„Anzeigen“ führt von /chart zu Produkt, Formation und Zeiteinheit auf /formasyon', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(ALARM_URL);
    await scanned(worker, 'EURUSD');
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    report(worker, 'EURUSD');
    await alarmShow(page).click();
    await expect(page).toHaveURL(new RegExp(`/chart\\?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H4`));
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    // Mit Favoriten stehen die Formationen in der Favoriten-Zeile: die Liste zeigt die Gartley der Zeiteinheit H4
    await expect(page.getByTestId('candidate-item').first()).toBeVisible();
    await expect(page.getByTestId('formation-symbol').getByRole('combobox')).toHaveValue('EURUSD');
  });

  test('Ein Alarm-Produkt, das kein Favorit ist, wird gesucht, ohne die Zahlen der Favoriten zu verändern; die Meldung kommt vom Worker', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { enabled: [`${DEMO_ID}|GBPUSD`] });
    await page.goto(ALARM_URL);
    await scanned(worker, 'GBPUSD');
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    report(worker, 'GBPUSD');
    await expect(page.getByText(gartley('GBPUSD'))).toBeVisible();
    // Der Favorit EURUSD hat keinen Alarm: keine Meldung für ihn
    await expect(page.getByText(gartley('EURUSD'))).toHaveCount(0);
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await showCardTab(page, 'favorites');
    await expect(page.getByTestId('fav-form-GAR').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('favorites-row')).toHaveCount(1);
  });

  test('Ein unvollständiges Produkt meldet nichts und steht im Menü', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPUSD'];
    worker.state.ratesErrorSymbols = ['GBPUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await openAlarmSettings(page);
    await expect(page.getByTestId('formation-alarm-incomplete')).toContainText('GBPUSD');
    await expect(page.getByTestId('formation-alarm-incomplete')).not.toContainText('EURUSD');
  });

  test('Zwei Tabs lösen nur eine Suche aus', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    // 1107-A21: every tab also loads its own chart and search for the symbol of the page; XAUUSD keeps them apart from the favorite EURUSD
    const url = `${ALARM_URL}&symbol=XAUUSD`;
    const favoriteCalls = () => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === 'EURUSD').length;
    await page.goto(url);
    await waitForPass(worker, 1);
    const second = await page.context().newPage();
    await worker.install(second);
    await second.goto(url);
    await second.waitForTimeout(2000);
    expect(favoriteCalls()).toBe(5);
  });

  test('Kommen die persönlichen Einstellungen spät, sucht der Alarm die Favoriten nur einmal (1116-A35)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    // Vorher startete die Suche mit leerem Alarm-Schlüssel und lief neu an, sobald /me/prefs kam: 8 statt 4 Abrufe
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    worker.userPrefsGetDelayMs = 2500;
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    const favoriteCalls = () => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === 'EURUSD').length;
    await page.goto(`${ALARM_URL}&symbol=XAUUSD`);
    // Der Alarm sucht erst nach den persönlichen Feldern: danach ist der Durchlauf fertig
    await scanned(worker, 'EURUSD');
    expect(favoriteCalls()).toBe(5);
  });

  test('Scheitert das Laden der persönlichen Einstellungen, sucht der Alarm nichts und Favoriten werden nicht von selbst gesucht (1116-A35, 1218-A1)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    // Jede Abfrage von /me/prefs scheitert (auch die Wiederholungen): der Zustand wird „failed“, die Favoriten-Suche läuft trotzdem
    worker.userPrefsGetFailures = 1_000;
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    const favoriteCalls = () => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === 'EURUSD').length;
    await page.goto(`${ALARM_URL}&symbol=XAUUSD`);
    // 1218-A1: without the fields of the user the alarm is off, and favorites are not searched by themselves
    await expect(page.getByTestId('chart-workspace')).toBeVisible();
    await page.waitForTimeout(2000);
    expect(favoriteCalls()).toBe(0);
  });

  test('Ein alter Worker ohne /me/prefs (404): der Alarm sucht nichts (1116-A35, 1218-A1)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    worker.overrides.set('GET /api/me/prefs', { status: 404, body: { detail: 'Not Found' } });
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    const favoriteCalls = () => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === 'EURUSD').length;
    await page.goto(`${ALARM_URL}&symbol=XAUUSD`);
    await expect(page.getByTestId('chart-workspace')).toBeVisible();
    await page.waitForTimeout(2000);
    expect(favoriteCalls()).toBe(0);
  });

  test('Startet das Lesen der persönlichen Einstellungen nie (/auth/me scheitert), sucht der Alarm auch nach der Wartezeit nichts (1116-A35, 1218-A1)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    worker.overrides.set('GET /api/auth/me', { status: 500, body: { detail: 'boom' } });
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    const favoriteCalls = () => worker.callsTo('GET', /\/market\/.*\/rates$/).filter((c) => c.query.get('symbol') === 'EURUSD').length;
    await page.clock.install();
    await page.goto(`${ALARM_URL}&symbol=XAUUSD`);
    await expect(page.getByTestId('chart-workspace')).toBeVisible();
    expect(worker.callsTo('GET', '/api/me/prefs')).toHaveLength(0);
    // Die Wartezeit der Suche auf das erste Lesen (PREFS_WAIT_MS, 15 s)
    await page.clock.runFor(16_000);
    expect(favoriteCalls()).toBe(0);
  });

  test('Ein entferntes Alarm-Produkt wird bei der nächsten Kerze nicht mehr geladen (1116-A35)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    // Zwei Glocken-Produkte ohne Favorit; die Suche lädt sie in dieser Reihenfolge (sortiert), also EURUSD vor GBPUSD
    serveFixture(worker, NOW);
    await seed(page, { enabled: [`${DEMO_ID}|EURUSD`, `${DEMO_ID}|GBPUSD`] });
    await page.clock.install();
    await page.goto(`${ALARM_URL}&symbol=XAUUSD`);
    await scanned(worker, 'GBPUSD');
    await openAlarmSettings(page);
    await page.getByTestId('formation-alarm-extra-EURUSD').click();
    await expect.poll(() => alarmRows(worker).length).toBe(1);
    await page.keyboard.press('Escape');
    const before = worker.callsTo('GET', /\/market\/.*\/rates$/).length;
    const since = () => worker.callsTo('GET', /\/market\/.*\/rates$/).slice(before).map((c) => c.query.get('symbol'));
    await nextSlot(page, worker);
    // GBPUSD kommt in einem Durchlauf nach EURUSD: ist GBPUSD geladen, wäre ein Abruf von EURUSD schon da
    await expect.poll(() => since().includes('GBPUSD'), { timeout: 15_000 }).toBe(true);
    expect(since()).not.toContain('EURUSD');
  });

  test('Die Karte erscheint in beiden Tabs, Systemmeldung und Ton nur im Tab mit dem Lock (FRM-84)', { tag: ['@FRM-30', '@FRM-84'] }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(ALARM_URL);
    await scanned(worker, 'EURUSD');
    // Der zweite Tab öffnet danach und bekommt den Lock nicht
    const second = await page.context().newPage();
    await worker.install(second);
    await seed(second, { favoritesEnabled: [DEMO_ID] });
    await second.goto(ALARM_URL);
    await second.waitForTimeout(1500);
    await expect(second.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    report(worker, 'EURUSD');
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
    await expect(second.getByText(gartley('EURUSD'))).toBeVisible();
    await expect.poll(async () => (await shown(page)).length).toBe(1);
    expect(await shown(second)).toEqual([]);
  });

  test('Was bei geschlossener App entstand, kommt beim Öffnen als eine Sammelmeldung (1219-A1.12)', { tag: ['@FRM-30', '@FRM-84'] }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    // Das Gerät hat die Nummer 1 zuletzt gesehen; vier Meldungen entstanden danach im Worker
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.addInitScript(([key, json]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, json); }, ['grid-robot-formation-alarm-seen', JSON.stringify({ [`admin|${DEMO_ID}`]: 1 })] as const);
    for (const form of ['ABCD', 'GAR', 'BAT', 'CRB', 'CYP']) worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form, tf: 'H4', events: ['valid'], channels: { system: true } });
    await page.goto(ALARM_URL);
    await expect(page.getByText(msg('formation.alarm.notice.since', { count: 4 }))).toBeVisible();
    await expect(alarmShow(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: msg('formation.alarm.openFavorites'), exact: true })).toBeVisible();
    await expect.poll(async () => (await shown(page)).length).toBe(1);
    const [note] = await shown(page);
    expect(note.url).toBe(`/chart?account=${DEMO_ID}`);
    expect(note.tag).toBe(`formation-alarm-since-${DEMO_ID}`);
    // Nach dem Neuladen ist alles gesehen
    await page.reload();
    await expect.poll(() => worker.callsTo('GET', '/api/me/formation-alarm/history').length).toBeGreaterThan(1);
    await page.waitForTimeout(500);
    await expect(page.getByText(msg('formation.alarm.notice.since', { count: 4 }))).toHaveCount(0);
  });

  test('Schließt der Tab mit dem Lock, löst der zweite Tab Systemmeldung und Ton aus (FRM-84)', { tag: ['@FRM-30', '@FRM-84'] }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(ALARM_URL);
    await scanned(worker, 'EURUSD');
    const second = await page.context().newPage();
    await worker.install(second);
    await seed(second, { favoritesEnabled: [DEMO_ID] });
    await second.goto(ALARM_URL);
    await second.waitForTimeout(1500);
    await expect(second.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    // Erst das Schließen des ersten Tabs gibt den Lock frei
    await page.close();
    await expect.poll(async () => {
      report(worker, 'GBPUSD');
      return (await shown(second)).length;
    }, { timeout: 15_000, intervals: [500, 1000] }).toBeGreaterThan(0);
  });

  test('Die Nachricht des Service Workers nach einem Klick auf die Systemmeldung öffnet die Formation ohne Neuladen', { tag: '@FRM-30' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await page.goto(`/chart?account=${DEMO_ID}`);
    const url = `/chart?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H4`;
    // Der Service Worker selbst ist in den Tests blockiert; geprüft wird die Seite, die seine Nachricht annimmt
    // Der Hörer steht erst nach der Hydration: die Nachricht kommt, bis die Seite sie annimmt (auf einem langsamen Rechner nach dem Ladeereignis)
    await expect.poll(async () => {
      await page.evaluate((target) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'formation-alarm-open', url: target } })), url);
      return page.url();
    }, { intervals: [250, 500, 1000] }).toMatch(new RegExp(`/chart\\?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H4`));
  });

  test('Die Schalter „Alle Favoriten“ und „Systemmeldung“ speichern sofort, auch wenn die Browser-Abfrage nie beantwortet wird', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await page.addInitScript(() => {
      // Die Abfrage bleibt offen (Chrome zeigt sie nicht oder niemand antwortet)
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
      Notification.requestPermission = () => new Promise(() => {});
    });
    await page.goto(`/chart?account=${DEMO_ID}`);
    // Erst der Chart des Kontos: ein Panel, das in der Ladeleiste (ohne Konto) geöffnet wird, geht beim Wechsel verloren (UI-15, 1119-A9.1)
    await expect(page.getByTestId('timeframe-select')).toBeVisible();
    await openAlarmSettings(page);
    await page.getByRole('switch', { name: msg('formation.alarm.favorites') }).click();
    await expect(page.getByRole('switch', { name: msg('formation.alarm.favorites') })).toBeChecked();
    await expect.poll(() => (worker.userPrefs.admin?.formation_alarm_rows as Record<string, { fav?: boolean }> | undefined)?.[DEMO_ID]?.fav).toBe(true);
    await page.getByTestId('alarm-cell-favorites-system').click();
    await expect(page.getByTestId('alarm-cell-favorites-system')).toHaveAttribute('aria-checked', 'true');
    // Die Systemmeldung gehört dem Benutzer und liegt im Worker (USR-15)
    await expect.poll(() => (worker.userPrefs.admin?.formation_alarm as { system?: boolean } | undefined)?.system).toBe(true);
  });

  test('Nach dem Neuladen ohne ?account= sucht der Alarm mit dem gemerkten Konto; ohne Verbindung fragt der Browser den Verlauf ab (FRM-84)', { tag: ['@FRM-30', '@FRM-84'] }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], account: DEMO_ID });
    await page.clock.install();
    await page.goto('/chart');
    await scanned(worker, 'EURUSD');
    // /chart ohne gewähltes Konto hat keinen WebSocket: die Meldung kommt mit der Abfrage in Abständen
    await expect(page.locator('html')).not.toHaveAttribute('data-ws-connected', 'true');
    await expect.poll(() => worker.callsTo('GET', '/api/me/formation-alarm/history').length).toBeGreaterThan(0);
    worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'] });
    await page.clock.runFor(61_000);
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
  });

  test('Eine Kontowahl wird für den Alarm gemerkt', { tag: '@FRM-30' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await seed(page, {});
    await page.goto(ALARM_URL);
    await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key) ?? '{}').account === id, [KEY, DEMO_ID] as const);
  });

  test('Das Dashboard wählt nach dem Neuladen kein Konto vor, auch wenn der Alarm eins gemerkt hat', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], account: DEMO_ID });
    await page.goto('/');
    await expect.poll(() => ratesCalls(worker), { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('account-picker')).toBeVisible();
  });

  // Ganz ohne Konto zeigt /chart nur die Kontowahl (ACC-15); das Alarm-Menü ohne Konto gibt es bei einem unbekannten Konto in der Adresse
  const NO_ACCOUNT_URL = '/chart?account=9999';

  test('Ohne gewähltes und ohne gemerktes Konto ruht der Alarm und das Menü sagt es', { tag: '@FRM-30' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await seed(page, {});
    await page.goto(NO_ACCOUNT_URL);
    await page.getByTestId('formation-alarm').click();
    await expect(page.getByTestId('formation-alarm-status')).toHaveText(msg('formation.alarm.status.rest.none'));
    await expect(page.getByTestId('formation-alarm-rest-note')).toBeVisible();
    expect(ratesCalls(worker)).toBe(0);
  });

  test('Ein gemerktes Konto, das es nicht mehr gibt, lässt den Alarm ruhen und das Menü sagt es', { tag: '@FRM-30' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await seed(page, { account: '999999' });
    await page.goto(NO_ACCOUNT_URL);
    await page.getByTestId('formation-alarm').click();
    await expect(page.getByTestId('formation-alarm-status')).toHaveText(msg('formation.alarm.status.rest.gone'));
    expect(ratesCalls(worker)).toBe(0);
    expect(worker.callsTo('GET', /\/favorites\//).length).toBe(0);
  });

  test('Eine geladene leere Kontoliste lässt ein gemerktes Konto ruhen, statt ewig zu prüfen', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.accounts = [];
    serveFixture(worker, NOW);
    await seed(page, { account: DEMO_ID });
    await page.goto('/chart');
    await page.getByTestId('formation-alarm').click();
    await expect(page.getByTestId('formation-alarm-status')).toHaveText(msg('formation.alarm.status.rest.gone'));
  });

  test('Ein Alarm-Produkt bleibt nach dem Neuladen ohne Konto auf der Seite im Menü entfernbar', { tag: '@FRM-30' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await seed(page, { account: DEMO_ID, enabled: [`${DEMO_ID}|EURUSD`] });
    await page.goto(`${NO_ACCOUNT_URL}&symbol=EURUSD`);
    await openAlarmSettings(page);
    await page.getByTestId('formation-alarm-extra-EURUSD').click();
    await expect.poll(() => alarmRows(worker).length).toBe(0);
  });

  test('Ein von einem anderen Tab neu gemerktes Konto wird gegen eine frische Kontoliste geprüft', { tag: '@FRM-30' }, async ({ page, worker }) => {
    const accounts = worker.state.accounts;
    // Die Liste ist nicht leer (sonst lädt auch die Seite nach), enthält aber das spätere Konto noch nicht
    // Zwei Konten: bei genau einem würde die Oberfläche es selbst wählen (ACC-14)
    const others = accounts.filter((a) => String(a.id) !== DEMO_ID);
    worker.state.accounts = [...others, { ...others[0], id: '3003', login: 3003 }];
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], account: '999999' });
    await page.goto(NO_ACCOUNT_URL);
    await page.getByTestId('formation-alarm').click();
    await expect(page.getByTestId('formation-alarm-status')).toHaveText(msg('formation.alarm.status.rest.gone'));
    // Das Konto entsteht, ein anderer Tab merkt es: dieser Tab bekommt nur das storage-Ereignis
    worker.state.accounts = accounts;
    await page.evaluate(([key, id]) => {
      const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...stored, account: id }));
      window.dispatchEvent(new StorageEvent('storage', { key }));
    }, [KEY, DEMO_ID] as const);
    await waitForPass(worker, 1);
  });

  test('Das gewählte Konto geht dem gemerkten vor', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], account: '999999' });
    await page.goto(ALARM_URL);
    await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key) ?? '{}').account === id, [KEY, DEMO_ID] as const);
    await waitForPass(worker, 1);
  });

  test('Das Menü zeigt „Alle Favoriten“, den Stand und die Alarm-Produkte, bei 375 px ohne Querscroll', { tag: '@FRM-30' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], enabled: [`${DEMO_ID}|XAUUSD`] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await openAlarmSettings(page);
    await expect(page.getByRole('switch', { name: msg('formation.alarm.favorites') })).toBeChecked();
    await expect(page.getByTestId('formation-alarm-status')).toContainText('3/3');
    await expect(page.getByTestId('formation-alarm-extra-XAUUSD')).toBeVisible();
    await expect(page.getByTestId('formation-alarm-banner')).toHaveText(msg('formation.alarm.pageOnly'));
    const box = await page.getByTestId('formation-alarm-panel').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  /** Zählt die Ergebnisse, die die Favoriten-Suche dieses Tabs auf dem Kanal verschickt (eine Nachricht je gesuchtem Produkt). Seit 1202-A12.9 liest ein Neustart ohne neue Kerze keine Kerzen neu: die Zahl der GET-Aufrufe sagt darüber nichts mehr. */
  const countPuts = (page: Page) =>
    page.addInitScript(() => {
      const w = window as unknown as { __scanPuts: number };
      w.__scanPuts = 0;
      new BroadcastChannel('grid-favorites-scan').onmessage = (e: MessageEvent<{ type?: string }>) => {
        if (e.data?.type === 'put') w.__scanPuts += 1;
      };
    });
  const scanPuts = (page: Page) => page.evaluate(() => (window as unknown as { __scanPuts: number }).__scanPuts);

  test('Eine Änderung der Trend-Einstellungen startet die Suche neu, ohne neue Kerze', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await countPuts(page);
    await page.goto(`/chart?account=${DEMO_ID}`);
    await waitForPass(worker, 1);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    const before = await scanPuts(page);
    expect(before).toBeGreaterThan(0);
    await page.getByTestId('trend-settings').click();
    await page.getByTestId('trend-settings-panel').getByTestId('trend-minSize').fill('1.5');
    await page.getByTestId('trend-confirm-apply').click();
    await expect.poll(() => scanPuts(page), { timeout: 15_000 }).toBeGreaterThan(before);
  });

  test('Eine Trend-Änderung mitten im Durchlauf: der Browser schreibt keinen Stand und keinen Verlauf mehr in den Speicher (R1-02, FRM-84)', { tag: '@FRM-30' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    // Jede Speicherung des Alarms merken: die Produkte, deren Stand sie trägt
    await page.addInitScript((key) => {
      const writes: string[][] = [];
      (window as unknown as { __alarmWrites: string[][] }).__alarmWrites = writes;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) {
          try { writes.push(Object.keys(JSON.parse(v)).filter((field) => field === 'memory' || field === 'history')); } catch { /* kein JSON */ }
        }
        return original.call(this, k, v);
      };
    }, KEY);
    // GBPUSD lädt langsam: der Durchlauf steckt dort fest, wenn der Trend sich ändert
    let held = 0;
    await page.route(/\/market\/.*\/rates/, async (route) => {
      if (new globalThis.URL(route.request().url()).searchParams.get('symbol') === 'GBPUSD') {
        held += 1;
        await new Promise((resolve) => setTimeout(resolve, 4000));
      }
      await route.fallback().catch(() => undefined);
    });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect.poll(() => held, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => ratesCalls(worker), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    const writes = () => page.evaluate(() => (window as unknown as { __alarmWrites: string[][] }).__alarmWrites.length);
    const before = await writes();
    await page.getByTestId('trend-settings').click();
    await page.getByTestId('trend-settings-panel').getByTestId('trend-minSize').fill('1.5');
    await page.getByTestId('trend-confirm-apply').click();
    // Der neue Durchlauf hängt wieder an GBPUSD (4 s): bis dahin darf nur der Abbruch des alten gespeichert haben
    await page.waitForTimeout(2000);
    const after = await page.evaluate((from) => (window as unknown as { __alarmWrites: string[][] }).__alarmWrites.slice(from), before);
    expect(after.flat()).toEqual([]);
    await expect(page.getByText(gartley('EURUSD'))).toHaveCount(0);
  });

  // 1208-A8 P2: dieselbe Regel wie beim Trend, nur mit den Formationsregeln: der Wert kommt wie von einem zweiten Tab über den BroadcastChannel der Einstellungen
  test('Eine Regel-Änderung mitten im Durchlauf: der Browser meldet nichts und schreibt keinen Stand und keinen Verlauf in den Speicher (1208-A8 P2, FRM-84)', { tag: '@FRM-65' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD', 'GBPUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.addInitScript((key) => {
      const writes: string[][] = [];
      (window as unknown as { __alarmWrites: string[][] }).__alarmWrites = writes;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) {
          try { writes.push(Object.keys(JSON.parse(v)).filter((field) => field === 'memory' || field === 'history')); } catch { /* kein JSON */ }
        }
        return original.call(this, k, v);
      };
    }, KEY);
    let held = 0;
    await page.route(/\/market\/.*\/rates/, async (route) => {
      if (new globalThis.URL(route.request().url()).searchParams.get('symbol') === 'GBPUSD') {
        held += 1;
        await new Promise((resolve) => setTimeout(resolve, 4000));
      }
      await route.fallback().catch(() => undefined);
    });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect.poll(() => held, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => ratesCalls(worker), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    const writes = () => page.evaluate(() => (window as unknown as { __alarmWrites: string[][] }).__alarmWrites.length);
    const before = await writes();
    await page.evaluate(() => {
      const channel = new BroadcastChannel('grid-user-prefs');
      channel.postMessage({ key: 'formation_rules', value: { rules: { libM15: false, oboM15: true } } });
      channel.close();
    });
    await page.waitForTimeout(2000);
    const after = await page.evaluate((from) => (window as unknown as { __alarmWrites: string[][] }).__alarmWrites.slice(from), before);
    expect(after.flat()).toEqual([]);
    await expect(page.getByText(gartley('EURUSD'))).toHaveCount(0);
  });

  test('Alarm aus: kein Alarm-Produkt wird gesucht, auch keins ohne Favorit (R1-06)', { tag: '@FRM-43' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { enabled: [`${DEMO_ID}|GBPUSD`], active: false });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await waitForPass(worker, 1);
    await page.waitForTimeout(1500);
    const symbols = worker.callsTo('GET', /\/market\/.*\/rates$/).map((c) => c.query.get('symbol'));
    expect(symbols).toContain('EURUSD');
    expect(symbols).not.toContain('GBPUSD');
  });

  test('FRM-42 [Yeniden ara]: ein Regler ändert nur den Entwurf; erst die Bestätigung wendet an, speichert und startet die Suche neu', { tag: '@FRM-42' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await countPuts(page);
    await page.goto(`/chart?account=${DEMO_ID}`);
    await waitForPass(worker, 1);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    // auch die Suche der Seite selbst muss fertig sein: sonst kann sie unter Last nach der Favoriten-Suche enden und die Ausgangswerte unten verschieben
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const putsBefore = await scanPuts(page);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('grid-robot-analysis-prefs') ?? '{}').state?.trend?.minSize as number | undefined);
    const applied = await stored();
    await expect(page.getByTestId('trend-confirm')).toHaveCount(0);
    await page.getByTestId('trend-settings').click();
    const panel = page.getByTestId('trend-settings-panel');
    await panel.getByTestId('trend-minSize').fill('1.5');
    const strip = page.getByTestId('trend-confirm');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText(msg('cw.trend.confirm.title'));
    await expect(page.getByTestId('trend-pending-dot')).toBeVisible();
    // Entwurf: nichts gespeichert, keine neue Suche (weder der Favoriten-Suche noch der Suche der Seite selbst, R1-11)
    const before = ratesCalls(worker);
    const pageRuns = () => page.getByTestId('chart-page').getAttribute('data-scan-runs');
    const runs = await pageRuns();
    expect(Number(runs)).toBeGreaterThanOrEqual(0);
    await page.waitForTimeout(1500);
    expect(await stored()).toBe(applied);
    expect(ratesCalls(worker)).toBe(before);
    expect(await scanPuts(page)).toBe(putsBefore);
    expect(await pageRuns()).toBe(runs);
    await page.getByTestId('trend-confirm-apply').click();
    // 1218-A1: EURUSD has the bell, so the alarm search does the new search; the chart takes its result from the memory of the tab (no search of its own)
    await expect(strip).toHaveCount(0);
    await expect(page.getByTestId('trend-pending-dot')).toHaveCount(0);
    expect(await stored()).toBe(1.5);
    await expect.poll(() => scanPuts(page), { timeout: 15_000 }).toBeGreaterThan(putsBefore);
  });

  const storedTrend = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('grid-robot-analysis-prefs') ?? '{}').state?.trend as { minSize: number; changeCloses: number });

  // 1107-A21.8: Entwurf und Bestätigung gelten auf jeder Zeiteinheit (vorher nur in Formation; Setup und Frei wendeten sofort an, R1-03, R1-10)
  test('FRM-42 (A21.8): Entwurf und Bestätigung gelten auf jeder Zeiteinheit; ein Wechsel der Zeiteinheit lässt den Entwurf stehen', { tag: '@FRM-42' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    await page.addInitScript(([key, trend]) => {
      localStorage.setItem(key, JSON.stringify({ state: { trend, showTrend: true }, version: 1 }));
    }, ['grid-robot-analysis-prefs', trendOf(fixtureBars)] as const);
    await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&tf=H1`);
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    const applied = await storedTrend(page);
    await page.getByTestId('trend-settings').click();
    const panel = page.getByTestId('trend-settings-panel');
    await expect(panel.getByTestId('trend-minSize')).toHaveValue(String(applied.minSize));
    await panel.getByTestId('trend-minSize').fill('3.5');
    await expect(page.getByTestId('trend-confirm')).toBeVisible();
    await expect(page.getByTestId('trend-pending-dot')).toBeVisible();
    // Der Entwurf ist nicht angewendet und überlebt den Wechsel der Zeiteinheit
    expect((await storedTrend(page)).minSize).toBe(applied.minSize);
    await page.keyboard.press('Escape');
    await page.getByTestId('timeframe-M5').click();
    await page.getByTestId('timeframe-H4').click();
    await expect(page.getByTestId('trend-pending-dot')).toBeVisible();
    await page.getByTestId('trend-settings').click();
    await expect(page.getByTestId('trend-settings-panel').getByTestId('trend-minSize')).toHaveValue('3.5');
    await page.getByTestId('trend-confirm-apply').click();
    await expect.poll(async () => (await storedTrend(page)).minSize).toBe(3.5);
    await expect(page.getByTestId('trend-pending-dot')).toHaveCount(0);
  });

  test('FRM-42 [Geri al]: der Entwurf kehrt zur angewendeten Einstellung zurück, ohne neue Suche', { tag: '@FRM-42' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await waitForPass(worker, 1);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await page.getByTestId('trend-settings').click();
    const slider = page.getByTestId('trend-settings-panel').getByTestId('trend-minSize');
    const original = await slider.inputValue();
    await slider.fill('1.5');
    await expect(page.getByTestId('trend-confirm')).toBeVisible();
    const before = ratesCalls(worker);
    await page.getByTestId('trend-confirm-revert').click();
    await expect(page.getByTestId('trend-confirm')).toHaveCount(0);
    await expect(slider).toHaveValue(original);
    await page.waitForTimeout(1500);
    expect(ratesCalls(worker)).toBe(before);
  });

  test('Bei 375 px liegt das Glocken-Menü über der Favoriten-Seitenleiste, auch an seinem rechten Rand', { tag: '@FRM-30' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    // Das Menü richtet sich erst an der Glocke aus, wenn die Leiste fertig ist
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await expect(page.getByTestId('chart-card-open')).toBeVisible();
    await page.getByTestId('formation-alarm').click();
    const panel = page.getByTestId('formation-alarm-panel');
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    const covered = await panel.evaluate((el, [x, y]) => {
      const style = document.createElement('style');
      style.textContent = '* { pointer-events: auto !important; }';
      document.head.append(style);
      try {
        const top = document.elementFromPoint(x, y);
        return top === null || !el.contains(top);
      } finally {
        style.remove();
      }
    }, [Math.min(box.x + box.width - 4, 370), box.y + 6]);
    expect(covered).toBe(false);
  });

  test('Bei 375 px verdeckt die Kopfleiste die Reiter der offenen Seitenleiste nicht', { tag: '@FRM-30' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await storeSidebar(page, { open: true, tab: 'favorites' });
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await expect(page.getByTestId('chart-floating-card')).toBeVisible();
    await expect(page.getByTestId('chart-card-tab-favorites')).toBeVisible();
    expect(await onTop(page, page.getByTestId('chart-card-tab-favorites'))).toBe(true);
  });

  const history = () => ({ at: Date.UTC(2025, 10, 16, 9, 30), key: 'k1', symbol: 'EURUSD', form: 'GAR', tf: 'H4', side: 'buy', events: ['valid'], batch: 'single' });
  const openHistory = async (page: Page) => {
    // Erst der Chart des Kontos: davor steht die Seite ohne Konto (NoAccountChart) mit eigenem Alarm-Knopf. Ein dort geöffnetes Panel
    // hat keine Reiter und geht beim Wechsel zum Chart verloren (CI PR 603, Journal 2026-11-17-formation-scan-status-badge)
    await expect(page.getByTestId('timeframe-H4')).toBeVisible();
    await page.getByTestId('formation-alarm').click();
    await page.getByRole('tab', { name: new RegExp(`^${msg('formation.alarm.tab.history')}`) }).click();
  };
  const historyItems = (page: Page) => page.getByTestId('formation-alarm-history-item');

  test('Das Menü öffnet standardmäßig auf dem Verlauf', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    worker.seedAlarm(DEMO_ID, { ...history(), events: ['valid'] });
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    // Erst der Chart des Kontos: ein Panel, das in der Ladeleiste (ohne Konto) geöffnet wird, geht beim Wechsel verloren (UI-15, 1119-A9.1)
    await expect(page.getByTestId('timeframe-select')).toBeVisible();
    await page.getByTestId('formation-alarm').click();
    await expect(page.getByRole('tab', { name: new RegExp(`^${msg('formation.alarm.tab.history')}`) })).toHaveAttribute('aria-selected', 'true');
    await expect(historyItems(page)).toHaveCount(1);
  });

  test('Der Verlauf hält eine Meldung des Workers fest, auch wenn Systemmeldung und Ton aus sind', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], system: false });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await scanned(worker, 'EURUSD');
    await expect(page.locator('html')).toHaveAttribute('data-ws-connected', 'true');
    worker.pushAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'] });
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
    expect(await shown(page)).toEqual([]);
    await openHistory(page);
    await expect(historyItems(page)).toHaveCount(1);
    await expect(historyItems(page).first()).toContainText('EURUSD');
    await expect(historyItems(page).first()).toContainText(msg('formation.form.GAR'));
    await expect(historyItems(page).first()).toContainText('H4');
    await expect(historyItems(page).first()).toContainText(msg('formation.alarm.history.event.both'));
  });

  test('Eine Sammelmeldung steht im Verlauf als einzelne Treffer unter einem Gruppenkopf', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    for (const form of ['ABCD', 'GAR', 'BAT', 'CRB']) worker.seedAlarm(DEMO_ID, { symbol: 'EURUSD', form, tf: 'H4', events: ['valid'], batch: 'many', at: Date.UTC(2025, 10, 16, 9, 30) });
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(page);
    await expect(historyItems(page)).toHaveCount(4);
    await expect(page.getByTestId('formation-alarm-history-group')).toHaveText(new RegExp(msg('formation.alarm.history.group.many', { count: 4 })));
  });

  test('Verlauf löschen leert die Liste im Worker und auf dem anderen Gerät (FRM-84)', { tag: ['@FRM-32', '@FRM-84'] }, async ({ page, worker, browser }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    worker.seedAlarm(DEMO_ID, history());
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    // Zweites Gerät: eigener Browser-Kontext, derselbe Verlauf im Worker
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    const { MockWorker: Device } = await import('../fixtures/mock-worker');
    const otherWorker = new Device();
    otherWorker.state.favorites[DEMO_ID] = ['EURUSD'];
    worker.linkDevice(otherWorker);
    await otherWorker.install(otherPage);
    await seed(otherPage, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await otherPage.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(otherPage);
    await expect(historyItems(otherPage)).toHaveCount(1);
    await openHistory(page);
    await expect(historyItems(page)).toHaveCount(1);
    await page.getByTestId('formation-alarm-history-clear').click();
    await expect(page.getByTestId('formation-alarm-history-empty')).toBeVisible();
    expect(worker.callsTo('DELETE', '/api/me/formation-alarm/history')).toHaveLength(1);
    // Das andere Gerät erfährt es über den WebSocket
    await expect(otherPage.getByTestId('formation-alarm-history-empty')).toBeVisible();
    await other.close();
  });

  test('Ein zweiter Tab zeigt den neuen Eintrag im Verlauf', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, FORMING_NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await scanned(worker, 'EURUSD');
    const second = await page.context().newPage();
    await worker.install(second);
    await second.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(second);
    await expect(second.getByTestId('formation-alarm-history-empty')).toBeVisible();
    worker.pushAlarm(DEMO_ID, { symbol: 'EURUSD', form: 'GAR', tf: 'H4', events: ['valid', 'target'] });
    await expect(page.getByText(gartley('EURUSD'))).toBeVisible();
    await expect(historyItems(second)).toHaveCount(1);
  });

  test('Ein Klick auf einen Eintrag öffnet Produkt, Formation und Zeiteinheit', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    worker.seedAlarm(DEMO_ID, history());
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(page);
    await historyItems(page).first().click();
    await expect(page).toHaveURL(new RegExp(`/chart\\?account=${DEMO_ID}&symbol=EURUSD&form=GAR&tf=H4`));
    // Das Menü schließt, damit der gewählte Chart frei liegt
    await expect(page.getByTestId('formation-alarm-panel')).toHaveCount(0);
  });

  test('Ohne Meldung sagt der Verlauf, dass noch nichts gemeldet wurde, und „Verlauf löschen“ ist aus', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(page);
    await expect(page.getByTestId('formation-alarm-history-empty')).toHaveText(new RegExp(msg('formation.alarm.history.empty')));
    await expect(page.getByTestId('formation-alarm-history-clear')).toBeDisabled();
  });

  test('Nach der Kappung auf 100 zählt der Gruppenkopf die Zeilen, die darunter stehen', { tag: '@FRM-32' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    // Die älteste Gruppe hat nur noch zwei Einträge, der Rest fiel an der Grenze (100 im Worker) heraus
    for (const i of [0, 1]) worker.seedAlarm(DEMO_ID, { ...history(), key: `o${i}`, at: Date.UTC(2025, 10, 16, 9, 0), batch: 'since' });
    for (let i = 0; i < 98; i++) worker.seedAlarm(DEMO_ID, { ...history(), key: `s${i}`, at: Date.UTC(2025, 10, 16, 12, 0, 98 - i) });
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    await openHistory(page);
    await expect(historyItems(page)).toHaveCount(100);
    await expect(page.getByTestId('formation-alarm-history-group')).toHaveText(new RegExp(msg('formation.alarm.history.group.since', { count: 2 })));
  });

  test('Der Verlauf passt bei 375 px ohne Querscroll', { tag: '@FRM-32' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    serveFixture(worker, NOW);
    for (let i = 0; i < 8; i++) worker.seedAlarm(DEMO_ID, { ...history(), key: `k${i}`, at: Date.UTC(2025, 10, 16, 9, i) });
    await seed(page, { favoritesEnabled: [DEMO_ID], forms: [] });
    await page.goto(`/chart?account=${DEMO_ID}`);
    // Wie im Menü-Test oben: erst wenn die Leiste fertig ist, sitzt die Glocke an ihrem Platz; das Menü richtet sich beim Öffnen daran aus
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-favorites-scan-ms', /^\d+$/);
    await openHistory(page);
    await expect(historyItems(page)).toHaveCount(8);
    // Das Menü öffnet mit einer kurzen Bewegung: die Breite wird erst danach gemessen
    const right = async () => { const box = await page.getByTestId('formation-alarm-panel').boundingBox(); return box!.x + box!.width; };
    await expect.poll(right).toBeLessThanOrEqual(375);
    expect((await page.getByTestId('formation-alarm-panel').boundingBox())!.x).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

test.describe('FRM-31 laufende Kerze', () => {
  test('Der Chart endet auf dem Preis der laufenden M15-Kerze, die Suche bleibt gleich', { tag: '@FRM-31' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    const series = worker.state.ratesSeries as Record<string, number[][]>;
    const price = 1.2222;
    // H4 hat eine eigene laufende Kerze mit anderem Schluss; der Chart muss trotzdem den M15-Preis zeigen
    series.H4 = [...series.H4, [NOW, 1.2, 1.2, 1.2, 1.2345]];
    series.M15 = [[NOW - 900, 1.2, 1.2, 1.2, 1.2], [NOW, price, price, price, price]];
    worker.state.ratesLive = { H4: NOW, M15: NOW };
    await page.goto(URL);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    await expect(page.getByTestId('formation-form-GAR').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('formation-form-BAT').getByTestId('hit-badge')).toHaveText('1');
    await expect(page.getByTestId('formation-chart')).toHaveAttribute('data-last-price', `${NOW}:${price}`);
  });

  test('Die laufende Kerze übernimmt beim Wechsel der Zeiteinheit nicht Hoch und Tief der vorigen', { tag: '@FRM-31' }, async ({ page, worker }) => {
    serveFixture(worker, NOW);
    const series = worker.state.ratesSeries as Record<string, number[][]>;
    const closed = series.H4;
    // Beide Kerzen haben dieselbe Öffnungszeit, wie in der ersten Stunde einer H4-Kerze
    series.H4 = [...closed, [NOW, 1.2, 1.5, 0.9, 1.2]];
    series.H1 = [...closed, [NOW, 1.2, 1.21, 1.19, 1.2]];
    series.M15 = [[NOW - 900, 1.2, 1.2, 1.2, 1.2], [NOW, 1.2, 1.2, 1.2, 1.2]];
    worker.state.ratesLive = { H4: NOW, H1: NOW, M15: NOW };
    await page.goto(`${URL}&form=GAR`);
    await expect(page.getByTestId('chart-page')).toHaveAttribute('data-scan-ms', /^\d+$/);
    const chart = page.getByTestId('formation-chart');
    await expect(chart).toHaveAttribute('data-last-range', '0.9:1.5');
    await page.getByTestId('timeframe-H1').click();
    await expect(chart).toHaveAttribute('data-last-range', '1.19:1.21');
  });
});

/**
 * Ob das Element in seiner Mitte obenauf gemalt wird. elementFromPoint überspringt Elemente mit pointer-events: none
 * (so ist die Kopfleiste gesetzt); für die Prüfung gilt deshalb kurz überall pointer-events: auto.
 */
async function onTop(page: Page, target: ReturnType<Page['getByTestId']>) {
  const box = (await target.boundingBox())!;
  return target.evaluate((el, [x, y]) => {
    const style = document.createElement('style');
    style.textContent = '* { pointer-events: auto !important; }';
    document.head.append(style);
    try {
      const top = document.elementFromPoint(x, y);
      return top !== null && (top === el || el.contains(top));
    } finally {
      style.remove();
    }
  }, [box.x + box.width / 2, box.y + box.height / 2]);
}

test.describe('ANA-21 Trendzug auf /formasyon', () => {
  test.use({ viewport: { width: 1440, height: 900 }, appLocale: 'de' });
  test('Trend-Knopf schaltet die Linie aus den geladenen Kerzen an und aus, ohne neue Abfrage', { tag: '@ANA-21' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const toggle = page.getByTestId('trend-toggle');
    const surface = page.getByTestId('formation-chart').locator('[data-trend]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(surface).toHaveAttribute('data-trend', '0');
    const ratesBefore = worker.callsTo('GET', /\/rates/).length;
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => Number(await surface.getAttribute('data-trend'))).toBeGreaterThan(0);
    await expect(page.getByTestId('trend-settings')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(surface).toHaveAttribute('data-trend', '0');
    expect(worker.callsTo('GET', /\/rates/)).toHaveLength(ratesBefore);
  });
});

// Defekt seit PR #250 (FRM-27): die Kopfleiste (z-50, deckender Hintergrund) lag über der Werkzeugleiste des Charts.
// toBeVisible() und Box-Vergleiche sehen keine Überdeckung, deshalb prüft elementFromPoint, was obenauf liegt.
test.describe('FRM-23 Werkzeugleiste des Charts liegt obenauf', () => {
  const cases = [
    { width: 1440, favorites: false },
    // Geschlossene Seitenleiste: ab Chartbereich 71rem (1136 px) stehen die Werkzeuge in der Kopfleiste, ab 79rem (1264 px) zeigt der
    // Status-Knopf Pille und Zähler; die Grenzfälle und 20 px Browser-Schrift prüft der Block „Browser-Schrift“ unten
    { width: 1480, favorites: false, closed: true },
    { width: 1440, favorites: false, closed: true },
    { width: 1340, favorites: false, closed: true },
    { width: 1280, favorites: false },
    { width: 1280, favorites: true },
    { width: 1024, favorites: false },
    { width: 375, favorites: false },
    { width: 375, height: 667, favorites: false },
  ];
  for (const { width, height = 900, favorites, closed = false } of cases) {
    test.describe(`${width}×${height} px${favorites ? ' mit Favoriten' : ''}${closed ? ' ohne Seitenleiste' : ''}`, () => {
      test.use({ viewport: { width, height }, appLocale: 'de' });
      test(`Indikatoren und Trend sind nicht verdeckt und überlappen die Kopfleiste nicht (${width}×${height} px${favorites ? ', Favoriten offen' : ''}${closed ? ', Seitenleiste zu' : ''})`, { tag: ['@FRM-23', '@ANA-21'] }, async ({ page, worker }) => {
        if (closed) await storeSidebar(page, { open: false, tab: 'conditions' });
        await openPage(page, worker, `${URL}&form=GAR`);
        if (favorites) {
          await showCardTab(page, 'favorites');
          await expect(page.getByTestId('favorites-panel')).toBeVisible();
        }
        const tools = page.getByTestId('workspace-toolbar');
        const indicators = tools.getByRole('button', { name: msg('cw.indicators', {}, 'de') });
        const trend = page.getByTestId('trend-toggle');
        await expect.poll(() => onTop(page, indicators)).toBe(true);
        await expect.poll(() => onTop(page, trend)).toBe(true);
        // Alle Bedienelemente der Kopfleiste bleiben links der Werkzeugleiste oder liegen in einer anderen Zeile
        const box = (await tools.boundingBox())!;
        const controls = page.getByTestId('chart-topbar').locator('button, [role="combobox"], input');
        for (const control of await controls.all()) {
          const c = await control.boundingBox();
          if (!c || c.width === 0) continue;
          const sameRow = c.y < box.y + box.height && c.y + c.height > box.y;
          if (sameRow) expect(c.x + c.width).toBeLessThanOrEqual(box.x);
        }
        // Das Zahnrad öffnet seine Einstellungen ganz im Bild, auch wenn die Leiste unten schwebt
        await page.getByTestId('trend-settings').click();
        const settings = page.getByTestId('trend-settings-panel');
        await expect(settings).toBeVisible();
        // Gemessen wird der scrollende Rahmen des Menüs, nicht der (höhere) Inhalt
        const frame = settings.locator('..');
        const panel = (await frame.boundingBox())!;
        expect(panel.y).toBeGreaterThanOrEqual(0);
        expect(panel.y + panel.height).toBeLessThanOrEqual(height);
        // Die erste Zeile des Panels ist nicht von der Kopfleiste verdeckt (das Panel geht unten nach oben auf)
        await expect.poll(() => onTop(page, page.getByTestId('trend-rule'))).toBe(true);
        await expect.poll(() => onTop(page, frame)).toBe(true);
      });
    });
  }

  // Defekt 2026-11-02: die Schwellen standen in px, Kopfleiste und Werkzeuge wachsen in rem mit der Browser-Schrift.
  // Bei 20 px lag die Werkzeugleiste über Zeitrahmen, Alarm und Status-Knopf, und die zusammengedrückte Kopfleiste schob die Zeitrahmen über das Konto.
  // Schwelle A = 71rem Chartbereich (16 px: 1136 px, 20 px: 1420 px; offene Seitenleiste: 16 px 328 px, 20 px 410 px), B = 79rem (Status-Knopf voll).
  test.describe('Browser-Schrift', () => {
  test.use({ appLocale: 'de' });
  // UI-17 S2: die Werkzeug-Pakete stehen standardmäßig unten (vorher ab 71rem oben in der Kopfleiste); ‚oben‘ gilt für Pakete, die in Zeile 1 gelegt sind (eigener Test darunter)
  const cases = [
    { font: 20, width: 1728, closed: false, tools: 'unten' },
    { font: 20, width: 1920, closed: false, tools: 'unten' },
    { font: 20, width: 1440, closed: true, tools: 'unten' },
    { font: 20, width: 1550, closed: true, tools: 'unten' },
    { font: 20, width: 1728, closed: true, tools: 'unten' },
    // 16 px genau an den Schwellen: Chartbereich 1136 px (A, kompakter Status-Knopf) und 1264 px (B, voller Knopf)
    { font: 16, width: 1176, closed: true, tools: 'unten' },
    { font: 16, width: 1304, closed: true, tools: 'unten' },
  ];
  for (const { font, width, closed, tools } of cases) {
    test(`Bei ${font} px Browser-Schrift überlappen sich keine Bedienelemente der Kopfleiste und der Werkzeugleiste (${width} px${closed ? ', Seitenleiste zu' : ''}, Werkzeuge ${tools})`, { tag: '@FRM-23' }, async ({ page, worker }) => {
      await page.setViewportSize({ width, height: 900 });
      if (closed) await storeSidebar(page, { open: false, tab: 'conditions' });
      await openPage(page, worker, `${URL}&form=GAR`);
      // Wie die Browser-Einstellung „Schriftgröße: groß“
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}px`;
      }, font);
      await expect.poll(async () => {
        // Die Kopfleiste ist bis 91rem Containerbreite ein Raster (UI-15, `contents` am Kopfleisten-Knoten): Bezugspunkt ist die Leiste als Ganzes, Zeile 1 ist 38 px hoch
        const bar = (await page.getByTestId('chart-topbar').boundingBox())!;
        const box = (await page.getByTestId('workspace-toolbar').boundingBox())!;
        if (box.y + box.height <= bar.y + 39) return 'oben';
        return box.y >= bar.y + bar.height ? 'unten' : 'dazwischen';
      }).toBe(tools);
      await expect.poll(() => page.evaluate(() => {
        const controls = [...document.querySelectorAll('[data-testid="chart-topbar"] :is(button, [role="combobox"], input), [data-testid="workspace-toolbar"] button')]
          // Die Favoriten-Fahne liegt absichtlich im Produktfeld (FormationSelectors.tsx, absolute right-2.5)
          .filter((el) => el.getBoundingClientRect().width > 0 && el.getAttribute('data-testid') !== 'favorite-flag');
        const overlaps: string[] = [];
        for (const [i, a] of controls.entries()) {
          for (const b of controls.slice(i + 1)) {
            if (a.contains(b) || b.contains(a)) continue;
            const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
            if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) {
              overlaps.push(`${a.getAttribute('aria-label') ?? a.textContent} ↔ ${b.getAttribute('aria-label') ?? b.textContent}`);
            }
          }
        }
        return overlaps;
      })).toEqual([]);
      await expect.poll(() => onTop(page, page.getByTestId('trend-toggle'))).toBe(true);
    });
  }
  });

  // UI-17 S2: Pakete in Zeile 1 liegen im Rest der Kopfleiste (DockRow) und überlappen keine Bedienelemente der Kopfleiste (vorher: Werkzeugleiste mit Reserve rechts, UI-14)
  for (const { font, width } of [{ font: 16, width: 1440 }, { font: 20, width: 1920 }, { font: 16, width: 1176 }]) {
    test(`Werkzeug-Pakete in Zeile 1 überlappen die Kopfleiste nicht (${font} px Schrift, ${width} px)`, { tag: ['@FRM-23', '@UI-17'] }, async ({ page, worker }) => {
      await page.addInitScript(() => {
        const key = 'grid-robot-chart-workspaces-v1', raw = JSON.parse(localStorage.getItem(key) || '{"version":1}');
        localStorage.setItem(key, JSON.stringify({ ...raw, version: 1, dockLayout: { row1: ['view', 'indicators', 'edit', 'window', 'account'], row2: [], bottom: [], free: {}, pos: {} } }));
      });
      await page.setViewportSize({ width, height: 900 });
      await storeSidebar(page, { open: false, tab: 'conditions' });
      await openPage(page, worker, `${URL}&form=GAR`);
      await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}px`; }, font);
      const row = page.getByTestId('dock-row-row1');
      await expect(row).toBeVisible();
      await expect(page.locator('[data-testid="workspace-toolbar"]')).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => {
        const controls = [...document.querySelectorAll('[data-testid="chart-topbar"] :is(button, [role="combobox"], input), [data-testid="dock-row-row1"] button')]
          .filter((el) => el.getBoundingClientRect().width > 0 && el.getAttribute('data-testid') !== 'favorite-flag');
        const overlaps: string[] = [];
        for (const [i, a] of controls.entries()) {
          for (const b of controls.slice(i + 1)) {
            if (a.contains(b) || b.contains(a)) continue;
            const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
            if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) overlaps.push(`${a.getAttribute('aria-label') ?? a.textContent} ↔ ${b.getAttribute('aria-label') ?? b.textContent}`);
          }
        }
        return overlaps;
      })).toEqual([]);
      // Die Zeile bricht nie um: alle Pakete in einer Linie, nicht breiter als ihre Zeile
      const box = (await row.boundingBox())!;
      for (const id of ['view', 'indicators', 'edit', 'window']) {
        const g = (await page.locator(`[data-dock-wrap="${id}"]`).boundingBox())!;
        expect(g.x + g.width, id).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    });
  }

  test.describe('Menü der Kopfleiste', () => {
    test.use({ viewport: { width: 1280, height: 900 }, appLocale: 'de' });
    test('Das Alarm-Menü rechts in der Kopfleiste liegt obenauf und überschneidet die Werkzeugleiste nicht', { tag: '@FRM-23' }, async ({ page, worker }) => {
      await openPage(page, worker, `${URL}&form=GAR`);
      await page.getByTestId('formation-alarm').click();
      const panel = page.getByTestId('formation-alarm-panel');
      await expect(panel).toBeVisible();
      await expect.poll(() => onTop(page, panel)).toBe(true);
      const p = (await panel.boundingBox())!;
      const tools = (await page.getByTestId('workspace-toolbar').boundingBox())!;
      const overlaps = p.x < tools.x + tools.width && p.x + p.width > tools.x && p.y < tools.y + tools.height && p.y + p.height > tools.y;
      expect(overlaps).toBe(false);
      await expect.poll(() => onTop(page, page.getByTestId('trend-toggle'))).toBe(true);
    });
  });
});

test.describe('FRM-37 Seitenleiste mit Reitern Bedingungen und Favoriten (ab lg Leiste + Panel, 1107-A21.22)', () => {
  const geometry = (page: Page) =>
    page.evaluate(() => {
      const box = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect() ?? null;
      return { main: box('formation-main'), card: box('chart-panel'), rail: box('chart-rail'), strip: box('favorites-strip') };
    });

  for (const width of [1440, 1100, 1024]) {
    test(`Das offene Panel steht neben dem Chart; der Chart ist um Panel und Leiste schmaler (${width} px)`, { tag: '@FRM-37' }, async ({ page, worker }) => {
      await page.setViewportSize({ width, height: 800 });
      await openPage(page, worker, `${URL}&form=GAR`);
      // Erster Besuch ab lg: offen auf „Bedingungen“
      await expect(page.getByTestId('conditions-panel')).toBeVisible();
      const open = await geometry(page);
      expect(open.strip, 'es gibt keinen Favoritenstreifen mehr').toBeNull();
      expect(open.main!.width).toBe(width - 328);
      expect(open.card!.width).toBe(288);
      expect(open.rail!.width).toBe(40);
      expect(open.card!.left).toBeGreaterThanOrEqual(open.main!.right);
      expect(open.rail!.left).toBeGreaterThanOrEqual(open.card!.right);
      expect(open.rail!.right).toBeLessThanOrEqual(width);
      const chart = (await page.getByTestId('formation-chart').boundingBox())!;
      expect(chart.x + chart.width).toBeLessThanOrEqual(open.card!.left);
      await page.getByTestId('chart-rail-card').click();
      await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
      const closed = await geometry(page);
      expect(closed.main!.width).toBe(width - 40);
      expect(closed.rail!.left).toBeGreaterThanOrEqual(closed.main!.right);
      expect((await page.getByTestId('formation-chart').boundingBox())!.width).toBe(chart.width + 288);
    });
  }

  test('Mit größerer Schrift im Browser (20 px) überlappt der Chart das offene Panel nicht', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await openPage(page, worker, `${URL}&form=GAR`);
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    // Wie die Browser-Einstellung „Schriftgröße: groß“: rem-Breiten wachsen mit, px-Werte nicht
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '20px';
    });
    const open = await geometry(page);
    expect(open.main!.right).toBeLessThanOrEqual(open.card!.left);
    expect(open.rail!.right).toBeLessThanOrEqual(1440);
    expect(open.card!.right).toBeLessThanOrEqual(open.rail!.left);
    await expect.poll(async () => {
      const chart = (await page.getByTestId('formation-chart').boundingBox())!;
      return chart.x + chart.width;
    }).toBeLessThanOrEqual(open.card!.left);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('Leiste: „Karte“ zeigt Bedingungen, Übersicht und Trades, „Favoriten“ ein eigenes Panel; der Knopf klappt zu und auf, der Reiter wechselt ohne Schließen', { tag: '@FRM-37' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await openPage(page, worker, `${URL}&form=GAR`);
    const conditionsTab = page.getByTestId('chart-card-tab-conditions');
    const favoritesButton = page.getByTestId('chart-rail-favorites');
    await expect(conditionsTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('chart-card-tab-favorites')).toHaveCount(0);
    await expect(favoritesButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('favorites-panel')).toHaveCount(0);
    await favoritesButton.click();
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    // 1201-A1.5: the card stays open beside the favorites
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    await expect(favoritesButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('favorites-add')).toBeVisible();
    await favoritesButton.click();
    await expect(page.getByTestId('favorites-add')).toHaveCount(0);
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    // Der Knopf „Karte“ klappt das Panel zu und wieder auf, der Reiter bleibt
    await page.getByTestId('chart-rail-card').click();
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    await page.getByTestId('chart-rail-card').click();
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
  });

  test('Der Status-Knopf zeigt den Kandidaten und öffnet und schließt den Reiter Bedingungen', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    const chip = page.getByTestId('formation-status-chip');
    await expect(chip.getByTestId('status-verdict')).toHaveAttribute('data-verdict', 'valid');
    await expect(chip).toContainText(/\d+\/\d+ · \d+\/\d+/);
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    // Die Favoriten sind ein eigenes Panel: sie ändern den Zustand des Knopfes nicht (1201-A1.5)
    await page.getByTestId('chart-rail-favorites').click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
  });

  test('Status-Knopf: unter 79rem Chartbreite (1264 px; Seite 1300 px mit 40 px Leiste) kompakt mit Symbolen, ab 79rem Pille und Zähler; Werkzeuge stehen unten ohne Überlappung', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await storeSidebar(page, { open: false, tab: 'conditions' });
    await page.setViewportSize({ width: 1300, height: 900 });
    await openPage(page, worker, `${URL}&form=GAR`);
    const chip = page.getByTestId('formation-status-chip');
    // Chartbereich 1260 px (Seite 1300 px minus 40 px Leiste): kompakt
    await expect(chip.getByTestId('status-verdict-icon')).toBeVisible();
    await expect(chip.getByTestId('status-verdict-icon')).toHaveAttribute('data-verdict', 'valid');
    await expect(chip.getByTestId('status-counts')).toBeHidden();
    await expect(chip.getByTestId('status-verdict')).toBeHidden();
    // Seite, Urteil und Zähler stehen im Namen, der Hinweis nennt sie ebenfalls
    await expect(chip).toHaveAccessibleName(new RegExp(`${msg('formation.side.buy')}.*${msg('formation.verdict.valid')}.*\\d+/\\d+.*\\d+/\\d+`));
    const tools = (await page.getByTestId('workspace-toolbar').boundingBox())!;
    const topbar = (await page.getByTestId('chart-topbar').boundingBox())!;
    const compact = (await chip.boundingBox())!;
    // UI-17 S2: die Werkzeug-Pakete stehen in der unteren Leiste des Charts, unter der Kopfleiste (vorher in Zeile 1 rechts vom Status-Knopf)
    expect(tools.y).toBeGreaterThanOrEqual(topbar.y + topbar.height);
    expect(compact.y + compact.height).toBeLessThanOrEqual(topbar.y + topbar.height);
    // Chartbereich 1264 px: Pille und Zähler
    await page.setViewportSize({ width: 1304, height: 900 });
    await expect(chip.getByTestId('status-verdict')).toBeVisible();
    await expect(chip.getByTestId('status-counts')).toBeVisible();
    await expect(chip.getByTestId('status-verdict-icon')).toBeHidden();
    await expect.poll(async () => {
      const full = (await chip.boundingBox())!;
      const bar = (await page.getByTestId('workspace-toolbar').boundingBox())!;
      return bar.y - (full.y + full.height);
    }).toBeGreaterThanOrEqual(0);
  });

  test('Ohne Kandidat ist der Status-Knopf deaktiviert und sein Hinweis nennt den Grund', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&tf=M15`);
    const chip = page.getByTestId('formation-status-chip');
    await expect(chip).toBeDisabled();
    await chip.locator('..').hover();
    await expect(page.getByText(msg('formation.status.empty.hint'))).toBeVisible();
  });

  test('Offen/zu und Reiter bleiben nach dem Neuladen; erster Besuch: unter lg zu', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await openPage(page, worker, `${URL}&form=GAR`);
    await page.getByTestId('chart-rail-favorites').click();
    await page.reload();
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    await page.getByTestId('chart-rail-favorites').click();
    await page.getByTestId('chart-rail-card').click();
    await page.reload();
    await expect(page.getByTestId('chart-topbar')).toBeVisible();
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    // Gespeichert ist der letzte Reiter: der Statuschip öffnet die Karte auf Bedingungen
    await page.getByTestId('formation-status-chip').click();
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
  });

  test('Bei 375 px: Karte zu, geöffnet über dem Chart, ohne Querscroll', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openPage(page, worker, `${URL}&form=GAR`);
    await expect(page.getByTestId('chart-card-tab-conditions')).toHaveCount(0);
    await page.getByTestId('chart-card-open').click();
    await page.getByTestId('chart-card-tab-conditions').click();
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    await expect(page.getByTestId('candidate-item').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByTestId('chart-card-tab-favorites').click();
    await expect(page.getByTestId('favorites-panel')).toBeVisible();
    const after = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(after).toBeLessThanOrEqual(0);
  });

  test('Gruppen klappen ein und aus, die Zeilen der Gruppe verschwinden, die Hervorhebung bleibt', { tag: '@FRM-37' }, async ({ page, worker }) => {
    await openPage(page, worker, `${URL}&form=GAR`);
    for (const kind of ['required', 'exclusion']) {
      const group = page.getByTestId(`group-${kind}`);
      const toggle = page.getByTestId(`group-toggle-${kind}`);
      await expect(group.getByTestId('check-row').first()).toBeVisible();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(group.getByTestId('check-row')).toHaveCount(0);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(group.getByTestId('check-row').first()).toBeVisible();
    }
    // Nach dem Ein- und Ausklappen hebt eine Zeile ihre Zeichnungen weiter hervor
    await page.locator('[data-testid="check-row"][data-rule-id="GAR-03"]').hover();
    await expect(page.getByTestId('formation-overlay').locator('[data-active="true"]').first()).toBeAttached();
  });

  test('Reiter: Pfeiltasten wechseln den Reiter, Reiter und Inhalt sind verbunden', { tag: '@FRM-37' }, async ({ page, worker }) => {
    worker.state.favorites[DEMO_ID] = ['EURUSD'];
    await openPage(page, worker, `${URL}&form=GAR`);
    const conditionsTab = page.getByTestId('chart-card-tab-conditions');
    await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', (await conditionsTab.getAttribute('id'))!);
    await conditionsTab.focus();
    await conditionsTab.press('ArrowRight');
    await expect(page.getByTestId('chart-card-tab-overview')).toBeFocused();
    await expect(page.getByTestId('chart-card-tab-overview')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', (await page.getByTestId('chart-card-tab-overview').getAttribute('id'))!);
    await page.getByTestId('chart-card-tab-overview').press('ArrowLeft');
    await expect(conditionsTab).toBeFocused();
    await expect(page.getByTestId('conditions-panel')).toBeVisible();
    // Der Status-Knopf verweist nur auf den Inhalt, wenn er da ist
    const chip = page.getByTestId('formation-status-chip');
    await expect(chip).toHaveAttribute('aria-controls', 'formation-conditions');
    await chip.click();
    await expect(chip).not.toHaveAttribute('aria-controls', /.+/);
  });
});
