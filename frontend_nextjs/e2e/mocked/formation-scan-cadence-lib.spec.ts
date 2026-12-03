/**
 * Favoritensuche: ein (Konto, Produkt, Zeiteinheit)-Paar wird nur gelesen, wenn seit dem letzten ERFOLGREICHEN Lesen
 * eine neue Kerze dieser Zeiteinheit begonnen hat (M15 jede Kerze, H1 stündlich, H4 alle vier Stunden, D1 täglich).
 * Die Zeit ist hier eine feste Brokerzeit, kein Date.now().
 * FRM-29 Favoriten-Suche
 */
import { expect, test } from '@playwright/test';
import { candleSlot, pruneTfCache, readTf, type TfCache } from '../../src/lib/formation/scanCadence';
import type { ContextTimeframe } from '../../src/lib/formation/params';

const TFS: ContextTimeframe[] = ['D1', 'H4', 'H1', 'M15'];
const DAY = 86_400;
// Ein Brokertag, 00:00 (MT5-Sekunden; Vielfaches von 86400)
const T0 = 20_000 * DAY;
const ok = (n: number) => ({ bars: [n], missing: [] as { from: number; to: number }[] });

/** Eine Runde wie der Prüfschritt der Suche: vier Zeiteinheiten eines Produkts */
async function round(cache: TfCache<ReturnType<typeof ok>>, counts: Record<string, number>, now: number, symbol = 'EURUSD', fail: Set<string> = new Set()) {
  await Promise.all(
    TFS.map(async (tf) => {
      try {
        await readTf(cache, `acc|${symbol}|${tf}`, tf, now, async () => {
          counts[`${symbol}|${tf}`] = (counts[`${symbol}|${tf}`] ?? 0) + 1;
          if (fail.has(tf)) throw new Error('worker');
          return ok(now);
        });
      } catch {
        /* Fehler eines Paars: der nächste Durchlauf versucht es neu */
      }
    }),
  );
}

test.describe('Lesetakt der Favoritensuche @FRM-29', () => {
  test('Kerzengrenzen je Zeiteinheit', () => {
    expect(candleSlot('M15', T0 + 899)).toBe(T0);
    expect(candleSlot('M15', T0 + 900)).toBe(T0 + 900);
    expect(candleSlot('H1', T0 + 3599)).toBe(T0);
    expect(candleSlot('H1', T0 + 3600)).toBe(T0 + 3600);
    expect(candleSlot('H4', T0 + 14_399)).toBe(T0);
    expect(candleSlot('H4', T0 + 14_400)).toBe(T0 + 14_400);
    expect(candleSlot('D1', T0 + DAY - 1)).toBe(T0);
    expect(candleSlot('D1', T0 + DAY)).toBe(T0 + DAY);
  });

  test('ein Tag mit Prüfschritt alle 30 s: M15 96×, H1 24×, H4 6×, D1 1× Lesen', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    const counts: Record<string, number> = {};
    for (let t = T0; t < T0 + DAY; t += 30) await round(cache, counts, t);
    expect(counts).toEqual({ 'EURUSD|M15': 96, 'EURUSD|H1': 24, 'EURUSD|H4': 6, 'EURUSD|D1': 1 });
  });

  test('erstes Öffnen und neues Paar: sofort gelesen, alle vier Zeiteinheiten', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    const counts: Record<string, number> = {};
    await round(cache, counts, T0 + 7_000);
    await round(cache, counts, T0 + 7_030);
    await round(cache, counts, T0 + 7_060, 'GBPUSD'); // neuer Favorit mitten in der Kerze
    expect(counts).toEqual({ 'EURUSD|M15': 1, 'EURUSD|H1': 1, 'EURUSD|H4': 1, 'EURUSD|D1': 1, 'GBPUSD|M15': 1, 'GBPUSD|H1': 1, 'GBPUSD|H4': 1, 'GBPUSD|D1': 1 });
  });

  test('Lesefehler: nur das Paar wird im nächsten Durchlauf erneut gelesen, nicht erst nach einer Kerze', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    const counts: Record<string, number> = {};
    await round(cache, counts, T0 + 100, 'EURUSD', new Set(['H1']));
    await round(cache, counts, T0 + 130);
    await round(cache, counts, T0 + 160);
    expect(counts).toEqual({ 'EURUSD|M15': 1, 'EURUSD|H1': 2, 'EURUSD|H4': 1, 'EURUSD|D1': 1 });
  });

  test('Antwort mit fehlenden Kerzen zählt nicht als erfolgreich gelesen', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    let n = 0;
    const read = async () => {
      n += 1;
      return { bars: [1], missing: [{ from: 1, to: 2 }] };
    };
    await readTf(cache, 'a|S|H4', 'H4', T0 + 10, read);
    await readTf(cache, 'a|S|H4', 'H4', T0 + 40, read);
    expect(n).toBe(2);
  });

  test('gibt bei unverändertem Slot dieselbe Antwort zurück; neuer Slot liest neu', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    const a = await readTf(cache, 'a|S|H1', 'H1', T0 + 10, async () => ok(1));
    const b = await readTf(cache, 'a|S|H1', 'H1', T0 + 3_000, async () => ok(2));
    const c = await readTf(cache, 'a|S|H1', 'H1', T0 + 3_600, async () => ok(3));
    expect([a.bars[0], b.bars[0], c.bars[0]]).toEqual([1, 1, 3]);
  });

  test('prune entfernt Einträge entfernter Favoriten und anderer Konten', async () => {
    const cache: TfCache<ReturnType<typeof ok>> = new Map();
    for (const k of ['acc|A|M15', 'acc|B|M15', 'other|A|M15']) await readTf(cache, k, 'M15', T0, async () => ok(1));
    pruneTfCache(cache, 'acc', ['A']);
    expect([...cache.keys()]).toEqual(['acc|A|M15']);
  });
});
