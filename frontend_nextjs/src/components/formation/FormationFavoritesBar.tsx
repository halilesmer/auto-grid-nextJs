'use client';

import { Tooltip } from '@/components/ui/tooltip';
import { CountBadge } from '@/components/formation/FormationForms';
import { useT, type MessageKey } from '@/i18n';
import { CONTEXT_TIMEFRAMES } from '@/lib/formation/params';
import { formedSummary, timeframeCount, type FavoritesMode, type FavoritesScope, type FavoritesTf, type FormedBySymbol, type ScanFormation } from '@/lib/formation/scan';
import { cn } from '@/lib/utils';

/** Kurznamen wie bei TradingView; intern bleiben es die Zeiteinheiten der Erkennung. „ALL“ = Knopf „Hepsi“ (alle vier). */
export const TF_LABEL: Record<Exclude<FavoritesTf, 'ALL'>, string> = { M15: '15m', H1: '1h', H4: '4h', D1: 'D' };
/** Geçmiş penceresinin zaman dilimi şeridi: „Hepsi“ ve dört zaman dilimi */
export const TF_ORDER: readonly FavoritesTf[] = ['ALL', ...[...CONTEXT_TIMEFRAMES].reverse()];

/**
 * Alle Knöpfe der Favoriten haben eine Form (Entwurf 01.12., wie die Zeitraum-Auswahl des Charts): gedrückt = Akzentfläche, volle Schrift
 * und eine 2-px-Linie in `primary` am unteren Rand; nicht gedrückt = Kartenfläche, gedämpfte Schrift.
 */
export const base = 'relative inline-flex shrink-0 cursor-pointer items-center text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';
export const look = (pressed: boolean) =>
  pressed ? 'bg-accent text-accent-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary' : 'bg-card text-muted-foreground hover:text-foreground';
/** Einzelner Knopf mit eigenem Rahmen („Zorunlu şartlar“, „Takip“, Formationen) */
export const chip = (pressed: boolean) => cn(base, 'h-7 overflow-hidden rounded-lg border border-border px-2', look(pressed));

export const tfLabel = (t: ReturnType<typeof useT>, tf: FavoritesTf) => (tf === 'ALL' ? t('formation.fav.tf.all') : TF_LABEL[tf]);

/**
 * Zeitraum-Zeile der Favoriten (1207-A2): der letzte Schritt nach Art und Formation, ein Filter ohne Pflicht. Nichts gedrückt = alle vier Zeiträume;
 * ein zweiter Klick hebt die Wahl auf. Zeiträume ohne Formation im Umfang (mit gewählter Formation: ohne diese Formation) sind gesperrt.
 * Die Zahl = Favoriten mit einer Formation im Zeitraum. Der Chart wechselt erst beim Klick auf ein Produkt. Filtert ohne neue Anfragen.
 */
export function FavoritesTimeframes({ results, scope, form, onTimeframe }: {
  results: FormedBySymbol;
  scope: FavoritesScope;
  form: ScanFormation | null;
  onTimeframe: (tf: Exclude<FavoritesTf, 'ALL'>) => void;
}) {
  const t = useT();
  const formName = form ? t(`formation.form.${form}` as MessageKey) : null;
  return (
    <div role="group" aria-label={t('formation.tf.label')} className="pointer-events-auto flex h-[38px] min-w-0 items-center lg:h-auto" data-testid="favorites-timeframes">
      <div className="flex h-7 max-w-full items-stretch overflow-x-auto rounded-lg border border-border bg-card [&>span+span]:border-l [&>span+span]:border-border">
        {[...CONTEXT_TIMEFRAMES].reverse().map((x) => {
          const count = timeframeCount(results, { ...scope, tf: x }, form);
          const label = TF_LABEL[x];
          const off = count === 0 && x !== scope.tf;
          let hint = formName ? t('formation.fav.tf.form.hint', { tf: label, form: formName, count }) : t('formation.fav.tf.hint', { tf: label, count });
          if (off) hint = formName ? t('formation.fav.tf.off.form.hint', { tf: label, form: formName }) : t('formation.fav.tf.off.hint', { tf: label });
          return (
            <Tooltip key={x} content={hint} role="presentation">
              <button
                type="button"
                aria-pressed={x === scope.tf}
                disabled={off}
                data-testid={`fav-tf-${x}`}
                onClick={() => onTimeframe(x)}
                className={cn(base, 'px-[5px]', look(x === scope.tf), off && 'cursor-not-allowed opacity-40 hover:text-muted-foreground')}
              >
                {label}
                <CountBadge count={count} active={false} />
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Knöpfe „Zorunlu şartlar“ und „Takip“ (FRM-29, FRM-51): höchstens einer ist gedrückt, ein Klick lässt den anderen los.
 * „Zorunlu şartlar“: nur gültige Formationen; „Takip“: noch nicht gültige mit C-Punkt und mindestens 3 erfüllten Pflichtregeln; beide los: alle gezählten.
 */
export function FavoritesModes({ mode, onToggle, onHistory, historyOpen = false }: { mode: FavoritesMode; onToggle: (mode: Exclude<FavoritesMode, 'all'>) => void; onHistory?: () => void; historyOpen?: boolean }) {
  const t = useT();
  return (
    <div className="flex items-center gap-1.5" data-testid="favorites-modes">
      <Tooltip content={t('formation.fav.onlyValid.hint')} role="presentation">
        <button type="button" aria-pressed={mode === 'valid'} data-testid="fav-only-valid" onClick={() => onToggle('valid')} className={chip(mode === 'valid')}>
          {t('formation.fav.onlyValid')}
        </button>
      </Tooltip>
      <Tooltip content={t('formation.fav.watch.hint')} role="presentation">
        <button type="button" aria-pressed={mode === 'watch'} data-testid="fav-watch" onClick={() => onToggle('watch')} className={chip(mode === 'watch')}>
          {t('formation.fav.watch')}
        </button>
      </Tooltip>
      {onHistory && (
        <Tooltip content={t('formation.fav.history.hint')} role="presentation">
          <button type="button" aria-haspopup="dialog" aria-expanded={historyOpen} data-testid="fav-history" onClick={onHistory} className={chip(historyOpen)}>
            {t('formation.fav.history')}
          </button>
        </Tooltip>
      )}
    </div>
  );
}

/** Formations-Zeile der Favoriten: nur Formationen, die im Umfang in mindestens einem Favoriten stehen; die Zahl = Produkte. */
export function FavoritesForms({ results, scope, filter, onForm }: {
  results: FormedBySymbol;
  scope: FavoritesScope;
  filter: ScanFormation | null;
  onForm: (form: ScanFormation) => void;
}) {
  const t = useT();
  const summary = formedSummary(results, scope);
  return (
    <div role="group" aria-label={t('formation.form.label')} className="flex min-h-[30px] flex-wrap items-center gap-1 px-2 pb-2 pt-0.5" data-testid="favorites-forms">
      {summary.length === 0 ? (
        <p className="text-[11px] text-muted-foreground" data-testid="favorites-forms-empty">{t(scope.tf === 'ALL' ? 'formation.fav.noForms.all' : 'formation.fav.noForms')}</p>
      ) : (
        summary.map(({ form, symbols }) => {
          const name = t(`formation.form.${form}` as MessageKey);
          const hint = scope.tf === 'ALL' ? t('formation.fav.form.all.hint', { form: name, count: symbols.length }) : t('formation.fav.form.hint', { form: name, count: symbols.length });
          return (
            <Tooltip key={form} content={hint} role="presentation">
              <button type="button" aria-pressed={form === filter} data-testid={`fav-form-${form}`} onClick={() => onForm(form)} className={chip(form === filter)}>
                {name}
                <CountBadge count={symbols.length} active={false} />
              </button>
            </Tooltip>
          );
        })
      )}
    </div>
  );
}
