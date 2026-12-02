"""SYS-19: Regelversions-Prüfung der Formationen (scripts/features/rule-version-check.mjs) im Wegwerf-Repository."""
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.feature("SYS-19")

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "scripts" / "features" / "test_rule_version_check.sh"


@pytest.mark.skipif(shutil.which("node") is None or shutil.which("git") is None, reason="node und git nötig")
def test_rule_version_check_faelle():
    r = subprocess.run(["bash", str(SCRIPT)], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr
