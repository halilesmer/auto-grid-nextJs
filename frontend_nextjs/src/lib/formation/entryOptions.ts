/**
 * Giriş çizgisi ve D oku seçeneklerinin tek listesi (D oku 1201-A1.8): işaret menüleri ve grafik ayarlarındaki
 * "Giriş ve D oku" bloğu aynı listeden çizilir. İşaret = grafikte tıklanan yer.
 */
import type { EntrySettings } from './entrySettings';
import type { FormationLineRole } from './lineStyle';

export type EntryMark = 'entry' | 'status' | 'distance' | 'ring' | 'stops';

export const ENTRY_MARKS: readonly EntryMark[] = ['entry', 'status', 'distance', 'ring', 'stops'];

/** Seçenekleri enum olanlar ve değerleri */
export const ENTRY_CHOICES: { [K in keyof EntrySettings]?: readonly EntrySettings[K][] } = {
  entryWhen: ['always', 'open'],
  status: ['tag', 'pill', 'none'],
  arrowColor: ['gray', 'side'],
  from: ['live', 'close'],
  dq: ['entry', 'extreme'],
};

/** Hangi işaret hangi anahtarları taşır; sıra ekranda görünen sıradır */
export const MARK_OPTIONS: Record<EntryMark, (keyof EntrySettings)[]> = {
  entry: ['entryWhen', 'planDashed', 'source', 'axis'],
  status: ['status', 'pulse'],
  distance: ['arrowColor', 'pips', 'from'],
  ring: ['dq', 'extreme'],
  stops: ['fill', 'dGrey'],
};

/** Işaretin çizgi rolleri: renk, tip, kalınlık ve görünürlük bunlarda durur */
export const MARK_ROLES: Record<EntryMark, FormationLineRole[]> = {
  entry: ['entry'],
  status: [],
  distance: ['distance'],
  ring: [],
  stops: ['stop', 'takeProfit'],
};

/** Çizgi rolünden işaret (çizgi tıklamasında hangi menü açılsın) */
export const MARK_OF_ROLE: Partial<Record<FormationLineRole, EntryMark>> = { entry: 'entry', distance: 'distance', stop: 'stops', takeProfit: 'stops' };
