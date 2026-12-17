/**
 * "İşleme girdim" Aşama 3 (1216-A9.5, FRM-79): saf eşleştirme kuralları (`lib/formation/mt5Match.ts`), tarayıcısız. Adaylar elle kurulmuş taramadır;
 * kalemler (pozisyon, emir) MT5 cevabının biçimindedir.
 */
import { expect, test } from '@playwright/test';
import { orderKeyOf, tradeKeyOf, type EnteredMark } from '../../src/lib/formation/enteredTrade';
import {
  bindCandidates, candidatesOf, formlessItems, heldOpenByPosition, itemOfOrder, itemOfPosition, linkOfMark, markOfLink, matchItem, movedKeyOf, mt5ResultOf, pendingChoices,
  rejectOf, unlinkedItems, type Mt5Account, type PositionLink,
} from '../../src/lib/formation/mt5Match';
import type { ScanHit } from '../../src/lib/formation/scan';

const T0 = 1_760_000_000;
const H4 = 14_400;
const SYMBOL = 'EURUSD';
const ENTRY_TIME = T0 + 5 * H4;
const RUN = { entryTime: ENTRY_TIME, side: 'buy', entry: 1.1, stop: 1.0, emergencyStop: null, from: { tp1: 1.2, tp2: 1.3 } } as never;
const OPENED = ENTRY_TIME + 600;

function hit(opts: { form?: string; entered?: boolean; entry?: number; stop?: number; side?: 'buy' | 'sell' } = {}): ScanHit {
  const { form = 'GAR', entered = true, entry = 1.1, stop = 1.0, side = 'buy' } = opts;
  const points = { X: { time: T0, price: 1.0 }, A: { time: T0 + H4, price: 1.3 }, B: { time: T0 + 2 * H4, price: 1.1 }, C: { time: T0 + 3 * H4, price: 1.25 }, D: { time: T0 + 4 * H4, price: 1.1 } };
  const trade = {
    entry, stop, emergencyStop: null, tp1: entry + 0.1, tp2: entry + 0.2, reason: {},
    ...(entered ? { entryIdx: 5, status: { kind: 'open', stopNow: stop, entryTime: ENTRY_TIME, run: RUN } } : {}),
  };
  return { form, tf: 'H4', candidate: { code: form, side, tf: 'H4', points, checks: [], drawings: [], verdict: 'valid', trade } } as unknown as ScanHit;
}

const mark = (over: Partial<EnteredMark>): EnteredMark => ({
  key: 'k', kind: 'trade', state: 'entered', source: 'card', marked_at: T0, order_key: null, symbol: SYMBOL, form: 'GAR', tf: 'H4', side: 'buy', order_price: null, kept_price: null,
  trade: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 0, ...over,
});

const position = (over: Partial<Mt5Account['positions'][number]> = {}) => ({ ticket: 11, symbol: SYMBOL, side: 'buy' as const, volume: 0.3, price_open: 1.1, time: OPENED, profit: 4, ...over });
const account = (over: Partial<Mt5Account> = {}): Mt5Account => ({ account_id: 'a1', name: 'Demo', ok: true, error: null, currency: 'EUR', positions: [position()], orders: [], closed: [], ...over });
const item = (over: Partial<Mt5Account['positions'][number]> = {}) => itemOfPosition('a1', position(over));
const candidates = (...hits: ScanHit[]) => candidatesOf(SYMBOL, hits);

test('Bir aday uyar: aynı ürün ve yön, geçerli olduktan sonra, giriş eşiğin içinde → soru sormadan bağlanır', { tag: '@FRM-79' }, () => {
  const r = matchItem(item({ price_open: 1.12 }), candidates(hit()), 0.5, []);
  expect(r.kind).toBe('link');
  expect(r.kind === 'link' && r.candidate.key).toBe(tradeKeyOf(hit(), SYMBOL));
  // yön ve ürün
  expect(matchItem(item({ side: 'sell' }), candidates(hit()), 0.5, []).kind).toBe('none');
  expect(matchItem(item({ symbol: 'GBPUSD' }), candidates(hit()), 0.5, []).kind).toBe('none');
  // küçük harf ürün adı da eşleşir
  expect(matchItem(item({ symbol: 'eurusd' }), candidates(hit()), 0.5, []).kind).toBe('link');
});

test('Eşik: açılış fiyatı girişe ratio × stop mesafesinden yakın olmalı; ratio ayardan gelir', { tag: '@FRM-79' }, () => {
  const c = candidates(hit());
  const far = item({ price_open: 1.2 });
  expect(matchItem(far, c, 0.5, []).kind).toBe('none');
  expect(matchItem(far, c, 0.75, []).kind).toBe('none');
  expect(matchItem(far, c, 1, []).kind).toBe('link'); // 0,10 ≤ 1 × 0,10
  expect(rejectOf(far, c[0], 0.5, [])).toBe('outside');
  expect(rejectOf(item({ price_open: 1.13 }), c[0], 0.25, [])).toBe('outside'); // 0,03 > 0,025
  expect(rejectOf(item({ price_open: 1.13 }), c[0], 0.5, [])).toBeNull();
});

test('Pozisyon adaydan önce açıldıysa kendiliğinden bağlanmaz (geçerli olduktan sonra)', { tag: '@FRM-79' }, () => {
  const early = item({ time: ENTRY_TIME - 3600 });
  expect(rejectOf(early, candidates(hit())[0], 0.5, [])).toBe('afterOpen');
  expect(matchItem(early, candidates(hit()), 0.5, []).kind).toBe('none');
  // giriş mumunun içinde dolan limit emir (mum başlangıcı ≤ açılış) kabul edilir
  expect(matchItem(item({ time: ENTRY_TIME + 1 }), candidates(hit()), 0.5, []).kind).toBe('link');
});

test('Birden çok aday: soru; biri elle işaretliyse soru yok, ona bağlanır', { tag: '@FRM-79' }, () => {
  const a = hit();
  const b = hit({ form: 'BUT', entry: 1.12, stop: 1.02 });
  const c = candidates(a, b);
  const r = matchItem(item({ price_open: 1.11 }), c, 0.5, []);
  expect(r.kind).toBe('choose');
  expect(r.kind === 'choose' && r.candidates).toHaveLength(2);
  const manual = mark({ key: tradeKeyOf(b, SYMBOL)!, form: 'BUT' });
  const withManual = matchItem(item({ price_open: 1.11 }), c, 0.5, [manual]);
  expect(withManual.kind === 'link' && withManual.candidate.key).toBe(tradeKeyOf(b, SYMBOL));
  // MT5'ten doğan işaret elle sayılmaz: soru sürer
  expect(matchItem(item({ price_open: 1.11 }), c, 0.5, [{ ...manual, source: 'mt5' }]).kind).toBe('choose');
});

test('„Hayır“ dedin: aday bu pozisyona bağlanmaz, pozisyon formasyonsuz kalır', { tag: '@FRM-79' }, () => {
  const declined = mark({ key: tradeKeyOf(hit(), SYMBOL)!, state: 'declined' });
  expect(rejectOf(item(), candidates(hit())[0], 0.5, [declined])).toBe('declined');
  expect(matchItem(item(), candidates(hit()), 0.5, [declined]).kind).toBe('none');
});

test('Bekleyen emir (1216-A9.11.1): girilmemiş adaya bağlanır, girilmiş adaya bağlanmaz', { tag: '@FRM-79' }, () => {
  const order = itemOfOrder('a1', { ticket: 21, symbol: SYMBOL, side: 'buy', type: 2, volume: 0.1, price: 1.1, time: ENTRY_TIME });
  const pending = candidates(hit({ entered: false }));
  const r = matchItem(order, pending, 0.5, []);
  expect(r.kind === 'link' && r.candidate.key).toBe(orderKeyOf(hit({ entered: false }), SYMBOL));
  expect(r.kind === 'link' && r.candidate.entered).toBe(false);
  expect(matchItem(order, candidates(hit()), 0.5, []).kind).toBe('none');
});

test('Girilmemiş adaya açık pozisyon bağlanabilir; bağ emir anahtarına yazılır (doluşta işlem anahtarına taşınır)', { tag: '@FRM-79' }, () => {
  const c = candidates(hit({ entered: false }));
  const r = matchItem(item({ time: T0 + 5 * H4 }), c, 0.5, []);
  expect(r.kind === 'link' && r.candidate.key).toBe(orderKeyOf(hit({ entered: false }), SYMBOL));
  const link: PositionLink = { account_id: 'a1', ticket: 11, key: orderKeyOf(hit({ entered: false }), SYMBOL), declined: false, manual: false };
  const filled = mark({ key: tradeKeyOf(hit(), SYMBOL)!, order_key: link.key, from_fill: true });
  expect(movedKeyOf(link, [filled])).toBe(filled.key);
  expect(movedKeyOf(link, [mark({ key: link.key! , kind: 'order' })])).toBeNull();
  expect(movedKeyOf({ ...link, key: null, declined: true }, [filled])).toBeNull();
  expect(markOfLink(link, [filled])?.key).toBe(filled.key);
  expect(linkOfMark(filled, [link])).toBe(link);
});

test('Bağsız kalemler: bağı olan ve „formasyonsuz“ denen kalem kendiliğinden yeniden bağlanmaz; arızalı hesap atlanır', { tag: '@FRM-79' }, () => {
  const acc = account({ positions: [position({ ticket: 11 }), position({ ticket: 12 }), position({ ticket: 13 })] });
  const links: PositionLink[] = [
    { account_id: 'a1', ticket: 11, key: 'x', declined: false, manual: false },
    { account_id: 'a1', ticket: 12, key: null, declined: true, manual: false },
  ];
  expect(unlinkedItems([acc], links).map((i) => i.ticket)).toEqual([13]);
  expect(unlinkedItems([{ ...acc, ok: false }], [])).toEqual([]);
  // yeni eşik yalnız bağsızları etkiler: bağlı kalem sabit, bağsız eşik dışında kalınca formasyonsuz satıra düşer
  const c = candidates(hit());
  const tight = account({ positions: [position({ ticket: 11, price_open: 1.13 }), position({ ticket: 13, price_open: 1.13 })] });
  const loose = [{ account_id: 'a1', ticket: 11, key: tradeKeyOf(hit(), SYMBOL), declined: false, manual: false }];
  expect(formlessItems([tight], loose, c, 0.5, []).map((i) => i.ticket)).toEqual([]);
  expect(formlessItems([tight], loose, c, 0.25, []).map((i) => i.ticket)).toEqual([13]);
  // „formasyonsuz“ bağı olan kalem formasyonsuz satırdır
  expect(formlessItems([acc], links, c, 0.5, []).map((i) => i.ticket).sort()).toEqual([12]);
});

test('Bağla penceresi: aynı ürün ve yön, girişe en yakın üstte; her aday gerekçesini taşır, gerekçe seçimi engellemez', { tag: '@FRM-79' }, () => {
  const near = hit();
  const far = hit({ form: 'BUT', entry: 1.4, stop: 1.3 });
  const other = hit({ form: 'CYP', entry: 1.1, stop: 1.0, side: 'sell' });
  const rows = bindCandidates(item({ price_open: 1.11 }), candidates(far, other, near), 0.5, []);
  expect(rows.map((r) => r.candidate.hit.form)).toEqual(['GAR', 'BUT']);
  expect(rows.map((r) => r.reason)).toEqual([null, 'outside']);
  const declined = bindCandidates(item(), candidates(near), 0.5, [mark({ key: tradeKeyOf(near, SYMBOL)!, state: 'declined' })]);
  expect(declined[0].reason).toBe('declined');
  expect(bindCandidates(item({ time: ENTRY_TIME - 1 }), candidates(near), 0.5, [])[0].reason).toBe('afterOpen');
});

test('Bekleyen seçimler yalnız çok adaylı bağsız kalemlerdir; MT5 sonucu ve açık tutma', { tag: '@FRM-79' }, () => {
  const a = hit();
  const b = hit({ form: 'BUT', entry: 1.12, stop: 1.02 });
  const acc = account({ positions: [position({ ticket: 11, price_open: 1.11 })], closed: [{ ticket: 5, symbol: SYMBOL, side: 'buy', volume: 0.2, price_open: 1.1, price_close: 1.15, time_open: T0, time_close: T0 + 100, profit: 9.5 }] });
  expect(pendingChoices([acc], [], candidates(a, b), 0.5, [])).toHaveLength(1);
  expect(pendingChoices([acc], [{ account_id: 'a1', ticket: 11, key: 'k1', declined: false, manual: false }], candidates(a, b), 0.5, [])).toHaveLength(0);
  const open = mark({ key: 'k1' });
  const done = mark({ key: 'k2' });
  const links: PositionLink[] = [
    { account_id: 'a1', ticket: 11, key: 'k1', declined: false, manual: true },
    { account_id: 'a1', ticket: 5, key: 'k2', declined: false, manual: false },
  ];
  expect(mt5ResultOf('k1', [acc], links, [open, done])).toMatchObject({ profit: 4, currency: 'EUR', volume: 0.3, closed: false, accountName: 'Demo', manual: true, symbol: SYMBOL, price: 1.11 });
  expect(mt5ResultOf('k2', [acc], links, [open, done])).toMatchObject({ profit: 9.5, closed: true });
  // açık pozisyona bağlı işlem, formasyon stop/hedefe gelse de açık kalır; kapanmış pozisyon tutmaz
  expect(heldOpenByPosition('k1', [acc], links, [open, done])).toBe(true);
  expect(heldOpenByPosition('k2', [acc], links, [open, done])).toBe(false);
  expect(heldOpenByPosition('yok', [acc], links, [open, done])).toBe(false);
});
