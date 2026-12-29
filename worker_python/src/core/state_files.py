"""Motorun kalıcı durum dosyalarını okur: "yok", "şimdi okunamıyor" ve "bozuk" ayrı durumlardır (1227-A3).

- Yok: FileNotFoundError; boş kayıt geçerlidir.
- Şimdi okunamıyor (kilit, izin): UnreadableFile. Çağıran dosyaya yazmaz ve sonraki turda yeniden dener.
- Bozuk (geçersiz JSON, beklenmeyen yapı): CorruptFile. Kopyası <ad>.corrupt olur (tek kopya, yenisi eskisinin yerine
  geçer); çağıran kaydı yeniden kurar. Asıl dosya, yeni kayıt yazılana kadar yerinde durur: süreç arada ölürse
  sonraki açılış onu "yok" sanmaz.
"""
import shutil

from src.utils.atomic_json import UnreadableFile, read_json_for_write

CORRUPT_SUFFIX = ".corrupt"


class CorruptFile(Exception):
    """Dosyanın içeriği geçersiz; kopyası alındı, üzerine yazılabilir."""


def read_state_file(path, parse):
    """parse(içerik) beklenmeyen yapıda ValueError, TypeError, KeyError, AttributeError ya da OverflowError verir."""
    try:
        return parse(read_json_for_write(path))
    except UnreadableFile as exc:
        if isinstance(exc.__cause__, OSError):
            raise
        reason = str(exc)
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
        reason = "unexpected structure"
    try:
        shutil.copyfile(path, path + CORRUPT_SUFFIX)
    except OSError as exc:
        # Kopyasız üzerine yazılmaz: şimdilik okunamayan dosya gibi
        raise UnreadableFile(f"{reason}, copy failed: {type(exc).__name__}") from exc
    raise CorruptFile(reason)
