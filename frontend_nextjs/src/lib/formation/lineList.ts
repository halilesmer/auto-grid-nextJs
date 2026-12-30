/**
 * Formasyon çizgilerinin listesi (FRM-97, 1230-A1.2): her formasyonda çizilen her çizgi, grubu ve grafikteki anahtarları.
 * Kullanıcı istemediği çizgiyi buradan kapatır; seçim formasyon başına saklanır (`formation_style` tercihinde `hidden`).
 * Saf veri ve saf fonksiyonlar, React yok.
 *
 * Anahtar (`Prim.keys`): çizim kimliği (`Z-GAR-04`), oran çizgisinde `kimlik@oran` (`Z-GAR-02@0.618`), ayrıca `points`, `expected`, `extreme`, `D-LEVEL`, `K-POINT`.
 * Giriş, stop, hedef, boyama ve uzaklık oku bütün formasyonlarda ortaktır (`TRADE_LINES`): onların anahtarı çizgi stilindeki görünürlüktür.
 */
import type { EntrySettings } from './entrySettings';
import type { FormationLineRole, FormationStyle } from './lineStyle';
import { SCAN_FORMATIONS, type ScanFormation } from './scan';

type Leg = 'XA' | 'AB' | 'BC' | 'XC' | 'P2P3' | 'SH1' | 'H1LOW' | 'H2I';
export type LineGroupId = Leg | 'levels' | 'zones' | 'shape' | 'waitingD' | 'waiting' | 'neck' | 'borders' | 'rsi' | 'marks' | 'trade';

export interface FormationLine {
  id: string;
  group: LineGroupId;
  keys: readonly string[];
  /** Oran çizgisi: adı orandır */
  ratio?: number;
  /** Ad anahtarı (`formation.lines.name.<name>`); oran çizgisinde ek ("0,236 (çanak)") */
  name?: string;
  /** Açıklama anahtarı (`formation.lines.about.<about>`) */
  about: string;
  /** Çizginin rolü: rol gizliyse („Bu çizgiyi gizle“) çizgi de görünmez */
  role?: FormationLineRole;
  /** Aynı çizginin giriş ayarlarındaki anahtarı */
  option?: 'dGrey' | 'extreme' | 'fill';
}

/** Oran anahtarı: kayan nokta kalıntısı olmadan (1 + 0,272 = 1.272) */
export const ratioKey = (drawing: string, level: number): string => `${drawing}@${Number(level.toFixed(3))}`;

/** Oran çizgileri; `drawings` birden çoksa aynı oranı çizen bütün çizimler. `help`: yalnız okumayı kolaylaştıran oranlar */
const ratios = (form: ScanFormation, leg: Leg, drawings: string[], levels: number[], extra: { help?: number[]; name?: string; role?: FormationLineRole } = {}): FormationLine[] =>
  levels.map((r) => ({
    id: `${leg}${r}`, group: leg, keys: drawings.map((d) => ratioKey(d, r)), ratio: r, name: extra.name,
    about: extra.help?.includes(r) ? 'help' : `${form}.${leg}${r}`, role: extra.role ?? 'ratio',
  }));

const line = (group: LineGroupId, name: string, keys: string[], role?: FormationLineRole, about = name): FormationLine => ({ id: name, group, keys, name, about, role });

const shape = (zigzag: string): FormationLine[] => [line('shape', 'legs', [zigzag], 'zigzag'), line('shape', 'points', ['points'])];
const WAITING_D: FormationLine[] = [
  line('waitingD', 'expected', ['expected'], 'expected'),
  { ...line('waitingD', 'extreme', ['extreme']), option: 'extreme' },
];
const D_LEVEL: FormationLine = { ...line('levels', 'dLevel', ['D-LEVEL'], 'ratio'), option: 'dGrey' };
const BREAK_PATH = line('waiting', 'breakPath', ['expected'], 'expected');

/** Formasyona ait çizgiler, menüdeki sırayla (bir grubun çizgileri yan yana durur) */
export const FORMATION_LINES: Record<ScanFormation, readonly FormationLine[]> = {
  ABCD: [
    ...ratios('ABCD', 'AB', ['Z-ABCD-03'], [0.382, -0.272]),
    line('levels', 'levelOne', ['levelOne'], 'target'),
    line('levels', 'ext1382', ['ext1382'], 'target'),
    line('levels', 'ext1618', ['ext1618'], 'target'),
    line('levels', 'passedLevelOne', ['Z-ABCD-13', 'Z-ABCD-14'], 'target'),
    line('levels', 'passed1382', ['Z-ABCD-15', 'Z-ABCD-16'], 'target'),
    line('levels', 'bigTarget', ['Z-ABCD-09', 'Z-ABCD-10'], 'takeProfit'),
    line('zones', 'dZone', ['Z-ABCD-04'], 'zone', 'ABCD.dZone'),
    ...shape('Z-ABCD-01'),
    ...WAITING_D,
  ],
  GAR: [
    ...ratios('GAR', 'XA', ['Z-GAR-02'], [0.5, 0.618, 0.786, 0.886], { help: [0.5, 0.886] }),
    ...ratios('GAR', 'AB', ['Z-GAR-03'], [0.618, 0.786, 0.886, -0.272]),
    line('levels', 'abcdLevel', ['Z-GAR-04'], 'target'),
    line('zones', 'dZone', ['Z-GAR-05'], 'zone'),
    ...shape('Z-GAR-01'),
    ...WAITING_D,
  ],
  BAT: [
    ...ratios('BAT', 'XA', ['Z-BAT-02'], [0.5, 0.618, 0.886]),
    ...ratios('BAT', 'AB', ['Z-BAT-03'], [0.382]),
    line('levels', 'abcdLevel', ['Z-BAT-04'], 'target'),
    line('zones', 'dZone', ['Z-BAT-05'], 'zone'),
    ...shape('Z-BAT-01'),
    ...WAITING_D,
  ],
  BUT: [
    ...ratios('BUT', 'XA', ['Z-BUT-01'], [0.786, 0.886, 1.272]),
    ...ratios('BUT', 'AB', ['Z-BUT-02'], [0.382, 0.618, 0.786, 0.886], { help: [0.786] }),
    ...ratios('BUT', 'AB', ['Z-BUT-04'], [1]),
    ...ratios('BUT', 'AB', ['Z-BUT-02'], [-0.618]),
    ...ratios('BUT', 'BC', ['Z-BUT-03'], [2]),
    D_LEVEL,
    ...shape('Z-BUT-06'),
    ...WAITING_D,
  ],
  CRB: [
    ...ratios('CRB', 'XA', ['Z-CRB-01'], [0.382, 0.618, 0.786, 0.886, 1, 1.618], { help: [0.618] }),
    ...ratios('CRB', 'AB', ['Z-CRB-02'], [0.382, 0.786, 0.886], { help: [0.786] }),
    ...ratios('CRB', 'BC', ['Z-CRB-03'], [2, 2.618, 3.618]),
    D_LEVEL,
    ...shape('Z-CRB-05'),
    ...WAITING_D,
  ],
  CYP: [
    ...ratios('CYP', 'XA', ['Z-CYP-01'], [0.382, -0.272, -0.414]),
    ...ratios('CYP', 'XC', ['Z-CYP-02'], [0.786]),
    ...ratios('CYP', 'BC', ['Z-CYP-04'], [1.272]),
    line('marks', 'dSquare', ['Z-CYP-06']),
    ...shape('Z-CYP-05'),
    ...WAITING_D,
  ],
  CDT: [
    line('levels', 'neckLevel', ['Z-CDT-06'], 'target'),
    line('zones', 'firstPeak', ['Z-CDT-01'], 'zone'),
    line('zones', 'betweenPeaks', ['Z-CDT-02'], 'zone'),
    line('zones', 'neckZone', ['Z-CDT-03'], 'zone', 'CDT.neckZone'),
    line('rsi', 'rsiExtreme', ['Z-CDT-04']),
  ],
  LIB: [
    ...ratios('LIB', 'P2P3', ['Z-LIB-03'], [0.382], { role: 'target' }),
    // 0,786 iki çizimde: biri kural (oran rolü), biri işlem (hedef rolü); tek seçimle ikisi de gider
    ...ratios('LIB', 'P2P3', ['Z-LIB-02', 'Z-LIB-03'], [0.786]),
    ...ratios('LIB', 'P2P3', ['Z-LIB-03'], [-0.272], { role: 'target' }),
    line('zones', 'firstTurn', ['Z-LIB-01'], 'zone'),
    line('shape', 'toEntry', ['Z-LIB-06'], 'neck'),
    line('marks', 'goalSquare', ['Z-LIB-07']),
  ],
  OBO: [
    line('neck', 'neckline', ['Z-OBO-02'], 'neck'),
    line('zones', 'neckZone', ['Z-OBO-03'], 'zone', 'OBO.neckZone'),
    line('zones', 'breakZone', ['Z-OBO-07'], 'zone'),
    ...shape('Z-OBO-01'),
    line('shape', 'headMeasure', ['Z-OBO-04'], 'zigzag'),
    line('shape', 'shoulderPath', ['Z-OBO-08'], 'neck'),
    BREAK_PATH,
  ],
  TDF: [
    ...ratios('TDF', 'SH1', ['Z-TDF-06'], [0.382, 0.5, 0.618]),
    ...ratios('TDF', 'SH1', ['Z-TDF-06'], [0.236], { name: 'bowl' }),
    ...ratios('TDF', 'H1LOW', ['Z-TDF-07'], [1.618, 2], { name: 'bowl', role: 'target' }),
    line('borders', 'flagTop', ['Z-TDF-01a'], 'neck'),
    line('borders', 'flagBottom', ['Z-TDF-01b'], 'neck'),
    line('borders', 'triangleBottom', ['Z-TDF-05'], 'neck'),
    line('zones', 'mast', ['Z-TDF-02']),
    line('zones', 'breakArea', ['Z-TDF-04'], 'zone'),
    line('zones', 'box', ['Z-TDF-08'], 'zone'),
    line('zones', 'toTarget', ['Z-TDF-10'], 'zone'),
    ...shape('Z-TDF-03'),
    line('shape', 'measure', ['measure'], 'zigzag'),
    BREAK_PATH,
  ],
  '2618': [
    ...ratios('2618', 'H2I', ['Z-2618-01'], [0.5, 0.618, -0.272]),
    line('levels', 'secondTarget', ['Z-2618-03b'], 'target'),
    line('zones', 'entryZone', ['Z-2618-02'], 'zone'),
    line('zones', 'endZone', ['Z-2618-03'], 'zone'),
    line('shape', 'trigger', ['K-POINT']),
  ],
};

/** İşlem çizgileri: bütün formasyonlarda ortak; kapalıyken ad ve fiyat eksende kalır */
export const TRADE_LINES: readonly FormationLine[] = [
  line('trade', 'entry', [], 'entry'),
  line('trade', 'stop', [], 'stop'),
  line('trade', 'targets', [], 'takeProfit'),
  { ...line('trade', 'fill', []), option: 'fill' },
  line('trade', 'distance', [], 'distance'),
];

export const linesOf = (form: ScanFormation): readonly FormationLine[] => [...FORMATION_LINES[form], ...TRADE_LINES];

/** Kapatılan çizgiler: formasyon başına çizgi kimlikleri */
export type HiddenLines = Partial<Record<ScanFormation, readonly string[]>>;
export const NO_HIDDEN_LINES: HiddenLines = {};

/** Eski ya da bozuk kayıt: bilinmeyen formasyon ve çizgi atılır, boş liste yazılmaz */
export function sanitizeHiddenLines(raw: unknown): HiddenLines {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: HiddenLines = {};
  for (const form of SCAN_FORMATIONS) {
    const saved = r[form];
    if (!Array.isArray(saved)) continue;
    const ids = FORMATION_LINES[form].filter((l) => saved.includes(l.id)).map((l) => l.id);
    if (ids.length > 0) out[form] = ids;
  }
  return out;
}

/** Grafikte çizilmeyecek anahtarlar (`LayoutInput.hidden`) */
export function hiddenKeys(hidden: HiddenLines, form: ScanFormation): ReadonlySet<string> {
  const ids = hidden[form] ?? [];
  return new Set(FORMATION_LINES[form].filter((l) => ids.includes(l.id)).flatMap((l) => l.keys));
}

/** Çizgi seçiminin dayandığı üç ayar; tek seferde yazılır */
export interface LineChoice { style: FormationStyle; entry: EntrySettings; hidden: HiddenLines }

export function isLineOn(choice: LineChoice, form: ScanFormation, l: FormationLine): boolean {
  if (l.role && !choice.style[l.role].visible) return false;
  if (l.option && !choice.entry[l.option]) return false;
  return !choice.hidden[form]?.includes(l.id);
}

/**
 * Çizgileri açar ya da kapatır. İşlem çizgisi ortak anahtarını değiştirir, öbürleri yalnız bu formasyonu. Rolü (ya da giriş ayarındaki anahtarı) bütünüyle
 * kapalı bir çizgi açılınca anahtar açılır; ona bağlı öteki çizgiler her formasyonda tek tek kapalı kalır (kullanıcı yalnız birini istedi).
 */
export function switchLines(choice: LineChoice, form: ScanFormation, ids: readonly string[], on: boolean): LineChoice {
  const picked = linesOf(form).filter((l) => ids.includes(l.id));
  const style = { ...choice.style };
  const entry = { ...choice.entry };
  const off = Object.fromEntries(SCAN_FORMATIONS.map((f) => [f, new Set(choice.hidden[f] ?? [])])) as Record<ScanFormation, Set<string>>;
  const keepOff = (same: (l: FormationLine) => boolean) => { for (const f of SCAN_FORMATIONS) for (const l of FORMATION_LINES[f]) if (same(l)) off[f].add(l.id); };
  for (const l of picked) {
    const own = l.group !== 'trade';
    if (own && !on) { off[form].add(l.id); continue; }
    if (l.role && style[l.role].visible !== on) {
      if (own) keepOff((o) => o.role === l.role);
      style[l.role] = { ...style[l.role], visible: on };
    }
    if (l.option && entry[l.option] !== on) {
      if (own) keepOff((o) => o.option === l.option);
      entry[l.option] = on;
    }
  }
  if (on) for (const l of picked) off[form].delete(l.id);
  return { style, entry, hidden: sanitizeHiddenLines(Object.fromEntries(Object.entries(off).map(([f, ids]) => [f, [...ids]]))) };
}
