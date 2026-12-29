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
