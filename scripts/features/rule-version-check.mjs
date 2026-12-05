#!/usr/bin/env node
// Regelversions-Prüfung (SYS-19, 1202-A3.6.3): Ändert ein Push Dateien, die die Erkennung einer Formation beeinflussen
// (RULE_FILES in frontend_nextjs/src/lib/formation/ruleVersion.ts), muss RULE_VERSION dieser Formation höher sein als auf der Basis.
//
//   node scripts/features/rule-version-check.mjs [--base origin/main] [--head HEAD]
//
// Exit 0: in Ordnung. Exit 1: Version fehlt (Formation und Datei stehen auf stderr). Exit 2: Prüfung selbst nicht möglich.
// Entscheidung (1206-A2.1): Die Golden-Datei je Formation (frontend_nextjs/e2e/fixtures/formation-form-golden.json: Treffer und Aufzeichnung jeder
// Formation je Fixture und Zeitpunkt) sagt, ob sich die Ausgabe der Formation geändert hat. Geändert → Version höher; gleich → keine Version nötig (Hinweis
// auf stdout). Verglichen werden nur Schlüssel, die es auf beiden Seiten gibt, und nicht die Schlüssel eines Fixtures, dessen Datei der Push selbst ändert.
// Rückfall, solange die Basis die Datei je Formation noch nicht hat: Zeile "Rule-Version: unchanged <FORM> — <Grund>" in einer Commit-Nachricht und die
// Hashes mit dem Präfix der Formation in formation-scan-golden.json sind unverändert. Die Zeile bleibt erlaubt, hebt aber eine geänderte Formations-Golden nicht auf.
import { execFileSync } from 'node:child_process';

const VERSION_FILE = 'frontend_nextjs/src/lib/formation/ruleVersion.ts';
const GOLDEN_FILE = 'frontend_nextjs/e2e/fixtures/formation-scan-golden.json';
const FORM_GOLDEN_FILE = 'frontend_nextjs/e2e/fixtures/formation-form-golden.json';
const FIXTURE_DIR = 'frontend_nextjs/e2e/fixtures/formation/';
// Golden-Schlüssel (Präfix vor dem ersten - @ :) je Formation; weitere Präfixe: gemeinsame Regeln (betreffen alle) oder nicht im Scan (ignoriert)
const GOLDEN_PREFIX = { abcd: 'ABCD', gar: 'GAR', bat: 'BAT', but: 'BUT', crb: 'CRB', cyp: 'CYP', cdt: 'CDT', lib: 'LIB', obo: 'OBO', tdf: 'TDF', f2618: '2618' };
const GOLDEN_IGNORED = new Set(['enc', 'kei', 't618']);

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = opt('--base', 'origin/main');
const HEAD = opt('--head', 'HEAD');

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const gitOrNull = (...a) => {
  try {
    // stderr still: eine fehlende Datei auf einer Seite ist hier ein erwarteter Fall
    return execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
};
const fail2 = (msg) => {
  console.error(`rule-version-check: ${msg}`);
  process.exit(2);
};

function parseTable(text, name) {
  const m = text.match(new RegExp(`export const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  return m ? m[1] : null;
}
function parseVersions(text) {
  const body = parseTable(text, 'RULE_VERSION');
  if (body === null) return null;
  const out = {};
  for (const m of body.matchAll(/^\s*'?(\w+)'?\s*:\s*(\d+)\s*,/gm)) out[m[1]] = Number(m[2]);
  return out;
}
function parseFiles(text) {
  const body = parseTable(text, 'RULE_FILES');
  if (body === null) return null;
  const out = {};
  for (const m of body.matchAll(/^\s*'?(\w+)'?\s*:\s*\[([^\]]*)\]/gm)) out[m[1]] = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  return out;
}

const mergeBase = (gitOrNull('merge-base', BASE, HEAD) ?? '').trim();
if (!mergeBase) fail2(`kein gemeinsamer Vorfahre von ${BASE} und ${HEAD} (fetch fehlt?)`);

const changed = git('diff', '--name-only', mergeBase, HEAD).split('\n').filter(Boolean);
if (changed.length === 0) process.exit(0);

const headText = gitOrNull('show', `${HEAD}:${VERSION_FILE}`);
if (headText === null) fail2(`${VERSION_FILE} fehlt in ${HEAD}`);
const headVersions = parseVersions(headText);
const files = parseFiles(headText);
if (!headVersions || !files) fail2(`${VERSION_FILE}: RULE_VERSION oder RULE_FILES nicht lesbar`);

const affected = {};
for (const [form, list] of Object.entries(files)) {
  const hit = changed.filter((f) => list.includes(f));
  if (hit.length > 0) affected[form] = hit;
}
if (Object.keys(affected).length === 0) process.exit(0);

const baseText = gitOrNull('show', `${BASE}:${VERSION_FILE}`);
const baseVersions = baseText === null ? {} : parseVersions(baseText) ?? {};

// Escape-Zeilen im Bereich
const messages = git('log', '--format=%B', `${mergeBase}..${HEAD}`);
const escapes = new Map();
for (const m of messages.matchAll(/^Rule-Version:\s*unchanged\s+(\S+)\s+[—–-]+\s*(\S.*)$/gm)) escapes.set(m[1], m[2].trim());

function goldenChangedFor(form) {
  const read = (ref) => {
    const t = gitOrNull('show', `${ref}:${GOLDEN_FILE}`);
    return t === null ? {} : JSON.parse(t);
  };
  const before = read(mergeBase);
  const after = read(HEAD);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] === after[key]) continue;
    if (key.startsWith('__')) continue;
    const prefix = key.replace(/^walk:/, '').split(/[-@:]/)[0].toLowerCase();
    if (GOLDEN_IGNORED.has(prefix)) continue;
    const owner = GOLDEN_PREFIX[prefix];
    if (owner === undefined || owner === form) return key; // gemeinsamer Präfix (sig, frz, trd, fib, page …) betrifft alle
  }
  return null;
}

// Golden je Formation (1206-A2.1): { "<Schlüssel>": { "<FORM>": "<Hash>" } }; null, wenn eine Seite sie nicht hat
function readFormGolden(ref) {
  const t = gitOrNull('show', `${ref}:${FORM_GOLDEN_FILE}`);
  if (t === null) return null;
  try {
    return JSON.parse(t);
  } catch {
    fail2(`${FORM_GOLDEN_FILE} in ${ref} ist kein JSON`);
  }
}
const formBefore = readFormGolden(mergeBase);
const formAfter = readFormGolden(HEAD);
const useFormGolden = formBefore !== null && formAfter !== null;
// Fixtures, deren Daten der Push ändert: ihre Schlüssel sagen nichts über den Code
const changedFixtures = new Set(changed.filter((f) => f.startsWith(FIXTURE_DIR) && f.endsWith('.json')).map((f) => f.slice(FIXTURE_DIR.length, -'.json'.length)));
const fixtureOf = (key) => key.replace(/^(walk:|page:|rec:)/, '').split('@')[0];

/** Erster Schlüssel, dessen Hash der Formation sich geändert hat; null, wenn alle gleich sind */
function formGoldenChangedFor(form) {
  for (const key of Object.keys(formAfter)) {
    const before = formBefore[key]?.[form];
    const after = formAfter[key]?.[form];
    if (before === undefined || after === undefined || before === after) continue;
    if (changedFixtures.has(fixtureOf(key))) continue;
    return key;
  }
  return null;
}

const problems = [];
const notes = [];
for (const [form, hit] of Object.entries(affected)) {
  const now = headVersions[form];
  const before = baseVersions[form] ?? 0;
  if (now > before) continue;
  if (useFormGolden) {
    const key = formGoldenChangedFor(form);
    if (key === null) {
      notes.push(form);
      continue;
    }
    problems.push({ form, hit, reason: `Ausgabe geändert (${FORM_GOLDEN_FILE}: ${key}), RULE_VERSION.${form} ist ${now}, auf ${BASE} ${before}` });
    continue;
  }
  if (escapes.has(form)) {
    const key = goldenChangedFor(form);
    if (key === null) continue;
    problems.push({ form, hit, reason: `Ausnahme „Rule-Version: unchanged ${form}“ gilt nicht: Golden-Hash geändert (${key})` });
    continue;
  }
  problems.push({ form, hit, reason: `RULE_VERSION.${form} ist ${now}, auf ${BASE} ${before}` });
}

if (notes.length > 0) {
  console.log(`rule-version-check: Erkennungsdateien von ${notes.join(', ')} geändert, Golden je Formation gleich → keine neue Regelversion nötig.`);
  console.log('  Ändert sich das Verhalten in einem Fall ohne Fixture, erhöhe die Version trotzdem (hooks/RULES.md §4.20).');
}
if (problems.length === 0) process.exit(0);
console.error('rule-version-check: Erkennungsdateien geändert, Regelversion nicht erhöht (SYS-19):');
for (const p of problems) {
  console.error(`  ${p.form}: ${p.reason}`);
  for (const f of p.hit.slice(0, 5)) console.error(`    ${f}`);
  if (p.hit.length > 5) console.error(`    … und ${p.hit.length - 5} weitere`);
}
console.error(`Erhöhe RULE_VERSION der Formation in ${VERSION_FILE}.`);
if (useFormGolden) console.error(`Die Golden je Formation (${FORM_GOLDEN_FILE}) zeigt eine geänderte Ausgabe; eine Zeile "Rule-Version: unchanged" hebt das nicht auf.`);
else console.error('Ändert die Änderung das Verhalten nicht (Kommentar, Umbenennung), schreibe in die Commit-Nachricht: "Rule-Version: unchanged <FORM> — <Grund>" (Golden-Hashes müssen gleich bleiben).');
process.exit(1);
