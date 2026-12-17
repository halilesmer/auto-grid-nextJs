'use client';

import { useEffect, useRef } from 'react';
import { useFormat, useT } from '@/i18n';
import { MATCH_RATIOS, type MatchRatio } from '@/lib/formation/mt5Match';
import { cn } from '@/lib/utils';
import { useEnteredPrefsStore } from '@/store/useEnteredPrefsStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';
import { useUserPrefsStore } from '@/store/useUserPrefsStore';
import { EnteredRatioDrawing } from './EnteredDrawings';
import { Card, Choice, FLASH, flash } from './FormationRulesSection';

/**
 * Persönlicher Bereich „Girdiklerim“ (1216-A9.10 = B): Schwelle der automatischen MT5-Bindung. Vier Wahlknöpfe, die Wahl wird sofort gespeichert (Schlüssel `entered_match`).
 * Der Wert liegt nicht in den Formationsregeln und nicht in `rulesFingerprint()`; nach einer Änderung bindet nur das Bindungslose mit der neuen Schwelle.
 */
export default function EnteredSection() {
  const t = useT();
  const f = useFormat();
  const ratio = useEnteredPrefsStore((s) => s.ratio);
  const wanted = useSettingsDialogStore((s) => s.enteredFlash);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wanted) return;
    const el = root.current?.querySelector<HTMLElement>('[data-setting="enteredRatio"]');
    if (el) flash(el);
    useSettingsDialogStore.getState().clearEnteredFlash();
  }, [wanted]);
  const pick = (value: MatchRatio) => () => {
    void useUserPrefsStore.getState().change('entered_match', { ratio: value }, () => ({ name: t('entered.settings.ratio'), value: f.number(value) }));
  };
  return (
    <div ref={root} className="flex max-w-3xl flex-col gap-3 py-4" data-testid="settings-entered">
      <Card title={t('entered.settings.ratio')} drawing={<EnteredRatioDrawing ratio={ratio} />}>
        <div role="radiogroup" aria-label={t('entered.settings.ratio')} data-setting="enteredRatio" tabIndex={-1} className={cn(FLASH, 'flex flex-col gap-2 p-1')}>
          <p className="text-sm text-muted-foreground">{t('entered.settings.ratio.hint')}</p>
          <div className="flex flex-wrap gap-2">
            {MATCH_RATIOS.map((value) => (
              <Choice key={value} testId={`entered-ratio-${value}`} on={ratio === value} label={f.number(value)} hint={t('entered.settings.ratio.option', { ratio: f.number(value) })} book={false} onClick={pick(value)} />
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
