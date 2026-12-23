/**
 * FRM-87: fiyat eksenindeki Stop ve hedef etiketlerinin fiyatları (axisLevels.ts), tarayıcısız.
 * Etiket grafikte çizilen stop/hedefle aynı fiyatı taşır; giriş beklenirken de, her formasyonda.
 */
import { expect, test } from '@playwright/test';
import { tradeAxisLevels } from '../../src/lib/formation/axisLevels';
import { layoutDrawings } from '../../src/lib/formation/drawingLayout';
import type { Candidate, Drawing } from '../../src/lib/formation/types';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-87' }, fn);
const label = (id: string, price: number, name: 'stop' | 'target' | 'entry'): Drawing =>
  ({ id, tool: 'label', anchors: [{ time: 1, price }], label: name, rules: [], side: 'buy' });
const trade = (over: Partial<NonNullable<Candidate['trade']>>) =>
  ({ entry: null, stop: null, emergencyStop: null, tp1: null, reason: {}, ...over });
const cand = (over: Partial<Candidate>) => ({ verdict: 'valid', drawings: [], points: {}, ...over }) as unknown as Candidate;

frm('giriş beklenirken: yalnız grafikte yazılı olan stop ve hedef', () => {
  const c = cand({ verdict: 'forming', drawings: [label('Z-LIB-04', 1.5, 'target'), label('Z-LIB-05', 1.1, 'stop')] });
  expect(tradeAxisLevels(c)).toEqual([{ kind: 'stop', price: 1.1 }, { kind: 'target', price: 1.5 }]);
});

frm('işlem alanları: stop, Hedef 1 ve Hedef 2; aynı fiyat tek etiket', () => {
  const c = cand({ trade: trade({ entry: 1.2, stop: 1.1, tp1: 1.3, tp2: 1.4 }), drawings: [label('Z-X', 1.3, 'target')] });
  expect(tradeAxisLevels(c)).toEqual([{ kind: 'stop', price: 1.1 }, { kind: 'target', price: 1.3 }, { kind: 'target', price: 1.4 }]);
});

frm('TP1 sonrası taşınan stop: etiket çizgiyi izler', () => {
  const c = cand({ trade: trade({ entry: 1.2, stop: 1.1 }), drawings: [label('Z-ABCD-08', 1.2, 'stop')] });
  expect(tradeAxisLevels(c)).toEqual([{ kind: 'stop', price: 1.2 }]);
});

frm('dönüş mumuyla ikinci giriş: işlemin stopu', () => {
  const c = cand({ trade: trade({ entry: 1.2, stop: 1.05, reversal: {} as never }), drawings: [label('Z-ABCD-08', 1.1, 'stop')] });
  expect(tradeAxisLevels(c)).toEqual([{ kind: 'stop', price: 1.05 }]);
});

frm('geçersiz formasyon ve hesaplanmamış değerler: etiket yok', () => {
  expect(tradeAxisLevels(cand({ verdict: 'invalid', drawings: [label('Z-LIB-05', 1.1, 'stop')] }))).toEqual([]);
  expect(tradeAxisLevels(cand({ verdict: 'forming', drawings: [label('Z-E', 1.2, 'entry')] }))).toEqual([]);
});

frm('hiç çizim yoksa (işlem açılamayan Libra: hedef girişin gerisinde) etiket yok', () => {
  expect(tradeAxisLevels(cand({ verdict: 'forming', trade: trade({ stop: 1.1 }) }))).toEqual([]);
});

frm('dönüş mumuyla giriş (CDT, 2618): „Stop“ yazısı eksendeki etiketin fiyatında', () => {
  const stop: Drawing = { id: 'Z-CDT-05', tool: 'label', anchors: [{ time: 1, price: 1.1 }, { time: 1, price: 1.5 }], rules: [], side: 'buy' };
  const candidate = cand({ drawings: [stop], trade: trade({ entry: 1.2, stop: 1.05, reversal: {} as never }) });
  const y = (price: number) => 1000 - price * 100;
  const groups = layoutDrawings({ candidate, form: 'CDT', width: 500, lastBar: { time: 1, close: 1.2 }, barSec: 1, x: () => 0, y, yRsi: y, text: (k) => k, fmt: String });
  const text = groups.flatMap((g) => g.prims).find((p) => p.kind === 'text' && p.text === 'formation.draw.stop');
  expect(text).toMatchObject({ y: y(1.05) - 4 });
});
