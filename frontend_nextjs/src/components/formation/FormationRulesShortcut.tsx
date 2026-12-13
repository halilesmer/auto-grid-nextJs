'use client';

import { CircleHelp, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { formRulesTab, ruleChanged, ruleSettingOf, rulesDiffCountFor } from '@/lib/formation/rules';
import type { ScanFormation } from '@/lib/formation/scan';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { useFormationRulesHelpStore } from '@/store/useFormationRulesHelpStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

/**
 * Kopfzeile der Formationskarte: „Kurallar nedir?“ (1208-A7) steht bei jeder Formation. Marke „Kural kitabından N fark“ (angewendete Einstellungen
 * dieser Formation) und „Kuralları ayarla“ (1208-A8, P4) öffnen den Tab der Formation; ohne Einstellung (Bat, Cypher, 2618, CDT) fehlen beide.
 */
export function FormationRulesShortcut({ form }: { form: ScanFormation }) {
  const t = useT();
  const diff = useAnalysisPrefsStore((s) => rulesDiffCountFor(form, s.formationRules));
  const tab = formRulesTab(form);
  const open = () => tab && useSettingsDialogStore.getState().showRules({ tab });
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5 border-b border-border px-3 pb-2" data-testid="frules-card-head">
      {tab && diff > 0 && (
        <Tooltip content={t('formation.frules.chip.hint')}>
          <button
            type="button"
            data-testid="frules-chip"
            onClick={open}
            className="cursor-pointer whitespace-nowrap rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('sdlg.frules.diff', { count: diff })}
          </button>
        </Tooltip>
      )}
      <Button size="xs" variant="outline" data-testid="frhelp-open" onClick={() => useFormationRulesHelpStore.getState().openHelp()} hint={t('frhelp.button.hint')}>
        <CircleHelp size={12} aria-hidden="true" />
        {t('frhelp.button')}
      </Button>
      {tab && <Button size="xs" variant="outline" data-testid="frules-shortcut" onClick={open} hint={t('formation.frules.open.hint')} className="border-primary bg-primary/10 text-primary">
        <Settings size={12} aria-hidden="true" />
        {t('formation.frules.open')}
      </Button>}
    </div>
  );
}

/** Marke „senin ayarın“ an einer Zeile mit Zahnrad, deren Einstellung vom Regelbuch abweicht (angewendeter Stand, nicht der Entwurf) */
export function RuleYours({ form, id }: { form: ScanFormation; id: string }) {
  const t = useT();
  const changed = useAnalysisPrefsStore((s) => ruleChanged(form, id, s.formationRules));
  if (!changed) return null;
  return (
    <Tooltip content={t('formation.frules.yours.hint')} role="presentation">
      <span data-testid="rule-yours" className="ml-1 cursor-help whitespace-nowrap rounded-[5px] border border-warning/40 px-1 text-[10px] text-warning">
        {t('formation.frules.yours')}
      </span>
    </Tooltip>
  );
}

/** Zahnrad an einer Bedingungszeile, deren Ergebnis an einer Einstellung hängt; sonst nichts */
export function RuleGear({ id }: { id: string }) {
  const t = useT();
  const target = ruleSettingOf(id);
  if (!target) return null;
  return (
    <Tooltip content={t('formation.frules.gear.hint')} className="order-first">
      <button
        type="button"
        data-testid="rule-gear"
        aria-label={t('formation.frules.gear')}
        onClick={() => useSettingsDialogStore.getState().showRules(target)}
        className="grid size-5 cursor-pointer place-items-center rounded-md border border-border text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Settings size={12} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
