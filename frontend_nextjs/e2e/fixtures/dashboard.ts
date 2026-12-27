/**
 * Seitenobjekt des Dashboards, gemeinsam für gemockte (e2e/mocked) und Live-Tests (e2e/live).
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { msg, type Lang } from './i18n';

/**
 * Öffnet die Felder eines Setups (ZON-22): ein gespeichertes Setup steht als Zusammenfassung da, „Güncelle“ öffnet das
 * Formular. Ein neues oder geändertes Setup ist schon offen; dann klickt der Aufruf nichts. Wartet, bis die Kästen da sind.
 */
export async function openSetup(card: Locator) {
  const edit = card.getByTestId('zone-edit');
  const entry = card.getByTestId('zone-entry-column');
  await expect(edit.or(entry)).toBeVisible();
  if (await edit.count()) {
    await edit.click();
    // Der Zeiger bleibt sonst über dem Formular stehen und öffnet dort einen Hinweis, der Tooltip-Tests stört
    await card.page().mouse.move(0, 0);
  }
  await expect(entry).toBeVisible();
}

export class Dashboard {
  constructor(
    readonly page: Page,
    /** Sprache der Oberfläche (siehe `appLocale` in test.ts) */
    readonly lang: Lang = 'tr',
  ) {}

  async open(accountId: string | null) {
    await this.page.goto('/');
    if (accountId) await this.selectAccount(accountId);
  }

  async selectAccount(accountId: string) {
    // Ohne gewähltes Konto steht die Auswahlseite da (ACC-15), sonst die Combobox der Steuerleiste
    await expect(this.accountPicker.or(this.accountSelect)).toBeVisible();
    if (await this.accountPicker.isVisible()) {
      await this.accountPicker.locator(`[data-account-id="${accountId}"]`).click();
    } else {
      const options = await this.accountOptions();
      await options.filter({ hasText: `(${accountId})` }).click();
    }
    await expect(this.accountSelect).toHaveAttribute('aria-expanded', 'false');
    // Einstellungen + Symbole geladen → Zonenbereich ist da (Überschrift: der Titel „Semboller“ steht auch im MT5-Symbolfehler)
    await expect(this.page.getByRole('heading', { name: msg('zone.panel.title', undefined, this.lang) })).toBeVisible();
  }

  /** Auswahlseite, solange kein Konto gewählt ist (ACC-15) */
  get accountPicker(): Locator {
    return this.page.getByTestId('account-picker');
  }

  /** Öffnet auf der Auswahlseite das Formular „Neues Konto“ */
  async openNewAccount() {
    await this.accountPicker.getByTestId('account-picker-add').click();
  }

  /** Trigger der Konto-Combobox; zeigt das gewählte Konto als „Name (ID)“ bzw. den Platzhalter. */
  get accountSelect(): Locator {
    return this.page.getByRole('combobox', { name: msg('account.select.aria', undefined, this.lang) });
  }

  /** Öffnet die Kontoliste (falls geschlossen) und liefert ihre Einträge („Name (ID)“ + DEMO/LIVE). */
  async accountOptions(): Promise<Locator> {
    if ((await this.accountSelect.getAttribute('aria-expanded')) !== 'true') await this.accountSelect.click();
    const listId = await this.accountSelect.getAttribute('aria-controls');
    return this.page.locator(`[id="${listId}"]`).getByRole('option');
  }

  /** Schließt die offene Kontoliste (Fokus liegt im Suchfeld). */
  async closeAccountList() {
    await this.page.keyboard.press('Escape');
    await expect(this.accountSelect).toHaveAttribute('aria-expanded', 'false');
  }

  /** Öffnet Einstellungen › MT5-Konten über die Zeile unter der Kontoliste (ACC-16); ein Konto muss gewählt sein. */
  async openAccounts(lang: Lang = this.lang) {
    await this.accountOptions();
    await this.page.getByRole('button', { name: msg('acc.manage', undefined, lang) }).click();
    await expect(this.accounts).toBeVisible();
  }

  /** Bereich MT5-Konten im Einstellungsfenster */
  get accounts(): Locator {
    return this.page.getByTestId('settings-accounts');
  }

  accountRow(accountId: string): Locator {
    return this.page.getByTestId(`account-row-${accountId}`);
  }

  /** Nur unter `sm`: das ⋯-Menü der Steuerleiste (Symbol hinzufügen, Prüfintervall, Kennzahlen anheften). */
  async openAccountMenu(lang: Lang = this.lang) {
    const trigger = this.page.getByRole('button', { name: msg('account.action.menu', undefined, lang) });
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  }

  /** Setup-Karte (eine Zone) in Anzeigereihenfolge: Symbol für Symbol, darin die Setups. */
  zone(index = 0): Locator {
    return this.page.getByTestId('zone-card').nth(index);
  }

  /** Öffnet das Symbol-Log-Panel über das ⋯-Menü der Setup-Karte `zoneIndex` (LOG-07). */
  async openSymbolLogs(zoneIndex = 0, lang: Lang = this.lang) {
    await this.zone(zoneIndex).getByRole('button', { name: msg('zone.header.menu', undefined, lang) }).click();
    await this.zone(zoneIndex).getByRole('button', { name: msg('zone.logs.toggle', undefined, lang) }).click();
  }

  /** Symbolkarte in Anzeigereihenfolge (ZON-20). */
  symbolCard(index = 0): Locator {
    return this.page.getByTestId('symbol-card').nth(index);
  }

  /** Symbolkarte, in der die Setup-Karte `zoneIndex` steht. */
  symbolOf(zoneIndex = 0): Locator {
    return this.zone(zoneIndex).locator('xpath=ancestor::*[@data-testid="symbol-card"][1]');
  }

  /** Symbolfeld im Kopf der Symbolkarte der Setup-Karte `zoneIndex`; es gilt für alle Setups des Symbols. */
  symbolInput(zoneIndex = 0): Locator {
    return this.symbolOf(zoneIndex).getByPlaceholder(msg('zone.symbol.placeholder', undefined, this.lang));
  }

  /**
   * Eingabefeld einer Zone über seine Beschriftung. InputField umschließt das Feld mit <label>;
   * getByLabel passt bei <select> nicht, weil der Label-Text dort auch die Optionen enthält.
   */
  zoneField(label: string, index = 0): Locator {
    return this.zone(index)
      .locator('label')
      .filter({ has: this.page.getByText(label, { exact: true }) })
      .locator('input, select')
      .first();
  }

  /**
   * Führt `action` aus und beantwortet den Browser-Dialog (alert/confirm), den sie öffnet.
   * Der Handler wird vorher registriert: ein synchrones alert() im Klick-Handler blockiert
   * sonst den Klick selbst.
   */
  async withDialog(action: () => Promise<void>, answer: 'accept' | 'dismiss' = 'dismiss'): Promise<string> {
    let message: string | null = null;
    this.page.once('dialog', (dialog) => {
      message = dialog.message();
      void (answer === 'accept' ? dialog.accept() : dialog.dismiss());
    });
    await action();
    await expect.poll(() => message, { message: 'Browser-Dialog erwartet' }).not.toBeNull();
    return message!;
  }

  zoneSwitch(label: string, index = 0): Locator {
    return this.zone(index).locator('label', { hasText: label }).getByRole('switch');
  }

  get saveAll(): Locator {
    const labels = [msg('saveBar.saveAll', undefined, this.lang), msg('common.saved', undefined, this.lang), msg('common.saving', undefined, this.lang)];
    return this.page.getByRole('button', { name: new RegExp(labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')) });
  }

  /** „Tüm Ayarları Kaydet“ klicken und warten, bis der Kopf-Button „Kaydedildi“ zeigt. */
  async saveAllSettings() {
    await this.page.getByRole('button', { name: msg('saveBar.saveAll', undefined, this.lang) }).click();
    await expect(this.saveAll).toHaveText(msg('common.saved', undefined, this.lang));
  }

  get logOutput(): Locator {
    return this.page.getByTestId('log-output');
  }

  get botStatus(): Locator {
    return this.page.getByTestId('bot-status');
  }

  /** Log-Polling sofort auslösen (statt 10 s zu warten). */
  async refreshLogs() {
    await this.page.getByRole('button', { name: msg('logs.refresh', undefined, this.lang) }).click();
  }
}
