/**
 * Daten des Fensters „Formasyon kuralları nedir?“ je Formation (1208-A7, E1), Reiter „Bu formasyonda“. Die Listen folgen `causesInvalid` und dem
 * `forming`-Zweig des jeweiligen Prüfers (`*Checks.ts`, 1212-B5.1: die Erklärung beschreibt den Code); die Regeltexte kommen aus `ruleTexts.ts`.
 * Jede Pflichtregel steht in genau einer der vier Listen; formation-rules-help-lib.spec.ts vergleicht sie mit den Kandidaten der Prüfer.
 */
import type { MessageKey } from '@/i18n';
import { ABCD_CHECK_IDS } from './abcdChecks';
import { BAT_CHECK_IDS } from './batChecks';
import { BUT_CHECK_IDS } from './butChecks';
import { CDT_CHECK_IDS } from './cdtChecks';
import { CRB_CHECK_IDS } from './crbChecks';
import { CYP_CHECK_IDS } from './cypChecks';
import { F2618_CHECK_IDS } from './f2618Checks';
import { GAR_CHECK_IDS } from './garChecks';
import { LIB_CHECK_IDS } from './libChecks';
import { OBO_CHECK_IDS } from './oboChecks';
import type { ScanFormation } from './scan';
import { TDF_CHECK_IDS } from './tdfChecks';

/** Ab wann eine zunächst wartende Regel „ungültig“ macht: D erreicht, Ausbruch, P3 fertig, Berührung */
export type LaterWhen = 'd' | 'break' | 'p3' | 'touch';

/** Sonderfall als Satz; `rules` = IDs, deren Kurztexte in `{a}` und `{b}` stehen */
export interface HelpNote {
  key: MessageKey;
  rules?: readonly [string] | readonly [string, string];
}

export interface FormationHelp {
  checkIds: readonly string[];
  /** baut die Form: nicht erfüllt → ungültig */
  structure: readonly string[];
  /** wartet auf ein Ereignis: nicht erfüllt → im Aufbau */
  waiting: readonly string[];
  /** wartet erst, macht nach dem Ereignis ungültig */
  later: readonly { when: LaterWhen; ids: readonly string[] }[];
  /** Pflichtzeile ohne Einfluss auf das Urteil */
  noEffect: readonly string[];
  notes: readonly HelpNote[];
  /** Veto-Zeilen (SIG-15/16): stehen bei den Ausschlüssen, ändern das Urteil nicht */
  veto: readonly string[];
}

const n = (code: string, ...list: number[]) => list.map((x) => `${code}-${String(x).padStart(2, '0')}`);
const VETO = ['SIG-15', 'SIG-16'] as const;
const NONE: readonly string[] = [];

type Entry = Pick<FormationHelp, 'checkIds' | 'structure' | 'waiting'> & Partial<FormationHelp>;
const help = (e: Entry): FormationHelp => ({ later: [], noEffect: NONE, notes: [], veto: NONE, ...e });

export const FORMATION_HELP: Record<ScanFormation, FormationHelp> = {
  ABCD: help({
    checkIds: ABCD_CHECK_IDS,
    structure: n('ABCD', 1, 2, 4, 5, 6),
    // ABCD-11 ist erfüllt oder grau (ohne ATR → im Aufbau), nie „nicht erfüllt“
    waiting: n('ABCD', 3, 8, 11),
    later: [{ when: 'd', ids: n('ABCD', 10) }],
    noEffect: n('ABCD', 7),
  }),
  GAR: help({ checkIds: GAR_CHECK_IDS, structure: n('GAR', 1, 2, 3, 4, 8, 9), waiting: n('GAR', 5) }),
  BAT: help({
    checkIds: BAT_CHECK_IDS,
    structure: n('BAT', 1, 2, 3, 4, 5, 6, 8, 9),
    waiting: n('BAT', 7),
    notes: [{ key: 'frhelp.note.bat', rules: ['BAT-01', 'BAT-02'] }],
  }),
  BUT: help({ checkIds: BUT_CHECK_IDS, structure: n('BUT', 1, 2, 4), waiting: n('BUT', 6, 7), notes: [{ key: 'frhelp.note.entry' }] }),
  CRB: help({
    checkIds: CRB_CHECK_IDS,
    structure: n('CRB', 1, 2, 6, 8),
    waiting: n('CRB', 4, 5),
    notes: [{ key: 'frhelp.note.crb' }, { key: 'frhelp.note.entry' }],
  }),
  CYP: help({ checkIds: CYP_CHECK_IDS, structure: n('CYP', 1, 2, 3, 4, 5, 6), waiting: n('CYP', 7) }),
  CDT: help({
    checkIds: CDT_CHECK_IDS,
    structure: n('CDT', 1, 2, 3, 4, 6),
    waiting: n('CDT', 5, 12, 13),
    notes: [{ key: 'frhelp.note.cdt', rules: ['CDT-12', 'CDT-13'] }],
    veto: VETO,
  }),
  LIB: help({
    checkIds: LIB_CHECK_IDS,
    structure: n('LIB', 1),
    waiting: n('LIB', 4, 12),
    later: [{ when: 'p3', ids: n('LIB', 2, 3, 7) }],
    notes: [{ key: 'frhelp.note.lib', rules: ['LIB-07'] }],
    veto: VETO,
  }),
  OBO: help({
    checkIds: OBO_CHECK_IDS,
    structure: n('OBO', 1, 2, 3, 4, 5),
    waiting: n('OBO', 11),
    later: [{ when: 'break', ids: n('OBO', 12) }],
    notes: [{ key: 'frhelp.note.obo' }],
    veto: VETO,
  }),
  TDF: help({
    checkIds: TDF_CHECK_IDS,
    structure: n('TDF', 1, 2, 10, 11, 13, 16, 21, 22, 24),
    waiting: n('TDF', 4, 19),
    later: [{ when: 'break', ids: n('TDF', 5) }],
    notes: [{ key: 'frhelp.note.tdf' }, { key: 'frhelp.note.tdf.calm', rules: ['TDF-03'] }],
    veto: VETO,
  }),
  '2618': help({
    checkIds: F2618_CHECK_IDS,
    structure: n('2618', 1),
    waiting: n('2618', 2, 3, 4, 5),
    later: [{ when: 'touch', ids: n('2618', 6) }],
    notes: [{ key: 'frhelp.note.2618', rules: ['2618-01'] }],
  }),
};
