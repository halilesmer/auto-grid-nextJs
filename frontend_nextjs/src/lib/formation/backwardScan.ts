/**
 * Geriye tarama (1208-B1 adım 4, BKT-37): formasyon geçmişini bir ürünün ilk taramasından daha eskiye uzatır. Saf yardımcılar (parça planı, paket sınırları,
 * açık kayıtların yeniden hesabı) ve ağ/Web Worker'dan bağımsız motor (`runBackwardScan`; bağımlılıklar enjekte edilir, bağlantı `useFormationBackwardScan`'de).
 *
 * Karar (günlük 2026-12-09-backtest-backward-scan-measurement.md): 182 gün tek geçişte Chrome yığın sınırını aşar; 30 günlük parçalar ürün başına
 * 37–46 s CPU ve en çok 1,2 GB canlı yığın tutar. Bu yüzden en yeniden en eskiye 30 günlük parçalar, her parçanın kendi `FormationContext`'i, her parça
 * bitince hemen yazılır. Böylece iptal ya da kapanan sekme işi kaybettirmez; sonraki başlatma kayıtlı `scanned_from`'dan sürer.
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { isAbortError } from '@/lib/apiError';
import { DAY_SEC } from '@/lib/serverTime';
import type { ApiCursor, SyncBody } from '@/services/formationHistoryApi';
import type { ContextInput } from './context';
import { barsBeforeGap, HISTORY_FORMS, isEnded, recheck, type HistoryForm, type HistoryRecord } from './history';
import type { HistoryScanRequest, HistoryScanResponse } from './historyScanRun';
import { storedSettings, type HistorySettings } from './historyView';
import { CANDLE_TIMEFRAMES, type CandleTimeframe, type ContextTimeframe } from './params';
import { LOAD_DAYS } from './requests';
import type { FormationRules } from './rules';
import { RULE_VERSION } from './ruleVersion';
import { scanTime } from './scan';
import type { FormationBar } from './types';
import { splitDaily } from './weekly';

/** Bir parça: 30 gün (ölçüm: CPU 42–46 s / 182 gün, canlı yığın 1,16 GB; 45 gün CPU'yu azaltmaz, yığını %40 artırır) */
export const BACKWARD_CHUNK_DAYS = 30;
/** Aralık başı en çok bu kadar gün geri: tek yüklemede `loadAll` 100.000 mumda durur (M5 ≈ 6200 mum/ay, ≈ 15 ay) */
export const BACKWARD_MAX_DAYS = 365;
/** Worker'ın bir istekte kabul ettiği en çok kayıt (ileri taramadaki `CHUNK` ile aynı) */
export const SYNC_PACKET_MAX = 500;

const M15_SEC = TIMEFRAME_SEC.M15;
const floorM15 = (t: number): number => Math.floor(t / M15_SEC) * M15_SEC;

export interface Chunk {
  /** Parçanın başı (dışlayan: işlem girişi `from`'dan sonra kapanan mumla sayılır) */
  from: number;
  /** Parçanın sonu: bir önceki (daha yeni) parçanın başı, ilkinde kayıtlı `scanned_from` */
  to: number;
}

/** Bir ürün için sonraki adım */
export type BackwardWindow =
  /** Güncel kural sürümlü imleci olmayan formasyon var: önce ileri tarama (`scanPlan`) */
  | { kind: 'forward-first' }
  /** Kayıtlı başlangıç aralık başına zaten ulaştı */
  | { kind: 'done' }
  | { kind: 'scan'; from: number; to: number };

type CursorLike = Pick<ApiCursor, 'symbol' | 'form' | 'rule_version' | 'scanned_from'>;

/**
 * Bir ürünün geriye penceresi: `from` = aralık başı (en çok `BACKWARD_MAX_DAYS` geri, M15'e hizalı), `to` = güncel formasyonların kayıtlı
 * `scanned_from` değerlerinin en geç olanı. Böylece hiçbir formasyonun imleci aradan atlanmaz (worker `scanned_to < kayıtlı başlangıç` için 409 verir).
 * Başlangıcı daha eski olan formasyon için `[from, to)` içinde zaten taranmış kısım yeniden taranır: kayıtlar eşsiz anahtarlı, yazım idempotenttir.
 */
export function backwardWindow(cursors: readonly CursorLike[], symbol: string, forms: readonly HistoryForm[], rangeStart: number, now: number): BackwardWindow {
  let to = -Infinity;
  for (const form of forms) {
    const c = cursors.find((x) => x.symbol === symbol && x.form === form);
    if (!c || c.rule_version < RULE_VERSION[form]) return { kind: 'forward-first' };
    to = Math.max(to, c.scanned_from);
  }
  if (!Number.isFinite(to)) return { kind: 'forward-first' };
  const from = floorM15(Math.max(rangeStart, now - BACKWARD_MAX_DAYS * DAY_SEC));
  return to <= from ? { kind: 'done' } : { kind: 'scan', from, to };
}

/**
 * İşaretli boşluk (1229-A1.1): kayıtlı aralığın içinde `partial_from`'dan beri mumu eksik taranmış kısım, `[from, to)` = işaret (en erken, M15'e hizalı) … kayıtlı son
 * (en geç). Worker işareti ancak bunu tek yazımda eksiksiz kapsayan bir taramayla kaldırır (`_upsert_cursor`). null: güncel sürümlü işaret yok, işaret seçilen aralığın
 * dışında ya da `BACKWARD_MAX_DAYS`'ten eski (o kadar geriye mum yüklenmez) ya da kayıtlı sonda duruyor (onu ileri tarama kapatır: oradan sürer).
 */
export function markedGap(
  cursors: readonly ApiCursor[], symbol: string, forms: readonly HistoryForm[], range: { from: number; to: number }, now: number,
): Chunk | null {
  const own = cursors.filter((c) => c.symbol === symbol && (forms as readonly string[]).includes(c.form) && c.rule_version >= RULE_VERSION[c.form as HistoryForm]);
  const marks = own.map((c) => c.partial_from).filter((m): m is number => m !== null);
  if (marks.length === 0) return null;
  const mark = Math.min(...marks);
  const from = floorM15(mark);
  const to = Math.max(...own.map((c) => c.scanned_to));
  const oldest = floorM15(Math.max(range.from, now - BACKWARD_MAX_DAYS * DAY_SEC));
  return mark < to && from >= oldest && from < range.to ? { from, to } : null;
}

/** `(from, to]` aralığını en yeniden en eskiye `days` günlük bitişik parçalara böler (başlar M15'e hizalı, en eski parça kısa olabilir) */
export function chunkPlan(from: number, to: number, days: number = BACKWARD_CHUNK_DAYS): Chunk[] {
  const out: Chunk[] = [];
  let end = to;
  while (end > from) {
    const start = Math.max(from, floorM15(end - days * DAY_SEC));
    out.push({ from: start, to: end });
    end = start;
  }
  return out;
}

export type SyncPacket = Pick<SyncBody, 'scanned_from' | 'scanned_to' | 'complete_to' | 'trades'>;

/**
 * Bir parçanın yazım paketleri. Kayıtlar `SYNC_PACKET_MAX`'lık paketlere bölünür. Öndeki paketlerin aralığı boştur ve parçanın sonundadır
 * (`scanned_from = scanned_to = complete_to = chunk.to`): orası kayıtlı aralığa değdiği nokta, imleç kıpırdamaz, worker'ın geriye boşluk denetimi geçer.
 * İleri taramada bu nokta `from`'du; geriye parçada `from` kayıtlı başlangıçtan önce olduğundan öndeki paket boşluk sayılırdı (günlük, bulgu 4).
 * Son paket (kayıt yoksa boş paket) aralığı taşır.
 */
export function syncPackets(trades: readonly HistoryRecord[], chunk: Chunk, completeTo: number, size: number = SYNC_PACKET_MAX): SyncPacket[] {
  const pieces: HistoryRecord[][] = [];
  for (let i = 0; i < trades.length; i += size) pieces.push(trades.slice(i, i + size));
  const last = pieces.pop() ?? [];
  const lead = (t: HistoryRecord[]): SyncPacket => ({ scanned_from: chunk.to, scanned_to: chunk.to, complete_to: chunk.to, trades: t });
  return [...pieces.map(lead), { scanned_from: chunk.from, scanned_to: chunk.to, complete_to: completeTo, trades: last }];
}

/** `to` anında kapanmış mumlar (`time + süre ≤ to`); mumlar zamana göre sıralı */
export function closedBars(bars: readonly FormationBar[], tf: ContextTimeframe, to: number): readonly FormationBar[] {
  let n = bars.length;
  while (n > 0 && bars[n - 1].time + TIMEFRAME_SEC[tf] > to) n -= 1;
  return n === bars.length ? bars : bars.slice(0, n);
}

/**
 * Bitmemiş kayıtları `to` anına kadarki mumlarla yeniden hesaplar (günlük, bulgu 2). Geriye parçada bir kayıt parça sonunda açıksa, onu sonra hiçbir tarama
 * güncellemez: ileri tarama yalnız son `LOAD_DAYS` kadar mum yükler, `rerun` ise giriş mumunu ister. Giriş mumu verilen mumlarda yoksa kayıt olduğu gibi kalır.
 * Eksik mumun (`missing`) ötesine bakılmaz (`barsBeforeGap`, 1227-A3.40): kayıt boşluğun başında açık kalır, mumlar gelince `runOutcomeCheck` ilerletir.
 */
export function recheckOpen(
  records: readonly HistoryRecord[], barsByTf: Record<ContextTimeframe, readonly FormationBar[]>, to: number,
  missing?: Record<ContextTimeframe, readonly { from: number; to: number }[]>,
): HistoryRecord[] {
  return records.map((rec) => {
    if (isEnded(rec.status, rec.big_open, rec.reentry_open)) return rec;
    return recheck(rec, barsBeforeGap(closedBars(barsByTf[rec.tf], rec.tf, to), missing?.[rec.tf] ?? [], rec.entry_time)) ?? rec;
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Motor

export interface LoadedCandles {
  bars: FormationBar[];
  /** `reason`: eksik mumun nedeni (`syncing`, `unavailable`, ...) */
  missing: { from: number; to: number; reason?: string }[];
  liveFrom: number | null;
}

export interface BackwardDeps {
  /** Bir zaman diliminin mumları `[from, to)` (sayfalar birleşik) */
  loadCandles: (symbol: string, tf: CandleTimeframe, from: number, to: number, signal: AbortSignal) => Promise<LoadedCandles>;
  /** Bir parçanın taraması (Web Worker ya da ana iş parçacığı) */
  scan: (request: HistoryScanRequest) => Promise<HistoryScanResponse>;
  /** `POST /formation-history/{id}/sync`; güncel imleçleri döndürür */
  sync: (body: SyncBody, signal: AbortSignal) => Promise<ApiCursor[]>;
  /** Bir ürünün bugünkü ileri taraması (`scanSymbol`); güncel imleçleri döndürür */
  forward: (symbol: string, cursors: ApiCursor[], signal: AbortSignal) => Promise<ApiCursor[]>;
}

export interface BackwardProgress {
  symbol: string;
  /** 1 tabanlı: ürün i / N */
  symbolIndex: number;
  symbolCount: number;
  /** `outcome`: yalnız sonucu bilinmeyen kayıtlar hesaplanıyor (1213-A1.4.4, `runOutcomeCheck`) */
  phase: 'forward' | 'load' | 'chunk' | 'outcome' | 'symbol-done';
  /** 1 tabanlı: parça j / M (`chunk` aşamasında; öbür aşamalarda 0) */
  chunkIndex: number;
  chunkCount: number;
  /** Biten parçanın süresi (ms); `chunk` aşamasında */
  chunkMs: number | null;
}

export type BackwardFailReason = 'gap' | 'no-cursor' | 'error';

export interface BackwardResult {
  cancelled: boolean;
  failed: { symbol: string; reason: BackwardFailReason }[];
  chunksDone: number;
  cursors: ApiCursor[];
  /** Sonucu hesaplanan kayıtların anahtarları (1213-A1.4.4) */
  checked?: string[];
}

export interface BackwardParams {
  symbols: readonly string[];
  settings: HistorySettings;
  /** Einstellbare Formationsregeln (1208-A8); ohne Angabe die des Regelbuchs */
  rules?: FormationRules;
  setKey: string;
  /** İlk imleçler (`GET`'ten) */
  cursors: ApiCursor[];
  /** Aralık başı (MT5 saniyesi); en çok `BACKWARD_MAX_DAYS` geri sayılır */
  rangeStart: number;
  /** Aralık sonu (MT5 saniyesi): daha yeni bir işaretli boşluk yeniden taranmaz; yoksa sınır yok */
  rangeEnd?: number;
  /** Şimdi (MT5 saniyesi) */
  now: number;
  /** Mum yüklemesinin sonu: Brokerin günün sonu (ileri taramadaki `end`) */
  end: number;
  chunkDays?: number;
  forms?: readonly HistoryForm[];
  signal: AbortSignal;
  onProgress?: (p: BackwardProgress) => void;
  deps: BackwardDeps;
  /** İşaretli boşluk denemelerinin belleği (`gapRetry`): mumlar hâlâ eksikse bir sonraki M15 mumuna kadar yeniden bakılmaz */
  gaps?: { waits: (symbol: string, from: number) => boolean; note: (symbol: string, from: number) => void };
}

/** Yazım istekleri hiç iptal edilmez: yarım bırakılmış parça paketi imleci kıpırdatmaz ama kullanıcı "Durdur"u parça sınırında bekler */
const WRITE_SIGNAL = new AbortController().signal;

const versionsOf = (forms: readonly HistoryForm[]): Record<string, number> => Object.fromEntries(forms.map((f) => [f, RULE_VERSION[f]]));

/** Worker'ın 409 "gap" yanıtı mı (axios hatası) */
const isGapError = (err: unknown): boolean => {
  const res = (err as { response?: { status?: number; data?: { detail?: { code?: string } } } } | null)?.response;
  return res?.status === 409 && res.data?.detail?.code === 'gap';
};

/** `[from, to)` içinde eksik kalan mumların başları (bütün zaman dilimleri); boş = aralık eksiksiz */
const holesIn = (loaded: Record<CandleTimeframe, LoadedCandles>, from: number, to: number): number[] =>
  CANDLE_TIMEFRAMES.flatMap((tf) => loaded[tf].missing.filter((m) => m.to > from && m.from < to).map((m) => Math.max(m.from, from)));

/** Bir parçanın tarama girdisi: her zaman dilimi yalnız parça sonuna kadar ve kendi vorlauf'uyla (ileri taramadaki `scanSymbol` ile aynı kurulum) */
function inputOf(loaded: Record<CandleTimeframe, LoadedCandles>, chunk: Chunk): { input: ContextInput; holes: number[] } {
  const input: ContextInput = {};
  for (const tf of CANDLE_TIMEFRAMES) {
    const res = loaded[tf];
    const lo = chunk.from - LOAD_DAYS[tf] * DAY_SEC;
    const bars = res.bars.filter((b) => b.time >= lo && b.time < chunk.to);
    const missing = res.missing.filter((m) => m.to > lo && m.from < chunk.to);
    if (tf === 'D1') {
      const { d1, w1 } = splitDaily(bars, missing);
      input.D1 = d1;
      input.W1 = w1;
    } else input[tf] = { bars, missing };
  }
  return { input, holes: holesIn(loaded, chunk.from, chunk.to) };
}

/**
 * Seçilen ürünleri sırayla geriye tarar. Her ürün için: önce bugünkü ileri tarama (imleç güncel olsun ve açık kayıtlar ilerlesin), sonra mumlar bir kez
 * yüklenir ve parçalar en yeniden en eskiye taranır. Parçalar arasında iptal sinyaline bakılır. Bir ürünün hatası diğerlerini durdurmaz; imleci o parçada kalır.
 * Son olarak işaretli boşluk (`markedGap`): mumların tamamı geldiyse işaretten kayıtlı sona kadar yeniden taranır ve tek bir kapanış yazımı işareti kaldırır; biri hâlâ
 * eksikse taranmaz (tarama işareti kaldıramaz, sonuç aynı kalır).
 */
export async function runBackwardScan(p: BackwardParams): Promise<BackwardResult> {
  const forms = p.forms ?? HISTORY_FORMS;
  const { signal, deps } = p;
  let cursors = p.cursors;
  let chunksDone = 0;
  let reqId = 0;
  const failed: BackwardResult['failed'] = [];
  const result = (cancelled: boolean): BackwardResult => ({ cancelled, failed, chunksDone, cursors });

  for (const [i, symbol] of p.symbols.entries()) {
    if (signal.aborted) return result(true);
    const report = (phase: BackwardProgress['phase'], chunkIndex = 0, chunkCount = 0, chunkMs: number | null = null) =>
      p.onProgress?.({ symbol, symbolIndex: i + 1, symbolCount: p.symbols.length, phase, chunkIndex, chunkCount, chunkMs });
    try {
      report('forward');
      cursors = await deps.forward(symbol, cursors, signal);
      const win = backwardWindow(cursors, symbol, forms, p.rangeStart, p.now);
      if (win.kind === 'forward-first') {
        failed.push({ symbol, reason: 'no-cursor' });
        report('symbol-done');
        continue;
      }
      const body = { set_key: p.setKey, settings: storedSettings(p.settings), symbol, versions: versionsOf(forms) };
      const load = async (from: number) => {
        report('load');
        const list = await Promise.all(
          CANDLE_TIMEFRAMES.map(async (tf) => [tf, await deps.loadCandles(symbol, tf, from - LOAD_DAYS[tf] * DAY_SEC, p.end, signal)] as const),
        );
        return Object.fromEntries(list) as Record<CandleTimeframe, LoadedCandles>;
      };
      /** Parçaları sırayla tarar ve yazar; false = parça sınırında durduruldu */
      const scanChunks = async (loaded: Record<CandleTimeframe, LoadedCandles>, chunks: Chunk[]): Promise<boolean> => {
        const m15 = loaded.M15.bars;
        const lastBar = m15[m15.length - 1];
        if (!lastBar) throw new Error('no candles');
        const nowTo = scanTime(lastBar.time, loaded.M15.liveFrom === lastBar.time);
        const byTf = <T>(pick: (c: LoadedCandles) => T): Record<ContextTimeframe, T> => ({ D1: pick(loaded.D1), H4: pick(loaded.H4), H1: pick(loaded.H1), M15: pick(loaded.M15) });
        const barsByTf = byTf<readonly FormationBar[]>((c) => c.bars);
        const missing = byTf((c) => c.missing);
        for (const [j, chunk] of chunks.entries()) {
          if (signal.aborted) return false;
          const started = performance.now();
          const { input, holes } = inputOf(loaded, chunk);
          const res = await deps.scan({
            id: ++reqId, symbol, input, from: chunk.from, to: chunk.to, trend: p.settings.trend, entryRule: p.settings.entryRule, rules: p.rules ?? p.settings.rules, open: [], forms: [...forms],
          });
          if (!res.ok) throw new Error('scan failed');
          const trades = recheckOpen(res.trades, barsByTf, nowTo, missing);
          // Durdurma parça sınırında etkili olur: hesaplanmış parça yazılır (altı saniyelik iş boşa gitmez), yazım isteği iptal edilmez
          for (const packet of syncPackets(trades, chunk, Math.min(chunk.to, ...holes))) cursors = await deps.sync({ ...body, ...packet }, WRITE_SIGNAL);
          chunksDone += 1;
          report('chunk', j + 1, chunks.length, Math.round(performance.now() - started));
        }
        return true;
      };

      let loaded: Record<CandleTimeframe, LoadedCandles> | null = null;
      if (win.kind === 'scan') {
        loaded = await load(win.from);
        if (!(await scanChunks(loaded, chunkPlan(win.from, win.to, p.chunkDays)))) return result(true);
      }
      const gap = markedGap(cursors, symbol, forms, { from: p.rangeStart, to: p.rangeEnd ?? Infinity }, p.now);
      if (gap && !p.gaps?.waits(symbol, gap.from)) {
        if (signal.aborted) return result(true);
        // pencere işaretten önce başlar (`markedGap` aynı alt sınırı kullanır): az önce yüklenen mumlar boşluğu da kapsar
        loaded ??= await load(gap.from);
        if (holesIn(loaded, gap.from, gap.to).length > 0) p.gaps?.note(symbol, gap.from);
        else {
          const chunks = chunkPlan(gap.from, gap.to, p.chunkDays);
          if (!(await scanChunks(loaded, chunks))) return result(true);
          // Kapanış yazımı: parçaların kayıtları yazıldı, tek yazım bütün aralığı eksiksiz bildirir (tek parçada son paket bunu zaten yaptı)
          if (chunks.length > 1) cursors = await deps.sync({ ...body, scanned_from: gap.from, scanned_to: gap.to, complete_to: gap.to, trades: [] }, WRITE_SIGNAL);
        }
      }
      report('symbol-done');
    } catch (err) {
      if (isAbortError(err) || signal.aborted) return result(true);
      console.error(`Formation backward scan failed for ${symbol}`, err);
      failed.push({ symbol, reason: isGapError(err) ? 'gap' : 'error' });
      report('symbol-done');
    }
  }
  return result(false);
}
