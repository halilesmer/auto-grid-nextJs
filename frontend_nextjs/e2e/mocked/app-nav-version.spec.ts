/**
 * UI-33 · Navigasyondaki sürüm etiketi sunucunun değerini gösterir (1215-A1.1).
 * Dev sunucusu açıkken main ileri sarılınca tarayıcıdaki JS bir sürüm geride kalabiliyordu: etiket istemcideki
 * VERSION sabitinden render edilince hydration patlıyor, kök ağaç istemcide yeniden kuruluyordu
 * (yan etkisi "Encountered a script tag" uyarısı). Test bu durumu kurar: HTML'deki sürüm (görünen metin ve RSC verisi)
 * başka bir sürümle değiştirilir, yani sunucu yeni, JS paketi eski.
 */
import { VERSION } from '../../src/app/version';
import { DEMO_ID, expect, test } from '../fixtures/test';

const SERVER_VERSION = 'v9.9.999';

test('sunucu sürümü JS paketinden farklıyken hydration hatası yok, etiket sunucu sürümünü gösterir', { tag: '@UI-33' }, async ({ page, dashboard }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route((url) => url.pathname === '/', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(VERSION, SERVER_VERSION);
    const headers = { ...response.headers() };
    delete headers['content-encoding'];
    delete headers['content-length'];
    await route.fulfill({ response, body, headers });
  });

  // Konto seçimi tıklama ister: hydration bitmiş olur; eski kodda etiket bu noktada istemcinin sürümüne dönmüştü
  await dashboard.open(DEMO_ID);
  await expect(page.getByTestId('app-nav-version')).toHaveText(SERVER_VERSION);
  expect(errors.filter((e) => /hydrat|#418|#423|#425|script tag/i.test(e))).toEqual([]);
});
