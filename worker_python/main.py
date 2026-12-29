import logging
import os
import traceback
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from src.api import api_router
from src.api import auth as _auth
from src.api.auth import API_KEY_HEADER, authenticate, redact_api_key
from src.api.body_limit import BodyLimitMiddleware
from src.api.ws_server import WS_MAX_MESSAGE_BYTES, router as ws_router


class _NoisyEndpointFilter(logging.Filter):
    """Frontend pollt /api/logs mehrmals pro Sekunde - das erschlaegt die Konsole
    und versteckt echte Fehler. Andere Zugriffe bleiben sichtbar."""

    def filter(self, record: logging.LogRecord) -> bool:
        return "/api/logs" not in record.getMessage()


class _RedactApiKeyFilter(logging.Filter):
    """WebSocket anahtarı sorgu parametresiyle gelir (?api_key=...); uvicorn bunu
    istek yoluyla birlikte loglar. Anahtar konsola/log dosyasına düşmesin."""

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        if "api_key=" in message:
            record.msg = redact_api_key(message)
            record.args = None
        return True


logging.getLogger("uvicorn.access").addFilter(_NoisyEndpointFilter())
for _logger_name in ("uvicorn.access", "uvicorn.error"):
    logging.getLogger(_logger_name).addFilter(_RedactApiKeyFilter())

app = FastAPI(title="ChartFo API")
# İlk eklenen = en içteki katman: önce anahtar denetlenir, 413 yanıtı CORS başlıklarını alır
app.add_middleware(BodyLimitMiddleware)


@app.on_event("startup")
async def _startup_maintenance():
    """Eski sürümle çalışan botları arka planda yeni kodla yeniden başlatır (API'yi bekletmez),
    Stop edilmemiş botları (ör. VPS reboot sonrası) devam ettirir, çöken/asılı botları yeniden
    başlatan bekçiyi (watchdog) ve otomatik güncellemeyi çalıştırır."""
    import asyncio
    from src.api.bot_control import startup_maintenance
    from src.utils.auto_updater import run_auto_updater
    from src.utils.bot_watchdog import load_persisted, run_watchdog
    from src.utils.elevation import ELEVATED_HINT, is_elevated

    if is_elevated():
        # Konsolda kimse okumuyor, ama logs/worker_console.log'u VPS sayfası gösteriyor
        print(f"🔴 WARNING: {ELEVATED_HINT}")
    if not _auth.WORKER_API_KEY:
        if _auth.api_key_required():
            print(
                "⚠️ WARNING: WORKER_API_KEY ayarlı değil ama kullanıcılar var - anahtarsız istekler reddedilir "
                "ve kimse yönetici (admin) değil. WORKER_API_KEY'i ayarlayın. Bkz. docs/mehrbenutzer.md"
            )
        else:
            print(
                "⚠️ WARNING: WORKER_API_KEY ayarlı değil - /api/*, /docs ve /ws/stream kimlik doğrulamasız, "
                "tünel adresini bilen herkes erişebilir. Bkz. docs/windows_start_guide.md"
            )

    # Liste burada (senkron) okunur: bakım thread'i başlamadan gelen bir /start dosyayı
    # sadece kendi hesabıyla ezmesin
    persisted = load_persisted()
    loop = asyncio.get_running_loop()
    loop.create_task(asyncio.to_thread(startup_maintenance, persisted))
    app.state.watchdog_task = loop.create_task(run_watchdog())
    app.state.auto_update_task = loop.create_task(run_auto_updater())
    from src.utils.worker_obs import start_heartbeat
    app.state.heartbeat = start_heartbeat(loop)  # 1109-R5: Thread-/Schleifen-Verspaetung loggen
    from src.utils.formation_alarm import start_if_enabled
    app.state.formation_alarm = start_if_enabled()  # FRM-81: nur mit FORMATION_ALARM_WORKER=1
    from src.utils.telegram_bot import start_if_configured as start_telegram
    app.state.telegram = start_telegram()  # FRM-82: nur mit TELEGRAM_BOT_TOKEN

@app.on_event("shutdown")
def force_shutdown():
    """Uvicorn kapandıktan sonra asılı kalan MT5/Bot thread'lerini zorla öldürür."""
    os._exit(0)

@app.middleware("http")
async def _unhandled_error_as_json(request: Request, call_next):
    """Beklenmeyen hataları JSON olarak döndürür.

    CORS middleware'inden ÖNCE eklenir (yani onun içinde çalışır); böylece 500
    yanıtı da CORS başlıklarını alır. Aksi halde tarayıcı yanıtı engelliyor ve
    arayüz gerçek hata yerine "worker not reachable" gösteriyordu.
    """
    try:
        return await call_next(request)
    except Exception as exc:
        traceback.print_exc()
        return JSONResponse(
            status_code=500,
            content={"detail": f"Worker error in {request.url.path}: {type(exc).__name__}: {exc}"},
        )


@app.middleware("http")
async def _require_api_key(request: Request, call_next):
    """WORKER_API_KEY ayarlıysa (veya kullanıcı varsa) her HTTP isteğinde `X-API-Key` başlığını zorunlu kılar.

    Yalnız /api değil: FastAPI'nin /docs, /redoc ve /openapi.json sayfaları da (ileride eklenen her adres de) korunur.

    CORS middleware'inden ÖNCE eklenir (onun içinde çalışır): 401 yanıtı da CORS
    başlıklarını alır ve preflight (OPTIONS) istekleri başlık taşımadığı için serbesttir.
    WebSocket'ler buradan geçmez; onlar ws_server.py içinde kontrol edilir.
    """
    if request.method != "OPTIONS":
        # Anahtarın sahibi (yönetici/kullanıcı) sonraki katmanlara taşınır (bkz. access.py)
        principal = authenticate(request.headers.get(API_KEY_HEADER))
        if principal is None:
            return JSONResponse(status_code=401, content={"detail": "Invalid or missing API key"})
        request.state.principal = principal
    return await call_next(request)


allowed_origins = [
    o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()
]

# Tarayıcı preflight (OPTIONS) yanıtını bu kadar saniye önbelleğe alır (Chrome en çok 2 saat tutar; 1202-A12.8)
CORS_MAX_AGE = 7200


def add_cors_middleware(target_app, origins):
    """CORS katmanını ekler. Testler taze bir uygulama ile iki dalı da çağırabilsin diye ayrı işlev."""
    # KÖK NEDEN ÇÖZÜMÜ: allow_origins=["*"] iken allow_credentials=True OLAMAZ (Network Error verir!)
    if "*" in origins:
        target_app.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_credentials=False,
            allow_methods=["*"],
            allow_headers=["*"],
            max_age=CORS_MAX_AGE,
        )
    else:
        target_app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            max_age=CORS_MAX_AGE,
        )


add_cors_middleware(app, allowed_origins)

# Mum ve deal yanıtları büyük olabilir (50.000 mum)
app.add_middleware(GZipMiddleware, minimum_size=2048)

app.include_router(api_router, prefix="/api")
app.include_router(ws_router, prefix="/ws")

def resolve_worker_host() -> str:
    """Adres, auf der uvicorn lauscht (1202-A12.1.8). Standard nur lokal: cloudflared, Watchdog und
    vps.ps1 sprechen 127.0.0.1:8000 an; ein offener Port nach aussen waere nur durch die Firewall
    geschuetzt. WORKER_HOST=0.0.0.0 oeffnet ihn wieder (z. B. Zugriff aus dem LAN)."""
    return (os.getenv("WORKER_HOST") or "").strip() or "127.0.0.1"


if __name__ == "__main__":
    import uvicorn
    from src.utils.self_updater import SUPERVISED_ENV

    if os.getenv(SUPERVISED_ENV) == "1":
        # VPS: konsol çıktısı ayrıca logs/worker_console.log'a (Mac'teki VPS sayfası okur)
        from src.utils.console_tee import install as install_console_tee

        install_console_tee()
    uvicorn.run("main:app", host=resolve_worker_host(), port=8000, reload=os.getenv("ENV") == "development",
                ws_max_size=WS_MAX_MESSAGE_BYTES)
