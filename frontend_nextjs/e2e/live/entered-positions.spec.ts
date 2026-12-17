/**
 * Live, nur lesend (FRM-79): GET /me/positions liest die von Hand eröffneten Positionen und Orders des Testkontos in einem Leserprozess.
 * Der Test öffnet, ändert und schließt nichts und schreibt keine Bindung. Die Antwort nennt den Kontonamen, nie Login oder Server.
 * Ob die Position ein von Hand eröffneter Handel ist (Robot-Magic fehlt), prüft der Mensch im MT5-Terminal; der Livestrom darf dabei das Konto nicht wechseln.
 */
import { expect, test } from './live';

interface PositionsReply {
  accounts: Array<{ account_id: string; name: string; ok: boolean; error: string | null; currency: string; positions: unknown[]; orders: unknown[]; closed: unknown[] }>;
  links: unknown[];
}

test('Positionen: das Testkonto antwortet mit Namen, ohne Login und Server', { tag: '@FRM-79' }, async ({ api, account }) => {
  const { status, body } = await api.fetch<PositionsReply>('/me/positions');
  expect(status, JSON.stringify(body)).toBe(200);
  const row = body.accounts.find((a) => a.account_id === account.id);
  test.skip(!row, 'Testkonto gehört dem Schlüssel nicht (Admin: nur Konten ohne Besitzer)');
  expect(row!.ok, `MT5 lesbar (error: ${row!.error})`).toBe(true);
  expect(Object.keys(row!).sort()).toEqual(['account_id', 'closed', 'currency', 'error', 'name', 'ok', 'orders', 'positions']);
  const text = JSON.stringify(body).toLowerCase();
  expect(text).not.toContain('login');
  expect(text).not.toContain('password');
  expect(text).not.toContain('"server"');
  test.info().annotations.push({ type: 'positions', description: `${row!.positions.length} Position(en), ${row!.orders.length} Order(s), ${row!.closed.length} geschlossen seit der ersten Lesung` });
});
