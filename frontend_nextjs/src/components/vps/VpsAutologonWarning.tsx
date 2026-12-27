'use client';

import { Copy } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { toast } from '@/components/ui/animated-toast';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { autostartAtRisk, autostartState, savePasswordCommand, type VpsStatus } from '@/lib/vps';

/** Windows: Benutzername oder Kennwort falsch */
const WRONG_PASSWORD = 1326;

/** Kommt der Worker nach einem Neustart nicht von selbst zurück, stehen hier Grund, Schritte und die Befehlszeile (1226-A2). */
export default function VpsAutologonWarning({ status }: { status: VpsStatus }) {
  const t = useT();
  const state = autostartState(status);
  const check = status.autologon_check;
  if (!check || !autostartAtRisk(state)) return null;

  const command = savePasswordCommand(check.setup_script);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      toast.success(t('vps.autologon.copied'));
    } catch {
      // Ohne Clipboard-Recht bleibt die Zeile markierbar
    }
  };
  const reason =
    state === 'failed' && check.code !== WRONG_PASSWORD
      ? t('vps.autologon.failed.code', { code: String(check.code) })
      : t(`vps.autologon.${state}.text`);

  return (
    <div data-testid="vps-autologon" data-state={state} data-selectable>
      <Alert tone={state === 'failed' ? 'danger' : 'warning'} title={t(`vps.autologon.${state}.title`)}>
        <p>{reason}</p>
        <ol className="mt-2 list-decimal space-y-0.5 pl-5">
          {state === 'failed' && <li>{t('vps.autologon.step.rdp')}</li>}
          <li>{t('vps.autologon.step.save')}</li>
        </ol>
        <code className="mt-2 block break-words rounded-md bg-muted px-2.5 py-2 font-mono text-xs text-foreground">{command}</code>
        <Button size="sm" variant="outline" wrapperClassName="mt-3" hint={t('vps.autologon.copy.hint')} onClick={() => void copy()} data-testid="vps-autologon-copy">
          <Copy size={14} aria-hidden="true" />
          {t('vps.autologon.copy')}
        </Button>
      </Alert>
    </div>
  );
}
