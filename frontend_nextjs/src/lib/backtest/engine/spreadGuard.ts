/**
 * ENG-31: Spread-Entscheidungen wie core/spread_guard.py; keine zukünftigen Daten.
 * Die Simulation hat nur eine Uhr: die Messung der Brokerzeit (core/broker_clock.py) gibt es hier nicht.
 */
import { spreadGuardError, type SpreadGuardSettings, type SpreadGuardStatus } from '@/lib/spreadGuardSettings';
import { extractZoneConfig, InvalidZoneConfigError } from './config';
import type { SymbolInfos } from './helpers';
import { pyRound } from './pyRound';
import type { EngineState } from './state';
import type { Broker, Tick, ZoneDict } from './types';
import { zoneMagic } from './zoneMagic';
import { cancelOrder, getAllRobotOrders } from './orders';

/**
 * reference undefined: Median erst bei Bedarf rechnen. Er gilt wie im Worker ab dem letzten neuen Messwert;
 * basis hält dessen Messwerte, wenn danach alte abgelaufen sind.
 */
interface History { samples: [number, number][]; basis?: [number, number][]; reference?: number }
interface Latch { signature: string; limit: number | null; normal: number | null }

function medianOf(h: History): number | null {
  if (h.samples.length < 60) return null;
  if (h.reference === undefined) {
    const ordered = (h.basis ?? h.samples).map((s) => s[1]).sort((a, b) => a - b);
    const half = Math.floor(ordered.length / 2);
    h.reference = ordered.length % 2 ? ordered[half] : (ordered[half - 1] + ordered[half]) / 2;
  }
  return h.reference;
}

export function tickSpread(tick: Tick | null, wall: number, digits: number): number | null {
  if (!tick) return null;
  const stamp = tick.time_msc / 1000 || tick.time;
  if (![tick.bid, tick.ask, stamp].every(Number.isFinite) || tick.bid <= 0 || tick.ask < tick.bid || stamp <= 0 || wall - stamp < 0 || wall - stamp > 60) return null;
  return pyRound(tick.ask - tick.bid, digits);
}

export class SpreadGuard {
  readonly histories = new Map<string, History>();
  readonly status = new Map<number, SpreadGuardStatus>();
  readonly zones = new Map<number, { index: number; zone: ZoneDict }>();
  private readonly latches = new Map<number, Latch>();
  private readonly recovery = new Map<number, number>();
  private readonly gridLimits = new Map<number, number | null>();
  private infos: SymbolInfos = {};

  configure(zones: readonly ZoneDict[], infos: SymbolInfos, state: EngineState): void {
    this.infos = infos;
    this.zones.clear();
    for (const [index, zone] of zones.entries()) {
      const magic = zoneMagic(zone, index);
      this.zones.set(magic, { index, zone });
      const cfg = zone.spread_guard as SpreadGuardSettings | undefined;
      if (cfg?.enabled && cfg.mode === 'grid') {
        try {
          const c = extractZoneConfig(zone, index, infos, state);
          const steps: number[] = [];
          if (c.orderType === 'BUY' || c.orderType === 'BOTH') steps.push(c.gridStep);
          if (c.orderType === 'SELL' || c.orderType === 'BOTH') steps.push(c.sellGridStep);
          this.gridLimits.set(magic, steps.length && steps.every((step) => Number.isFinite(step) && step > 0) ? Math.min(...steps) * (cfg.grid_percent ?? 0) / 100 : null);
        } catch (error) {
          if (!(error instanceof InvalidZoneConfigError)) throw error;
          // Unberechenbare Abstände sperren den Einstieg; evaluate zeigt invalid_settings.
          this.gridLimits.set(magic, null);
        }
      }
    }
    for (const magic of this.status.keys()) {
      if (!this.zones.has(magic)) {
        this.status.delete(magic);
        this.latches.delete(magic);
        this.recovery.delete(magic);
      }
    }
  }

  threshold(magic: number): number | null {
    const entry = this.zones.get(magic);
    if (!entry) return null;
    const cfg = entry.zone.spread_guard as SpreadGuardSettings;
    if (cfg.mode === 'fixed') return cfg.max_spread ?? null;
    if (cfg.mode === 'grid') return this.gridLimits.get(magic) ?? null;
    const ref = this.normalSpread(magic);
    return ref !== null ? ref * (cfg.multiplier ?? 0) : null;
  }

  /** Normaler Spread: gelernter Median (mindestens ein Punkt, 1228-A8.2), sonst der manuelle Startwert */
  private normalSpread(magic: number): number | null {
    const entry = this.zones.get(magic);
    if (!entry) return null;
    const h = this.histories.get(String(entry.zone.symbol));
    const ref = h ? medianOf(h) : null;
    if (ref !== null) return Math.max(ref, this.infos[String(entry.zone.symbol)]?.point || 0);
    const cfg = entry.zone.spread_guard as SpreadGuardSettings;
    return cfg.mode === 'relative' && cfg.bootstrap === 'manual' ? cfg.initial_spread ?? null : null;
  }

  /** Wann die Sperre öffnet (1228-A8.3): unter 80 % der Grenze oder höchstens der normale Spread, wenn er unter der Grenze liegt */
  private recovered(magic: number, latch: Latch, spread: number, limit: number): boolean {
    if (latch.limit === null) return true; // keine Überschreitung (Lernen, ungültige Einstellung): unter der Grenze reicht
    const current = this.normalSpread(magic);
    latch.normal ??= current;
    return spread < limit * 0.8 || [current, latch.normal].some((normal) => normal !== null && spread <= normal && normal < limit);
  }

  observe(spreads: Map<string, number | null>, wall: number): void {
    const symbols = new Set<string>();
    for (const { zone } of this.zones.values()) {
      const cfg = zone.spread_guard as SpreadGuardSettings | undefined;
      if (cfg?.enabled) symbols.add(String(zone.symbol));
    }
    for (const symbol of symbols) {
      const h: History = this.histories.get(symbol) ?? { samples: [] };
      this.histories.set(symbol, h);
      // Messwerte sind nach Zeit sortiert: nur filtern, wenn am Rand etwas abläuft
      if (h.samples.length > 0 && (h.samples[0][0] <= wall - 86400 || h.samples[h.samples.length - 1][0] > wall)) {
        h.basis ??= h.samples;
        h.samples = h.samples.filter(([t]) => wall - 86400 < t && t <= wall);
      }
      const spread = spreads.get(symbol);
      const last = h.samples.at(-1);
      if (spread === null || spread === undefined || (last && Math.floor(last[0] / 60) === Math.floor(wall / 60))) continue;
      let frozen = false;
      for (const [magic, { zone }] of this.zones) {
        const cfg = zone.spread_guard as SpreadGuardSettings | undefined;
        if (zone.symbol !== symbol || !cfg?.enabled || cfg.mode !== 'relative') continue;
        const latch = this.latches.get(magic);
        if (spreadGuardError(zone)) continue;
        const liveLimit = this.threshold(magic);
        const oldLimit = latch?.limit && liveLimit !== null ? latch.limit : liveLimit;
        if (oldLimit !== null && (spread > oldLimit || latch !== undefined)) frozen = true;
      }
      if (h.samples.length < 60 || !frozen) {
        h.samples.push([wall, spread]);
        h.basis = undefined;
        h.reference = undefined;
      }
    }
  }

  evaluate(magic: number, spread: number | null, now: number): boolean {
    const entry = this.zones.get(magic);
    if (!entry) return true;
    const { zone } = entry;
    const cfg = zone.spread_guard as SpreadGuardSettings | undefined;
    if (!cfg?.enabled) {
      this.latches.delete(magic);
      this.recovery.delete(magic);
      this.status.delete(magic);
      return true;
    }
    let invalid = spreadGuardError(zone) !== null || (cfg.mode === 'grid' && this.gridLimits.get(magic) === null);
    let limit = invalid ? null : this.threshold(magic);
    if (limit !== null && !Number.isFinite(limit)) { invalid = true; limit = null; }
    let reason: SpreadGuardStatus['reason'] = limit === null ? 'learning' : 'ready';
    if (invalid) reason = 'invalid_settings';
    const signature = JSON.stringify([zone.symbol, Object.fromEntries(Object.entries(cfg).sort(([a], [b]) => a.localeCompare(b)))]);
    let latch = this.latches.get(magic);
    if (latch && latch.signature !== signature) {
      this.latches.delete(magic);
      this.recovery.delete(magic);
      latch = undefined;
    }
    if (latch && latch.limit !== null) limit = latch.limit;
    if (spread === null) reason = 'invalid_tick';
    else if (limit !== null && spread > limit) reason = 'high';
    let blocked: boolean;
    if (reason !== 'ready') {
      // Kein frischer Kurs ist keine Überschreitung: gesperrt, aber ohne Dauersperre (1228-A8.3)
      if (!latch && reason !== 'invalid_tick') {
        latch = { signature, limit: null, normal: null };
        this.latches.set(magic, latch);
      }
      // Nur eine echte Überschreitung schreibt Grenze und normalen Spread in die Sperre
      if (latch && reason === 'high' && latch.limit === null) {
        latch.limit = limit;
        latch.normal = this.normalSpread(magic);
      }
      this.recovery.delete(magic);
      blocked = true;
    } else if (latch && limit !== null && spread !== null) {
      if (this.recovered(magic, latch, spread, limit)) {
        const start = this.recovery.get(magic) ?? now;
        this.recovery.set(magic, start);
        if (now - start >= 30) {
          this.latches.delete(magic);
          this.recovery.delete(magic);
          blocked = false;
        } else { blocked = true; reason = 'recovering'; }
      } else {
        this.recovery.delete(magic);
        blocked = true;
        reason = 'recovering';
      }
    } else blocked = false;
    const h = this.histories.get(String(zone.symbol));
    const start = this.recovery.get(magic);
    let recoverySeconds = blocked ? 30 : 0;
    if (start !== undefined) recoverySeconds = Math.max(0, 30 - (now - start));
    this.status.set(magic, { blocked, reason, spread, limit, samples: h?.samples.length ?? 0, reference: h && cfg.mode === 'relative' ? medianOf(h) : null,
      recovery_seconds: recoverySeconds, updated_at: now });
    return !blocked;
  }

  read(broker: Broker, symbol: string, now: number): number | null {
    return tickSpread(broker.symbolInfoTick(symbol), now, this.infos[symbol]?.digits ?? 8);
  }
}

function clearBlocked(broker: Broker, state: EngineState): void {
  for (const order of getAllRobotOrders(broker) ?? []) {
    const guard = state.spreadGuard;
    if (guard.status.get(order.magic)?.blocked && order.symbol === guard.zones.get(order.magic)?.zone.symbol) cancelOrder(broker, order, state);
  }
}

export function refreshSpreadGuard(broker: Broker, zones: readonly ZoneDict[], infos: SymbolInfos, state: EngineState): void {
  const guard = state.spreadGuard;
  guard.configure(zones, infos, state);
  const spreads = new Map<string, number | null>();
  for (const zone of zones) {
    const cfg = zone.spread_guard as SpreadGuardSettings | undefined;
    if (cfg?.enabled) spreads.set(String(zone.symbol), guard.read(broker, String(zone.symbol), state.now()));
  }
  guard.observe(spreads, state.now());
  for (const [magic, { zone }] of guard.zones) guard.evaluate(magic, spreads.get(String(zone.symbol)) ?? null, state.now());
  clearBlocked(broker, state);
}

export function entryAllowed(broker: Broker, magic: number, state: EngineState): boolean {
  const guard = state.spreadGuard;
  const entry = guard.zones.get(magic);
  if (!entry) return true;
  const allowed = guard.evaluate(magic, guard.read(broker, String(entry.zone.symbol), state.now()), state.now());
  if (!allowed) clearBlocked(broker, state);
  return allowed;
}
