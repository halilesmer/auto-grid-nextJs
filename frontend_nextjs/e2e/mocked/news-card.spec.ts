/** NWS-02 · Haber kartı (plan 1107-A16 S2): Düğme, kart, filtreler, ok renkleri, kayıt, gizli sayfalar, 375 px. */
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { NEWS_SOON_ID, installNewsClock, newsEv, newsFixture } from '../fixtures/news';

test.beforeEach(async ({ page, worker }) => {
  await installNewsClock(page);
  worker.newsEvents = newsFixture();
});

type Dash = import('../fixtures/dashboard').Dashboard;

// Dashboard: dort liegen die Zonen-Symbole des Kontos (Standard-Währung USD aus USOUSD) im Store
async function openCard(page: import('@playwright/test').Page, dashboard: Dash) {
  await dashboard.open(DEMO_ID);
  const button = page.getByTestId('news-button');
  await expect(button).toBeVisible();
  await expect(page.getByTestId('news-button-label')).toContainText('USD');
  await button.click();
  await expect(page.getByTestId('news-card')).toBeVisible();
  await expect(page.getByTestId('news-row').first()).toBeVisible();
}

test.describe('NWS-02 Haber kartı', () => {
  test('Düğme sıradaki haberi sayar, kart varsayılan filtreyle 5 satır gösterir', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    const button = page.getByTestId('news-button');
    await expect(button).toHaveAttribute('data-soon', 'true');
    await expect(page.getByTestId('news-button-label')).toHaveText(/USD 2\d dk|USD 1\d dk/);
    await expect(page.getByTestId('news-dot')).toBeVisible();
    await button.click();
    const rows = page.getByTestId('news-row');
    await expect(rows).toHaveCount(5);
    await expect(page.getByTestId('news-day-group').first().locator('div').first()).toHaveText(new RegExp(`^${msg('news.day.d0')} \\(.+\\)$`));
    await expect(page.locator(`[data-testid="news-row"][data-event-id="${NEWS_SOON_ID}"]`)).toHaveAttribute('data-soon', 'true');
    await expect(rows.filter({ hasText: 'Çekirdek PCE' })).toHaveCount(1); // başlık sayfa dilinde (lang=tr)
    await expect(page.getByTestId('news-saved')).toHaveCount(0);
    await expect(page.getByTestId('news-notify')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('news-card')).toHaveCount(0);
  });

  test('Satır: saat belirsiz, gün boyu, birim ve düzeltme', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await openCard(page, dashboard);
    await expect(page.getByTestId('news-row').filter({ hasText: 'Fed Chair Speech' }).getByTestId('news-time')).toHaveText(msg('news.time.tentative'));
    await expect(page.getByTestId('news-row').filter({ hasText: 'Bank Holiday' }).getByTestId('news-time')).toHaveText(msg('news.time.allday'));
    const sales = page.getByTestId('news-row').filter({ hasText: 'Retail Sales' });
    await expect(sales).toContainText('0,4%');
    await expect(sales).toContainText(msg('news.rev', { v: '0,25%' }));
  });

  test('Ok renkleri: yayından önce soluk beklenti yönü, sonra MT5 etkisi', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await openCard(page, dashboard);
    const row = (title: string) => page.getByTestId('news-row').filter({ hasText: title });
    const pre = row('Çekirdek PCE').getByTestId('news-arrow');
    await expect(pre).toHaveAttribute('data-dir', 'up');
    await expect(pre).toHaveAttribute('data-released', 'false');
    await expect(pre).toHaveClass(/text-success/);
    await expect(pre).toHaveClass(/opacity-60/);
    const jobs = row('Unemployment Rate').getByTestId('news-arrow');
    await expect(jobs).toHaveAttribute('data-dir', 'down');
    await expect(jobs).toHaveClass(/text-danger/);
    const post = row('Retail Sales').getByTestId('news-arrow');
    await expect(post).toHaveAttribute('data-dir', 'up');
    await expect(post).toHaveAttribute('data-released', 'true');
    await expect(post).not.toHaveClass(/opacity-60/);
    await expect(row('Retail Sales').getByTestId('news-actual')).toHaveClass(/text-success/);
    // altın oku USD okunun tersi; USD haberinde doğrudan, ok yoksa etiket de yok
    await expect(row('Çekirdek PCE').getByTestId('news-gold')).toHaveAttribute('data-dir', 'down');
    await expect(row('Çekirdek PCE').getByTestId('news-gold')).toHaveAttribute('data-mixed', 'false');
    await expect(row('Çekirdek PCE').getByTestId('news-gold')).toHaveClass(/opacity-60/);
    await expect(row('Unemployment Rate').getByTestId('news-gold')).toHaveAttribute('data-dir', 'up');
    await expect(row('Retail Sales').getByTestId('news-gold')).toHaveAttribute('data-dir', 'down');
    await expect(row('Retail Sales').getByTestId('news-gold')).not.toHaveClass(/opacity-60/);
    await expect(row('Fed Chair Speech').getByTestId('news-gold')).toHaveCount(0);
    await expect(row('Fed Chair Speech').getByTestId('news-arrow')).toHaveCount(0); // impact none, yayınlanmamış, beklenti yok
    // İpucu: rakam cümlesi + sektöre göre "genelde" yorumu
    await pre.hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toContainText(msg('news.forecast.only'));
    await expect(tip).toContainText('0,3%');
    await expect(tip).toContainText(msg('news.sector.prices.good'));
    // Soluk altın oku: ipucu 'yalnızca tahmin' der
    await row('Çekirdek PCE').getByTestId('news-gold').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('news.forecast.only'));
    // Yayınlanmış ok tahmin uyarısı taşımaz
    await row('Retail Sales').getByTestId('news-gold').hover();
    await expect(page.getByRole('tooltip')).not.toContainText(msg('news.forecast.only'));
    // Tatil sektörü: yorum yok
    await expect(row('Bank Holiday').getByTestId('news-arrow')).toHaveCount(0);
  });

  test('Para birimi: katlı satır, Düzenle, Temizle, Sembollerden doldur; EUR eklenince negatif ok', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await openCard(page, dashboard);
    const summary = page.getByTestId('news-ccy-summary');
    await expect(summary).toHaveText('USD'); // zone sembolü USOUSD → USD
    await page.getByTestId('news-ccy-edit').click();
    await expect(page.getByTestId('news-ccy-list')).toBeVisible();
    await page.getByTestId('news-ccy-clear').click();
    await expect(summary).toHaveText('–');
    await expect(page.getByText(msg('news.state.empty.title'))).toBeVisible();
    await page.getByTestId('news-ccy-EUR').click();
    await expect(summary).toHaveText('EUR');
    await expect(page.getByTestId('news-row').filter({ hasText: 'ECB Rate Decision' }).getByTestId('news-arrow')).toHaveAttribute('data-dir', 'down');
    await expect(page.getByTestId('news-row').filter({ hasText: 'ECB Rate Decision' }).getByTestId('news-arrow')).toHaveClass(/text-danger/);
    // altın oku yalnız USD'de (1204-A4.A): EUR satırında etiket yok
    await expect(page.getByTestId('news-row').filter({ hasText: 'ECB Rate Decision' }).getByTestId('news-gold')).toHaveCount(0);
    await page.getByTestId('news-ccy-fill').click();
    await expect(summary).toHaveText('USD');
    await page.getByTestId('news-ccy-edit').click();
    await expect(page.getByTestId('news-ccy-list')).toHaveCount(0);
  });

  test('Önem çoklu seçim; Gün: aralık seçilince tek günler kapanır', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await openCard(page, dashboard);
    await page.getByTestId('news-ccy-edit').click();
    await page.getByTestId('news-ccy-EUR').click();
    const rows = page.getByTestId('news-row');
    await expect(rows).toHaveCount(6); // + ECB (EUR, yüksek); ZEW orta
    await page.getByTestId('news-imp-moderate').click();
    await expect(page.getByTestId('news-imp-high')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-imp-moderate')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(7);
    await page.getByTestId('news-day-d-1').click();
    await expect(rows.filter({ hasText: 'ISM Services' })).toHaveCount(1);
    await expect(page.getByTestId('news-day-group').first().locator('div').first()).toHaveText(new RegExp(`^${msg('news.day.d-1')} \\(.+\\)$`));
    await page.getByTestId('news-day-week').click();
    for (const d of ['d-1', 'd0', 'd1']) {
      await expect(page.getByTestId(`news-day-${d}`)).toBeDisabled();
      await expect(page.getByTestId(`news-day-${d}`)).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(rows.filter({ hasText: 'Nonfarm Payrolls' })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'FOMC Minutes' })).toHaveCount(0);
    await page.getByTestId('news-day-month').click();
    await expect(page.getByTestId('news-day-week')).toHaveAttribute('aria-pressed', 'false');
    await expect(rows.filter({ hasText: 'FOMC Minutes' })).toHaveCount(1);
    await page.getByTestId('news-day-month').click();
    await expect(page.getByTestId('news-day-d0')).toBeEnabled();
  });

  test('Filtre kullanıcı başına worker\'a kaydedilir: "✓ Kaydedildi" rozeti, sayfaya dönünce aynı filtre', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    await openCard(page, dashboard);
    await page.getByTestId('news-imp-low').click();
    await page.getByTestId('news-day-d-1').click();
    await expect(page.getByTestId('news-saved')).toHaveAttribute('data-kind', 'worker');
    await expect.poll(() => worker.userPrefs.admin?.news_filter).toMatchObject({ impacts: ['high', 'low'], days: ['d-1', 'd0', 'd1'] });
    await expect(page.getByTestId('news-saved')).toHaveCount(0, { timeout: 5000 });
    await page.goto('/users');
    await expect(page.getByTestId('news-button')).toHaveCount(0);
    await dashboard.open(DEMO_ID);
    await page.getByTestId('news-button').click();
    await expect(page.getByTestId('news-imp-low')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-day-d-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-imp-moderate')).toHaveAttribute('aria-pressed', 'false');
  });

  test('Filtre worker\'daki kullanıcı değerinden gelir', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    worker.userPrefs.admin = { news_filter: { impacts: ['moderate'], days: ['week'], currencies: ['EUR'] } };
    await dashboard.open(DEMO_ID);
    await page.getByTestId('news-button').click();
    await expect(page.getByTestId('news-imp-moderate')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-imp-high')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('news-day-week')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-ccy-summary')).toHaveText('EUR');
    // Yenile: filtre yine worker'dan gelir
    await dashboard.open(DEMO_ID);
    await page.getByTestId('news-button').click();
    await expect(page.getByTestId('news-imp-moderate')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('news-day-week')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Worker hatasında filtre eski değerine döner, rozet ve hata toast\'ı bunu söyler', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    worker.userPrefsFail = true;
    await openCard(page, dashboard);
    await page.getByTestId('news-imp-low').click();
    await expect(page.getByTestId('news-saved')).toHaveAttribute('data-kind', 'local');
    await expect(page.getByTestId('news-saved')).toHaveText(msg('news.savedLocal'));
    expect(worker.userPrefs.admin?.news_filter).toBeUndefined();
    await expect(page.getByTestId('news-imp-low')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('news-saved').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('news.savedLocal.hint'));
  });

  test('/users sayfasında düğme yok', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await expect(page.getByTestId('news-button')).toBeVisible();
    for (const path of ['/users']) {
      await page.goto(path);
      await expect(page.getByTestId('app-nav')).toBeVisible();
      await expect(page.getByTestId('news-button')).toHaveCount(0);
    }
  });

  test('Veri durumu: kaynak yok ve eski veri uyarısı', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    worker.newsStale = true;
    await openCard(page, dashboard);
    await expect(page.getByText(msg('news.state.stale.title'))).toBeVisible();
    await expect(page.getByTestId('news-button')).toHaveAttribute('data-dim', 'true');
    await expect(page.getByTestId('news-dot')).toHaveCount(0);
    worker.newsStale = false;
    worker.newsAvailable = false;
    worker.newsEvents = [];
    await page.getByTestId('news-ccy-edit').click(); // süzgeç değişince yeniden sorgu
    await page.getByTestId('news-imp-low').click();
    await expect(page.getByText(msg('news.state.nosource.title'))).toBeVisible();
    worker.newsAvailable = true;
    await page.getByTestId('news-retry').click();
    await expect(page.getByText(msg('news.state.empty.title'))).toBeVisible();
  });

  test('375 px: yalnız simge, kart ekrana sığar, taşma yok', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await dashboard.open(DEMO_ID);
    const button = page.getByTestId('news-button');
    await expect(button).toBeVisible();
    await expect(page.getByTestId('news-button-label')).toBeHidden();
    await expect(page.getByTestId('news-dot')).toBeVisible();
    await button.click();
    const box = await page.getByTestId('news-card').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByTestId('news-ccy-edit').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});

test.describe('NWS-02 Altın oku (1204-A4)', () => {
  test('Doları taşımayan USD verisinde (EIA, Baker Hughes, CFTC, API) altın etiketi yok, USD oku kalır', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    worker.newsEvents = [
      newsEv({ min: 120, currency: 'USD', en: 'Future Speech', event_code: 'future-speech' }), // düğme etiketi sıradaki USD haberi ister
      newsEv({ min: -30, currency: 'USD', en: 'EIA Crude Oil Stocks', event_code: 'eia-crude-oil-stocks-change', actual: -2, forecast: -1, impact_type: 'positive' }),
      newsEv({ min: -40, currency: 'USD', en: 'Baker Hughes Rig Count', event_code: 'baker-hughes-oil-rig-count', actual: 400, forecast: 410, impact_type: 'negative' }),
      newsEv({ min: -50, currency: 'USD', en: 'CFTC Gold Positions', event_code: 'cftc-gold-speculative-positions', actual: 5, forecast: 4, impact_type: 'positive' }),
      newsEv({ min: -60, currency: 'USD', en: 'API Crude Stocks', event_code: 'api-crude-oil-stock-change', actual: -1, forecast: 0, impact_type: 'positive' }),
      newsEv({ min: -70, currency: 'USD', en: 'Retail Sales', event_code: 'retail-sales-mom', sector: 'consumer', actual: 0.4, forecast: 0.3, impact_type: 'positive' }),
    ];
    await openCard(page, dashboard);
    const row = (title: string) => page.getByTestId('news-row').filter({ hasText: title });
    for (const title of ['EIA Crude Oil Stocks', 'Baker Hughes Rig Count', 'CFTC Gold Positions', 'API Crude Stocks']) {
      await expect(row(title).getByTestId('news-arrow')).toHaveCount(1);
      await expect(row(title).getByTestId('news-gold')).toHaveCount(0);
    }
    await expect(row('Retail Sales').getByTestId('news-gold')).toHaveCount(1);
  });

  test('Aynı dakikada zıt USD okları: XAU yazar, ok yok, ipucu nedenini söyler', { tag: '@NWS-02' }, async ({ page, worker, dashboard }) => {
    worker.newsEvents = [
      newsEv({ min: 120, currency: 'USD', en: 'Future Speech', event_code: 'future-speech' }), // düğme etiketi sıradaki USD haberi ister
      newsEv({ min: -30, currency: 'USD', en: 'Nonfarm Payrolls', event_code: 'nonfarm-payrolls', sector: 'jobs', actual: 187, forecast: 180, impact_type: 'positive' }),
      newsEv({ min: -30, currency: 'USD', en: 'Unemployment Rate', event_code: 'unemployment-rate', sector: 'jobs', actual: 4.5, forecast: 4.3, impact_type: 'negative' }),
      newsEv({ min: -90, currency: 'USD', en: 'Retail Sales', event_code: 'retail-sales-mom', sector: 'consumer', actual: 0.4, forecast: 0.3, impact_type: 'positive' }),
    ];
    await openCard(page, dashboard);
    const gold = (title: string) => page.getByTestId('news-row').filter({ hasText: title }).getByTestId('news-gold');
    for (const title of ['Nonfarm Payrolls', 'Unemployment Rate']) {
      await expect(gold(title)).toHaveAttribute('data-mixed', 'true');
      await expect(gold(title)).not.toHaveAttribute('data-dir', /.+/);
      await expect(gold(title).locator('svg')).toHaveCount(0);
      await expect(gold(title)).toHaveText('XAU');
    }
    await gold('Nonfarm Payrolls').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('news.gold.mixed'));
    await expect(gold('Retail Sales')).toHaveAttribute('data-mixed', 'false');
    await expect(gold('Retail Sales')).toHaveAttribute('data-dir', 'down');
  });

  test('USD altın ipucu ölçülen anlamı söyler: ilk 5 dakika zayıf eğilim, işlem sinyali değil', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await openCard(page, dashboard);
    await page.getByTestId('news-row').filter({ hasText: 'Retail Sales' }).getByTestId('news-gold').hover();
    await expect(page.getByRole('tooltip')).toContainText('%55');
  });
});

test.describe('NWS-02 Deutsch', () => {
  test.use({ appLocale: 'de' });
  test('Kartenbeschriftung und Titel in der Seitensprache', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await page.getByTestId('news-button').click();
    await expect(page.getByTestId('news-card')).toContainText(msg('news.title', undefined, 'de'));
    await expect(page.getByTestId('news-imp-high')).toHaveText(msg('news.imp.high', undefined, 'de'));
  });

});

test.describe('NWS-02 Hesap seçili değil', () => {
  test('Hesap seçili değil: kart yüklemede takılmaz, tüm para birimleriyle haberleri gösterir', { tag: '@NWS-02' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    await page.getByTestId('news-button').click();
    await expect(page.getByTestId('news-card')).toBeVisible();
    await expect(page.getByTestId('news-row').first()).toBeVisible();
    await expect(page.getByTestId('news-ccy-summary')).toContainText('EUR'); // hepsi: USD EUR GBP …
  });
});
