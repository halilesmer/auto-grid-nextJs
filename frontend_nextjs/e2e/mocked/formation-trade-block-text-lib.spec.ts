/**
 * Text der Statuszeile ohne Handel (`TradeBlock`): welcher Schlüssel für den Untertitel und den Hinweis gilt. Eine Sperre durch eine Regel (`veto`, 1216-A14.1.2, 2618-10)
 * nennt die Regel, wartend wie nach geschlossenem Fenster (Ziel oder Stop vor der Umkehrkerze); sie fällt nie auf den CRV-Text.
 * FRM-39
 */
import { expect, test } from '@playwright/test';
import { blockedKeys } from '../../src/lib/formation/tradeBlockText';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-39' }, fn);

frm('veto wartend: Untertitel ist die Regel, Hinweis der Veto-Hinweis', () => {
  expect(blockedKeys({ by: 'veto', rule: '2618-10', wait: true })).toEqual({ sub: 'rule', hint: 'formation.trade.status.wait.veto.hint' });
});

frm('veto, Fenster geschlossen (kein wait): Untertitel ist die Regel, eigener Hinweis, nicht der CRV-Text', () => {
  expect(blockedKeys({ by: 'veto', rule: '2618-10', endIdx: 41 })).toEqual({ sub: 'rule', hint: 'formation.trade.status.none.veto.hint' });
});

frm('Spread und kein Risiko wartend (1216-A14.2 = B): eigener Untertitel und Hinweis; nach geschlossenem Fenster wie vorher', () => {
  expect(blockedKeys({ by: 'spread', wait: true })).toEqual({ sub: 'formation.trade.status.wait.sub.spread', hint: 'formation.trade.status.wait.spread.hint' });
  expect(blockedKeys({ by: 'noRisk', wait: true })).toEqual({ sub: 'formation.trade.status.wait.sub.noRisk', hint: 'formation.trade.status.wait.noRisk.hint' });
});

frm('die übrigen Gründe bleiben wie vorher', () => {
  expect(blockedKeys({ by: 'crv', wait: true })).toEqual({ sub: 'formation.trade.status.wait.sub', hint: 'formation.trade.status.wait.hint' });
  expect(blockedKeys({ by: 'crv', endIdx: 4 })).toEqual({ sub: 'formation.trade.status.none.crv', hint: 'formation.trade.status.none.hint' });
  expect(blockedKeys({ by: 'spread', endIdx: 4 })).toEqual({ sub: 'formation.trade.status.none.spread', hint: 'formation.trade.status.none.hint' });
  expect(blockedKeys({ by: 'invalid', rule: 'X-1', endIdx: 4 })).toEqual({ sub: 'invalid', hint: 'formation.trade.status.none.hint' });
});
