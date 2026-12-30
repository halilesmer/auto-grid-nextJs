'use client';

import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useTelegramGuests } from '@/hooks/useTelegramGuests';
import { useTelegramLink } from '@/hooks/useTelegramLink';
import { useLocale, useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { useIsAdmin } from '@/store/useAuthStore';
import { SettingsRow } from './parts';
import TelegramGuests from './TelegramGuests';
import { TelegramQr } from './TelegramQr';
import TelegramSteps from './TelegramSteps';

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/**
 * Registerkarte „Telegram“ (FRM-83, Entwurf 1219-A3): die Bindung eines Telegram-Chats an den Benutzer. Fünf Zustände: nicht eingerichtet,
 * nicht verbunden, getrennt (Bot gesperrt), Code wartet, verbunden. Der Server hält vom Code nur den Hash; die Adresse lebt in `useTelegramStore`.
 */
export default function TelegramTab() {
  const t = useT();
  const locale = useLocale();
  const isAdmin = useIsAdmin();
  const tg = useTelegramLink();
  const { view, info } = tg;
  const guests = useTelegramGuests();
  const receivers = guests.data?.persons.filter((p) => p.state === 'active').length ?? 0;
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const busy = tg.busy !== null;
  const since = info?.linked_at ? new Date(info.linked_at * 1000).toLocaleString(locale) : '';

  const copy = async () => {
    if (!tg.link) return;
    try {
      await navigator.clipboard.writeText(tg.link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ohne Zugriff auf die Zwischenablage bleibt die Adresse im Feld zum Markieren
    }
  };
  const test = async () => {
    setSent(false);
    setSent(await tg.sendTest());
  };

  const connectButton = (
    <Button variant="primary" onClick={() => void tg.makeLink()} loading={tg.busy === 'link'} disabled={busy} hint={t('sdlg.tg.connect.hint')} data-testid="telegram-link">
      {t('sdlg.tg.connect')}
    </Button>
  );

  let body;
  if (view === 'loading') {
    body = <p className="text-sm text-muted-foreground" data-testid="telegram-loading">{t('sdlg.tg.loading')}</p>;
  } else if (view === 'failed') {
    body = (
      <div className="flex flex-wrap items-center gap-3" data-testid="telegram-failed">
        <span className="text-sm text-danger">{t('sdlg.tg.error.load')}</span>
        <Button size="sm" onClick={() => void tg.refresh()} hint={t('sdlg.tg.error.retry.hint')} data-testid="telegram-retry">
          {t('sdlg.tg.error.retry')}
        </Button>
      </div>
    );
  } else if (view === 'off') {
    body = (
      <div className="flex flex-col gap-3">
        <Tooltip content={t('sdlg.tg.off.hint')}>
          <div className="rounded-lg border border-warning/35 bg-warning/10 p-3 text-sm" data-testid="telegram-off">
            <b>{t('sdlg.tg.off.title')}</b>
            {isAdmin ? (
              <>
                <ol className="mt-2 list-decimal space-y-1 pl-5" data-testid="telegram-off-steps">
                  <li>{t('sdlg.tg.off.step1')}</li>
                  <li>{t('sdlg.tg.off.step2')}</li>
                  <li>{t('sdlg.tg.off.step3')}</li>
                </ol>
                <p className="mt-2 text-xs text-muted-foreground">{t('sdlg.tg.off.note')}</p>
              </>
            ) : (
              <p className="mt-1" data-testid="telegram-off-user">{t('sdlg.tg.off.user')}</p>
            )}
          </div>
        </Tooltip>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void tg.refresh()} hint={t('sdlg.tg.recheck.hint')} data-testid="telegram-recheck">
            {t('sdlg.tg.recheck')}
          </Button>
          <Button variant="primary" disabled hint={t('sdlg.tg.connect.off.hint')} data-testid="telegram-link">
            {t('sdlg.tg.connect')}
          </Button>
        </div>
      </div>
    );
  } else if (view === 'waiting' && tg.link) {
    const dim = tg.expired;
    body = (
      <div className="flex flex-col gap-4" data-testid="telegram-waiting" data-expired={dim || undefined}>
        <p className="text-sm text-muted-foreground">{t('sdlg.tg.wait.desc')}</p>
        <div className="flex flex-wrap items-start gap-5">
          <div className={cn('flex min-w-60 flex-1 flex-col gap-2.5 transition-opacity', dim && 'opacity-40')}>
            <Tooltip content={t('sdlg.tg.link.hint')}>
              <div className="min-w-0 truncate rounded-lg border border-border bg-muted px-2.5 py-1.5 font-mono text-xs" data-testid="telegram-link-url">
                {tg.link.url.replace(/^https:\/\//, '')}
              </div>
            </Tooltip>
            <div className="flex flex-wrap gap-2">
              <Tooltip content={t(dim ? 'sdlg.tg.open.expired.hint' : 'sdlg.tg.open.hint')}>
                <a
                  href={dim ? undefined : tg.link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-disabled={dim || undefined}
                  data-testid="telegram-open"
                  className={cn(
                    'inline-flex h-8 items-center justify-center gap-2 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground sm:h-9 sm:px-4 sm:text-sm',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    dim && 'pointer-events-none opacity-45',
                  )}
                >
                  {t('sdlg.tg.open')}
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              </Tooltip>
              <Button onClick={() => void copy()} disabled={dim} hint={t(dim ? 'sdlg.tg.open.expired.hint' : 'sdlg.tg.copy.hint')} data-testid="telegram-copy">
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? t('sdlg.tg.copied') : t('sdlg.tg.copy')}
              </Button>
            </div>
          </div>
          <Tooltip content={t('sdlg.tg.qr.hint')}>
            <div className="flex flex-col items-center gap-1">
              <TelegramQr url={tg.link.url} label={t('sdlg.tg.qr.aria')} dim={dim} />
              <span className="text-[11px] text-muted-foreground">{t('sdlg.tg.qr.cap')}</span>
            </div>
          </Tooltip>
        </div>
        <div className="max-w-md">
          <p className="mb-1 text-xs text-muted-foreground" data-testid="telegram-countdown" role="status">
            {dim ? <b className="text-danger">{t('sdlg.tg.expired')}</b> : t('sdlg.tg.waiting', { time: mmss(tg.remainingSec) })}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className={cn('h-full transition-[width]', tg.remainingSec < 60 ? 'bg-danger' : 'bg-primary')} style={{ width: `${(tg.remainingSec / tg.link.ttlSec) * 100}%` }} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={dim ? 'primary' : 'secondary'} onClick={() => void tg.makeLink()} loading={tg.busy === 'link'} hint={t('sdlg.tg.newcode.hint')} data-testid="telegram-new-code">
            {t('sdlg.tg.newcode')}
          </Button>
          <Button variant="ghost" onClick={tg.cancelLink} hint={t('sdlg.tg.cancel.hint')} data-testid="telegram-cancel">
            {t('sdlg.tg.cancel')}
          </Button>
        </div>
      </div>
    );
  } else if (view === 'linked') {
    body = (
      <div className="flex flex-col gap-3" data-testid="telegram-linked">
        <Tooltip content={t('sdlg.tg.status.hint')}>
          <span className="inline-flex flex-wrap items-center gap-2 self-start text-sm">
            <span className="size-2.5 rounded-full bg-success" aria-hidden="true" />
            <b>{t('sdlg.tg.status.linked')}</b>
            <span className="text-xs text-muted-foreground">· {t('sdlg.tg.since', { bot: info?.bot_username ? `@${info.bot_username}` : 'Telegram', time: since })}</span>
          </span>
        </Tooltip>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void test()} loading={tg.busy === 'test'} disabled={busy} hint={t('sdlg.tg.test.hint')} data-testid="telegram-test">
            {t('sdlg.tg.test')}
          </Button>
          <Button variant="danger" onClick={() => {
            void guests.refresh();
            setConfirm(true);
          }} disabled={busy} hint={t('sdlg.tg.unlink.hint')} data-testid="telegram-unlink">
            {t('sdlg.tg.unlink')}
          </Button>
        </div>
        {sent && (
          <p className="inline-flex items-center gap-2 self-start rounded-lg border border-success/40 bg-success/10 px-3 py-1.5 text-sm" role="status" data-testid="telegram-test-sent">
            {t('sdlg.tg.test.sent')}
          </p>
        )}
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-3" data-testid={view === 'lost' ? 'telegram-lost' : 'telegram-unlinked'}>
        {view === 'lost' && (
          <Tooltip content={t('sdlg.tg.lost.hint')}>
            <div className="rounded-lg border border-danger/35 bg-danger/10 p-3 text-sm">
              <b>{t('sdlg.tg.lost.title')}</b> {t('sdlg.tg.lost.text')}
            </div>
          </Tooltip>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {connectButton}
          <Tooltip content={t('sdlg.tg.status.hint')}>
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <span className="size-2.5 rounded-full bg-muted-foreground" aria-hidden="true" />
              {t('sdlg.tg.status.unlinked')}
            </span>
          </Tooltip>
        </div>
        <p className="text-xs text-muted-foreground">{t('sdlg.tg.matrixNote')}</p>
      </div>
    );
  }

  return (
    <div data-testid="settings-telegram" data-state={view}>
      <SettingsRow label={t('sdlg.tg.title')} desc={view === 'linked' ? t('sdlg.tg.desc.linked') : t('sdlg.tg.desc.unlinked')} testId="row-telegram">
        {body}
      </SettingsRow>
      {view === 'linked' && <TelegramSteps />}
      {view !== 'loading' && view !== 'failed' && <TelegramGuests guests={guests} linked={view === 'linked'} />}
      <ConfirmModal
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          setSent(false);
          await tg.unlink();
        }}
        title={t('sdlg.tg.unlink.title')}
        message={receivers > 0 ? t('sdlg.tg.unlink.textGuests', { count: receivers }) : t('sdlg.tg.unlink.text')}
        confirmLabel={t('sdlg.tg.unlink')}
        confirmHint={t('sdlg.tg.unlink.confirm.hint')}
        variant="danger"
      />
    </div>
  );
}
