/**
 * Zombie-Bereinigung, TP/SL-Abgleich offener Positionen, Ergänzung von Teilfüllungen, Zonen-Ausstieg.
 * Quelle: worker_python/src/core/grid_order_manager.py (clean_zombie_orders, _tpsl_on_wrong_side,
 * process_partial_fills_and_tpsl, handle_zone_exit, retry_exit_closes).
 */
import { extractZoneConfig, InvalidZoneConfigError, isFractalZone, maxPositionsOf, takeProfitPrice } from './config';
import { levelTolerance } from './validation';
import { isEnabled, normalizePrice, pyFloat, zget, type SymbolInfos } from './helpers';
import {
  cancelOrder,
  MAX_DEVIATION,
  modifyPositionTpSl,
  remainingLotAtLevel,
  sendPendingOrderHelper,
} from './orders';
import { pyRound } from './pyRound';
import type { EngineState } from './state';
import { safeSendOrder } from './tradeUtils';
import {
  BUY_ORDER_TYPES,
  ORDER_FILLING_IOC,
  ORDER_TIME_GTC,
  ORDER_TYPE_BUY,
  ORDER_TYPE_SELL,
  POSITION_TYPE_BUY,
  SELL_ORDER_TYPES,
  TRADE_ACTION_DEAL,
  TRADE_RETCODE_MARKET_CLOSED,
  type Broker,
  type Order,
  type Position,
  type ZoneDict,
} from './types';
import { zoneIndexByMagic, zoneMagic } from './zoneMagic';

const STOPPED = ['PAUSE', 'AUTO_CLEAR', 'CLEAR'];
/** Ein abgelehntes Schließen beim Ausstieg versucht der Bot nach so vielen Sekunden neu (nach 10018: MARKET_CLOSED_CHECK_INTERVAL) */
const EXIT_CLOSE_RETRY_SECONDS = 10;

function zoneSymbol(zone: ZoneDict): string {
  return String(zget(zone, 'symbol', '')).toUpperCase().trim();
}

/** Orders inaktiver/gestoppter/gelöschter Zonen oder mit falschem Symbol löschen (Zone über die Magic) */
export function cleanZombieOrders(broker: Broker, robotOrders: Order[], zones: readonly ZoneDict[], state: EngineState): void {
  const indexByMagic = zoneIndexByMagic(zones);
  for (const order of robotOrders) {
    const idx = indexByMagic.get(order.magic) ?? -1;
    let active = false;
    let sym = '';
    if (idx >= 0 && idx < zones.length) {
      active = isEnabled(zones[idx]);
      sym = zoneSymbol(zones[idx]);
    }
    if (STOPPED.includes(state.activeZonesState.get(idx) ?? '')) active = false;
    if (!active || (sym && order.symbol !== sym)) {
      state.log('INFO', 'zone.zombieOrderCancelled', { zone: idx >= 0 ? idx + 1 : null, magic: order.magic, ticket: order.ticket });
      cancelOrder(broker, order, state);
    }
  }
}

/** Liegt der neue TP/SL schon auf der falschen Seite des Kurses? (MT5 würde 10016 melden) */
function tpslOnWrongSide(broker: Broker, direction: 'BUY' | 'SELL', tp: number, sl: number, symbol: string, infos: SymbolInfos): boolean {
  const tick = broker.symbolInfoTick(symbol);
  if (!tick) return false;
  const info = infos[symbol];
  const stops = info ? (info.trade_stops_level || 0) * (info.point || 0) : 0;
  const eps = 1e-9;
  if (direction === 'BUY') {
    return (tp > 0 && tp - tick.bid < stops - eps) || (sl > 0 && tick.bid - sl < stops - eps);
  }
  return (tp > 0 && tick.ask - tp < stops - eps) || (sl > 0 && sl - tick.ask < stops - eps);
}

export function processPartialFillsAndTpsl(
  broker: Broker,
  robotPositions: Position[],
  robotOrders: Order[],
  zones: readonly ZoneDict[],
  infos: SymbolInfos,
  state: EngineState,
): void {
  const liveTickets = new Set(robotPositions.map((p) => p.ticket));
  const liveIds = new Set(robotPositions.map((p) => p.identifier || p.ticket));
  for (const ticket of [...state.tpslBlockedLogged.keys()]) if (!liveTickets.has(ticket)) state.tpslBlockedLogged.delete(ticket);
  for (const ident of [...state.openingVolumes.keys()]) if (!liveIds.has(ident)) state.openingVolumes.delete(ident);

  const processed: { direction: string; price: number }[] = [];
  const indexByMagic = zoneIndexByMagic(zones);
  for (const pos of robotPositions) {
    // Position einer gelöschten Zone bekommt nicht TP/SL einer anderen Zone
    const idx = indexByMagic.get(pos.magic) ?? -1;
    if (!(idx >= 0 && idx < zones.length)) continue;
    const zone = zones[idx];
    const sym = zoneSymbol(zone);
    if (!sym || pos.symbol !== sym) continue;
    // Fraktal: SL/TP stehen mit der Order fest; kein Abgleich, keine Ergänzung
    if (isFractalZone(zone)) continue;

    const direction = pos.type === POSITION_TYPE_BUY ? 'BUY' : 'SELL';
    let cfg;
    try {
      cfg = extractZoneConfig(zone, idx, infos, state);
    } catch (e) {
      if (e instanceof InvalidZoneConfigError) continue;
      throw e;
    }
    const tpVal = direction === 'BUY' ? cfg.takeProfit : cfg.sellTakeProfit;
    const slVal = direction === 'BUY' ? cfg.stopLoss : cfg.sellStopLoss;
    const sign = direction === 'BUY' ? 1 : -1;
    const expectedTp = normalizePrice(takeProfitPrice(pos.price_open, tpVal, sign), sym, infos);
    const expectedSl = slVal > 0 ? normalizePrice(pos.price_open - sign * slVal, sym, infos) : 0;

    if (Math.abs((pos.tp || 0) - expectedTp) > 0.00001 || Math.abs((pos.sl || 0) - expectedSl) > 0.00001) {
      if (tpslOnWrongSide(broker, direction, expectedTp, expectedSl, sym, infos)) {
        // Warten statt jeden Durchlauf abgelehnt zu werden; gesetzt wird, wenn der Kurs passt
        const key = `${expectedTp}|${expectedSl}`;
        if (state.tpslBlockedLogged.get(pos.ticket) !== key) {
          state.tpslBlockedLogged.set(pos.ticket, key);
          state.log('WARN', 'position.tpslWaiting', { zone: idx + 1, ticket: pos.ticket, tp: expectedTp, sl: expectedSl });
        }
      } else {
        state.tpslBlockedLogged.delete(pos.ticket);
        state.log('INFO', 'position.tpslUpdate', { zone: idx + 1, ticket: pos.ticket });
        modifyPositionTpSl(broker, pos, expectedTp, expectedSl, infos, state);
      }
    }

    const tol = pyRound(levelTolerance(cfg, direction === 'BUY' ? cfg.gridStep : cfg.sellGridStep, infos), 5);
    const near = (a: number, b: number) => Math.abs(pyRound(a, 5) - pyRound(b, 5)) <= tol;
    if (processed.some((p) => p.direction === direction && near(pos.price_open, p.price))) continue;
    processed.push({ direction, price: pos.price_open });

    // Die Höchstzahl-Sperre (handler) löscht die Pending Orders der Zone in jedem Durchlauf
    const zonePositions = robotPositions.filter((p) => p.magic === pos.magic).length;
    if (zonePositions >= maxPositionsOf(zone)) continue;

    const atLevel = robotPositions.filter((p) => p.magic === pos.magic && p.type === pos.type && near(p.price_open, pos.price_open));
    const remaining = remainingLotAtLevel(broker, atLevel, sym, infos, state);
    if (remaining <= 0) continue;

    const hasPending = robotOrders.some((o) => o.magic === pos.magic && near(o.price_open, pos.price_open));
    let zoneActive = isEnabled(zone);
    if (STOPPED.includes(state.activeZonesState.get(idx) ?? '')) zoneActive = false;
    if (!hasPending && zoneActive) {
      state.log('INFO', 'grid.partialFillTopUp', { zone: idx + 1, remaining, direction });
      sendPendingOrderHelper(broker, pos.price_open, remaining, expectedTp, expectedSl > 0 ? expectedSl : null, idx, direction, sym, infos, state, pos.magic);
    }
  }
}

/** Ziel „Kapatılacak Yön“: gilt die Order/Position für das gewählte Ziel? */
function matchesTarget(target: unknown, isBuy: boolean): boolean {
  return (
    target === 'Farketmez (Hepsi)' ||
    (target === 'Sadece BUY İşlemleri' && isBuy) ||
    (target === 'Sadece SELL İşlemleri' && !isBuy)
  );
}

/** Positionen der Zone auf der Zielseite zum Markt schließen (_close_zone_positions); ohne Tick oder abgelehnt = `failed` */
function closeZonePositions(broker: Broker, robotPositions: Position[], magic: number, target: unknown, state: EngineState): { closed: number; failed: number } {
  let closed = 0;
  let failed = 0;
  for (const pos of robotPositions) {
    const isBuy = pos.type === POSITION_TYPE_BUY;
    if (pos.magic !== magic || !matchesTarget(target, isBuy)) continue;
    const tick = broker.symbolInfoTick(pos.symbol);
    if (!tick) {
      failed += 1;
      continue;
    }
    const ok = safeSendOrder(
      broker,
      {
        action: TRADE_ACTION_DEAL,
        position: pos.ticket,
        symbol: pos.symbol,
        volume: pos.volume,
        type: isBuy ? ORDER_TYPE_SELL : ORDER_TYPE_BUY,
        price: isBuy ? tick.bid : tick.ask,
        deviation: MAX_DEVIATION,
        magic: pos.magic,
        comment: 'Zone_Exit_Close',
        type_time: ORDER_TIME_GTC,
        type_filling: ORDER_FILLING_IOC,
      },
      state,
    );
    if (ok) closed += 1;
    else failed += 1;
  }
  return { closed, failed };
}

function scheduleExitCloseRetry(magic: number, target: unknown, state: EngineState): void {
  const delay = state.lastRetcode === TRADE_RETCODE_MARKET_CLOSED ? state.MARKET_CLOSED_CHECK_INTERVAL : EXIT_CLOSE_RETRY_SECONDS;
  state.exitClosePending.set(magic, { target, retryAt: state.now() + delay });
}

/**
 * Beim Zonenausstieg abgelehntes Schließen neu versuchen, unabhängig vom Kurs (ENG-10). Der Eintrag entfällt, wenn alles
 * zu ist, die Zone nicht mehr da ist oder nicht mehr AUTO_CLEAR ist (neu gestartet).
 */
export function retryExitCloses(broker: Broker, zones: readonly ZoneDict[], robotPositions: Position[], state: EngineState): void {
  if (state.exitClosePending.size === 0) return;
  const indexByMagic = zoneIndexByMagic(zones);
  for (const [magic, { target, retryAt }] of [...state.exitClosePending]) {
    const idx = indexByMagic.get(magic);
    if (idx === undefined || state.activeZonesState.get(idx) !== 'AUTO_CLEAR') {
      state.exitClosePending.delete(magic);
      continue;
    }
    if (state.now() < retryAt) continue;
    const { closed, failed } = closeZonePositions(broker, robotPositions, magic, target, state);
    if (failed > 0) {
      scheduleExitCloseRetry(magic, target, state);
      continue;
    }
    state.exitClosePending.delete(magic);
    // 0: die Position ist inzwischen über ihren eigenen TP/SL zu
    if (closed > 0) state.log('INFO', 'zone.exitClosedLater', { zone: idx + 1, count: closed });
  }
}

/**
 * Aufräumen beim Verlassen der Zone. Rückgabe true: Zone wird mit `clear_on_exit` gestoppt
 * (AUTO_CLEAR); false: `clear_on_exit` aus, die Orders der Zone bleiben.
 */
export function handleZoneExit(
  broker: Broker,
  zone: ZoneDict,
  zoneIdx: number,
  robotOrders: Order[],
  robotPositions: Position[],
  currentAvgPrice: number,
  closePrice: number,
  exitCond: unknown,
  state: EngineState,
): boolean {
  if (!zget(zone, 'clear_on_exit', true)) return false;

  const zMax = pyFloat(zget(zone, 'max_price', 0));
  const ref = exitCond === 'Anlık Fiyat' ? currentAvgPrice : closePrice;
  const actualExitDir = ref > zMax ? 'BUY (Yukarı)' : 'SELL (Aşağı)';
  const triggerSide = zget(zone, 'clear_exit_side', 'Farketmez');
  if (triggerSide !== 'Farketmez' && triggerSide !== actualExitDir) {
    state.log('INFO', 'zone.exitSideSkipped', { exit: actualExitDir, side: triggerSide });
    return true;
  }

  const scope = String(zget(zone, 'clear_scope', 'Sadece Bekleyen Emirler'));
  const target = zget(zone, 'clear_target_side', 'Farketmez (Hepsi)');
  const magic = zoneMagic(zone, zoneIdx);
  state.log('INFO', 'zone.exited', { exit: actualExitDir, scope, target });

  let cancelled = 0;
  for (const order of robotOrders) {
    if (order.magic !== magic) continue;
    const isBuy = BUY_ORDER_TYPES.includes(order.type);
    const isSell = SELL_ORDER_TYPES.includes(order.type);
    if (target === 'Farketmez (Hepsi)' || (isBuy && matchesTarget(target, true)) || (isSell && matchesTarget(target, false))) {
      if (cancelOrder(broker, order, state)) cancelled += 1;
    }
  }
  state.log('INFO', 'zone.exitOrdersCancelled', { count: cancelled });

  // Die UI speichert „Tüm İşlemler“; „Pozisyon“/„Tümü“/„Hepsi“ sind alte Werte
  if (['Tüm', 'Pozisyon', 'Hepsi'].some((key) => scope.includes(key))) {
    const { closed, failed } = closeZonePositions(broker, robotPositions, magic, target, state);
    state.log('INFO', 'zone.exitPositionsClosed', { count: closed });
    if (failed > 0) {
      scheduleExitCloseRetry(magic, target, state);
      state.log('ERROR', 'zone.exitCloseFailed', { zone: zoneIdx + 1, count: failed });
    } else {
      state.exitClosePending.delete(magic);
    }
  }
  return true;
}
