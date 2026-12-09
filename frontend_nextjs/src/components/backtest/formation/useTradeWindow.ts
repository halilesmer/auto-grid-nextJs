'use client';

import { useCallback, useRef, useState } from 'react';
import { lastEndedRow } from '@/lib/formation/backtestStats';
import type { HistoryRecord } from '@/lib/formation/history';
import type { HistoryRow } from '@/lib/formation/historyView';
import { formationHistoryApi } from '@/services/formationHistoryApi';

/** Bir görünümde tıklanan satır, hücre ya da nokta: grubun işlemleri */
export type OpenTrade = (rows: readonly HistoryRow[]) => void;

/**
 * Formasyon sekmesinin tek pencere durumu (BKT-34). Görünümler yalnız ince satırları bilir; çizim için gereken tam kayıt `records`'tan,
 * orada yoksa (worker'ın tam kümesi henüz okunmadı) worker'dan alınır. Hesap ya da küme değişince pencere kapalı sayılır.
 */
export function useTradeWindow({ accountId, setKey, records }: { accountId: string | null; setKey: string; records: ReadonlyMap<string, HistoryRecord> | null }) {
  const owner = `${accountId}|${setKey}`;
  const [picked, setPicked] = useState<{ owner: string; record: HistoryRecord } | null>(null);
  // Uyarı, istek anındaki kayıtlar değişince (tam küme okununca) ya da pencere kapatılınca kalkar
  const [failed, setFailed] = useState<{ owner: string; records: typeof records; reason: 'unreachable' | 'missing' } | null>(null);
  // Yavaş gelen eski istek, sonraki tıklamanın ya da kapatmanın üstüne yazmasın
  const latest = useRef(0);

  const open = useCallback<OpenTrade>(
    (rows) => {
      const row = lastEndedRow(rows);
      if (!row || !accountId) return;
      const turn = ++latest.current;
      setFailed(null);
      const known = records?.get(row.key);
      if (known) {
        setPicked({ owner, record: known });
        return;
      }
      formationHistoryApi
        .trades(accountId, setKey)
        .then((got) => {
          const record = got.trades.find((x) => x.key === row.key);
          if (turn !== latest.current) return;
          if (record) setPicked({ owner, record });
          else setFailed({ owner, records, reason: 'missing' });
        })
        .catch(() => {
          if (turn === latest.current) setFailed({ owner, records, reason: 'unreachable' });
        });
    },
    [accountId, setKey, owner, records],
  );
  const close = useCallback(() => {
    latest.current += 1;
    setPicked(null);
    setFailed(null);
  }, []);

  return { record: picked?.owner === owner ? picked.record : null, failed: failed?.owner === owner && failed.records === records ? failed.reason : null, open, close };
}
