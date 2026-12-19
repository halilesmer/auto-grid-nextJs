"""FRM-80: 818 goldene Formationssuchen laufen im Deno des Scan-Dienstes (pip-Paket `deno`) mit denselben Hashes wie im Browser."""
import json
import subprocess

import pytest

from src.utils.scan_service import FRONTEND_DIR
from tests.scan_service_helpers import need_deno

pytestmark = pytest.mark.feature("FRM-80")

GOLDEN = FRONTEND_DIR / "e2e" / "fixtures" / "formation-scan-golden.json"


def test_golden_scans_match_browser_hashes(tmp_path):
    deno = need_deno()
    golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
    keys = [k for k in golden if "@" in k and not k.startswith(("page:", "walk:", "rec:"))]
    assert len(keys) == 818
    env = {"DENO_DIR": str(tmp_path / "deno"), "DENO_NO_UPDATE_CHECK": "1", "PATH": ""}
    # nur Leserecht auf das Frontend: kein Netz, kein Schreiben, keine Umgebung (wie der Dienst)
    cmd = [deno, "run", "--quiet", "--no-prompt", "--no-lock", "--config", "scan-service/test/deno.test.json", f"--allow-read={FRONTEND_DIR}", "scan-service/test/golden.ts"]
    res = subprocess.run(cmd, cwd=FRONTEND_DIR, env=env, capture_output=True, text=True, timeout=600)
    assert res.returncode == 0, res.stderr[-2000:]
    got = json.loads(res.stdout)
    wrong = [k for k in keys if got.get(k) != golden[k]]
    assert not wrong, f"{len(wrong)} of {len(keys)} differ, first: {wrong[:5]}"
