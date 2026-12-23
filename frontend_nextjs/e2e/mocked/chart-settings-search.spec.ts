/**
 * UI-38 · Grafik ayarlarında arama (1223-B1): sol menüdeki kutu beş bölümün bölüm, grup, ayar ve seçenek adlarında arar,
 * sonuçlar gerçek kontrolleriyle listelenir ve „Göster“ ayarı kendi bölümünde açar.
 */
import type { Page } from '@playwright/test';
import { DEMO_ID, expect, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import { matchRange, normalizeSearch } from '../../src/lib/chart-workspace/settingsSearch';

const URL = `/chart?account=${DEMO_ID}&symbol=EURUSD&tf=H1&range=last7`;
const TAG = { tag: '@UI-38' };

async function open(page: Page) {
  await page.goto(URL);
  await page.getByTestId('workspace-settings').click();
  const dialog = page.getByTestId('chart-workspace-settings');
  return { dialog, search: dialog.getByRole('searchbox', { name: msg('cw.search'), exact: true }) };
}

test('Suchfunktion: Groß/klein und türkische Zeichen zählen nicht, die Länge bleibt', TAG, () => {
  expect(normalizeSearch('Çizgi İŞİ Iğ')).toBe('cizgi isi ig');
  expect(matchRange('Son fiyat çizgisi', normalizeSearch('CIZGI'))).toEqual([10, 15]);
  expect(matchRange('Tuval', 'xyz')).toBeNull();
});

test('Arama bütün bölümlerden bulur, ayarı orada değiştirir ve İptal geri alır', TAG, async ({ page, worker }) => {
  void worker;
  const { dialog, search } = await open(page);
  await search.fill('miknatis');
  await expect(dialog.getByTestId('settings-search-count')).toHaveText(msg('cw.search.count', { n: 1 }));
  const magnet = dialog.getByRole('combobox', { name: msg('cw.magnet'), exact: true });
  await magnet.selectOption('strong');
  await expect(magnet).toHaveValue('strong');
  await dialog.getByRole('button', { name: msg('cw.cancel'), exact: true }).click();
  await page.getByTestId('workspace-settings').click();
  await dialog.getByRole('button', { name: msg('cw.canvas'), exact: true }).click();
  await expect(magnet).toHaveValue('weak');
});

test('Grup adı bütün grubu, seçenek adı ayarı bulur; Auto Grid katmanları da aranır', TAG, async ({ page, worker }) => {
  void worker;
  const { dialog, search } = await open(page);
  await search.fill(msg('cw.group.margins'));
  await expect(dialog.getByRole('spinbutton')).toHaveCount(2);
  await search.fill(msg('formation.line.role.zigzag'));
  await expect(dialog.locator('[data-testid="line-style-row"]')).toHaveCount(1);
  await search.fill(msg('formation.entry.from.close'));
  await expect(dialog.getByTestId('settings-search-count')).toHaveText(msg('cw.search.count', { n: 1 }));
  await expect(dialog.getByRole('group', { name: msg('formation.entry.from'), exact: true })).toBeVisible();
});

test('Göster ayarı kendi bölümünde açar; bulunamayınca boş durum; Escape önce aramayı siler', TAG, async ({ page, worker }) => {
  void worker;
  const { dialog, search } = await open(page);
  await search.fill(msg('cw.axisColor'));
  await dialog.getByRole('button', { name: msg('cw.search.showNamed', { name: msg('cw.axisColor') }), exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(dialog.getByRole('button', { name: msg('cw.canvas'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('[data-search-item="axisColor"]')).toBeInViewport();
  await search.fill('xyzxyz');
  await expect(dialog.getByTestId('settings-search-empty')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog).toBeVisible();
  await search.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Escape bir sonuç kontrolünde de önce aramayı siler; Göster odağı ayara taşır', TAG, async ({ page, worker }) => {
  void worker;
  const { dialog, search } = await open(page);
  await search.fill(msg('cw.names'));
  const names = dialog.getByRole('checkbox', { name: msg('cw.names') });
  await names.click();
  await names.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog).toBeVisible();
  await search.fill(msg('cw.magnet'));
  await dialog.getByRole('button', { name: msg('cw.search.showNamed', { name: msg('cw.magnet') }), exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: msg('cw.magnet'), exact: true })).toBeFocused();
});

test('Ekranda görünen seçenek adları bulunur (Çizgi menüsü, çizgi tipi, Görünür)', TAG, async ({ page, worker }) => {
  void worker;
  const { dialog, search } = await open(page);
  await search.fill(msg('cw.lineMenu.double'));
  await expect(dialog.getByRole('combobox', { name: msg('cw.lineMenu'), exact: true })).toBeVisible();
  await search.fill(msg('lineStyle.type.dashed'));
  await expect(dialog.locator('[data-testid="line-style-row"]')).toHaveCount(12);
  await search.fill(msg('formation.line.table.visible'));
  await expect(dialog.locator('[data-testid="line-style-row"]')).toHaveCount(12);
});
