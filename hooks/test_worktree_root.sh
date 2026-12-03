#!/usr/bin/env bash
# Test: pre-push prüft den Baum des pushenden Worktrees, nicht den Haupt-Checkout (1203-A1.2).
# Baut ein Wegwerf-Repository mit Worktree; tsc/eslint sind Attrappen (tsc scheitert, wenn bad.ts da ist).
#   hooks/test_worktree_root.sh      Exit 0 = alle Fälle grün
set -uo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"
OUT="$(mktemp)"
trap 'git -C "$T/main" worktree prune 2>/dev/null; rm -rf "$T" "$OUT"' EXIT
FAILS=0
ZERO=0000000000000000000000000000000000000000

stub_modules() {  # $1 = frontend_nextjs-Ordner
  mkdir -p "$1/node_modules/.bin"
  printf '{"name":"x"}\n' > "$1/package.json"
  printf '#!/bin/sh\n[ -f bad.ts ] && { echo "bad.ts: Typfehler" >&2; exit 1; }\nexit 0\n' > "$1/node_modules/.bin/tsc"
  printf '#!/bin/sh\nexit 0\n' > "$1/node_modules/.bin/eslint"
  chmod +x "$1/node_modules/.bin/tsc" "$1/node_modules/.bin/eslint"
}
push_check() {  # $1 = Worktree; Exit-Code von pre-push (Hook aus dem Haupt-Checkout, cwd = Worktree)
  local sha; sha="$(git -C "$1" rev-parse HEAD)"
  (cd "$1" && echo "refs/heads/work $sha refs/heads/work $ZERO" | "$T/main/hooks/pre-push" >"$OUT" 2>&1)
  echo $?
}
expect() {  # $1 = Name, $2 = erwartet, $3 = erhalten
  if [ "$2" = "$3" ]; then echo "  ✓ $1"; else echo "  ✗ $1 (erwartet $2, erhalten $3)"; sed 's/^/      /' "$OUT"; FAILS=$((FAILS + 1)); fi
}

mkdir -p "$T/main"
cp -R "$SRC/hooks" "$T/main/hooks"
rm -f "$T/main/hooks/test_worktree_root.sh"
git -C "$T/main" init -q -b main && git -C "$T/main" config user.email t@t && git -C "$T/main" config user.name t
git -C "$T/main" config core.hooksPath "$T/main/hooks"
mkdir -p "$T/main/frontend_nextjs"
echo "export const a = 1;" > "$T/main/frontend_nextjs/a.ts"
git -C "$T/main" add -A && git -C "$T/main" commit -q --no-verify -m init
stub_modules "$T/main/frontend_nextjs"

# Fall 1: Fehler im Worktree, Haupt-Checkout sauber -> pre-push muss scheitern
git -C "$T/main" worktree add -q -b bad "$T/wt-bad"
stub_modules "$T/wt-bad/frontend_nextjs"
echo "const x: number = 'a';" > "$T/wt-bad/frontend_nextjs/bad.ts"
git -C "$T/wt-bad" add -A && git -C "$T/wt-bad" commit -q --no-verify -m bad
expect "Fehler im Worktree wird gefunden" 1 "$(push_check "$T/wt-bad")"

# Fall 2: sauberer Worktree, fremder Fehler im Haupt-Checkout -> pre-push muss durchgehen
git -C "$T/main" worktree add -q -b clean "$T/wt-clean"
stub_modules "$T/wt-clean/frontend_nextjs"
echo "export const b = 2;" > "$T/wt-clean/frontend_nextjs/b.ts"
git -C "$T/wt-clean" add -A && git -C "$T/wt-clean" commit -q --no-verify -m clean
echo "broken" > "$T/main/frontend_nextjs/bad.ts"   # nicht committet, wie validator.ts
expect "Fremder Fehler im Haupt-Checkout stoppt den Push nicht" 0 "$(push_check "$T/wt-clean")"

# Fall 3: Worktree ohne node_modules -> Warnung, kein Rückgriff auf node_modules des Haupt-Checkouts
git -C "$T/main" worktree add -q -b nomod "$T/wt-nomod"
echo "export const c = 3;" > "$T/wt-nomod/frontend_nextjs/c.ts"
git -C "$T/wt-nomod" add -A && git -C "$T/wt-nomod" commit -q --no-verify -m nomod
expect "Ohne node_modules im Worktree: Exit 0" 0 "$(push_check "$T/wt-nomod")"
if grep -q 'node_modules yok' "$OUT"; then echo "  ✓ Warnung 'node_modules yok'"; else echo "  ✗ Warnung fehlt"; sed 's/^/      /' "$OUT"; FAILS=$((FAILS + 1)); fi

[ "$FAILS" -eq 0 ] && echo "✓ alle Fälle grün" || echo "✗ $FAILS Fall/Fälle rot"
exit "$FAILS"
