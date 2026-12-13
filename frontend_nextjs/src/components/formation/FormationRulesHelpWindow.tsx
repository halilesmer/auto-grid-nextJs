'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Settings } from 'lucide-react';
import { StateIcon, type RowState } from '@/components/formation/FormationChecklist';
import AnimatedTabs from '@/components/ui/animated-tabs';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { formRulesTab } from '@/lib/formation/rules';
import { FORMATION_HELP, type LaterWhen } from '@/lib/formation/rulesHelp';
import { ruleText } from '@/lib/formation/ruleTexts';
import type { ScanFormation } from '@/lib/formation/scan';
import { useAnalysisPrefsStore } from '@/store/useAnalysisPrefsStore';
import { HELP_SECTIONS, useFormationRulesHelpStore, type HelpSection, type HelpTab } from '@/store/useFormationRulesHelpStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';

const PANEL = 'frhelp-panel';
const STATES: readonly RowState[] = ['met', 'unmet', 'unmeasurable', 'inactive'];
/** C, das AB zurückholt, und D als Vielfaches von BC (BC-Inversion, ABCD-28/29) */
const BC_ROWS = [[38.2, '2.618'], [50, '2.0'], [61.8, '1.618']] as const;

function Heading({ children, anchor }: { children: ReactNode; anchor?: HelpSection }) {
  return (
    <h4 data-anchor={anchor} className="pt-1 text-[13px] font-semibold text-primary">
      {children}
    </h4>
  );
}

/** Regeltext; die ID steht nur als kleines Zeichen daneben, nie allein */
function RuleList({ ids, testId }: { ids: readonly string[]; testId: string }) {
  const locale = useLocale();
  const rules = useAnalysisPrefsStore((s) => s.formationRules);
  // Bei 100 % gibt es ABCD-06 nicht
  const shown = ids.filter((id) => id !== 'ABCD-06' || rules.abcdDeepestC < 1);
  return (
    <ul className="flex list-disc flex-col gap-0.5 pl-4" data-testid={testId}>
      {shown.map((id) => (
        <li key={id} data-help-rule={id}>
          {ruleText(locale, id, rules) ?? id} <span className="whitespace-nowrap font-mono text-[10px] text-muted-foreground">{id}</span>
        </li>
      ))}
    </ul>
  );
}

function GeneralTab({ form }: { form: ScanFormation | null }) {
  const t = useT();
  const tab = form ? formRulesTab(form) : null;
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {HELP_SECTIONS.map((s) => (
          <Button key={s} size="xs" variant="outline" data-testid={`frhelp-toc-${s}`} hint={t(`frhelp.sec.${s}.hint` as MessageKey)} onClick={() => useFormationRulesHelpStore.getState().openHelp(s)}>
            {t(`frhelp.sec.${s}` as MessageKey)}
          </Button>
        ))}
      </div>

      <Heading anchor="types">{t('frhelp.sec.types')}</Heading>
      <p>{t('frhelp.types.body')}</p>
      <p>{t('frhelp.types.veto')}</p>

      <Heading anchor="result">{t('frhelp.sec.result')}</Heading>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="text-muted-foreground">
            <th className="border-t border-border py-1 pr-2 font-medium">{t('frhelp.result.head.card')}</th>
            <th className="border-t border-border py-1 font-medium">{t('frhelp.result.head.verdict')}</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['frhelp.result.invalid', 'invalid', 'text-danger'],
              ['frhelp.result.waiting', 'forming', 'text-warning'],
              ['frhelp.result.gray', 'forming', 'text-warning'],
              ['frhelp.result.valid', 'valid', 'text-success'],
            ] as const
          ).map(([key, verdict, tone]) => (
            <tr key={key}>
              <td className="border-t border-border py-1 pr-2 align-top">{t(key)}</td>
              <td className={`border-t border-border py-1 align-top whitespace-nowrap ${tone}`}>{t(`formation.verdict.${verdict}` as MessageKey)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted-foreground">{t('frhelp.result.more')}</p>

      <Heading anchor="marks">{t('frhelp.sec.marks')}</Heading>
      <ul className="flex flex-col gap-1">
        {STATES.map((state) => (
          <li key={state} className="flex items-center gap-2">
            <StateIcon state={state} />
            <span>{t(`frhelp.marks.${state}` as MessageKey)}</span>
          </li>
        ))}
        {(['veto', 'info', 'secondary', 'assumption', 'inactive'] as const).map((mark) => (
          <li key={mark} className="flex items-start gap-2">
            <span className="shrink-0 rounded-[5px] border border-border px-1 text-[10px] text-muted-foreground">{t(`formation.mark.${mark}` as MessageKey)}</span>
            <span>{t(`formation.mark.${mark}.hint` as MessageKey)}</span>
          </li>
        ))}
        <li className="flex items-start gap-2">
          <span className="shrink-0 rounded-[5px] border border-warning/40 px-1 text-[10px] text-warning">{t('formation.frules.yours')}</span>
          <span>{t('frhelp.marks.yours')}</span>
        </li>
        <li className="flex items-start gap-2">
          <Settings size={13} aria-hidden="true" className="shrink-0 text-primary" />
          <span>{t('frhelp.marks.gear')}</span>
        </li>
      </ul>

      <Heading anchor="measure">{t('frhelp.sec.measure')}</Heading>
      {(['tf', 'wick', 'wave'] as const).map((item) => (
        <p key={item}>
          <b>{t(`frhelp.measure.${item}.title` as MessageKey)}: </b>
          {t(`frhelp.measure.${item}.body` as MessageKey)}
        </p>
      ))}

      <Heading anchor="settings">{t('frhelp.sec.settings')}</Heading>
      <p>{t('frhelp.settings.body')}</p>
      {tab ? (
        <Button size="xs" variant="outline" className="self-start" data-testid="frhelp-settings" hint={t('frhelp.settings.open.hint')} onClick={() => useSettingsDialogStore.getState().showRules({ tab })}>
          <Settings size={12} aria-hidden="true" />
          {t('frhelp.settings.open')}
        </Button>
      ) : (
        form && <p className="text-muted-foreground" data-testid="frhelp-settings-none">{t('frhelp.settings.none')}</p>
      )}
    </>
  );
}

/** Nur AB=CD: Regeln mit bedingter Art, das bleibende Ereignis, die Grenzen des D-Beins nach der Einstellung, Verstärkungen und BC-Inversion */
function AbcdSections() {
  const t = useT();
  const locale = useLocale();
  const rules = useAnalysisPrefsStore((s) => s.formationRules);
  const text = (id: string) => ruleText(locale, id, rules) ?? id;
  const dec = (value: string) => (locale === 'en' ? value : value.replace('.', ','));
  const num = (value: number) => dec(String(value));
  const pct = (value: number) => ({ tr: `%${num(value)}`, en: `${num(value)}%`, de: `${num(value)} %` })[locale];
  let closeKey: MessageKey = 'frhelp.abcd.legs.close.off';
  if (rules.abcdExtended) closeKey = rules.abcdExtendEliminated ? 'frhelp.abcd.legs.close.extends' : 'frhelp.abcd.legs.close.stays';
  const legs: [string, string][] = [
    [num(0.95), t('frhelp.abcd.legs.reached')],
    [dec('1.0'), t('frhelp.abcd.legs.entry')],
    [t('frhelp.abcd.legs.close'), t(closeKey)],
    [t('frhelp.abcd.legs.stop'), t('frhelp.abcd.legs.stop.text')],
    [t('frhelp.abcd.legs.emergency'), t('frhelp.abcd.legs.emergency.text')],
    [num(1.618), t(rules.abcdExtended ? 'frhelp.abcd.legs.limit.on' : 'frhelp.abcd.legs.limit.off')],
  ];
  return (
    <>
      <Heading>{t('frhelp.abcd.cond.title')}</Heading>
      <p>{t('frhelp.abcd.cond.divergence', { a: text('ABCD-19') })}</p>
      <p>{t('frhelp.abcd.cond.candle', { a: text('ABCD-20') })}</p>

      <Heading>{t('frhelp.abcd.sticky.title')}</Heading>
      <p>{t('frhelp.abcd.sticky.body', { a: text('ABCD-22') })}</p>

      <Heading>{t('frhelp.abcd.legs.title')}</Heading>
      <table className="w-full border-collapse text-left" data-testid="frhelp-legs">
        <tbody>
          {legs.map(([level, what]) => (
            <tr key={level}>
              <th className="w-28 border-t border-border py-1 pr-2 align-top font-medium">{level}</th>
              <td className="border-t border-border py-1 align-top">{what}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <Heading>{t('frhelp.abcd.bonus.title')}</Heading>
      <p>{t('frhelp.abcd.bonus.body')}</p>

      <Heading>{t('frhelp.abcd.bc.title')}</Heading>
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="text-muted-foreground">
            <th className="border-t border-border py-1 pr-2 font-medium">{t('frhelp.abcd.bc.head.c')}</th>
            <th className="border-t border-border py-1 font-medium">{t('frhelp.abcd.bc.head.d')}</th>
          </tr>
        </thead>
        <tbody>
          {BC_ROWS.map(([c, d]) => (
            <tr key={c}>
              <td className="border-t border-border py-1 pr-2">{pct(c)}</td>
              <td className="border-t border-border py-1">{d === '1.618' ? t('frhelp.abcd.bc.perfect') : dec(d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted-foreground">{t('frhelp.abcd.bc.note')}</p>
    </>
  );
}

function FormTab({ form }: { form: ScanFormation }) {
  const t = useT();
  const locale = useLocale();
  const rules = useAnalysisPrefsStore((s) => s.formationRules);
  const help = FORMATION_HELP[form];
  const laterTitle = (when: LaterWhen) => t(`frhelp.form.later.${when}` as MessageKey);
  const groups = [
    { key: 'structure', title: t('frhelp.form.structure'), ids: help.structure },
    { key: 'waiting', title: t('frhelp.form.waiting'), ids: help.waiting },
    ...help.later.map((l) => ({ key: `later-${l.when}`, title: laterTitle(l.when), ids: l.ids })),
    { key: 'noEffect', title: t('frhelp.form.noEffect'), ids: help.noEffect },
    { key: 'veto', title: t('frhelp.form.veto'), ids: help.veto },
  ].filter((g) => g.ids.length > 0);
  return (
    <>
      {groups.map((g) => (
        <section key={g.key} className="flex flex-col gap-1">
          <Heading>{g.title}</Heading>
          <RuleList ids={g.ids} testId={`frhelp-group-${g.key}`} />
        </section>
      ))}
      <p className="text-muted-foreground">{t('frhelp.form.exclusions')}</p>
      {help.notes.length > 0 && (
        <section className="flex flex-col gap-1" data-testid="frhelp-special">
          <Heading>{t('frhelp.form.special')}</Heading>
          {help.notes.map((note) => {
            const [a = '', b = ''] = (note.rules ?? []).map((id) => ruleText(locale, id, rules) ?? '');
            return <p key={note.key}>{t(note.key, { a, b })}</p>;
          })}
        </section>
      )}
      {form === 'ABCD' && <AbcdSections />}
      {!formRulesTab(form) && <p className="text-muted-foreground">{t('frhelp.settings.none')}</p>}
    </>
  );
}

function Body({ form }: { form: ScanFormation | null }) {
  const t = useT();
  const tab = useFormationRulesHelpStore((s) => (form ? s.tab : 'general'));
  const section = useFormationRulesHelpStore((s) => s.section);
  const request = useFormationRulesHelpStore((s) => s.request);
  const scroller = useRef<HTMLDivElement>(null);

  // Öffnen an einem Abschnitt: nur der Rumpf rollt, nicht die Seite
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const target = section ? box.querySelector<HTMLElement>(`[data-anchor="${section}"]`) : null;
    box.scrollTop = target ? target.offsetTop : 0;
  }, [section, request]);

  let name = '';
  if (form) name = form === 'ABCD' ? t('frhelp.abcdName') : t(`formation.form.${form}` as MessageKey);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="frhelp-window" data-form={form ?? ''}>
      <AnimatedTabs
        activeTab={tab}
        onChange={(id) => useFormationRulesHelpStore.getState().setTab(id as HelpTab)}
        panelId={() => PANEL}
        layoutId="frhelp"
        tabs={[
          { id: 'general', label: t('frhelp.tab.general'), hint: t('frhelp.tab.general.hint') },
          ...(form ? [{ id: 'form', label: t('frhelp.tab.form', { name }), hint: t('frhelp.tab.form.hint') }] : []),
        ]}
      />
      <div ref={scroller} id={PANEL} role="tabpanel" aria-labelledby={`frhelp-tab-${tab}`} data-testid="frhelp-body" className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pr-1 text-xs leading-relaxed">
        {tab === 'form' && form ? <FormTab form={form} /> : <GeneralTab form={form} />}
      </div>
    </div>
  );
}

/**
 * Fenster „Formasyon kuralları nedir?“ (1208-A7, E1): verschiebbar und ohne Verdeckung, die Karte bleibt bedienbar. `form` = Formation des
 * gewählten Kandidaten; ohne Kandidat (Zeiteinheit gewechselt) bleibt die zuletzt gezeigte.
 */
export function FormationRulesHelpWindow({ form }: { form: ScanFormation | null }) {
  const t = useT();
  const open = useFormationRulesHelpStore((s) => s.open);
  const shown = useFormationRulesHelpStore((s) => s.form);

  useEffect(() => {
    if (form) useFormationRulesHelpStore.getState().follow(form);
  }, [form]);
  // Beim Verlassen der Chartseite schließt das Fenster
  useEffect(() => () => useFormationRulesHelpStore.getState().close(), []);

  return (
    <Modal open={open} onClose={() => useFormationRulesHelpStore.getState().close()} title={t('frhelp.title')} label={t('frhelp.title')} windowId="formation-rules-help" modeless className="flex max-h-[min(44rem,calc(100dvh-4rem))] max-w-[30rem] flex-col p-4">
      <Body form={shown} />
    </Modal>
  );
}
