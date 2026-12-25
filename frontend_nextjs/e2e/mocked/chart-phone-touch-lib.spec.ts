/**
 * UI-39 Dokunma kuralları (Plan 1224-A18.3), saf durum makinesi `src/lib/chart-workspace/phoneTouch.ts`:
 * 240 ms imleç, 350 ms çift dokunma, 500 ms menü, 10 px kayma iptali, iki parmak. Zaman ve nokta testten gelir, tarayıcı yok.
 */
import { expect, test } from '@playwright/test';
import { CROSSHAIR_MS, DOUBLE_TAP_MS, LONG_PRESS_MS, PhoneTouch, type TouchKind } from '../../src/lib/chart-workspace/phoneTouch';

const TAG = { tag: '@UI-39' };
const A = { x: 100, y: 200 };
const at = (dx: number, dy = 0) => ({ x: A.x + dx, y: A.y + dy });
const kinds = (list: { type: string }[]) => list.map((c) => c.type);
/** Kısa dokunuş: `t` parmağın indiği an, `ms` basılı kalma süresi */
const tap = (m: PhoneTouch, t: number, p = A, kind: TouchKind = 'chart', ms = 60) => { m.down(p, t, kind); return kinds(m.up(t + ms)); };

test('Süreler: imleç 240 ms, çift dokunma 350 ms, menü 500 ms', TAG, () => {
  expect([CROSSHAIR_MS, DOUBLE_TAP_MS, LONG_PRESS_MS]).toEqual([240, 350, 500]);
});

test('Basılı tutma: 240 ms’de imleç, 500 ms’de menü; menü açılınca imleç kapanır ve menü ikinci kez gelmez', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart');
  expect(kinds(m.tick(239))).toEqual([]);
  expect(kinds(m.tick(241))).toEqual(['open']);
  expect(kinds(m.tick(499))).toEqual([]);
  expect(kinds(m.tick(501))).toEqual(['menu']);
  expect(kinds(m.menuDone(true))).toEqual(['close']);
  expect(kinds(m.tick(900))).toEqual([]);
  expect(kinds(m.move(at(40)))).toEqual([]);
  expect(kinds(m.up(950))).toEqual([]);
  expect(m.crosshair).toBe(false);
});

test('Seçili çizimin üstünde imleç açılmaz: beklenip kaydırılınca çizim sürüklenir, 500 ms’de menü gelir', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart', true);
  expect(kinds(m.tick(300))).toEqual([]);
  expect(kinds(m.move(at(20)))).toEqual(['pan']);
  m.up(400);
  m.down(A, 1000, 'chart', true);
  expect(kinds(m.tick(1500))).toEqual(['menu']);
  // Sonraki dokunuş yeniden sıradan
  m.menuDone(true); m.up(1600); m.down(A, 3000, 'chart');
  expect(kinds(m.tick(3250))).toEqual(['open']);
});

test('Menü açılmadıysa (ayar kapalı) imleç açık kalır ve parmağı izler', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart'); m.tick(240); m.tick(500);
  expect(kinds(m.menuDone(false))).toEqual([]);
  expect(m.move(at(30, 5))).toEqual([{ type: 'move', dx: 30, dy: 5 }]);
  m.up(800);
  expect(m.crosshair).toBe(true);
});

test('İmleç parmak kalkınca durur, kaydırınca oynar, sonraki kısa dokunuş yalnız onu kapatır', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart'); m.tick(240);
  expect(kinds(m.up(300))).toEqual([]);
  expect(m.crosshair).toBe(true);
  m.down(A, 1000, 'chart');
  expect(kinds(m.move(at(6)))).toEqual([]);
  expect(m.move(at(20, 4))).toEqual([{ type: 'move', dx: 20, dy: 4 }]);
  expect(m.move(at(25, 8))).toEqual([{ type: 'move', dx: 25, dy: 8 }]);
  expect(kinds(m.up(1100))).toEqual([]);
  expect(m.crosshair).toBe(true);
  // Kapatan dokunuş ne tek ne çift dokunuş sayılır
  expect(tap(m, 2000)).toEqual(['close']);
  expect(tap(m, 2150)).toEqual(['tap']);
});

test('Açık imleçte basılı tutma parmağın altındakinin menüsünü açar', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart'); m.tick(240); m.up(300);
  m.down(at(80), 1000, 'chart');
  expect(kinds(m.tick(1240))).toEqual([]);
  expect(m.tick(1500)).toEqual([{ type: 'menu', at: at(80), kind: 'chart' }]);
});

test('10 px’ten fazla kayma imleci ve menüyü iptal eder; 10 px etmez', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'chart'); m.move(at(10));
  expect(kinds(m.tick(240))).toEqual(['open']);
  const n = new PhoneTouch();
  n.down(A, 0, 'chart');
  expect(kinds(n.move(at(8, 7)))).toEqual(['pan']);
  expect(kinds([...n.tick(240), ...n.tick(500), ...n.up(600)])).toEqual([]);
});

test('Erken bırakma, ikinci parmak ve kesilen dokunuş menü açmaz', TAG, () => {
  const early = new PhoneTouch();
  early.down(A, 0, 'chart'); early.tick(240); early.up(450);
  expect(kinds(early.tick(500))).toEqual([]);
  const pinch = new PhoneTouch();
  pinch.down(A, 0, 'chart'); pinch.pinch();
  expect(kinds([...pinch.tick(240), ...pinch.tick(500), ...pinch.move(at(50)), ...pinch.up(700)])).toEqual([]);
  const cancelled = new PhoneTouch();
  cancelled.down(A, 0, 'chart'); cancelled.cancel();
  expect(kinds([...cancelled.tick(500), ...cancelled.up(600)])).toEqual([]);
});

test('Çift dokunma 350 ms içinde ve aynı yerde sayılır', TAG, () => {
  const m = new PhoneTouch();
  expect(tap(m, 0)).toEqual(['tap']);
  expect(tap(m, 300)).toEqual(['tap', 'double']);
  // Üçüncü dokunuş yeni bir çift başlatır
  expect(tap(m, 500)).toEqual(['tap']);
  expect(tap(new PhoneTouch(), 0)).toEqual(['tap']);
  const late = new PhoneTouch(); tap(late, 0);
  expect(tap(late, 400)).toEqual(['tap']);
  const far = new PhoneTouch(); tap(far, 0);
  expect(tap(far, 200, at(60))).toEqual(['tap']);
});

test('D kartı ve halkası imleç açmaz, menüsünü açar; yavaş dokunuş kendi işini yapar', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'own');
  expect(kinds(m.tick(300))).toEqual([]);
  expect(kinds(m.up(400))).toEqual(['tap']);
  m.down(A, 2000, 'own');
  expect(m.tick(2500)).toEqual([{ type: 'menu', at: A, kind: 'own' }]);
});

test('Seçili araçla imleç ve menü yok; iki hızlı dokunuş çift sayılır, araç bitince sayılmaz', TAG, () => {
  const m = new PhoneTouch();
  m.down(A, 0, 'tool');
  expect(kinds([...m.tick(240), ...m.tick(500), ...m.up(600)])).toEqual([]);
  expect(tap(m, 1000, A, 'tool')).toEqual([]);
  expect(tap(m, 1200, A, 'tool')).toEqual(['double']);
  expect(tap(m, 3000, A, 'tool')).toEqual([]);
  expect(tap(m, 3200, A, 'chart')).toEqual(['tap']);
});
