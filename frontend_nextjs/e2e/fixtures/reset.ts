import type { Page } from '@playwright/test';
import { msg } from './i18n';

/** „Varsayılana dön“ her zaman önce sorar (plan 1201-A2.10): soruyu onaylar. */
export async function confirmReset(page: Page) {
  const question = page.getByRole('dialog').filter({ hasText: msg('reset.confirm.title') });
  await question.getByRole('button', { name: msg('reset.confirm.ok'), exact: true }).click();
}
