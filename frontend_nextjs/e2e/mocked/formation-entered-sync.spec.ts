/** FRM-77 · Durdurulan bir durum koşusu sonrakini engellemez (denetim 1227-A3 bulgu 52). */
import { DEMO_ID, ZONE_ID, expect, test } from '../fixtures/test';
import { groupZones, makeZone } from '../fixtures/data';
import { openCardTab } from '../fixtures/card';

test('süren koşu durdurulunca yeni koşu hemen başlar, bir sonraki M15 mumunu beklemez', { tag: '@FRM-77' }, async ({ page, worker }) => {
  worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
  const entry = Math.floor(Date.now() / 1000) - 86_400;
  worker.state.enteredTrades.admin = [{
    key: 'GBPUSD|GAR|H1|k', kind: 'trade', state: 'entered', source: 'card', marked_at: entry, order_key: null, symbol: 'GBPUSD', form: 'GAR', tf: 'H1', side: 'buy',
    order_price: null, kept_price: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 1,
    trade: { key: 'GBPUSD|GAR|H1|k', entry_time: entry, entry: 1.25, status: 'open', big_open: true, reentry_open: false, checked_to: entry },
  }];
  // Die erste Anfrage der Kerzen dieses Symbols (nur der Lauf fragt sie) bleibt offen
  let asked = 0;
  await page.route((url) => url.pathname.endsWith('/rates') && url.searchParams.get('symbol') === 'GBPUSD', async (route) => {
    asked += 1;
    if (asked > 1) await route.fallback();
  });
  await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`);
  await expect.poll(() => asked).toBe(1);

  await openCardTab(page, 'entered'); // Reiterwechsel: der laufende Lauf wird abgebrochen

  await expect.poll(() => asked, { timeout: 8000 }).toBeGreaterThan(1);
});

// 1227-A3.40: der Browser schreibt keinen Stand von jenseits fehlender Kerzen; der Worker nimmt Stände nur vorwärts an, ein falsches Ende bliebe für immer
for (const reason of ['unavailable', 'syncing'] as const) {
  test(`eksik mumun (${reason}) ötesine durum yazılmaz; mumlar gelince gerçek sonuç yazılır`, { tag: '@FRM-77' }, async ({ page, worker }) => {
    const H1 = 3600;
    worker.state.settings[DEMO_ID] = { LOOP_INTERVAL_SECONDS: 2, SYMBOLS: groupZones([makeZone({ symbol: 'EURUSD' })]) };
    const entry = Math.floor(Date.now() / 1000 / H1) * H1 - 10 * H1;
    const key = `GAR|H1|GBPUSD|buy|${entry}|1.1`;
    worker.state.enteredTrades.admin = [{
      key, kind: 'trade', state: 'entered', source: 'card', marked_at: entry, order_key: null, symbol: 'GBPUSD', form: 'GAR', tf: 'H1', side: 'buy',
      order_price: null, kept_price: null, from_fill: false, filled_at: null, exit: null, result_pips: null, ended: false, cleared: false, updated_at: 1,
      trade: {
        key, symbol: 'GBPUSD', form: 'GAR', tf: 'H1', side: 'buy', rule_version: 1, points: {}, entry: 1.1, stop: 1.09, tp1: 1.12, tp2: 1.14, tp_big: null,
        run: { entryTime: entry, side: 'buy', entry: 1.1, stop: 1.09, emergencyStop: null, fixed: { tp1: 1.12, tp2: 1.14 } },
        entry_time: entry, valid_at: entry + H1, status: 'open', big_open: false, reentry_open: false, end_time: null, stop_by: null, result_r: null, partial: false, checked_to: entry + H1,
      },
    }];
    // Kerze 3 schließt jenseits des Stops, fehlt aber; Kerze 5 erreicht beide Ziele
    const hole = entry + 3 * H1;
    const row = (i: number): [number, number, number, number, number] => {
      const time = entry + i * H1;
      if (i === 3) return [time, 1.1, 1.1, 1.085, 1.086];
      if (i === 5) return [time, 1.1, 1.141, 1.1, 1.14];
      return [time, 1.1, 1.101, 1.099, 1.1];
    };
    const all = Array.from({ length: 10 }, (_, i) => row(i));
    worker.state.ratesSeries = { H1: all.filter(([t]) => t !== hole) };
    worker.state.ratesMissing = [{ from: hole, to: hole + H1, reason, checked_at: null }];
    await page.goto(`/chart?account=${DEMO_ID}&zone=${ZONE_ID}&form=GAR`);
    const stored = () => worker.state.enteredTrades.admin[0];
    // Der Lauf hat geschrieben: offen bis zum Beginn der Lücke, nicht weiter
    await expect.poll(() => stored().trade?.checked_to).toBe(hole);
    expect(stored()).toMatchObject({ ended: false, trade: { status: 'open', end_time: null, result_r: null } });

    worker.state.ratesSeries = { H1: all };
    worker.state.ratesMissing = [];
    await openCardTab(page, 'entered'); // Reiterwechsel: neuer Lauf
    await expect.poll(() => stored().trade?.status).toBe('stopped');
    expect(stored()).toMatchObject({ ended: true, trade: { stop_by: 'close', result_r: -1 } });
  });
}
