'use client';

import { Pause, Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import ConfirmModal from '@/components/ConfirmModal';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { axiosInstance } from '@/lib/api';
import { useAccountStore, useBotRuntimeStore, useLogsStore } from '@/store';
import { getApiErrorMessage } from '@/lib/apiError';
import { stopBot } from "@/lib/stopBot";
import { useT } from '@/i18n';
import axios from 'axios';

/**
 * Cloudflare yanıtın başlamasını 125 sn bekler, sonra 524 döner (CORS başlığı olmadan, yani
 * tarayıcıda yanıtsız ağ hatası). Bu sürede worker botu yine de başlatmış olabilir.
 * Eşik, 125 sn sınırının altında kalmalı.
 */
const START_UNCERTAIN_AFTER_MS = 100_000;

type BotState = "connecting" | "running" | "processNoMt5" | "stopped";

const STATUS_STYLE: Record<BotState, { tone: "warning" | "success" | "neutral"; box: string }> = {
  connecting: { tone: "warning", box: "border-warning/30 bg-warning/[0.06] text-warning" },
  running: { tone: "success", box: "border-success/30 bg-success/[0.06] text-success" },
  processNoMt5: { tone: "warning", box: "border-warning/30 bg-warning/[0.06] text-warning" },
  stopped: { tone: "neutral", box: "border-border bg-muted/60 text-muted-foreground" },
};

function botState({ isConnecting, mt5Connected, processWithoutMt5 }: {
  isConnecting: boolean;
  mt5Connected: boolean;
  processWithoutMt5: boolean;
}): BotState {
  if (isConnecting) return "connecting";
  if (mt5Connected) return "running";
  if (processWithoutMt5) return "processNoMt5";
  return "stopped";
}

export default function BotControls() {
  const t = useT();
  const selectedAccount = useAccountStore((s) => s.selectedAccount);
  const activeAccount = useAccountStore((s) => s.activeAccount);
  const isConnecting = useBotRuntimeStore((s) => s.isConnecting);
  const liveData = useBotRuntimeStore((s) => s.liveData);
  const setIsRunning = useBotRuntimeStore((s) => s.setIsRunning);
  const setIsConnecting = useBotRuntimeStore((s) => s.setIsConnecting);
  const updateLiveData = useBotRuntimeStore((s) => s.updateLiveData);
  const pushActivity = useLogsStore((s) => s.pushActivity);
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
  }, []);

  useEffect(() => {
    if (isConnecting) return;
    setIsRunning(Boolean(liveData.mt5_connected));
  }, [liveData.mt5_connected, isConnecting, setIsRunning]);

  // Bekleyen istek ve hata hesaba aittir (BOT-09): bileşen hesap değişiminde kalır
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setLoading = useCallback((account: string, on: boolean) => setPending((prev) => {
    const next = new Set(prev);
    if (on) next.add(account);
    else next.delete(account);
    return next;
  }), []);
  const setError = useCallback((account: string, message: string) => setErrors((prev) => ({ ...prev, [account]: message })), []);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const loading = !!selectedAccount && pending.has(selectedAccount);
  const error = (selectedAccount && errors[selectedAccount]) || "";

  const handleStartBot = useCallback(async () => {
    if (!selectedAccount) return;
    // Cevap geldiğinde başka hesap seçiliyse çalışma durumu (global) o hesabındır
    const stillSelected = () => useAccountStore.getState().selectedAccount === selectedAccount;
    setLoading(selectedAccount, true);
    setError(selectedAccount, "");
    updateLiveData({ startup_error: null });

    setIsConnecting(true);
    setIsRunning(true);
    pushActivity("info", t("bot.activity.startRequested", { account: selectedAccount }));

    // Worker MT5'e önce API sürecinde, sonra bot sürecinde bağlanır (her biri
    // 120 sn'ye kadar). 15 sn sonra "Stopped" göstermek bağlantıyı yarıda
    // bırakılmış gibi gösteriyordu.
    if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
    unlockTimerRef.current = setTimeout(() => {
      if (!stillSelected() || !useBotRuntimeStore.getState().isConnecting) return;
      setIsConnecting(false);
      pushActivity("warn", t("bot.activity.noConnection"));
    }, 180_000);

    const requestedAt = performance.now();
    try {
      const res = await axiosInstance.post(
        `/start?account_id=${selectedAccount}`,
        {},
      );
      pushActivity("info", res.data?.message || t("bot.activity.accepted"));
      if (stillSelected() && useBotRuntimeStore.getState().isConnecting) {
        pushActivity("info", t("bot.activity.processStarted"));
      }
    } catch (err) {
      // Yanıtsız ve uzun süren istek: sonuç belli değil. Durumu canlı veri (mt5_connected,
      // startup_error) bildirir; 180 sn'lik zamanlayıcı bağlanmayı gerekirse bırakır.
      if (
        axios.isAxiosError(err) &&
        !err.response &&
        performance.now() - requestedAt > START_UNCERTAIN_AFTER_MS
      ) {
        pushActivity("warn", t("bot.activity.startTimeout"));
        return;
      }
      if (stillSelected()) {
        setIsConnecting(false);
        setIsRunning(false);
        if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
      }
      const message = await getApiErrorMessage(err, t("bot.startFailed"));
      setError(selectedAccount, message);
      pushActivity("error", t("bot.activity.startFailed", { message }));
    } finally {
      setLoading(selectedAccount, false);
    }
  }, [selectedAccount, setLoading, setError, setIsRunning, setIsConnecting, updateLiveData, pushActivity, t]);

  const handleStopBot = useCallback(async () => {
    if (!selectedAccount) return;
    setStopConfirmOpen(false);
    setLoading(selectedAccount, true);
    setError(selectedAccount, "");
    const message = await stopBot(selectedAccount);
    if (message) setError(selectedAccount, message);
    setLoading(selectedAccount, false);
  }, [selectedAccount, setLoading, setError]);

  if (!selectedAccount) return null;

  // Süreç çalışıyor ama MT5'e bağlı değil (bağlantı kopmuş / asılı): hem yeniden
  // başlatma hem durdurma sunulmalı, yoksa arayüzden çıkış yolu yoktu.
  const processWithoutMt5 = !liveData.mt5_connected && Boolean(liveData.bot_running);

  const state = botState({ isConnecting, mt5Connected: Boolean(liveData.mt5_connected), processWithoutMt5 });
  const status = { label: t(`bot.status.${state}`), hint: t(`bot.status.${state}.hint`), ...STATUS_STYLE[state] };
  const startLabel = processWithoutMt5 ? t("bot.restart") : t("bot.start");
  const startHint = processWithoutMt5 ? t("bot.restartHint") : t("bot.start.hint");

  const busy = loading || isConnecting;
  const hasAlerts =
    Boolean(error) ||
    (!isConnecting && !liveData.mt5_connected && Boolean(liveData.startup_error)) ||
    Boolean(liveData.order_rejected_alarm) ||
    Boolean(liveData.algo_trading_error);

  return (
    // `contents`: durum/butonlar ve alarm satırı kontrol çubuğunun (page.tsx) kendi flex öğeleri olur
    <div data-testid="bot-controls" className="contents">
      <div className="order-2 flex min-w-0 items-center gap-2 xl:border-l xl:border-border xl:pl-4">
        {/* Durum */}
        <Tooltip
          content={activeAccount ? `${status.hint}\n${activeAccount.account_name} · ${activeAccount.server}` : status.hint}
          className="min-w-0 shrink-0"
        >
          <div className={cn("flex h-8 w-full min-w-0 items-center gap-2 rounded-md border px-2.5 sm:h-9 sm:px-3", status.box)}>
            <StatusDot tone={status.tone} pulse={status.tone !== "neutral"} />
            <span data-testid="bot-status" className="truncate text-sm font-semibold max-sm:sr-only">{status.label}</span>
          </div>
        </Tooltip>

        {!liveData.mt5_connected && (
          <Button
            variant="success"
            onClick={handleStartBot}
            disabled={isConnecting}
            loading={busy}
            hint={busy ? t("bot.connecting.hint") : startHint}
          >
            {!busy && (processWithoutMt5 ? <RotateCcw size={15} /> : <Play size={15} fill="currentColor" />)}
            <span className="max-sm:sr-only">{busy ? t("bot.connecting") : startLabel}</span>
          </Button>
        )}
        {(liveData.mt5_connected || processWithoutMt5) && (
          <Button
            variant="danger"
            onClick={() => setStopConfirmOpen(true)}
            loading={loading}
            hint={t("bot.stop.hint")}
          >
            {!loading && <Pause size={15} fill="currentColor" />}
            <span className="max-sm:sr-only">{t("bot.stop")}</span>
          </Button>
        )}
      </div>

      {/* Hatalar ve alarmlar: çubuğun altında tam genişlikte */}
      {hasAlerts && (
        <div className="order-last basis-full space-y-2">
          {error && (
            <Alert tone="danger" onDismiss={() => setError(selectedAccount, "")}>
              {error}
            </Alert>
          )}
          {!isConnecting && !liveData.mt5_connected && liveData.startup_error && (
            <Alert tone="danger" title={t("bot.alert.startupFailed")}>
              {liveData.startup_error}
            </Alert>
          )}
          {liveData.order_rejected_alarm && (
            <Alert tone="danger" title={t("bot.alert.orderRejected")}>
              {liveData.last_error}
            </Alert>
          )}
          {liveData.algo_trading_error && (
            <Alert tone="warning" title={t("bot.alert.algoOff")}>
              {t("bot.alert.algoOff.text")}
            </Alert>
          )}
        </div>
      )}

      {/* Stop Bot Confirmation */}
      <ConfirmModal
        open={stopConfirmOpen}
        onClose={() => setStopConfirmOpen(false)}
        onConfirm={handleStopBot}
        title={t("bot.disconnect.title")}
        message={t("bot.disconnect.message")}
        infoText={t("bot.disconnect.info")}
        confirmLabel={t("bot.disconnect.confirm")}
        confirmHint={t("bot.disconnect.confirm.hint")}
        variant="warning"
        loading={loading}
      />
    </div>
  );
}