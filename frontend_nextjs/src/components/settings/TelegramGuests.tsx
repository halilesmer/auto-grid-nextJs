'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import { Button } from '@/components/ui/button';
import { SwitchToggle } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import type { useTelegramGuests } from '@/hooks/useTelegramGuests';
import { useFormat, useT, type MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';
import { telegramApi, type GuestInvite, type GuestPerson, type GuestState, type NewInvite } from '@/services/telegramApi';
import { useTelegramStore } from '@/store/useTelegramStore';
import { SettingsRow } from './parts';
import { guestError } from './telegramGuestError';
import { INVITE_LABEL_MAX, InviteNameStep, InvitePanel, useInviteTime, type OpenInvite } from './TelegramInvite';

/** Kurz vor Ablauf gilt eine verschwundene Einladung als abgelaufen, nicht als angenommen (Uhr und Laufzeit der Antwort) */
const ACCEPT_MARGIN_SEC = 15;

const STATE_COLOR: Record<GuestState, string> = {
  active: 'text-success',
  paused: 'text-warning',
  unreachable: 'text-danger',
  left: 'text-muted-foreground',
};

function Row({ initial, name, status, statusClass, testId, state, actions, children }: {
  initial: string;
  name: string;
  status: string;
  statusClass: string;
  testId: string;
  state: string;
  /** Zweite Zeile unter dem Namen (1230-A1) */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="border-t border-border px-3 py-2.5 first:border-t-0" data-testid={testId} data-state={state}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold">{initial}</span>
        <div className="min-w-0 flex-1">
          <b className="block truncate text-sm">{name}</b>
          <span className={cn('block text-xs', statusClass)}>{status}</span>
        </div>
        {children}
      </div>
      {actions && <div className="mt-2 flex flex-wrap gap-2 pl-11">{actions}</div>}
    </li>
  );
}

/** „Tekrar davet et“ in einer Zeile; `full`: der Knopf bräuchte einen neuen Platz und es gibt keinen */
function AgainButton({ onClick, testId, hint, busy, full = false }: { onClick: () => void; testId: string; hint: MessageKey; busy: boolean; full?: boolean }) {
  const t = useT();
  return (
    <Button size="sm" onClick={onClick} disabled={busy || full} hint={t(full ? 'sdlg.tg.g.invite.full.hint' : hint)} data-testid={testId}>
      {t('sdlg.tg.g.again')}
    </Button>
  );
}

/**
 * „Bildirimlerimi alan kişiler“ (FRM-96, 1229-A3.13.3, Entwurf 1229-A3): einladen, pausieren, entfernen; Einladung wieder
 * ansehen und erneut einladen (1230-A1). Einladen geht nur mit eigener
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
  /** Offene Einladung, deren Link nach der Rückfrage ersetzt wird */
  const [renewing, setRenewing] = useState<number | null>(null);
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

  const show = (made: NewInvite) => {
    const ttlSec = Math.max(0, made.expires_at - made.created_at);
    const started = Date.now();
    setNow(started);
    setOpen({ id: made.id, url: made.url, label: made.label ?? '', createdAt: made.created_at, ttlSec, deadlineMs: started + (made.remaining ?? ttlSec) * 1000, mark: mark() });
  };
  // Ein anderes Gerät hat den Link ersetzt: der gezeigte gilt nicht mehr
  const openId = open?.id;
  const replacedAt = open && data && dataSeq > open.mark ? data.invites.find((i) => i.id === open.id && i.created_at !== open.createdAt)?.created_at : undefined;
  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  });
  useEffect(() => {
    if (openId === undefined || replacedAt === undefined) return;
    let current = true;
    telegramApi.inviteLink(openId).then(
      (link) => {
        if (current) showRef.current(link);
      },
      () => {
        if (current) setOpen(null);
      },
    );
    return () => {
      current = false;
    };
  }, [openId, replacedAt]);

  const failed = async (err: unknown, fallback: MessageKey) => {
    const code = guestError(err, fallback);
    // die eigene Verbindung oder die Liste hat sich anderswo geändert
    if (code === 409) void useTelegramStore.getState().refresh();
    if (code === 404 || code === 409) await refresh();
    return code;
  };

  const load = async (ask: () => Promise<NewInvite>, fallback: MessageKey) => {
    setBusy(true);
    try {
      show(await ask());
      setNaming(false);
      await refresh();
    } catch (err) {
      const code = await failed(err, fallback);
      if (code === 404) setOpen(null);
    } finally {
      setBusy(false);
    }
  };
  const create = (name?: string, label?: string) => load(() => telegramApi.invite(name, label), 'sdlg.tg.g.error.invite');
  const view = (id: number) => load(() => telegramApi.inviteLink(id), 'sdlg.tg.g.error.view');
  const renew = (id: number) => load(() => telegramApi.renewInvite(id), 'sdlg.tg.g.error.invite');
  // Die Zeile kann veraltet sein: hat ein anderes Gerät die Einladung schon erneuert, wäre dessen Link ohne Rückfrage ungültig
  const renewLapsed = async (id: number) => {
    setBusy(true);
    let reopened = false;
    try {
      reopened = (await telegramApi.guests()).invites.some((i) => i.id === id);
    } catch {
      // den Fehler meldet das Erneuern selbst
    }
    setBusy(false);
    if (!reopened) return renew(id);
    await refresh();
    setRenewing(id);
  };
  const inviteAgain = (person: GuestPerson) => {
    if (data?.sender_name) void create(undefined, Array.from(person.name).slice(0, INVITE_LABEL_MAX).join(''));
    else setNaming(true);
  };
  const invite = () => {
    if (data?.sender_name) void create();
    else setNaming(true);
  };

  const cancel = async (id: number, silent = false) => {
    setBusy(true);
    try {
      await telegramApi.cancelInvite(id);
      apply((d) => ({ ...d, used: d.used - (d.invites.some((i) => i.id === id) ? 1 : 0), invites: d.invites.filter((i) => i.id !== id), expired: d.expired?.filter((i) => i.id !== id) }));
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

  const relabel = async (id: number, label: string) => {
    try {
      const saved = await telegramApi.setInviteLabel(id, label);
      apply((d) => ({ ...d, invites: d.invites.map((i) => (i.id === id ? { ...i, label: saved } : i)), expired: d.expired?.map((i) => (i.id === id ? { ...i, label: saved } : i)) }));
      return true;
    } catch (err) {
      await failed(err, 'sdlg.tg.g.error.label');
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

  const initialOf = (name?: string | null) => (Array.from(name ?? '')[0] ?? '?').toLocaleUpperCase(f.locale);
  const nameOf = (person: GuestPerson) => person.name || t('sdlg.tg.g.noName');
  const stateText = (person: GuestPerson) => {
    if (person.state === 'active') return t('sdlg.tg.g.state.active', { date: f.date(person.since * 1000) });
    if (person.state === 'left') return t('sdlg.tg.g.state.left', { date: f.date(person.updated_at * 1000) });
    return t(`sdlg.tg.g.state.${person.state}`);
  };

  const list = () => {
    if (!data) return null;
    const lapsed = data.expired ?? [];
    const empty = data.persons.length === 0 && data.invites.length === 0 && lapsed.length === 0;
    const full = data.used >= data.limit;
    // ein älterer Worker kann Links weder zeigen noch erneuern; ohne eigene Verbindung lässt sich nicht einladen
    const canInvite = linked && data.expired !== undefined;
    const inviteName = (i: GuestInvite) => (i.label ? t('sdlg.tg.g.pending.for', { name: i.label }) : t('sdlg.tg.g.pending'));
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
                  initial={initialOf(person.name)}
                  name={name}
                  status={stateText(person)}
                  statusClass={STATE_COLOR[person.state]}
                  testId={`telegram-guest-${person.id}`}
                  state={person.state}
                  actions={!receiving && canInvite && <AgainButton onClick={() => inviteAgain(person)} testId={`telegram-guest-again-${person.id}`} hint="sdlg.tg.g.again.person.hint" busy={busy} full={full} />}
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
                initial={initialOf(i.label)}
                name={inviteName(i)}
                status={t('sdlg.tg.g.pending.state', { time: time(i.expires_at - now / 1000) })}
                statusClass="text-muted-foreground"
                testId={`telegram-pending-${i.id}`}
                state="invite"
                actions={
                  canInvite && (
                    <>
                      {i.viewable && (
                        <Button size="sm" onClick={() => void view(i.id)} disabled={busy} hint={t('sdlg.tg.g.view.hint')} data-testid={`telegram-pending-view-${i.id}`}>
                          {t('sdlg.tg.g.view')}
                        </Button>
                      )}
                      <AgainButton onClick={() => setRenewing(i.id)} testId={`telegram-pending-again-${i.id}`} hint="sdlg.tg.g.again.hint" busy={busy} />
                    </>
                  )
                }
              >
                <Button size="sm" variant="ghost" onClick={() => void cancel(i.id)} disabled={busy} hint={t('sdlg.tg.g.cancel.hint')} data-testid={`telegram-pending-cancel-${i.id}`}>
                  {t('sdlg.tg.g.cancel')}
                </Button>
              </Row>
            ))}
            {lapsed.map((i) => (
              <Row
                key={`invite-${i.id}`}
                initial={initialOf(i.label)}
                name={inviteName(i)}
                status={t('sdlg.tg.g.expired.state')}
                statusClass="text-warning"
                testId={`telegram-expired-${i.id}`}
                state="expired"
                actions={canInvite && <AgainButton onClick={() => void renewLapsed(i.id)} testId={`telegram-expired-again-${i.id}`} hint="sdlg.tg.g.again.expired.hint" busy={busy} full={full} />}
              >
                <Button size="sm" variant="ghost" onClick={() => void cancel(i.id)} disabled={busy} hint={t('sdlg.tg.g.delete.hint')} data-testid={`telegram-expired-delete-${i.id}`}>
                  {t('sdlg.tg.g.delete')}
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
        key={`${open.id}-${open.createdAt}`}
        invite={open}
        remainingSec={remainingSec}
        senderName={data.sender_name ?? ''}
        busy={busy}
        extended={data.expired !== undefined}
        onRename={rename}
        onLabel={(label) => relabel(open.id, label)}
        onRenew={() => {
          if (data.expired === undefined) void create();
          else if (expired) void renewLapsed(open.id);
          else setRenewing(open.id);
        }}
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
      <ConfirmModal
        open={renewing !== null}
        onClose={() => setRenewing(null)}
        onConfirm={async () => {
          if (renewing !== null) await renew(renewing);
        }}
        title={t('sdlg.tg.g.again.title')}
        message={t('sdlg.tg.g.again.text')}
        confirmLabel={t('sdlg.tg.g.again')}
        confirmHint={t('sdlg.tg.g.again.confirm.hint')}
        variant="warning"
        // sperrt den zweiten Klick eines Doppelklicks: sonst würde der Link zweimal ersetzt und der ungültige könnte stehen bleiben
        loading={busy}
      />
    </SettingsRow>
  );
}
