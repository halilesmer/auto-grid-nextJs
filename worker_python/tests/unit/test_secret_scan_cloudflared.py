"""SYS-20: Der Secret-Scan der Hooks (hooks/lib/checks.sh) erkennt das Cloudflare-Tunnel-Token (1202-A12.1.9).

Die Beispiel-Token entstehen erst zur Laufzeit aus Teilen: ein Klartext-Literal würde den Scan beim
Commit dieser Datei selbst auslösen.
"""
import base64
import json
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
CHECKS = ROOT / "hooks" / "lib" / "checks.sh"


def _fake_token() -> str:
    # Form eines echten Tokens: Base64 von {"a": Konto, "t": Tunnel-UUID, "s": Geheimnis}
    payload = {"a": "0" * 32, "t": "11111111-2222-3333-4444-555555555555", "s": "x" * 44}
    return base64.b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode()


def _scan(line: str) -> tuple[int, str]:
    """Führt scan_secret_lines mit einer hinzugefügten Zeile aus; Exit 1 = Treffer."""
    script = f'source "{CHECKS}"; printf "%s\\t%s\\n" "src/x.txt" "$LINE" | scan_secret_lines'
    res = subprocess.run(["bash", "-c", script], env={"LINE": line, "PATH": "/usr/bin:/bin"},
                         capture_output=True, text=True)
    return res.returncode, res.stderr


@pytest.mark.feature("SYS-20")
@pytest.mark.parametrize(
    "template",
    [
        "cloudflared.exe service install {t}",
        "cloudflared tunnel run --token {t}",
        "TUNNEL_TOKEN={t}",
        "token: {t}",
    ],
)
def test_tunnel_token_besteht_die_push_pruefung_nicht(template):
    token = _fake_token()
    assert token.startswith("eyJh")
    code, err = _scan(template.format(t=token))
    assert code == 1, err
    assert token not in err  # die Meldung kürzt die Zeile auf 80 Zeichen, nennt aber die Datei
    assert "Olası gizli veri" in err


@pytest.mark.feature("SYS-20")
@pytest.mark.parametrize(
    "line",
    [
        "cloudflared.exe service install <token>",
        "Der Befehl enthält das Token: nicht in Chat, Repo oder Log kopieren.",
        "Restart-Service -Name cloudflared -Force",
        "assert \"--token\" not in bootstrap",
    ],
)
def test_beschreibung_ohne_token_loest_keinen_alarm_aus(line):
    code, err = _scan(line)
    assert code == 0, err
