'use client';

import { useFormationAlarm } from '@/hooks/useFormationAlarm';
import { useChartBellStore } from '@/store/useChartBellStore';
import { FormationAlarmMenu } from './FormationAlarmMenu';

/**
 * Glocke des Formationsalarms in der App-Leiste, links neben „Haberler“ (UI-40, 1225-A1): der Alarm läuft auf jeder Seite, also steht sie auf jeder Seite.
 * Auf /chart gelten Konto, Vergangenheits-Stand und Ladezustand der Seite. Unter 640 px fehlt sie: dort hat der Chart seine eigene Taste (`PhoneAlarmBell`).
 */
export function NavAlarmBell() {
  const chart = useChartBellStore((s) => s.chart);
  const alarm = useFormationAlarm(chart?.accountId ?? null);
  // Ab 1024 px auf /chart steht die Glocke in der rechten Leiste (UI-45)
  const rail = useChartBellStore((s) => s.rail);
  if (rail) return null;
  return (
    <div className="shrink-0 max-sm:hidden">
      <FormationAlarmMenu alarm={alarm} pastView={chart?.past ?? false} loading={chart?.loading ?? false} />
    </div>
  );
}

/** Taste „Alarm“ in der Telefon-Anordnung von /chart (UI-39) */
export function PhoneAlarmBell({ accountId, pastView = false }: { accountId: string | null; pastView?: boolean }) {
  const alarm = useFormationAlarm(accountId);
  return <FormationAlarmMenu alarm={alarm} pastView={pastView} />;
}
