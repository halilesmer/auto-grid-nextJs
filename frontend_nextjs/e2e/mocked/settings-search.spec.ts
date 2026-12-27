/**
 * UI-42 · Ayar penceresinde arama (1227-A2, tasarım A „Menüde arama“): sonuçlar menünün yerine gelir,
 * seçilen ayarın bölümü ve sekmesi açılır, satır vurgulanır.
 */
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { SETTINGS_INDEX } from '../../src/lib/settingsIndex';

type Page = import('@playwright/test').Page;

async function openSearch(page: Page) {
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  return page.getByTestId('settings-search-input');
}
const result = (page: Page, id: string) => page.getByTestId(`settings-result-${id}`);
const hit = (page: Page) => page.locator('[data-search-hit]');

test.describe('UI-42 Ayarlarda arama', () => {
  test.beforeEach(async ({ dashboard }) => {
    await dashboard.open(DEMO_ID);
  });

  test('Harf büyüklüğü ve Türkçe harf fark etmez; sonuç menünün yerine gelir; × menüyü geri getirir', { tag: '@UI-42' }, async ({ page }) => {
    const input = await openSearch(page);
    await input.fill('IPUCU');
    await expect(result(page, 'delay')).toBeVisible();
    await expect(result(page, 'hold')).toBeVisible();
    await expect(page.getByTestId('settings-nav')).toBeHidden();
    await expect(result(page, 'delay').locator('mark')).toBeVisible();
    await page.getByTestId('settings-search-clear').click();
    await expect(page.getByTestId('settings-nav')).toBeVisible();
  });

  test('Eş anlamlı bulur, tıklayınca bölüm ve sekme açılır, satır vurgulanır', { tag: '@UI-42' }, async ({ page }) => {
    const input = await openSearch(page);
    await input.fill('karanlık');
    await result(page, 'theme').click();
    await expect(page.getByTestId('row-theme')).toHaveAttribute('data-search-hit', 'true');
    await input.fill('para birim');
    await result(page, 'currencies').click();
    await expect(page.getByTestId('settings-pane')).toHaveAttribute('data-section', 'notifications');
    await expect(page.getByTestId('settings-tab-filter')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('row-news-ccy')).toHaveAttribute('data-search-hit', 'true');
    await expect(hit(page)).toHaveCount(1);
  });

  test('Klavye: ↓ ve Enter açar; ilk Escape aramayı siler, ikincisi pencereyi kapatır', { tag: '@UI-42' }, async ({ page }) => {
    const input = await openSearch(page);
    await input.fill('ipucu');
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect(page.getByTestId('row-tooltip-hold')).toHaveAttribute('data-search-hit', 'true');
    await input.press('Escape');
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
    await input.press('Escape');
    await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
    await openSearch(page);
    await expect(input).toHaveValue('');
  });

  test('Fareyle seçtikten sonra da ilk Escape yalnız aramayı siler', { tag: '@UI-42' }, async ({ page }) => {
    const input = await openSearch(page);
    await input.fill('tema');
    await result(page, 'theme').click();
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
  });

  test('Sonuç yoksa söyler', { tag: '@UI-42' }, async ({ page }) => {
    const input = await openSearch(page);
    await input.fill('zzqqxx');
    await expect(page.getByTestId('settings-search-empty')).toHaveText(msg('sdlg.find.none', { q: 'zzqqxx' }));
  });

  test('Dizindeki her ayarın ekranda karşılığı var', { tag: '@UI-42' }, async ({ page }) => {
    test.slow();
    await openSearch(page);
    for (const entry of SETTINGS_INDEX) {
      if (entry.conditional) continue;
      await page.getByTestId('settings-search-input').fill(msg(entry.title, entry.params));
      await result(page, entry.id).click();
      await expect(page.locator(entry.anchor).first(), entry.id).toHaveAttribute('data-search-hit', 'true');
    }
  });
});
