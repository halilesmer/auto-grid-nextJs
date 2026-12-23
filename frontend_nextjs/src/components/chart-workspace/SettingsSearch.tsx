'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { matchRange } from '@/lib/chart-workspace/settingsSearch';
import { cn } from '@/lib/utils';

/**
 * Grafik ayarlarında arama (UI-38): pencere sorguyu buradan verir; bölümlerin içeriği (katman tabloları dahil) kendini süzer.
 * Her sonuç `data-search-item` taşır: pencere sayıları bu işaretten okur, „Göster“ ayarı onunla bulur.
 */
export interface SettingsSearch {
  /** Normalize edilmiş sorgu; boş = arama yok */
  query: string;
  /** İçeriğin süzüleceği sorgu: bölüm adı eşleştiyse boş (hepsi listelenir), vurgu yine `query` ile */
  filter: string;
  /** Kısa süre vurgulanan ayar */
  flash: string;
  /** Aramayı kapatıp ayarı kendi bölümünde açar (yalnız arama sırasında çağrılır) */
  show: (section: string, id: string) => void;
  section: string;
}

export const SettingsSearchContext = createContext<SettingsSearch>({ query: '', filter: '', flash: '', show: () => {}, section: '' });
export const useSettingsSearch = () => useContext(SettingsSearchContext);

/** Metinde eşleşen parçayı işaretler; arama yoksa düz metin */
export function Highlight({ text }: { text: string }) {
  const range = matchRange(text, useSettingsSearch().query);
  if (!range) return text;
  return <>{text.slice(0, range[0])}<mark className="rounded-sm bg-primary/20 text-inherit">{text.slice(...range)}</mark>{text.slice(range[1])}</>;
}

export function ShowButton({ id, name }: { id: string; name: string }) {
  const t = useT();
  const { query, show, section } = useSettingsSearch();
  if (!query) return null;
  return (
    <Button size="sm" variant="ghost" hint={t('cw.search.show.hint')} aria-label={t('cw.search.showNamed', { name })} onClick={() => show(section, id)}>
      {t('cw.search.show')}<ArrowRight className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

export const searchItemClass = (flash: boolean) => cn('rounded-lg transition-colors', flash && 'bg-primary/15');

/** Tek sonuç: kart ya da seçenek satırı. Arama sırasında sağında „Göster“ durur. */
export function SearchItem({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  const { query, flash } = useSettingsSearch();
  return (
    <div data-search-item={id} className={cn(searchItemClass(flash === id), 'min-w-0', query ? 'flex items-start gap-2' : 'grid')}>
      <div className="grid min-w-0 flex-1">{children}</div>
      <ShowButton id={id} name={name} />
    </div>
  );
}
