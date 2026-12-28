'use client';

import { useFormat, useT } from '@/i18n';
import type { InvalidStep } from '@/utils/zoneHelpers';

/** ENG-36: Fehlertext unter dem Grid-Schritt-Feld (gleiche Form wie die übrigen Feldfehler). */
export function StepError({ error, precision }: { error: InvalidStep; precision: number }) {
  const t = useT();
  const { number } = useFormat();
  return (
    <span data-testid="step-error" role="alert" className="w-0 min-w-full text-[11px] font-semibold text-danger">
      {error.min === null
        ? t('zone.field.stepPositive')
        : t('zone.field.stepMin', { min: number(error.min, { maximumFractionDigits: precision }) })}
    </span>
  );
}
