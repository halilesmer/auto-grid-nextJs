import os
import json
import time
from src.core.grid_helpers import log_message
from src.core.state import state as _grid_state
from src.utils.paths import get_ui_state_path
from src.utils.atomic_json import UnreadableFile, atomic_write_json, read_json_for_write
from src.utils.zone_magic import (
    move_states,
    record_zone_order,
    recorded_zone_order,
    remap_ui_states,
    zone_index_by_magic,
    zone_magics,
    zone_order_path,
)

# Sıraya (bölge indeksine) göre tutulan motor durumları; bölge silinince rekey_zone_state taşır
_INDEX_KEYED_STATE = (
    "active_zones_state",
    "applied_zone_states",
    "unsaved_zone_stops",
    "consecutive_errors",
    "limit_warned_zones",
    "fractal_tracked",
    "vanished_times",
    "invalid_step_logged",
    "no_take_profit_logged",
)

# Bu durumlardaki bölge emir koymaz; kalan emirleri clean_zombie_orders siler.
# AUTO_CLEAR: fiyat bölgeden çıkınca temizlendi (clear_on_exit) → kullanıcı arayüzden
# yeniden başlatana (START) ya da duran botu elle başlatana kadar durur.
STOPPED_ZONE_STATES = ("PAUSE", "AUTO_CLEAR", "CLEAR")
# Bot yeniden başlayınca korunan durumlar (1227-A3.1); START, eski CLEAR ve tanınmayanlar düşer
KEPT_ZONE_STATES = ("PAUSE", "AUTO_CLEAR")


def _default_state(zone) -> str:
    """Komut yoksa bölgenin durumu ayardaki is_active'ten gelir."""
    return "PAUSE" if str(zone.get("is_active", True)).lower() == "false" else "START"


def zone_enabled(zone) -> bool:
    return _default_state(zone) != "PAUSE"


def _read_ui_states(path):
    """Dönüş: (dosyanın kimliği, içeriği); dosya yoksa (None, None). Okunamıyorsa OSError / ValueError."""
    if not os.path.exists(path):
        return None, None
    with open(path, "r", encoding="utf-8") as f:
        info = os.fstat(f.fileno())
        states = json.load(f)
    if not isinstance(states, dict):
        raise ValueError("not an object")
    return (info.st_mtime_ns, info.st_ino, info.st_size), states


def resolve_zone_states(zones, active_zones_state):
    """ui_state dosyası + bellek → (bölge durumları, dosyaya yazılamamış duraklar, okunan dosya). Hiçbir şey değiştirmez.

    None: bellekteki durum geçerli (dosya okunamıyor ya da silinen bölgeden sonra yeni sıraya henüz taşınamadı).

    Yazılamamış durak: motor bölgeyi durdurdu (PAUSE / AUTO_CLEAR) ama Windows'ta başka süreç dosyayı açık
    tuttuğu için yazamadı. Eski dosya onu geri almaz. Kullanıcının duraktan sonra verdiği komut ise geçerlidir."""
    if _grid_state.ui_remap_pending is not None:
        return None
    try:
        stamp, file_states = _read_ui_states(get_ui_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default")))
    except (OSError, ValueError, RecursionError):
        return None

    states = dict(active_zones_state)
    if file_states is None:
        for idx, zone in enumerate(zones):
            states.setdefault(idx, _default_state(zone))
    else:
        for idx in active_zones_state:
            if str(idx) not in file_states:
                # Dosyada olmayan bölge: arayüz bu bölgeye hiç komut göndermedi (dosya,
                # başka bir bölgenin Başlat/Duraklat'ı, 3 red veya çıkış temizliğiyle
                # oluşmuş olabilir). Eskiden CLEAR yapılıyordu → o bölgenin emirleri
                # sessizce siliniyordu. Artık bölgenin kendi is_active ayarı geçerli;
                # silinmiş bölgeler (index artık yok) CLEAR kalır.
                states[idx] = _default_state(zones[idx]) if 0 <= idx < len(zones) else "CLEAR"
        states.update({int(key): value for key, value in file_states.items() if key.isdecimal()})

    now = file_states or {}
    seen_stamp, seen = _grid_state.ui_states_seen or (stamp, None)
    seen = seen or {}

    def commanded(key):
        """Dosya son okumadan sonra değiştirildi ve değişiklik bu bölgenin: kaydı değişti ya da hiçbir kayıt
        değişmedi (dosyada zaten START yazarken "Yeniden Başlat")."""
        return stamp != seen_stamp and key in now and (now[key] != seen.get(key) or now == seen)

    unsaved = {
        idx: value
        for idx, value in active_zones_state.items()
        if 0 <= idx < len(zones)
        and value in KEPT_ZONE_STATES
        and _grid_state.applied_zone_states.get(idx) != value
        and now.get(str(idx)) != value
        and not commanded(str(idx))
    }
    states.update(unsaved)
    return states, unsaved, (stamp, file_states)


def current_zone_states(zones):
    """Bölge sırası → şu an geçerli durum; dosyadaki, motorun henüz işlemediği komutlar dahil."""
    resolved = resolve_zone_states(zones, _grid_state.active_zones_state)
    states = _grid_state.active_zones_state if resolved is None else resolved[0]
    return {idx: states.get(idx, _default_state(zone)) for idx, zone in enumerate(zones)}


def write_zone_states(changes) -> bool:
    """Bölge durumlarını (sıra → durum) ui_state dosyasına ekler; dosya kilitliyse kısa süre yeniden dener.

    False: yazılamadı. Dosya henüz eski bölge sırasındaysa da yazılmaz: durum başka bölgeye giderdi."""
    if _grid_state.ui_remap_pending is not None:
        return False
    path = get_ui_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default"))
    try:
        try:
            states = read_json_for_write(path)
        except FileNotFoundError:
            states = {}
        if not isinstance(states, dict):
            raise UnreadableFile("not an object")
        merged = {**states, **{str(idx): value for idx, value in changes.items()}}
        if merged != states:  # aynı içerikle yeniden yazmak kullanıcı komutu gibi görünürdü (commanded)
            atomic_write_json(path, merged)
    except (OSError, UnreadableFile) as exc:
        message = (f"Bölge durumu ({os.path.basename(path)}) yazılamadı ({type(exc).__name__}); "
                   "her turda yeniden denenecek, o zamana kadar bellekteki durum geçerli.")
        if _grid_state.zone_write_error_logged != message:
            _grid_state.zone_write_error_logged = message
            log_message(message, "ERROR")
        return False
    _grid_state.zone_write_error_logged = None
    return True


def process_zone_commands(zones, active_zones_state):
    """Dosyadaki bölge komutlarını belleğe alır; yazılamamış durakları yeniden yazmayı dener."""
    resolved = resolve_zone_states(zones, active_zones_state)
    if resolved is None:
        return
    states, unsaved, seen = resolved
    if unsaved and write_zone_states(unsaved):
        unsaved = {}
    active_zones_state.update(states)
    _grid_state.unsaved_zone_stops = unsaved
    _grid_state.applied_zone_states = {idx: value for idx, value in states.items() if idx not in unsaved}
    _grid_state.ui_states_seen = seen


def _read_kept_states(path):
    """Dönüş: (dosya içeriği, korunan durumlar, dosyanın bölge sırası). Okunamıyorsa UnreadableFile."""
    try:
        raw = read_json_for_write(path)
    except FileNotFoundError:
        return {}, {}, None
    if not isinstance(raw, dict):
        raise UnreadableFile("not an object")
    kept = {k: v for k, v in raw.items() if k.isdigit() and v in KEPT_ZONE_STATES}
    return raw, kept, recorded_zone_order(path) if kept else None


def _write_kept_states(path, raw, kept, old_order):
    """old_order: dosyanın kayıtlı eski sırası (taşınacaksa), yoksa None."""
    if old_order is not None:
        os.remove(zone_order_path(path))  # remap_ui_states ile aynı sıra: ikinci kez taşınmasın
    try:
        if kept:
            if kept != raw:
                atomic_write_json(path, kept)
        elif os.path.exists(path):
            os.remove(path)
    except OSError:
        if old_order is not None:
            record_zone_order(path, old_order)
        raise


def restore_zone_states(st, zones, log):
    """Bot başlangıcı: önceki sürecin PAUSE / AUTO_CLEAR durumlarını alır, diğer kayıtları dosyadan siler.

    Durum, dosyanın kayıtlı sırasından magic ile bugünkü bölgesine gider. Dosya okunamıyorsa hangi bölgenin
    durduğu bilinmez: bütün bölgeler durur. Bölgeler henüz okunmadıysa (ayar dosyası kilitli) yalnız
    diğer kayıtlar düşer; durumlar ilk ayar okumasında alınır (wrappers.load_dynamic_settings)."""
    path = get_ui_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default"))
    magics = zone_magics(zones)
    st.zone_restore_pending = not zones
    order = None
    try:
        raw, kept, order = _read_kept_states(path)
        if zones:
            kept = move_states(kept, magics if order is None else order, zones)
    except UnreadableFile as exc:
        if not zones:
            return
        # Kapatması bekleyen bölge çıkışta durmuştu: AUTO_CLEAR kalmazsa pozisyonu bir daha kapatılmaz (ENG-10)
        raw, kept = None, {
            str(i): "AUTO_CLEAR" if magic in st.exit_close_pending else "PAUSE" for i, magic in enumerate(magics)
        }
        log(f"🛑 Bölge durumları okunamadı ({os.path.basename(path)}: {exc}). Güvenlik için bütün bölgeler "
            "durduruldu; arayüzden tek tek yeniden başlatın.", "ERROR")

    for idx, zone in enumerate(zones):
        if str(idx) in kept:
            st.active_zones_state[idx] = kept[str(idx)]
        elif st.active_zones_state.get(idx) != "START":
            st.active_zones_state[idx] = _default_state(zone)
    if zones and kept:
        log(f"⏸️ Yeniden başlatmadan önce durdurulan bölgeler durmaya devam ediyor: "
            f"{ {int(k) + 1: v for k, v in kept.items()} }", "WARN")

    try:
        _write_kept_states(path, raw, kept, old_order=order if zones and order != magics else None)
    except OSError as exc:
        # Dosya hâlâ eski hâlinde: taşınana kadar bellekteki durum geçerli (process_zone_commands)
        if zones:
            st.ui_remap_pending = zones if order is None else [{"magic": magic} for magic in order]
        log(f"Bölge durumları (ui_state) yazılamadı ({type(exc).__name__}); yeniden denenecek.", "ERROR")
    if zones:
        st.zone_order_known = True
        _record_order(st, magics)
    # Korunan ve is_active'ten gelen duraklar yeni değildir (resolve_zone_states)
    st.applied_zone_states = dict(st.active_zones_state)


def _record_order(st, magics):
    """ui_state'in hangi bölge sırasına ait olduğunu yazar; yazılamazsa sonraki ayar okumasında denenir."""
    if not st.zone_order_known or st.ui_remap_pending is not None or st.recorded_zone_order == magics:
        return
    try:
        record_zone_order(get_ui_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default")), magics)
    except OSError:
        return
    st.recorded_zone_order = magics


def _remap_file(old_zones, new_zones):
    """ui_state dosyasını yeni sıraya taşır; Windows'ta başka süreç dosyayı o an açık tutuyorsa
    os.replace reddedilir → kısa tekrar. Dönüş: başarılı (veya gerek yok) mu."""
    path = get_ui_state_path(os.environ.get("ACTIVE_ACCOUNT_ID", "default"))
    for attempt in range(3):
        try:
            remap_ui_states(path, old_zones, new_zones)
            return True
        except OSError:
            if attempt < 2:
                time.sleep(0.05)
    return False


def rekey_zone_state(st, old_zones, new_zones, log=None):
    """Bölge listesinin sırası değiştiyse (bölge silindi) motorun sıraya bağlı durumunu taşır.

    Bot her turda ayarları yeniden okur (wrappers.load_dynamic_settings). Bölge silinince
    arkadakiler bir sıra öne kayar; bellekteki durum (aktif bölge, PAUSE/AUTO_CLEAR, fraktal
    takibi, red sayaçları...) eski sırayla kalırsa komşu bölge silinenin durumunu devralırdı:
    ör. silinen aktif bölge yerine komşusu "aktif" sayılır, kurs onun aralığı dışındaysa
    bölge çıkışı (clear_on_exit) onun emirlerini siler. Eşleştirme magic üzerindendir (ENG-27);
    silinen bölgenin durumu düşer. ui_state dosyası da aynı turda taşınır; taşınamazsa
    (st.ui_remap_pending) dosya okunmaz ve her ayar okumasında yeniden denenir.
    Dönüş: bellekteki durum taşındı mı.
    """
    old_magics = zone_magics(old_zones)
    new_index = zone_index_by_magic(new_zones)
    # İlk okuma (sıra bilinmiyor) veya her bölge yerinde (yalnızca sona ekleme): taşınacak bir şey yok
    changed = not all(new_index.get(m) == i for i, m in enumerate(old_magics))

    if changed:
        def moved(idx):
            if isinstance(idx, int) and 0 <= idx < len(old_magics):
                return new_index.get(old_magics[idx])
            return None

        # Yerinde güncellenir: döngü bu sözlüklerin kendisini motora verir
        for name in _INDEX_KEYED_STATE:
            table = getattr(st, name)
            rekeyed = {moved(k): v for k, v in table.items() if moved(k) is not None}
            table.clear()
            table.update(rekeyed)
        active = {moved(i): sym for i, sym in st.active_zones.items() if moved(i) is not None}
        st.active_zones.clear()
        st.active_zones.update(active)
        # (bölge, ...) anahtarlı tablolar: anında giriş freni, tek seferlik fraktal logları
        for table in (st.instant_entry_sent, st.fractal_logged):
            rekeyed = {(moved(k[0]), *k[1:]): v for k, v in table.items()
                       if isinstance(k, tuple) and k and moved(k[0]) is not None}
            table.clear()
            table.update(rekeyed)

    if changed or st.ui_remap_pending is not None:
        # Dosya hâlâ ilk başarısız taşımadan önceki sıradaysa oradan taşı
        file_order = st.ui_remap_pending if st.ui_remap_pending is not None else old_zones
        st.ui_states_seen = None  # içeriği eski sıradaydı
        if _remap_file(file_order, new_zones):
            st.ui_remap_pending = None
        else:
            if st.ui_remap_pending is None and log:
                log("Bölge durumları (ui_state) yeni sıraya taşınamadı; dosya taşınana kadar "
                    "bellekteki durum geçerli, her turda yeniden deneniyor.", "ERROR")
            st.ui_remap_pending = file_order

    _record_order(st, zone_magics(new_zones))

    if changed and log:
        log(f"🔀 Bölge listesi değişti: motor durumu magic'e göre yeni sıraya taşındı "
            f"({old_magics} → {zone_magics(new_zones)}).")
    return changed
