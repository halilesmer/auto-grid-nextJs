# src/core/state.py
from dataclasses import dataclass, field
from typing import Dict, Set, Any
from src.core.spread_guard import SpreadGuard
from src.utils.bot_stops import no_stops
from src.utils.symbol_name import SymbolResolver


@dataclass
class GridState:
    spread_guard: SpreadGuard = field(default_factory=SpreadGuard)
    zones: list = field(default_factory=list)
    loop_interval_seconds: float = 3.0
    active_symbols: Set[str] = field(default_factory=set)
    symbol_infos: Dict[str, Any] = field(default_factory=dict)
    # Ayardaki sembol adı → brokerın adı (1227-A3.48)
    symbol_names: SymbolResolver = field(default_factory=SymbolResolver)

    filling_mode: Dict[str, Any] = field(default_factory=dict)
    # Bölge indeksi → sembol (girilmiş bölgeler; aynı sembolün bölgeleri aynı anda çalışır)
    active_zones: Dict[int, str] = field(default_factory=dict)
    active_zones_state: Dict[int, str] = field(default_factory=dict)
    consecutive_errors: Dict[str, int] = field(default_factory=dict)
    # Pozisyon ID → açan emrin ilk hacmi (history_orders_get önbelleği, bkz. grid_orders)
    opening_volumes: Dict[int, float] = field(default_factory=dict)
    # Bölge → uyarı verildiğindeki pozisyon sayısı (max pozisyon uyarısı her döngü tekrarlanmasın)
    limit_warned_zones: Dict[int, int] = field(default_factory=dict)
    # Sembol → tick değeri 0 iken terminalden hesaplanan "1 lot, 1,0 fiyat" değeri (grid_execution/config)
    terminal_point_values: Dict[str, float] = field(default_factory=dict)
    # Bölge → loglanan geçersiz ayar nedeni: ızgara adımı, fiyat aralığı... (aynı satır her döngü yazılmasın)
    invalid_step_logged: Dict[int, str] = field(default_factory=dict)
    # Bölge → loglanan "kâr al 0" uyarısı (bir kez)
    no_take_profit_logged: Dict[int, str] = field(default_factory=dict)
    # Bilet → (TP, SL): fiyatın yanlış tarafında kalan TP/SL için bir kez yazılan uyarı
    tpsl_blocked_logged: Dict[int, tuple] = field(default_factory=dict)
    # (bölge, yön) → son "anında giriş" piyasa emrinin zamanı (monotonic; tekrar gönderme freni)
    instant_entry_sent: Dict[tuple, float] = field(default_factory=dict)
    # Fraktal modu (grid_execution/fractal_entry.py):
    # bölge indeksi → {bilet: (işlenmiş-anahtarı, taraf "U"/"D", fraktal mum zamanı)} — botun gördüğü fraktal emirleri
    fractal_tracked: Dict[int, Dict[int, tuple]] = field(default_factory=dict)
    # Botun kendi iptal ettiği fraktal emirleri (kaybolan emir elle mi silindi, ayırt etmek için)
    fractal_own_cancels: Set[int] = field(default_factory=set)
    # "bölge_id:sembol:zaman_dilimi:taraf" → işlenmiş (dolmuş / elle silinmiş) fraktalların zamanları; dosyada kalıcı
    fractal_done: Dict[str, Set[int]] = field(default_factory=dict)
    fractal_done_loaded: bool = False
    # Kayıt bozuktu: {"until": bozukluk anı, "keys": [görünen fraktalları atlanmış anahtarlar]}; dosyada kalıcı
    fractal_rebuild: Any = None
    # Kayıt bu turda okunmak istendi (tur başına tek deneme) · bellekte dosyaya yazılmamış değişiklik var
    fractal_done_tried: bool = False
    fractal_done_dirty: bool = False
    # Okuma / yazma hatası loglandı (düzelene kadar bir kez)
    fractal_read_error_logged: bool = False
    fractal_write_error_logged: bool = False
    # Tekrarlanmasın diye bir kez yazılan fraktal log anahtarları
    fractal_logged: Dict[tuple, Any] = field(default_factory=dict)
    # Botun koyduğu bekleyen emirler: bilet → (bölge magic, konma zamanı monotonic, fiyat).
    # Bot silerse kayıt düşer; bot silmeden ve dolmadan kaybolan emir "dışarıdan silindi" sayılır
    # (grid_execution/vanished.py, emir seli freni).
    placed_orders: Dict[int, tuple] = field(default_factory=dict)
    # Sembol → monotonic bitiş: 10018 "Market closed" sonrası emir gönderilmez (ENG-32)
    market_closed_until: Dict[str, float] = field(default_factory=dict)
    # Sembol → monotonic bitiş: iptal 10018 ile reddedilince Mutlak Temizlik beklenir (ENG-33)
    cancel_closed_until: Dict[str, float] = field(default_factory=dict)
    # Bölge magic → (hedef yön, monotonic sonraki deneme): bölge çıkışında reddedilen pozisyon
    # kapatmaları (grid_order_manager.retry_exit_closes, ENG-10)
    exit_close_pending: Dict[int, tuple] = field(default_factory=dict)
    # Bölge magic → sembol: fiyatın içine girdiği bölgeler; çıkış yalnız bunlarda sayılır (1227-A3.5).
    # Yeniden başlatmadan sağ çıkar (core/saved_stops.py)
    entered_zones: Dict[int, str] = field(default_factory=dict)
    # Bölge → dışarıdan silinen emirlerin zamanları (monotonic, kayan pencere)
    vanished_times: Dict[int, list] = field(default_factory=dict)
    # Kaldırılan fraktal ek kurgularının emirleri için kullanıcı kararı: "delete" / "keep" / "" (bekliyor)
    # (ayarlardaki LEGACY_SETUP_ORDERS, src/core/legacy_setup_orders.py)
    legacy_setup_orders_mode: str = ""
    # Bölge → ui_state dosyasından son alınan durum. Bellekteki durak bundan farklıysa motor bölgeyi o zamandan
    # beri kendisi durdurdu (grid_zone_state.resolve_zone_states)
    applied_zone_states: Dict[int, str] = field(default_factory=dict)
    # Son okunan ui_state dosyası: (kimliği, içeriği)
    ui_states_seen: Any = None
    # Bölge → dosyaya henüz yazılamayan durak (PAUSE / AUTO_CLEAR); yazılana kadar eski dosyanın önündedir
    unsaved_zone_stops: Dict[int, str] = field(default_factory=dict)
    zone_write_error_logged: Any = None
    # Telefon STOP'unun durdurduğu bölgelerin magic'leri: START yalnız bunları açar (1227-A3.45, core/saved_stops.py)
    remote_zones: Set[int] = field(default_factory=set)
    # Bölge silindi ama ui_state dosyası yeni sıraya taşınamadı: eski bölge listesi (taşınana kadar
    # dosya okunmaz, her ayar okumasında yeniden denenir; grid_zone_state.rekey_zone_state)
    ui_remap_pending: Any = None
    # Başlangıçta bölge durumları okundu, dosyanın sırası biliniyor (grid_zone_state.restore_zone_states)
    zone_order_known: bool = False
    # Bot başlarken ayarlar okunamadı: bölge durumları ilk ayar okumasında alınacak (wrappers)
    zone_restore_pending: bool = False
    # ui_state için diske yazılan bölge sırası (magic'ler; None: yazılmadı)
    recorded_zone_order: Any = None
    # Diskteki kalıcı durdurmalar (core/saved_stops.py)
    saved_stops: dict = field(default_factory=no_stops)
    stops_error_logged: Any = None
    # Netting hesapta bir sembolün birden çok kurgusu: loglanan son mesaj (her tur tekrar loglanmaz)
    netting_conflict_logged: Any = None
    # Hesap tutmadığı için yarıda kesilen tur: loglanan son mesaj (her tur tekrar loglanmaz)
    account_abort_logged: Any = None
    # Başlangıçta okunan hesap türü (account_info.margin_mode; None: bilinmiyor)
    account_margin_mode: Any = None

    is_running: bool = False
    initial_cleanup_done: bool = False
    connection_lost: bool = False
    remote_paused: bool = False

    remote_command_prefix: str = "GRID:"
    remote_signal_stop_price: float = 1.0
    remote_signal_start_price: float = 2.0
    remote_signal_volume: float = 0.01

    BASE_MAGIC_NUMBER: int = 200000
    MARKET_CLOSED_CHECK_INTERVAL: int = 60

    @property
    def broker_clock(self):
        """Broker saat farkının tek kaynağı; spread korumasıyla aynı ömürde (yeniden başlatmada sıfırlanır)."""
        return self.spread_guard.broker_clock

    def reset(self):
        self.spread_guard = SpreadGuard()
        self.symbol_names = SymbolResolver()
        self.active_zones_state.clear()
        self.consecutive_errors.clear()
        self.opening_volumes.clear()
        self.limit_warned_zones.clear()
        self.invalid_step_logged.clear()
        self.no_take_profit_logged.clear()
        self.terminal_point_values.clear()
        self.tpsl_blocked_logged.clear()
        self.instant_entry_sent.clear()
        self.fractal_tracked.clear()
        self.fractal_own_cancels.clear()
        self.fractal_done.clear()
        self.fractal_done_loaded = False
        self.fractal_rebuild = None
        self.fractal_done_tried = False
        self.fractal_done_dirty = False
        self.fractal_read_error_logged = False
        self.fractal_write_error_logged = False
        self.fractal_logged.clear()
        self.placed_orders.clear()
        self.market_closed_until.clear()
        self.exit_close_pending.clear()
        self.entered_zones.clear()
        self.vanished_times.clear()
        self.applied_zone_states.clear()
        self.ui_states_seen = None
        self.unsaved_zone_stops.clear()
        self.zone_write_error_logged = None
        self.remote_zones.clear()
        self.ui_remap_pending = None
        self.zone_order_known = False
        self.zone_restore_pending = False
        self.recorded_zone_order = None
        self.saved_stops = no_stops()
        self.stops_error_logged = None
        self.netting_conflict_logged = None
        self.account_abort_logged = None
        self.account_margin_mode = None
        self.is_running = False
        self.initial_cleanup_done = False
        self.connection_lost = False
        self.active_zones.clear()


state = GridState()
