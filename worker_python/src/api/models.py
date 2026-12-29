import json
import re
from pydantic import BaseModel, Field, StrictBool, field_validator, model_validator
from typing import Any, Literal, Optional

from src.api.helpers import canonical_login
from src.utils.formation_history_db import is_ended


class AccountModel(BaseModel):
    id: str
    account_name: str
    env_type: str = "DEMO"
    login: int
    # Oluştururken zorunlu; güncellemede boş/eksik = kayıtlı şifre korunur (bkz. accounts.py)
    password: Optional[str] = ""
    server: str
    mt5_path: Optional[str] = ""
    notes: Optional[str] = Field(default="", max_length=1000)  # ACC-02; formdaki maxLength ile aynı
    # Hesabın sahibi (kullanıcı kimliği); boş = yöneticiye ait. Kullanıcı olarak oluştururken
    # sunucu kendi kimliğini yazar, yalnızca yönetici değiştirebilir (bkz. accounts.py)
    owner: Optional[str] = None

    @field_validator("id")
    @classmethod
    def _id_digits_only(cls, value: str) -> str:
        # Kimlik dosya adlarında/yollarında kullanılır (settings_<id>, logs/<id>): yalnızca
        # rakam (MT5 login'i); ".." veya "*" gibi değerler yol gezinme/glob açığı olurdu
        if not (value.isascii() and value.isdigit()):
            raise ValueError("id must be digits only (MT5 login)")
        return value

    @field_validator("login", mode="before")
    @classmethod
    def _login_canonical(cls, value: Any) -> int:
        # Tek biçim (1227-A3.10): farklı yazılan aynı giriş çakışma denetimini geçiyordu
        login = canonical_login(value)
        if login is None:
            raise ValueError("login must be a positive number (MT5 login)")
        return login


class UserCreate(BaseModel):
    name: str = Field(min_length=1, max_length=40)

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be empty")
        return value


class SettingsPayload(BaseModel):
    settings: dict
    # SET-08: sayfanın yüklediği ayar sürümü; yalnız bölge listesi gönderen kayıtta zorunlu
    revision: str | None = None


class SymbolSettings(BaseModel):
    """Ayar kaydındaki sembol (ZON-19): kurulumlarını (eski bölgeler) gruplar.

    Yalnızca yapı denetlenir; kurulum alanları serbesttir (motor varsayılanları kendisi tamamlar).
    """
    symbol: str
    setups: list[dict]


class ZonePayload(BaseModel):
    """Tek bölgenin kaydı (ZON-11): `zone` bütün alanlarıyla (yoksa eklenir) ya da yalnız `is_active`.

    `existing`: sayfa bu bölgeyi sunucudan yüklemiş ya da daha önce kaydetmiş; listede yoksa başka yerde silinmiştir ve
    geri eklenmez. Alan yoksa (eski arayüz) bilinmeyen bölge eklenir."""
    id: str = Field(min_length=1)
    zone: dict | None = None
    existing: StrictBool | None = None
    is_active: StrictBool | None = None

    @model_validator(mode="after")
    def _one_change(self):
        if (self.zone is None) == (self.is_active is None):
            raise ValueError("exactly one of zone or is_active")
        if self.zone is not None and (self.zone.get("id") != self.id or not isinstance(self.zone.get("symbol"), str)):
            raise ValueError("zone needs the same id and a symbol")
        return self


class ActionRequest(BaseModel):
    account_id: str
    action: str
    payload: dict = {}


class FavoritesModel(BaseModel):
    """FRM-28: /formasyon favori ürünleri; sıra korunur, tekrarlar atılır."""
    symbols: list[str] = Field(max_length=200)

    @field_validator("symbols")
    @classmethod
    def _clean_symbols(cls, value: list[str]) -> list[str]:
        seen: list[str] = []
        for item in value:
            if not 1 <= len(item) <= 40 or item != item.strip():
                raise ValueError("symbol must be 1-40 characters without outer spaces")
            if item not in seen:
                seen.append(item)
        return seen



# ── FRM-54: Formasyon geçmiş kaydı ───────────────────────────────────────
HISTORY_FORMS = ("ABCD", "GAR", "BAT", "BUT", "CRB", "CYP", "CDT", "LIB", "OBO", "TDF", "2618")
HISTORY_SET_KEY = re.compile(r"^[A-Za-z0-9_.:|/+-]{1,200}$")
HISTORY_JSON_MAX = 4000  # points, run, settings: sıkıştırılmış JSON boyutu (bayt)

_Number = Field(allow_inf_nan=False)


def _small_json(value: object, name: str) -> object:
    if len(json.dumps(value, separators=(",", ":")).encode("utf-8")) > HISTORY_JSON_MAX:
        raise ValueError(f"{name} too large")
    return value


class HistoryTradeModel(BaseModel):
    """Bir girilmiş işlem; `key` = form|tf|symbol|side|entryTime|entry (istemci kurar)."""
    key: str = Field(min_length=1, max_length=300)
    symbol: str = Field(min_length=1, max_length=40)
    form: Literal["ABCD", "GAR", "BAT", "BUT", "CRB", "CYP", "CDT", "LIB", "OBO", "TDF", "2618"]
    tf: Literal["M15", "H1", "H4", "D1"]
    side: Literal["buy", "sell"]
    rule_version: int = Field(ge=1, le=10000)
    points: dict
    entry: float = Field(allow_inf_nan=False)
    stop: float = Field(allow_inf_nan=False)
    tp1: Optional[float] = Field(default=None, allow_inf_nan=False)
    tp2: Optional[float] = Field(default=None, allow_inf_nan=False)
    tp_big: Optional[float] = Field(default=None, allow_inf_nan=False)
    run: Optional[dict] = None
    entry_time: int = Field(ge=0)
    valid_at: int = Field(ge=0)
    # target: tek hedefli işlemde hedef alındı, işlem bitti (1203-P1.1)
    status: Literal["open", "tp1", "tp12", "tp123", "stopped", "breakeven", "target"]
    big_open: bool = False
    reentry_open: bool = False
    end_time: Optional[int] = Field(default=None, ge=0)
    stop_by: Optional[Literal["close", "wick"]] = None
    result_r: Optional[float] = Field(default=None, allow_inf_nan=False)
    partial: bool = False
    checked_to: int = Field(ge=0)

    @field_validator("symbol")
    @classmethod
    def _symbol(cls, value: str) -> str:
        if value != value.strip():
            raise ValueError("symbol must not have outer spaces")
        return value

    @field_validator("points", "run")
    @classmethod
    def _json_size(cls, value, info):
        return value if value is None else _small_json(value, info.field_name)

    @model_validator(mode="after")
    def _consistent(self):
        ended = is_ended(self.status, self.big_open, self.reentry_open)
        if ended and self.end_time is None:
            raise ValueError("an ended trade needs end_time")
        if (self.big_open or self.reentry_open) and self.status != "tp12":
            raise ValueError("big_open and reentry_open are only valid with tp12")
        if self.end_time is not None and self.end_time < self.entry_time:
            raise ValueError("end_time before entry_time")
        return self


class HistorySyncModel(BaseModel):
    """Bir ürünün tarama sonucu: kayıtlar ve taranan aralık. `complete_to` = verinin eksiksiz olduğu son an."""
    set_key: str
    settings: dict
    symbol: str = Field(min_length=1, max_length=40)
    versions: dict[str, int] = Field(min_length=1, max_length=len(HISTORY_FORMS))
    scanned_from: int = Field(ge=0)
    scanned_to: int = Field(ge=0)
    complete_to: int = Field(ge=0)
    trades: list[HistoryTradeModel] = Field(max_length=500)

    @field_validator("set_key")
    @classmethod
    def _set_key(cls, value: str) -> str:
        if not HISTORY_SET_KEY.match(value):
            raise ValueError("invalid set_key")
        return value

    @field_validator("settings")
    @classmethod
    def _settings(cls, value: dict) -> dict:
        return _small_json(value, "settings")  # type: ignore[return-value]

    @field_validator("versions")
    @classmethod
    def _versions(cls, value: dict[str, int]) -> dict[str, int]:
        for form, version in value.items():
            if form not in HISTORY_FORMS or not 1 <= version <= 10000:
                raise ValueError("invalid versions")
        return value

    @model_validator(mode="after")
    def _range(self):
        if not self.scanned_from <= self.complete_to <= self.scanned_to:
            raise ValueError("need scanned_from <= complete_to <= scanned_to")
        for t in self.trades:
            if t.symbol != self.symbol:
                raise ValueError("trade symbol differs from request symbol")
            if t.form not in self.versions:
                raise ValueError("trade form missing in versions")
        return self


# ── FRM-77: "İşleme girdim" işaretleri (kullanıcıya bağlı, entered_trades.sqlite) ──────────────────────

ENTERED_FORMS = ("ABCD", "GAR", "BAT", "BUT", "CRB", "CYP", "CDT", "LIB", "OBO", "TDF", "2618")


class EnteredTradeModel(BaseModel):
    """Emir işareti (`order`), işlem işareti (`trade`) ya da "Hayır" cevabı (`state=declined`). Anahtar: order → `order_key`, trade → `trade.key`."""
    kind: Literal["order", "trade"]
    state: Literal["entered", "declined"]
    source: Literal["card", "chart", "mt5"]
    marked_at: int = Field(ge=0)
    order_key: Optional[str] = Field(default=None, min_length=1, max_length=300)
    symbol: Optional[str] = Field(default=None, min_length=1, max_length=40)
    form: Optional[Literal["ABCD", "GAR", "BAT", "BUT", "CRB", "CYP", "CDT", "LIB", "OBO", "TDF", "2618"]] = None
    tf: Optional[Literal["M15", "H1", "H4", "D1"]] = None
    side: Optional[Literal["buy", "sell"]] = None
    order_price: Optional[float] = Field(default=None, allow_inf_nan=False)
    trade: Optional[HistoryTradeModel] = None

    @model_validator(mode="after")
    def _by_kind(self):
        if self.kind == "order":
            missing = [n for n in ("order_key", "symbol", "form", "tf", "side", "order_price") if getattr(self, n) is None]
            if missing:
                raise ValueError(f"an order mark needs {', '.join(missing)}")
            if self.trade is not None:
                raise ValueError("an order mark has no trade")
            if self.state != "entered":
                raise ValueError("an order mark cannot be declined")
        elif self.trade is None:
            raise ValueError("a trade mark needs trade")
        return self


class EnteredFillModel(BaseModel):
    """Emir işaretinin dolması: `order_key` işareti `trade.key` işlem işaretine taşır; `filled_at` = giriş mumunun kapanışı."""
    order_key: str = Field(min_length=1, max_length=300)
    trade: HistoryTradeModel
    filled_at: int = Field(ge=0)


class EnteredOrderPriceModel(BaseModel):
    key: str = Field(min_length=1, max_length=300)
    price: float = Field(allow_inf_nan=False)


class EnteredKeepModel(BaseModel):
    """"Eski yerde kalsın": `price` ist der neue Einstieg, auf den der Nutzer schon geantwortet hat."""
    key: str = Field(min_length=1, max_length=300)
    price: float = Field(allow_inf_nan=False)


class EnteredStatusModel(BaseModel):
    key: str = Field(min_length=1, max_length=300)
    status: Literal["open", "tp1", "tp12", "tp123", "stopped", "breakeven", "target"]
    big_open: bool = False
    reentry_open: bool = False
    end_time: Optional[int] = Field(default=None, ge=0)
    stop_by: Optional[Literal["close", "wick"]] = None
    result_r: Optional[float] = Field(default=None, allow_inf_nan=False)
    result_pips: Optional[float] = Field(default=None, allow_inf_nan=False)
    checked_to: int = Field(ge=0)

    @model_validator(mode="after")
    def _consistent(self):
        if (self.big_open or self.reentry_open) and self.status != "tp12":
            raise ValueError("big_open and reentry_open are only valid with tp12")
        if is_ended(self.status, self.big_open, self.reentry_open) and self.end_time is None:
            raise ValueError("an ended trade needs end_time")
        return self


class EnteredStatusBatchModel(BaseModel):
    items: list[EnteredStatusModel] = Field(max_length=500)


class EnteredExitModel(BaseModel):
    """"İşlemden çıktım": işlemi verilen fiyat ve zamanla bitirir."""
    key: str = Field(min_length=1, max_length=300)
    price: float = Field(allow_inf_nan=False)
    time: int = Field(ge=0)
    # null: das Symbol hat keine Pip-Größe (nicht 3 oder 5 Nachkommastellen); die Anzeige rechnet den Preisabstand
    result_pips: Optional[float] = Field(default=None, allow_inf_nan=False)


class EnteredKeyModel(BaseModel):
    key: str = Field(min_length=1, max_length=300)


MAX_TICKET = 2**63 - 1  # SQLite INTEGER sınırı: daha büyük bilet 500 yerine 422 alır


class PositionLinkModel(BaseModel):
    """FRM-79: Bir MT5 pozisyonunun ya da emrinin formasyon bağı. `key` boş = formasyonsuz (`declined`: kendiliğinden bağlama kapalı)."""
    account_id: str = Field(min_length=1, max_length=100)
    ticket: int = Field(ge=1, le=MAX_TICKET)
    key: Optional[str] = Field(default=None, min_length=1, max_length=300)
    declined: bool = False
    manual: bool = False

    @model_validator(mode="after")
    def _consistent(self):
        if self.key is not None and self.declined:
            raise ValueError("a linked ticket cannot be declined")
        if self.key is None and not self.declined:
            raise ValueError("a link without key must be declined")
        if self.key is None and self.manual:
            raise ValueError("manual needs a key")
        return self


class PositionModel(BaseModel):
    ticket: int
    symbol: str
    side: Literal["buy", "sell"]
    volume: float
    price_open: float
    time: int
    profit: float


class PendingOrderModel(BaseModel):
    ticket: int
    symbol: str
    side: Literal["buy", "sell"]
    type: int
    volume: float
    price: float
    time: int


class ClosedPositionModel(BaseModel):
    ticket: int
    symbol: str
    side: Literal["buy", "sell"]
    volume: float
    price_open: float
    price_close: float
    time_open: int
    time_close: int
    profit: float
