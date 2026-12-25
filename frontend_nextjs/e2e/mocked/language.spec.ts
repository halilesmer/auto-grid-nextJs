/** UI-05 / UI-06 · Sprache der Oberfläche: Umschalter, Persistenz, Zahlenformat, Wörterbücher. */
import { DEMO_ID, LOCALE_STORAGE_KEY, expect, test } from '../fixtures/test';
import { fmt, msg } from '../fixtures/i18n';
import { openSettingsWindow, setLanguage } from '../fixtures/header';
import { de, en, tr } from '../../src/i18n/messages';

const LOCALES = { tr, en, de };

test.describe('UI Sprache', () => {
  test('Umschalter wechselt die Sprache und bleibt nach dem Reload', { tag: '@UI-05' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', 'tr');
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard') }))).toBeVisible();
    await openSettingsWindow(page);
    await expect(page.getByTestId('settings-lang-tr')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    await setLanguage(page, 'en');
    await expect(html).toHaveAttribute('lang', 'en');
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard', undefined, 'en') }, 'en'))).toBeVisible();
    await expect(page.getByRole('link', { name: msg('nav.chart', undefined, 'en'), exact: true })).toBeVisible();

    await setLanguage(page, 'de');
    await expect(html).toHaveAttribute('lang', 'de');
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard', undefined, 'de') }, 'de'))).toBeVisible();

    // Auswahl liegt im localStorage und überlebt den Reload; <html lang> stimmt schon vor React
    const stored = await page.evaluate((key) => localStorage.getItem(key), LOCALE_STORAGE_KEY);
    expect(JSON.parse(stored!).state.locale).toBe('de');
    await page.reload();
    await expect(html).toHaveAttribute('lang', 'de');
    await expect(page.getByText(msg('account.picker.title', { page: msg('nav.dashboard', undefined, 'de') }, 'de'))).toBeVisible();
    await openSettingsWindow(page);
    await expect(page.getByTestId('settings-lang-de')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Sprache gilt auch für Dialoge, Toasts und Unterseiten', { tag: '@UI-05' }, async ({ page, dashboard }) => {
    await dashboard.open(null);
    await setLanguage(page, 'en');
    await dashboard.openNewAccount();
    await expect(page.getByRole('heading', { name: msg('account.dialog.new', undefined, 'en') })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/vps');
    await expect(page.getByTestId('settings-title')).toHaveText(msg('sdlg.sec.system', undefined, 'en'));
    await page.keyboard.press('Escape');
    await page.goto('/chart');
    await expect(page.getByRole('heading', { name: msg('nav.chart', undefined, 'en'), exact: true })).toBeVisible();
  });

  test.describe('Deutsch als Startsprache', () => {
    test.use({ appLocale: 'de' });

    test('Zahlenformat folgt der Sprache (Preis, Kennzahlen)', { tag: '@UI-06' }, async ({ page, worker, dashboard }) => {
      worker.setBotRunning(DEMO_ID);
      await dashboard.open(DEMO_ID);
      await expect(page.locator('html')).toHaveAttribute('lang', 'de');
      await expect(page.getByTestId('zone-price').first()).toHaveText(fmt('de').price(97.25, 3));
      expect(fmt('de').price(97.25, 3)).toBe('97,250');

      await setLanguage(page, 'en');
      await expect(page.getByTestId('zone-price').first()).toHaveText('97.250');
      await expect(page.getByTestId('metric-profit')).toHaveAttribute('data-value', '-$12.50');
    });
  });

  test.describe('Mobil (375px)', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('Sprachwahl TR · EN · DE in den Einstellungen, nichts läuft über', { tag: '@UI-05' }, async ({ page, dashboard }) => {
      await dashboard.open(null);
      await openSettingsWindow(page);
      await page.getByTestId('settings-nav-appearance').click();
      const switcher = page.getByTestId('settings-lang');
      await expect(page.getByTestId('settings-lang-tr')).toHaveAttribute('aria-pressed', 'true');
      await page.getByTestId('settings-lang-en').click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      // Längste Sprache: Deutsch
      await page.getByTestId('settings-lang-de').click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'de');
      await expect(page.getByTestId('settings-lang-de')).toHaveAttribute('aria-pressed', 'true');
      const box = await switcher.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });
  });
});

test.describe('UI Wörterbücher', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  test('en und de haben dieselben Schlüssel, Platzhalter und keine leeren Texte wie tr', { tag: '@UI-05' }, () => {
    const keys = Object.keys(tr);
    expect(keys.length).toBeGreaterThan(300);
    for (const [name, dict] of Object.entries(LOCALES) as [string, Record<string, string>][]) {
      expect(Object.keys(dict).sort(), `${name}: Schlüssel`).toEqual([...keys].sort());
      for (const key of keys) {
        const text = dict[key];
        expect(text.trim(), `${name}.${key} leer`).not.toBe('');
        expect(placeholders(text), `${name}.${key}: Platzhalter`).toEqual(placeholders((tr as Record<string, string>)[key]));
      }
    }
  });
});
