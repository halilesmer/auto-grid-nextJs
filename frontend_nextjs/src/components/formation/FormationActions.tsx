'use client';

import type { ComponentProps } from 'react';
import type { ScanHit } from '@/lib/formation/scan';
import { FormationAlarmMenu } from './FormationAlarmMenu';
import { FormationAsOf, FormationAsOfSteps } from './FormationAsOf';
import { FormationShotMenu } from './FormationShotMenu';
import { FormationStatusChip } from './FormationStatusChip';

/** Teile der Aktionen; die Telefon-Anordnung (UI-39) stellt sie einzeln in ihre Zeilen */
export type ActionPart = 'asOf' | 'shot' | 'alarm' | 'conditions';
const ALL_PARTS: readonly ActionPart[] = ['asOf', 'shot', 'alarm', 'conditions'];

export type DisabledHint = string | { asOf: string; shot: string };

/**
 * Aktionen der Formation in Zeile 1: Stand in der Vergangenheit samt Schritten, Bild, Alarm und Statuschip.
 * Mit `enabled` false (Zeiteinheit ohne Formationssuche) sind Stand und Bild aus und ihr Hinweis nennt `disabledHint`; der Alarm bleibt offen.
 */
export function FormationActions({
  parts = ALL_PARTS,
  enabled = true,
  disabledHint,
  showAsOf,
  pastAt,
  tfSec,
  now,
  onAsOf,
  shotReady,
  makeShotImage,
  shotFileName,
  alarm,
  hit,
  conditionsOpen,
  onToggleConditions,
}: {
  parts?: readonly ActionPart[];
  enabled?: boolean;
  /** Hinweis der abgeschalteten Knöpfe: nennt den Grund (ein Text für beide oder je einer für Stand und Bild); Pflicht mit `enabled` false */
  disabledHint?: DisabledHint;
  /** Stand und Schritte nur mit bekanntem Konto */
  showAsOf: boolean;
  pastAt: number | null;
  tfSec: number;
  now: () => number;
  onAsOf: (value: string | null) => void;
  shotReady: boolean;
  makeShotImage: () => Promise<Blob>;
  shotFileName: string;
  alarm: ComponentProps<typeof FormationAlarmMenu>['alarm'];
  hit: ScanHit | null;
  conditionsOpen: boolean;
  onToggleConditions: () => void;
}) {
  const has = (part: ActionPart) => parts.includes(part);
  let off: { asOf: string; shot: string } | undefined;
  if (!enabled && disabledHint !== undefined) off = typeof disabledHint === 'string' ? { asOf: disabledHint, shot: disabledHint } : disabledHint;
  return (
    <>
      {has('asOf') && showAsOf && enabled && <FormationAsOfSteps pastAt={pastAt} tfSec={tfSec} now={now} onChange={onAsOf} />}
      {has('asOf') && showAsOf && <FormationAsOf pastAt={pastAt} now={now} onChange={onAsOf} disabledHint={off?.asOf} />}
      {has('shot') && <FormationShotMenu ready={shotReady} makeImage={makeShotImage} fileName={shotFileName} disabledHint={off?.shot} />}
      {has('alarm') && <FormationAlarmMenu alarm={alarm} pastView={pastAt !== null} />}
      {has('conditions') && <FormationStatusChip hit={hit} open={conditionsOpen} onToggle={onToggleConditions} />}
    </>
  );
}
