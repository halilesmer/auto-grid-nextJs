/**
 * BKT-35: Reiter „Formation“ der Seite /backtest (Plan 1208-B1, Schritt 3): Filterkarte, Ansicht „Pie“ und „Findings“.
 * Die Aufzeichnung steht im Mock-Worker (formation-history-mock.ts); die Kursoren stehen am Ende der Kerzen, die Seite sucht nur nach, wenn eine
 * Menge fehlt (Regelwechsel).
 */
import type { Page } from '@playwright/test';
import { HISTORY_FORMS } from '../../src/lib/formation/history';
import { setKeyOf } from '../../src/lib/formation/historyView';
import { DEFAULT_TREND_SETTINGS } from '../../src/lib/formation/params';
import { groupZones, makeZone } from '../fixtures/data';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';
import { noPriceClock } from '../fixtures/no-price-clock';

const NOW = Date.UTC(2025, 10, 17, 12) / 1000;
const DAY = 86400;
const URL = `/backtest?account=${DEMO_ID}&tab=formation&range=all`;
const RULE = DEFAULT_TREND_SETTINGS.rule;
const SET = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
const OTHER = setKeyOf({ trend: { ...DEFAULT_TREND_SETTINGS, rule: 'groesse' }, entryRule: true });
const NEVER = setKeyOf({ trend: { ...DEFAULT_TREND_SETTINGS, rule: 'welle' }, entryRule: true });

let seq = 0;
const trade = (over: Record<string, unknown>) => ({
  key: `t${(seq += 1)}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW - 9 * DAY, valid_at: NOW - 9 * DAY + 14400, status: 'stopped', big_open: false, reentry_open: false, end_time: NOW - 8 * DAY, stop_by: 'close', result_r: -1, partial: false, checked_to: NOW, ended: true, updated_at: 1, ...over,
});
const win = (over: Record<string, unknown>) => trade({ status: 'tp12', result_r: 1.5, ...over });
/** `n` Handel, die erste `wins` gewinnen; jeder schließt an einem eigenen Tag */
const batch = (n: number, wins: number, over: Record<string, unknown>) =>
  Array.from({ length: n }, (_, i) => (i < wins ? win({ end_time: NOW - (2 + i) * DAY, ...over }) : trade({ end_time: NOW - (2 + i) * DAY, ...over })));

const cursors = () => HISTORY_FORMS.flatMap((form) => ['EURUSD', 'XAUUSD', 'GBPUSD'].map((symbol) => ({ symbol, form, rule_version: 99, scanned_from: NOW - 10 * DAY, scanned_to: NOW, partial_from: null })));
const makeSet = (trades: Record<string, unknown>[]) => ({
  settings: { trend: DEFAULT_TREND_SETTINGS, entryRule: true }, created_at: Date.now() - 120_000, last_used_at: Date.now() - 120_000,
  trades: Object.fromEntries(trades.map((t) => [t.key as string, t])) as never, cursors: cursors(),
});

const MAIN = [
  ...batch(10, 7, { symbol: 'EURUSD', form: 'BUT', tf: 'H4' }),
  ...batch(3, 2, { symbol: 'EURUSD', form: 'GAR', tf: 'D1' }),
  ...batch(9, 2, { symbol: 'XAUUSD', form: 'BAT', tf: 'H1' }),
  ...batch(2, 1, { symbol: 'GBPUSD', form: 'CRB', tf: 'M15' }),
];

function seed(worker: MockWorker, main = MAIN, other: Record<string, unknown>[] = batch(9, 0, { symbol: 'EURUSD', form: 'BAT', tf: 'H1' })) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: [], H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD'];
  worker.state.formationHistory[DEMO_ID] = { [SET]: makeSet(main) as never, [OTHER]: makeSet(other) as never };
}

const filter = (page: Page, id: 'rule' | 'form' | 'tf') => page.getByTestId(`bt-${id}`);
const badge = (page: Page, i: number) => page.getByTestId('bt-badges').locator('span[data-testid^="bt-badge-"]').nth(i);
const formName = (code: string) => msg(`formation.form.${code}` as never);

test.beforeEach(({ page }) => noPriceClock(page));

/** 1213-A1.2: Filter wirken erst mit „Uygula“ */
const applyFilters = (page: Page) => page.getByTestId('bt-apply').click();

test.describe('BKT Formation-Reiter', () => {
  test('Filterkarte: Zahlen neben den Optionen folgen den übrigen Filtern; Abzeichen zeigen die Auswahl', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    // Favoriten (EURUSD, XAUUSD): BUT 10, GAR 3, BAT 9; CRB (GBPUSD) gehört nicht dazu
    await expect(filter(page, 'form').locator(`option[value="BUT"]`)).toHaveText(msg('btf.form.option', { name: formName('BUT'), count: 10 }));
    await expect(filter(page, 'form').locator(`option[value="CRB"]`)).toHaveText(msg('btf.form.option', { name: formName('CRB'), count: 0 }));
    await expect(filter(page, 'tf').locator('option[value="H4"]')).toHaveText(msg('btf.tf.option', { tf: 'H4', count: 10 }));
    await expect(badge(page, 0)).toContainText(msg(`cw.trend.rule.${RULE}` as never));
    await expect(badge(page, 1)).toContainText(msg('btf.symbol.fav'));

    // Formasyon BAT gewählt: die Zeiteinheiten zählen nur BAT (H1: 9); die Formations-Zahlen bleiben (eigene Dimension)
    await filter(page, 'form').selectOption('BAT');
    await applyFilters(page);
    await expect(filter(page, 'tf').locator('option[value="H1"]')).toHaveText(msg('btf.tf.option', { tf: 'H1', count: 9 }));
    await expect(filter(page, 'tf').locator('option[value="H4"]')).toHaveText(msg('btf.tf.option', { tf: 'H4', count: 0 }));
    await expect(filter(page, 'form').locator(`option[value="BUT"]`)).toHaveText(msg('btf.form.option', { name: formName('BUT'), count: 10 }));
    await expect(badge(page, 2)).toContainText(formName('BAT'));

    // Hesap, Zeitraum: Eingabefeld „Von“ bekommt beim Öffnen den Fokus
    await page.getByTestId('range-trigger').click();
    await expect(page.getByTestId('range-from')).toBeFocused();
  });

  // 1214-A2.2.2 = A: Handel einer alten Regelversion im Bereich, den der aktuelle Kursor suchte (bayat), zählen nirgends; vor dem Bereich zählen sie
  test('Bayat-Handel zählen im Reiter nicht (außerhalb des gesuchten Bereichs schon)', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker, [
      ...MAIN,
      ...batch(4, 0, { symbol: 'EURUSD', form: 'BUT', tf: 'H4', rule_version: 0 }),
      ...batch(2, 0, { symbol: 'EURUSD', form: 'BUT', tf: 'H4', rule_version: 0, valid_at: NOW - 12 * DAY }),
    ]);
    await page.goto(URL);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    // BUT: 10 aktuelle + 2 alte vor dem Bereich; die 4 bayat zählen nicht
    await expect(filter(page, 'form').locator(`option[value="BUT"]`)).toHaveText(msg('btf.form.option', { name: formName('BUT'), count: 12 }));
    await expect(filter(page, 'tf').locator('option[value="H4"]')).toHaveText(msg('btf.tf.option', { tf: 'H4', count: 12 }));
  });

  test('Pie: Anteile mit Namen; Scheibe wählen ändert die Filter nicht, zeigt Zeiteinheiten und Produkte nebeneinander, „Alle Formationen“ kehrt zurück', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    // Gewinner: BUT 7, GAR 2, BAT 2 (11); BUT 64 %
    await expect(page.getByTestId('bt-pie-centre-share')).toHaveText('64 %');
    await expect(page.getByTestId('bt-pie-label').first()).toContainText('BUT');
    await expect(page.getByTestId('bt-pie-general')).toBeVisible();
    await expect(page.getByTestId('bt-pie-detail')).toHaveCount(0);
    await expect(page.getByTestId('bt-pie-chart')).toHaveAttribute('data-size', '280');

    await page.getByTestId('bt-pie-row-GAR').click();
    await expect(page.getByTestId('bt-pie-general')).toHaveCount(0);
    await expect(page.getByTestId('bt-pie-detail')).toContainText(formName('GAR'));
    await expect(page.getByTestId('bt-pie-chart')).toHaveAttribute('data-size', '190');
    // Zeiteinheiten und Produkte: nur D1 hat Handel, nur EURUSD
    await expect(page.getByTestId('bt-pie-detail').locator('[data-id="D1"]')).toContainText(msg('btf.detail.trades', { count: 3 }));
    await expect(page.getByTestId('bt-pie-detail').locator('[data-id="H4"]')).toContainText(msg('btf.detail.none'));
    await expect(page.getByTestId('bt-pie-detail').locator('[data-id="EURUSD"]')).toBeVisible();
    // Die Filter blieben, ein „erneut anwenden“-Knopf gibt es nicht
    await expect(filter(page, 'form')).toHaveValue('');
    await expect(badge(page, 2)).toContainText(msg('btf.tf.all'));
    // Die Ansicht selbst ändert keinen Filter: „Uygula“ hat nichts anzuwenden
    await expect(page.getByTestId('bt-apply')).toHaveAttribute('data-pending', 'false');

    await page.getByTestId('bt-pie-all').click();
    await expect(page.getByTestId('bt-pie-general')).toBeVisible();
    await expect(page.getByTestId('bt-pie-detail')).toHaveCount(0);
    await expect(page.getByTestId('bt-pie-chart')).toHaveAttribute('data-size', '280');
  });

  test('Findings: Sätze mit Zahlen; wenige Handel; leere Auswahl', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await page.getByRole('tab', { name: msg('btf.view.findings'), exact: true }).click();
    await expect(page.getByTestId('bt-findings')).toBeVisible();
    // BUT·H4: 7 Gewinner (+1,5) 3 Verlierer: +7,5 R
    await expect(page.getByTestId('bt-finding-best')).toContainText(`${formName('BUT')} · H4`);
    await expect(page.getByTestId('bt-finding-best')).toContainText(msg('btf.find.best.symbol.win', { symbol: 'EURUSD' }));
    await expect(page.getByTestId('bt-finding-avoid')).toContainText(`${formName('BAT')} · H1`);
    await expect(page.getByTestId('bt-finding-lastWin')).toContainText('EURUSD');
    await expect(page.getByTestId('bt-finding-form')).toContainText(formName('BUT'));
    await expect(page.getByTestId('bt-finding-best')).not.toContainText(msg('btf.find.best.few', { name: '', n: 0, total: '', hit: '', positive: 0, active: 0 }).slice(0, 12));
    // Es gibt keine Zeile „Antwort“
    await expect(page.getByTestId('bt-findings')).not.toContainText(/Cevap|Answer|Antwort/);

    // Wenige Handel: nur GAR (3 Handel)
    await filter(page, 'form').selectOption('GAR');
    await applyFilters(page);
    await expect(page.getByTestId('bt-finding-best')).toContainText(msg('btf.find.best.few', { name: `${formName('GAR')} · D1`, n: 3, total: '+2,0 R', hit: '67 %', positive: 1, active: 1 }).slice(0, 40));
    await expect(page.getByTestId('bt-finding-avoid')).toContainText(msg('btf.find.avoid.none', { min: 8 }));

    // Leere Auswahl: GAR auf H4 gibt es nicht
    await filter(page, 'tf').selectOption('H4');
    await applyFilters(page);
    await expect(page.getByTestId('bt-findings-empty')).toHaveText(msg('btf.empty'));
    await page.getByRole('tab', { name: msg('btf.view.pie'), exact: true }).click();
    await expect(page.getByTestId('bt-pie-empty')).toHaveText(msg('btf.empty'));
  });

  test('Trendregel: eine andere Menge wird gelesen; die beste Kombination verliert, dann steht kein Lob im Text; nie gesuchte Menge löst die Suche aus', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await filter(page, 'rule').selectOption('groesse');
    await applyFilters(page);
    // Menge „groesse“: nur 9 verlorene BAT·H1-Handel von EURUSD: keine Gewinner, die Pie bleibt ohne Scheiben
    await expect(page.getByTestId('bt-pie-chart')).toContainText(msg('btf.pie.noWins'));
    await page.getByRole('tab', { name: msg('btf.view.findings'), exact: true }).click();
    const best = page.getByTestId('bt-finding-best');
    await expect(best).toContainText(`${formName('BAT')} · H1`);
    await expect(best).toContainText(msg('btf.find.best.symbol.loss', { symbol: 'EURUSD' }));
    await expect(best).not.toContainText(msg('btf.find.best.symbol.win', { symbol: 'EURUSD' }));
    await expect(page.getByTestId('bt-finding-form')).toContainText(msg('btf.find.form.none', { name: formName('BAT'), total: '−9,0 R' }).slice(0, 30));
    // Die beste Kombination ist nie zugleich „meiden“
    await expect(page.getByTestId('bt-finding-avoid')).toContainText(msg('btf.find.avoid.none', { min: 8 }));

    // Nie gesuchte Menge: die Seite liest und durchsucht genau diese Menge (der Mock legt sie ohne neue Kerzen nicht an)
    const asked = page.waitForRequest((req) => req.method() === 'GET' && req.url().includes('/formation-history/') && decodeURIComponent(req.url()).includes(`set=${NEVER}`));
    await filter(page, 'rule').selectOption('welle');
    await applyFilters(page);
    await asked;
    await expect(filter(page, 'rule')).toHaveValue('welle');
    await expect(page.getByTestId('bt-findings-empty')).toHaveText(msg('btf.empty'));
  });

  test('Symbol: Hepsi zählt alle gespeicherten Produkte; ein gemerktes Produkt wird gewählt und mit × gelöscht', { tag: '@BKT-35' }, async ({ page, worker }) => {
    seed(worker);
    await page.addInitScript((acc) => localStorage.setItem('grid-robot-bt-formation', JSON.stringify({ state: { recent: { [acc]: ['GBPUSD', 'AUDUSD'] } }, version: 1 })), DEMO_ID);
    await page.goto(URL);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    await expect(filter(page, 'form').locator('option[value="CRB"]')).toHaveText(msg('btf.form.option', { name: formName('CRB'), count: 0 }));

    await page.getByTestId('bt-symbol-trigger').click();
    // GBPUSD hat Handel (2), AUDUSD wurde nie gesucht
    await expect(page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]')).toContainText(msg('btf.symbol.item', { symbol: 'GBPUSD', count: 2 }));
    await expect(page.locator('[data-testid="bt-symbol-item"][data-symbol="AUDUSD"]')).toContainText(msg('btf.symbol.notScanned', { symbol: 'AUDUSD' }));
    await page.getByTestId('bt-symbol-all').click();
    await applyFilters(page);
    await expect(page.getByTestId('bt-symbol-label')).toContainText(msg('btf.symbol.all', { count: 3 }));
    await expect(filter(page, 'form').locator('option[value="CRB"]')).toHaveText(msg('btf.form.option', { name: formName('CRB'), count: 2 }));
    await expect(page.getByTestId('bt-pie-row-CRB')).toBeVisible();

    await page.getByTestId('bt-symbol-trigger').click();
    await page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]').getByRole('button').first().click();
    await applyFilters(page);
    await expect(page.getByTestId('bt-symbol-label')).toHaveText('GBPUSD');
    await expect(badge(page, 1)).toContainText('GBPUSD');
    await expect(page.getByTestId('bt-pie-row-BUT')).toHaveCount(0);
    await expect(page.getByTestId('bt-pie-row-CRB')).toBeVisible();

    await page.getByTestId('bt-symbol-trigger').click();
    await page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]').getByTestId('bt-symbol-remove').click();
    await expect(page.locator('[data-testid="bt-symbol-item"][data-symbol="GBPUSD"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('bt-symbol-label')).toHaveText(msg('btf.symbol.fav'));
  });
});
