/**
 * UI-32 Pencere konumu kuralı (plan 1201-A2): `clampOffset` saf işlevi.
 */
import { expect, test } from '@playwright/test';
import { clampOffset, MIN_VISIBLE } from '../../src/lib/windowPosition';

const base = { vw: 1440, vh: 900, w: 768, h: 600, headerBottom: 56 };
const at = (dx: number, dy: number, mode: 'header' | 'full' = 'header', over = {}) => clampOffset({ dx, dy }, { ...base, mode, ...over });
const left = (o: { dx: number }) => (base.vw - base.w) / 2 + o.dx;
const top = (o: { dy: number }) => (base.vh - base.h) / 2 + o.dy;

test('Pencere ortada kalır: kayma sıfır', { tag: '@UI-32' }, () => {
  expect(at(0, 0)).toEqual({ dx: 0, dy: 0 });
});

test('Üst kenar hiçbir zaman ekranın üstünden çıkmaz', { tag: '@UI-32' }, () => {
  expect(top(at(0, -5000))).toBe(0);
  expect(top(at(-5000, -5000))).toBe(0);
});

test('Alt: başlık satırı ekranın altında kalır; yanlar: en az 140 px görünür', { tag: '@UI-32' }, () => {
  const far = at(5000, 5000);
  expect(top(far) + base.headerBottom).toBe(base.vh);
  expect(left(far)).toBe(base.vw - MIN_VISIBLE);
  const gone = at(-5000, 0);
  expect(left(gone) + base.w).toBe(MIN_VISIBLE);
});

test('Soru penceresi her zaman tamamen ekranda kalır; ekrandan büyükse sol üst görünür', { tag: '@UI-32' }, () => {
  const far = at(5000, 5000, 'full');
  expect(left(far) + base.w).toBe(base.vw);
  expect(top(far) + base.h).toBe(base.vh);
  const near = at(-5000, -5000, 'full');
  expect(left(near)).toBe(0);
  expect(top(near)).toBe(0);
  const big = at(300, 300, 'full', { w: 2000, h: 1200 });
  expect(big).toEqual({ dx: (2000 - base.vw) / 2, dy: (1200 - base.vh) / 2 }); // sol üst köşe (0, 0)
});
