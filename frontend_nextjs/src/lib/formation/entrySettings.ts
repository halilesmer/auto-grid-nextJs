/**
 * Giriş çizgisi ve D oku ayarları (D oku 1201-A1.8): renk, tip, kalınlık ve görünürlük `lineStyle.ts` rollerinde durur
 * (entry, distance, stop, takeProfit); buradaki öteki anahtarlar `formation_style` tercihinin içinde `{ style, entry }` olarak saklanır.
 * Reine Daten, ohne React. Varsayılan = onaylı öneri (A1.1–A1.5).
 */
export interface EntrySettings {
  /** Giriş çizgisi: her zaman / yalnız işlem açılınca */
  entryWhen: 'always' | 'open';
  /** Fiyat gelmeden kesikli */
  planDashed: boolean;
  /** Seviyenin kaynağını yaz ("Giriş · D = XA 1,272") */
  source: boolean;
  /** Fiyatları eksende göster */
  axis: boolean;
  /** Durum etiketi: çizginin ucunda etiket / son mumun yanında kutu / gösterme */
  status: 'tag' | 'pill' | 'none';
  /** Yakınken yanıp sönsün */
  pulse: boolean;
  /** Uzaklık oku rengi */
  arrowColor: 'gray' | 'side';
  /** Pip yazısı okun yanında */
  pips: boolean;
  /** Pip nereden ölçülsün */
  from: 'live' | 'close';
  /** D? halkasının yeri */
  dq: 'entry' | 'extreme';
  /** En yüksek / en düşük noktayı göster */
  extreme: boolean;
  /** Girişle stop ve hedefler arasını boya */
  fill: boolean;
  /** D seviyesini ince gri çizgiyle göster (Butterfly, Crab) */
  dGrey: boolean;
}

export const DEFAULT_ENTRY_SETTINGS: EntrySettings = {
  entryWhen: 'always',
  planDashed: true,
  source: true,
  axis: true,
  status: 'tag',
  pulse: true,
  arrowColor: 'gray',
  pips: true,
  from: 'live',
  dq: 'entry',
  extreme: true,
  fill: true,
  dGrey: true,
};

/** Seçenekleri enum olanlar ve değerleri (tek kaynak; menü ve ayar bloğu da bunu kullanır) */
export const ENTRY_CHOICES: { [K in keyof EntrySettings]?: readonly EntrySettings[K][] } = {
  entryWhen: ['always', 'open'],
  status: ['tag', 'pill', 'none'],
  arrowColor: ['gray', 'side'],
  from: ['live', 'close'],
  dq: ['entry', 'extreme'],
};

/** Alter oder kaputter Speicherstand: jedes fehlende oder ungültige Feld fällt auf die Vorgabe */
export function sanitizeEntrySettings(raw: unknown): EntrySettings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_ENTRY_SETTINGS) as (keyof EntrySettings)[]) {
    const def = DEFAULT_ENTRY_SETTINGS[key];
    const choices = ENTRY_CHOICES[key] as readonly unknown[] | undefined;
    const v = r[key];
    const valid = choices ? choices.includes(v) : typeof v === 'boolean';
    out[key] = valid ? v : def;
  }
  return out as unknown as EntrySettings;
}
