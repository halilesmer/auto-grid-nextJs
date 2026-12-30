/**
 * Gemockter FastAPI-Worker für die Oberflächentests.
 *
 * Fängt im Browser alle Anfragen an MOCK_API ab (REST über page.route, /ws/stream über
 * page.routeWebSocket) und antwortet wie worker_python/src/api/*: gleiche Pfade, gleiche
 * Antwortformen, gleiche Fehlercodes (401 ohne API-Schlüssel, 409 bei doppeltem Konto …).
 * Der Zustand liegt in `state` und kann pro Test verändert werden.
 */
import { createHash } from 'node:crypto';
import { spreadGuardError } from '../../src/lib/spreadGuardSettings';
import { stepFieldsUsed } from '../../src/lib/backtest/engine/config';
import { MAX_PREF_BYTES, prefBytes } from '../../src/lib/chart-workspace/chartPrefs';
import { defaultZone } from '../../src/utils/zoneHelpers';
import { parsePresetData, type BacktestPreset } from '../../src/lib/backtest/presets';
import type { Page, Route, WebSocketRoute } from '@playwright/test';
import type { LiveData, Metrics } from '../../src/store/types';
import { defaultState, groupZones, type CsvImportRow, type MockState, type MockUser, type StoredAccount } from './data';
import { E2E_API_KEY, E2E_USER_KEY, MOCK_API } from './env';
import { handleEnteredPositions, handleEnteredTrades } from './entered-trades-mock';
import { handleFormationHistory } from './formation-history-mock';
import { LOAD_DAYS } from '../../src/lib/formation/requests';

type Json = Record<string, unknown>;

export interface WorkerCall {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Json | null;
}

interface Reply {
  status: number;
  body: unknown;
  /** Antwort erst nach so vielen Millisekunden */
  delayMs?: number;
  /** Zusätzliche Antwort-Header */
  headers?: Record<string, string>;
}

/** Datei im Medienspeicher (Spiegel von worker_python/src/utils/account_media.py). */
export interface MockMedia {
  id: string;
  name: string;
  kind: 'image' | 'pdf' | 'note';
  mime: string;
  size: number;
  created_at: string;
  bytes: Buffer;
}

const MEDIA_MAX = { image: 10 * 1024 * 1024, pdf: 10 * 1024 * 1024, note: 1024 * 1024 };
const MEDIA_LIMIT = 3;

/** Wie account_media.classify: der Typ kommt aus den ersten Bytes (PDF, PNG, JPEG, WebP) oder aus .txt/.md mit gültigem UTF-8. */
function classifyMedia(name: string, bytes: Buffer): { kind: MockMedia['kind']; mime: string } | null {
  const head = bytes.subarray(0, 12);
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return { kind: 'pdf', mime: 'application/pdf' };
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', mime: 'image/png' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (/\.(txt|md)$/i.test(name) && !bytes.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { kind: 'note', mime: name.toLowerCase().endsWith('.md') ? 'text/markdown' : 'text/plain' };
    } catch {
      return null;
    }
  }
  return null;
}

/** Wer die Anfrage stellt: Admin (E2E_API_KEY) oder ein Benutzer mit persönlichem Schlüssel. */
interface Principal {
  role: 'admin' | 'user';
  id: string;
  name: string;
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
};

/** Wie system.terminal_name (SYS-04): Benutzer sehen statt des Pfads den Ordner des Terminals. */
function terminalName(path: string): string {
  const suffix = new Map([['c:/program files', ''], ['c:/program files (x86)', ' (x86)'], ['c:', ' (C:)']]);
  const parts = path.trim().split('/');
  const folder = parts.at(-2);
  const end = suffix.get(parts.slice(0, -2).join('/').toLowerCase());
  if (!path.trim()) return '';
  return folder && end !== undefined ? folder + end : 'MT5 #00000000';
}

/** Wie accounts._shown_account: Passwort nie herausgeben, nur ob eines gespeichert ist; den Terminalpfad nur dem Admin. */
function publicAccount(account: StoredAccount, admin: boolean) {
  const copy: StoredAccount = { ...account };
  delete copy.password;
  if (!admin) copy.mt5_path = terminalName(String(account.mt5_path ?? ''));
  return { ...copy, has_password: Boolean(account.password) };
}

/** Wie src/utils/zone_magic.py (ENG-27): feste Magic je Zone, nur der Worker vergibt sie, nie doppelt. */
function assignZoneMagics(previous: Json, merged: Json): Json {
  const BASE = 200000;
  const oldZones = (previous.ZONES as Json[] | undefined) ?? [];
  // Schlüssel wie _zone_key: id, sonst (sehr alte Datei) der Listenplatz; bei doppelter id gilt die erste
  const keyOf = (z: Json, i: number) => (z.id ? `id:${String(z.id)}` : `idx:${i}`);
  const known = new Map<string, number>();
  oldZones.forEach((z, i) => {
    const m = Number(z.magic);
    if (!known.has(keyOf(z, i))) {
      known.set(keyOf(z, i), Number.isInteger(m) && m > BASE && m < BASE + 1000 ? m : BASE + i + 1);
    }
  });
  let highest = Math.max(BASE, Number(previous.ZONE_MAGIC_MAX) || BASE, ...Array.from(known.values()));
  const taken = new Set<number>();
  const zones = ((merged.ZONES as Json[] | undefined) ?? []).map((z) => ({ ...z }));
  const pending: Json[] = [];
  for (const [i, z] of zones.entries()) {
    const m = known.get(keyOf(z, i));
    if (m !== undefined && !taken.has(m)) {
      z.magic = m;
      taken.add(m);
    } else pending.push(z);
  }
  for (const z of pending) {
    highest += 1;
    z.magic = highest;
    taken.add(highest);
  }
  const result: Json = { ...merged };
  if (merged.ZONES !== undefined) result.ZONES = zones;
  if (highest > BASE) result.ZONE_MAGIC_MAX = highest;
  else delete result.ZONE_MAGIC_MAX;
  return result;
}

/** Wie settings._drop_fractal_setup_fields (ENG-29): Felder der entfernten Fraktal-Zusatz-Setups fallen beim Speichern weg. */
function dropFractalSetupFields(merged: Json): Json {
  if (!Array.isArray(merged.ZONES)) return merged;
  const zones = (merged.ZONES as Json[]).map((z) => {
    const zone: Json = { ...z };
    delete zone.fractal_setups;
    delete zone.fractal_setup_seq;
    delete zone.fractal_kept_sids;
    return zone;
  });
  return { ...merged, ZONES: zones };
}

/** Wie symbol_setups.flatten_symbols (ZON-19): Symbol → Setups als flache Zonenliste, `index` aus dem GET fällt weg. */
function flattenSymbols(symbols: unknown): Json[] {
  if (!Array.isArray(symbols)) return [];
  return (symbols as Json[]).flatMap((group) =>
    ((group.setups as Json[] | undefined) ?? []).map((setup) => {
      const zone: Json = { ...setup, symbol: group.symbol ?? '' };
      delete zone.index;
      return zone;
    }),
  );
}

/** Wie symbol_setups.settings_zones: ZONES (alte Datei) gilt vor SYMBOLS. */
function settingsZones(settings: Json): Json[] {
  if ('ZONES' in settings) return (settings.ZONES as Json[] | undefined) ?? [];
  return flattenSymbols(settings.SYMBOLS);
}

/**
 * Wie zone_magic.remap_ui_states: sortiert die Zonenbefehle (Schlüssel = Engine-Platz) auf die neue
 * Reihenfolge um; eine gelöschte Zone fällt weg. Der Worker paart alte und neue Plätze über die Magic,
 * hier über die id (im Mock trägt jede Zone eine eindeutige id).
 */
function remapUiStates(states: Record<string, string>, oldZones: Json[], newZones: Json[]): Record<string, string> {
  const oldIds = oldZones.map((z) => String(z.id));
  const newIds = newZones.map((z) => String(z.id));
  if (oldIds.length === 0 || oldIds.join('|') === newIds.join('|')) return states;
  const remapped: Record<string, string> = {};
  for (const [key, value] of Object.entries(states)) {
    if (!/^\d+$/.test(key)) {
      remapped[key] = value;
      continue;
    }
    const newIdx = Number(key) < oldIds.length ? newIds.indexOf(oldIds[Number(key)]) : -1;
    if (newIdx >= 0) remapped[String(newIdx)] = value;
  }
  return remapped;
}

/** Wie symbol_setups.to_flat: Zonen als ZONES (Magic-Vergabe), ZONES gilt vor SYMBOLS. */
function toFlat(settings: Json): Json {
  const flat: Json = { ...settings };
  delete flat.SYMBOLS;
  if (!('ZONES' in settings) && 'SYMBOLS' in settings) flat.ZONES = flattenSymbols(settings.SYMBOLS);
  return flat;
}

/** Wie symbol_setups.to_grouped: gespeichert wird SYMBOLS. */
function toGrouped(settings: Json): Json {
  if (!('ZONES' in settings)) return settings;
  const grouped: Json = { ...settings };
  delete grouped.ZONES;
  grouped.SYMBOLS = groupZones(settings.ZONES as Json[]);
  return grouped;
}

/** Wie symbol_setups.for_client: GET liefert nur SYMBOLS, jedes Setup mit seinem Engine-Platz (index). */
function forClient(settings: Json): Json {
  if (!('ZONES' in settings) && !('SYMBOLS' in settings)) return settings;
  const client: Json = { ...settings };
  delete client.ZONES;
  client.SYMBOLS = groupZones(settingsZones(settings).map((zone, index): Json => ({ ...zone, index })));
  return client;
}

/** Wie settings._check_symbols (models.SymbolSettings: symbol str, setups list[dict]): kaputtes SYMBOLS ohne ZONES gibt 422. */
function symbolsInvalid(incoming: Json): boolean {
  if (!('SYMBOLS' in incoming) || 'ZONES' in incoming) return false;
  const symbols = incoming.SYMBOLS;
  const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
  return (
    !Array.isArray(symbols) ||
    symbols.some((g) => typeof g?.symbol !== 'string' || !Array.isArray(g?.setups) || !g.setups.every(isObject))
  );
}

/** Wie config.invalid_saved_steps: Schritte, die der Bot liest und die nicht größer als 0 sind. */
function invalidSavedSteps(zone: Json): Map<string, unknown> {
  const entryMode = zone.entry_mode === 'fractal' ? 'fractal' : 'grid';
  const orderType = String(zone.order_type ?? 'BUY').toUpperCase();
  const gridStep = 'grid_step' in zone ? zone.grid_step : 0.05;
  const raw = { grid_step: gridStep, sell_grid_step: 'sell_grid_step' in zone ? zone.sell_grid_step : gridStep };
  const invalid = new Map<string, unknown>();
  for (const field of stepFieldsUsed(entryMode, orderType, zone.sync_buy_sell !== false)) {
    const value = raw[field];
    if (typeof value === 'boolean' || !(Number(value) > 0 && Number.isFinite(Number(value)))) invalid.set(field, value);
  }
  return invalid;
}

/** Wie settings._check_steps (ENG-36): nur ein neuer oder geänderter ungültiger Schritt gibt 422. */
function stepError(previous: Json, incoming: Json): string | null {
  const stored = settingsZones(previous);
  const seen = new Map<string, number>();
  for (const zone of settingsZones(incoming)) {
    const symbol = String(zone.symbol ?? '').toUpperCase().trim();
    seen.set(symbol, (seen.get(symbol) ?? 0) + 1);
    const invalid = invalidSavedSteps(zone);
    if (invalid.size === 0) continue;
    const old =
      (zone.id ? stored.find((z) => z.id === zone.id) : undefined) ??
      (zone.magic != null ? stored.find((z) => z.magic === zone.magic) : undefined);
    const oldInvalid = old ? invalidSavedSteps(old) : new Map<string, unknown>();
    for (const [field, value] of invalid) {
      if (!oldInvalid.has(field) || oldInvalid.get(field) !== value) {
        return `${symbol || '?'}, setup ${seen.get(symbol)}: ${field} must be greater than 0`;
      }
    }
  }
  return null;
}

/** Wie settings._revision (SET-08): Inhalt, unabhängig von der Reihenfolge der Schlüssel. */
function revisionOf(settings: unknown): string {
  const ordered = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(ordered);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, ordered((value as Json)[k])]));
  };
  return createHash('sha256').update(JSON.stringify(ordered(settings ?? {}))).digest('hex').slice(0, 16);
}

/** Wie src/api/settings.py: alte verschachtelte Dateien/Nutzlasten ({settings: {settings: …}}) auspacken. */
function unwrapSettings(value: unknown): Json {
  let current = (value ?? {}) as Json;
  while (current && typeof current === 'object' && 'settings' in current && typeof current.settings === 'object') {
    current = current.settings as Json;
  }
  return current;
}

export class MockWorker {
  state: MockState = defaultState();
  private presets: (BacktestPreset & { owner: string })[] = [];
  /** BKT-14: gespeicherte Live-Vergleiche (Spiegel von worker_python/src/api/backtest_reports.py) */
  private reports: (Json & { id: string; owner: string })[] = [];
  /** Alle REST-Aufrufe in Reihenfolge (für Assertions auf Methode, Pfad, Query, Body). */
  readonly calls: WorkerCall[] = [];
  /** Aufrufe ohne gültigen X-API-Key; der Test-Fixture prüft, dass die Liste leer bleibt. */
  readonly unauthorized: string[] = [];
  /** Aufrufe, die dieser Mock nicht kennt (neuer Endpunkt → Mock erweitern). */
  readonly unhandled: string[] = [];
  /** Speichern mit der alten Form ZONES; die Oberfläche schickt seit ZON-19 Teil B nur SYMBOLS. */
  readonly zonesPayloads: string[] = [];
  /** NWS-01: Ereignisse von GET /news/events (Zeiten UTC, wie econ_calendar.py) */
  newsEvents: Json[] = [
    { id: 1, event_id: 10, event_code: 'cpi-mm', title: 'CPI m/m', titles: { de: 'Verbraucherpreise m/m', en: 'CPI m/m', tr: 'TÜFE a/a' }, country: 'US', currency: 'USD', importance: 'high', time: '2026-11-10T13:30:00Z', time_mode: 'datetime', sector: 'price', unit: 'percentage', multiplier: 'none', actual: null, forecast: 0.5, prev: 0.6, revised_prev: null, impact_type: 'none', forecast_direction: 'down' },
    { id: 3, event_id: 30, event_code: 'unemployment-rate', title: 'Unemployment Rate', titles: { de: 'Arbeitslosenquote', en: 'Unemployment Rate', tr: 'İşsizlik Oranı' }, country: 'DE', currency: 'EUR', importance: 'moderate', time: '2026-11-10T14:00:00Z', time_mode: 'datetime', sector: 'jobs', unit: 'percentage', multiplier: 'none', actual: null, forecast: 3.1, prev: 3.0, revised_prev: null, impact_type: 'none', forecast_direction: 'down' },
  ];
  newsStale = false;
  /** NWS-02: Spiegel von worker_python/src/api/ui_prefs.py (je Konto ein Objekt je Schlüssel) */
  readonly uiPrefs: Record<string, Record<string, Json>> = {};
  /** Konten, für die POST /me/prefs/import-account aufgerufen wurde (USR-11) */
  readonly importCalls: string[] = [];
  /** PUT /ui-prefs schlägt mit 500 fehl (Worker-Fehler) */
  uiPrefsFail = false;
  /** USR-09: Spiegel von worker_python/src/api/user_prefs.py (je Benutzer-ID ein Objekt je Schlüssel) */
  readonly userPrefs: Record<string, Record<string, Json>> = {};
  /** PUT /me/prefs schlägt mit 500 fehl (Worker-Fehler) */
  userPrefsFail = false;
  /** Verzögerung der Antwort auf PUT /me/prefs in ms (Zwischenzustand „Kaydediliyor…“ prüfen) */
  userPrefsDelayMs = 0;
  /** USR-13: Verzögerung der Antwort auf GET /me/prefs in ms (Ladezustand prüfen) */
  userPrefsGetDelayMs = 0;
  private userPrefsGetHold: Promise<void> | null = null;
  /**
   * GET /me/prefs antwortet erst nach dem Aufruf der zurückgegebenen Funktion. Für Prüfungen „bevor die Einstellungen da sind“: eine feste
   * Verzögerung ist auf einem vollen Runner schon vorbei, bevor die Prüfung läuft (FRM-65)
   */
  holdUserPrefs(): () => void {
    let release = () => {};
    this.userPrefsGetHold = new Promise((resolve) => { release = resolve; });
    return release;
  }
  /** Verzögerung (ms) der GET-Antworten der Aufzeichnung (/formation-history), 1207-A3.3 */
  formationHistoryGetDelayMs = 0;
  /** Verzögerung (ms) der POST-Antworten /formation-history/{Konto}/sync (BKT-37: Rückwärts-Scan sichtbar machen, Anhalten prüfen) */
  formationHistorySyncDelayMs = 0;
  /** Zahl der angenommenen sync-Anfragen je Konto (BKT-37) */
  formationHistorySyncs: { symbol: string; scanned_from: number; scanned_to: number; trades: number }[] = [];
  /** USR-13: so viele GET /me/prefs antworten noch mit 500 (Wiederholungen prüfen) */
  userPrefsGetFailures = 0;
  newsAvailable = true;
  /** Worker nicht erreichbar: REST-Anfragen scheitern mit Netzwerkfehler. */
  offline = false;
  /**
   * FRM-83: Spiegel von worker_python/src/api/telegram.py. `linked = true` setzen = der Benutzer hat im Bot auf Start gedrückt.
   * `entries`: Verlaufseinträge für GET /me/formation-alarm/entry/{id}; fehlt die Nummer, antwortet der Mock mit 404.
   */
  readonly telegram = {
    configured: false,
    linked: false,
    blocked: false,
    botUsername: 'ornek_bot',
    linkedAt: 1_797_000_000,
    codePending: false,
    /** erzeugte Bindungs-Codes in Reihenfolge; der letzte gilt */
    codes: [] as string[],
    tests: 0,
    entries: {} as Record<number, Json>,
    /**
     * FRM-95/96: Spiegel der Empfänger-Wege. `guests = false`: älterer Worker ohne diese Wege (404). `acceptInvite` = jemand hat im Bot auf Start gedrückt.
     * Zeiten in Unix-Sekunden.
     */
    guests: true,
    senderName: null as string | null,
    limit: 10,
    inviteTtlSec: 86400,
    persons: [] as { id: number; name: string; state: 'active' | 'paused' | 'unreachable' | 'left'; since: number; updated_at: number }[],
    /** `rev` zählt die Links einer Einladung; `viewable: false` = Einladung der Vorgängerversion */
    invites: [] as { id: number; created_at: number; expires_at: number; label?: string | null; viewable?: boolean; rev?: number }[],
    /** 1230-A1: ansehen, erneuern, Notiz, abgelaufene Liste. `false` = Worker davor */
    inviteAgain: true,
    seq: 0,
  };
  /** Die älteste offene Einladung wird angenommen (die Person drückt im Bot auf Start) */
  acceptInvite(name: string): void {
    const tg = this.telegram;
    tg.invites.shift();
    const at = Math.floor(Date.now() / 1000);
    tg.persons.push({ id: ++tg.seq, name, state: 'active', since: at, updated_at: at });
  }
  /**
   * FRM-84: Spiegel des Meldungsverlaufs im Worker (GET/DELETE /me/formation-alarm/history) und der WebSocket-Nachricht `formation_alarm`.
   * Der Zustand ist ein Objekt, das `linkDevice` zwischen zwei Mock-Workern teilt: zwei Browser („Geräte“) desselben Benutzers sehen denselben Verlauf.
   */
  alarm = { history: {} as Record<string, Json[]>, enabled: true, seq: 0, workers: new Set<MockWorker>() };
  /** Erzwungene Antwort je "METHODE /api/pfad" (z. B. Fehler 500 für /system/scan-mt5). */
  readonly overrides = new Map<string, Reply>();
  /** Alter Worker ohne SET-08: GET und POST kennen keine Version */
  withoutRevision = false;
  /** Anzahl Kerzen je Antwort von /market/{id}/rates, in Reihenfolge (der Chart darf nicht mehr zeigen). */
  readonly ratesDelivered: number[] = [];
  /** Abfragen von /market/{id}/rates (Query-Text), für BKT-19 */
  readonly tickSpreadRequests: string[] = [];
  /** BKT-23: Abfragen von /market/{id}/replay (Query-Text) und die Ticks je Minute, die der Mock liefert ([ms, Bid, Ask] in Preisen); ohne Eintrag fehlt die Minute wie bei einem Worker ohne Tick */
  readonly replayRequests: string[] = [];
  replayTicks: Record<number, [number, number, number][]> = {};
  /** Abfragetext jeder Antwort von /market/{id}/rates, in Reihenfolge (ANA-26: W1 und MN fragen D1) */
  readonly ratesQueries: string[] = [];
  /** Rohkörper der laufenden Anfrage (Chunk-Upload des CSV-Imports) */
  private rawBody = '';
  private rawBuffer: Buffer = Buffer.alloc(0);
  /** ACC-12/13: Medien je Konto (Spiegel von data/media/<Konto>/) */
  readonly media: Record<string, MockMedia[]> = {};
  private mediaSeq = 0;
  /** Verzögerung der Datei-Antwort (GET .../media/{id}) in ms, damit der Ladezustand sichtbar bleibt */
  mediaDownloadDelayMs = 0;
  /** URLs aller WebSocket-Verbindungen (inkl. Reconnects). */
  readonly wsUrls: string[] = [];
  /** true: neue Streams werden sofort wieder geschlossen (Worker/Tunnel nicht erreichbar) */
  wsRefuse = false;
  /** Offene Streams und ihr Konto aus ?account_id= (null: ohne Parameter → erstes Konto). */
  private sockets = new Map<WebSocketRoute, string | null>();

  async install(page: Page) {
    await page.route(`${MOCK_API}/**`, (route) => this.handle(route));
    await page.routeWebSocket(/\/ws\/stream/, (ws) => {
      this.wsUrls.push(ws.url());
      if (this.wsRefuse) {
        ws.close();
        return;
      }
      this.sockets.set(ws, new URL(ws.url()).searchParams.get('account_id'));
      ws.onClose(() => this.sockets.delete(ws));
      // Client sendet nichts; eingehende Nachrichten werden ignoriert
      ws.onMessage(() => {});
    });
  }

  // ------------------------------------------------------------------ Hilfen für Tests
  /** Legt einen Benutzer an (wie POST /users) und gibt seinen Schlüssel zurück. */
  addUser(name = 'Anna', id = 'u_anna', key = E2E_USER_KEY): MockUser {
    const user: MockUser = { id, name, key, created_at: '2026-09-30T10:00:00+00:00' };
    this.state.users.push(user);
    return user;
  }

  /** Setzt den Besitzer eines Kontos (wie der Admin im Konto-Formular). */
  setOwner(accountId: string, ownerId: string | null) {
    const account = this.state.accounts.find((a) => String(a.id) === accountId);
    if (account) account.owner = ownerId;
  }

  /** Legt eine Datei direkt im Medienspeicher ab (ohne Upload-Aufruf), z. B. für Tests der Liste und Vorschau. */
  seedMedia(accountId: string, name: string, bytes: Buffer, createdAt = '2026-11-05T10:00:00Z'): MockMedia {
    const info = classifyMedia(name, bytes);
    if (!info) throw new Error(`seedMedia: unbekannter Typ für ${name}`);
    const item: MockMedia = { id: (++this.mediaSeq).toString(16).padStart(12, '0'), name, ...info, size: bytes.length, created_at: createdAt, bytes };
    (this.media[accountId] ??= []).push(item);
    return item;
  }

  callsTo(method: string, path: string | RegExp): WorkerCall[] {
    return this.calls.filter(
      (c) => c.method === method && (typeof path === 'string' ? c.path === path : path.test(c.path)),
    );
  }

  private revisions(id: string, previous: string) {
    return this.withoutRevision ? {} : { previous_revision: previous, revision: revisionOf(this.state.settings[id]) };
  }

  /** Gemeinsame Speicherstrecke (settings._update_settings); Rückgabe: Fehlertext für 422. */
  private saveSettings(id: string, previous: Json, incoming: Json): string | null {
    const s = this.state;
    const badStep = stepError(previous, incoming);
    if (badStep) return badStep;
    // Wie settings.update_settings: flach zusammenführen, Magic vergeben, gruppiert speichern (ZON-19)
    const merged = { ...previous, ...toFlat(incoming) };
    for (const zone of settingsZones(merged)) {
      const error = spreadGuardError(zone);
      if (error) return error;
    }
    s.settings[id] = toGrouped(dropFractalSetupFields(assignZoneMagics(previous, merged)));
    // Wie settings._remap_ui_state_of_stopped_bot: einen laufenden Bot zieht er beim Einlesen selbst um
    if (!s.botRunning[id] && s.uiState[id]) {
      s.uiState[id] = remapUiStates(s.uiState[id], settingsZones(previous), settingsZones(s.settings[id]));
    }
    return null;
  }

  settingsOf(accountId: string): Json {
    return this.state.settings[accountId] ?? {};
  }

  /** Zonen so, wie die Engine sie liest (flach, mit Symbol). */
  zonesOf(accountId: string): Json[] {
    return settingsZones(this.settingsOf(accountId));
  }

  /** Legt Zonen als gespeicherte Datei im heutigen Format an (SYMBOLS, wie nach einem Speichern). */
  setZones<Z extends { symbol?: unknown }>(accountId: string, zones: Z[]) {
    const settings: Json = { ...this.settingsOf(accountId) };
    delete settings.ZONES;
    settings.SYMBOLS = groupZones(zones);
    this.state.settings[accountId] = settings;
  }

  /** Bot läuft und ist mit MT5 verbunden (Kennzahlen aus RUNNING_METRICS). */
  setBotRunning(accountId: string, running = true) {
    this.state.botRunning[accountId] = running;
  }

  setMetrics(accountId: string, metrics: Partial<LiveData>) {
    this.state.metrics[accountId] = { ...(this.state.metrics[accountId] ?? {}), ...metrics };
  }

  /** Zweites „Gerät“: teilt mit `other` den Meldungsverlauf; Nachrichten gehen an die Streams beider (FRM-84). */
  linkDevice(other: MockWorker) {
    this.alarm.workers.add(this);
    other.alarm = this.alarm;
    this.alarm.workers.add(other);
  }

  /** Legt eine Meldung im Verlauf ab (wie `save_result`) und gibt den Eintrag zurück; die Nummer wächst nach dem Löschen weiter */
  seedAlarm(accountId: string, notice: { symbol?: string; form?: string; tf?: string; side?: string; events?: string[]; channels?: Partial<Record<'card' | 'system' | 'sound' | 'telegram', boolean>>; batch?: string; at?: number; key?: string }): Json {
    const id = ++this.alarm.seq;
    const entry: Json = {
      id,
      account_id: accountId,
      key: notice.key ?? `${notice.symbol ?? 'EURUSD'}|${notice.form ?? 'GAR'}|${notice.tf ?? 'H4'}|${id}`,
      symbol: notice.symbol ?? 'EURUSD',
      form: notice.form ?? 'GAR',
      tf: notice.tf ?? 'H4',
      side: notice.side ?? 'buy',
      events: notice.events ?? ['valid'],
      channels: { card: true, system: false, sound: false, telegram: false, ...notice.channels },
      at: notice.at ?? 1_800_000_000_000 + id * 1000,
      batch: notice.batch ?? 'single',
      trade: null,
    };
    (this.alarm.history[accountId] ??= []).unshift(entry);
    this.alarm.history[accountId] = this.alarm.history[accountId].slice(0, 100);
    return entry;
  }

  /** Der Worker meldet: Eintrag anlegen und an alle offenen Streams (aller verbundenen „Geräte“) schicken */
  pushAlarm(accountId: string, notice: Parameters<MockWorker['seedAlarm']>[1]): Json {
    const entry = this.seedAlarm(accountId, notice);
    this.broadcastAlarm('formation_alarm', { account_id: accountId, entries: [entry] });
    return entry;
  }

  /** Mehrere Treffer in einer Nachricht (ein Speichern des Workers) */
  pushAlarmMany(accountId: string, notices: Parameters<MockWorker['seedAlarm']>[1][]): Json[] {
    const entries = notices.map((notice) => this.seedAlarm(accountId, notice));
    this.broadcastAlarm('formation_alarm', { account_id: accountId, entries });
    return entries;
  }

  private broadcastAlarm(type: string, payload: Json) {
    const message = JSON.stringify({ type, payload });
    for (const worker of this.alarm.workers.size > 0 ? this.alarm.workers : [this]) for (const ws of worker.sockets.keys()) ws.send(message);
  }

  get openSockets(): number {
    return this.sockets.size;
  }

  /** Konten der offenen Streams (null: ohne ?account_id=). */
  get socketAccounts(): (string | null)[] {
    return [...this.sockets.values()];
  }

  /**
   * METRICS-Nachricht wie ws_server.real_bot_data_stream: mit account_id nur an die Streams
   * dieses Kontos (ohne ?account_id= zählt das erste Konto), ohne account_id an alle.
   */
  pushMetrics(payload: Partial<Metrics>) {
    const message = JSON.stringify({ type: 'METRICS', payload });
    const firstAccount = this.state.accounts[0]?.id ?? 'default';
    for (const [ws, account] of this.sockets) {
      if (payload.account_id == null || String(payload.account_id) === (account ?? firstAccount)) ws.send(message);
    }
  }

  /** Wie ein älterer Worker, der ?account_id= nicht kennt: METRICS an alle Streams. */
  pushMetricsToAll(payload: Partial<Metrics>) {
    const message = JSON.stringify({ type: 'METRICS', payload });
    for (const ws of this.sockets.keys()) ws.send(message);
  }

  /** Alle Streams serverseitig schließen (Worker-Neustart); der Client soll neu verbinden. */
  dropWebSockets() {
    for (const ws of this.sockets.keys()) ws.close({ code: 1012, reason: 'Service Restart' });
    this.sockets.clear();
  }

  // ------------------------------------------------------------------ Routing
  private async handle(route: Route) {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());

    if (method === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }
    if (this.offline) {
      return route.abort('internetdisconnected');
    }

    let body: Json | null = null;
    try {
      body = request.postDataJSON() as Json | null;
    } catch {
      body = null;
    }
    this.calls.push({ method, path: url.pathname, query: url.searchParams, body });

    // Rohkörper dieser Anfrage. In die Felder rawBuffer/rawBody erst direkt vor dem synchronen mediaRoute/dispatch:
    // während eines await (Kopfzeilen, Verzögerungen) läuft eine andere Anfrage, und deren Körper stünde sonst hier
    // (ein CSV-Teil las den leeren Körper einer GET-Anfrage, BKT-05, e2e/mocked/mock-worker-lib.spec.ts).
    const raw = request.postDataBuffer() ?? Buffer.alloc(0);
    const takeRaw = () => {
      this.rawBuffer = raw;
      this.rawBody = raw.toString('utf8');
    };
    const headers = await request.allHeaders();
    const principal = this.principalOf(headers['x-api-key']);
    if (!principal) {
      this.unauthorized.push(`${method} ${url.pathname}`);
      return this.reply(route, { status: 401, body: { detail: 'Invalid or missing API key' } });
    }

    const override = this.overrides.get(`${method} ${url.pathname}`);
    if (override) return this.reply(route, override);

    // Wie access.py: ein Benutzer erreicht nur eigene Konten, jedes andere ist 404
    const denied = this.accessDenied(principal, method, url);
    if (denied) return this.reply(route, denied);

    if (method === 'GET' && url.pathname.startsWith('/api/logs/download/')) {
      const id = url.pathname.split('/').pop()!;
      // Minimales leeres ZIP (End-of-central-directory), Inhalt prüfen die API-Tests
      const zip = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);
      return route.fulfill({
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename=MT5_Logs_and_Configs_${id}.zip`,
        },
        body: zip,
      });
    }

    takeRaw();
    const mediaReply = this.mediaRoute(method, url);
    if (mediaReply) {
      if ('file' in mediaReply) {
        if (this.mediaDownloadDelayMs) await new Promise((resolve) => setTimeout(resolve, this.mediaDownloadDelayMs));
        const { file } = mediaReply;
        return route.fulfill({
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'content-type': file.mime,
            'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
            'x-content-type-options': 'nosniff',
            'content-security-policy': 'sandbox',
            'cache-control': 'private, max-age=31536000, immutable',
          },
          body: file.bytes,
        });
      }
      return this.reply(route, mediaReply);
    }

    if (this.userPrefsDelayMs > 0 && method === 'PUT' && url.pathname.startsWith('/api/me/prefs/')) {
      await new Promise((resolve) => setTimeout(resolve, this.userPrefsDelayMs));
    }
    if (this.formationHistoryGetDelayMs > 0 && method === 'GET' && url.pathname.startsWith('/api/formation-history/')) {
      await new Promise((resolve) => setTimeout(resolve, this.formationHistoryGetDelayMs));
    }
    if (this.formationHistorySyncDelayMs > 0 && method === 'POST' && /^\/api\/formation-history\/[^/]+\/sync$/.test(url.pathname)) {
      await new Promise((resolve) => setTimeout(resolve, this.formationHistorySyncDelayMs));
    }
    if (method === 'GET' && url.pathname === '/api/me/prefs') {
      if (this.userPrefsGetDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.userPrefsGetDelayMs));
      if (this.userPrefsGetHold) await this.userPrefsGetHold;
      if (this.userPrefsGetFailures > 0) {
        this.userPrefsGetFailures -= 1;
        return this.reply(route, { status: 500, body: { detail: 'user prefs unavailable' } });
      }
    }
    takeRaw();
    const reply = this.dispatch(method, url, body, principal);
    if (!reply) {
      this.unhandled.push(`${method} ${url.pathname}`);
      return this.reply(route, { status: 404, body: { detail: 'Not Found' } });
    }
    return this.reply(route, reply);
  }

  /** ACC-12: Liste, Hochladen (roher Body), Herunterladen, Löschen wie worker_python/src/api/media.py. */
  private mediaRoute(method: string, url: URL): Reply | { file: MockMedia } | null {
    const seg = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean);
    if (seg[0] !== 'accounts' || seg[2] !== 'media' || seg.length > 4) return null;
    const accountId = seg[1];
    if (!this.state.accounts.some((a) => String(a.id) === accountId)) return { status: 404, body: { detail: `Account '${accountId}' not found` } };
    const items = (this.media[accountId] ??= []);
    const pub = (m: MockMedia) => ({ id: m.id, name: m.name, kind: m.kind, mime: m.mime, size: m.size, created_at: m.created_at });
    if (seg.length === 3 && method === 'GET') return { status: 200, body: { items: items.map(pub), limit: MEDIA_LIMIT, max_bytes: MEDIA_MAX } };
    if (seg.length === 3 && method === 'POST') {
      const name = (url.searchParams.get('name') ?? '').replace(/[\\/\0]/g, '_').trim().slice(0, 120);
      if (!name) return { status: 422, body: { detail: 'Invalid file name' } };
      if (this.rawBuffer.length > MEDIA_MAX.image) return { status: 413, body: { detail: 'File is too large' } };
      if (items.length >= MEDIA_LIMIT) return { status: 409, body: { detail: `At most ${MEDIA_LIMIT} files per account` } };
      if (this.rawBuffer.length === 0) return { status: 422, body: { detail: 'File is empty' } };
      const info = classifyMedia(name, this.rawBuffer);
      if (!info) return { status: 415, body: { detail: 'Unsupported file type' } };
      if (this.rawBuffer.length > MEDIA_MAX[info.kind]) return { status: 413, body: { detail: 'File is too large' } };
      const item: MockMedia = {
        id: (++this.mediaSeq).toString(16).padStart(12, '0'),
        name,
        ...info,
        size: this.rawBuffer.length,
        created_at: new Date(nowMs()).toISOString().replace(/\.\d+Z$/, 'Z'),
        bytes: this.rawBuffer,
      };
      items.push(item);
      return { status: 201, body: pub(item) };
    }
    const item = items.find((m) => m.id === seg[3]);
    if (seg.length === 4 && !item) return { status: 404, body: { detail: 'Media not found' } };
    if (seg.length === 4 && item && method === 'GET') return { file: item };
    if (seg.length === 4 && item && method === 'DELETE') {
      this.media[accountId] = items.filter((m) => m !== item);
      return { status: 200, body: { deleted: item.id } };
    }
    return null;
  }

  private async reply(route: Route, { status, body, delayMs, headers }: Reply) {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return route.fulfill({
      status,
      headers: headers ? { ...CORS_HEADERS, ...headers, 'Access-Control-Expose-Headers': Object.keys(headers).join(', ') } : CORS_HEADERS,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  }

  private principalOf(key: string | undefined): Principal | null {
    if (key === E2E_API_KEY) return { role: 'admin', id: 'admin', name: 'admin' };
    const user = this.state.users.find((u) => u.key === key);
    return user ? { role: 'user', id: user.id, name: user.name } : null;
  }

  /** Konto-ID, auf die sich die Anfrage bezieht (Pfad oder ?account_id=); null bei globalen Routen. */
  private scopedAccountId(method: string, url: URL): string | null {
    const seg = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean);
    if (seg[0] === 'logs' && seg[1] === 'download') return seg[2] ?? null;
    if (seg[0] === 'accounts' && seg[2] === 'media') return seg[1];
    if (seg[0] === 'settings' && seg[2] === 'zone') return seg[1];
    if (['settings', 'ui-state', 'symbols', 'logs', 'favorites'].includes(seg[0]) && seg.length === 2) return seg[1];
    if (seg[0] === 'formation-history' && (seg.length === 2 || seg.length === 3)) return seg[1];
    if (seg[0] === 'ui-prefs' && (seg.length === 2 || seg.length === 3)) return seg[1];
    if (seg[0] === 'market' && seg.length === 3) return seg[1];
    if (seg[0] === 'history' && seg.length === 3) return seg[1];
    if (seg[0] === 'bot' && seg[2] === 'turns') return seg[1];
    if (seg[0] === 'accounts' && seg.length === 2 && method !== 'GET') return seg[1];
    if (seg[0] === 'start' || seg[0] === 'stop') return url.searchParams.get('account_id') ?? '';
    return null;
  }

  private accessDenied(principal: Principal, method: string, url: URL): Reply | null {
    if (principal.role === 'admin') return null;
    const id = this.scopedAccountId(method, url);
    if (id === null) return null;
    const own = this.state.accounts.some((a) => String(a.id) === id && a.owner === principal.id);
    return own ? null : { status: 404, body: { detail: `Account '${id}' not found` } };
  }

  /**
   * Wie market_sync.get_live_orders (BKT-24): Pending Orders, die irgendwann in [from, to) warteten
   * (gesetzt vor `to`, beendet ab `from` oder noch offen).
   */
  private liveOrders(accountId: string, q: URLSearchParams) {
    const from = Number(q.get('from') ?? 0);
    const to = Number(q.get('to') ?? from + 1);
    const orders = (this.state.liveOrders[accountId] ?? [])
      .filter((o) => o.time_setup_msc < to * 1000 && (o.active === true || o.time_done_msc >= from * 1000))
      .sort((a, b) => a.time_setup_msc - b.time_setup_msc || a.ticket - b.ticket);
    return {
      account_id: accountId,
      from,
      to,
      orders,
      missing: this.state.dealsMissing.filter((m) => m.to > from && m.from < to),
      lookback_sec: 14 * 86400,
    };
  }

  /**
   * Wie market_sync.get_deals/market_db.read_deals: Deals [from, to) + Einstiege älterer Positionen
   * (für die Zuordnung), Kontodaten, Zonen-Register und fehlende Teile.
   */
  private deals(accountId: string, q: URLSearchParams) {
    const from = Number(q.get('from') ?? 0);
    const to = q.get('to') ? Number(q.get('to')) : Number.MAX_SAFE_INTEGER;
    const all = [...(this.state.deals[accountId] ?? [])].sort((a, b) => a.time - b.time || a.ticket - b.ticket);
    const symbol = q.get('symbol')?.toUpperCase();
    const inRange = all.filter((d) => d.time >= from && d.time < to);
    const inside = inRange.filter((d) => !symbol || (d.symbol ?? '').toUpperCase() === symbol);
    const positions = new Set(inside.map((d) => d.position_id).filter(Boolean));
    const earlier = all.filter((d) => d.time < from && positions.has(d.position_id));
    return {
      account_id: accountId,
      from,
      to,
      // Wie market_db.read_deals: Einstiege tragen open_sl/open_tp der Eröffnungsorder (null = unbekannt)
      deals: [...earlier, ...inside].map((d) => ({ ...d, open_sl: d.open_sl ?? null, open_tp: d.open_tp ?? null })),
      // Wie market_db.count_other_symbol_trades: Ausstiege der anderen Symbole (ohne Basis-Magic)
      other_symbol_trades: symbol
        ? inRange.filter((d) => (d.type === 0 || d.type === 1) && d.entry !== 0 && d.magic !== 200000 && (d.symbol ?? '').toUpperCase() !== symbol).length
        : 0,
      account: { currency: 'USD', balance: 10000, margin_mode: this.state.marginMode, updated_at: Math.floor(nowMs() / 1000) },
      zones: this.state.zoneRegistry[accountId] ?? [],
      missing: this.state.dealsMissing.filter((m) => m.to > from && m.from < to),
    };
  }

  /** `live_from` ohne feste Kerzen: die letzte Kerze ist die laufende, wenn sie die aktuelle Zeitspanne trägt */
  private liveFrom(times: number[], latest: number) {
    return times.length && times[times.length - 1] === latest ? latest : null;
  }

  /**
   * Wie market_sync.get_rates: Kerzen [from, to) in MT5-Zeit, spaltenweise, höchstens 50.000 (Rest über
   * next_from). Wochenende = keine Kerzen (Pause), `ratesMissing` = keine Kerzen + Eintrag in `missing`.
   * Die neueste Kerze (jetzt auf der Brokeruhr) ist die laufende (`live_from`).
   */
  private rates(accountId: string, q: URLSearchParams) {
    const TF: Record<string, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
    const timeframe = q.get('timeframe') ?? 'M1';
    const tf = TF[timeframe] ?? 60;
    const a = Math.floor(Number(q.get('from')) / tf) * tf;
    const b = Math.ceil(Number(q.get('to')) / tf) * tf;
    const end = Math.min(b, a + 50_000 * tf);
    const latest = Math.floor((nowMs() / 1000 + this.state.brokerOffset) / tf) * tf;
    const since = this.state.ratesSince;
    const missing = this.state.ratesMissing
      .filter((m) => m.to > a && m.from < end)
      .map((m) => ({ ...m, from: Math.max(m.from, a), to: Math.min(m.to, end) }));
    // Vor dem Beginn der Historie: keine Kerzen, der Bereich ist „unavailable“ (market_sync: ilk mumdan önce)
    if (since !== null && a < since) missing.push({ from: a, to: Math.min(since, end), reason: 'unavailable', checked_at: Math.floor(nowMs() / 1000) });
    const cols = { t: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], s: [] as (number | null)[] };
    const mid = (t: number) => 97 + 2 * Math.sin(t / 43200) + 0.3 * Math.sin(t / 2700);
    const series = this.state.ratesSeries?.[timeframe];
    // M5 ist nur die tiefere Zeiteinheit von M15 (1208-A6.3.3): die M5-Anfrage der Formationssuche (Zeitraum LOAD_DAYS.M5) bekommt in einem Test mit festen
    // Kerzen ohne M5-Reihe keine Kerzen, sonst änderten Sinus-Kerzen die Prüfungen seiner festen M15-Reihe (Umkehrkerze, Engulf); die Suche gilt M5 dann als
    // nicht geladen. Der Chart auf M5 bekommt weiter Sinus-Kerzen
    const scanWindow = Math.abs(Number(q.get('to')) - Number(q.get('from')) - LOAD_DAYS.M5 * 86400) <= 86400;
    const noLower = !series && timeframe === 'M5' && scanWindow && Object.keys(this.state.ratesSeries ?? {}).length > 0;
    if (series) {
      // Feste Kerzen: ohne `ratesSeriesWindowed` zählt der Zeitraum der Anfrage nicht, die Reihe endet, wo der Test es will
      // Spread nur aus einer sechsten Spalte: Fixtures tragen keinen, wie der Worker bei unbekanntem Spread kommt `null` (1214-A2.8.1, ohne Spread keine Spread-Sperre)
      for (const [t, o, h, l, c, sp] of series) {
        if (this.state.ratesSeriesWindowed && (t < a || t >= b)) continue;
        cols.t.push(t);
        cols.o.push(o);
        cols.h.push(h);
        cols.l.push(l);
        cols.c.push(c);
        cols.s.push(sp ?? null);
      }
    }
    for (let t = since === null ? a : Math.max(a, Math.ceil(since / tf) * tf); !series && !noLower && t < end && t <= latest; t += tf) {
      const weekday = new Date(t * 1000).getUTCDay();
      if (tf < 86400 && !this.state.ratesAllDays && (weekday === 0 || weekday === 6)) continue;
      if (missing.some((m) => t >= m.from && t < m.to)) continue;
      const open = mid(t);
      const close = mid(t + tf);
      cols.t.push(t);
      cols.o.push(Number(open.toFixed(3)));
      cols.c.push(Number(close.toFixed(3)));
      cols.h.push(Number((Math.max(open, close) + 0.05).toFixed(3)));
      cols.l.push(Number((Math.min(open, close) - 0.05).toFixed(3)));
      cols.s.push(3);
    }
    this.ratesDelivered.push(cols.t.length);
    this.ratesQueries.push(q.toString());
    const now = nowMs() / 1000;
    // BKT-19: wie market_sync.get_rates mit tick_spread=1 (nur M1); der Mock rechnet sa = Kerzen-Spread, sx = +1
    const tickSpread = q.get('tick_spread') === '1';
    this.tickSpreadRequests.push(q.toString());
    // BKT-20: mit tick_replay=1 kommt dazu eine Replay-Minute (die erste Kerze, zwei Ticks, Ask = Bid + 5 Punkte)
    const first = cols.o[0];
    const bid0 = first === undefined ? 0 : Math.round(first / 0.001);
    const replay =
      tickSpread && q.get('tick_replay') === '1'
        ? { replay: first === undefined ? { t: [], kind: [], off: [0], ms: [], b: [], a: [] } : { t: [cols.t[0]], kind: ['S'], off: [0, 2], ms: [0, 1000], b: [bid0, bid0], a: [bid0 + 5, bid0 + 5] } }
        : {};
    // BKT-22: Ask-Extreme = Bid-Extrem + 3 Punkte (wie sa), kein Kursraster (g = 1): der Lauf rechnet wie mit dem Minutenmittel
    const askHigh = cols.h.map((h) => Math.round(h / 0.001) + 3);
    const askLow = cols.l.map((l) => Math.round(l / 0.001) + 3);
    const tickColumns = tickSpread ? { sa: cols.t.map(() => 3), sx: cols.t.map(() => 4), ahi: askHigh, alo: askLow, g: cols.t.map(() => 1), tick_missing: [], ...replay } : {};
    return {
      ...tickColumns,
      account_id: accountId,
      source: 'Broker-Demo',
      symbol: q.get('symbol'),
      timeframe,
      from: a,
      to: b,
      ...cols,
      v: cols.t.map(() => 10),
      live_from: series ? (this.state.ratesLive?.[timeframe] ?? null) : this.liveFrom(cols.t, latest),
      digits: 3,
      point: 0.001,
      next_from: end < b ? end : null,
      missing,
      db_full: false,
      server_now: this.state.brokerClockReliable ? now + this.state.brokerOffset : null,
      offset_sec: this.state.brokerClockReliable ? this.state.brokerOffset : null,
    };
  }

  /** Wie csv_import.Viewer: Konto, Server des Kontos (nie aus der Anfrage) und Rolle. */
  private csvViewer(accountId: string, principal: Principal) {
    const account = this.state.accounts.find((a) => String(a.id) === accountId);
    return { accountId, server: String(account?.server ?? '').trim(), admin: principal.role === 'admin' };
  }

  /** Wie csv_import._visible: Bestätigt = Server des Kontos (ohne Server nur Admin); unfertig = nur das hochladende Konto. */
  private csvVisible(item: CsvImportRow, viewer: { accountId: string; server: string; admin: boolean }): boolean {
    if (item.status !== 'committed') return item.account_id === viewer.accountId;
    if (item.server === null) return viewer.admin;
    return item.server === viewer.server;
  }

  /** Wie csv_import._series_rows: bestätigte Dateien desselben Servers, Symbols und Zeitrahmens, älteste zuerst. */
  private csvSeries(item: CsvImportRow): CsvImportRow[] {
    return this.state.csvImports
      .filter((i) => i.status === 'committed' && i.symbol === item.symbol && i.timeframe === item.timeframe &&
        (item.server !== null ? i.server === item.server : i.server === null && i.account_id === item.account_id))
      .sort((a, b) => (a.committed_at! - b.committed_at!) || a.import_id.localeCompare(b.import_id));
  }

  /** Vereinigung der Zeitbereiche [first_t, last_t] einer Serie (Mock-Dateien sind lückenlos), sortiert. */
  private csvUnion(files: CsvImportRow[], tf: number): [number, number][] {
    const merged: [number, number][] = [];
    for (const [x, y] of files.map((f) => [f.first_t!, f.last_t! + tf] as [number, number]).sort((p, q) => p[0] - q[0])) {
      const last = merged[merged.length - 1];
      if (last && x <= last[1]) last[1] = Math.max(last[1], y);
      else merged.push([x, y]);
    }
    return merged;
  }

  /**
   * Wie csv_import.get_rates: nur ein abgeschlossener Import (sonst 409), nur sein Symbol und Zeitrahmen (sonst 400),
   * nie MT5. Gelesen wird die ganze Serie (derselbe Server, Symbol und Zeitrahmen), nicht nur die eine Datei:
   * eine Kerze je Zeitrahmen in der Vereinigung der Bereiche [first_t, last_t] (auch am Wochenende); der Rest ist `csv_gap`
   * (Lücken innerhalb der Datei bildet der Mock nicht ab). Der Preis hängt nur von der Zeit ab, daher ist die
   * Vorrangregel „älteste Datei gewinnt“ hier nicht sichtbar (der Worker-Test prüft sie).
   * Kein Spread, keine laufende Kerze, keine Brokeruhr in der Antwort.
   */
  private csvRates(accountId: string, importId: string, q: URLSearchParams, principal: Principal): Reply {
    const TF: Record<string, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
    const viewer = this.csvViewer(accountId, principal);
    const item = this.state.csvImports.find((i) => i.import_id === importId);
    if (!item || !this.csvVisible(item, viewer)) return { status: 404, body: { detail: 'Import not found' } };
    if (item.status !== 'committed') return { status: 409, body: { detail: 'Import is not committed' } };
    const timeframe = q.get('timeframe') ?? 'M1';
    if (q.get('symbol') !== item.symbol || timeframe !== item.timeframe) {
      return { status: 400, body: { detail: `Import holds ${item.symbol} ${item.timeframe} only` } };
    }
    const tf = TF[timeframe];
    const a = Math.floor(Number(q.get('from')) / tf) * tf;
    const b = Math.ceil(Number(q.get('to')) / tf) * tf;
    const end = Math.min(b, a + 50_000 * tf);
    const union = this.csvUnion(this.csvSeries(item), tf);
    const t: number[] = [];
    for (const [x, y] of union) {
      for (let time = Math.max(a, x); time < Math.min(end, y); time += tf) t.push(time);
    }
    const missing: { from: number; to: number; reason: string; checked_at: null }[] = [];
    let pos = a;
    for (const [x, y] of union) {
      if (y <= pos || x >= end) continue;
      if (x > pos) missing.push({ from: pos, to: x, reason: 'csv_gap', checked_at: null });
      pos = Math.max(pos, y);
    }
    if (pos < end) missing.push({ from: pos, to: end, reason: 'csv_gap', checked_at: null });
    const price = (time: number) => Number((97 + Math.sin(time / 3600)).toFixed(3));
    return {
      status: 200,
      body: {
        source: `csv:${importId}`, symbol: item.symbol, timeframe, from: a, to: b,
        t, o: t.map(price), h: t.map((time) => price(time) + 0.05), l: t.map((time) => price(time) - 0.05), c: t.map((time) => price(time + tf)),
        v: t.map(() => null), s: t.map(() => null), live_from: null, digits: null, point: null,
        next_from: end < b ? end : null, missing, db_full: false,
      },
    };
  }

  /**
   * Wie csv_import.py in klein: Anlegen, Teile in Reihenfolge, Commit (422 bei Text „BAD“ oder nicht
   * steigender Zeit, 409 bei Überlappung ohne `extend`), Löschen (fertige Datei nur Admin, 403; ein unfertiger
   * Upload nur sein Konto). Importe gehören dem Server des Kontos; Konten desselben Servers teilen sie.
   * Erste Spalte = Epoche in Sekunden.
   */
  private csvImports(method: string, seg: string[], body: Json | null, principal: Principal): Reply | null {
    const s = this.state;
    const account = seg[1];
    if (!s.accounts.some((a) => String(a.id) === account)) {
      return { status: 404, body: { detail: `Account '${account}' not found` } };
    }
    const viewer = this.csvViewer(account, principal);
    const pub = (row: CsvImportRow) => {
      const copy: Partial<CsvImportRow> = { ...row };
      delete copy.account_id;
      delete copy.next_chunk;
      delete copy.text;
      return copy;
    };
    const visible = () => s.csvImports.filter((i) => this.csvVisible(i, viewer));
    if (seg.length === 3 && method === 'GET') {
      const files = visible();
      const seen = new Set<string>();
      const series = [];
      for (const file of files.filter((f) => f.status === 'committed')) {
        const group = this.csvSeries(file);
        if (seen.has(group[0].import_id)) continue;
        seen.add(group[0].import_id);
        const tf = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }[file.timeframe] ?? 60;
        series.push({
          import_id: group[0].import_id, server: file.server, symbol: file.symbol, timeframe: file.timeframe,
          first_t: Math.min(...group.map((f) => f.first_t!)), last_t: Math.max(...group.map((f) => f.last_t!)),
          bars: this.csvUnion(group, tf).reduce((sum, [x, y]) => sum + (y - x) / tf, 0), files: group.length,
          import_ids: group.map((f) => f.import_id),
        });
      }
      return { status: 200, body: { imports: files.map(pub), series } };
    }
    if (seg.length === 3 && method === 'POST') {
      const b = (body ?? {}) as Record<string, unknown>;
      const importId = (s.csvImports.length + 1).toString(16).padStart(32, '0');
      s.csvImports.push({
        import_id: importId,
        account_id: account,
        server: viewer.server,
        symbol: String(b.symbol),
        timeframe: String(b.timeframe),
        filename: String(b.filename ?? ''),
        status: 'staging',
        size_bytes: Number(b.size),
        received_bytes: 0,
        next_chunk: 0,
        bars: null,
        first_t: null,
        last_t: null,
        gaps: null,
        offset_sec: Number(b.time_offset_sec ?? 0),
        offset_mode: b.time_offset_mode === 'row' ? 'row' : 'fixed',
        created_at: Math.floor(nowMs() / 1000),
        committed_at: null,
        text: '',
      });
      return { status: 200, body: { import_id: importId, chunk_bytes: 4 * 1024 * 1024, offset_mode: b.time_offset_mode === 'row' ? 'row' : 'fixed' } };
    }
    const item = visible().find((i) => i.import_id === seg[3]);
    if (!item) return { status: 404, body: { detail: 'Import not found' } };
    if (seg.length === 5 && (seg[4] === 'chunk' || seg[4] === 'commit')) {
      // Wie csv_import._entry: Teile und Commit gehören dem hochladenden Konto (sonst 404); ein fertiger Import: 409
      if (item.account_id !== account) return { status: 404, body: { detail: 'Import not found' } };
      if (item.status !== 'staging') return { status: 409, body: { detail: 'Import is already committed' } };
    }
    if (seg.length === 5 && seg[4] === 'chunk' && method === 'PUT') {
      item.text += this.rawBody;
      item.received_bytes += Buffer.byteLength(this.rawBody);
      item.next_chunk += 1;
      return { status: 200, body: { received_bytes: item.received_bytes, next_chunk: item.next_chunk } };
    }
    if (seg.length === 5 && seg[4] === 'commit' && method === 'POST') {
      const extend = Boolean((body as Record<string, unknown> | null)?.extend);
      const rows = item.text.split('\n').map((line) => line.split(',')).filter((row) => row.some((cell) => cell.trim()));
      const header = rows[0]?.map((cell) => cell.trim().toLowerCase()) ?? [];
      const hasHeader = header.includes('time') || header.includes('timestamp') || header.includes('datetime');
      const timeIndex = hasHeader ? Math.max(header.indexOf('time'), header.indexOf('timestamp'), header.indexOf('datetime')) : 0;
      const offsetIndex = hasHeader ? header.indexOf('broker_offset_sec') : -1;
      const dataRows = hasHeader ? rows.slice(1) : rows;
      const rowMode = offsetIndex >= 0;
      const offsetModeMatches = rowMode === (item.offset_mode === 'row') && (!rowMode || item.offset_sec === 0);
      const offsets = dataRows.map((row) => rowMode ? row[offsetIndex]?.trim() ?? '' : String(item.offset_sec));
      const validOffsets = offsets.every((offset) => /^-?\d+$/.test(offset) && Math.abs(Number(offset)) <= 14 * 3600);
      const times = dataRows.map((row, index) => {
        const raw = Number(row[timeIndex]);
        const utc = raw > 10 ** 11 ? Math.floor(raw / 1000) : raw;
        return utc + Number(offsets[index]);
      }).filter((t) => Number.isFinite(t) && t > 0);
      const invalid = item.text.includes('BAD') || !offsetModeMatches || !validOffsets || times.length === 0 || times.some((t, i) => i > 0 && t <= times[i - 1]);
      if (invalid) {
        s.csvImports = s.csvImports.filter((i) => i !== item);
        const errors = [{ line: 2, message: rowMode && !offsetModeMatches ? 'offset mode does not match the CSV header' : 'high/low do not contain open and close' }];
        return { status: 422, body: { detail: { detail: 'The file has errors', errors } } };
      }
      const first = times[0];
      const last = times[times.length - 1];
      const overlaps = s.csvImports.filter(
        (i) => i !== item && i.status === 'committed' && i.server === item.server && i.symbol === item.symbol &&
          i.timeframe === item.timeframe && i.first_t! <= last && i.last_t! >= first,
      );
      if (overlaps.length > 0 && !extend) {
        return { status: 409, body: { detail: { detail: 'Overlaps an existing import', errors: overlaps.map(pub) } } };
      }
      // Der Worker löscht nie eine alte Datei: die Serie wächst nur um die fehlenden Minuten
      Object.assign(item, { status: 'committed', bars: times.length, first_t: first, last_t: last, gaps: 0,
        committed_at: Math.floor(nowMs() / 1000), text: '' });
      return { status: 200, body: pub(item) };
    }
    if (seg.length === 4 && method === 'DELETE') {
      if (item.status === 'committed' && principal.role !== 'admin') {
        return { status: 403, body: { detail: 'Administrator access required' } };
      }
      s.csvImports = s.csvImports.filter((i) => i !== item);
      return { status: 200, body: { deleted: item.import_id } };
    }
    return null;
  }

  private dispatch(method: string, url: URL, body: Json | null, principal: Principal): Reply | null {
    const s = this.state;
    const path = url.pathname.replace(/^\/api/, '');
    const seg = path.split('/').filter(Boolean);
    const ok = (b: unknown): Reply => ({ status: 200, body: b });
    const admin = principal.role === 'admin';
    const forbidden: Reply = { status: 403, body: { detail: 'Administrator access required' } };

    // FRM-83: Telegram-Bindung und Verlaufseintrag für den Link der Telegram-Schaltfläche
    if (seg[0] === 'me' && seg[1] === 'telegram') {
      const tg = this.telegram;
      if (seg.length === 2 && method === 'GET') {
        let state = 'not_linked';
        if (!tg.configured) state = 'not_configured';
        else if (tg.blocked) state = 'blocked';
        else if (tg.linked) state = 'linked';
        return ok({ state, configured: tg.configured, linked: state === 'linked', blocked: state === 'blocked', bot_username: tg.configured ? tg.botUsername : null, linked_at: tg.linked ? tg.linkedAt : null, code_pending: tg.codePending });
      }
      const gone: Reply = { status: 404, body: { detail: 'Not Found' } };
      if (seg[2] === 'recipients' || seg[2] === 'invites' || seg[2] === 'sender-name') {
        if (!tg.guests) return gone;
        const now = Math.floor(Date.now() / 1000);
        // wie der Worker: GET und Anlegen zählen abgelaufene nicht; DELETE findet sie, bis aufgeräumt wird
        if (method !== 'DELETE') tg.invites = tg.invites.filter((i) => i.expires_at > now - (tg.inviteAgain ? 7 * 86400 : 0));
        const valid = () => tg.invites.filter((i) => i.expires_at > now);
        const used = () => tg.persons.filter((x) => x.state !== 'left').length + valid().length;
        const times = (i: (typeof tg.invites)[number]) => ({ id: i.id, created_at: i.created_at, expires_at: i.expires_at });
        const withUrl = (i: (typeof tg.invites)[number]) => ({ ...times(i), ...(tg.inviteAgain && { label: i.label ?? null, remaining: i.expires_at - now }), url: `https://t.me/${tg.botUsername}?start=inv-ornek-${i.id}${i.rev ? `-${i.rev}` : ''}` });
        const clean = (v: unknown) => {
          const name = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
          return name && name.length <= 40 ? name : null;
        };
        const badName: Reply = { status: 422, body: { detail: 'sender name must have 1 to 40 characters' } };
        if (seg[2] === 'recipients' && seg.length === 3 && method === 'GET') return ok({ sender_name: tg.senderName, limit: tg.limit, used: used(), persons: tg.persons, ...(tg.inviteAgain ? { invites: valid().map((i) => ({ ...times(i), label: i.label ?? null, viewable: i.viewable !== false })), expired: tg.invites.filter((i) => i.expires_at <= now).map((i) => ({ ...times(i), label: i.label ?? null })) } : { invites: valid().map(times) }) });
        if (seg[2] === 'sender-name' && method === 'GET') return ok({ sender_name: tg.senderName });
        if (seg[2] === 'sender-name' && method === 'PUT') {
          const name = clean(body?.sender_name);
          if (!name) return badName;
          tg.senderName = name;
          return ok({ sender_name: name });
        }
        if (seg[2] === 'invites' && seg.length === 3 && method === 'POST') {
          if (!tg.configured) return { status: 503, body: { detail: 'telegram is not set up' } };
          if (!tg.linked || tg.blocked) return { status: 409, body: { detail: 'telegram is not linked' } };
          const name = body?.sender_name === undefined || body.sender_name === null ? null : clean(body.sender_name);
          if (body?.sender_name != null && !name) return badName;
          if (!name && !tg.senderName) return { status: 422, body: { detail: 'sender name required' } };
          if (used() >= tg.limit) return { status: 409, body: { detail: 'recipient limit reached' } };
          if (name) tg.senderName = name;
          const invite = { id: ++tg.seq, created_at: now, expires_at: now + tg.inviteTtlSec, label: clean(body?.label) };
          tg.invites.push(invite);
          return ok(withUrl(invite));
        }
        if (seg[2] === 'invites' && seg.length === 5) {
          if (!tg.inviteAgain) return gone;
          const invite = tg.invites.find((i) => i.id === Number(seg[3]));
          const missing: Reply = { status: 404, body: { detail: 'invitation not found' } };
          if (!invite) return missing;
          if (seg[4] === 'link' && method === 'GET') {
            if (invite.expires_at <= now) return missing;
            return invite.viewable === false ? { status: 409, body: { detail: 'link cannot be shown' } } : ok(withUrl(invite));
          }
          if (seg[4] === 'renew' && method === 'POST') {
            if (!tg.linked || tg.blocked) return { status: 409, body: { detail: 'telegram is not linked' } };
            if (invite.expires_at <= now && used() >= tg.limit) return { status: 409, body: { detail: 'recipient limit reached' } };
            Object.assign(invite, { created_at: now, expires_at: now + tg.inviteTtlSec, viewable: true, rev: (invite.rev ?? 0) + 1 });
            return ok(withUrl(invite));
          }
          if (seg[4] === 'label' && method === 'PUT') {
            invite.label = clean(body?.label);
            return ok({ label: invite.label });
          }
          return gone;
        }
        if (seg[2] === 'invites' && method === 'DELETE') {
          const before = tg.invites.length;
          tg.invites = tg.invites.filter((i) => i.id !== Number(seg[3]));
          return tg.invites.length < before ? ok({ cancelled: true }) : { status: 404, body: { detail: 'invitation not found' } };
        }
        if (seg[2] === 'recipients') {
          const person = tg.persons.find((x) => x.id === Number(seg[3]));
          if (!person) return { status: 404, body: { detail: 'recipient not found' } };
          if (method === 'DELETE') {
            tg.persons = tg.persons.filter((x) => x !== person);
            return ok({ removed: true, notified: person.state === 'active' || person.state === 'paused' });
          }
          const [before, after] = seg[4] === 'pause' ? (['active', 'paused'] as const) : (['paused', 'active'] as const);
          if (person.state !== before) return { status: 409, body: { detail: 'recipient is not in a state for this action' } };
          person.state = after;
          person.updated_at = now;
          return ok({ state: after });
        }
        return gone;
      }
      if (!tg.configured) return { status: 503, body: { detail: 'telegram is not set up' } };
      if (seg[2] === 'link' && method === 'POST') {
        const code = `K${tg.codes.length}x2-q9Rm`;
        tg.codes.push(code);
        tg.codePending = true;
        return ok({ url: `https://t.me/${tg.botUsername}?start=${code}`, code, expires_in: 600, expires_at: 1_797_000_600 });
      }
      if (seg[2] === 'test' && method === 'POST') {
        if (!tg.linked) return { status: 409, body: { detail: 'telegram is not linked' } };
        tg.tests += 1;
        return ok({ queued: true });
      }
      if (seg.length === 2 && method === 'DELETE') {
        const was = tg.linked;
        tg.linked = false;
        tg.blocked = false;
        tg.codePending = false;
        return ok({ linked: false, was_linked: was });
      }
    }
    if (seg[0] === 'me' && seg[1] === 'formation-alarm' && seg[2] === 'history') {
      const account = url.searchParams.get('account') ?? '';
      if (!s.accounts.some((a) => String(a.id) === account)) return { status: 404, body: { detail: 'account not found' } };
      const all = this.alarm.history[account] ?? [];
      if (method === 'GET') {
        const since = Number(url.searchParams.get('since') ?? 0);
        const latest = this.alarm.seq === 0 ? 0 : Math.max(0, ...Object.values(this.alarm.history).flat().filter((e) => e.account_id === account).map((e) => e.id as number));
        return ok({ entries: all.filter((e) => (e.id as number) > since), latest_id: latest, limit: 100, enabled: this.alarm.enabled });
      }
      if (method === 'DELETE') {
        this.alarm.history[account] = [];
        this.broadcastAlarm('formation_alarm_clear', { account_id: account });
        return ok({ cleared: all.length });
      }
    }
    if (seg[0] === 'me' && seg[1] === 'formation-alarm' && seg[2] === 'entry' && method === 'GET') {
      const entry = this.telegram.entries[Number(seg[3])];
      return entry ? ok(entry) : { status: 404, body: { detail: 'alarm entry not found' } };
    }

    // BKT-11: Eigentümer kommt nur aus der geprüften Identität, auch für Admin-Presets.
    if (seg[0] === 'backtest' && seg[1] === 'presets') {
      const own = this.presets.filter((preset) => preset.owner === principal.id);
      const publicPreset = (preset: BacktestPreset & { owner: string }) => {
        const { owner: _owner, ...data } = preset;
        void _owner;
        return data;
      };
      if (seg.length === 2 && method === 'GET') return ok({ presets: own.map(publicPreset) });
      const invalid = { status: 422, body: { detail: 'Invalid preset payload' } };
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (method === 'POST' || method === 'PUT') {
        if (!name || name.length > 80) return invalid;
        const allowed = method === 'POST' ? ['name', 'version', 'zone', 'form', 'range', 'appVersion', 'requestId'] : ['name'];
        if (Object.keys(body ?? {}).some((key) => !allowed.includes(key))) return invalid;
      }
      if (seg.length === 2 && method === 'POST') {
        try {
          const zone = body?.zone as Json | undefined;
          if (!zone || ['id', 'magic', 'sid', 'is_active', 'fractal_setups'].some((key) => key in zone)) return invalid;
          // Gleicher Vertrag wie worker_python/src/api/backtest_presets.py: unbekannte Felder werden abgelehnt, nicht verworfen.
          const zoneKeys = new Set([...Object.keys(defaultZone()).filter((key) => key !== 'id' && key !== 'is_active'), 'spread_guard']);
          if (Object.keys(zone).some((key) => !zoneKeys.has(key))) return invalid;
          const customRange = (body?.range as { custom?: Json } | undefined)?.custom;
          if (customRange && Object.keys(customRange).some((key) => !['from', 'to', 'fromTime', 'toTime'].includes(key))) return invalid;
          if (typeof body?.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(body.requestId)) return invalid;
          const data = parsePresetData(body);
          const existing = this.presets.find((p) => p.id === body.requestId);
          if (existing) {
            if (existing.owner !== principal.id) return { status: 404, body: { detail: 'Preset not found' } };
            if (existing.name !== name || JSON.stringify(parsePresetData(existing)) !== JSON.stringify(data)) return { status: 409, body: { detail: 'Preset request ID already used' } };
            return { status: 201, body: { preset: publicPreset(existing) } };
          }
          if (own.length >= 100) return { status: 409, body: { detail: 'Preset limit reached (100)' } };
          const preset = { ...data, id: body.requestId, name, createdAt: Math.floor(nowMs() / 1000), owner: principal.id };
          this.presets.push(preset);
          return { status: 201, body: { preset: publicPreset(preset) } };
        } catch {
          return invalid;
        }
      }
      const preset = own.find((item) => item.id === seg[2]);
      if (!preset) return { status: 404, body: { detail: 'Preset not found' } };
      if (seg.length === 3 && method === 'PUT') {
        preset.name = name;
        return ok({ preset: publicPreset(preset) });
      }
      if (seg.length === 3 && method === 'DELETE') {
        this.presets = this.presets.filter((item) => item !== preset);
        return ok({ deleted: preset.id });
      }
    }

    // BKT-14: Berichte; Admin sieht alle, Benutzer nur eigene, fremde Berichte liefern 404.
    if (seg[0] === 'backtest' && seg[1] === 'reports') {
      const visible = (report: { owner: string }) => admin || report.owner === principal.id;
      const summary = (report: Json & { owner: string }) => {
        const symbols = report.symbols as { passed: boolean }[];
        const { symbols: _symbols, zones: _zones, tolerance: _tolerance, run: _run, ...rest } = report;
        void [_symbols, _zones, _tolerance, _run];
        return { ...rest, symbolCount: symbols.length, passedCount: symbols.filter((item) => item.passed).length };
      };
      const notFound = { status: 404, body: { detail: 'Report not found' } };
      if (seg.length === 2 && method === 'GET') return ok({ reports: this.reports.filter(visible).map(summary) });
      if (seg.length === 2 && method === 'POST') {
        const allowed = ['requestId', 'name', 'note', 'accountId', 'periodFrom', 'periodTo', 'appVersion', 'currency', 'tolerance', 'run', 'zones', 'symbols', 'archiveGaps'];
        const name = typeof body?.name === 'string' ? body.name.trim() : '';
        if (!body || Object.keys(body).some((key) => !allowed.includes(key)) || !name || name.length > 80
          || typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(body.requestId)
          || !Array.isArray(body.symbols) || !Array.isArray(body.zones) || !body.tolerance || !body.run) {
          return { status: 422, body: { detail: 'Invalid report payload' } };
        }
        // Wie der echte Worker: ein Benutzer speichert nur für eigene Konten (Admin für jedes)
        const own = this.state.accounts.some((a) => String(a.id) === body.accountId && a.owner === principal.id);
        if (principal.role !== 'admin' && !own) return { status: 404, body: { detail: 'Account not found' } };
        const existing = this.reports.find((r) => r.id === body.requestId);
        if (existing) {
          if (existing.owner !== principal.id) return notFound;
          // Wie der echte Worker: dieselbe requestId mit anderem Inhalt ist ein Konflikt
          const { requestId: _id, ...sent } = body;
          void _id;
          const same = Object.entries(sent).every(([key, value]) => JSON.stringify(existing[key]) === JSON.stringify(value));
          return same ? { status: 201, body: { report: existing } } : { status: 409, body: { detail: 'Report request ID already used' } };
        }
        if (this.reports.filter((r) => r.owner === principal.id).length >= 50) return { status: 409, body: { detail: 'Report limit reached (50)' } };
        const { requestId, ...rest } = body;
        const report = { ...rest, name, id: String(requestId), owner: principal.id, workerVersion: 'v0.0.0-mock', createdAt: Math.floor(nowMs() / 1000) };
        const row = { ...report, ...summary(report) };
        this.reports.push(row);
        return { status: 201, body: { report: row } };
      }
      const report = this.reports.find((item) => item.id === seg[2]);
      if (!report || !visible(report)) return notFound;
      if (seg.length === 3 && method === 'GET') return ok({ report: { ...report, ...summary(report) } });
      if (seg.length === 3 && method === 'DELETE') {
        this.reports = this.reports.filter((item) => item !== report);
        return ok({ deleted: report.id });
      }
    }

    // --------------------------------------------------------------- Benutzer (Admin)
    if (path === '/auth/me' && method === 'GET') return ok(principal);
    if (seg[0] === 'users') {
      if (!admin) return forbidden;
      const accountCount = (userId: string) => s.accounts.filter((a) => a.owner === userId).length;
      const publicUser = (u: MockUser) => ({ id: u.id, name: u.name, created_at: u.created_at, account_count: accountCount(u.id) });
      if (path === '/users' && method === 'GET') return ok({ users: s.users.map(publicUser) });
      if (path === '/users' && method === 'POST') {
        const name = String((body as Json | null)?.name ?? '').trim();
        if (!name) return { status: 422, body: { detail: 'name must not be empty' } };
        if (s.users.some((u) => u.name.toLowerCase() === name.toLowerCase())) {
          return { status: 409, body: { detail: `User '${name}' already exists` } };
        }
        const user = this.addUser(name, `u_${s.users.length + 1}`, `issued-key-${s.users.length + 1}`);
        return { status: 201, body: { user: publicUser(user), key: user.key } };
      }
      const user = s.users.find((u) => u.id === seg[1]);
      if (!user) return { status: 404, body: { detail: `User '${seg[1]}' not found` } };
      if (seg[2] === 'key' && method === 'POST') {
        user.key = `${user.key}-renewed`;
        return ok({ user: publicUser(user), key: user.key });
      }
      if (seg.length === 2 && method === 'DELETE') {
        s.users = s.users.filter((u) => u.id !== user.id);
        for (const account of s.accounts) if (account.owner === user.id) account.owner = null;
        return ok({ status: 'deleted', user_id: user.id });
      }
    }

    // --------------------------------------------------------------- Konten
    if (path === '/accounts' && method === 'GET') {
      const visible = admin ? s.accounts : s.accounts.filter((a) => a.owner === principal.id);
      return ok({ accounts: visible.map((a) => ({ ...publicAccount(a, admin), bot_running: Boolean(s.botRunning[String(a.id)]) })) });
    }
    if (path === '/accounts' && method === 'POST') {
      // Kopie: `calls` hält den Body des Aufrufs, den der Test später prüft (unverändert, wie ihn der Browser sandte)
      const account = { ...(body as unknown as StoredAccount) };
      if (!account.password) return { status: 422, body: { detail: 'Password is required' } };
      const existing = s.accounts.find((a) => String(a.id) === String(account.id));
      // Wie accounts.py: Details zum Konto nur, wenn der Aufrufer es sehen darf
      if (existing) return admin || existing.owner === principal.id ? this.duplicate(existing, admin) : this.hiddenDuplicate(existing);
      // Benutzer: Besitzer ist immer man selbst; Admin: aus dem Formular (leer = ohne Besitzer)
      account.owner = admin ? account.owner || null : principal.id;
      if (!admin) {
        // Wie accounts._allowed_mt5_path: der Benutzer schickt den Namen, gespeichert wird der Pfad
        const found = s.mt5Paths.find((p) => terminalName(p) === account.mt5_path);
        if (!found) return { status: 422, body: { detail: 'mt5_path must be an installed MT5 terminal (see scan-mt5)' } };
        account.mt5_path = found;
      }
      s.accounts.push(account);
      return { status: 201, body: { status: 'created', account: publicAccount(account, admin) } };
    }
    if (seg[0] === 'accounts' && seg.length === 2) {
      const idx = s.accounts.findIndex((a) => String(a.id) === seg[1]);
      if (idx < 0) return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      // Wie accounts.py _ensure_bot_stopped: ein laufender Bot wird weder geändert noch gelöscht
      if ((method === 'PUT' || method === 'DELETE') && s.botRunning[seg[1]]) {
        return { status: 409, body: { detail: 'Stop the bot before changing or deleting this account' } };
      }
      if (method === 'PUT') {
        const update = body as unknown as StoredAccount;
        const clash = s.accounts.find((a, i) => i !== idx && String(a.id) === String(update.id));
        if (clash) return this.duplicate(clash, admin);
        // Leeres Passwort = gespeichertes behalten (PR #15)
        const password = update.password || s.accounts[idx].password;
        // Besitzer bleibt; nur der Admin ändert ihn (und nur, wenn das Formular ihn mitsendet)
        const owner = admin && 'owner' in update ? update.owner || null : s.accounts[idx].owner;
        const mt5_path = admin
          ? update.mt5_path
          : [s.accounts[idx].mt5_path, ...s.mt5Paths].find((p) => terminalName(p) === update.mt5_path);
        if (mt5_path === undefined) return { status: 422, body: { detail: 'mt5_path must be an installed MT5 terminal (see scan-mt5)' } };
        s.accounts[idx] = { ...update, mt5_path, password, owner };
        return ok({ status: 'updated', account: publicAccount(s.accounts[idx], admin) });
      }
      if (method === 'DELETE') {
        s.accounts.splice(idx, 1);
        return ok({ status: 'deleted', account_id: seg[1] });
      }
    }

    // --------------------------------------------------------------- Einstellungen
    if (seg[0] === 'settings' && seg.length === 2) {
      const id = seg[1];
      if (method === 'GET') {
        return ok({ account_id: id, settings: forClient(s.settings[id] ?? {}), ...(this.withoutRevision ? {} : { revision: revisionOf(s.settings[id]) }) });
      }
      if (method === 'POST') {
        const previous = toFlat(s.settings[id] ?? {});
        const incoming = unwrapSettings(body);
        const previousRevision = revisionOf(s.settings[id]);
        // Wie settings.update_settings (SET-08): nur eine volle Liste braucht die Version
        if (!this.withoutRevision && ('ZONES' in incoming || 'SYMBOLS' in incoming)) {
          const sent = (body as Json).revision;
          if (sent == null) return { status: 428, body: { detail: 'UI_OUTDATED: reload the page (F5); nothing was saved.' } };
          if (sent !== previousRevision) return { status: 409, body: { detail: 'SETTINGS_CHANGED: the settings were changed elsewhere; nothing was saved. Reload the page.' } };
        }
        if ('ZONES' in incoming) this.zonesPayloads.push(`${method} ${path}`);
        if (symbolsInvalid(incoming)) return { status: 422, body: { detail: 'SYMBOLS' } };
        // Wie settings._check_legacy_mode (ENG-29)
        if ('LEGACY_SETUP_ORDERS' in incoming && !['delete', 'keep'].includes(String(incoming.LEGACY_SETUP_ORDERS))) {
          return { status: 422, body: { detail: 'LEGACY_SETUP_ORDERS: delete | keep' } };
        }
        const error = this.saveSettings(id, previous, incoming);
        if (error) return { status: 422, body: { detail: error } };
        return ok({ status: 'saved', account_id: id, ...this.revisions(id, previousRevision) });
      }
    }
    // Wie settings.update_zone (ZON-11): eine Zone ersetzen/anhängen oder nur is_active, sonst wie das volle Speichern
    if (seg[0] === 'settings' && seg[2] === 'zone' && seg.length === 3 && method === 'POST') {
      const id = seg[1];
      const { id: zoneId, zone, is_active, existing } = (body ?? {}) as { id?: string; zone?: Json; is_active?: boolean; existing?: boolean | null };
      const zoneBroken = zone !== undefined && (zone.id !== zoneId || typeof zone.symbol !== 'string');
      if (!zoneId || (zone === undefined) === (is_active === undefined) || zoneBroken) {
        return { status: 422, body: { detail: 'zone or is_active' } };
      }
      const previousRevision = revisionOf(s.settings[id]);
      const previous = toFlat(unwrapSettings(s.settings[id]));
      const zones = settingsZones(previous).map((z) => ({ ...z }));
      const found = zones.some((z) => z.id === zoneId);
      if (!found && !zone) return { status: 404, body: { detail: 'Zone not found' } };
      if (!found && existing) return { status: 409, body: { detail: 'ZONE_MISSING: this setup was deleted elsewhere; nothing was saved. Reload the page.' } };
      const changed = (z: Json): Json => (zone ? { ...zone } : { ...z, is_active });
      const next: Json[] = zones.map((z): Json => (z.id === zoneId ? changed(z) : z));
      if (!found && zone) next.push({ ...zone });
      const error = this.saveSettings(id, previous, { ZONES: next });
      if (error) return { status: 422, body: { detail: error } };
      return ok({ status: 'saved', account_id: id, zone_ids: settingsZones(s.settings[id]).map((z) => z.id), ...this.revisions(id, previousRevision) });
    }
    if (seg[0] === 'ui-state' && seg.length === 2) {
      const id = seg[1];
      if (method === 'POST') {
        const payload = unwrapSettings(body);
        const incoming = ((payload.states as Json | undefined) ?? payload) as Record<string, string>;
        const states = { ...(s.uiState[id] ?? {}) };
        for (const [k, v] of Object.entries(incoming)) {
          if (/^\d+$/.test(k)) states[k] = String(v).toUpperCase();
        }
        s.uiState[id] = states;
        return ok({ status: 'saved', account_id: id, states });
      }
      if (method === 'GET') return ok({ account_id: id, states: s.uiState[id] ?? {} });
    }
    // FRM-77: Spiegel von worker_python/src/api/entered_trades.py (an die Kennung des Schlüssels gebunden)
    // FRM-79: elle MT5 pozisyonları ve bağlar
    if (seg[0] === 'me' && (seg[1] === 'positions' || (seg[1] === 'entered-trades' && seg[2] === 'links'))) {
      return handleEnteredPositions(s.enteredMt5, principal.id, method, seg, url.searchParams, body as Record<string, unknown> | null);
    }
    if (seg[0] === 'me' && seg[1] === 'entered-trades') {
      return handleEnteredTrades(s.enteredTrades, principal.id, method, seg, url.searchParams, body as Record<string, unknown> | null);
    }
    // USR-09: Spiegel von worker_python/src/api/user_prefs.py (jede Rolle, an die Kennung des Schlüssels gebunden)
    if (seg[0] === 'me' && seg[1] === 'prefs' && seg.length === 2 && method === 'GET') {
      return ok({ user_id: principal.id, prefs: this.userPrefs[principal.id] ?? {} });
    }
    if (seg[0] === 'me' && seg[1] === 'prefs' && seg.length === 3 && method === 'PUT') {
      const value = (body as { value?: unknown } | null)?.value;
      if (!/^[a-z0-9_-]{1,40}$/.test(seg[2]) || !value || typeof value !== 'object' || Array.isArray(value)) return { status: 422, body: { detail: 'invalid user pref' } };
      if (prefBytes(value) > MAX_PREF_BYTES) return { status: 413, body: { detail: 'value too large' } };
      if (this.userPrefsFail) return { status: 500, body: { detail: 'user prefs failed' } };
      this.userPrefs[principal.id] = { ...(this.userPrefs[principal.id] ?? {}), [seg[2]]: value as Json };
      return ok({ user_id: principal.id, key: seg[2], value });
    }
    // USR-11: Spiegel von POST /api/me/prefs/import-account/{id} (einmalige Übernahme der Konto-Werte)
    if (seg[0] === 'me' && seg[1] === 'prefs' && seg[2] === 'import-account' && seg.length === 4 && method === 'POST') {
      this.importCalls.push(seg[3]);
      if (!s.accounts.some((a) => String(a.id) === seg[3])) return { status: 404, body: { detail: `Account '${seg[3]}' not found` } };
      const own = this.userPrefs[principal.id] ?? {};
      const account = this.uiPrefs[seg[3]] ?? {};
      const imported = ['news_filter', 'news_alerts'].filter((k) => !(k in own) && account[k] && typeof account[k] === 'object');
      for (const k of imported) own[k] = account[k];
      if (imported.length) this.userPrefs[principal.id] = own;
      return ok({ user_id: principal.id, imported, prefs: own });
    }
    // NWS-02: Spiegel von worker_python/src/api/ui_prefs.py
    if (seg[0] === 'ui-prefs' && seg.length === 2 && method === 'GET') return ok({ account_id: seg[1], prefs: this.uiPrefs[seg[1]] ?? {} });
    if (seg[0] === 'ui-prefs' && seg.length === 3 && method === 'PUT') {
      const value = (body as { value?: unknown } | null)?.value;
      if (!/^[a-z0-9_-]{1,40}$/.test(seg[2]) /* wie fullmatch */ || !value || typeof value !== 'object' || Array.isArray(value)) return { status: 422, body: { detail: 'invalid ui pref' } };
      if (this.uiPrefsFail) return { status: 500, body: { detail: 'ui prefs failed' } };
      this.uiPrefs[seg[1]] = { ...(this.uiPrefs[seg[1]] ?? {}), [seg[2]]: value as Json };
      return ok({ account_id: seg[1], key: seg[2], value });
    }
    // NWS-01: Spiegel von worker_python/src/api/news.py (jede Rolle, nicht an ein Konto gebunden)
    if (seg[0] === 'news' && seg[1] === 'events' && method === 'GET') {
      const levels = (url.searchParams.get('impact') ?? '').split(',').map((v) => v.trim()).filter(Boolean);
      const codes = (url.searchParams.get('currencies') ?? '').split(',').map((v) => v.trim().toUpperCase()).filter(Boolean);
      const lang = url.searchParams.get('lang') ?? '';
      const events = this.newsEvents
        .map((e): Json => {
          const titles = (e.titles ?? {}) as Record<string, string>;
          return { ...e, title: titles[lang] ?? titles.en ?? Object.values(titles)[0] ?? e.title };
        })
        .filter((e) => (levels.length ? levels.includes(String(e.importance)) : true))
        .filter((e) => (codes.length ? codes.includes(String(e.currency)) : true))
        .sort((a, b) => String(a.time).localeCompare(String(b.time)));
      return ok({ events, languages: ['de', 'en', 'tr'], stale: this.newsStale, available: this.newsAvailable, source: 'mt5', generated_at: '2026-11-10T12:00:00Z' });
    }

    if (seg[0] === 'formation-history' && (seg.length === 2 || seg.length === 3)) {
      if (method === 'POST' && seg[2] === 'sync') {
        const b = body as Record<string, unknown> | null;
        this.formationHistorySyncs.push({ symbol: String(b?.symbol), scanned_from: Number(b?.scanned_from), scanned_to: Number(b?.scanned_to), trades: Array.isArray(b?.trades) ? b.trades.length : 0 });
      }
      return handleFormationHistory(s.formationHistory, (id) => s.accounts.some((a) => String(a.id) === id), method, seg, url.searchParams, body as Record<string, unknown> | null);
    }
    if (seg[0] === 'favorites') {
      // Wie favorites.py: GET liefert die Liste, PUT ersetzt sie (Tippfehler im Inhalt = 422)
      const id = seg[1];
      if (method === 'PUT') {
        const list = (body as Json | null)?.symbols;
        if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.length >= 1 && x.length <= 40)) {
          return { status: 422, body: { detail: 'invalid favorites' } };
        }
        if (!s.accounts.some((a) => String(a.id) === id)) return { status: 404, body: { detail: `Account '${id}' not found` } };
        s.favorites[id] = [...new Set(list as string[])];
      }
      return ok({ status: 'success', account_id: id, symbols: s.favorites[id] ?? [] });
    }
    if (seg[0] === 'symbols' && method === 'GET') {
      // Wie symbols.py: leere Liste + „error“, wenn MT5 die Symbole nicht liefern konnte
      if (s.symbolsError) return ok({ status: 'success', account_id: seg[1], symbols: [], error: s.symbolsError });
      return ok({ status: 'success', account_id: seg[1], symbols: s.symbolsByAccount[seg[1]] ?? s.symbols });
    }

    // --------------------------------------------------------------- Analyse (market.py)
    if (seg[0] === 'market' && seg[2] === 'clock' && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) {
        return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      }
      // Wie market.py: ohne sichere Messung (Markt zu) der protokollierte Abstand, sonst keiner
      if (!s.brokerClockReliable) {
        const logged = s.brokerLogOffset;
        if (logged !== null) {
          return ok({ account_id: seg[1], reliable: false, offset_sec: logged, offset_hours: logged / 3600, server_now: nowMs() / 1000 + logged, cached: true, source: 'log' });
        }
        return ok({ account_id: seg[1], reliable: false, offset_sec: null, offset_hours: null, server_now: null, cached: false });
      }
      const now = nowMs() / 1000;
      const offset = s.brokerOffset;
      return ok({
        account_id: seg[1],
        offset_sec: offset,
        offset_hours: offset / 3600,
        raw_sec: offset - 2,
        reliable: true,
        source_symbol: 'USOUSD',
        measured_at: now,
        server_now: now + offset,
        cached: false,
      });
    }

    if (seg[0] === 'market' && seg[2] === 'rates' && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) {
        return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      }
      const source = url.searchParams.get('source');
      if (source) {
        if (!source.startsWith('csv:')) return { status: 400, body: { detail: 'source must be csv:<import_id>' } };
        return this.csvRates(seg[1], source.slice('csv:'.length), url.searchParams, principal);
      }
      if (s.ratesError) return { status: s.ratesError.status, body: { detail: s.ratesError.detail } };
      // Wie der Worker (api/market.py): from >= 0, to > 0, from < to; sonst 422
      const fromQ = Number(url.searchParams.get('from')), toQ = Number(url.searchParams.get('to'));
      if (!(fromQ >= 0) || !(toQ > 0)) return { status: 422, body: { detail: 'from >= 0 und to > 0 nötig' } };
      if (s.ratesErrorSymbols.includes(url.searchParams.get('symbol') ?? '')) return { status: 500, body: { detail: 'MT5 error' } };
      if (url.searchParams.get('tick_spread') === '1' && (url.searchParams.get('timeframe') ?? 'M1') !== 'M1') {
        return { status: 400, body: { detail: 'tick_spread yalnız M1 için' } };
      }
      if (url.searchParams.get('tick_replay') === '1' && url.searchParams.get('tick_spread') !== '1') {
        return { status: 400, body: { detail: 'tick_replay tick_spread ister' } };
      }
      return ok(this.rates(seg[1], url.searchParams));
    }

    // BKT-23, wie market.py replay_minutes: Minuten aus start + Abständen m, Spalten t/kind/off/ms/b/a (Punkte 0,001 wie /rates)
    if (seg[0] === 'market' && seg[2] === 'replay' && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) {
        return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      }
      const start = Number(url.searchParams.get('start'));
      const diffs = (url.searchParams.get('m') ?? '').split(',');
      if (!url.searchParams.get('symbol') || !(start >= 0) || start % 60 !== 0 || diffs.length === 0 || diffs.length > 2000 || diffs.some((d) => !/^\d+$/.test(d))) {
        return { status: 400, body: { detail: 'start/m ungültig' } };
      }
      this.replayRequests.push(url.searchParams.toString());
      let at = start;
      const cols = { t: [] as number[], kind: [] as string[], off: [0], ms: [] as number[], b: [] as number[], a: [] as number[] };
      for (const d of diffs) {
        at += Number(d) * 60;
        const ticks = this.replayTicks[at];
        if (!ticks) continue;
        cols.t.push(at);
        cols.kind.push('T');
        for (const [ms, bid, ask] of ticks) {
          cols.ms.push(ms);
          cols.b.push(Math.round(bid / 0.001));
          cols.a.push(Math.round(ask / 0.001));
        }
        cols.off.push(cols.ms.length);
      }
      return ok({ account_id: seg[1], symbol: url.searchParams.get('symbol'), ...cols, missing: [] });
    }

    // Wie market.py quotes: je Symbol letzter Preis, Vortagsschluss und Stellen; null = unbekannt
    if (seg[0] === 'market' && seg[2] === 'quotes' && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) {
        return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      }
      const names = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean);
      if (names.length === 0) return { status: 400, body: { detail: 'Sembol listesi boş' } };
      const quotes = Object.fromEntries(names.map((n) => [n, n in s.quotes ? s.quotes[n] : { last: 1.1, prev_close: 1.0, digits: 5 }]));
      return { ...ok({ account_id: seg[1], quotes }), delayMs: s.quotesDelayMs };
    }

    // Wie market.py calc_context (TLS-01): Konto- und Margendaten für den Grid-Risiko-Rechner; nur lesend
    if (seg[0] === 'market' && seg[2] === 'calc-context' && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) {
        return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      }
      const name = url.searchParams.get('symbol') ?? '';
      const sym = s.symbols.find((x) => x.name === name);
      if (!sym) return { status: 404, body: { detail: `[SYMBOL] ${name} bu hesapta bulunamadı.` } };
      const { balance, leverage, bid, ask, marginNull } = s.calcContext;
      const margin = marginNull ? null : (ask * (sym.trade_contract_size ?? 1)) / leverage;
      return ok({
        account_id: seg[1], symbol: name, balance, leverage, currency: 'USD', margin_so_so: 50, margin_so_mode: 0,
        bid, ask, margin_per_lot: margin, margin_price: marginNull ? null : ask,
      });
    }

    // --------------------------------------------------------------- CSV-Import (market.py, BKT-05)
    if (seg[0] === 'market' && seg[2] === 'imports') {
      return this.csvImports(method, seg, body, principal);
    }

    if (seg[0] === 'history' && seg[2] === 'deals' && method === 'GET') {
      const account = s.accounts.find((a) => String(a.id) === seg[1]);
      if (!account) return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      return ok(this.deals(seg[1], url.searchParams));
    }

    if (seg[0] === 'history' && seg[2] === 'orders' && method === 'GET') {
      const account = s.accounts.find((a) => String(a.id) === seg[1]);
      if (!account) return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      return ok(this.liveOrders(seg[1], url.searchParams));
    }

    if (seg[0] === 'bot' && seg[2] === 'turns' && seg.length === 3 && method === 'GET') {
      if (!s.accounts.some((a) => String(a.id) === seg[1])) return { status: 404, body: { detail: `Account '${seg[1]}' not found` } };
      const from = Number(url.searchParams.get('from'));
      const to = Number(url.searchParams.get('to') ?? Date.now());
      if (to - from > 2 * 86400 * 1000) return { status: 422, body: { detail: 'Range is limited to 2 days' } };
      const rows = (s.botTurns[seg[1]] ?? []).filter((r) => r[0] >= from && r[0] < to).sort((a, b) => a[0] - b[0]);
      return ok({
        account_id: seg[1], from, to, count: rows.length, t0: rows[0]?.[0] ?? null,
        dt: rows.slice(1).map((r, i) => r[0] - rows[i][0]), dur: rows.map((r) => r[1]), kind: rows.map((r) => r[2]), pre: rows.map((r) => r[3]),
        snap: rows.map((r) => r[4] ?? null), nsl: rows.map((r) => r[5] ?? null), z0: rows.map((r) => r[6] ?? null), nsl0: rows.map((r) => r[7] ?? null),
      });
    }

    // --------------------------------------------------------------- Bot
    const accountId = url.searchParams.get('account_id') ?? '';
    if (path === '/start' && method === 'POST') {
      if (!s.accounts.some((a) => String(a.id) === accountId)) {
        return { status: 404, body: { detail: `Account '${accountId}' not found` } };
      }
      s.botRunning[accountId] = true;
      return ok({ status: 'success', message: `MT5 Connected and Bot started for ${accountId}` });
    }
    if (path === '/stop' && method === 'POST') {
      s.botRunning[accountId] = false;
      return ok({ status: 'success', message: `Bot stopped for ${accountId}` });
    }

    // --------------------------------------------------------------- Logs
    if (seg[0] === 'logs' && seg.length === 2) {
      const id = seg[1];
      if (method === 'DELETE') {
        s.robotLog[id] = [];
        s.mt5Log[id] = [];
        return ok({ status: 'success', message: 'Logs cleared' });
      }
      if (method === 'GET') {
        const running = Boolean(s.botRunning[id]);
        const stored = s.metrics[id];
        // Wie logs.py: ohne Metrikdatei null (frisches Konto), sonst mt5_connected nur bei laufendem Bot
        const metrics = stored ? { ...stored, ...(running ? {} : { mt5_connected: false }) } : null;
        const lines = Number(url.searchParams.get('lines') || 100);
        // wie worker_python/src/api/logs.py: zone_id (wiederholbar) süzt den Robot-Log auf "[Z:<id>] "
        const tags = url.searchParams.getAll('zone_id').map((zoneId) => `[Z:${zoneId}] `);
        const robot = (s.robotLog[id] ?? []).filter((l) => tags.length === 0 || tags.some((tag) => l.includes(tag)));
        return ok({
          robot_log: robot.slice(-lines),
          mt5_log: (s.mt5Log[id] ?? []).slice(-lines),
          metrics,
          bot_running: running,
        });
      }
    }

    // --------------------------------------------------------------- System
    if (path === '/system/platform' && method === 'GET') {
      return ok({ platform: s.platform, is_windows: s.platform === 'win32' });
    }
    if (path === '/system/scan-mt5' && method === 'GET') {
      const paths = s.platform === 'win32' ? s.mt5Paths : [];
      return ok({ paths: admin ? paths : paths.map(terminalName), platform: s.platform });
    }
    if (path === '/system/update/check' && method === 'GET') {
      if (!admin) return forbidden;
      return ok({ ...s.update });
    }
    if (path === '/system/update' && method === 'POST') {
      if (!admin) return forbidden;
      s.update = { ...s.update, has_update: false, local_ver: s.update.remote_ver };
      return ok({ status: 'success', message: 'Güncelleme tamamlandı', restarting: false });
    }
    if (path === '/system/worker/status' && method === 'GET') {
      if (!admin) return forbidden;
      return ok({
        version: s.update.local_ver,
        uptime_sec: 7500,
        supervised: true,
        bots_running: 1,
        bots_total: s.accounts.length,
        auto_update: {
          enabled: true,
          interval_minutes: 5,
          result: 'up_to_date',
          detail: s.update.local_ver,
          checked_at: 1793491200,
        },
      });
    }
    if (path === '/system/worker/log' && method === 'GET') {
      if (!admin) return forbidden;
      return ok({ lines: ['\u001b[32mINFO\u001b[0m:     Application startup complete.'] });
    }
    if (path === '/system/restart' && method === 'POST') {
      if (!admin) return forbidden;
      return ok({ status: 'success', restarting: true });
    }
    return null;
  }

  private hiddenDuplicate(existing: StoredAccount): Reply {
    return { status: 409, body: { detail: `Account '${existing.id}' already exists` } };
  }

  private duplicate(existing: StoredAccount, admin: boolean): Reply {
    return {
      status: 409,
      body: {
        detail: {
          type: 'https://auto-grid.io/errors/duplicate-account',
          title: 'Duplicate Account',
          status: 409,
          code: 'DUPLICATE_ACCOUNT',
          detail: `Account '${existing.id}' already exists`,
          existing_account: publicAccount(existing, admin),
        },
      },
    };
  }
}

/** Test-Uhr: mit E2E_FAKE_NOW (ISO) läuft der Mock wie der Browser auf einer festen Uhrzeit. */
export function nowMs(): number {
  const fake = fakeNowOverride ?? process.env.E2E_FAKE_NOW;
  return fake ? new Date(fake).getTime() : Date.now();
}

/** Pro Test festgelegte Uhr (Option `fakeNow` in test.ts); Vorrang vor E2E_FAKE_NOW. Ein Playwright-Worker führt Tests nacheinander aus. */
let fakeNowOverride: string | null = null;
export function setFakeNow(iso: string | null): void {
  fakeNowOverride = iso;
}
