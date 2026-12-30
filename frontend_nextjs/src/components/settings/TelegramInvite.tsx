'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/InputField';
import { claimEscape } from '@/components/ui/modal';
import { Tooltip } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';
import { TelegramQr } from './TelegramQr';

export const SENDER_NAME_MAX = 40;
export const INVITE_LABEL_MAX = 40;

/** Offene Einladung dieser Sitzung. Die Adresse lebt nur hier im Speicher der Komponente, nie in Store, Speicher des Browsers oder Protokoll. */
export interface OpenInvite {
  id: number;
  url: string;
  label: string;
  /** Ändert sich beim Erneuern: daran erkennt die Seite, dass ein anderes Gerät den Link ersetzt hat */
  createdAt: number;
  ttlSec: number;
  deadlineMs: number;
  /** Stand der Abfragen beim Anlegen: erst eine später gestartete Antwort kennt die Einladung */
  mark: number;
}

/** „23 sa 58 dk“; unter einer Stunde nur Minuten, angefangene Minuten zählen */
export function useInviteTime() {
  const t = useT();
  return (sec: number) => {
    const min = Math.max(0, Math.ceil(sec / 60));
    return min >= 60 ? t('sdlg.tg.g.time.hm', { h: Math.floor(min / 60), m: min % 60 }) : t('sdlg.tg.g.time.m', { m: min });
  };
}

/** Der Anzeigename des Absenders. Mit `onCommit` speichert Enter oder Verlassen des Feldes (gespeicherter Name), ohne hält es nur den Entwurf. */
function NameField({ value, onChange, onCommit, onEnter, invalid }: {
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
  onEnter?: () => void;
  invalid?: boolean;
}) {
  const t = useT();
  return (
    <InputField
      label={t('sdlg.tg.g.name')}
      hint={t('sdlg.tg.g.name.hint')}
      className="max-w-sm"
      error={invalid ? <span className="text-xs text-danger">{t('sdlg.tg.g.name.error')}</span> : null}
    >
      <input
        type="text"
        value={value}
        maxLength={SENDER_NAME_MAX}
        aria-invalid={invalid || undefined}
        data-testid="telegram-guest-name"
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (onEnter) onEnter();
          else onCommit?.();
        }}
        className={cn(
          'h-9 w-full rounded-lg border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          invalid ? 'border-danger' : 'border-border',
        )}
      />
    </InputField>
  );
}

/** Ohne gespeicherten Namen wird zuerst der Name erfragt: der Worker legt ohne ihn keine Einladung an. */
export function InviteNameStep({ busy, onCreate, onCancel }: { busy: boolean; onCreate: (name: string) => void; onCancel: () => void }) {
  const t = useT();
  const [name, setName] = useState('');
  const clean = name.trim();
  const create = () => {
    if (clean && !busy) onCreate(clean);
  };
  return (
    <div className="flex flex-col gap-3" data-testid="telegram-guest-name-step">
      <p className="text-sm text-muted-foreground">{t('sdlg.tg.g.name.first')}</p>
      <NameField value={name} onChange={setName} onEnter={create} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={create} loading={busy} disabled={!clean} hint={t(clean ? 'sdlg.tg.g.create.hint' : 'sdlg.tg.g.create.off.hint')} data-testid="telegram-guest-create">
          {t('sdlg.tg.g.create')}
        </Button>
        <Button variant="ghost" onClick={onCancel} hint={t('sdlg.tg.g.name.cancel.hint')} data-testid="telegram-guest-name-cancel">
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

interface PanelProps {
  invite: OpenInvite;
  remainingSec: number;
  senderName: string;
  busy: boolean;
  /** Der Worker kennt Notiz, Ansehen und Erneuern (1230-A1) */
  extended: boolean;
  onRename: (name: string) => Promise<boolean>;
  onLabel: (label: string) => Promise<boolean>;
  /** „Tekrar davet et“: abgelaufen sofort, offen erst nach Rückfrage */
  onRenew: () => void;
  onClose: () => void;
  onCancel: () => void;
}

/** Offene Einladung: Name, Adresse, QR, Restzeit (FRM-96, Entwurf 1229-A3) */
export function InvitePanel({ invite, remainingSec, senderName, busy, extended, onRename, onLabel, onRenew, onClose, onCancel }: PanelProps) {
  const t = useT();
  const time = useInviteTime();
  const [draft, setDraft] = useState(senderName);
  const [seen, setSeen] = useState(senderName);
  const [invalid, setInvalid] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [label, setLabel] = useState(invite.label);
  const [savedLabel, setSavedLabel] = useState(invite.label);
  const expired = remainingSec <= 0;
  if (seen !== senderName) {
    setSeen(senderName);
    setDraft(senderName);
  }

  const commit = async () => {
    const name = draft.trim();
    if (!name) {
      setInvalid(true);
      setDraft(senderName);
      return;
    }
    setInvalid(false);
    if (name === senderName) return;
    setSaved(false);
    if (await onRename(name)) setSaved(true);
    else setDraft(senderName);
  };
  const commitLabel = async () => {
    const next = label.trim();
    if (next === savedLabel) return;
    if (await onLabel(next)) setSavedLabel(next);
    else setLabel(savedLabel);
  };
  // erst die Notiz speichern: die Antwort auf das Erneuern bringt sonst die alte zurück
  const [leaving, setLeaving] = useState(false);
  const renew = async () => {
    setLeaving(true);
    await commitLabel();
    setLeaving(false);
    onRenew();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ohne Zugriff auf die Zwischenablage bleibt die Adresse im Feld zum Markieren
    }
  };

  return (
    <div className="flex flex-col gap-3" data-testid="telegram-invite" data-expired={expired || undefined}>
      {/* erstes Escape nimmt nur die ungespeicherte Änderung zurück, das zweite schließt das Fenster */}
      <div
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || draft === senderName) return;
          claimEscape(e);
          setDraft(senderName);
          setInvalid(false);
        }}
      >
        <NameField
          value={draft}
          invalid={invalid}
          onChange={(value) => {
            setDraft(value);
            setSaved(false);
          }}
          onCommit={() => void commit()}
        />
        {saved && <p className="mt-1 text-xs text-success" role="status" data-testid="telegram-guest-name-saved">{t('sdlg.tg.g.name.saved')}</p>}
      </div>
      {extended && (
        <div
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || label === savedLabel) return;
            claimEscape(e);
            setLabel(savedLabel);
          }}
        >
          <InputField label={t('sdlg.tg.g.for')} hint={t('sdlg.tg.g.for.hint')} className="max-w-sm">
            <input
              type="text"
              value={label}
              maxLength={INVITE_LABEL_MAX}
              data-testid="telegram-invite-label"
              onChange={(e) => setLabel(e.target.value)}
              onBlur={() => void commitLabel()}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                void commitLabel();
              }}
              className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </InputField>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-5">
        <div className={cn('flex min-w-48 flex-1 flex-col items-start gap-2.5 transition-opacity', expired && 'opacity-40')}>
          <Tooltip content={t('sdlg.tg.g.link.hint')} className="w-full">
            <div className="w-full min-w-0 truncate rounded-lg border border-border bg-muted px-2.5 py-1.5 font-mono text-xs" data-testid="telegram-invite-url">
              {invite.url.replace(/^https:\/\//, '')}
            </div>
          </Tooltip>
          <Button variant="primary" onClick={() => void copy()} disabled={expired} hint={t(expired ? 'sdlg.tg.g.copy.expired.hint' : 'sdlg.tg.g.copy.hint')} data-testid="telegram-invite-copy">
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? t('sdlg.tg.copied') : t('sdlg.tg.g.copy')}
          </Button>
          <p className="text-[13px] text-muted-foreground">{t(extended ? 'sdlg.tg.g.scan' : 'sdlg.tg.g.scan.once')}</p>
        </div>
        <Tooltip content={t('sdlg.tg.g.qr.hint')}>
          <TelegramQr url={invite.url} label={t('sdlg.tg.g.qr.aria')} dim={expired} />
        </Tooltip>
      </div>
      <div className="max-w-md">
        <p className="mb-1 text-xs text-muted-foreground" role="status" data-testid="telegram-invite-countdown">
          {expired ? <b className="text-danger">{t('sdlg.tg.g.expired')}</b> : t('sdlg.tg.g.waiting', { time: time(remainingSec) })}
        </p>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full bg-primary" style={{ width: `${Math.min(100, (remainingSec / invite.ttlSec) * 100)}%` }} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {expired && (
          <Button variant="primary" onClick={() => void renew()} loading={busy || leaving} hint={t('sdlg.tg.g.again.expired.hint')} data-testid="telegram-invite-new">
            {t('sdlg.tg.g.again')}
          </Button>
        )}
        <Button onClick={onClose} hint={t(extended ? 'sdlg.tg.g.close.hint' : 'sdlg.tg.g.close.once.hint')} data-testid="telegram-invite-close">
          {t('common.close')}
        </Button>
        {!expired && extended && (
          <Button onClick={() => void renew()} disabled={busy || leaving} hint={t('sdlg.tg.g.again.hint')} data-testid="telegram-invite-renew">
            {t('sdlg.tg.g.again')}
          </Button>
        )}
        <Button variant="ghost" onClick={onCancel} disabled={busy} hint={t('sdlg.tg.g.cancel.hint')} data-testid="telegram-invite-cancel">
          {t('sdlg.tg.g.cancel')}
        </Button>
      </div>
    </div>
  );
}
