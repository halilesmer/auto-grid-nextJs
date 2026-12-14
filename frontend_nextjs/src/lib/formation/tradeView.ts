/**
 * Handelsblock eines Handels mit einem Ziel (1203-P1.1, Entwurf 1203-D1.1–D1.3, Halil 2026-12-03): reine Ansicht ohne React, die `FormationTrade` zeichnet.
 * Etikett „Hedef“ statt TP1, Statuszeile „Açık / Hedef alındı / Stop oldu“, Zielzustand ✓ alındı oder „gelmedi“, zwei Ergebnis-Kästen (Stop −1, Ziel = CRV).
 * TP2, Anteile (½, ⅓), „TP1, sonra başa baş“ und „TP2 gelirse“ gibt es hier nicht; das Ziel ist fest, also auch keine Plan-Zeile.
 */
import type { MessageKey } from '@/i18n/messages';
import { singleOutcomesOf } from './trade';
import type { Side, Trade } from './types';

export interface SingleOutcomeView {
  key: 'stop' | 'target';
  /** Ergebnis in R (Risiko = 1) */
  r: number;
  label: MessageKey;
  /** tatsächlicher Ausgang (Rahmen in seiner Farbe) */
  active: boolean;
  /** der andere Ausgang nach dem Ende (blass, durchgestrichen) */
  dim: boolean;
}

export interface SingleTargetView {
  label: MessageKey;
  /** Woher das Ziel kommt (Zusatz unter dem Wert, 1203-D1 `trade.targetNote.*`); `null`, wo die Formation noch keinen Hinweis hat */
  note: MessageKey | null;
  hint: MessageKey;
  /** Zustand des Ziels: `taken` ✓ alındı, `missed` gelmedi; offen oder ohne Einstieg keiner (wie bei TP1) */
  state: 'taken' | 'missed' | undefined;
  /** Statuszeile; `null` ohne Einstieg */
  status: MessageKey | null;
  sub: MessageKey | null;
  statusHint: MessageKey;
  crvLabel: MessageKey;
  crvHint: MessageKey;
  outcomeHint: MessageKey;
  /** CRV fehlt (Einstieg, Stop oder Ziel fehlt) */
  crvMissing: MessageKey;
  /** Hinweis bei CRV unter 1 (HDL-02) */
  hdl02: MessageKey;
  /** leer, wenn Risiko oder Gewinn fehlen */
  outcomes: SingleOutcomeView[];
}

/** Hinweis auf die Herkunft des Ziels je Formation (Entwurf 1203-D1); jede Formation fügt ihren beim Anschluss hinzu */
const TARGET_NOTE: Partial<Record<string, MessageKey>> = { OBO: 'formation.trade.targetNote.obo', LIB: 'formation.trade.targetNote.lib', CDT: 'formation.trade.targetNote.cdt', '2618': 'formation.trade.targetNote.f2618' };

/**
 * TDF: Hinweis je Unterform, aus den Punkten des Kandidaten (Schale `LOW`, Box `FLOOR`, Dreieck `L1`, Flagge `C1`); `flag1` und `flag2` sind TP1 und TP2 der Flagge (zwei Ziele).
 * Die Unterform steht nicht im Kandidaten, die Karte kennt nur Code und Punkte.
 */
export function tdfTargetNote(points: Record<string, unknown>, which: 'tp1' | 'tp2' | 'single', firstBehind?: boolean): MessageKey | null {
  // 1214-A2.1: das erste Ziel lag hinter dem Einstieg, das eine Ziel ist das zweite der Form
  if (firstBehind) return 'formation.trade.targetNote.tdf.second';
  // Flagge mit einem Ziel (1214-A2.1: TP2 lag hinter dem Einstieg): das Ziel ist TP1, die Widerstandszone der Flagge
  if (points.C1) return which === 'tp2' ? 'formation.trade.targetNote.tdf.flag2' : 'formation.trade.targetNote.tdf.flag1';
  if (points.LOW) return 'formation.trade.targetNote.tdf.bowl';
  if (points.FLOOR) return 'formation.trade.targetNote.tdf.box';
  if (points.L1) return 'formation.trade.targetNote.tdf.triangle';
  return null;
}

export function singleTargetView(trade: Trade, side: Side, code?: string, points?: Record<string, unknown>): SingleTargetView {
  const status = trade.status;
  const kind = status?.kind;
  const stopped = kind === 'stopped';
  const taken = kind === 'target';
  const ended = stopped || taken;
  // Statuszeile je Stand: Titel und Zusatzzeile; ohne Einstieg keine
  let statusKey: MessageKey | null = null;
  let subKey: MessageKey | null = null;
  let state: SingleTargetView['state'];
  if (taken) {
    statusKey = 'formation.trade.status.target';
    subKey = 'formation.trade.status.target.sub';
    state = 'taken';
  } else if (stopped) {
    statusKey = 'formation.trade.status.stopped';
    subKey = `formation.trade.status.stopped.${status?.stopBy ?? 'close'}` as MessageKey;
    state = 'missed';
  } else if (status) {
    statusKey = 'formation.trade.status.open';
    subKey = 'formation.trade.status.open.sub.single';
  }
  const outcomes = singleOutcomesOf(trade, side);
  return {
    label: 'formation.trade.target',
    note: (code === 'TDF' && points ? tdfTargetNote(points, 'single', trade.firstBehind) : code && TARGET_NOTE[code]) || null,
    hint: 'formation.trade.target.hint',
    state,
    status: statusKey,
    sub: subKey,
    statusHint: 'formation.trade.status.single.hint',
    crvLabel: 'formation.trade.crv.single',
    crvHint: 'formation.trade.crv.single.hint',
    outcomeHint: 'formation.trade.outcome.single.hint',
    crvMissing: 'formation.trade.crv.missing.single',
    hdl02: 'formation.trade.hdl02.single',
    outcomes: outcomes
      ? [
          { key: 'stop', r: outcomes.stop, label: 'formation.trade.outcome.stop', active: stopped, dim: ended && !stopped },
          { key: 'target', r: outcomes.target, label: taken ? 'formation.trade.outcome.target.done' : 'formation.trade.outcome.target', active: taken, dim: ended && !taken },
        ]
      : [],
  };
}
