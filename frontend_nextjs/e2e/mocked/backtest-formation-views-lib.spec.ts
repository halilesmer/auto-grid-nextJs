/**
 * BKT-36 (saf): formasyon backtest'inin dokuz ek görünümünün hesapları (1208-B1 adım 5): birikimli eğri, saçılım noktaları, övülebilir kombinasyonlar, ay tablosu.
 */
import { expect, test } from '@playwright/test';
import { CUBE_MIN_PX, cubeBarHeight, cubeMaxAbs, equityCurve, lastEndedRow, monthGrid, robustCombos, scatterOf } from '../../src/lib/formation/backtestStats';
import { placeLabels, type LabelBounds, type LabelInput } from '../../src/lib/formation/scatterLabels';
import type { HistoryRow } from '../../src/lib/formation/historyView';

const TAG = { tag: '@BKT-36' };
const at = (month: number, day: number) => Date.UTC(2026, month - 1, day) / 1000;

let seq = 0;
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  key: `k${String((seq += 1)).padStart(4, '0')}`, symbol: 'EURUSD', form: 'BUT', tf: 'H4', side: 'buy', rule_version: 1, status: 'target', big_open: false, reentry_open: false,
  end_time: at(1, 5), result_r: 1, entry_time: over.end_time ?? at(1, 5), valid_at: at(1, 2), partial: false, checked_to: at(4, 1), ...over,
});
/** Her satır ayrı günde kapanır */
const rows = (rs: (number | null)[], over: Partial<HistoryRow> = {}, month = 1): HistoryRow[] => rs.map((r, i) => row({ result_r: r, end_time: at(month, i + 1), ...over }));
const times = (n: number, r: number): number[] => Array.from({ length: n }, () => r);

test('equityCurve: 0\'dan başlar, kapanış sırasıyla birikir; sıra girdiye bağlı değildir', TAG, () => {
  const list = rows([2, -1, 0.5]);
  expect(equityCurve(list)).toEqual([0, 2, 1, 1.5]);
  expect(equityCurve([...list].reverse())).toEqual([0, 2, 1, 1.5]);
});

test('equityCurve: aynı anda kapananlar tek adım, R değeri olmayan satır girmez, boş girdi [0]', TAG, () => {
  const same = [row({ end_time: at(1, 3), result_r: 1 }), row({ end_time: at(1, 3), result_r: -1 }), row({ end_time: at(1, 4), result_r: 2 })];
  expect(equityCurve(same)).toEqual([0, 0, 2]);
  expect(equityCurve(rows([null, 1.5]))).toEqual([0, 1.5]);
  expect(equityCurve([])).toEqual([0]);
  // yuvarlama artığı sıfır sayılır
  expect(equityCurve(rows([0.1, 0.2, -0.3])).at(-1)).toBe(0);
});

test('scatterOf: en az 3 işlemli kombinasyonlar; eksen sınırı en uç noktanın %10 üstü, en az 10 işlem ve 0,5 R', TAG, () => {
  const data = [...rows(times(3, 1), { form: 'BUT', tf: 'H4' }), ...rows(times(2, 1), { form: 'GAR', tf: 'D1' }), ...rows([null, null, null], { form: 'BAT', tf: 'H1' })];
  const s = scatterOf(data);
  expect(s.points.map((p) => p.key)).toEqual(['BUT|H4']);
  expect(s.xMax).toBe(10);
  expect(s.yMax).toBeCloseTo(1.1, 10);
  expect(s.points[0]).toMatchObject({ n: 3, avgR: 1, totalR: 3, fx: 0.3 });
  expect(s.points[0].fy).toBeCloseTo(1 / 1.1, 10);
  expect(s.points[0].radius).toBeCloseTo(6.5, 10);
  expect(s.zoneFrom).toBeCloseTo(0.8, 10);
  const big = scatterOf(rows(times(25, 0.1)));
  expect(big.xMax).toBe(28); // 25 × 1,1 yukarı yuvarlanır
  expect(big.yMax).toBe(0.5);
  expect(big.points[0].fx).toBeCloseTo(25 / 28, 10);
  expect(scatterOf([])).toMatchObject({ points: [], xMax: 10, yMax: 0.5 });
});

test('scatterOf: yarıçap en çok 19, kaybeden noktanın dikey yeri eksi', TAG, () => {
  const s = scatterOf([...rows(times(40, 1), { form: 'BUT', tf: 'H4' }), ...rows(times(4, -0.5), { form: 'CRB', tf: 'M15' })]);
  const win = s.points.find((p) => p.form === 'BUT');
  const lose = s.points.find((p) => p.form === 'CRB');
  expect(win?.radius).toBe(19);
  expect(lose?.fy).toBeCloseTo(-0.5 / 1.1, 10);
});

test('robustCombos: toplamı artıda olmayan hiç girmez; en az 3 yeterli örnekli varsa yalnız onlar', TAG, () => {
  // 8+ işlem: A (kazanır), B (kazanır), C (kazanır); D az örnek ama yüksek puanlı
  const big = (form: 'BUT' | 'GAR' | 'BAT', r: number) => rows([...times(8, r), 0.5], { form, tf: 'H4' });
  const data = [...big('BUT', 1), ...big('GAR', 0.5), ...big('BAT', 0.2), ...rows(times(3, 2), { form: 'CRB', tf: 'H4' })];
  expect(robustCombos(data).map((g) => g.form)).toEqual(['BUT', 'GAR', 'BAT']);
  // yeterli örnekli yalnız iki taneyse az örnekliler de girer
  expect(robustCombos([...big('BUT', 1), ...big('GAR', 0.5), ...rows(times(3, 2), { form: 'CRB', tf: 'H4' })]).map((g) => g.form)).toEqual(['CRB', 'BUT', 'GAR']);
});

test('robustCombos: bütün kombinasyonlar kaybediyorsa boş; sıfır toplam övülmez', TAG, () => {
  expect(robustCombos(rows(times(9, -0.5)))).toEqual([]);
  expect(robustCombos(rows([1, -1, 1, -1]))).toEqual([]);
  expect(robustCombos([])).toEqual([]);
});

test('monthGrid: işlem olan aylar sıralı, işlemsiz hücre null, artı ay sayısı formasyon başına', TAG, () => {
  const data = [...rows([2, -1], { form: 'BUT' }, 1), ...rows([-3], { form: 'BUT' }, 3), ...rows([1, 1], { form: 'GAR' }, 2)];
  const g = monthGrid(data);
  expect(g.months).toEqual(['2026-01', '2026-02', '2026-03']);
  const but = g.rows.find((r) => r.form === 'BUT');
  const gar = g.rows.find((r) => r.form === 'GAR');
  expect(but?.cells).toEqual([{ month: '2026-01', totalR: 1, n: 2 }, null, { month: '2026-03', totalR: -3, n: 1 }]);
  expect(but).toMatchObject({ positiveMonths: 1, activeMonths: 2 });
  expect(gar?.cells).toEqual([null, { month: '2026-02', totalR: 2, n: 2 }, null]);
  expect(gar).toMatchObject({ positiveMonths: 1, activeMonths: 1 });
  expect(monthGrid([])).toEqual({ months: [], rows: [] });
});

// --- Saçılım etiket yerleşimi ve küp ölçeği (düzeltme turu) ---

const box = (cx: number, cy: number, over: Partial<LabelInput> = {}): LabelInput => ({ key: `p${cx}-${cy}`, cx, cy, r: 6, w: 80, h: 12, rank: null, n: 5, ...over });
const BOUNDS: LabelBounds = { width: 600, height: 300 };
const rect = (b: { x: number; y: number; w: number; h: number }) => b;
const overlap = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('placeLabels: tek nokta üstte yer alır', TAG, () => {
  const p = box(300, 150);
  const out = placeLabels([p], BOUNDS).get(p.key);
  expect(out?.side).toBe('top');
  expect(out).toMatchObject({ x: 260, y: 150 - 8 - 12, w: 80, h: 12 });
});

test('placeLabels: üst doluysa alt, sonra sağ, sonra sol denenir', TAG, () => {
  // üstteki nokta A'nın üst yerini kapatır; B'nin etiketi A'nın üstüne gelirdi
  const a = box(300, 150, { key: 'a', rank: 0 });
  const above = box(300, 130, { key: 'blocker', r: 6 });
  const res = placeLabels([a, above], BOUNDS);
  expect(res.get('a')?.side).toBe('bottom');
  // kenara yakın: üst çerçeve dışına taşıyor → alta düşer
  const edge = box(300, 10, { key: 'edge' });
  expect(placeLabels([edge], BOUNDS).get('edge')?.side).toBe('bottom');
  // sağ kenarda: üst, alt ve sağ taşar, sol sığar
  const side = box(590, 150, { key: 'side' });
  expect(placeLabels([side], BOUNDS).get('side')?.side).toBe('left');
  // köşede dört yön de taşar: etiket gizlenir
  const corner = box(595, 295, { key: 'corner' });
  expect(placeLabels([corner], BOUNDS).get('corner')).toBeNull();
});

test('placeLabels: dört yön de doluysa etiket gizlenir (null), nokta yine listede', TAG, () => {
  const centre = box(300, 150, { key: 'c', rank: 0 });
  const around = [box(300, 128, { key: 't', r: 14 }), box(300, 172, { key: 'b', r: 14 }), box(358, 150, { key: 'r', r: 14 }), box(242, 150, { key: 'l', r: 14 })];
  const res = placeLabels([centre, ...around], BOUNDS);
  expect(res.has('c')).toBe(true);
  expect(res.get('c')).toBeNull();
});

test('placeLabels: en sağlam beş önce yerleşir; çakışmada işlem sayısı çok olan sonra kalır', TAG, () => {
  // iki nokta aynı yerde değil ama etiketleri üstte çakışır; ikisi de tek yerde kalacak kadar sıkışık
  const top = box(300, 150, { key: 'top', rank: 0, n: 3 });
  const busy = box(330, 150, { key: 'busy', rank: null, n: 99 });
  const res = placeLabels([busy, top], BOUNDS);
  expect(res.get('top')?.side).toBe('top');
  // busy üst yeri top'un etiketiyle çakıştığı için başka yöne gider
  expect(res.get('busy')?.side).not.toBe('top');
});

test('placeLabels: yerleşen hiçbir iki etiket kesişmez, başka noktaya çarpmaz, çerçeveden taşmaz (yoğun rastgele küme)', TAG, () => {
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 25; round++) {
    const pts = Array.from({ length: 40 }, (_, i) => box(Math.round(rnd() * 600), Math.round(rnd() * 300), { key: `k${i}`, r: 5 + Math.round(rnd() * 14), w: 60 + Math.round(rnd() * 40), n: Math.floor(rnd() * 60), rank: i < 5 ? i : null }));
    const res = placeLabels(pts, BOUNDS);
    const shown = pts.flatMap((p) => { const b = res.get(p.key); return b ? [{ p, b }] : []; });
    for (const { b } of shown) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(BOUNDS.width);
      expect(b.y + b.h).toBeLessThanOrEqual(BOUNDS.height);
    }
    for (let i = 0; i < shown.length; i++) {
      for (let j = i + 1; j < shown.length; j++) expect(overlap(shown[i].b, shown[j].b)).toBe(false);
      for (const q of pts) if (q.key !== shown[i].p.key) expect(overlap(shown[i].b, { x: q.cx - q.r, y: q.cy - q.r, w: q.r * 2, h: q.r * 2 })).toBe(false);
    }
    // her noktanın bir kaydı var; en sağlam beşin hepsi ya yerleşti ya da dört yönü gerçekten doluydu
    expect(res.size).toBe(pts.length);
  }
});

test('cubeBarHeight: göreli ölçek, en büyük çubuk hücrenin tamamı; işlemli çubuk en az 2 px; n = 0 tam 2 px', TAG, () => {
  expect(cubeMaxAbs([2, -8, 3])).toBe(8);
  expect(cubeMaxAbs([])).toBe(0);
  expect(cubeBarHeight(8, 5, 8, 36)).toBe(36);
  expect(cubeBarHeight(-8, 5, 8, 36)).toBe(36);
  expect(cubeBarHeight(4, 5, 8, 36)).toBe(18);
  expect(cubeBarHeight(0.01, 1, 8, 36)).toBe(CUBE_MIN_PX);
  expect(cubeBarHeight(0, 4, 8, 36)).toBe(CUBE_MIN_PX);
  expect(cubeBarHeight(5, 0, 8, 36)).toBe(CUBE_MIN_PX);
  // bütün toplamlar sıfırsa bölme yok
  expect(cubeBarHeight(0, 3, 0, 36)).toBe(CUBE_MIN_PX);
});

test('lastEndedRow: en son kapanan işlem; aynı anda kapananlarda anahtar; satır yoksa null (BKT-34)', { tag: '@BKT-34' }, () => {
  const old = row({ key: 'a', end_time: at(1, 2) });
  const late = row({ key: 'c', end_time: at(2, 2) });
  const tie = row({ key: 'b', end_time: at(2, 2) });
  expect(lastEndedRow([old, late, tie])?.key).toBe('b');
  expect(lastEndedRow([tie, late, old])?.key).toBe('b');
  expect(lastEndedRow([])).toBeNull();
});
