/**
 * Aynı hesabın ayar yazmaları sırayla gider (SET-08). Cevaplar gönderiliş sırasıyla gelir; yoksa art arda iki kayıtta
 * sayfanın elindeki sürüm geride kalır ve kendi kaydı „başka yerde değişti“ diye reddedilirdi.
 */
const tails = new Map<string, Promise<unknown>>();

export function queueSettingsWrite<T>(accountId: string, write: () => Promise<T>): Promise<T> {
  const next = (tails.get(accountId) ?? Promise.resolve()).then(write);
  tails.set(accountId, next.catch(() => {}));
  return next;
}
