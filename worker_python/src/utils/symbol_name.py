"""Sembol adı: brokerın yazdığı ad geçerlidir (1227-A3.48). "Aynı sembol mü?" sorusunun tek yeri.

Kullanıcının yazdığı ad önce birebir, yoksa harf büyüklüğüne bakılmadan ve yalnız tek eşleşme varsa brokerın listesindeki
ada çevrilir. Yalnız harf büyüklüğünde ayrılan iki sembolde birebir ad gerekir. Motor bölgeleri okurken adı bir kez
çevirir (SymbolResolver); sonrasında adlar birebir karşılaştırılır. TS ikizi: frontend_nextjs/src/lib/symbolName.ts.
"""

import time
from typing import Iterable

# Bulunamayan ad için sembol listesi en çok bu aralıkla yeniden istenir (liste binlerce sembol olabilir)
RETRY_SECONDS = 60.0


def clean_symbol(name) -> str:
    return str(name or "").strip()


def match_symbol(name, names: Iterable[str]) -> str | None:
    """`names` içindeki ad; bulunamadı ya da birden çok aday var: None."""
    wanted = clean_symbol(name)
    if not wanted:
        return None
    names = list(names)
    if wanted in names:
        return wanted
    found = {n for n in names if n.casefold() == wanted.casefold()}
    return found.pop() if len(found) == 1 else None


# Bölge sözlüğünde yalnız bellekte duran işaret: sembol adı brokerın listesinden (henüz) çözülemedi
_PENDING = "symbol_pending"


def symbol_pending(zone) -> bool:
    """Bölge bekliyor: emir koymaz, durdurulmadıkça emirlerine ve kalıcı kayıtlarına dokunulmaz (ham adla kayıt açılmasın)."""
    return isinstance(zone, dict) and bool(zone.get(_PENDING))


class SymbolResolver:
    """Ayardaki ad → brokerın adı; bulunan ad süreç boyunca saklanır (MT5'e her turda sorulmaz)."""

    def __init__(self):
        self._known: dict[str, str] = {}
        # Okunan listede bulunmayan ad → sorulduğu an (liste okunamadıysa ad burada durmaz, sonraki turda yeniden sorulur)
        self._missed: dict[str, float] = {}
        self._pending_logged: set[str] = set()

    def forget_misses(self) -> None:
        self._missed.clear()

    def is_unknown(self, name) -> bool:
        """Liste okundu ve ad orada yok (ya da harf büyüklüğü dışında aynı birden çok ad var)."""
        return clean_symbol(name) in self._missed

    def find(self, mt5, name) -> str | None:
        """Brokerın adı; ad yok ya da liste şu an okunamıyor: None."""
        wanted = clean_symbol(name)
        if not wanted or mt5 is None:
            return None
        if wanted not in self._known:
            found = self._ask(mt5, wanted)
            if not found:
                return None
            self._known[wanted] = found
            self._missed.pop(wanted, None)
        return self._known[wanted]

    def resolve(self, mt5, name) -> str:
        """find; bulunamayan ad yazıldığı gibi döner."""
        return self.find(mt5, name) or clean_symbol(name)

    def _ask(self, mt5, wanted: str) -> str | None:
        info = mt5.symbol_info(wanted)
        if info is not None and getattr(info, "name", wanted) == wanted:
            return wanted
        now = time.monotonic()
        if wanted in self._missed and now - self._missed[wanted] < RETRY_SECONDS:
            return None
        names = [s.name for s in mt5.symbols_get() or ()]
        if names:
            self._missed[wanted] = now
        return match_symbol(wanted, names)

    def resolve_zones(self, mt5, zones: list, log=None) -> list:
        """Sembol adı çevrilmiş bölge kopyaları (ayardan okunan sözlük değişmez); çözülemeyen bölge symbol_pending olur."""
        result = []
        for zone in zones:
            if not isinstance(zone, dict) or mt5 is None:
                result.append(zone)
                continue
            wanted = clean_symbol(zone.get("symbol"))
            found = self.find(mt5, wanted)
            zone = {**{k: v for k, v in zone.items() if k != _PENDING}, "symbol": found or wanted}
            if wanted and not found:
                zone[_PENDING] = True
                if log and wanted not in self._pending_logged:
                    self._pending_logged.add(wanted)
                    log(f"Sembol ({wanted}) brokerın listesinden çözülemedi: bölge bekliyor, yeni emir konmaz, "
                        "durdurulmadıkça var olan emirlerine dokunulmaz", "WARN")
            elif found:
                self._pending_logged.discard(wanted)
            result.append(zone)
        return result
