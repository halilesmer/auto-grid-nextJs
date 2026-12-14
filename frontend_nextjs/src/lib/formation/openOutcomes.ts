/**
 * Sonuç taraması (1213-A1.4.4, BKT-39): sonucu henüz bilinmeyen kayıtların durumunu bugüne kadarki mumlarla yeniden hesaplar. Formasyon aramaz, yeni kayıt
 * eklemez, imleç ilerletmez. İleri tarama bunu yapamaz: yalnız imleçten `LOAD_DAYS` geriye mum yükler (`rerun` giriş mumunu ister) ve aralık sonu geçmişteyse
 * hiç çalışmaz. React ve ağ yok; mum yükleme ve yazma enjekte edilir (`useFormationBackwardScan`).
 */
import { TIMEFRAME_SEC } from '@/lib/analysis/candles';
import { isAbortError } from '@/lib/apiError';
import { DAY_SEC } from '@/lib/serverTime';
import type { ApiCursor, ApiTrade } from '@/services/formationHistoryApi';
import { closedBars, SYNC_PACKET_MAX, type BackwardDeps } from './backwardScan';
import { isEnded, recheck, type HistoryRecord } from './history';
import { storedSettings, type HistorySettings } from './historyView';
import { LOAD_DAYS } from './requests';
import { splitDaily } from './weekly';

/** Bir kaydın durumu bu kadar eskiyse (üstüne bir mum süresi) yeniden hesaplanır */
export const OUTCOME_FRESH_SEC = 3600;

/**
 * Sonucu hesaplanacak kayıtlar: bitmemiş, seçili üründe, girişi aralıkta [rangeStart, rangeEnd) olan ve durumu eskimiş olanlar (süzgeç işlemi giriş anına
 * göre sayar, 1213-A1.4.4.1). `checked`: bu oturumda az önce hesaplananlar (kapalı piyasada ya da mum boşluğunda tekrar etmesin).
 */
export function openToCheck<T extends HistoryRecord>(
  records: Iterable<T>, symbols: readonly string[], rangeStart: number, rangeEnd: number, now: number, checked: (key: string) => boolean = () => false,
): T[] {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  return [...records].filter((r) => r.run && wanted.has(r.symbol.toUpperCase()) && !isEnded(r.status, r.big_open, r.reentry_open)
    && r.entry_time >= rangeStart && r.entry_time < rangeEnd && r.checked_to < now - OUTCOME_FRESH_SEC - TIMEFRAME_SEC[r.tf] && !checked(r.key));
}

export interface OutcomeParams {
  records: readonly ApiTrade[];
  settings: HistorySettings;
  setKey: string;
  cursors: ApiCursor[];
  /** Şimdi (MT5 saniyesi) */
  now: number;
  /** Mum yüklemesinin sonu */
  end: number;
  signal: AbortSignal;
  /** Bir ürüne başlanırken (`done` false) ve kayıtları yazıldıktan sonra */
  onSymbol?: (symbol: string, index: number, count: number, done: boolean) => void;
  deps: Pick<BackwardDeps, 'loadCandles' | 'sync'>;
}

/** Yazım yarıda kesilmez (geriye taramadaki gibi: hesaplanan boşa gitmez) */
const WRITE_SIGNAL = new AbortController().signal;

const asRecord = (t: ApiTrade): HistoryRecord => {
  const rec: Partial<ApiTrade> = { ...t };
  delete rec.ended;
  delete rec.updated_at;
  return rec as HistoryRecord;
};

export interface OutcomeResult {
  cancelled: boolean;
  /** Hata alan ya da mumları henüz hazır olmayan ürünler */
  failed: string[];
  /** Sonuna kadar hesaplanıp yazılan kayıtlar: yalnız bunlar bir süre tekrar hesaplanmaz */
  checked: string[];
  cursors: ApiCursor[];
}

export async function runOutcomeCheck(p: OutcomeParams): Promise<OutcomeResult> {
  const { signal, deps } = p;
  let cursors = p.cursors;
  const failed: string[] = [];
  const checked: string[] = [];
  const symbols = [...new Set(p.records.map((r) => r.symbol))];
  for (const [i, symbol] of symbols.entries()) {
    if (signal.aborted) return { cancelled: true, failed, checked, cursors };
    p.onSymbol?.(symbol, i + 1, symbols.length, false);
    try {
      const own = p.records.filter((r) => r.symbol === symbol);
      const updated: HistoryRecord[] = [];
      const done: string[] = [];
      /** Mumları hâlâ yüklenen (syncing / busy / error) bir boşluk yüzünden karar verilemeyen kayıt var */
      let waiting = false;
      for (const tf of new Set(own.map((r) => r.tf))) {
        const group = own.filter((r) => r.tf === tf);
        const first = Math.min(...group.map((r) => r.entry_time));
        const res = await deps.loadCandles(symbol, tf, first - LOAD_DAYS[tf] * DAY_SEC, p.end, signal);
        const all = tf === 'D1' ? splitDaily(res.bars, res.missing).d1.bars : res.bars;
        const bars = closedBars(res.liveFrom === null ? all : all.filter((b) => b.time < res.liveFrom!), tf, p.now);
        for (const rec of group) {
          // Eksik mumun ötesine bakılmaz: boşlukta kalmış bir stop, sonradan "hedef" diye kalıcı yazılmasın
          const holes = res.missing.filter((m) => m.to > rec.entry_time);
          const hole = Math.min(...holes.map((m) => m.from));
          const next = recheck(asRecord(rec), Number.isFinite(hole) ? bars.filter((b) => b.time < hole) : bars);
          if (next && next.checked_to > rec.checked_to) updated.push(next);
          // `unavailable` / `invalid` kalıcıdır; öteki boşluklar dolunca yeniden bakılır
          const ended = next !== null && isEnded(next.status, next.big_open, next.reentry_open);
          if (!ended && holes.some((m) => m.reason !== 'unavailable' && m.reason !== 'invalid')) waiting = true;
          else done.push(rec.key);
        }
      }
      // Worker her kaydın formasyonunu `versions` içinde ister; paket kayıtlı aralığın başındadır: imleç ne ilerler ne geriler
      for (const form of new Set(updated.map((r) => r.form))) {
        const cursor = cursors.find((c) => c.symbol === symbol && c.form === form);
        if (!cursor) continue;
        const trades = updated.filter((r) => r.form === form);
        const at = cursor.scanned_from;
        for (let k = 0; k < trades.length; k += SYNC_PACKET_MAX) {
          cursors = await deps.sync({
            set_key: p.setKey, settings: storedSettings(p.settings), symbol, versions: { [form]: cursor.rule_version },
            scanned_from: at, scanned_to: at, complete_to: at, trades: trades.slice(k, k + SYNC_PACKET_MAX),
          }, WRITE_SIGNAL);
        }
      }
      checked.push(...done);
      if (waiting) failed.push(symbol);
    } catch (err) {
      if (isAbortError(err) || signal.aborted) return { cancelled: true, failed, checked, cursors };
      console.error(`Formation outcome check failed for ${symbol}`, err);
      failed.push(symbol);
    }
    p.onSymbol?.(symbol, i + 1, symbols.length, true);
  }
  return { cancelled: false, failed, checked, cursors };
}
