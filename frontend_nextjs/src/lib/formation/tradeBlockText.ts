import type { TradeBlock } from './types';

/**
 * Welche Texte die Statuszeile ohne Handel zeigt (`FormationTrade`): `sub` ist ein i18n-Schlüssel, oder `'rule'` (der Name der Regel in `TradeBlock.rule`) und `'invalid'` (Text mit
 * dieser Regel). Eine Sperre durch eine Regel (`veto`, 1216-A14.1.2) nennt die Regel, wartend und nach geschlossenem Fenster; sie fällt nie auf den CRV-Text.
 */
export function blockedKeys(b: TradeBlock): { sub: string; hint: string } {
  if (b.by === 'veto') return { sub: 'rule', hint: b.wait ? 'formation.trade.status.wait.veto.hint' : 'formation.trade.status.none.veto.hint' };
  if (b.wait && (b.by === 'spread' || b.by === 'noRisk')) return { sub: `formation.trade.status.wait.sub.${b.by}`, hint: `formation.trade.status.wait.${b.by}.hint` };
  const hint = b.wait ? 'formation.trade.status.wait.hint' : 'formation.trade.status.none.hint';
  if (b.wait) return { sub: 'formation.trade.status.wait.sub', hint };
  if (b.by === 'spread') return { sub: 'formation.trade.status.none.spread', hint };
  if (b.by === 'invalid') return { sub: 'invalid', hint };
  return { sub: 'formation.trade.status.none.crv', hint };
}
