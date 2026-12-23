/**
 * Grafik ayarlarında arama (UI-38, 1223-B1). Reine Funktionen, ohne React.
 * Büyük/küçük harf ve Türkçe harfler fark etmez ("cizgi" = "Çizgi"). Her karakter tek karaktere çevrilir:
 * bulunan konum özgün metinde de geçerlidir (vurgu için).
 */
const FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', ä: 'a', â: 'a', î: 'i', û: 'u', '’': "'" };

export const normalizeSearch = (text: string): string =>
  Array.from(text, (char) => {
    const lower = char.toLocaleLowerCase('tr');
    return FOLD[lower] ?? lower;
  }).join('');

/** `query` zaten normalize edilmiş olmalı */
export function matchRange(text: string, query: string): [number, number] | null {
  const start = query ? normalizeSearch(text).indexOf(query) : -1;
  return start < 0 ? null : [start, start + query.length];
}

/** Boş arama her şeyle eşleşir */
export const matchesSearch = (query: string, ...texts: string[]): boolean => !query || texts.some((text) => normalizeSearch(text).includes(query));
