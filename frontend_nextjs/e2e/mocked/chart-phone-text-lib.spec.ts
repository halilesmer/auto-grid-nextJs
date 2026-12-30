/**
 * UI-39 (1224-A46.5): Auf dem Telefon spricht /chart von Tippen statt von Klicken. `messages/phoneText.ts` enthält die Fassung für den Finger;
 * dieser Test hält sie vollständig: gleiche Schlüssel in jeder Sprache, gleiche Platzhalter, kein „tıkla“ / „click“ / „Klick“ und keine
 * neue Klick-Beschreibung ohne Entscheidung (Telefon-Fassung oder Eintrag in `NOT_ON_PHONE_CHART`).
 */
import { expect, test } from '@playwright/test';
import { de, en, tr } from '../../src/i18n/messages';
import { PHONE_TEXT } from '../../src/i18n/messages/phoneText';
import { translate } from '../../src/i18n/translate';

const TAG = { tag: '@UI-39' };
const NORMAL = { tr, en, de } as unknown as Record<'tr' | 'en' | 'de', Record<string, string>>;
const LANGS = ['tr', 'en', 'de'] as const;
const MOUSE = { tr: /tıkla|(?<!\p{L})tık(?!\p{L})|fareyle/iu, en: /click|with the mouse/i, de: /klick|mit der maus/i };
const params = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join(',');

/** Texte, die auf /chart im Telefon nicht erscheinen: andere Seiten, Fenster, die dort Blätter ohne Griff sind (`FloatingWindow`), Griffe der Werkzeugleisten */
const NOT_ON_PHONE_CHART = /^(btf\.|zone\.|vps\.|media\.|logs\.|sdlg\.delay\.desc|cw\.tbHandle\.hint$|ui\.window\.move\.hint$|ui\.menu\.move\.hint$|formation\.alarm\.move\.hint$)/;

test('Telefon-Texte: jede Sprache hat dieselben Schlüssel und Platzhalter wie der normale Text und nennt keine Maus', TAG, () => {
  const keys = Object.keys(PHONE_TEXT.tr).sort();
  for (const lang of LANGS) {
    const own = PHONE_TEXT[lang] as Record<string, string>;
    expect(Object.keys(own).sort(), lang).toEqual(keys);
    for (const k of keys) {
      expect(NORMAL[lang][k], `${lang} ${k} gibt es nicht mehr`).toBeDefined();
      expect(params(own[k]), `${lang} ${k}`).toBe(params(NORMAL[lang][k]));
      expect(own[k], `${lang} ${k}`).not.toMatch(MOUSE[lang]);
    }
  }
});

test('Jeder Text mit Klick hat eine Telefon-Fassung oder steht nicht auf der Chart-Seite', TAG, () => {
  for (const lang of LANGS) {
    const missing = Object.keys(NORMAL[lang]).filter((k) => MOUSE[lang].test(NORMAL[lang][k]) && !(k in PHONE_TEXT[lang]) && !NOT_ON_PHONE_CHART.test(k));
    expect(missing, lang).toEqual([]);
  }
});

test('translate nimmt die Telefon-Fassung nur mit der Telefon-Anordnung', TAG, () => {
  expect(translate('tr', 'formation.fav.empty')).toBe(NORMAL.tr['formation.fav.empty']);
  expect(translate('tr', 'formation.fav.empty', undefined, true)).toBe(PHONE_TEXT.tr['formation.fav.empty']);
  expect(translate('de', 'formation.fav.all.stop.hint', { done: 1, total: 4 }, true)).toContain('1/4');
  // ein Text ohne eigene Fassung bleibt
  expect(translate('en', 'ui.close', undefined, true)).toBe(NORMAL.en['ui.close']);
});
