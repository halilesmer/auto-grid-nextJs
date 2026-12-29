"""FRM-86: girilen işlemler ("İşlemdekiler") için TP1 / TP2 / Stop bildirimi (1222-A2).

`FormationAlarmWorker.run_once` her turda taramadan önce çağırır. Kaynak, kullanıcının "işleme girdim" işaretleridir (`entered_trades_db`); hesap
Deno servisindedir (`enteredPlan`, `enteredCheck`: listeyle aynı TypeScript). Kurallar:
- İşaret yazıldıktan sonraki ilk tur durumu sessizce hatırlar; sonra her M15 diliminde bir kontrol. Yalnız yeni ulaşılan ve sütunu açık olan olay bildirilir.
- İşaretin durumu burada YAZILMAZ: MT5 pozisyonu açıkken işlem bitmez, bunu yalnız tarayıcı bilir (1216-A9.5). Hafıza ayrı tablodadır (`entered_memory`).
- Gönderilen Stop, bildirimle aynı işlemde hafızaya `stopSent` yazılır: "Stop" aşaması sonraki bir hatadan ya da yeniden başlatmadan sonra da susar.
- "İşlemden çıktım" denmiş, silinmiş ya da "Hayır" denmiş işaret bildirmez. Bağlı MT5 pozisyonu kapandıysa bir kez daha bakılır: TP ya da SL'yi broker
  doldurmuş olabilir (kapanış fiyatı söyler).
- Alarm kapalıysa hafıza düşer: açılınca geriye dönük bildirim gelmez.
- Emir işareti (1222-A6.2): tarama (`_do_group` → `watch_orders`) emri tarayıcıyla aynı kuralla izler. Dolunca işlem kopyası `entered_orders`'a yazılır ve
  işaretli işlem gibi kontrol edilir; emir işareti değişmez. Tarayıcı dolumu kendisi yazınca aynı işlem anahtarıyla o devralır.
- Okunamayan mum: hafıza kalır, sonraki turda yeniden denenir; hesabın kesinti sayacına karışmaz.
"""
from __future__ import annotations

from src.utils import entered_trades_db as marks_db
from src.utils import formation_alarm_db as db
from src.utils.worker_obs import obs_log

SLOT_SEC = 900
MAX_ORDER_PRODUCTS = 20  # kullanıcı başına yalnız emir için taranan ürün
BAD_PRODUCT_SEC = 4 * SLOT_SEC  # okunamayan (hesap, ürün) emir için bu süre sıradaki hesaba bırakılır


def _live_marks(marks: list[dict], memory: dict[str, dict], links: dict[str, str]) -> list[dict]:
    """Kontrol edilecek işlem işaretleri. Biten işaret yalnız hafızası varsa ve son bildirimi gelmediyse kalır (tarayıcı durumu önce yazmış olabilir)."""
    out = []
    for m in marks:
        if m["kind"] != "trade" or m["state"] != "entered" or m["trade"] is None:
            continue
        if m["exit"] is not None and m["key"] not in links:
            continue  # kullanıcı kendisi çıktı
        if m["ended"] and m["key"] not in memory:
            continue
        out.append(m)
    return out


def _orders(marks: list[dict]) -> dict[str, dict]:
    return {m["key"]: m for m in marks if m["kind"] == "order" and m["state"] == "entered" and m["order_price"] is not None}


def _filled_orders(marks: list[dict], orders: dict[str, dict], stored: dict[str, dict | None]) -> list[dict]:
    """Worker'ın dolduğunu gördüğü emirler, işlem işareti biçiminde. İşlemin kendi işareti varsa ("Hayır" da) o geçerlidir."""
    known = {m["key"] for m in marks if m["kind"] == "trade"}
    return [
        {**orders[key], "key": fill["trade"]["key"], "kind": "trade", "order_key": key, "trade": fill["trade"], "from_fill": True, "filled_at": fill["filledAt"]}
        for key, fill in stored.items() if fill is not None and fill["trade"]["key"] not in known
    ]


def _adopt_fills(uid: str, marks: list[dict], stored: dict[str, dict | None], memory: dict[str, dict]) -> None:
    """Tarayıcı dolumu worker'dan önce yazdı: worker'ın izlediği emrin işlemi sessiz ilk bakışla değil, emrin hafızasıyla (yoksa boş) sürer."""
    for m in marks:
        if m["kind"] != "trade" or m["state"] != "entered" or m["order_key"] not in stored or m["key"] in memory:
            continue
        fill = stored[m["order_key"]]
        seen = memory.get(fill["trade"]["key"]) if fill else {"events": [], "final": False}
        if seen is None:
            continue  # dolum hatırlanmadan görüldü (ilk bakış ya da alarm kapalıydı): sessiz başlar
        db.save_entered(uid, "", m["key"], seen, [])
        memory[m["key"]] = seen


def _same_price(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))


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
        # Hata olsa da yazılır: gönderilmiş Stop'u "Stop" aşaması ikinci kez bildirmesin
        user.entered_stops = _muted_stops(worker, user.uid)


def _muted_stops(worker, uid: str) -> list[str]:
    """"Stop" aşamasının susacağı işlemler: Stop'u gönderilmiş olanlar (hafızadaki `stopSent`, yeniden başlatmadan sonra da durur) ve
    Stop'unu "İşlemdekiler"in bildireceği, okunabilen işlemler (`_entered_stop`)."""
    keys = {k for u, k in worker._entered_stop if u == uid}
    try:
        keys |= {k for k, seen in db.get_entered_memory(uid).items() if seen.get("stopSent")}
    except Exception as exc:  # noqa: BLE001  (okunamayan hafıza: bellektekiyle yetinilir; tekrar, kayıptan iyidir)
        obs_log.warning("[entered-alarm] sent marks unreadable: %s", type(exc).__name__)
    return sorted(keys)


def _check_user(worker, user, accounts: dict[str, dict], clock, pages: dict) -> None:
    memory = db.get_entered_memory(user.uid)
    links = _linked_accounts(user.uid, user.accounts) if user.active and user.accounts else {}
    listed = marks_db.list_marks(user.uid) if user.active and user.accounts else []
    stored = db.get_entered_orders(user.uid)
    _adopt_fills(user.uid, listed, stored, memory)
    marks = _live_marks(listed, memory, links)
    orders = _orders(listed)
    if user.active and user.accounts:
        # Silinen, tarayıcıda dolan ya da fiyatı değişen emir: worker'ın gördüğü dolum düşer
        gone = [k for k, f in stored.items() if k not in orders or (f is not None and not _same_price(f["trade"]["entry"], orders[k]["order_price"]))]
    else:
        gone = [k for k, f in stored.items() if f is None]  # kapalı alarm: açılınca bekleyen emir sessiz ilk bakışla başlar
    stored = {k: f for k, f in stored.items() if k not in gone}
    filled = _filled_orders(listed, orders, stored) if orders else []
    links = {**links, **{m["key"]: links[m["order_key"]] for m in filled if m["order_key"] in links}}
    marks += filled
    waiting = [m for k, m in orders.items() if stored.get(k) is None]
    plans: dict[str, dict] = {}
    watched: dict[str, list[str]] = {}
    if marks or waiting:
        own = []
        for acc_id in user.accounts:
            server_now, offset, _ = clock(acc_id)
            own.append({"id": acc_id, "favorites": user.favorites.get(acc_id, []), "serverNow": server_now, "offsetSec": offset})
        answer = worker._svc().call("enteredPlan", prefs=user.prefs, accounts=own, links=links, marks=marks, orders=waiting)
        plans = {p["key"]: p for p in answer["marks"] if p["candidates"]}
        watched = {o["key"]: o["accountIds"] for o in answer["orders"] if o["accountIds"]}
    db.drop_entered_orders(user.uid, gone + [k for k, f in stored.items() if f is None and k not in watched])
    _plan_orders(worker, user, [(m, watched[m["key"]]) for m in waiting if m["key"] in watched], stored, accounts, clock)
    # Hafıza: silinen, çıkılan ya da artık hiçbir satırın kapsamadığı işlem düşer
    db.drop_entered_memory(user.uid, [k for k in memory if k not in plans])
    for state in (worker._entered_done, worker._entered_failing):
        for gone in [k for k in state if k[0] == user.uid and k[1] not in plans]:
            del state[gone]
    worker._entered_stop -= {k for k in worker._entered_stop if k[0] == user.uid and k[1] not in plans}
    for mark in marks:
        plan = plans.get(mark["key"])
        seen = memory.get(mark["key"])
        if plan is None or (seen is not None and seen["final"]):
            continue
        try:
            _check_mark(worker, user.uid, mark, seen, plan["candidates"], accounts, clock, pages)
        except Exception as exc:  # noqa: BLE001
            obs_log.warning("[entered-alarm] trade failed: %s", type(exc).__name__)  # yalnız tür: hata metni hesap numarası taşıyabilir


def _plan_orders(worker, user, orders: list[tuple[dict, list[str]]], stored: dict, accounts: dict[str, dict], clock) -> None:
    """Hangi emir hangi hesapların taramasında aranır; alarm ürünü olmayan ürün yalnız emir için taranır (`order_products`, aşama bildirimi yok).
    Emir anahtarı nokta fiyatlarını taşır, yalnız kendi aracısının mumlarıyla eşleşir: her sunucudan bir hesap taranır."""
    keys = {m["key"] for m, _ in orders}
    for gone in [k for k in worker._order_asked if k[0] == user.uid and k[1] not in keys]:
        worker._order_asked.discard(gone)
    for mark, ids in orders:
        symbol = mark["symbol"]
        for acc_id in ids:
            user.orders.setdefault((acc_id, symbol), []).append(mark)
        # Yeni emir: bu dilimde zaten taranmış ürün bir kez daha taranır, yoksa dilim bitene kadarki dolum "ilk kez dolmuş görülen emir" olurdu
        if mark["key"] not in stored and (user.uid, mark["key"]) not in worker._order_asked:
            worker._order_asked.add((user.uid, mark["key"]))
            for acc_id in ids:
                worker._done.pop((user.uid, acc_id, symbol), None)
        by_server: dict[str, list[str]] = {}
        for acc_id in ids:
            by_server.setdefault(str(accounts[acc_id].get("server") or ""), []).append(acc_id)
        for same in by_server.values():
            good = [a for a in same if clock(a)[2] - worker._order_bad.get((a, symbol), 0) >= BAD_PRODUCT_SEC] or same
            target = (next((a for a in good if (a, symbol) in user.products), good[0]), symbol)
            if target not in user.products and target not in user.order_products and len(user.order_products) < MAX_ORDER_PRODUCTS:
                user.order_products.append(target)


def watch_orders(svc, user, acc_id: str, symbol: str, hits: list[dict]) -> bool:
    """Bir taramanın sonucunda kullanıcının emirleri: girişten önce görüldü mü, doldu mu. Dolan emir bir sonraki turda işlem gibi kontrol edilir.
    Hata aşama bildirimlerini durdurmaz (`False`)."""
    orders = user.orders.get((acc_id, symbol))
    if not orders:
        return True
    try:
        db.save_entered_orders(user.uid, svc.call("orderFills", symbol=symbol, hits=hits, orders=orders)["orders"])
        return True
    except Exception as exc:  # noqa: BLE001
        obs_log.warning("[entered-alarm] order check failed: %s", type(exc).__name__)
        return False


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
            remembered = result["seen"]
            # "Gönderildi" işareti bildirimle AYNI işlemde: sonraki adımın hatası ya da yeniden başlatma onu düşürmez
            if (seen or {}).get("stopSent") or any("myStop" in n["events"] for n in notices):
                remembered = {**remembered, "stopSent": True}
            if notices or remembered != seen:
                worker._deliver(uid, accounts[acc_id], acc_id, server_now, notices, lambda extra: db.save_entered(uid, acc_id, mark["key"], remembered, notices, extra=extra))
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
