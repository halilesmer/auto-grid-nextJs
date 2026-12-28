"""Atomares JSON-Schreiben für Dateien, die auch ein anderer Prozess (Bot) liest.

Die Temp-Datei heißt ``<datei>.<zufall>.api.tmp``: sie kollidiert nicht mit dem
``<datei>.tmp`` der Bot-Schreiber (anderer Prozess, gleiche Zieldatei).
"""
import json
import os
import tempfile
import time

REPLACE_RETRIES = 5
REPLACE_DELAY_SECONDS = 0.05
READ_RETRIES = 5


class UnreadableFile(Exception):
    """Die Datei existiert, ist aber nicht lesbar: der Aufrufer darf sie nicht überschreiben."""


def read_json_for_write(path):
    """JSON lesen, um es danach zu ändern und zurückzuschreiben.

    Fehlt die Datei, kommt ``FileNotFoundError``. Eine vorhandene Datei, die sich nicht lesen lässt,
    ergibt ``UnreadableFile`` statt eines leeren Werts (sonst löscht das Zurückschreiben den Inhalt).
    Eine Dateisperre (Windows) wird kurz und begrenzt abgewartet (zusammen 0,5 s), kaputtes JSON nicht.
    Blockiert: aus ``async``-Code über ``asyncio.to_thread`` aufrufen.
    """
    for attempt in range(READ_RETRIES):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            raise
        except OSError as exc:
            if attempt == READ_RETRIES - 1:
                raise UnreadableFile(type(exc).__name__) from exc
            time.sleep(REPLACE_DELAY_SECONDS * (attempt + 1))
        except (ValueError, RecursionError) as exc:
            raise UnreadableFile(type(exc).__name__) from exc


def atomic_write_json(path, data, *, indent=4):
    """Schreibt ``data`` als JSON nach ``path`` (Temp-Datei + ``os.replace``).

    Windows: ``os.replace`` kann mit ``PermissionError`` scheitern, solange ein
    anderer Prozess die Zieldatei offen hält; es gibt kurze, begrenzte Wiederholungen.
    Bei Fehler bleibt die alte Datei unverändert, die Temp-Datei wird entfernt und
    die Ausnahme weitergereicht.
    """
    directory = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(prefix=os.path.basename(path) + ".", suffix=".api.tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=indent, ensure_ascii=False)
        for attempt in range(REPLACE_RETRIES):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if attempt == REPLACE_RETRIES - 1:
                    raise
                time.sleep(REPLACE_DELAY_SECONDS * (attempt + 1))
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
