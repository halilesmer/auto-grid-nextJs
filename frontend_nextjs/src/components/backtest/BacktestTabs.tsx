'use client';

import { useState } from 'react';
import AnimatedTabs from '@/components/ui/animated-tabs';
import { useUrlUpdate } from '@/hooks/useUrlUpdate';
import { useT } from '@/i18n';
import { BacktestView } from './BacktestView';
import { FormationBacktest } from './formation/FormationBacktest';

const TABS = ['formation', 'grid'] as const;
type BacktestTab = (typeof TABS)[number];
const panelId = (tab: string) => `bt-panel-${tab}`;

/**
 * Seite /backtest (BKT-33): Titel mit den Reitern „Formation | Grid“, der Reiter steht in der Adresse (?tab=).
 * Die Grid-Ansicht bleibt nach dem ersten Öffnen eingehängt und wird nur versteckt: Aushängen würde laufende Tests
 * und die Worker des Replay-Charts beenden (useBacktestRun).
 */
export function BacktestTabs() {
  const t = useT();
  const { params, update } = useUrlUpdate();
  const tab: BacktestTab = params.get('tab') === 'formation' ? 'formation' : 'grid';
  const [gridOpened, setGridOpened] = useState(tab === 'grid');
  if (tab === 'grid' && !gridOpened) setGridOpened(true);

  return (
    <div className="w-full">
      <header className="flex flex-wrap items-center gap-4 px-4 pt-6 md:px-8 md:pt-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">{t('backtest.title')}</h1>
        <AnimatedTabs
          tabs={TABS.map((id) => ({ id, label: t(`backtest.tab.${id}`), hint: t(`backtest.tab.${id}.hint`) }))}
          activeTab={tab}
          onChange={(id) => update({ tab: id })}
          layoutId="bt-page-tabs"
          panelId={panelId}
          variant="segment"
        />
      </header>
      <div role="tabpanel" id={panelId('formation')} aria-labelledby="bt-page-tabs-tab-formation" hidden={tab !== 'formation'}>
        <div className="px-4 py-6 md:px-8 md:py-8" data-testid="bt-formation">
          {tab === 'formation' && <FormationBacktest />}
        </div>
      </div>
      {/* Nicht `hidden`: ein Chart, der im Hintergrund entsteht, braucht die Breite (ChartCore, EquityOverlay) */}
      <div role="tabpanel" id={panelId('grid')} aria-labelledby="bt-page-tabs-tab-grid" className={tab === 'grid' ? undefined : 'invisible h-0 overflow-hidden'}>
        {gridOpened && <BacktestView />}
      </div>
    </div>
  );
}
