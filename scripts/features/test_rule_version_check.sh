#!/usr/bin/env bash
# Test für scripts/features/rule-version-check.mjs (SYS-19): baut ein Wegwerf-Repository und prüft die Ausgänge.
#   scripts/features/test_rule_version_check.sh      Exit 0 = alle Fälle grün
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT/scripts/features/rule-version-check.mjs"
T="$(mktemp -d)"
OUT="$(mktemp)"
trap 'rm -rf "$T" "$OUT"' EXIT
FAILS=0
ALGO=frontend_nextjs/src/lib/formation/garChecks.ts      # in RULE_FILES von GAR und BAT (Testdatei unten)
OTHER=frontend_nextjs/src/lib/formation/cdtChecks.ts     # nur CDT
VER=frontend_nextjs/src/lib/formation/ruleVersion.ts
GOLD=frontend_nextjs/e2e/fixtures/formation-scan-golden.json

write_version() {  # $1 = GAR-Version, $2 = BAT-Version
  cat > "$T/$VER" <<TS
export const RULE_VERSION: Record<ScanFormation, number> = {
  GAR: $1,
  BAT: $2,
  CDT: 1,
};

export const RULE_FILES: Record<ScanFormation, string[]> = {
  GAR: [
    '$ALGO',
  ],
  BAT: [
    '$ALGO',
  ],
  CDT: [
    '$OTHER',
  ],
};
TS
}
write_golden() {  # $1 = Hash für gar-x
  printf '{\n "__keyBuildsMax": 1,\n "gar-x@1": "%s",\n "bat-x@1": "bbbb"\n}\n' "$1" > "$T/$GOLD"
}
commit() { git -C "$T" add -A && git -C "$T" commit -q -m "$1"; }
run() { (cd "$T" && node "$SCRIPT" --base main --head HEAD >"$OUT" 2>&1); echo $?; }
expect() {  # $1 = Name, $2 = erwartet, $3 = erhalten
  if [ "$2" = "$3" ]; then echo "  ✓ $1"; else echo "  ✗ $1 (erwartet $2, erhalten $3)"; sed 's/^/      /' "$OUT"; FAILS=$((FAILS + 1)); fi
}
fresh() {  # neuer Branch von main
  git -C "$T" checkout -q main && git -C "$T" branch -q -D work 2>/dev/null; git -C "$T" checkout -q -b work
}

mkdir -p "$T/$(dirname "$ALGO")" "$T/$(dirname "$GOLD")"
git -C "$T" init -q -b main && git -C "$T" config user.email t@t && git -C "$T" config user.name t
echo "// v1" > "$T/$ALGO"; echo "// v1" > "$T/$OTHER"
write_version 1 1; write_golden aaaa; commit base

echo "rule-version-check:"
fresh; echo "// geändert" >> "$T/$ALGO"; commit "fix"
expect "Datei geändert, Version gleich → 1" 1 "$(run)"
grep -q "GAR" "$OUT" && grep -q "BAT" "$OUT" && grep -q "$ALGO" "$OUT" || { echo "  ✗ Meldung nennt Formation und Datei nicht"; FAILS=$((FAILS + 1)); }

write_version 2 1; commit "bump GAR nur"
expect "nur GAR erhöht, BAT (gleiche Datei) nicht → 1" 1 "$(run)"

write_version 2 2; commit "bump beide"
expect "Version erhöht → 0" 0 "$(run)"

fresh; echo "// anderes" >> "$T/$OTHER"; commit "cdt"
expect "Datei einer anderen Formation, Version gleich → 1" 1 "$(run)"
fresh; echo "// x" > "$T/readme.txt"; commit "unrelated"
expect "Datei ohne Bezug zu einer Liste → 0" 0 "$(run)"

fresh; write_version 1 1; echo "// nur Kommentar" >> "$T/$ALGO"
commit "refactor: Kommentar

Rule-Version: unchanged GAR — nur Kommentar
Rule-Version: unchanged BAT — nur Kommentar"
expect "Ausnahmezeile, Golden unverändert → 0" 0 "$(run)"

fresh; echo "// x" >> "$T/$ALGO"; write_golden cccc
commit "refactor

Rule-Version: unchanged GAR — behauptet ohne Wirkung
Rule-Version: unchanged BAT — behauptet ohne Wirkung"
expect "Ausnahmezeile, Golden von GAR geändert → 1" 1 "$(run)"

fresh; echo "// x" >> "$T/$ALGO"; write_golden aaaa; printf '{\n "__keyBuildsMax": 1,\n "gar-x@1": "aaaa",\n "bat-x@1": "dddd"\n}\n' > "$T/$GOLD"
commit "refactor

Rule-Version: unchanged GAR — nur Kommentar"
expect "Ausnahme nur für GAR, BAT ohne Ausnahme und Version → 1" 1 "$(run)"

fresh; write_version 1 1; sed -i.bak 's/GAR: 1/GAR: 3/' "$T/$VER" && rm -f "$T/$VER.bak"; commit "nur ruleVersion.ts"
expect "nur ruleVersion.ts geändert (neue Datei zählt nicht als Erkennungsdatei) → 0" 0 "$(run)"

echo
[ "$FAILS" -eq 0 ] && { echo "alle Fälle grün"; exit 0; } || { echo "$FAILS Fall/Fälle rot"; exit 1; }
