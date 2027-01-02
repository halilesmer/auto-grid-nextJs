'use client';

import { useEffect, useId, useRef, useState, type ToggleEvent } from 'react';
import { CircleHelp } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { useFormationRulesHelpStore } from '@/store/useFormationRulesHelpStore';

const GAP = 8;

/**
 * „?“ der Gruppe „Dışlama“ (0102-A4): die Erklärung steht nur nach einem Klick da, nicht beim Darüberfahren. Natives Popover (`auto`):
 * ein Klick daneben, ein zweiter Klick auf „?“ und Escape schließen es; im Top-Layer schneidet es keine Karte ab.
 */
export function ExclusionHelp({ example, veto }: { example: string | null; veto: boolean }) {
  const t = useT();
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const onToggle = (e: ToggleEvent<HTMLDivElement>) => {
    const tip = e.currentTarget;
    const button = buttonRef.current;
    const shown = e.newState === 'open';
    setOpen(shown);
    if (shown && button) {
      const a = button.getBoundingClientRect();
      const r = tip.getBoundingClientRect();
      const above = a.top - r.height - GAP;
      tip.style.top = `${above >= GAP ? above : a.bottom + GAP}px`;
      tip.style.left = `${Math.max(GAP, Math.min(a.left + a.width / 2 - r.width / 2, window.innerWidth - r.width - GAP))}px`;
    }
    // Erst nach dem Setzen der Lage zeigen (sonst blitzt es in der Bildschirmmitte auf)
    tip.style.visibility = shown ? 'visible' : 'hidden';
  };

  // Verschiebt sich der Anker (Scrollen, Größenänderung), schließt sich die Erklärung
  useEffect(() => {
    if (!open) return;
    const close = (e?: Event) => {
      if (!(e?.target instanceof Node && tipRef.current?.contains(e.target))) tipRef.current?.hidePopover();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <span className="inline-flex self-center">
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={id}
        data-testid="group-help-exclusion"
        data-tooltip-trigger
        aria-label={t('formation.exclHelp.label')}
        className="-ml-1.5 grid size-5 cursor-pointer place-items-center rounded-full hover:bg-accent hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CircleHelp size={13} aria-hidden="true" />
      </button>
      <div
        ref={tipRef}
        id={id}
        popover="auto"
        onToggle={onToggle}
        data-testid="exclusion-help"
        style={{ visibility: 'hidden' }}
        className="fixed inset-auto m-0 w-64 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-3 text-left text-xs font-normal normal-case leading-snug tracking-normal text-popover-foreground shadow-xl shadow-black/10 dark:shadow-black/50"
      >
        <div className="flex flex-col gap-1.5">
          <p>
            <b>{t('formation.group.exclusion')}: </b>
            <span>{t('formation.exclHelp.what')}</span>
          </p>
          <p>
            {t('formation.exclHelp.marks')}
            {example && ` ${t('formation.exclHelp.example', { rule: example })}`}
          </p>
          {veto && <p className="text-muted-foreground">{t('formation.exclHelp.veto')}</p>}
          <Tooltip content={t('formation.group.help.hint')} className="self-start">
            <button
              type="button"
              onClick={() => {
                tipRef.current?.hidePopover();
                useFormationRulesHelpStore.getState().openHelp('types');
              }}
              className="cursor-pointer rounded-[3px] py-0.5 font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('formation.exclHelp.all')}
            </button>
          </Tooltip>
        </div>
      </div>
    </span>
  );
}
