import account from './account';
import accountsSection from './accountsSection';
import analysis from './analysis';
import backtest from './backtest';
import btFormation from './btFormation';
import bot from './bot';
import chart from './chart';
import common from './common';
import connection from './connection';
import csvimport from './csvimport';
import dashboard from './dashboard';
import errors from './errors';
import formation from './formation';
import hints from './hints';
import lineStyle from './lineStyle';
import entryLine from './entryLine';
import formationLines from './formationLines';
import indicatorDialog from './indicatorDialog';
import livecompare from './livecompare';
import logs from './logs';
import media from './media';
import news from './news';
import settings from './settings';
import spread from './spread';
import ui from './ui';
import users from './users';
import vps from './vps';
import zone from './zone';
import workspace from './workspace';
import toolbar from './toolbar';
import trendLine from './trendLine';
import fibDialog from './fibDialog';
import floatingBar from './floatingBar';
import tools from './tools';
import settingsDialog from './settingsDialog';
import settingsSearch from './settingsSearch';
import formationRules from './formationRules';
import formationRulesHelp from './formationRulesHelp';
import formationStrip from './formationStrip';
import phoneFrame from './phoneFrame';
import entered from './entered';

// Yeni bölüm: dosyayı ekle, buraya import et ve aşağıdaki listeye koy.
const areas = [common, dashboard, bot, settings, logs, errors, account, accountsSection, zone, ui, chart, analysis, backtest, btFormation, livecompare, csvimport, vps, connection, users, spread, formation, workspace, toolbar, hints, news, lineStyle, entryLine, formationLines, trendLine, fibDialog, floatingBar, indicatorDialog, tools, media, settingsDialog, settingsSearch, formationRules, formationRulesHelp, formationStrip, entered, phoneFrame] as const;

type Union2Intersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;

export const tr = Object.assign({}, ...areas.map((a) => a.tr)) as Union2Intersection<(typeof areas)[number]['tr']>;
export const en = Object.assign({}, ...areas.map((a) => a.en)) as Record<keyof typeof tr, string>;
export const de = Object.assign({}, ...areas.map((a) => a.de)) as Record<keyof typeof tr, string>;

type StoredKey = keyof typeof tr;
// Çoğul anahtarlar `<anahtar>_one` / `<anahtar>_other` olarak saklanır; çağrıda temel anahtar + { count } verilir
type PluralBase<K> = K extends `${infer B}_one` ? B : never;

export type MessageKey = StoredKey | PluralBase<StoredKey>;
