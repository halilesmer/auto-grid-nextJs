from fastapi import APIRouter
from src.api.accounts import router as accounts_router
from src.api.settings import router as settings_router
from src.api.ui_state import router as ui_state_router
from src.api.logs import router as logs_router
from src.api.market import router as market_router
from src.api.bot_control import router as bot_control_router
from src.api.symbols import router as symbols_router
from src.api.system import router as system_router
from src.api.users import router as users_router
from src.api.favorites import router as favorites_router
from src.api.formation_history import router as formation_history_router
from src.api.entered_trades import router as entered_trades_router
from src.api.ui_prefs import router as ui_prefs_router
from src.api.user_prefs import router as user_prefs_router
from src.api.media import router as media_router
from src.api.news import router as news_router
from src.api.telegram import router as telegram_router
from src.api.formation_alarm_history import router as formation_alarm_history_router

from src.api.backtest_presets import router as backtest_presets_router
from src.api.backtest_reports import router as backtest_reports_router

api_router = APIRouter()

api_router.include_router(accounts_router)
api_router.include_router(settings_router)
api_router.include_router(ui_state_router)
api_router.include_router(logs_router)
api_router.include_router(market_router)
api_router.include_router(bot_control_router)
api_router.include_router(symbols_router)
api_router.include_router(system_router)
api_router.include_router(users_router)
api_router.include_router(favorites_router)
api_router.include_router(formation_history_router)
api_router.include_router(entered_trades_router)
api_router.include_router(ui_prefs_router)
api_router.include_router(user_prefs_router)
api_router.include_router(media_router)
api_router.include_router(news_router)
api_router.include_router(telegram_router)
api_router.include_router(formation_alarm_history_router)
api_router.include_router(backtest_presets_router)
api_router.include_router(backtest_reports_router)

__all__ = ["api_router"]