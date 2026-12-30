/**
 * Ayar penceresinde arama (UI-42): aranabilen ayarların dizini. Bölümler ekranda değilken de aranabilsin diye ayrı durur;
 * `e2e/mocked/settings-search.spec.ts` her kaydın ekranda karşılığı olduğunu denetler. Yeni ayar buraya da yazılır.
 */
import type { MessageKey } from '@/i18n';
import type { SettingsSection } from '@/store/useSettingsDialogStore';

export interface SettingsEntry {
  id: string;
  section: SettingsSection;
  /** Sekmeli bölümde sekme kimliği */
  tab?: string;
  title: MessageKey;
  params?: Record<string, number>;
  desc?: MessageKey;
  /** Vurgulanacak öğe (CSS seçici) */
  anchor: string;
  /** Satır her ortamda çizilmez (yalnız yerel Mac vb.): yoksa yalnız bölüm ve sekme açılır */
  conditional?: boolean;
}

const row = (testId: string) => `[data-testid="${testId}"]`;
const rule = (setting: string) => `[data-setting="${setting}"]`;

export const SETTINGS_INDEX: readonly SettingsEntry[] = [
  { id: 'language', section: 'appearance', title: 'common.language', desc: 'sdlg.lang.desc', anchor: row('row-locale') },
  { id: 'theme', section: 'appearance', title: 'common.theme', desc: 'sdlg.theme.desc', anchor: row('row-theme') },
  { id: 'delay', section: 'appearance', title: 'sdlg.delay', desc: 'sdlg.delay.desc', anchor: row('row-tooltip-delay') },
  { id: 'hold', section: 'appearance', title: 'sdlg.hold', desc: 'sdlg.hold.desc', anchor: row('row-tooltip-hold') },

  { id: 'toast', section: 'notifications', tab: 'general', title: 'sdlg.toast', desc: 'sdlg.toast.desc', anchor: row('row-toast') },
  { id: 'alert1', section: 'notifications', tab: 'alerts', title: 'news.alert.name', params: { n: 1 }, desc: 'sdlg.alert.desc', anchor: row('row-alert-0') },
  { id: 'alert2', section: 'notifications', tab: 'alerts', title: 'news.alert.name', params: { n: 2 }, desc: 'sdlg.alert.desc', anchor: row('row-alert-1') },
  { id: 'impact', section: 'notifications', tab: 'filter', title: 'sdlg.nf.impact', desc: 'sdlg.nf.impact.desc', anchor: row('row-news-impact') },
  { id: 'currencies', section: 'notifications', tab: 'filter', title: 'sdlg.nf.ccy', desc: 'sdlg.nf.ccy.desc', anchor: row('row-news-ccy') },
  { id: 'faActive', section: 'notifications', tab: 'formation', title: 'formation.alarm.menu', desc: 'sdlg.fa.active.desc', anchor: row('row-fa-active') },
  { id: 'faEvents', section: 'notifications', tab: 'formation', title: 'sdlg.fa.events', desc: 'sdlg.fa.events.desc', anchor: row('row-fa-events') },
  { id: 'faForms', section: 'notifications', tab: 'formation', title: 'formation.alarm.forms', desc: 'sdlg.fa.forms.desc', anchor: row('row-fa-forms') },
  { id: 'faChannels', section: 'notifications', tab: 'formation', title: 'formation.alarm.channels', desc: 'sdlg.fa.channels.desc', anchor: row('row-fa-channels') },
  { id: 'faProducts', section: 'notifications', tab: 'formation', title: 'sdlg.fa.products', desc: 'sdlg.fa.products.desc', anchor: row('row-fa-products') },
  { id: 'telegram', section: 'notifications', tab: 'telegram', title: 'sdlg.tg.title', desc: 'sdlg.tg.desc.unlinked', anchor: row('row-telegram') },
  { id: 'telegramStatus', section: 'notifications', tab: 'telegram', title: 'sdlg.tg.ready.title', desc: 'sdlg.tg.ready.desc', anchor: row('row-telegram-status'), conditional: true },
  { id: 'telegramGuests', section: 'notifications', tab: 'telegram', title: 'sdlg.tg.g.title', desc: 'sdlg.tg.g.desc', anchor: row('row-telegram-guests') },

  { id: 'chartTf', section: 'chart', title: 'sdlg.tf', desc: 'sdlg.tf.desc', anchor: row('row-chart-tf') },
  { id: 'chartColors', section: 'chart', title: 'sdlg.colors', desc: 'sdlg.colors.desc', anchor: row('row-chart-colors') },
  { id: 'oscillators', section: 'chart', title: 'sdlg.osc', desc: 'sdlg.osc.desc', anchor: row('row-chart-osc') },
  { id: 'chartPrefs', section: 'chart', title: 'sdlg.chartprefs', desc: 'sdlg.chartprefs.desc', anchor: row('row-chart-prefs') },

  { id: 'abcdDepth', section: 'formationRules', tab: 'abcd', title: 'sdlg.frules.abcd.title', anchor: rule('abcdDeepestC') },
  { id: 'abcdExtended', section: 'formationRules', tab: 'abcd', title: 'sdlg.frules.extended.title', anchor: rule('abcdExtended') },
  { id: 'abcdExtendEliminated', section: 'formationRules', tab: 'abcd', title: 'sdlg.frules.extended.elim.title', anchor: rule('abcdExtendEliminated') },
  { id: 'abcdPerfect', section: 'formationRules', tab: 'abcd', title: 'sdlg.frules.perfect.title', anchor: rule('abcdPerfect') },
  { id: 'gartley', section: 'formationRules', tab: 'gar', title: 'sdlg.frules.gar.title', anchor: rule('gartleyC') },
  { id: 'harmonicEntry', section: 'formationRules', tab: 'but', title: 'sdlg.frules.entry.title', anchor: rule('harmonicEntry') },
  { id: 'libM15', section: 'formationRules', tab: 'lib', title: 'sdlg.frules.lib.m15', anchor: rule('libM15') },
  { id: 'libH4', section: 'formationRules', tab: 'lib', title: 'sdlg.frules.lib.h4', anchor: rule('libM15NeedsH4') },
  { id: 'obo', section: 'formationRules', tab: 'obo', title: 'sdlg.frules.obo.obo', anchor: rule('oboM15') },
  { id: 'tdf', section: 'formationRules', tab: 'obo', title: 'sdlg.frules.obo.tdf', anchor: rule('tdfM15') },

  { id: 'matchRatio', section: 'entered', title: 'entered.settings.ratio', desc: 'entered.settings.ratio.hint', anchor: rule('enteredRatio') },

  { id: 'connStatus', section: 'connection', title: 'sdlg.conn.status', anchor: row('row-conn-status') },
  { id: 'connHost', section: 'connection', title: 'sdlg.conn.host', anchor: row('row-conn-host') },
  { id: 'connKey', section: 'connection', title: 'sdlg.conn.key', anchor: row('row-conn-key') },
  { id: 'connRole', section: 'connection', title: 'sdlg.conn.role', anchor: row('row-conn-role') },
  { id: 'connChange', section: 'connection', title: 'sdlg.conn.change', anchor: row('row-conn-change') },
  { id: 'accounts', section: 'accounts', title: 'sdlg.sec.accounts', desc: 'sdlg.sec.accounts.hint', anchor: row('row-accounts') },

  { id: 'robot', section: 'robot', title: 'sdlg.sec.robot', desc: 'sdlg.robot.text', anchor: row('settings-robot') },
  { id: 'users', section: 'users', title: 'sdlg.sec.users', desc: 'sdlg.users.text', anchor: row('settings-users') },

  { id: 'sysWorker', section: 'system', tab: 'status', title: 'sdlg.sys.worker', desc: 'sdlg.sys.worker.desc', anchor: row('sys-row-worker') },
  { id: 'sysBots', section: 'system', tab: 'status', title: 'sdlg.sys.bots', desc: 'sdlg.sys.bots.desc', anchor: row('sys-row-bots') },
  { id: 'sysLoop', section: 'system', tab: 'status', title: 'sdlg.sys.loop', desc: 'sdlg.sys.loop.desc', anchor: row('sys-row-loop') },
  { id: 'sysTunnel', section: 'system', tab: 'status', title: 'sdlg.sys.tunnel', desc: 'sdlg.sys.tunnel.desc', anchor: row('sys-row-tunnel') },
  { id: 'sysVpsVersion', section: 'system', tab: 'status', title: 'sdlg.sys.vpsver', desc: 'sdlg.sys.vpsver.desc', anchor: row('sys-row-vpsver') },
  { id: 'sysHost', section: 'system', tab: 'status', title: 'sdlg.sys.host', desc: 'sdlg.sys.host.desc', anchor: row('sys-row-host') },
  { id: 'sysMt5', section: 'system', tab: 'status', title: 'sdlg.sys.mt5', desc: 'sdlg.sys.mt5.desc', anchor: row('sys-row-mt5') },
  { id: 'sysLoops', section: 'system', tab: 'status', title: 'sdlg.sys.loops', desc: 'sdlg.sys.loops.desc', anchor: row('sys-row-loops') },
  { id: 'sysHeal', section: 'system', tab: 'status', title: 'sdlg.sys.heal', desc: 'sdlg.sys.heal.desc', anchor: row('sys-row-heal') },
  { id: 'sysAutostart', section: 'system', tab: 'status', title: 'sdlg.sys.autostart', desc: 'sdlg.sys.autostart.desc', anchor: row('sys-row-autostart') },
  { id: 'sysElevated', section: 'system', tab: 'status', title: 'sdlg.sys.elevated', desc: 'sdlg.sys.elevated.desc', anchor: row('sys-row-elevated') },
  { id: 'sysDev', section: 'system', tab: 'status', title: 'sdlg.sys.dev', desc: 'sdlg.sys.dev.desc', anchor: row('sys-row-dev'), conditional: true },
  { id: 'sysVersion', section: 'system', tab: 'update', title: 'sdlg.sys.version', desc: 'sdlg.sys.version.desc', anchor: row('sys-row-version') },
  { id: 'sysAutoUpdate', section: 'system', tab: 'update', title: 'sdlg.sys.autoupdate', desc: 'sdlg.sys.autoupdate.desc', anchor: row('sys-row-autoupdate') },
  { id: 'sysApply', section: 'system', tab: 'update', title: 'sdlg.sys.apply', desc: 'sdlg.sys.apply.desc', anchor: row('sys-row-apply') },
  { id: 'sysSshUpdate', section: 'system', tab: 'update', title: 'sdlg.sys.sshupdate', desc: 'sdlg.sys.sshupdate.desc', anchor: row('sys-row-update-ssh') },
  { id: 'sysRestartWorker', section: 'system', tab: 'restart', title: 'sdlg.sys.rs.worker', desc: 'sdlg.sys.rs.worker.desc', anchor: row('sys-row-rs-worker') },
  { id: 'sysRestartTunnel', section: 'system', tab: 'restart', title: 'sdlg.sys.rs.tunnel', desc: 'sdlg.sys.rs.tunnel.desc', anchor: row('sys-row-rs-tunnel') },
  { id: 'sysReboot', section: 'system', tab: 'restart', title: 'sdlg.sys.rs.reboot', desc: 'sdlg.sys.rs.reboot.desc', anchor: row('sys-row-rs-reboot') },
  { id: 'sysLogs', section: 'system', tab: 'logs', title: 'sdlg.tab.logs', anchor: row('settings-sys-logs') },
];
