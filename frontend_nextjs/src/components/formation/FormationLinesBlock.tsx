'use client';

import { useState } from 'react';
import { Highlight, SearchItem, useSettingsSearch } from '@/components/chart-workspace/SettingsSearch';
import { Button } from '@/components/ui/button';
import { InfoHint } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { matchesSearch } from '@/lib/chart-workspace/settingsSearch';
import { SCAN_FORMATIONS, type ScanFormation } from '@/lib/formation/scan';
import { FormationLinePicker, formName, useLineSearchTexts } from './FormationLinePicker';

/** Adresteki formasyon (`form=`): pencere, grafikte duran formasyonun çizgileriyle açılır */
function formOfPage(): ScanFormation {
  const form = new URLSearchParams(window.location.search).get('form');
  return SCAN_FORMATIONS.find((f) => f === form) ?? 'ABCD';
}

/** Grafik ayarlarında „Hangi çizgiler görünsün“ (1230-A1.2): formasyon seçilir, çizgileri menüdekiyle aynı bileşenle açılıp kapatılır */
export function FormationLinesBlock() {
  const t = useT();
  const { filter } = useSettingsSearch();
  const texts = useLineSearchTexts();
  const [form, setForm] = useState<ScanFormation>(formOfPage);
  if (!matchesSearch(filter, t('formation.lines.block'), ...texts)) return null;
  return (
    <section aria-label={t('formation.lines.block')} data-testid="formation-lines-block" className="mb-6 first:mt-0">
      <div className="mb-2 flex items-center gap-1.5">
        <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><Highlight text={t('formation.lines.block')} /></h4>
        <InfoHint hint={t('formation.lines.info')} />
      </div>
      <SearchItem id="formation-lines" name={t('formation.lines.block')}>
        <div className="min-w-0 rounded-lg border border-border p-3">
          <div role="group" aria-label={t('formation.form.label')} className="mb-3 flex flex-wrap gap-1.5">
            {SCAN_FORMATIONS.map((f) => (
              <Button key={f} size="sm" variant={f === form ? 'primary' : 'outline'} aria-pressed={f === form} hint={t('formation.lines.form.hint', { form: formName(t, f) })} onClick={() => setForm(f)}><span><Highlight text={formName(t, f)} /></span></Button>
            ))}
          </div>
          <FormationLinePicker form={form} />
        </div>
      </SearchItem>
    </section>
  );
}
