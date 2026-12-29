'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { AddPicker } from '@/components/formation/AlarmMatrix';
import { Button } from '@/components/ui/button';
import { useTelegramList } from '@/hooks/useTelegramList';
import { useT, type MessageKey } from '@/i18n';
import { PRODUCT_LIMIT, type AccountGroup, type ProductGroup, type TelegramList } from '@/lib/formation/telegramReady';
import { cn } from '@/lib/utils';
import { useAccountFormStore } from '@/store/useAccountFormStore';
import { useAlarmMenuStore } from '@/store/useAlarmMenuStore';
import { useChartBellStore } from '@/store/useChartBellStore';
import { useSettingsDialogStore } from '@/store/useSettingsDialogStore';
import { SettingsRow } from './parts';

type StepState = 'done' | 'now' | 'wait';

function Step({ n, state, title, text, children }: { n: number; state: StepState; title: string; text: string; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[22px_minmax(0,1fr)] gap-2.5 border-t border-border py-2.5 first:border-t-0 first:pt-0" data-testid={`telegram-step-${n}`} data-state={state}>
      <span
        aria-hidden="true"
        className={cn(
          'grid size-5 place-items-center rounded-full border-[1.5px] text-xs font-bold',
          state === 'done' && 'border-success bg-success text-background',
          state === 'now' && 'border-primary text-primary ring-2 ring-primary/25',
          state === 'wait' && 'border-muted-foreground text-muted-foreground',
        )}
      >
        {state === 'done' ? <Check size={12} strokeWidth={3.5} /> : n}
      </span>
      <div className="min-w-0 text-[13px]">
        <b className={cn('block text-sm', state === 'wait' && 'font-medium text-muted-foreground')}>{title}</b>
        <span className={cn('block', state === 'wait' && 'text-muted-foreground')}>{text}</span>
        {state === 'now' && children && <div className="mt-2 flex flex-wrap gap-2">{children}</div>}
      </div>
    </li>
  );
}

/**
 * Zweite Zeile im verbundenen Zustand (FRM-89, Entwurf 1228-A7): was fehlt, damit Meldungen kommen, mit je einem Knopf für den nächsten
 * Schritt; ist alles da, steht nur, was in den Chat geht.
 */
export default function TelegramSteps() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const steps = useTelegramList();
  const { list } = steps;
  const [picking, setPicking] = useState(false);
  // In der Vergangenheitsansicht des Charts ist die Glocke gesperrt
  const past = useChartBellStore((s) => s.chart?.past ?? false);
  const exclude = useMemo(() => new Set([...steps.favorites.symbols, ...steps.rows].map((x) => x.toUpperCase())), [steps.favorites.symbols, steps.rows]);

  const names = (group: ProductGroup) =>
    [...(group.favorites > 0 ? [t('sdlg.tg.group.favorites', { count: group.favorites })] : []), ...group.symbols].join(', ');

  const namesByAccount = (groups: AccountGroup[]) =>
    groups
      .map((g) => {
        const list = names(g);
        return g.name ? list.split(', ').map((x) => `${x} (${g.name})`).join(', ') : list;
      })
      .join(', ');

  const openTable = () => {
    // Die Glocke braucht ein Konto: ist keines gewählt oder gemerkt, gilt für den Alarm das erste sendende (1228-A7.1.9)
    if (!steps.accountId && steps.list.kind === 'done') steps.chooseAccount(steps.list.account);
    useAlarmMenuStore.getState().request();
    useSettingsDialogStore.getState().hide();
    // Am Telefon hat nur /chart eine Glocke
    if (window.matchMedia('(max-width: 639px)').matches && pathname !== '/chart') router.push('/chart');
  };
  const tableButton = (primary: boolean) => (
    <Button size="sm" variant={primary ? 'primary' : 'secondary'} onClick={openTable} disabled={past} hint={t(past ? 'formation.alarm.menu.past.hint' : 'sdlg.tg.product.table.hint')} data-testid="telegram-open-table">
      {t('sdlg.tg.product.table')}
    </Button>
  );

  const productStep = (state: Extract<TelegramList, { step: 'product' }>) => {
    const text = state.reason === 'dead'
      ? t(`sdlg.tg.product.dead.${state.dead ?? 'mixed'}` as MessageKey, { list: names(state.rows) })
      : t(`sdlg.tg.product.${state.reason}` as MessageKey, { count: state.favoriteCount });
    let action: ReactNode;
    if (state.reason === 'off') {
      action = (
        <Button size="sm" variant="primary" onClick={steps.turnAlarmOn} hint={t('sdlg.tg.product.on.hint')} data-testid="telegram-alarm-on">
          {t('sdlg.tg.product.on')}
        </Button>
      );
    } else if (state.reason === 'dead') action = tableButton(true);
    else if (state.reason === 'favoritesOff') {
      action = (
        <Button size="sm" variant="primary" onClick={steps.turnFavoritesOn} hint={t('sdlg.tg.product.favorites.hint')} data-testid="telegram-favorites-on">
          {t('sdlg.tg.product.favorites')}
        </Button>
      );
    } else if (picking) {
      action = (
        <div className="w-full overflow-hidden rounded-lg border border-border">
          <AddPicker
            accountId={steps.accountId}
            exclude={exclude}
            hint={t('sdlg.tg.product.add.hint')}
            onPick={(symbol) => {
              steps.addProduct(symbol);
              setPicking(false);
            }}
            onClose={() => setPicking(false)}
          />
        </div>
      );
    } else {
      action = (
        <Button size="sm" variant="primary" onClick={() => setPicking(true)} hint={t('sdlg.tg.product.add.hint')} data-testid="telegram-add-product">
          {t('sdlg.tg.product.add')}
        </Button>
      );
    }
    return { text, action };
  };

  const stepList = (state: Extract<TelegramList, { kind: 'todo' }>) => {
    const hasAccount = state.step !== 'account';
    const account = steps.accounts.find((a) => String(a.id) === steps.accountId);
    let accountText = t('sdlg.tg.account.none');
    let accountAction: ReactNode = (
      <Button size="sm" variant="primary" onClick={() => useAccountFormStore.getState().open('add')} hint={t('sdlg.tg.account.add.hint')} data-testid="telegram-add-account">
        {t('sdlg.tg.account.add')}
      </Button>
    );
    if (hasAccount) accountText = account?.account_name ?? '';
    else if (steps.accounts.length > 0) {
      accountText = t('sdlg.tg.account.pick');
      accountAction = steps.accounts.map((a) => (
        <Button key={a.id} size="sm" onClick={() => steps.chooseAccount(String(a.id))} hint={t('sdlg.tg.account.pick.hint', { name: a.account_name })} data-testid={`telegram-account-${a.id}`}>
          {a.account_name}
        </Button>
      ));
    }
    const product = state.step === 'product' ? productStep(state) : null;
    let productText = t('sdlg.tg.product.wait');
    if (product) productText = product.text;
    else if (state.step === 'tick') productText = names(state.armed);
    let tickText = state.ticked ? t('sdlg.tg.tick.kept') : t('sdlg.tg.tick.wait');
    if (state.step === 'tick') tickText = state.limited ? t('sdlg.tg.tick.limit', { count: PRODUCT_LIMIT }) : t('sdlg.tg.tick.none');
    const reached = { account: 1, product: 2, tick: 3 }[state.step];
    const stateOf = (n: number): StepState => {
      if (n < reached) return 'done';
      return n === reached ? 'now' : 'wait';
    };
    return (
      <ol className="m-0 list-none p-0">
        <Step n={1} state={stateOf(1)} title={t('sdlg.tg.step.account')} text={accountText}>
          {accountAction}
        </Step>
        <Step n={2} state={stateOf(2)} title={t('sdlg.tg.step.product')} text={productText}>
          {product?.action}
        </Step>
        <Step n={3} state={stateOf(3)} title={t('sdlg.tg.step.tick')} text={tickText}>
          {state.step === 'tick' && state.limited ? (
            tableButton(true)
          ) : (
            <Button size="sm" variant="primary" onClick={steps.turnTelegramOn} hint={t('sdlg.tg.tick.on.hint')} data-testid="telegram-tick-on">
              {t('sdlg.tg.tick.on')}
            </Button>
          )}
        </Step>
      </ol>
    );
  };

  let body: ReactNode;
  if (list.kind === 'done') {
    const rest = list.rest ? namesByAccount([list.rest]) : '';
    body = (
      <div className="flex flex-col items-start gap-2" data-testid="telegram-ready">
        <span className="inline-flex items-center gap-2 text-sm">
          <span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-success text-background">
            <Check size={12} strokeWidth={3.5} />
          </span>
          <b>{t('sdlg.tg.on')}</b>
        </span>
        <p className="text-[13px]">
          {t('sdlg.tg.sent', { list: namesByAccount(list.sent) })} {rest ? `${t('sdlg.tg.rest', { list: rest })} ` : ''}
          {t(list.mineOnly ? 'sdlg.tg.later.mine' : 'sdlg.tg.later')}
        </p>
        {tableButton(false)}
      </div>
    );
  } else if (list.kind === 'todo') body = stepList(list);
  else if (list.kind === 'serverOff') {
    body = (
      <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[13px]" data-testid="telegram-scan-off">
        <b className="block">{t('sdlg.tg.off.scan.title')}</b>
        {t('sdlg.tg.off.scan.text')}
      </div>
    );
  } else if (steps.failed) {
    body = (
      <div className="flex flex-col items-start gap-2" data-testid="telegram-unknown">
        <p className="text-[13px]">{t('sdlg.tg.unknown')}</p>
        <Button size="sm" onClick={steps.retry} hint={t('sdlg.tg.retry.hint')} data-testid="telegram-list-retry">
          {t('sdlg.tg.retry')}
        </Button>
      </div>
    );
  } else {
    body = (
      <p className="text-[13px] text-muted-foreground" role="status" data-testid="telegram-loading">
        {t('sdlg.load.loading')}
      </p>
    );
  }
  const done = list.kind === 'done';
  return (
    <SettingsRow label={t(done ? 'sdlg.tg.ready.title' : 'sdlg.tg.need.title')} desc={t(done ? 'sdlg.tg.ready.desc' : 'sdlg.tg.need.desc')} testId="row-telegram-status">
      {body}
    </SettingsRow>
  );
}
