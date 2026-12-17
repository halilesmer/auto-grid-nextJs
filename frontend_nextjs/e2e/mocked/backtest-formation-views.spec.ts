/**
 * BKT-36: Reiter „Formation“ der Seite /backtest, die neun weiteren Ansichten (Plan 1208-B1, Schritt 5): Heat map, Ranking, Podium, Cube, Scatter, Drill-down, Curves, Consistency, Compare.
 * Dieselbe Aufzeichnung wie in backtest-formation.spec.ts: Favoriten EURUSD und XAUUSD, BUT·H4 10 Handel (7 Gewinne, +7,5 R), GAR·D1 3 (+2,0 R), BAT·H1 9 (2 Gewinne, −4,0 R).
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
const SET = setKeyOf({ trend: DEFAULT_TREND_SETTINGS, entryRule: true });
const OTHER = setKeyOf({ trend: { ...DEFAULT_TREND_SETTINGS, rule: 'groesse' }, entryRule: true });

let seq = 0;
const trade = (over: Record<string, unknown>) => ({
  key: `v${(seq += 1)}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 99, points: {}, entry: 1.1, stop: 1.09, tp1: 1.11, tp2: 1.12, tp_big: null, run: null,
  entry_time: NOW - 9 * DAY, valid_at: NOW - 9 * DAY + 14400, status: 'stopped', big_open: false, reentry_open: false, end_time: NOW - 8 * DAY, stop_by: 'close', result_r: -1, partial: false, checked_to: NOW, ended: true, updated_at: 1, ...over,
});
const win = (over: Record<string, unknown>) => trade({ status: 'tp12', result_r: 1.5, ...over });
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

function seed(worker: MockWorker) {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  worker.state.ratesSeries = { D1: [], H4: [], H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
  worker.state.favorites[DEMO_ID] = ['EURUSD', 'XAUUSD'];
  worker.state.formationHistory[DEMO_ID] = { [SET]: makeSet(MAIN) as never, [OTHER]: makeSet(batch(9, 0, { symbol: 'EURUSD', form: 'BAT', tf: 'H1' })) as never };
}

const VIEWS = ['pie', 'findings', 'heat', 'rank', 'podium', 'cube', 'scatter', 'drill', 'curves', 'cons', 'cmp'] as const;
const ROOT: Record<(typeof VIEWS)[number], string> = { pie: 'bt-pie', findings: 'bt-findings', heat: 'bt-heat', rank: 'bt-rank', podium: 'bt-podium', cube: 'bt-cube', scatter: 'bt-scatter', drill: 'bt-drill', curves: 'bt-curves', cons: 'bt-cons', cmp: 'bt-cmp' };
const open = (page: Page, view: (typeof VIEWS)[number]) => page.getByRole('tab', { name: msg(`btf.view.${view}` as never), exact: true }).click();
const formName = (code: string) => msg(`formation.form.${code}` as never);

test.beforeEach(({ page }) => noPriceClock(page));

/** 1213-A1.2: Filter wirken erst mit „Uygula“ */
const applyFilters = (page: Page) => page.getByTestId('bt-apply').click();

test.describe('BKT Formation-Reiter: weitere Ansichten', () => {
  test('Ansichtsleiste: 11 Ansichten in der Reihenfolge des Entwurfs, Pie ist die Vorgabe, jede Ansicht öffnet sich', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await expect(page.getByTestId('bt-pie')).toBeVisible();
    const names = await page.getByRole('tab').allTextContents();
    expect(names.filter((n) => VIEWS.some((v) => n.includes(msg(`btf.view.${v}` as never))))).toHaveLength(11);
    expect(VIEWS.map((v) => msg(`btf.view.${v}` as never))).toEqual(['Pasta', 'Bulgular', 'Isı haritası', 'Sıralama', 'Podyum', 'Küp', 'Saçılım', 'Daralt', 'Eğriler', 'Tutarlılık', 'Karşılaştır']);
    for (const v of VIEWS) {
      await open(page, v);
      await expect(page.getByTestId(ROOT[v])).toBeVisible();
    }
  });

  test('Heat map: Zelle mit Punkten; ein Produkt wählen ändert nur die Ansicht, nicht die Filter', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'heat');
    const cell = page.locator('[data-testid="bt-heat-cell"][data-form="BUT"][data-tf="H4"]');
    await expect(cell).toHaveAttribute('data-n', '10');
    // 0,75 × √10 = 2,4
    await expect(cell.getByTestId('bt-heat-score')).toHaveText('2,4');
    await expect(page.locator('[data-testid="bt-heat-cell"][data-form="BAT"][data-tf="H1"] [data-testid="bt-heat-score"]')).toHaveText('-1,3');
    await expect(page.locator('[data-testid="bt-heat-cell"][data-form="BUT"][data-tf="D1"]')).toHaveAttribute('data-n', '0');
    await page.getByTestId('bt-heat-symbol-XAUUSD').click();
    await expect(cell).toHaveAttribute('data-n', '0');
    await expect(page.locator('[data-testid="bt-heat-cell"][data-form="BAT"][data-tf="H1"]')).toHaveAttribute('data-n', '9');
    await expect(page.getByTestId('bt-form')).toHaveValue('');
    await page.getByTestId('bt-heat-symbol-all').click();
    await expect(cell).toHaveAttribute('data-n', '10');
  });

  test('Ranking: Sortierung ändert die Reihenfolge; die Reihe zeigt Summe, Trefferquote, Profitfaktor, Rückgang und Plus-Monate', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'rank');
    const rows = page.getByTestId('bt-rank-row');
    await expect(rows).toHaveCount(3);
    // Punkte: BUT 2,4 · GAR 1,2 · BAT −1,3
    await expect(rows.nth(0)).toContainText(`${formName('BUT')} · H4 · EURUSD`);
    await expect(rows.nth(0)).toContainText('+7,5 R');
    await expect(rows.nth(0)).toContainText('70 %');
    await expect(rows.nth(0)).toContainText('1/1 ay');
    await expect(rows.nth(1)).toContainText(`${formName('GAR')} · D1`);
    await expect(rows.nth(2)).toContainText(`${formName('BAT')} · H1 · XAUUSD`);
    // nach Zahl der Handel: BUT 10, BAT 9, GAR 3
    await page.getByTestId('bt-rank-sort-n').click();
    await expect(rows.nth(1)).toContainText(formName('BAT'));
    await expect(rows.nth(2)).toContainText(formName('GAR'));
    await expect(page.getByTestId('bt-rank-sort-n')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('bt-rank-more')).toHaveCount(0);
  });

  test('Podium: nur Kombinationen mit positiver Summe; die verlierende wird nie gelobt; Aufschlüsselung darunter', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'podium');
    const places = page.getByTestId('bt-podium-place');
    // BAT·H1 hat 9 Handel, aber −4,0 R: nicht auf dem Podium; es bleiben zwei Plätze
    await expect(places).toHaveCount(2);
    await expect(places.nth(0)).toContainText(`${formName('BUT')} · H4`);
    await expect(places.nth(0)).toContainText('+7,5 R');
    await expect(places.nth(0)).toContainText('EURUSD');
    await expect(places.nth(1)).toContainText(`${formName('GAR')} · D1`);
    await expect(page.getByTestId('bt-podium')).not.toContainText(`${formName('BAT')} · H1`);
    await expect(page.getByTestId('bt-panel-form').getByTestId('bt-bar-row')).toHaveCount(3);
    await expect(page.getByTestId('bt-panel-tf').getByTestId('bt-bar-row')).toHaveCount(3);
    await expect(page.getByTestId('bt-panel-symbol').getByTestId('bt-bar-row')).toHaveCount(2);
  });

  test('Cube: je Produkt ein Balken, Farbe nach Vorzeichen', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'cube');
    const row = page.locator('[data-testid="bt-cube-row"][data-form="BUT"]');
    const bars = row.getByTestId('bt-cube-cell').nth(1).getByRole('img');
    await expect(bars).toHaveCount(2);
    await expect(bars.nth(0)).toHaveAttribute('aria-label', msg('btf.cube.bar', { symbol: 'EURUSD', total: '+7,5 R' }));
    await expect(bars.nth(0)).toHaveClass(/bg-success/);
    await expect(bars.nth(1)).toHaveAttribute('aria-label', msg('btf.cube.bar.none', { symbol: 'XAUUSD' }));
    await expect(page.locator('[data-testid="bt-cube-row"][data-form="BAT"]').getByTestId('bt-cube-cell').nth(2).getByRole('img').nth(1)).toHaveClass(/bg-danger/);
    await expect(page.getByTestId('bt-cube')).toContainText(msg('btf.cube.order', { symbols: 'EURUSD · XAUUSD' }));
  });

  test('Scatter: Punkte ab 3 Handel, die fünf stabilsten ohne die verlierende Kombination', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'scatter');
    await expect(page.getByTestId('bt-scatter-point')).toHaveCount(3);
    await expect(page.getByTestId('bt-scatter-zone')).toBeVisible();
    const chips = page.getByTestId('bt-scatter-chip');
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toContainText(`${formName('BUT')} · H4`);
    await expect(page.getByTestId('bt-scatter-top')).not.toContainText(`${formName('BAT')} · H1`);
  });

  test('Drill-down: Formation → Zeiteinheit → Produkt; die Auswahl ändert die Filter nicht', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'drill');
    // Vorgabe: die stabilste Formation (BUT)
    await expect(page.getByTestId('form')).toContainText(msg('btf.drill.step1'));
    await expect(page.getByTestId('bt-drill-form-BUT')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tf').getByTestId('bt-drill-row')).toHaveCount(0);
    await page.getByTestId('bt-drill-form-GAR').click();
    await expect(page.getByTestId('bt-drill-form-GAR')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('bt-drill-tf-D1')).toBeVisible();
    await expect(page.getByTestId('bt-drill-tf-H4')).toHaveCount(0);
    await expect(page.getByTestId('symbol')).toContainText(msg('btf.drill.step3', { form: formName('GAR'), tf: msg('btf.drill.allTf') }));
    await page.getByTestId('bt-drill-tf-D1').click();
    await expect(page.getByTestId('symbol')).toContainText(msg('btf.drill.step3', { form: formName('GAR'), tf: 'D1' }));
    await expect(page.getByTestId('symbol').getByTestId('bt-drill-row')).toHaveCount(1);
    await expect(page.getByTestId('bt-form')).toHaveValue('');
    await expect(page.getByTestId('bt-tf')).toHaveValue('');
  });

  test('Curves: eine Karte je Formation, eine Linie je Zeiteinheit mit Handel', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'curves');
    await expect(page.getByTestId('bt-curve-card')).toHaveCount(3);
    const but = page.locator('[data-testid="bt-curve-card"][data-form="BUT"]');
    await expect(but.locator('polyline')).toHaveCount(1);
    await expect(but.locator('polyline')).toHaveAttribute('data-tf', 'H4');
    // 10 Handel → 10 Schritte plus der Nullpunkt (jeder schließt an einem eigenen Tag)
    expect(((await but.locator('polyline').getAttribute('points')) ?? '').split(' ')).toHaveLength(11);
    await expect(but).toContainText('+7,5 R');
  });

  test('Consistency: Monatszeile je Formation mit Plus-Monaten', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'cons');
    const but = page.locator('[data-testid="bt-cons-row"][data-form="BUT"]');
    await expect(but.getByTestId('bt-cons-cell')).toHaveCount(1);
    await expect(but.getByTestId('bt-cons-cell')).toHaveText('+8');
    await expect(but).toContainText('1/1 ay');
    await expect(page.locator('[data-testid="bt-cons-row"][data-form="BAT"] [data-testid="bt-cons-cell"]')).toHaveText('-4');
    await expect(page.getByTestId('bt-panel-tf').getByTestId('bt-bar-row')).toHaveCount(3);
  });

  test('Compare: zwei Kombinationen nebeneinander; eine andere wählen ändert die Zahlen', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'cmp');
    await expect(page.getByTestId('bt-cmp-a').locator('option')).toHaveCount(3);
    await expect(page.getByTestId('bt-cmp-total').locator('[data-side="a"]')).toHaveText('+7,5 R');
    await expect(page.getByTestId('bt-cmp-total').locator('[data-side="b"]')).toHaveText('+2,0 R');
    await page.getByTestId('bt-cmp-b').selectOption({ index: 2 });
    await expect(page.getByTestId('bt-cmp-total').locator('[data-side="b"]')).toHaveText('-4,0 R');
    await expect(page.getByTestId('bt-cmp-trades').locator('[data-side="b"]')).toHaveText('9');
    // BAT·H1: 9 Handel (genug), Punkte unter null
    await expect(page.getByTestId('bt-cmp-conf')).toContainText(msg('btf.conf.weak'));
  });

  test('Leere Auswahl: jede der neun Ansichten zeigt den Text „Bu seçimde biten işlem yok“', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await page.getByTestId('bt-form').selectOption('GAR');
    await page.getByTestId('bt-tf').selectOption('H4');
    await applyFilters(page);
    for (const [view, id] of [['heat', 'heat'], ['rank', 'rank'], ['podium', 'podium'], ['cube', 'cube'], ['scatter', 'scatter'], ['drill', 'drill'], ['curves', 'curves'], ['cons', 'cons'], ['cmp', 'cmp']] as const) {
      await open(page, view);
      await expect(page.getByTestId(`bt-${id}-empty`)).toHaveText(msg('btf.empty'));
    }
  });

  test('Wenige Handel: eine Formation mit 3 Handeln füllt jede Ansicht ohne Fehler; Compare nimmt dieselbe Kombination zweimal', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await page.getByTestId('bt-form').selectOption('GAR');
    await applyFilters(page);
    await open(page, 'podium');
    await expect(page.getByTestId('bt-podium-place')).toHaveCount(1);
    await open(page, 'rank');
    await expect(page.getByTestId('bt-rank-row')).toHaveCount(1);
    await expect(page.getByTestId('bt-rank-row')).toContainText(msg('btf.conf.few'));
    await open(page, 'scatter');
    await expect(page.getByTestId('bt-scatter-point')).toHaveCount(1);
    await open(page, 'cmp');
    await expect(page.getByTestId('bt-cmp-a').locator('option')).toHaveCount(1);
    await expect(page.getByTestId('bt-cmp-total').locator('[data-side="a"]')).toHaveText('+2,0 R');
    await expect(page.getByTestId('bt-cmp-total').locator('[data-side="b"]')).toHaveText('+2,0 R');
    await open(page, 'drill');
    await expect(page.getByTestId('bt-drill-form-GAR')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Verlierende Menge: Podium bleibt leer, die Saçılım-Liste lobt nichts, die Isı-Zelle ist rot', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await page.getByTestId('bt-rule').selectOption('groesse');
    await applyFilters(page);
    await open(page, 'podium');
    await expect(page.getByTestId('bt-podium-none')).toHaveText(msg('btf.podium.none'));
    await expect(page.getByTestId('bt-podium-place')).toHaveCount(0);
    await expect(page.getByTestId('bt-panel-form').getByTestId('bt-bar-row')).toHaveCount(1);
    await open(page, 'scatter');
    await expect(page.getByTestId('bt-scatter-top')).toContainText(msg('btf.scatter.top.none'));
    await open(page, 'heat');
    await expect(page.locator('[data-testid="bt-heat-cell"][data-form="BAT"][data-tf="H1"] [data-testid="bt-heat-score"]')).toHaveText('-3,0');
  });

  test('Cube: göreli ölçek, en büyük çubuk hücrenin kullanılabilir yüksekliği, lejantta „en uzun çubuk“', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    await page.goto(URL);
    await open(page, 'cube');
    // En büyük |toplam R|: BUT·H4·EURUSD +7,5 R → 36 px; BAT·H1·XAUUSD −4,0 R → 4/7,5 × 36 = 19,2 px
    await expect(page.getByTestId('bt-cube-scale')).toHaveText(msg('btf.cube.scale', { value: '7,5' }));
    const heightOf = async (form: string, tfIndex: number, symIndex: number) =>
      (await page.locator(`[data-testid="bt-cube-row"][data-form="${form}"]`).getByTestId('bt-cube-cell').nth(tfIndex).getByRole('img').nth(symIndex).boundingBox())?.height ?? 0;
    expect(await heightOf('BUT', 1, 0)).toBeCloseTo(36, 0);
    expect(await heightOf('BAT', 2, 1)).toBeCloseTo(19.2, 0);
    // işlemsiz çubuk 2 px
    expect(await heightOf('BUT', 1, 1)).toBeCloseTo(2, 0);
    // süzgeç değişince ölçek değişir: yalnız BAT kaldı → en büyük 4,0 R
    await page.getByTestId('bt-form').selectOption('BAT');
    await applyFilters(page);
    await expect(page.getByTestId('bt-cube-scale')).toHaveText(msg('btf.cube.scale', { value: '4,0' }));
    expect(await heightOf('BAT', 2, 0)).toBeCloseTo(36, 0); // tek ürün (XAUUSD) kaldı
  });

  test('Scatter: yoğun kümede görünen etiketler birbirine, noktalara ve çerçeveye çarpmaz; en sağlam beşin etiketi görünür', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    // yoğun küme: 6 formasyon × 4 zaman dilimi, sabit tohumlu
    let st = 7;
    const rnd = () => { st = (st * 16807) % 2147483647; return st / 2147483647; };
    const dense: Record<string, unknown>[] = [];
    for (const form of ['BUT', 'GAR', 'BAT', 'CRB', 'CYP', 'ABCD']) {
      for (const tf of ['D1', 'H4', 'H1', 'M15']) {
        const n = 3 + Math.floor(rnd() * 22);
        for (let i = 0; i < n; i += 1) dense.push(rnd() < 0.5 ? win({ form, tf, end_time: NOW - Math.floor(2 + rnd() * 60) * DAY }) : trade({ form, tf, end_time: NOW - Math.floor(2 + rnd() * 60) * DAY }));
      }
    }
    worker.state.formationHistory[DEMO_ID] = { [SET]: makeSet(dense) as never };
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(URL);
    await open(page, 'scatter');
    const points = page.getByTestId('bt-scatter-point');
    await expect(points).toHaveCount(24);
    const labels = page.getByTestId('bt-scatter-label');
    await expect(labels.first()).toBeVisible();
    const lb = await Promise.all((await labels.all()).map(async (l) => ({ key: await l.getAttribute('data-key'), b: (await l.boundingBox())! })));
    const pb = await Promise.all((await points.all()).map(async (p) => ({ key: await p.getAttribute('data-key'), b: (await p.boundingBox())! })));
    const hit = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(lb.length).toBeGreaterThan(0);
    for (let i = 0; i < lb.length; i += 1) {
      for (let j = i + 1; j < lb.length; j += 1) expect(hit(lb[i].b, lb[j].b), `${lb[i].key} × ${lb[j].key}`).toBe(false);
      for (const p of pb) if (p.key !== lb[i].key) expect(hit(lb[i].b, p.b), `${lb[i].key} × nokta ${p.key}`).toBe(false);
    }
    // çerçeve: etiketler kartın içinde
    const card = (await page.getByTestId('bt-scatter').locator('[role="img"]').boundingBox())!;
    for (const l of lb) {
      expect(l.b.x).toBeGreaterThanOrEqual(card.x);
      expect(l.b.x + l.b.width).toBeLessThanOrEqual(card.x + card.width);
      expect(l.b.y).toBeGreaterThanOrEqual(card.y);
      expect(l.b.y + l.b.height).toBeLessThanOrEqual(card.y + card.height);
    }
    // En sağlam beşin etiketi görünür (önce onlar yerleşir): her chip'in adı bir etikette bulunur
    const chips = await page.getByTestId('bt-scatter-chip').locator('b').allTextContents();
    const shown = await labels.allTextContents();
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(shown, c).toContain(c);
  });
});

test.describe('BKT Formation-Reiter: Scatter vor den Daten', () => {
  test('Saçılım kayıt gelmeden açılırsa etiketler veri gelince yine çizilir', { tag: '@BKT-36' }, async ({ page, worker }) => {
    seed(worker);
    worker.formationHistoryGetDelayMs = 1500;
    await page.goto(URL);
    await open(page, 'scatter');
    await expect(page.getByTestId('bt-scatter-empty')).toBeVisible();
    await expect(page.getByTestId('bt-scatter-label').first()).toBeVisible();
  });
});

/** Pencere testi: aynı kayıt, her işlemin X A B C D noktaları ve onları kapsayan H4 mumları var */
const H4 = 14400;
const POINTS = { X: { time: NOW - 14 * DAY, price: 1.05 }, A: { time: NOW - 13 * DAY, price: 1.13 }, B: { time: NOW - 12 * DAY, price: 1.08 }, C: { time: NOW - 11 * DAY, price: 1.115 }, D: { time: NOW - 10 * DAY, price: 1.095 } };

function seedChart(worker: MockWorker) {
  seed(worker);
  // Yükselen düz seri: pivot yok, formasyon araması yeni kayıt üretmez
  const h4 = Array.from({ length: 240 }, (_, i) => {
    const open = 1.04 + i * 0.0004;
    return [NOW - (240 - i) * H4, open, open + 0.0005, open - 0.0001, open + 0.0004];
  });
  worker.state.ratesSeries = { D1: [], H4: h4 as never, H1: [], M15: [[NOW - 900, 1, 1, 1, 1]] };
  const set = worker.state.formationHistory[DEMO_ID][SET];
  for (const t of Object.values(set.trades) as unknown as { points: unknown }[]) t.points = POINTS;
}

const tradeWindow = (page: Page) => page.getByTestId('backtest-trade-window');

async function expectWindow(page: Page, symbol: string, form: string, tf: string) {
  await expect(tradeWindow(page).locator('h3')).toHaveText(`${symbol} · ${formName(form)} · ${tf}`);
  await page.getByTestId('backtest-trade-close').click();
  await expect(tradeWindow(page)).toHaveCount(0);
}

test.describe('BKT Formation-Reiter: Chartfenster', () => {
  test('Ranking-Zeile öffnet das Fenster mit Kerzen, X A B C D, Stop/Einstieg/TP und dem Link zur Chartseite', { tag: ['@BKT-34', '@BKT-36'] }, async ({ page, worker }) => {
    seedChart(worker);
    await page.goto(URL);
    await open(page, 'rank');
    // H4'te mum gösterilsin diye ilk sıradaki BUT·H4 satırı
    await page.getByTestId('bt-rank-row').first().click();
    const candles = tradeWindow(page).getByTestId('backtest-trade-candles');
    await expect(candles).toHaveAttribute('data-points', 'X A B C D');
    await expect(candles).toHaveAttribute('data-levels', 'stop entry tp1 tp2');
    expect(Number(await candles.getAttribute('data-bars'))).toBeGreaterThan(20);
    await expect(candles.locator('canvas').first()).toBeVisible();
    const link = tradeWindow(page).getByTestId('backtest-trade-link');
    await expect(link).toHaveText(msg('backtest.trade.openChart'));
    const href = (await link.getAttribute('href'))!;
    expect(href).toContain('/chart?');
    expect(href).toContain(`account=${DEMO_ID}`);
    expect(href).toContain('symbol=EURUSD');
    // H4 grafik sayfasının varsayılanı olduğu için adrese yazılmaz
    expect(href).toContain('form=BUT');
    await page.keyboard.press('Escape');
    await expect(tradeWindow(page)).toHaveCount(0);
  });

  test('Jedes klickbare Element der Ansichten öffnet den zuletzt beendeten Handel seiner Gruppe', { tag: ['@BKT-34', '@BKT-36'] }, async ({ page, worker }) => {
    seedChart(worker);
    await page.goto(URL);

    await open(page, 'findings');
    await page.getByTestId('bt-top-row').first().click();
    await expectWindow(page, 'EURUSD', 'BUT', 'H4');

    await open(page, 'heat');
    await page.locator('button[data-testid="bt-heat-cell"][data-form="BAT"][data-tf="H1"]').click();
    await expectWindow(page, 'XAUUSD', 'BAT', 'H1');
    await expect(page.locator('button[data-testid="bt-heat-cell"][data-form="BUT"][data-tf="D1"]')).toHaveCount(0);

    await open(page, 'rank');
    await page.locator('[data-testid="bt-rank-row"][data-key="BAT|H1|XAUUSD"]').click();
    await expectWindow(page, 'XAUUSD', 'BAT', 'H1');

    await open(page, 'podium');
    await page.getByTestId('bt-podium-place').first().click();
    await expectWindow(page, 'EURUSD', 'BUT', 'H4');

    await open(page, 'cube');
    await page.locator('[data-testid="bt-cube-row"][data-form="GAR"] button').click();
    await expectWindow(page, 'EURUSD', 'GAR', 'D1');

    await open(page, 'scatter');
    await page.locator('[data-testid="bt-scatter-point"][data-key="BAT|H1"]').click();
    await expectWindow(page, 'XAUUSD', 'BAT', 'H1');
    await page.getByTestId('bt-scatter-chip').first().click();
    await expectWindow(page, 'EURUSD', 'BUT', 'H4');

    await open(page, 'drill');
    await expect(page.getByTestId('bt-drill-note')).toHaveText(msg('btf.drill.open.note'));
    await page.getByTestId('symbol').getByTestId('bt-drill-row').first().click();
    await expectWindow(page, 'EURUSD', 'BUT', 'H4');

    await open(page, 'cmp');
    await page.getByTestId('bt-cmp-open-a').click();
    await expectWindow(page, 'EURUSD', 'BUT', 'H4');
    await expect(page.getByTestId('bt-cmp-open-b')).toHaveText(msg('btf.cmp.open'));
  });
});
