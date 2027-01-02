import { expect, type Page } from '@playwright/test';
import { msg } from './i18n';

/**
 * Opens the formation alarm. In the right rail of /chart (UI-45) the bell opens the side panel with the history; the settings are
 * a window of their own. In the app bar (other pages, below 1024 px, phone) the bell opens one menu with two tabs.
 * Afterwards `formation-alarm-panel` is the big window (rail: only with `settings`) or the menu; `formation-alarm-side` is the rail panel.
 */
export async function openAlarm(page: Page, tab: 'history' | 'settings' = 'history') {
  const bell = page.getByTestId('formation-alarm');
  await expect(bell).toBeEnabled({ timeout: 30_000 });
  const rail = (await bell.getAttribute('data-place')) === 'rail';
  if (!rail || (await bell.getAttribute('aria-pressed')) !== 'true') await bell.click();
  if (rail) {
    await expect(page.getByTestId('formation-alarm-side')).toBeVisible();
    if (tab === 'settings') await page.getByTestId('formation-alarm-settings-open').click();
    return;
  }
  if (tab === 'settings') await page.getByTestId('formation-alarm-panel').getByRole('tab', { name: msg('formation.alarm.tab.settings') }).click();
}
