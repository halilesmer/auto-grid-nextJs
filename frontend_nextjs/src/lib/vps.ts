/**
 * VPS-Fernsteuerung: gemeinsame Aktionen und Typen für die Seite /vps (Client) und die
 * Route /api/vps/[action] (Server, führt worker_python/ops/windows/vps.ps1 per SSH aus).
 * Kein Worker-Aufruf: läuft nur über den lokalen Next.js-Server auf dem Mac.
 */

export const VPS_ACTIONS = {
  status: { method: 'GET', timeoutMs: 30_000 },
  'check-update': { method: 'GET', timeoutMs: 90_000 },
  logs: { method: 'GET', timeoutMs: 30_000 },
  restart: { method: 'POST', timeoutMs: 30_000 },
  // Admin-Reste beenden (auch Bots/MT5), dann wie restart
  'fix-elevated': { method: 'POST', timeoutMs: 60_000 },
  // Windows-Dienst cloudflared (Cloudflare-Tunnel) neu starten
  'restart-tunnel': { method: 'POST', timeoutMs: 30_000 },
  // Worker macht git pull + ggf. pip install: kann dauern
  update: { method: 'POST', timeoutMs: 330_000 },
  reboot: { method: 'POST', timeoutMs: 30_000 },
} as const;

export type VpsAction = keyof typeof VPS_ACTIONS;

// cloudflared = Log des Tunnel-Dienstes, tunnel = Log des Tunnel-Watchdogs (tunnel_watchdog.log)
export const VPS_LOGS = ['worker', 'cloudflared', 'update', 'tunnel'] as const;
export type VpsLog = (typeof VPS_LOGS)[number];

export function isVpsAction(value: string): value is VpsAction {
  return Object.prototype.hasOwnProperty.call(VPS_ACTIONS, value);
}

export function isVpsLog(value: string): value is VpsLog {
  return (VPS_LOGS as readonly string[]).includes(value);
}

// uvicorn färbt seine Konsole (ESC[32mINFO ESC[0m), die landen 1:1 in worker_console.log
const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(line: string): string {
  return line.replace(ANSI_ESCAPE, '');
}

/**
 * ChartFo-Prozess, der mit Administratorrechten läuft (höhere Integritätsstufe als die
 * Desktop-Sitzung). Der normale Worker kann ihn weder sehen noch beenden.
 */
export interface VpsElevatedProcess {
  pid: number;
  role: string;
  account: string;
}

/**
 * Selbstheilung (ops/windows/tunnel_watchdog.ps1, Aufgabe ChartFo-Tunnel): prüft alle 5 min den
 * Dienst cloudflared (lokal), die öffentliche Adresse stündlich, startet den Dienst neu und rebootet
 * den VPS nach mehreren Fehlschlägen.
 */
export interface VpsTunnelWatchdog {
  failures: number;
  /** Minuten seit der letzten Prüfung (vom VPS berechnet); groß = Aufgabe läuft nicht mehr */
  check_age_minutes: number | null;
  /** Zeiten in UTC (ISO mit Z) */
  last_check: string | null;
  last_ok: string | null;
  /** ok | tunnel-down | worker-down | update-running | grace | no-service | no-session */
  last_result: string;
  /** wait | restart-tunnel | restart-all | reboot | error: … */
  last_action: string;
  /** Zeitpunkte automatischer Reboots der letzten 7 Tage */
  reboots: string[];
}

interface VpsTaskInfo {
  exists: boolean;
  state?: string;
  last_run?: string | null;
  last_result?: number;
}

export interface VpsCloudflared {
  installed: boolean;
  /** Dienststatus (Running, Stopped, …); null ohne Dienst */
  status: string | null;
  /** /ready des Dienstes meldet 200 = mit Cloudflare verbunden */
  ready: boolean;
  ready_port: number | null;
  hostname_set: boolean;
}

/** Ergebnis der automatischen Windows-Anmeldung beim letzten Hochfahren (vps.ps1, Get-AutologonCheck); Zeiten in UTC */
export interface VpsAutologonCheck {
  /** Zeitpunkt des Hochfahrens; das Feld boot_time des Status ist Ortszeit des VPS und taugt nicht zum Vergleich */
  booted_at: string;
  /** Windows-Fehlercode: 0 = angemeldet, 1326 = Kennwort falsch, null = kein Eintrag gefunden */
  code: number | null;
  at: string | null;
  /** Letzte Änderung des Windows-Kennworts */
  password_changed_at: string | null;
  /** Wann setup_vps.ps1 das Kennwort zuletzt gespeichert hat; null, solange es ohne diese Angabe lief */
  saved_at: string | null;
  setup_script: string;
}

export interface VpsStatus {
  ok: true;
  hostname: string;
  version: string;
  /** updated_at (UTC-ISO): wann HEAD zuletzt bewegt wurde; fehlt bei älteren vps.ps1-Ständen */
  git: { branch: string; commit: string; updated_at?: string | null };
  worker: { listening: boolean; reachable: boolean; error: string | null };
  worker_watchdog: boolean;
  /** Cloudflare-Tunnel (Dienst cloudflared); die Adresse wird nie geliefert, nur ob sie gesetzt ist */
  cloudflared: VpsCloudflared;
  bots: { pid: number; account: string }[];
  /** fehlt bei älteren vps.ps1-Ständen */
  elevated?: VpsElevatedProcess[];
  mt5_terminals: number;
  session_active: boolean;
  autologon: boolean;
  /** fehlt bei älteren vps.ps1-Ständen, null = nicht lesbar */
  autologon_check?: VpsAutologonCheck | null;
  auto_update_minutes: string | null;
  /** tunnel fehlt bei älteren vps.ps1-Ständen */
  tasks: { start: VpsTaskInfo; update: VpsTaskInfo; tunnel?: VpsTaskInfo };
  /** Zustand von tunnel_watchdog.ps1; null, solange er nie lief, fehlt bei älteren vps.ps1-Ständen */
  tunnel_watchdog?: VpsTunnelWatchdog | null;
  boot_time: string;
  uptime_minutes: number;
}

/**
 * ok: letzte Anmeldung gelang · failed: gescheitert, niemand angemeldet · risky: gescheitert, Sitzung von Hand geöffnet ·
 * untested: Kennwort seitdem neu gespeichert, noch kein Neustart · changed: Windows-Kennwort geändert, aber nicht gespeichert ·
 * incomplete: automatische Anmeldung aus oder Startaufgabe fehlt · unknown: Ergebnis nicht lesbar
 */
export type AutostartState = 'ok' | 'failed' | 'risky' | 'untested' | 'changed' | 'incomplete' | 'unknown';

export function autostartState(status: VpsStatus): AutostartState {
  if (!status.autologon || !status.tasks.start.exists) return 'incomplete';
  const check = status.autologon_check;
  if (!check) return 'unknown';
  const ms = (iso: string | null) => (iso ? Date.parse(iso) : 0);
  const saved = ms(check.saved_at);
  const changed = ms(check.password_changed_at);
  if (saved > ms(check.booted_at)) return changed > saved ? 'changed' : 'untested';
  if (check.code == null) return saved && changed > saved ? 'changed' : 'unknown';
  if (check.code !== 0) return status.session_active ? 'risky' : 'failed';
  return changed > ms(check.at) ? 'changed' : 'ok';
}

/** Nach einem Neustart käme der Worker nicht von selbst zurück. */
export function autostartAtRisk(state: AutostartState): state is 'failed' | 'risky' | 'changed' {
  return state === 'failed' || state === 'risky' || state === 'changed';
}

/** Zeile für die PowerShell auf dem VPS: öffnet setup_vps.ps1 als Administrator und fragt das Windows-Kennwort ab. */
export function savePasswordCommand(setupScript: string): string {
  const path = setupScript.replace(/'/g, "''");
  return `Start-Process powershell -Verb RunAs -ArgumentList '-NoExit -ExecutionPolicy Bypass -File "${path}" -SkipRepoOwnership -SkipTunnelWatchdog -SkipCloudflared'`;
}

/** auto_update in GET /system/worker/status (worker_python/src/utils/auto_updater.py, status()) */
export interface AutoUpdateStatus {
  enabled: boolean;
  interval_minutes: number;
  result: 'on' | 'off' | 'other_branch' | 'up_to_date' | 'local_commits' | 'check_failed' | 'pull_failed' | null;
  detail: string;
  /** Unix-Sekunden des letzten Laufs */
  checked_at: number | null;
}

export type AutoUpdateState =
  | 'current'
  | 'pending'
  | 'offInterval'
  | 'offUnsupervised'
  | 'otherBranch'
  | 'localCommits'
  | 'checkFailed'
  | 'pullFailed'
  | 'overdue'
  | 'unknown';

const AUTO_UPDATE_RESULT_STATE: Record<NonNullable<AutoUpdateStatus['result']>, AutoUpdateState> = {
  on: 'pending',
  // enabled gerade erst wieder an: der Worker hat seit „Aus“ noch nicht geprüft
  off: 'pending',
  other_branch: 'otherBranch',
  up_to_date: 'current',
  local_commits: 'localCommits',
  check_failed: 'checkFailed',
  pull_failed: 'pullFailed',
};

// Wie SELF_HEAL_STALE_MINUTES: ein ausgefallener Lauf ist normal, drei in Folge nicht
const OVERDUE_INTERVALS = 3;
const OVERDUE_MIN_MINUTES = 15;

/** Minuten seit dem letzten Lauf; `readAtMs` ist der Zeitpunkt, zu dem der Status gelesen wurde. */
export function autoUpdateAgeMinutes(status: AutoUpdateStatus, readAtMs: number): number | null {
  if (status.checked_at == null) return null;
  return Math.max(0, Math.floor((readAtMs / 1000 - status.checked_at) / 60));
}

export function autoUpdateState(status: AutoUpdateStatus | null, readAtMs: number): AutoUpdateState {
  if (!status) return 'unknown';
  // Vor „überfällig“: ohne Neustart-Schleife läuft die Schleife nicht, der alte Stempel ist kein Fehler
  if (!status.enabled) return status.interval_minutes > 0 ? 'offUnsupervised' : 'offInterval';
  const age = autoUpdateAgeMinutes(status, readAtMs);
  if (age != null && age > Math.max(OVERDUE_MIN_MINUTES, OVERDUE_INTERVALS * status.interval_minutes)) return 'overdue';
  if (!status.result) return 'pending';
  // Frontend und Worker aktualisieren getrennt: ein neuerer Worker kann weitere Werte liefern
  return AUTO_UPDATE_RESULT_STATE[status.result] ?? 'unknown';
}

export interface VpsUpdateCheck {
  ok: boolean;
  has_update: boolean;
  local_ver: string;
  remote_ver: string;
  error?: string | null;
}

export interface VpsLogResult {
  ok: true;
  log: VpsLog;
  lines: string[];
  note?: string;
}

/**
 * Fehler der Route /api/vps/[action] tragen zusätzlich einen Code (+ Parameter): der Client übersetzt sie über
 * `vps.err.<code>`; `error` bleibt der deutsche Klartext für alte Clients und Tests.
 */
export const VPS_ERROR_CODES = [
  'localOnly',
  'badOrigin',
  'disabled',
  'unknownAction',
  'wrongMethod',
  'unknownLog',
  'repoPath',
  'badArg',
  'botsElevated',
  'timeout',
  'noSsh',
  'sshFailed',
  'unexpected',
] as const;
export type VpsErrorCode = (typeof VPS_ERROR_CODES)[number];
export type VpsErrorParams = Record<string, string | number>;

export function isVpsErrorCode(value: unknown): value is VpsErrorCode {
  return typeof value === 'string' && (VPS_ERROR_CODES as readonly string[]).includes(value);
}

export interface VpsActionResult {
  ok: boolean;
  message?: string;
  error?: string;
  code?: VpsErrorCode;
  params?: VpsErrorParams;
  /** botsElevated: aktuelle Liste der Admin-Prozesse (Bots/MT5 laufen mit Adminrechten) */
  elevated?: VpsElevatedProcess[];
  via?: 'worker' | 'task';
  restarting?: boolean;
}
