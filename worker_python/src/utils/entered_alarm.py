"""FRM-86: girilen işlemler ("İşlemdekiler") için TP1 / TP2 / Stop bildirimi (1222-A2).

`FormationAlarmWorker.run_once` her turda taramadan önce çağırır. Kaynak, kullanıcının "işleme girdim" işaretleridir (`entered_trades_db`); hesap
Deno servisindedir (`enteredPlan`, `enteredCheck`: listeyle aynı TypeScript). Kurallar:
- İşaret yazıldıktan sonraki ilk tur durumu sessizce hatırlar; sonra her M15 diliminde bir kontrol. Yalnız yeni ulaşılan ve sütunu açık olan olay bildirilir.
- İşaretin durumu burada YAZILMAZ: MT5 pozisyonu açıkken işlem bitmez, bunu yalnız tarayıcı bilir (1216-A9.5). Hafıza ayrı tablodadır (`entered_memory`).
- "İşlemden çıktım" denmiş, silinmiş ya da "Hayır" denmiş işaret bildirmez. Bağlı MT5 pozisyonu kapandıysa bir kez daha bakılır: TP ya da SL'yi broker
  doldurmuş olabilir (kapanış fiyatı söyler).
- Alarm kapalıysa hafıza düşer: açılınca geriye dönük bildirim gelmez.
- Okunamayan mum: hafıza kalır, sonraki turda yeniden denenir; hesabın kesinti sayacına karışmaz.
"""
from __future__ import annotations

from src.utils import entered_trades_db as marks_db
from src.utils import formation_alarm_db as db
from src.utils.worker_obs import obs_log

SLOT_SEC = 900


def _live_marks(uid: str, memory: dict[str, dict], links: dict[str, str]) -> list[dict]:
    """Kontrol edilecek işlem işaretleri. Biten işaret yalnız hafızası varsa ve son bildirimi gelmediyse kalır (tarayıcı durumu önce yazmış olabilir)."""
    out = []
    for m in marks_db.list_marks(uid):
        if m["kind"] != "trade" or m["state"] != "entered" or m["trade"] is None:
            continue
        if m["exit"] is not None and m["key"] not in links:
            continue  # kullanıcı kendisi çıktı
        if m["ended"] and m["key"] not in memory:
            continue
        out.append(m)
    return out


def _linked_accounts(uid: str, account_ids: list[str]) -> dict[str, str]:
    """İşlem anahtarı → bağlı MT5 pozisyonunun hesabı (FRM-79)."""
    return {link["key"]: link["account_id"] for link in marks_db.list_links(uid, account_ids) if link["key"] and not link["declined"]}


def check(worker, users: list, accounts: dict[str, dict], clock) -> None:
    pages: dict[tuple, list | None] = {}  # (hesap, ürün, zaman dilimi, başlangıç, bitiş) → mumlar; bu tur için
    for user in users:
        if not user.readable:
            continue
        try:
            _check_user(worker, user, accounts, clock, pages)
        except Exception as exc:  # noqa: BLE001  (bir kullanıcının işaretleri taramayı durdurmaz)
            obs_log.warning("[entered-alarm] user failed: %s", type(exc).__name__)


def _check_user(worker, user, accounts: dict[str, dict], clock, pages: dict) -> None:
    memory = db.get_entered_memory(user.uid)
    links = _linked_accounts(user.uid, user.accounts) if user.active and user.accounts else {}
    marks = _live_marks(user.uid, memory, links) if user.active and user.accounts else []
    plans: dict[str, dict] = {}
    if marks:
        own = []
        for acc_id in user.accounts:
            server_now, offset, _ = clock(acc_id)
            own.append({"id": acc_id, "favorites": user.favorites.get(acc_id, []), "serverNow": server_now, "offsetSec": offset})
        answer = worker._svc().call("enteredPlan", prefs=user.prefs, accounts=own, links=links, marks=marks)
        plans = {p["key"]: p for p in answer["marks"] if p["candidates"]}
    # Hafıza: silinen, çıkılan ya da artık hiçbir satırın kapsamadığı işlem düşer
    db.drop_entered_memory(user.uid, [k for k in memory if k not in plans])
    for state in (worker._entered_done, worker._entered_failing, worker._entered_stop):
        for gone in [k for k in state if k[0] == user.uid and k[1] not in plans]:
            del state[gone]
    for mark in marks:
        plan = plans.get(mark["key"])
        seen = memory.get(mark["key"])
        if plan is None or (seen is not None and seen["final"]):
            continue
        try:
            _check_mark(worker, user.uid, mark, seen, plan["candidates"], accounts, clock, pages)
        except Exception as exc:  # noqa: BLE001
            obs_log.warning("[entered-alarm] trade failed: %s", type(exc).__name__)  # yalnız tür: hata metni hesap numarası taşıyabilir
    # "Stop" aşaması yalnız kendi Stop bildirimi gerçekten çalışan işlemde susar: okunamayan işlemin Stop'u kaybolmasın
    user.entered_stops = [k for k in plans if (user.uid, k) in worker._entered_stop]


def _check_mark(worker, uid: str, mark: dict, seen: dict | None, candidates: list[dict], accounts: dict[str, dict], clock, pages: dict) -> None:
    me = (uid, mark["key"])
    for i, cand in enumerate(candidates):
        acc_id = cand["accountId"]
        server_now, _, slot = clock(acc_id)
        if worker._entered_done.get(me) == slot and mark["exit"] is None:
            return
        read = _pages(worker, accounts[acc_id], cand, mark, pages)
        if read is not None and _unknown_symbol(read):
            continue  # bu hesabın aracısında ürün yok (ya da adı başka): sıradaki hesap
        if read is None or _gap(read, mark["trade"]["entry_time"]):
            # Okunamadı ya da girişten sonra yüklenmemiş aralık var (içinde bir Stop kalmış olabilir): sonraki tur. İki dilimdir böyleyse hesap
            # çalışmıyor demektir: aynı sütunları açık olan sıradaki hesap bakar, "Stop" aşaması da yeniden konuşur.
            if slot - worker._entered_failing.setdefault(me, slot) < 2 * SLOT_SEC:
                return
            worker._entered_stop.discard(me)
            candidates[i + 1:] = [c for c in candidates[i + 1:] if _same_choice(cand, c)]
            continue
        out = worker._svc().call("enteredCheck", tf=mark["tf"], serverNow=server_now, pages=read, items=[{"mark": mark, "seen": seen, "rule": cand["rule"]}])
        if out["bars"] == 0:
            continue  # bu hesapta bu ürün yok: sıradaki hesap
        result = out["results"][0]
        if result is not None:
            notices = [result["notice"]] if result["notice"] else []
            if notices or result["seen"] != seen:
                worker._deliver(uid, accounts[acc_id], acc_id, server_now, notices, lambda extra: db.save_entered(uid, acc_id, mark["key"], result["seen"], notices, extra=extra))
            # İlk bakışta zaten stop olmuş işlem sessizce hatırlandı: onu "Stop" aşaması bildirsin
            if cand["rule"]["events"]["myStop"] and (seen is not None or "myStop" not in result["seen"]["events"]):
                worker._entered_stop.add(me)
            else:
                worker._entered_stop.discard(me)
        if i == 0:
            worker._entered_failing.pop(me, None)
        if out["settled"]:
            worker._entered_done[me] = slot
        return


def _unknown_symbol(read: list[dict]) -> bool:
    """`market_sync` bilinmeyen ürünü boş mum + `[SYMBOL]` ayrıntılı hata olarak döndürür; başka hata geçici sayılır."""
    return not any(page["t"] for page in read) and any(str(m.get("detail") or "").startswith("[SYMBOL]") for page in read for m in page.get("missing") or [])


def _same_choice(a: dict, b: dict) -> bool:
    return all(a["rule"]["events"][e] == b["rule"]["events"][e] for e in ("myTp1", "myTp2", "myStop"))


def _gap(read: list[dict], since: int) -> bool:
    """`clean_missing`: rollover temizliği ve Ask tahmini için M5'i yüklenmemiş mum; ham fiyatla TP/Stop yanlış çıkabilir."""
    return any(m["to"] > since and m.get("reason") != "unavailable" for page in read for m in [*(page.get("missing") or []), *(page.get("clean_missing") or [])])


def _pages(worker, account: dict, cand: dict, mark: dict, cache: dict) -> list | None:
    from src.utils.scan_service import read_pages

    key = (cand["accountId"], mark["symbol"], mark["tf"], cand["from"], cand["to"])
    if key not in cache:
        try:
            cache[key] = read_pages(worker._rates, account, mark["symbol"], mark["tf"], cand["from"], cand["to"])
        except Exception as exc:  # noqa: BLE001
            obs_log.info("[entered-alarm] read failed: %s", type(exc).__name__)
            cache[key] = None
    return cache[key]
