/**
 * SYS-24: Tests ohne Browser sehen auf jedem Node dieselben Web-Globals wie in CI (Node 22). Ohne die Anpassung in playwright.config.ts gibt es ab
 * Node 25 `localStorage`: ein Test war auf dem Mac grün und in CI rot (PR 941).
 */
import { expect, test } from '@playwright/test';
import { GLOBALS_NOT_IN_NODE_22, removeNewerNodeGlobals } from '../fixtures/node-globals';

/** Beim Laden der Testdatei gelesen: genau dann werden auch die Module der App geladen, die `localStorage` suchen */
const atLoad = GLOBALS_NOT_IN_NODE_22.filter((name) => name in globalThis);

test('Beim Laden einer Testdatei fehlt jedes Web-Global, das Node 22 nicht hat', { tag: '@SYS-24' }, () => {
  // Eine frühere Datei im selben Prozess darf einen eigenen Speicher einsetzen (chart-rsi-review-lib): der ist eine einfache Eigenschaft, der von Node ein Getter
  const fromNode = atLoad.filter((name) => { const own = Object.getOwnPropertyDescriptor(globalThis, name); return own?.get !== undefined || name === 'Storage'; });
  expect(fromNode).toEqual([]);
});

test('Entfernt vorhandene Globals, ohne sie zu lesen, und lässt andere stehen', { tag: '@SYS-24' }, () => {
  let reads = 0;
  const target = Object.defineProperties({}, {
    localStorage: { configurable: true, get: () => { reads += 1; return {}; } },
    fetch: { configurable: true, value: 1 },
  });
  removeNewerNodeGlobals(target);
  expect(Object.getOwnPropertyNames(target)).toEqual(['fetch']);
  expect(reads).toBe(0);
});
