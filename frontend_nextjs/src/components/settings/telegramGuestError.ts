import axios from 'axios';
import { toast } from '@/components/ui/animated-toast';
import { t, type MessageKey } from '@/i18n';

/**
 * Fehler der Empfänger-Wege (FRM-96) als verständlicher Text: die `detail`-Texte des Workers sind englisch, darum entscheidet der Status.
 * Gibt den Status zurück (`null` = keine Antwort).
 */
export function guestError(err: unknown, fallback: MessageKey): number | null {
  const response = axios.isAxiosError(err) ? err.response : undefined;
  const status = response?.status ?? null;
  const detail = (response?.data as { detail?: unknown } | undefined)?.detail;
  let text = `${t(fallback)}: ${t('error.unreachable')}`;
  if (status === 404) text = t('sdlg.tg.g.error.gone');
  else if (status === 422) text = t('sdlg.tg.g.name.error');
  else if (status === 503) text = t('sdlg.tg.g.error.bot');
  else if (status === 409 && detail === 'telegram is not linked') text = t('sdlg.tg.g.locked');
  else if (status === 409 && detail === 'recipient limit reached') text = t('sdlg.tg.g.error.limit');
  else if (status === 409 && detail === 'link cannot be shown') text = t('sdlg.tg.g.error.show');
  else if (status === 409) text = t('sdlg.tg.g.error.state');
  else if (status !== null) text = `${t(fallback)} ${t('error.http', { status })}`;
  toast.error(text);
  return status;
}
