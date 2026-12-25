'use client';

import { Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { AccountPicker } from '@/components/account/AccountPicker';
import type { Account } from '@/components/account/types';
import { ChartPage } from '@/components/chart-page/ChartPage';
import { OneChart } from '@/components/chart-page/OneChart';
import { ChartTopBar, type ChartChrome } from '@/components/chart-page/ChartTopBar';
import { PhoneStartBar, PhoneTopBar } from '@/components/chart-page/phone/PhoneTopBar';
import { ChartNotice } from '@/components/chart-page/ChartOverlays';
import { FormationAlarmMenu } from '@/components/formation/FormationAlarmMenu';
import { FormationAccountSelect } from '@/components/formation/FormationSelectors';
import { BrokerClockNotice } from '@/components/analysis/BrokerClockNotice';
import { DateRangePicker } from '@/components/analysis/DateRangePicker';
import { Alert } from '@/components/ui/alert';
import { chartBounds, useChartContext } from '@/hooks/useChartContext';
import type { ChartRange } from '@/lib/chart/chartUrl';
import { useAlarmLink } from '@/hooks/useAlarmLink';
import { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import { useT } from '@/i18n';

/**
 * Der Chart ohne bekanntes Konto. Kein Konto gewählt (`bare`): nur die Kontowahl, ohne Kopfleiste, am Telefon mit Menü und Name (ACC-15).
 * Unbekanntes Konto oder keine Konten: Kopfleiste mit Kontoauswahl und Alarm (der Alarm ruht und sagt warum), auf der Fläche der Hinweis.
 */
function NoAccountChart({ accountId, accounts, onSelect, pending, chrome }: { accountId: string | null; accounts: Account[]; onSelect: (id: string) => void; pending: boolean; chrome: ChartChrome }) {
  const accountsKnown = accounts.length > 0;
  const bare = !accountId && (pending || accountsKnown);
  const t = useT();
  const alarm = useFormationAlarm(null);
  const phone = usePhoneLayout();
  const alarmMenu = <FormationAlarmMenu alarm={alarm} pastView={false} loading={pending} />;
  let alert: ReactNode = null;
  // Kontoliste lädt noch (1119-A9.1): kein Hinweis „Konto wählen/nicht gefunden“, sondern ein schlichtes „lädt“
  if (pending) alert = <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground" role="status" data-testid="chart-loading">{t('chart.loading.accounts')}</div>;
  else if (!accountId && accountsKnown) alert = <div className="absolute inset-0 overflow-auto bg-background"><AccountPicker accounts={accounts} onSelect={onSelect} /></div>;
  else if (!accountId) alert = <Alert className="absolute left-3 right-20 top-64 bg-background phone:right-3 phone:top-4" tone="info" title={t('analysis.noAccount.title')}>{t('analysis.noAccount.text')}</Alert>;
  else if (accountsKnown) alert = <Alert className="absolute left-3 right-20 top-64 bg-background phone:right-3 phone:top-4" tone="warning" title={t('analysis.noAccount.title')}>{t('analysis.account.notFound', { id: accountId })}</Alert>;
  let topBar: ReactNode = <ChartTopBar loading={pending} account={chrome.account} target={null} timeframes={null} range={chrome.range} tools={alarmMenu} />;
  if (phone) topBar = <PhoneTopBar account={chrome.account} alarm={alarmMenu} range={chrome.range} />;
  if (bare) topBar = phone ? <PhoneStartBar /> : null;
  return (
    <ChartPage
      title={t('nav.chart')}
      testId="chart-page"
      panelCount={0}
      panel={null}
      notices={null}
      floating={null}
      // Kontoliste eines Kontos aus der Adresse lädt noch: die Taste bleibt, sonst blitzt die ausgeblendete Leiste auf
      phoneToggle={pending && !bare}
      topBar={topBar}
      surface={alert}
    />
  );
}

/**
 * Die eine Chartseite (/chart, plan 1107-A21): der Chart (`OneChart`) für ein Konto und ein Symbol; Zeitraum in Brokertagen, Standard „Alle“.
 * Die Statistik ist seit UI-23 die eigene Seite /stats; alte Links mit `tab=stats` leitet next.config.ts dorthin.
 * Der Zustand steht in der URL (useChartParams, Regeln: lib/chart/chartUrl.ts, docs/analyse-regeln.md). Alte Links mit `mode=` oder `zone=` öffnen den richtigen Chart.
 */
function ChartRoot() {
  const t = useT();
  useAlarmLink(); // ?alarm=<Nr.> (Telegram-Schaltfläche, FRM-83)
  const { params, accounts, accountsPending, accountId, accountKnown, zones, settingsError, clock, offsetSec, today, bounds } = useChartContext();
  const { symbol: urlSymbol, zoneId, range, setAccount, setRange } = params;
  // Ein Zeitraum aus der Kopfleiste passt ihn einmal ein, auch derselbe noch einmal (1118-A5.1, wie TradingView); kein Modus.
  // Die Anfrage gilt, sobald die Adresse diesen Zeitraum hat, und endet, wenn der Chart eingepasst hat. Die Nummer steigt immer
  // (ChartCore passt jede neue Nummer einmal ein); ein anderes Konto, Symbol oder ein anderer Zeitrahmen beendet eine Anfrage, die
  // kein Chart eingepasst hat (z. B. keine Kerzen im Zeitraum), damit das nächste Öffnen wieder die Öffnungsansicht zeigt
  const fitSeq = useRef(0);
  const scope = `${accountId}|${urlSymbol}|${zoneId}|${params.timeframe}`;
  const [fit, setFit] = useState<{ seq: number; range: ChartRange; scope: string } | null>(null);
  const chooseRange = useCallback((value: ChartRange) => {
    setRange(value);
    fitSeq.current += 1;
    setFit({ seq: fitSeq.current, range: value, scope });
  }, [setRange, scope]);
  const onFitted = useCallback((seq: number) => setFit((f) => (f?.seq === seq ? null : f)), []);
  if (fit && fit.scope !== scope) setFit(null);
  const fitBounds = fit ? chartBounds(fit.range, today) : null;
  const fitOnce = fit && fit.scope === scope && fitBounds!.from === bounds.from && fitBounds!.to === bounds.to ? fit.seq : null;

  // Das Symbol des Charts: ?symbol=, sonst das Symbol der Zone aus ?zone= (alte Links), sonst das erste Setup des Kontos
  const symbol = useMemo(() => {
    if (urlSymbol) return urlSymbol;
    const zone = zones?.find((z) => z.id === zoneId) ?? zones?.[0];
    return zone?.symbol?.toUpperCase().trim() || null;
  }, [urlSymbol, zones, zoneId]);

  const chrome: ChartChrome = {
    account: (
      <FormationAccountSelect
        accounts={accounts}
        loading={accountsPending}
        value={accountId}
        onChange={(id) => {
          if (id !== accountId) setAccount(id);
        }}
      />
    ),
    range: <DateRangePicker value={range} today={today} onChange={chooseRange} loading={accountsPending} />,
    notices: (
      <>
        <ChartNotice>
          <BrokerClockNotice state={clock} />
        </ChartNotice>
        {settingsError && (
          <ChartNotice>
            <Alert tone="danger" title={t('analysis.zone.failed')}>
              {settingsError}
            </Alert>
          </ChartNotice>
        )}
      </>
    ),
  };

  if (accountKnown && accountId) {
    return <OneChart key={accountId} accountId={accountId} symbol={symbol} zones={zones} range={bounds} offsetSec={offsetSec} clockReady={!clock.loading} chrome={chrome} fitOnce={fitOnce} onFitted={onFitted} />;
  }
  // Chart ohne Konto (keins gewählt oder unbekannt): wie früher die Formationsseite, mit Kopfleiste und Alarm
  return <NoAccountChart accountId={accountId} accounts={accounts} onSelect={setAccount} pending={accountsPending} chrome={chrome} />;
}

export default function ChartPageRoute() {
  // useSearchParams braucht eine Suspense-Grenze, sonst schlägt der Produktions-Build fehl
  return (
    <Suspense fallback={<div className="min-h-125" />}>
      <ChartRoot />
    </Suspense>
  );
}
