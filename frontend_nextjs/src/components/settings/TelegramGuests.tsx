'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import { Button } from '@/components/ui/button';
import { SwitchToggle } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import type { useTelegramGuests } from '@/hooks/useTelegramGuests';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';
import { telegramApi, type GuestPerson, type GuestState } from '@/services/telegramApi';
import { useTelegramStore } from '@/store/useTelegramStore';
import { SettingsRow } from './parts';
import { guestError } from './telegramGuestError';
import { InviteNameStep, InvitePanel, useInviteTime, type OpenInvite } from './TelegramInvite';

/** Kurz vor Ablauf gilt eine verschwundene Einladung als abgelaufen, nicht als angenommen (Uhr und Laufzeit der Antwort) */
const ACCEPT_MARGIN_SEC = 15;

const STATE_COLOR: Record<GuestState, string> = {
  active: 'text-success',
  paused: 'text-warning',
  unreachable: 'text-danger',
  left: 'text-muted-foreground',
};

function Row({ initial, name, status, statusClass, testId, state, children }: {
  initial: string;
  name: string;
  status: string;
  statusClass: string;
  testId: string;
  state: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-border px-3 py-2.5 first:border-t-0" data-testid={testId} data-state={state}>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">{initial}</span>
      <div className="min-w-0 flex-1">
        <b className="block truncate text-sm">{name}</b>
        <span className={cn('block text-xs', statusClass)}>{status}</span>
      </div>
      {children}
    </li>
  );
}

/**
 * „Bildirimlerimi alan kişiler“ (FRM-96, 1229-A3.13.3, Entwurf 1229-A3): einladen, pausieren, entfernen. Einladen geht nur mit eigener
 * Verbindung (A3.11), die Liste bleibt auch ohne sie sichtbar.
 */
export default function TelegramGuests({ guests, linked }: { guests: ReturnType<typeof useTelegramGuests>; linked: boolean }) {
  const t = useT();
  const f = useFormat();
  const time = useInviteTime();
  const { data, status, dataSeq, refresh, mark, apply, watch } = guests;
  const [open, setOpen] = useState<OpenInvite | null>(null);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Schalterstellung, solange der Worker noch nicht geantwortet hat */
  const [switching, setSwitching] = useState<Record<number, boolean>>({});
  const [removing, setRemoving] = useState<GuestPerson | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const ticking = open !== null || (data?.invites.length ?? 0) > 0;
  useEffect(() => {
    if (!ticking) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [ticking]);

  const remainingSec = open ? Math.min(open.ttlSec, Math.max(0, Math.ceil((open.deadlineMs - now) / 1000))) : 0;
  // Angenommen (oder anderswo abgebrochen): eine später gestellte Abfrage kennt die Einladung nicht mehr
  if (open && data && dataSeq > open.mark && remainingSec > ACCEPT_MARGIN_SEC && !data.invites.some((i) => i.id === open.id)) setOpen(null);
  const expired = open !== null && remainingSec <= 0;
  const waiting = open !== null && !expired;
  useEffect(() => {
    watch(waiting);
    return () => watch(false);
  }, [waiting, watch]);
  // Abgelaufen: Zähler und Liste neu lesen
  useEffect(() => {
    if (expired) void refresh();
  }, [expired, refresh]);

  const failed = async (err: unknown, fallback: MessageKey) => {
    const code = guestError(err, fallback);
    // die eigene Verbindung oder die Liste hat sich anderswo geändert
    if (code === 409) void useTelegramStore.getState().refresh();
    if (code === 404 || code === 409) await refresh();
    return code;
  };

  const create = async (name?: string) => {
    setBusy(true);
    try {
      const made = await telegramApi.invite(name);
      const ttlSec = Math.max(0, made.expires_at - made.created_at);
      const started = Date.now();
      setNow(started);
      setOpen({ id: made.id, url: made.url, ttlSec, deadlineMs: started + ttlSec * 1000, mark: mark() });
      setNaming(false);
      await refresh();
    } catch (err) {
      await failed(err, 'sdlg.tg.g.error.invite');
    } finally {
      setBusy(false);
    }
  };
  const invite = () => {
    if (data?.sender_name) void create();
    else setNaming(true);
  };

  const cancel = async (id: number, silent = false) => {
    setBusy(true);
    try {
      await telegramApi.cancelInvite(id);
      apply((d) => ({ ...d, used: d.used - (d.invites.some((i) => i.id === id) ? 1 : 0), invites: d.invites.filter((i) => i.id !== id) }));
      setOpen((o) => (o?.id === id ? null : o));
    } catch (err) {
      // eine abgelaufene Einladung hat der Worker schon gelöscht: nichts zu melden
      if (!silent) await failed(err, 'sdlg.tg.g.error.cancel');
      setOpen((o) => (o?.id === id ? null : o));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const rename = async (name: string) => {
    try {
      await telegramApi.setSenderName(name);
      apply((d) => ({ ...d, sender_name: name }));
      await refresh();
      return true;
    } catch (err) {
      await failed(err, 'sdlg.tg.g.error.name');
      return false;
    }
  };

  const done = (id: number) => setSwitching((s) => Object.fromEntries(Object.entries(s).filter(([key]) => Number(key) !== id)));
  const toggle = async (person: GuestPerson, receive: boolean) => {
    setSwitching((s) => ({ ...s, [person.id]: receive }));
    try {
      await telegramApi.setPaused(person.id, !receive);
      apply((d) => ({ ...d, persons: d.persons.map((p) => (p.id === person.id ? { ...p, state: receive ? 'active' : 'paused' } : p)) }));
      await refresh();
    } catch (err) {
      await failed(err, 'sdlg.tg.g.error.switch');
    } finally {
      done(person.id);
    }
  };

  // Ref statt State: auch der zweite Klick eines Doppelklicks, vor dem nächsten Zeichnen, sendet nichts
  const removingIds = useRef(new Set<number>());
  const remove = async (person: GuestPerson) => {
    if (removingIds.current.has(person.id)) return;
    removingIds.current.add(person.id);
    try {
      await telegramApi.removeGuest(person.id);
      apply((d) => ({ ...d, used: d.used - (person.state === 'left' ? 0 : 1), persons: d.persons.filter((p) => p.id !== person.id) }));
      await refresh();
    } catch (err) {
      await failed(err, 'sdlg.tg.g.error.remove');
    } finally {
      removingIds.current.delete(person.id);
    }
  };

  const nameOf = (person: GuestPerson) => person.name || t('sdlg.tg.g.noName');
  const stateText = (person: GuestPerson) => {
    if (person.state === 'active') return t('sdlg.tg.g.state.active', { date: f.date(person.since * 1000) });
    if (person.state === 'left') return t('sdlg.tg.g.state.left', { date: f.date(person.updated_at * 1000) });
    return t(`sdlg.tg.g.state.${person.state}`);
  };

  const list = () => {
    if (!data) return null;
    const empty = data.persons.length === 0 && data.invites.length === 0;
    const full = data.used >= data.limit;
    return (
      <div className="flex flex-col gap-3">
        {empty ? (
          <p className="rounded-lg border border-border bg-muted px-3 py-2.5 text-[13px]" data-testid="telegram-guests-empty">
            {t('sdlg.tg.g.empty')}
          </p>
        ) : (
          <ul className="m-0 list-none overflow-hidden rounded-lg border border-border p-0" data-testid="telegram-guests-list">
            {data.persons.map((person) => {
              const name = nameOf(person);
              const on = switching[person.id] ?? person.state === 'active';
              const receiving = person.state === 'active' || person.state === 'paused';
              return (
                <Row
                  key={person.id}
                  initial={(Array.from(person.name)[0] ?? '?').toLocaleUpperCase(f.locale)}
                  name={name}
                  status={stateText(person)}
                  statusClass={STATE_COLOR[person.state]}
                  testId={`telegram-guest-${person.id}`}
                  state={person.state}
                >
                  {receiving && (
                    <Tooltip content={t('sdlg.tg.g.switch.hint')}>
                      <SwitchToggle
                        checked={on}
                        onChange={(value) => void toggle(person, value)}
                        disabled={person.id in switching}
                        ariaLabel={t('sdlg.tg.g.switch', { name })}
                      />
                    </Tooltip>
                  )}
                  {receiving ? (
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(person)} hint={t('sdlg.tg.g.remove.hint')} data-testid={`telegram-guest-remove-${person.id}`}>
                      {t('sdlg.tg.g.remove')}
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => void remove(person)} hint={t('sdlg.tg.g.delete.hint')} data-testid={`telegram-guest-delete-${person.id}`}>
                      {t('sdlg.tg.g.delete')}
                    </Button>
                  )}
                </Row>
              );
            })}
            {data.invites.map((i) => (
              <Row
                key={`invite-${i.id}`}
                initial="?"
                name={t('sdlg.tg.g.pending')}
                status={t('sdlg.tg.g.pending.state', { time: time(i.expires_at - now / 1000) })}
                statusClass="text-muted-foreground"
                testId={`telegram-pending-${i.id}`}
                state="invite"
              >
                <Button size="sm" variant="ghost" onClick={() => void cancel(i.id)} disabled={busy} hint={t('sdlg.tg.g.cancel.hint')} data-testid={`telegram-pending-cancel-${i.id}`}>
                  {t('sdlg.tg.g.cancel')}
                </Button>
              </Row>
            ))}
          </ul>
        )}
        {!linked && (
          <p className="rounded-lg border border-border bg-muted px-3 py-2.5 text-[13px]" data-testid="telegram-guests-locked">
            {t('sdlg.tg.g.locked')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          {linked && (
            <Button
              variant={empty ? 'primary' : 'secondary'}
              onClick={invite}
              loading={busy}
              disabled={full}
              hint={t(full ? 'sdlg.tg.g.invite.full.hint' : 'sdlg.tg.g.invite.hint')}
              data-testid="telegram-invite-open"
            >
              {t('sdlg.tg.g.invite')}
            </Button>
          )}
          {!empty && (
            <span className="text-xs text-muted-foreground" data-testid="telegram-guests-count">
              {t('sdlg.tg.g.count', { used: data.used, limit: data.limit })}
            </span>
          )}
        </div>
        {full && linked && <p className="text-xs text-warning" data-testid="telegram-guests-full">{t('sdlg.tg.g.full')}</p>}
      </div>
    );
  };

  let body: ReactNode;
  if (status === 'unsupported') {
    body = <p className="text-[13px] text-muted-foreground" data-testid="telegram-guests-unsupported">{t('sdlg.tg.g.unsupported')}</p>;
  } else if (status === 'failed') {
    body = (
      <div className="flex flex-wrap items-center gap-3" data-testid="telegram-guests-failed">
        <span className="text-sm text-danger">{t('sdlg.tg.g.failed')}</span>
        <Button size="sm" onClick={() => void refresh()} hint={t('sdlg.tg.g.retry.hint')} data-testid="telegram-guests-retry">
          {t('sdlg.tg.error.retry')}
        </Button>
      </div>
    );
  } else if (!data) {
    body = <p className="text-[13px] text-muted-foreground" role="status">{t('sdlg.tg.g.loading')}</p>;
  } else if (linked && open) {
    body = (
      <InvitePanel
        key={open.id}
        invite={open}
        remainingSec={remainingSec}
        senderName={data.sender_name ?? ''}
        busy={busy}
        onRename={rename}
        onNew={() => void create()}
        onClose={() => {
          setOpen(null);
          void refresh();
        }}
        onCancel={() => void cancel(open.id, remainingSec <= 0)}
      />
    );
  } else if (linked && naming) {
    body = <InviteNameStep busy={busy} onCreate={(name) => void create(name)} onCancel={() => setNaming(false)} />;
  } else {
    body = list();
  }

  return (
    <SettingsRow label={t('sdlg.tg.g.title')} desc={t('sdlg.tg.g.desc')} testId="row-telegram-guests">
      {body}
      <ConfirmModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing) await remove(removing);
        }}
        title={t('sdlg.tg.g.remove.title', { name: removing ? nameOf(removing) : '' })}
        message={t('sdlg.tg.g.remove.text')}
        confirmLabel={t('sdlg.tg.g.remove')}
        confirmHint={t('sdlg.tg.g.remove.confirm.hint')}
        variant="danger"
      />
    </SettingsRow>
  );
}
