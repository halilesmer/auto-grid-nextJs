/**
 * Telegram-Registerkarte: eingeladene Empfänger (FRM-96, Plan 1229-A3 Schritt 3, Entwurf 1229-A3).
 */
import type { Page } from '@playwright/test';
import { msg } from '../fixtures/i18n';
import { DEMO_ID, expect, test, type MockWorker } from '../fixtures/test';

const TAG = { tag: '@FRM-96' };
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const SINCE = at('2026-12-29T12:00:00Z');
const person = (id: number, name: string, state: 'active' | 'paused' | 'unreachable' | 'left') => ({ id, name, state, since: SINCE, updated_at: SINCE });

async function openTab(page: Page) {
  await page.getByTestId('settings-open').click();
  await expect(page.getByTestId('settings-dialog')).toBeVisible();
  await page.getByTestId('settings-nav-notifications').click();
  await page.getByTestId('settings-tab-telegram').click();
  await expect(page.getByTestId('row-telegram-guests')).toBeVisible();
}

function linked(worker: MockWorker) {
  worker.telegram.configured = true;
  worker.telegram.linked = true;
}

const posts = (worker: MockWorker, path: string) => worker.callsTo('POST', path);

test.describe('FRM-96 Telegram: eingeladene Empfänger', () => {
  test('Leere Liste; die erste Einladung fragt zuerst den Namen; Adresse, QR, Restzeit; Annehmen führt zur Liste zurück', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guests-empty')).toHaveText(msg('sdlg.tg.g.empty'));
    await expect(page.getByTestId('telegram-guests-count')).toHaveCount(0);

    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-guest-name-step')).toBeVisible();
    await expect(page.getByTestId('telegram-guest-create')).toBeDisabled();
    expect(posts(worker, '/api/me/telegram/invites')).toHaveLength(0);
    await page.getByTestId('telegram-guest-name').fill('  Örnek Ad  ');
    await page.getByTestId('telegram-guest-create').click();

    await expect(page.getByTestId('telegram-invite-url')).toContainText('t.me/ornek_bot?start=inv-ornek-1');
    await expect(page.getByTestId('telegram-qr')).toBeVisible();
    await expect(page.getByTestId('telegram-guest-name')).toHaveValue('Örnek Ad');
    await expect(page.getByTestId('telegram-invite-countdown')).toContainText(msg('sdlg.tg.g.time.hm', { h: 24, m: 0 }));
    // die Adresse steht nirgends im Speicher des Browsers und nicht in der Seitenadresse
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).not.toContain('inv-ornek');
    await page.getByTestId('telegram-invite-copy').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.g.copy.hint'));

    // der Name lässt sich ändern, die Adresse bleibt
    await page.getByTestId('telegram-guest-name').fill('Yeni Ad');
    await page.getByTestId('telegram-guest-name').press('Enter');
    await expect(page.getByTestId('telegram-guest-name-saved')).toBeVisible();
    expect(worker.telegram.senderName).toBe('Yeni Ad');
    await expect(page.getByTestId('telegram-invite-url')).toContainText('inv-ornek-1');

    worker.acceptInvite('Ayşe K.');
    await expect(page.getByTestId('telegram-guests-list')).toContainText('Ayşe K.', { timeout: 15_000 });
    await expect(page.getByTestId('telegram-invite')).toHaveCount(0);
    await expect(page.getByTestId('telegram-guests-count')).toHaveText(msg('sdlg.tg.g.count', { used: 1, limit: 10 }));
    // ohne offene Einladung wird nicht weiter gefragt
    const asked = worker.callsTo('GET', '/api/me/telegram/recipients').length;
    await page.waitForTimeout(6000);
    expect(worker.callsTo('GET', '/api/me/telegram/recipients')).toHaveLength(asked);
  });

  test('„Kapat“ schließt das Feld; die Einladung bleibt als wartende Zeile und lässt sich abbrechen; nach Neuladen ebenso', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-invite-url')).toBeVisible();
    await page.getByTestId('telegram-invite-close').click();
    await expect(page.getByTestId('telegram-invite')).toHaveCount(0);
    await expect(page.getByTestId('telegram-pending-1')).toContainText(msg('sdlg.tg.g.pending'));
    await expect(page.getByTestId('settings-telegram')).not.toContainText('inv-ornek');
    await page.reload();
    await openTab(page);
    await expect(page.getByTestId('telegram-pending-1')).toBeVisible();
    await page.getByTestId('telegram-pending-cancel-1').click();
    await expect(page.getByTestId('telegram-guests-empty')).toBeVisible();
    expect(worker.telegram.invites).toHaveLength(0);
  });

  test('Abgelaufene Einladung: QR blass, „Tekrar davet et“ erneuert sie ohne Rückfrage', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    worker.telegram.inviteTtlSec = 3;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-invite')).toHaveAttribute('data-expired', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('telegram-invite-countdown')).toHaveText(msg('sdlg.tg.g.expired'));
    await expect(page.getByTestId('telegram-qr')).toHaveAttribute('data-dim', 'true');
    await expect(page.getByTestId('telegram-invite-copy')).toBeDisabled();
    worker.telegram.inviteTtlSec = 86400;
    await page.getByTestId('telegram-invite-new').click();
    await expect(page.getByTestId('telegram-invite-url')).toContainText('inv-ornek-1-1');
    await expect(page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.g.again.title') })).toHaveCount(0);
    await expect(page.getByTestId('telegram-invite')).not.toHaveAttribute('data-expired', 'true');
    await page.getByTestId('telegram-invite-cancel').click();
    await expect(page.getByTestId('telegram-guests-empty')).toBeVisible();
  });

  test('Vier Zustände und eine wartende Einladung; Pausieren und Fortsetzen; Fehler stellt den Schalter zurück', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    const soon = Math.floor(Date.now() / 1000) + 3600 * 23;
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active'), person(2, '', 'paused'), person(3, 'Deniz A.', 'unreachable'), person(4, 'Elif', 'left')];
    worker.telegram.invites = [{ id: 9, created_at: soon - 86400, expires_at: soon }];
    worker.telegram.seq = 20;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    const date = '29.12.2026';
    await expect(page.getByTestId('telegram-guest-1')).toContainText(msg('sdlg.tg.g.state.active', { date }));
    await expect(page.getByTestId('telegram-guest-2')).toContainText(msg('sdlg.tg.g.noName'));
    await expect(page.getByTestId('telegram-guest-2')).toContainText(msg('sdlg.tg.g.state.paused'));
    await expect(page.getByTestId('telegram-guest-3')).toContainText(msg('sdlg.tg.g.state.unreachable'));
    await expect(page.getByTestId('telegram-guest-4')).toContainText(msg('sdlg.tg.g.state.left', { date }));
    await expect(page.getByTestId('telegram-pending-9')).toContainText(msg('sdlg.tg.g.time.hm', { h: 23, m: 0 }));
    await expect(page.getByTestId('telegram-guests-count')).toHaveText(msg('sdlg.tg.g.count', { used: 4, limit: 10 }));
    await expect(page.getByTestId('telegram-guest-3').getByRole('switch')).toHaveCount(0);

    const sw = page.getByTestId('telegram-guest-1').getByRole('switch');
    await sw.hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.g.switch.hint'));
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('telegram-guest-1')).toHaveAttribute('data-state', 'paused');
    await sw.click();
    await expect(page.getByTestId('telegram-guest-1')).toHaveAttribute('data-state', 'active');

    worker.overrides.set('POST /api/me/telegram/recipients/1/pause', { status: 500, body: { detail: 'boom' } });
    await sw.click();
    await expect(page.getByText(`${msg('sdlg.tg.g.error.switch')} ${msg('error.http', { status: 500 })}`)).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'true');

    // „Listeden sil“ ohne Rückfrage
    await page.getByTestId('telegram-guest-delete-3').click();
    await expect(page.getByTestId('telegram-guest-3')).toHaveCount(0);
    // 404: anderswo gelöscht: Meldung und neu gelesene Liste
    worker.telegram.persons = worker.telegram.persons.filter((p) => p.id !== 4);
    await page.getByTestId('telegram-guest-delete-4').click();
    await expect(page.getByText(msg('sdlg.tg.g.error.gone'))).toBeVisible();
    await expect(page.getByTestId('telegram-guest-4')).toHaveCount(0);
  });

  test('„Çıkar“ fragt nach; „Vazgeç“ lässt die Person', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active')];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await page.getByTestId('telegram-guest-remove-1').click();
    const confirm = page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.g.remove.title', { name: 'Ayşe K.' }) });
    await expect(confirm).toContainText(msg('sdlg.tg.g.remove.text'));
    await confirm.getByRole('button', { name: msg('common.cancel') }).click();
    await expect(page.getByTestId('telegram-guest-1')).toBeVisible();
    await page.getByTestId('telegram-guest-remove-1').click();
    await confirm.getByRole('button', { name: msg('sdlg.tg.g.remove') }).click();
    await expect(page.getByTestId('telegram-guests-empty')).toBeVisible();
  });

  test('Volle Liste: Einladen gesperrt, der Grund steht da; die Grenze kommt vom Worker', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.limit = 2;
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active'), person(2, 'Deniz A.', 'unreachable'), person(3, 'Elif', 'left')];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-invite-open')).toBeDisabled();
    await expect(page.getByTestId('telegram-guests-full')).toHaveText(msg('sdlg.tg.g.full'));
    await expect(page.getByTestId('telegram-guests-count')).toHaveText(msg('sdlg.tg.g.count', { used: 2, limit: 2 }));
  });

  test('Ohne eigene Verbindung: Einladen gesperrt, die Liste bleibt', TAG, async ({ page, worker, dashboard }) => {
    worker.telegram.configured = true;
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active')];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guests-locked')).toHaveText(msg('sdlg.tg.g.locked'));
    await expect(page.getByTestId('telegram-invite-open')).toHaveCount(0);
    await expect(page.getByTestId('telegram-guest-1')).toBeVisible();
  });

  test('„Bağlantıyı kaldır“ nennt die Zahl der Empfänger; ohne Empfänger der bisherige Text', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active'), person(2, 'Cem', 'paused')];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guest-1')).toBeVisible();
    await page.getByTestId('telegram-unlink').click();
    const confirm = page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.unlink.title') });
    await expect(confirm).toContainText(msg('sdlg.tg.unlink.textGuests', { count: 1 }));
    await confirm.getByRole('button', { name: msg('common.cancel') }).click();
    worker.telegram.persons = [person(2, 'Cem', 'paused')];
    await page.getByTestId('telegram-unlink').click();
    await expect(confirm).toContainText(msg('sdlg.tg.unlink.text'));
  });

  test('Älterer Worker ohne diese Wege: Hinweis, der Rest der Registerkarte bleibt', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.guests = false;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guests-unsupported')).toBeVisible();
    await expect(page.getByTestId('telegram-invite-open')).toHaveCount(0);
    await page.getByTestId('telegram-test').click();
    await expect(page.getByTestId('telegram-test-sent')).toBeVisible();
  });

  test('Liste nicht lesbar: „Tekrar dene“; Einladen mit Fehler 409 und 503 meldet verständlich', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    worker.overrides.set('GET /api/me/telegram/recipients', { status: 500, body: { detail: 'boom' } });
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guests-failed')).toBeVisible();
    worker.overrides.delete('GET /api/me/telegram/recipients');
    await page.getByTestId('telegram-guests-retry').click();
    await expect(page.getByTestId('telegram-guests-empty')).toBeVisible();
    worker.overrides.set('POST /api/me/telegram/invites', { status: 409, body: { detail: 'recipient limit reached' } });
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByText(msg('sdlg.tg.g.error.limit'))).toBeVisible();
    worker.overrides.set('POST /api/me/telegram/invites', { status: 503, body: { detail: 'telegram bot is not reachable' } });
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByText(msg('sdlg.tg.g.error.bot'))).toBeVisible();
  });

  test('Fällt das Lesen nach dem Einladen aus, wird trotzdem weiter gefragt und die Annahme erkannt', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    await dashboard.open(DEMO_ID);
    await openTab(page);
    worker.overrides.set('GET /api/me/telegram/recipients', { status: 500, body: { detail: 'boom' } });
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-invite-url')).toBeVisible();
    worker.overrides.delete('GET /api/me/telegram/recipients');
    worker.acceptInvite('Ayşe K.');
    await expect(page.getByTestId('telegram-guests-list')).toContainText('Ayşe K.', { timeout: 15_000 });
  });

  test('Gelingt Pausieren oder Entfernen, aber das Lesen danach nicht, zeigt die Liste trotzdem den neuen Stand; kein doppeltes Löschen', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.persons = [person(1, 'Ayşe K.', 'active'), person(2, 'Elif', 'left')];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-guest-1')).toBeVisible();
    worker.overrides.set('GET /api/me/telegram/recipients', { status: 500, body: { detail: 'boom' } });
    const sw = page.getByTestId('telegram-guest-1').getByRole('switch');
    await sw.click();
    await expect(page.getByTestId('telegram-guest-1')).toHaveAttribute('data-state', 'paused');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('telegram-guest-delete-2').dblclick();
    await expect(page.getByTestId('telegram-guest-2')).toHaveCount(0);
    expect(worker.callsTo('DELETE', '/api/me/telegram/recipients/2')).toHaveLength(1);
  });

  test('„Daveti gör“ zeigt nach Schließen und Neuladen denselben Link und QR-Code; die Notiz steht in der Zeile (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-1');
    const qr = await page.getByTestId('telegram-qr').locator('path').getAttribute('d');
    await page.getByTestId('telegram-invite-label').fill(' Ayşe ');
    await page.getByTestId('telegram-invite-label').press('Enter');
    await expect.poll(() => worker.telegram.invites[0].label).toBe('Ayşe');
    await page.getByTestId('telegram-invite-close').click();
    await expect(page.getByTestId('telegram-pending-1')).toContainText(msg('sdlg.tg.g.pending.for', { name: 'Ayşe' }));
    await page.reload();
    await openTab(page);
    const row = page.getByTestId('telegram-pending-1');
    await expect(row.getByTestId('telegram-pending-cancel-1')).toHaveText(msg('sdlg.tg.g.cancel'));
    await page.getByTestId('telegram-pending-view-1').hover();
    await expect(page.getByRole('tooltip')).toContainText(msg('sdlg.tg.g.view.hint'));
    await page.getByTestId('telegram-pending-view-1').click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-1');
    expect(await page.getByTestId('telegram-qr').locator('path').getAttribute('d')).toBe(qr);
    await expect(page.getByTestId('telegram-invite-label')).toHaveValue('Ayşe');
    expect(posts(worker, '/api/me/telegram/invites')).toHaveLength(1);
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).not.toContain('inv-ornek');
    worker.acceptInvite('Ayşe K.');
    await expect(page.getByTestId('telegram-guests-list')).toContainText('Ayşe K.', { timeout: 15_000 });
  });

  test('„Tekrar davet et“ fragt nach und ersetzt den Link in derselben Zeile; ein anderes Gerät ersetzt den gezeigten Link (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    const now = Math.floor(Date.now() / 1000);
    worker.telegram.invites = [{ id: 5, created_at: now - 80000, expires_at: now + 6400 }];
    worker.telegram.seq = 9;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    const confirm = page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.g.again.title') });
    await page.getByTestId('telegram-pending-again-5').click();
    await expect(confirm).toContainText(msg('sdlg.tg.g.again.text'));
    await confirm.getByRole('button', { name: msg('common.cancel') }).click();
    expect(posts(worker, '/api/me/telegram/invites/5/renew')).toHaveLength(0);
    await page.getByTestId('telegram-pending-again-5').click();
    await confirm.getByRole('button', { name: msg('sdlg.tg.g.again') }).dblclick();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-1');
    expect(posts(worker, '/api/me/telegram/invites/5/renew')).toHaveLength(1);
    await expect(page.getByTestId('telegram-invite-countdown')).toContainText(msg('sdlg.tg.g.time.hm', { h: 24, m: 0 }));
    await expect(confirm).toHaveCount(0);
    expect(worker.telegram.invites).toHaveLength(1);
    // anderes Gerät
    Object.assign(worker.telegram.invites[0], { created_at: worker.telegram.invites[0].created_at + 60, expires_at: worker.telegram.invites[0].expires_at + 60, rev: 2 });
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-2', { timeout: 15_000 });
    await page.getByTestId('telegram-invite-renew').click();
    await confirm.getByRole('button', { name: msg('sdlg.tg.g.again') }).click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-3');
  });

  test('Abgelaufene Einladung bleibt ohne Platz in der Liste; Ausgetretene und Nicht-Erreichbare lassen sich erneut einladen (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    const now = Math.floor(Date.now() / 1000);
    worker.telegram.persons = [person(1, 'Elif', 'left'), person(2, 'Deniz A.', 'unreachable'), person(3, 'Cem', 'active')];
    worker.telegram.invites = [
      { id: 5, created_at: now - 90000, expires_at: now - 3600, label: 'Ayşe' },
      { id: 6, created_at: now - 90000, expires_at: now - 3600 },
    ];
    worker.telegram.seq = 20;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-expired-5')).toContainText(msg('sdlg.tg.g.expired.state'));
    await expect(page.getByTestId('telegram-guests-count')).toHaveText(msg('sdlg.tg.g.count', { used: 2, limit: 10 }));
    await expect(page.getByTestId('telegram-guest-again-3')).toHaveCount(0);
    await page.getByTestId('telegram-expired-delete-6').click();
    await expect(page.getByTestId('telegram-expired-6')).toHaveCount(0);
    await page.getByTestId('telegram-expired-again-5').click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-1');
    await expect(page.getByTestId('telegram-invite-label')).toHaveValue('Ayşe');
    await page.getByTestId('telegram-invite-close').click();
    await expect(page.getByTestId('telegram-pending-5')).toBeVisible();
    await page.getByTestId('telegram-guest-again-1').click();
    await expect(page.getByTestId('telegram-invite-label')).toHaveValue('Elif');
    await page.getByTestId('telegram-invite-close').click();
    await expect(page.getByTestId('telegram-guest-again-2')).toBeEnabled();
    worker.telegram.limit = 4;
    await expect(page.getByTestId('telegram-guest-again-2')).toBeDisabled({ timeout: 15_000 });
    await expect(page.getByTestId('telegram-pending-again-5')).toBeEnabled();
  });

  test('Einladung der Vorgängerversion: nur „Tekrar davet et“; älterer Worker und fehlende eigene Verbindung: keine neuen Knöpfe (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    const now = Math.floor(Date.now() / 1000);
    worker.telegram.invites = [{ id: 5, created_at: now, expires_at: now + 86400, viewable: false }];
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-pending-again-5')).toBeVisible();
    await expect(page.getByTestId('telegram-pending-view-5')).toHaveCount(0);
    worker.telegram.inviteAgain = false;
    await expect(page.getByTestId('telegram-pending-again-5')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('telegram-pending-cancel-5')).toBeVisible();
    await page.getByTestId('telegram-invite-open').click();
    await expect(page.getByTestId('telegram-invite-url')).toBeVisible();
    await expect(page.getByTestId('telegram-invite-label')).toHaveCount(0);
    await expect(page.getByTestId('telegram-invite')).toContainText(msg('sdlg.tg.g.scan.once'));
    await expect(page.getByTestId('telegram-invite-renew')).toHaveCount(0);
    worker.telegram.inviteAgain = true;
    worker.telegram.linked = false;
    await page.reload();
    await openTab(page);
    await expect(page.getByTestId('telegram-pending-5')).toBeVisible();
    await expect(page.getByTestId('telegram-pending-again-5')).toHaveCount(0);
  });

  test('Ist die Einladung beim Ansehen schon angenommen, meldet die Seite es und liest die Liste neu (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    const now = Math.floor(Date.now() / 1000);
    worker.telegram.invites = [{ id: 5, created_at: now, expires_at: now + 86400 }];
    worker.telegram.seq = 9;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-pending-view-5')).toBeVisible();
    worker.overrides.set('GET /api/me/telegram/invites/5/link', { status: 404, body: { detail: 'invitation not found' } });
    worker.acceptInvite('Ayşe K.');
    await page.getByTestId('telegram-pending-view-5').click();
    await expect(page.getByText(msg('sdlg.tg.g.error.gone'))).toBeVisible();
    await expect(page.getByTestId('telegram-guests-list')).toContainText('Ayşe K.');
    await expect(page.getByTestId('telegram-invite')).toHaveCount(0);
  });

  test('Hat ein anderes Gerät eine abgelaufene Einladung schon erneuert, fragt „Tekrar davet et“ nach; eine frische Notiz überlebt das Erneuern (1230-A1)', TAG, async ({ page, worker, dashboard }) => {
    linked(worker);
    worker.telegram.senderName = 'Örnek Ad';
    const now = Math.floor(Date.now() / 1000);
    worker.telegram.invites = [{ id: 5, created_at: now - 90000, expires_at: now - 3600 }];
    worker.telegram.seq = 9;
    await dashboard.open(DEMO_ID);
    await openTab(page);
    await expect(page.getByTestId('telegram-expired-5')).toBeVisible();
    Object.assign(worker.telegram.invites[0], { created_at: now, expires_at: now + 86400, rev: 1 });
    await page.getByTestId('telegram-expired-again-5').click();
    const confirm = page.getByRole('dialog').filter({ hasText: msg('sdlg.tg.g.again.title') });
    await expect(confirm).toBeVisible();
    expect(posts(worker, '/api/me/telegram/invites/5/renew')).toHaveLength(0);
    await confirm.getByRole('button', { name: msg('common.cancel') }).click();
    await page.getByTestId('telegram-pending-view-5').click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-1');
    await page.getByTestId('telegram-invite-label').fill('Ayşe');
    await page.getByTestId('telegram-invite-renew').click();
    await confirm.getByRole('button', { name: msg('sdlg.tg.g.again') }).click();
    await expect(page.getByTestId('telegram-invite-url')).toHaveText('t.me/ornek_bot?start=inv-ornek-5-2');
    await expect(page.getByTestId('telegram-invite-label')).toHaveValue('Ayşe');
  });
});
