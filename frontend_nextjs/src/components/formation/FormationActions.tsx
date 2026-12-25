'use client';

import { FormationAsOf, FormationAsOfSteps } from './FormationAsOf';
import { FormationShotMenu } from './FormationShotMenu';

export type DisabledHint = string | { asOf: string; shot: string };

/**
 * Aktionen der Formation in Zeile 1: Stand in der Vergangenheit samt Schritten und Bild. Die Glocke steht in der App-Leiste (UI-40), den Statuschip gibt es nur am Telefon.
 * Mit `enabled` false (Zeiteinheit ohne Formationssuche) sind Stand und Bild aus und ihr Hinweis nennt `disabledHint`.
 */
export function FormationActions({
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
}: {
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
}) {
  let off: { asOf: string; shot: string } | undefined;
  if (!enabled && disabledHint !== undefined) off = typeof disabledHint === 'string' ? { asOf: disabledHint, shot: disabledHint } : disabledHint;
  return (
    <>
      {showAsOf && enabled && <FormationAsOfSteps pastAt={pastAt} tfSec={tfSec} now={now} onChange={onAsOf} />}
      {showAsOf && <FormationAsOf pastAt={pastAt} now={now} onChange={onAsOf} disabledHint={off?.asOf} />}
      <FormationShotMenu ready={shotReady} makeImage={makeShotImage} fileName={shotFileName} disabledHint={off?.shot} />
    </>
  );
}
