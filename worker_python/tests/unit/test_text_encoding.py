"""1227-A3.27: VPS'teki Python UTF-8 olmayan kod sayfası kullanabilir; her metin dosyası açıkça UTF-8 okunur."""
import ast
import builtins
import json

import pytest

from tests.conftest import WORKER_ROOT


@pytest.mark.feature("MET-03")
def test_hesap_listesi_kod_sayfasi_utf8_olmasa_da_okunur(tmp_path, monkeypatch):
    from src.api import ws_server

    (tmp_path / "configs").mkdir(exist_ok=True)
    accounts = [{"id": "1001", "login": 1001, "notes": "Çalışma ş ğ İ ı \u0081"}]
    (tmp_path / "configs" / "accounts.json").write_text(
        json.dumps({"accounts": accounts}, ensure_ascii=False), encoding="utf-8"
    )
    real = builtins.open

    def cp1252_default(file, mode="r", *args, **kwargs):
        if "b" not in mode and "encoding" not in kwargs and len(args) < 2:
            kwargs["encoding"] = "cp1252"
        return real(file, mode, *args, **kwargs)

    monkeypatch.setattr(ws_server, "open", cp1252_default, raising=False)

    assert ws_server.load_stream_accounts(str(tmp_path)) == accounts


@pytest.mark.feature("MET-03")
def test_worker_metin_dosyasini_kodlamasiz_acmaz():
    missing = []
    for path in [*(WORKER_ROOT / "src").rglob("*.py"), WORKER_ROOT / "main.py"]:
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "open"):
                continue
            mode = node.args[1].value if len(node.args) > 1 and isinstance(node.args[1], ast.Constant) else "r"
            if "b" not in mode and not any(k.arg == "encoding" for k in node.keywords):
                missing.append(f"{path.relative_to(WORKER_ROOT)}:{node.lineno}")
    assert missing == []
