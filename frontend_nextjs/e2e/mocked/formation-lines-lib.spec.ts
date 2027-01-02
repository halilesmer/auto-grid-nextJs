/**
 * Formasyon çizgilerinin seçimi (lineList.ts, drawingLayout.ts, axisLevels.ts), tarayıcısız.
 * FRM-97 Her çizginin listede bir satırı var; kapatılan çizgi yazısıyla birlikte gider. FRM-98 Giriş, Stop, Hedef adı eksendeki fiyata bağlı.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { translate } from '../../src/i18n/translate';
import { TIMEFRAME_SEC } from '../../src/lib/analysis/candles';
import { axisNames, axisNameWidth, tradeAxisLevels } from '../../src/lib/formation/axisLevels';
import { FormationContext, type ContextInput } from '../../src/lib/formation/context';
import { layoutDrawings, type LayoutInput, type Prim } from '../../src/lib/formation/drawingLayout';
import { DEFAULT_ENTRY_SETTINGS } from '../../src/lib/formation/entrySettings';
import { parseFixture } from '../../src/lib/formation/fixture';
import { FORMATION_LINES, hiddenKeys, isLineOn, linesOf, NO_HIDDEN_LINES, sanitizeHiddenLines, switchLines, TRADE_LINES, type LineChoice } from '../../src/lib/formation/lineList';
import { DEFAULT_FORMATION_STYLE } from '../../src/lib/formation/lineStyle';
import { SCAN_FORMATIONS, scanFormations, type ScanFormation, type ScanHit } from '../../src/lib/formation/scan';
import { FIXTURE_TREND } from '../fixtures/formation-trend';
import { checkBatCandidate } from '../../src/lib/formation/batChecks';
import { harmonic, makeRun } from '../fixtures/formation-harmonic';
import { barsOf, H4 } from '../fixtures/formation-rows';

const lines = (name: string, fn: () => void) => test(name, { tag: '@FRM-97' }, fn);
const names = (name: string, fn: () => void) => test(name, { tag: '@FRM-98' }, fn);
const DIR = 'e2e/fixtures/formation';
const choice = (): LineChoice => ({ style: DEFAULT_FORMATION_STYLE, entry: DEFAULT_ENTRY_SETTINGS, hidden: NO_HIDDEN_LINES });

type Case = { hit: Pick<ScanHit, 'form' | 'candidate'>; last: { time: number; close: number }; sec: number };
/** İşlem çizimleri: listede „İşlem“ grubunda, kendi anahtarı yok */
const isTradePart = (p: Prim) => ('role' in p && p.role && ['entry', 'stop', 'takeProfit', 'distance'].includes(p.role)) || ('tag' in p && p.tag);

// Bulgular bir kez hesaplanır: testler aynı süreçte sırayla koşar
test.describe.configure({ mode: 'default' });
let cases: Case[] | null = null;
/** Bütün örnek mum dosyalarının bulguları, iki zamanda: formasyon beklerken ve kurulduktan sonra */
function allCases(): Case[] {
  if (cases) return cases;
  cases = [];
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
    const fx = parseFixture(JSON.parse(readFileSync(`${DIR}/${file}`, 'utf-8')));
    const tf = fx.timeframe as ScanHit['tf'], sec = TIMEFRAME_SEC[tf];
    for (const share of [1, 0.8]) {
      const bars = fx.bars.slice(0, Math.floor((fx.bars.length - 1) * share) + 1);
      if (bars.length < 60) continue;
      const last = bars[bars.length - 1];
      const ctx = new FormationContext(fx.symbol, { [tf]: bars } as ContextInput, { trend: FIXTURE_TREND });
      // Yalnız dosyanın kendi formasyonu: bütün aramalar bütün dosyalarda iki dakika sürer
      const own = SCAN_FORMATIONS.filter((f) => file.toUpperCase().startsWith(`${f === '2618' ? 'F2618' : f}-`));
      for (const hit of scanFormations(ctx, last.time + sec, own)) if (hit.tf === tf) cases.push({ hit, last, sec });
    }
  }
  // Hiçbir dosyada aramanın gösterdiği bir Bat yok: kural testlerinin elle kurulmuş Bat’i
  const rows = harmonic([100, 130, 115, 120.8, 103.42]);
  cases.push({ hit: { form: 'BAT', candidate: makeRun(checkBatCandidate)({ H4: rows }) }, last: barsOf(rows, H4).at(-1)!, sec: H4 });
  return cases;
}

const layout = (c: Case, over: Partial<LayoutInput> = {}) => layoutDrawings({
  candidate: c.hit.candidate, form: c.hit.form, width: 900, lastBar: c.last, barSec: c.sec,
  x: (t) => 800 - ((c.last.time - t) / c.sec) * 6, y: (p) => 300 - ((p - c.last.close) / c.last.close) * 6000, yRsi: (v) => 100 - v,
  text: (k, p) => translate('tr', k as never, p), fmt: String, opts: DEFAULT_ENTRY_SETTINGS, ...over,
});
const prims = (c: Case, over: Partial<LayoutInput> = {}) => layout(c, over).flatMap((g) => g.prims);

lines('listede her formasyon var, kimlikler tek, bir grubun çizgileri yan yana, her metin üç dilde', () => {
  for (const form of SCAN_FORMATIONS) {
    const all = linesOf(form);
    expect(new Set(all.map((l) => l.id)).size, form).toBe(all.length);
    const order = all.map((l) => l.group);
    expect(order.filter((g, i) => g !== order[i - 1]).length, form).toBe(new Set(order).size);
    for (const l of all) for (const locale of ['tr', 'en', 'de'] as const) {
      const keys = [`formation.lines.about.${l.about}`, `formation.lines.group.${l.group}`, `formation.lines.group.${l.group}.hint`, ...(l.name ? [`formation.lines.name.${l.name}`] : [])];
      for (const key of keys) expect(translate(locale, key as never, { n: 1 }), `${form} ${locale}`).not.toBe(key);
    }
  }
});

lines('koddaki her çizimin listede satırı var (işlem çizimleri „İşlem“ grubunda)', () => {
  const TRADE_ONLY = ['Z-ABCD-05', 'Z-ABCD-07', 'Z-ABCD-08', 'Z-ABCD-11', 'Z-ABCD-12', 'Z-GAR-06', 'Z-BAT-06', 'Z-BUT-05', 'Z-CRB-04', 'Z-CYP-03', 'Z-CYP-07', 'Z-CDT-05', 'Z-LIB-04', 'Z-LIB-05', 'Z-OBO-05', 'Z-OBO-06', 'Z-TDF-09', 'Z-2618-04'];
  const listed = new Set(SCAN_FORMATIONS.flatMap((f) => FORMATION_LINES[f].flatMap((l) => l.keys.map((k) => k.split('@')[0]))));
  const missing = new Set(allCases().flatMap((c) => c.hit.candidate.drawings.map((d) => d.id)).filter((id) => !listed.has(id) && !TRADE_ONLY.includes(id)));
  // Stopu çeken mum Z-<form>-07/08 çizgisini taşır (İşlem); D 1,382 ve 1,618 kendi adıyla listede
  expect([...missing].filter((id) => !['Z-ABCD-02', 'Z-ABCD-06'].includes(id) && !/^Z-(GAR|BAT|BUT)-0[789]$|^Z-CRB-0[6789]$|^Z-(GAR|BAT|BUT)-10$/.test(id))).toEqual([]);
});

lines('bütün örnek mumlarda çizilen her parça ya listede ya işlem çizgisi', () => {
  const seen = new Set<ScanFormation>();
  const unknown = new Set<string>();
  for (const c of allCases()) {
    seen.add(c.hit.form);
    const known = new Set(linesOf(c.hit.form).flatMap((l) => l.keys));
    for (const p of prims(c)) {
      if (isTradePart(p) || p.keys?.length === 0 || p.keys?.some((k) => known.has(k))) continue;
      unknown.add(`${c.hit.form} ${p.kind} ${p.keys?.join('+')}`);
    }
  }
  expect([...seen].sort()).toEqual([...SCAN_FORMATIONS].sort());
  expect([...unknown]).toEqual([]);
});

lines('her çizgi tek başına kapanır: kendi parçaları gider, öbürleri kalır', () => {
  for (const form of SCAN_FORMATIONS) {
    const own = allCases().filter((c) => c.hit.form === form).slice(0, 6);
    for (const c of own) {
      const drawn = new Set<string>();
      const all = prims(c, { drawn });
      for (const l of FORMATION_LINES[form]) {
        if (!l.keys.some((k) => drawn.has(k))) continue;
        const rest = prims(c, { hidden: hiddenKeys({ [form]: [l.id] }, form) });
        expect(rest.some((p) => p.keys?.some((k) => l.keys.includes(k))), `${form} ${l.id}`).toBe(false);
        expect(rest.length, `${form} ${l.id}`).toBeLessThan(all.length + (l.id === 'expected' || l.id === 'breakPath' ? 1 : 0));
        for (const p of rest) for (const v of Object.values(p)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
      }
    }
  }
});

lines('„Yalnız işlem kalsın“: işlem parçalarından başka yalnız beklenen D’nin halkası, adı ve fiyatı kalır', () => {
  for (const c of allCases()) {
    const form = c.hit.form;
    const next = switchLines(choice(), form, FORMATION_LINES[form].map((l) => l.id), false);
    const rest = prims(c, { hidden: hiddenKeys(next.hidden, form) }).filter((p) => !isTradePart(p) && p.keys?.length !== 0);
    expect(rest.map((p) => p.keys), form).toEqual([]);
    expect(TRADE_LINES.map((l) => isLineOn(next, form, l))).toEqual(TRADE_LINES.map((l) => isLineOn(choice(), form, l)));
  }
});

lines('gizlenen rolün yazısı da gider', () => {
  const c = allCases().find((x) => x.hit.form === 'GAR')!;
  const texts = (over: Partial<LayoutInput>) => prims(c, over).filter((p) => p.kind === 'text' && p.role === 'ratio').length;
  expect(texts({})).toBeGreaterThan(0);
  expect(texts({ hiddenRoles: new Set(['ratio']) })).toBe(0);
});

lines('seçim formasyon başına: Gartley’de kapatılan Bat’te açık kalır, geri açılınca kayıt boşalır', () => {
  const xa = FORMATION_LINES.GAR.find((l) => l.id === 'XA0.618')!;
  const off = switchLines(choice(), 'GAR', [xa.id], false);
  expect(off.hidden).toEqual({ GAR: ['XA0.618'] });
  expect(isLineOn(off, 'GAR', xa)).toBe(false);
  expect(isLineOn(off, 'BAT', FORMATION_LINES.BAT.find((l) => l.id === 'XA0.618')!)).toBe(true);
  expect(switchLines(off, 'GAR', [xa.id], true).hidden).toEqual({});
});

lines('rolü gizli çizgi açılınca yalnız o görünür; işlem çizgisi ortak anahtarı değiştirir', () => {
  const hiddenRole = { ...choice(), style: { ...DEFAULT_FORMATION_STYLE, ratio: { ...DEFAULT_FORMATION_STYLE.ratio, visible: false } } };
  const next = switchLines(hiddenRole, 'BAT', ['XA0.886'], true);
  expect(next.style.ratio.visible).toBe(true);
  expect(FORMATION_LINES.BAT.filter((l) => l.role === 'ratio' && isLineOn(next, 'BAT', l)).map((l) => l.id)).toEqual(['XA0.886']);
  // Öbür formasyonların gizli çizgileri de gizli kalır
  expect(FORMATION_LINES.GAR.some((l) => l.role === 'ratio' && isLineOn(next, 'GAR', l))).toBe(false);
  const trade = switchLines(choice(), 'BAT', ['stop', 'fill'], false);
  expect([trade.style.stop.visible, trade.entry.fill, trade.hidden]).toEqual([false, false, {}]);
});

lines('kayıt: bilinmeyen formasyon ve çizgi atılır', () => {
  expect(sanitizeHiddenLines({ GAR: ['XA0.618', 'yok', 5], XYZ: ['legs'], BAT: 'legs', BUT: [] })).toEqual({ GAR: ['XA0.618'] });
  for (const raw of [undefined, null, 'x', [1]]) expect(sanitizeHiddenLines(raw)).toEqual({});
});

names('ad eksende: Giriş, Stop, Hedef yazısı çizimden kalkar; adsız kalan işlem çizgisi yok', () => {
  let checked = 0, waiting = 0;
  for (const c of allCases()) {
    const levels = tradeAxisLevels(c.hit.candidate);
    const axisPrices = [c.hit.candidate.trade?.entry, ...levels.map((l) => l.price)].filter((p) => p != null);
    const named = prims(c).filter((p) => p.tag !== undefined);
    checked += named.length;
    if (c.hit.candidate.verdict === 'invalid') continue;
    if (c.hit.candidate.trade?.tp1 == null && levels.some((l) => l.kind === 'target')) waiting += 1;
    // Her ad eksende karşılığını bulur, bu yüzden çizimde kalmaz; eksen bilmiyorsa yazı çizgide kalır
    expect(prims(c, { axisPrices }).filter((p) => p.tag !== undefined).map((p) => `${c.hit.form} ${p.kind === 'text' ? p.text : ''} ${p.tag}`)).toEqual([]);
    expect(prims(c, { axisPrices: [] }).filter((p) => p.tag !== undefined).length).toBe(named.length);
  }
  expect(checked).toBeGreaterThan(20);
  expect(waiting).toBeGreaterThan(0);
});

names('beklerken çizilen hedef fibi ve üçüncü hedef de eksende', () => {
  const fib = { id: 'Z-GAR-06', tool: 'fib', anchors: [{ time: 1, price: 2 }, { time: 2, price: 1 }], levels: [0.382, 0.618], rules: [], side: 'buy' };
  const cand = (trade: object | null) => ({ verdict: 'forming', drawings: [fib], points: {}, trade }) as never;
  const targets = (c: never) => tradeAxisLevels(c).filter((l) => l.kind === 'target').map((l) => Number(l.price.toFixed(3)));
  expect(targets(cand(null))).toEqual([1.382, 1.618]);
  expect(targets(cand({ entry: null, stop: null, tp1: null, reason: {} }))).toEqual([1.382, 1.618]);
  expect(targets(cand({ entry: 1.1, stop: 0.9, tp1: 1.3, tp2: 1.5, tp3: 1.7, reason: {} }))).toEqual([1.3, 1.5, 1.7]);
});

names('adlar: tek hedef „Hedef“, iki hedef „Hedef 1“ ve „Hedef 2“; genişlik en uzun ada göre', () => {
  const t = (k: string) => translate('tr', k as never);
  expect(axisNames(['entry', 'b', 'stop', 'target'], t)).toEqual([t('formation.draw.entry'), 'B', t('formation.draw.stop'), t('formation.draw.target')]);
  expect(axisNames(['stop', 'target', 'target'], t).slice(1)).toEqual([t('formation.draw.target1'), t('formation.draw.target2')]);
  expect(axisNameWidth([], 12, () => 50)).toBe(0);
  expect(axisNameWidth(['a', 'bbb'], 12, (s) => s.length * 10)).toBe(41);
});

// ---- FRM-99 (0102-A3.1): D ile bitmeyen formasyonlarda giriş mumundan Giriş, Stop, Hedef çizgileri ----

const tradeLine = (name: string, fn: () => void) => test(name, { tag: '@FRM-99' }, fn);
const FIXED_FORMS: ScanFormation[] = ['CDT', 'LIB', 'OBO', 'TDF', '2618'];
const ENTRY_AT = 100 * H4;
const openStatus = { kind: 'open', entryTime: ENTRY_AT };
/** Gerçek adayın çizimi vardır; çizimsiz aday eksende de etiket almaz (`tradeAxisLevels`) */
const SHAPE = { id: 'Z-SHAPE', tool: 'zigzag', anchors: [], rules: ['TEST'] };
/** Elle kurulan açık satış: CDT ve 2618 için hiçbir örnek dosyada işlem yok */
const sold = (form: ScanFormation, trade: object = {}, verdict = 'valid'): Case => ({
  hit: { form, candidate: { code: form, side: 'sell', verdict, drawings: [SHAPE], points: {}, checks: [], trade: { entry: 99, stop: 103, tp1: 96, tp2: 94, reason: {}, status: openStatus, ...trade } } as never },
  last: { time: 120 * H4, close: 98 },
  sec: H4,
});
const linesIn = (all: Prim[]) => all.filter((p): p is Extract<Prim, { kind: 'line' }> => p.kind === 'line');
const textsIn = (all: Prim[]) => all.flatMap((p) => (p.kind === 'text' ? [p.text] : []));
const draw = (key: string) => translate('tr', `formation.draw.${key}` as never);
const Y = (price: number, close: number) => 300 - ((price - close) / close) * 6000;

tradeLine('beş formasyonun açık işleminde Giriş, Stop ve Hedef çizgisi giriş mumundan adlara kadar', () => {
  for (const form of FIXED_FORMS) {
    const got = linesIn(prims(sold(form))).map((p) => [p.role, p.tone, p.x1, p.x2, p.y1, p.y2]);
    const at = (role: string, tone: string, price: number) => [role, tone, 800 - 20 * 6, 900, Y(price, 98), Y(price, 98)];
    expect(got, form).toEqual([at('entry', 'entry', 99), at('stop', 'stop', 103), at('takeProfit', 'profit', 96), at('takeProfit', 'profit', 94)]);
  }
});

tradeLine('eksende ad varsa çizgide yazı yok, yoksa Giriş, Stop, Hedef yazısı çizgide', () => {
  for (const form of FIXED_FORMS) {
    expect(textsIn(prims(sold(form), { axisPrices: [99, 103, 96, 94] })), form).toEqual([]);
    expect(textsIn(prims(sold(form))).sort(), form).toEqual([draw('entry'), draw('target1'), draw('target2'), draw('stop')].sort());
    expect(textsIn(prims(sold(form, { tp2: undefined }))), form).toContain(draw('target'));
  }
});

tradeLine('işlem açılmadıysa ya da formasyon geçersizse çizgi yok; D formasyonlarında ikinci bir çizgi çıkmaz', () => {
  for (const form of FIXED_FORMS) {
    expect(linesIn(prims(sold(form, { status: undefined }))), `${form} İşlem yok`).toEqual([]);
    expect(linesIn(prims(sold(form, {}, 'invalid'))), `${form} geçersiz`).toEqual([]);
    expect(linesIn(prims(sold(form), { opts: undefined })), `${form} ayarsız`).toEqual([]);
  }
  expect(linesIn(prims(sold('GAR')))).toEqual([]);
});

tradeLine('örnek mumların açık işlemlerinde çizgiler eksendeki fiyatlarda, Stop ve Hedef yazısı iki kez çıkmaz', () => {
  const traded = allCases().filter((c) => FIXED_FORMS.includes(c.hit.form) && c.hit.candidate.verdict === 'valid' && c.hit.candidate.trade?.status?.entryTime !== undefined);
  expect([...new Set(traded.map((c) => c.hit.form))].sort()).toEqual(['LIB', 'OBO', 'TDF']);
  for (const c of traded) {
    const all = prims(c);
    const y = (price: number) => Y(price, c.last.close).toFixed(3);
    const want = [['entry', y(c.hit.candidate.trade!.entry!)], ...tradeAxisLevels(c.hit.candidate).map((l) => [l.kind === 'stop' ? 'stop' : 'takeProfit', y(l.price)])];
    const got = linesIn(all).filter((p) => ['entry', 'stop', 'takeProfit'].includes(p.role)).map((p) => [p.role, p.y1.toFixed(3)]);
    expect(got, c.hit.form).toEqual(want);
    for (const key of ['entry', 'stop']) expect(textsIn(all).filter((t) => t === draw(key)).length, `${c.hit.form} ${key}`).toBeLessThanOrEqual(1);
  }
});

tradeLine('her çizgi kendi adının sol kenarında biter', () => {
  const axisEnds = [{ price: 99, x: 861 }, { price: 103, x: 867 }, { price: 96, x: 850 }];
  expect(linesIn(prims(sold('TDF'), { axisEnds })).map((p) => p.x2)).toEqual([861, 867, 850, 900]);
});

tradeLine('Hedef 1’den sonra Stop çizgisi ve eksendeki fiyat girişe taşınan stopta', () => {
  const moved = sold('TDF', { status: { ...openStatus, kind: 'tp1', stopMovedIdx: 5, stopNow: 99 } });
  expect(tradeAxisLevels(moved.hit.candidate).find((l) => l.kind === 'stop')?.price).toBe(99);
  expect(linesIn(prims(moved)).find((p) => p.role === 'stop')?.y1).toBe(Y(99, 98));
});

tradeLine('çizili stopu olan D formasyonunda eksen fiyatı çizginin fiyatında: taşınmadan önce çizimde, sonra taşınan stopta', () => {
  // 0102-A4: taşınan stopu grafik de çizer (`layoutDrawings`), ad ondan ayrılmaz
  const stopAt = (status: Record<string, unknown>) => {
    const c = sold('GAR', { status });
    (c.hit.candidate.drawings as unknown[]).push({ id: 'Z-GAR-08', tool: 'label', anchors: [{ time: ENTRY_AT, price: 103 }], label: 'stop', rules: ['TEST'] });
    return tradeAxisLevels(c.hit.candidate).find((l) => l.kind === 'stop')?.price;
  };
  expect(stopAt(openStatus)).toBe(103);
  expect(stopAt({ ...openStatus, kind: 'tp1', stopMovedIdx: 5, stopNow: 99 })).toBe(99);
});
