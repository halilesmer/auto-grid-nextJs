/** SET-07 · Yüklenmemiş ayarlar kaydedilmez: başarısız ya da süren yükleme, hesap değişimi, yeniden deneme. */
import { DEMO_ID, LIVE_ID, expect, makeZone, openSetup, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import type { MockWorker } from '../fixtures/test';
import type { Page } from '@playwright/test';

const settingsPosts = (worker: MockWorker, id: string) => worker.callsTo('POST', `/api/settings/${id}`);
const failGet = (worker: MockWorker, id: string) =>
  worker.overrides.set(`GET /api/settings/${id}`, { status: 500, body: { detail: 'Disk voll' } });
const intervalSave = (page: Page) => page.getByTestId('general-settings').getByRole('button', { name: msg('common.save') });
const addSymbol = (page: Page) => page.getByTestId('control-bar').getByRole('button', { name: msg('zone.panel.add') });

test.describe('SET-07 Yükleme kapısı', () => {
  test.beforeEach(({ worker }) => {
    worker.setZones(DEMO_ID, [makeZone({ min_price: 80, max_price: 95 })]);
    worker.setZones(LIVE_ID, [makeZone({ id: 'zone-live', min_price: 10, max_price: 20 })]);
  });

  test('yükleme başarısız: hata görünür, hiçbir yol kaydetmez, yeniden deneme yükler', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    failGet(worker, DEMO_ID);
    await dashboard.open(DEMO_ID);
    const failure = page.getByTestId('settings-load-error');
    await expect(failure).toContainText('Disk voll');
    await expect(page.getByText(msg('zone.panel.empty.title'))).toBeHidden();
    await expect(addSymbol(page)).toBeDisabled();
    await page.getByRole('button', { name: msg('settings.increase') }).click();
    await expect(intervalSave(page)).toBeDisabled();
    await expect(dashboard.saveAll).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Enter');
    expect(settingsPosts(worker, DEMO_ID)).toHaveLength(0);

    worker.overrides.delete(`GET /api/settings/${DEMO_ID}`);
    await failure.getByRole('button').click();
    await expect(dashboard.zone()).toContainText('80 – 95');
    await expect(failure).toBeHidden();
    await expect(addSymbol(page)).toBeEnabled();
    expect(settingsPosts(worker, DEMO_ID)).toHaveLength(0);
  });

  test('yükleme sürerken aralık kaydedilemez', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    worker.overrides.set(`GET /api/settings/${DEMO_ID}`, { status: 500, body: { detail: 'spät' }, delayMs: 4000 });
    await dashboard.open(DEMO_ID);
    await page.getByRole('button', { name: msg('settings.increase') }).click();
    await expect(intervalSave(page)).toBeDisabled();
    await expect(addSymbol(page)).toBeDisabled();
    expect(settingsPosts(worker, DEMO_ID)).toHaveLength(0);
  });

  test('hesap değişince yeni hesabın yüklemesi başarısızsa eski bölgeler görünmez ve kaydedilmez', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await expect(dashboard.zone()).toContainText('80 – 95');
    failGet(worker, LIVE_ID);
    await dashboard.selectAccount(LIVE_ID);
    await expect(page.getByTestId('settings-load-error')).toBeVisible();
    await expect(page.getByTestId('zone-card')).toHaveCount(0);
    await expect(dashboard.saveAll).toBeDisabled();
    await expect(addSymbol(page)).toBeDisabled();
    expect(settingsPosts(worker, LIVE_ID)).toHaveLength(0);
  });

  // Bulgu 49: yanıt gelmeden hesap değişirse A'nın değerleri B'nin referansı olmamalı
  for (const way of ['hepsini kaydet', 'kart kaydı'] as const) {
    test(`${way}: yanıt gelmeden hesap değişince yeni hesap "kaydedilmedi" olmaz`, { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
      await dashboard.open(DEMO_ID);
      await openSetup(dashboard.zone());
      await dashboard.zoneField(msg('zone.field.maxPrice')).fill('99');
      // Kart kaydı tek bölge ucunu kullanır (ZON-11)
      const path = way === 'kart kaydı' ? `/api/settings/${DEMO_ID}/zone` : `/api/settings/${DEMO_ID}`;
      worker.overrides.set(`POST ${path}`, { status: 200, body: { status: 'saved', zone_ids: [] }, delayMs: 2500 });
      const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(path));
      if (way === 'kart kaydı') await dashboard.zone().getByTestId('zone-save').click();
      else await page.keyboard.press('ControlOrMeta+Enter');
      await dashboard.selectAccount(LIVE_ID);
      await expect(dashboard.zone()).toContainText('10 – 20');
      await answered;
      await expect(page.getByText(msg('common.saved')).first()).toBeVisible();
      await expect(page.getByTestId('unsaved-bar')).toBeHidden();
      await expect(dashboard.saveAll).toHaveText(msg('common.saved'));
    });
  }

  test('aralık kaydı: yanıt gelmeden hesap değişince eski değer yeni hesaba yazılmaz', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    worker.state.settings[LIVE_ID] = { ...worker.settingsOf(LIVE_ID), LOOP_INTERVAL_SECONDS: 4 };
    await dashboard.open(DEMO_ID);
    await page.getByRole('button', { name: msg('settings.increase') }).click();
    worker.overrides.set(`POST /api/settings/${DEMO_ID}`, { status: 200, body: { status: 'saved' }, delayMs: 2500 });
    const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/api/settings/${DEMO_ID}`));
    await intervalSave(page).click();
    await dashboard.selectAccount(LIVE_ID);
    const interval = page.getByLabel(msg('settings.interval'));
    await expect(interval).toHaveValue('4');
    await answered;
    await expect(page.getByText(msg('settings.saved.title')).first()).toBeVisible();
    await expect(interval).toHaveValue('4');
    await expect(intervalSave(page)).toBeDisabled();
  });

  test('panonun başarısız yeniden yüklemesi, yüklü bölgelerle açılan istatistik sayfasında hata göstermez', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    const nav = (key: 'nav.stats' | 'nav.dashboard') => page.getByRole('link', { name: msg(key), exact: true }).click();
    await dashboard.open(DEMO_ID);
    await expect(dashboard.zone()).toContainText('80 – 95');
    await nav('nav.stats');
    await expect(page).toHaveURL(/\/stats/);
    failGet(worker, DEMO_ID);
    const failed = page.waitForResponse((r) => r.url().endsWith(`/api/settings/${DEMO_ID}`) && r.status() === 500);
    await nav('nav.dashboard');
    await failed;
    await expect(dashboard.zone()).toContainText('80 – 95');
    await nav('nav.stats');
    await expect(page).toHaveURL(/\/stats/);
    await expect(page.getByText(msg('analysis.zone.failed'))).toBeHidden();
  });

  // Bulgu 50: referans, yükleme bitmeden store'daki eski değerden alınmamalı
  test('sayfaya dönünce başka yerde değişen ayar "kaydedilmedi" sayılmaz', { tag: '@SET-07' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await expect(dashboard.zone()).toContainText('80 – 95');
    await page.getByRole('link', { name: msg('nav.stats'), exact: true }).click();
    await expect(page).toHaveURL(/\/stats/);
    worker.setZones(DEMO_ID, [makeZone({ min_price: 81, max_price: 96 })]);
    await page.getByRole('link', { name: msg('nav.dashboard'), exact: true }).click();
    await expect(dashboard.zone()).toContainText('81 – 96');
    await expect(page.getByTestId('unsaved-bar')).toBeHidden();
    await expect(dashboard.saveAll).toHaveText(msg('common.saved'));
  });
});
