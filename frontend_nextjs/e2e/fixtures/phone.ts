/**
 * Telefon-Anordnung von /chart (UI-39): Helfer für Tests bei Telefongröße. Die Teile der Kopfleiste stehen dort in eigenen Reihen,
 * selten benutzte hinter einer Taste (weitere Zeiteinheiten, Hinweise, App-Menü).
 */
import type { Page } from '@playwright/test';
import { expect } from './test';

/** Die vier Zeiteinheiten mit eigener Taste; die übrigen stehen im Menü „Diğer“ */
export const PHONE_MAIN_TFS = ['M15', 'H1', 'H4', 'D1'];

/** Wählt eine Zeiteinheit; M1, M5, M30, W1 und MN über das Menü „Diğer“ */
export async function pickTimeframe(page: Page, tf: string) {
  if (!PHONE_MAIN_TFS.includes(tf) && !(await page.getByTestId(`timeframe-${tf}`).count())) await page.getByTestId('phone-tf-more').click();
  await page.getByTestId(`timeframe-${tf}`).click();
}

/** Öffnet die Liste der Hinweise, falls sie zu ist */
export async function openNotices(page: Page) {
  const chip = page.getByTestId('phone-notices');
  await expect(chip).toBeVisible();
  if ((await chip.getAttribute('aria-expanded')) !== 'true') await chip.click();
  await expect(page.getByTestId('phone-notices-list')).toBeVisible();
}

/** Öffnet das App-Menü (Seiten, Nachrichten, Einstellungen, Verbindung) */
export async function openAppMenu(page: Page) {
  const button = page.getByTestId('phone-menu');
  await expect(button).toBeVisible();
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(page.getByTestId('app-nav')).toBeVisible();
}
