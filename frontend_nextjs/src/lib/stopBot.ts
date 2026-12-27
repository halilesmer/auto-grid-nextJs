import { t } from '@/i18n';
import { axiosInstance } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/apiError';
import { useLogsStore } from '@/store';

/**
 * Botu durdurur (açık pozisyon ve emirlere dokunmaz). Steuerleiste (BotControls) ve ayarlardaki hesap listesi (ACC-16) kullanır.
 * Başarıda null, aksi halde hata metni.
 */
export async function stopBot(accountId: string): Promise<string | null> {
  const pushActivity = useLogsStore.getState().pushActivity;
  pushActivity('info', t('bot.activity.stopRequested', { account: accountId }));
  try {
    await axiosInstance.post(`/stop?account_id=${accountId}`, {});
    pushActivity('success', t('bot.activity.stopped'));
    return null;
  } catch (err) {
    const message = await getApiErrorMessage(err, t('bot.stopFailed'));
    pushActivity('error', t('bot.activity.stopFailed', { message }));
    return message;
  }
}
