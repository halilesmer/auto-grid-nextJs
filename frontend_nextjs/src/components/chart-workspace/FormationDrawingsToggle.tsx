'use client';
import { Waypoints } from 'lucide-react';
import { useInPhoneFrame } from '@/components/chart-page/phone/PhoneFrameContext';
import { PhoneButton } from '@/components/chart-page/phone/PhoneButton';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { emptyChartDocument, useChartWorkspaceStore } from '@/store/useChartWorkspaceStore';

/** Symbolleisten-Schalter „Formasyon çizimleri“ (FRM-45): schreibt dasselbe `overlays.formations` wie früher das Menü „Ebenen“. */
export function FormationDrawingsToggle({ contextKey, visible }: { contextKey: string; visible: boolean }) {
  const t = useT(), phone = useInPhoneFrame();
  const toggle = () => {
    const state = useChartWorkspaceStore.getState(), doc = state.documents[contextKey] ?? emptyChartDocument();
    state.setDocument(contextKey, { ...doc, overlays: { ...doc.overlays, formations: !visible } });
  };
  const shared = { 'data-testid': 'formation-drawings-toggle', 'aria-pressed': visible, hint: t('cw.overlayFormations.hint'), 'aria-label': t('cw.overlayFormations'), onClick: toggle };
  if (phone) return <PhoneButton kind="bar" id="formationDrawings" wrapperClassName="min-w-0 flex-1 basis-0" active={visible} icon={<Waypoints aria-hidden="true" />} {...shared} />;
  return <Button size="icon-xs" variant={visible ? 'secondary' : 'ghost'} {...shared}><Waypoints size={15} /></Button>;
}
