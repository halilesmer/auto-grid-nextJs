/**
 * Zustand des Bots zwischen den Durchläufen, je Backtest-Lauf eine Instanz (kein globaler Zustand).
 * Quelle: worker_python/src/core/state.py (GridState), src/core/clock.py, src/utils/trade_utils.py
 * (TradeState) und die Datei ui_state_<konto>.json (hier `uiStates`).
 *
 * Logs: statt der türkischen Texte des Bots ein Code mit Werten; der Run-Log (B4) übersetzt sie.
 */

import { SpreadGuard } from './spreadGuard';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface EngineLogEntry {
  level: LogLevel;
  code: string;
  params?: Record<string, unknown>;
}

export interface PlacedOrder {
  magic: number;
  placedAt: number;
  price: number;
}

export interface FractalTrack {
  doneKey: string;
  side: 'U' | 'D';
  barTime: number;
}

export interface FractalLogged {
  zone: number;
  /**
   * Zeit des Fraktals bei Logs zu einem Fraktal einer Seite, sonst null. Python erkennt diese Schlüssel am
   * Aufbau (zone, seite, …, zeit); fällt das Fraktal aus dem Fenster, löscht der Durchlauf den Eintrag.
   */
  fractalTime: number | null;
  value: unknown;
}

export class EngineState {
  readonly spreadGuard = new SpreadGuard();
  /** Zone → PAUSE/START/AUTO_CLEAR/CLEAR (active_zones_state) */
  readonly activeZonesState = new Map<number, string>();
  /** Zonen (Magic), in die der Kurs eingetreten ist; nur dort zählt ein Ausstieg (entered_zones, 1227-A3.5) */
  readonly enteredZones = new Set<number>();
  /** Zone → abgelehnte Orders in Folge (consecutive_errors) */
  readonly consecutiveErrors = new Map<number, number>();
  /** Positions-ID → Volumen der eröffnenden Order (opening_volumes) */
  readonly openingVolumes = new Map<number, number>();
  /** Zone → Positionszahl bei der letzten Warnung „Höchstzahl erreicht“ */
  readonly limitWarnedZones = new Map<number, number>();
  /** Zone → gemeldeter Grund eines ungültigen Grid-Schritts (invalid_step_logged) */
  readonly invalidStepLogged = new Map<number, string>();
  /** Ticket → "tp|sl", für das die Warnung „TP/SL auf der falschen Seite“ schon kam */
  readonly tpslBlockedLogged = new Map<number, string>();
  /** "zone|BUY" → Zeit der letzten Sofort-Einstiegs-Order (30-s-Bremse) */
  readonly instantEntrySent = new Map<string, number>();
  /** Vom Bot gesetzte Pending Orders: Ticket → (Magic, Zeit, Preis) */
  readonly placedOrders = new Map<number, PlacedOrder>();
  /** Zone → Zeiten von außen gelöschter Orders (gleitendes Fenster) */
  readonly vanishedTimes = new Map<number, number[]>();
  /** Schon gemeldete Lot-Anhebungen (config._lot_raised_logged): nur einmal loggen */
  readonly lotRaisedLogged = new Set<string>();
  /** Vom Bot selbst gelöschte Fraktal-Orders */
  readonly fractalOwnCancels = new Set<number>();
  /** Zone → Ticket → Fraktal der Order (fractal_tracked) */
  readonly fractalTracked = new Map<number, Map<number, FractalTrack>>();
  /**
   * Schlüssel "zone:symbol:tf:seite" → Zeiten erledigter Fraktale (fractal_done). Im Bot liegt das in
   * fractal_state_<konto>.json; ein Backtest-Lauf beginnt wie ein frischer Bot ohne diese Datei.
   */
  readonly fractalDone = new Map<string, Set<number>>();
  /** Einmal-Logs des Fraktal-Modus: Schlüssel → zuletzt gemeldeter Wert (fractal_logged) */
  readonly fractalLogged = new Map<string, FractalLogged>();
  /** Inhalt von ui_state_<konto>.json; null = Datei gibt es nicht */
  uiStates: Record<string, string> | null = null;

  // TradeState
  algoTradingDisabled = false;
  lastErrorMessage = '';
  lastOrderTicket = 0;
  /** Retcode der letzten Ablehnung (TradeState.last_retcode); 0 = keiner */
  lastRetcode = 0;
  /** Symbol → Zeit, bis zu der nach 10018 keine Order gesendet wird (market_closed_until, ENG-32) */
  readonly marketClosedUntil = new Map<string, number>();
  /** Symbol → Zeit, bis zu der nach 10018 beim Löschen kein neuer Versuch kommt (cancel_closed_until, ENG-33) */
  readonly cancelClosedUntil = new Map<string, number>();
  /**
   * Zone (Magic) → Zielseite und Zeit des nächsten Versuchs: Schließen beim Zonenausstieg, das der Broker abgelehnt hat
   * (exit_close_pending, ENG-10)
   */
  readonly exitClosePending = new Map<number, { target: unknown; retryAt: number }>();
  /** Pause nach 10018 in Sekunden (MARKET_CLOSED_CHECK_INTERVAL) */
  readonly MARKET_CLOSED_CHECK_INTERVAL = 60;

  constructor(
    /** Simulierte Uhr in Sekunden (clock.monotonic und clock.wall) */
    readonly now: () => number,
    private readonly sink: (entry: EngineLogEntry) => void = () => {},
  ) {}

  /**
   * Früheste Zeit nach `now`, zu der eine 10018-Pause endet (Order, Löschen, Schließen beim Zonenausstieg); null = keine
   * läuft (der Lauf weckt den Bot dann)
   */
  nextClosedRetry(now: number): number | null {
    let next: number | null = null;
    const consider = (until: number) => {
      if (until > now && (next === null || until < next)) next = until;
    };
    for (const until of this.marketClosedUntil.values()) consider(until);
    for (const until of this.cancelClosedUntil.values()) consider(until);
    for (const pending of this.exitClosePending.values()) consider(pending.retryAt);
    return next;
  }

  log(level: LogLevel, code: string, params?: Record<string, unknown>): void {
    this.sink({ level, code, params });
  }

  /** Schreibt einen Zonen-Zustand in die „Datei“ ui_state (wie bg_states[str(idx)] = …) */
  writeUiState(zoneIdx: number, value: string): void {
    this.uiStates = { ...(this.uiStates ?? {}), [String(zoneIdx)]: value };
  }
}
