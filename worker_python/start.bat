@echo off
REM Startet den Worker (mit Absturz-Watchdog, ohne --reload) in einem eigenen Fenster.
REM Der Cloudflare-Tunnel laeuft als Windows-Dienst cloudflared und braucht hier nichts. Liegt bewusst in worker_python/, damit main.py
REM und .venv relativ dazu gefunden werden.
cd /d "%~dp0"

REM Alte Worker-/Watchdog-Instanzen (und Reste des frueheren ngrok) beenden (wurde start.bat zweimal gestartet,
REM blieb Port 8000 belegt). Bot-Prozesse und MT5-Terminal werden nicht angefasst.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cleanup_old_instances.ps1"

start "Uvicorn API" cmd /k "run_uvicorn_watchdog.bat"
