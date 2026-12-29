import type { Metadata } from 'next';
import { FormationShot } from '@/components/formation/FormationShot';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Bildseite für die Telegram-Meldung (FRM-93): leer, bis der Worker `window.chartfoShot(…)` aufruft */
export default function ShotPage() {
  return <FormationShot />;
}
