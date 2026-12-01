import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { effectiveMagnet, magnetAppliesTo, magnetPrice, WEAK_MAGNET_REACH_PX } from '../../src/lib/chart-workspace/magnetCrosshair';

// Fiyat 1,3 → 70 px (Yüksek), 1,2 → 80 px (Kapanış), 1,1 → 90 px (Açılış), 1,0 → 100 px (Düşük)
const bar = { open: 1.1, high: 1.3, low: 1.0, close: 1.2 };
const toY = (price: number) => (2 - price) * 100;

test('Güçlü mıknatıs mesafe ne olursa olsun en yakın mum ucunu verir', { tag: '@ANA-17' }, () => {
  expect(magnetPrice(bar, 0, toY, 'strong')).toBe(1.3);
  expect(magnetPrice(bar, 1000, toY, 'strong')).toBe(1.0);
  expect(magnetPrice(bar, 91, toY, 'strong')).toBe(1.1);
});

test('Zayıf mıknatıs yalnız erişim içinde tutar; tam erişimde tutmaz', { tag: '@ANA-17' }, () => {
  expect(magnetPrice(bar, 70 - 30, toY, 'weak')).toBe(1.3);
  expect(magnetPrice(bar, 70 - (WEAK_MAGNET_REACH_PX - 1), toY, 'weak')).toBe(1.3);
  // Çizim kütüphanesi `mesafe >= 50` iken yakalamaz; gösterge de aynı yerde bırakır
  expect(magnetPrice(bar, 70 - WEAK_MAGNET_REACH_PX, toY, 'weak')).toBeNull();
  expect(magnetPrice(bar, 70 - 60, toY, 'weak')).toBeNull();
});

test('Kapalı mıknatıs hiçbir şey yakalamaz', { tag: '@ANA-17' }, () => {
  expect(magnetPrice(bar, 70, toY, 'off')).toBeNull();
});

test('Piksele çevrilemeyen seviye atlanır; hiçbiri çevrilmezse yakalama olmaz', { tag: '@ANA-17' }, () => {
  expect(magnetPrice(bar, 0, price => (price === 1.3 ? null : toY(price)), 'strong')).toBe(1.2);
  expect(magnetPrice(bar, 0, () => null, 'strong')).toBeNull();
  expect(magnetPrice(bar, 0, () => Number.NaN, 'strong')).toBeNull();
});

test('Ctrl/⌘ ayarı tersine çevirir, Shift imleç göstergesini kapatır', { tag: '@ANA-17' }, () => {
  const none = { ctrl: false, shift: false };
  expect(effectiveMagnet('weak', none)).toBe('weak');
  expect(effectiveMagnet('strong', none)).toBe('strong');
  expect(effectiveMagnet('off', none)).toBe('off');
  expect(effectiveMagnet('weak', { ctrl: true, shift: false })).toBe('off');
  expect(effectiveMagnet('strong', { ctrl: true, shift: false })).toBe('off');
  expect(effectiveMagnet('off', { ctrl: true, shift: false })).toBe('strong');
  expect(effectiveMagnet('strong', { ctrl: false, shift: true })).toBe('off');
  expect(effectiveMagnet('off', { ctrl: true, shift: true })).toBe('off');
});

test('Serbest çizim araçları ve resim mıknatıs kullanmaz', { tag: '@ANA-17' }, () => {
  expect(magnetAppliesTo('trend-line', undefined)).toBe(true);
  expect(magnetAppliesTo('horizontal-line', false)).toBe(true);
  expect(magnetAppliesTo('brush', true)).toBe(false);
  expect(magnetAppliesTo('highlighter', true)).toBe(false);
  expect(magnetAppliesTo('image', undefined)).toBe(false);
});

test('Zayıf mıknatıs erişimi çizim kütüphanesininkiyle aynı kalır', { tag: '@ANA-17' }, () => {
  // lightweight-charts-drawing 0.6.2 tutar `pa = 50`; sürüm değişirse bu test, iki değerin yeniden karşılaştırılmasını ister
  const source = readFileSync('node_modules/lightweight-charts-drawing/dist/lightweight-charts-drawing.es.js', 'utf8');
  const reach = /\bpa = (\d+);/.exec(source);
  expect(reach, 'pa sabiti kütüphanede bulunamadı').not.toBeNull();
  expect(Number(reach![1])).toBe(WEAK_MAGNET_REACH_PX);
});
