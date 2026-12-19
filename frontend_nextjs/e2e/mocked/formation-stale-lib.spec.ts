/**
 * Eski sonuç ohne Uhrenfehler (1219-A3.1): `tfState` misst das Alter der letzten Kerze zum Suchzeitpunkt nur mit Zeitspannen
 * (`nowSec - (Date.now() - savedAt)`), darum hebt sich der Makler-Versatz auf. Hier mit Versatz +2 h.
 * FRM-48 Formationssuche von Hand
 */
import { expect, test } from '@playwright/test';
import { tfState } from '../../src/lib/formation/manualScan';

const frm = (name: string, fn: () => void) => test(name, { tag: '@FRM-48' }, fn);
const OFFSET = 2 * 3600;
const utc = (iso: string) => Date.parse(iso);
/** Broker seconds of a UTC instant (offset +2 h) */
const broker = (ms: number) => ms / 1000 + OFFSET;

/** Runs `fn` with the tab clock at `ms` */
function atClock<T>(ms: number, fn: () => T): T {
  const real = Date.now;
  Date.now = () => ms;
  try { return fn(); } finally { Date.now = real; }
}
/** Mark of a search at `searchMs` whose last M15 candle opened `lastBarAgeSec` earlier (live candle: `at` = its open time) */
const mark = (searchMs: number, lastBarAgeSec: number) => ({ status: 'done' as const, at: broker(searchMs) - lastBarAgeSec, savedAt: searchMs });

frm('Wochentag, Versatz +2 h: M15 nach 20 Minuten eski, H4 nicht', () => {
  const t0 = utc('2026-12-16T10:05:00Z');
  const m = mark(t0, 300);
  const later = t0 + 20 * 60_000;
  expect(atClock(later, () => tfState(m, 'M15', broker(later), true))).toBe('stale');
  expect(atClock(later, () => tfState(m, 'H4', broker(later), true))).toBe('done');
  expect(atClock(t0, () => tfState(m, 'M15', broker(t0), true))).toBe('done');
});

frm('Freitag 21:30 UTC, Versatz +2 h: Markt offen, nach der nächsten Kerze eski', () => {
  const t0 = utc('2026-12-18T21:30:00Z');
  const m = mark(t0, 120);
  const later = t0 + 20 * 60_000;
  expect(atClock(later, () => tfState(m, 'M15', broker(later), true))).toBe('stale');
});

frm('Suche am Samstag (letzte Kerze von Freitag): bleibt aktuell, auch Stunden später und für alle Zeiteinheiten', () => {
  const t0 = utc('2026-12-19T11:16:00Z');
  const m = mark(t0, 13 * 3600);
  const later = t0 + 6 * 3600_000;
  for (const tf of ['M15', 'H1', 'H4', 'D1'] as const) {
    expect(atClock(t0, () => tfState(m, tf, broker(t0), true))).toBe('done');
    expect(atClock(later, () => tfState(m, tf, broker(later), true))).toBe('done');
  }
});

frm('Ohne savedAt (keine Daten) zählt nur die Uhr', () => {
  const t0 = utc('2026-12-19T11:16:00Z');
  expect(tfState({ status: 'done', at: broker(t0) - 13 * 3600 }, 'H4', broker(t0), true)).toBe('stale');
});

frm('Samstag gesucht, Montag: mit Kerzendaten eski erst, wenn eine Kerze einer späteren Periode da ist', () => {
  const t0 = utc('2026-12-19T11:16:00Z');
  const m = mark(t0, 13 * 3600);
  const mon = utc('2026-12-21T10:05:00Z');
  const friBar = m.at; // newest known candle is still the one of Friday
  const monBar = broker(utc('2026-12-21T09:45:00Z'));
  expect(atClock(mon, () => tfState(m, 'H4', broker(mon), true, friBar))).toBe('done');
  expect(atClock(mon, () => tfState(m, 'H4', broker(mon), true, monBar))).toBe('stale');
  // D1: the Monday candle is a later period, too (broker day change)
  expect(atClock(mon, () => tfState(m, 'D1', broker(mon), true, monBar))).toBe('stale');
});

frm('Samstag gesucht, Montag, ohne Kerzendaten (Seitenleiste): Wochentag Mo–Fr gilt als offen, Sa/So nicht', () => {
  const t0 = utc('2026-12-19T11:16:00Z');
  const m = mark(t0, 13 * 3600);
  const mon = utc('2026-12-21T10:05:00Z');
  const sun = utc('2026-12-20T20:00:00Z');
  expect(atClock(mon, () => tfState(m, 'H4', broker(mon), true))).toBe('stale');
  expect(atClock(sun, () => tfState(m, 'H4', broker(sun), true))).toBe('done');
});
