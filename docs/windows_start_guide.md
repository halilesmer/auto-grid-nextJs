# Windows Schnellstart-Anleitung (ChartFo)

Dieses System benötigt **2 aktive Konsolenfenster** sowie MetaTrader 5 im Hintergrund.

Auf dem VPS läuft nur der Worker. Das Frontend läuft lokal auf dem MacBook (`npm run dev:frontend` in `frontend_nextjs/`) oder öffentlich auf Vercel; es verbindet sich über die Tunnel-Adresse (Cloudflare Tunnel) und den API-Schlüssel des Workers, die im Browser eingegeben werden (Knopf „VPS verbinden“ oben rechts, oder ein Verbindungs-Link `#connect=…`) und nur dort (im `localStorage` dieses Browsers) gespeichert bleiben – nie auf dem Vercel-Server. `frontend_nextjs/.env.local` (`NEXT_PUBLIC_API_URL`/`NEXT_PUBLIC_WORKER_API_KEY`) ist nur noch der Startwert für die lokale Entwicklung, solange im Browser noch nichts gespeichert ist.

> **Schnellstart:** `worker_python\start.bat` öffnet das Worker-Fenster automatisch (Worker mit Absturz-Watchdog, ohne `--reload`). Der Tunnel ist der Windows-Dienst `cloudflared` und startet von selbst mit Windows (Einrichtung: Abschnitt „Cloudflare Tunnel“ unten). Schritt 1 unten ist der manuelle Weg.
>
> `start.bat` darf beliebig oft gestartet werden: Vorher beendet `cleanup_old_instances.ps1` alte Watchdog- und Worker-Instanzen (Port 8000) sowie Reste des früheren ngrok. Bot-Prozesse und das MT5-Terminal bleiben dabei unberührt. Beim Start ersetzt der Worker außerdem Bots, die noch mit einer älteren Code-Version laufen (z. B. nach `git pull`).
>
> **Wichtig:** `start.bat` und das MT5-Terminal mit denselben Rechten starten, am besten beide **ohne** „Als Administrator ausführen“. Prozesse und Dateien eines Admin-Prozesses kann der normale Worker weder beenden noch beschreiben.
>
> Laufen trotzdem Neustart-Schleifen, Worker, Bots oder MT5 mit Adminrechten (z. B. von einer älteren Aufgabe mit „höchsten Rechten“), zeigt die Seite „VPS“ eine rote Warnung mit PID und dem Knopf **„Admin-Prozesse beenden“**: Er beendet sie per SSH und startet den Worker ohne Adminrechte neu; der Worker setzt die Bots danach fort. `cleanup_old_instances.ps1` selbst kann solche Reste nicht beenden (es sieht nicht einmal ihre Befehlszeile), schreibt sie aber ins Worker-Log (`[Cleanup] !! …`). Ein Worker mit Adminrechten warnt beim Start und macht kein `git pull`.

---

## Schnellstart per Bootstrap (frischer VPS)

Auf einem frischen Windows-VPS (noch kein Git/Python/Repo) richtet ein einziger Befehl alles ein: Git, Python 3.11 und das VC++-Redistributable installieren (falls sie fehlen), Repo klonen, Python-Umgebung + `requirements.txt`, einen `WORKER_API_KEY` erzeugen, danach Auto-Login und die geplanten Aufgaben (wie `setup_vps.ps1`, siehe unten) und den Worker starten. Am Ende steht ein **Verbindungs-Link**, den man im Frontend öffnet oder in den Verbindungsdialog einfügt – fertig, ohne RDP-Herumklicken.

1. Per RDP anmelden, eine **Administrator-PowerShell** öffnen, dann:
   ```powershell
   irm https://raw.githubusercontent.com/halilesmer/auto-grid-nextJs/main/worker_python/ops/windows/bootstrap.ps1 | iex
   ```
2. Das Skript fragt – außer bei `-SkipAutoLogon` – nach dem Windows-Passwort (Auto-Login nach einem Neustart, wie bei `setup_vps.ps1`). Den Tunnel richtet es nur ein, wenn der Dienst `cloudflared` schon installiert ist (sonst zeigt es die Anleitung, siehe „Cloudflare Tunnel“ unten).
3. Am Ende erscheint der Verbindungs-Link (auch in der Zwischenablage): im Browser öffnen oder auf der Web-Oberfläche „VPS verbinden“ klicken und einfügen.
4. Nur noch **MT5 fehlt** (steht auch in der Ausgabe): MetaTrader 5 des Brokers installieren und einloggen, unter Extras → Optionen → Experten „Algorithmic Trading erlauben“ und unter Community „Python integration“ anhaken, MT5 einmal neu starten. Danach das MT5-Konto in der Web-Oberfläche anlegen.

Darf beliebig oft laufen (idempotent) – z. B. um `git`/Python auf einem zweiten VPS genauso einzurichten, oder erneut, falls ein Schritt beim ersten Mal scheiterte. Mit Parametern statt `irm | iex` (z. B. eigener Repo-Pfad):
```powershell
powershell -ExecutionPolicy Bypass -File .\bootstrap.ps1 -RepoPath C:\dev\auto-grid-nextJs -SkipAutoLogon
```
Ein weiteres Gerät verbinden oder der Schlüssel hat sich geändert: `worker_python\ops\windows\connect-link.ps1` erneut ausführen (baut denselben Link neu, ohne den Rest anzufassen).

Das Bootstrap-Skript richtet **keinen SSH-Zugang** ein (das macht `setup_vps.ps1 -PublicKey ...` separat, siehe unten) – Steuerung läuft über die Web-Oberfläche. Wie überall auf dem VPS: `git`/`pip` laufen dabei nie mit Adminrechten (eigene geplante Aufgabe mit `RunLevel Limited`), auch wenn das Bootstrap-Skript selbst eine Administrator-PowerShell braucht (Systeminstallationen, Registry, Aufgaben).

---

## Fernsteuerung vom Mac (empfohlen)

Nach einer **einmaligen** Einrichtung wird der VPS komplett vom Mac aus gesteuert: Seite **„VPS“** im lokalen Frontend (http://localhost:3000/vps). Dort gibt es Status (Worker, Tunnel, Bots, Version, Autostart), „Nach Updates suchen“, „Update & Neustart“, „Worker neu starten“, „Tunnel neu starten“, „VPS neu starten“ und die Logs. Kein RDP, kein Administrator-Fenster.

Was danach automatisch läuft:
- **Nach einem Reboot:** Windows meldet sich selbst an (Auto-Login), die Aufgabe `ChartFo-Start` startet `start.bat` (Worker); der Tunnel-Dienst `cloudflared` startet von selbst. Bots, die vorher liefen und nicht gestoppt wurden, startet der Worker wieder (auch LIVE). MT5 startet jeder Bot selbst.
- **Updates:** Der Worker prüft alle 5 Minuten `origin/main` und aktualisiert sich selbst (git pull, bei geändertem `requirements.txt` auch `pip install`), danach Neustart. Abschalten: `setx AUTO_UPDATE_MINUTES 0`, Intervall ändern: `setx AUTO_UPDATE_MINUTES 15`. Beides ohne `/M` und ohne Worker-Neustart: Der Worker liest den Wert vor jedem Lauf aus der Registry, ein neuer Wert greift spätestens nach dem laufenden Intervall. Ob es läuft, zeigt `auto_update` in `GET /api/system/worker/status` (`enabled`, `result`, `checked_at`).
- **Abstürze:** Der Worker hat eine Neustart-Schleife (`run_uvicorn_watchdog.bat`); der Dienst `cloudflared` startet sich bei einem Absturz nach 20 s selbst neu (`setup_tunnel.ps1`).
- **Selbstheilung (Tunnel-Watchdog):** Die Aufgabe `ChartFo-Tunnel` (`ops/windows/tunnel_watchdog.ps1`) prüft alle 5 Minuten **lokal**, ob der Dienst `cloudflared` läuft und `http://127.0.0.1:20241/ready` mit 200 antwortet (das kostet keinen Aufruf nach außen), und die **öffentliche** Adresse (`/api/system/platform`) einmal pro Stunde (`-PublicCheckMinutes`, Standard 60, 0 = nie). Wenn nicht und der Worker lokal antwortet, startet sie den Dienst neu (`Restart-Service`); antwortet auch der Worker nicht, startet sie den Worker über `ChartFo-Start`. Antwortet auch der Worker lokal nicht, startet sie nach **3 Fehlschlägen in Folge** (~15 min) den VPS neu – höchstens einmal pro Stunde und 3-mal in 24 h, die ersten 10 Minuten nach dem Start wird nichts unternommen. Kein Reboot, wenn er nicht helfen kann: Der Worker antwortet lokal (nur der Tunnel ist weg – ein Reboot würde die Bots stoppen und hängt am Auto-Login), oder der VPS kommt gar nicht ins Internet. Während ein Update läuft (`ChartFo-Update` oder `git` des Workers), macht er gar nichts. Das alles ohne Fernzugriff. Die Aufgabe läuft als S4U auch ohne angemeldete Sitzung. Scheitert das Auto-Login (z. B. Windows-Passwort geändert), zählt sie das als Fehlschlag und schreibt `KEINE SITZUNG` ins Log; Worker und MT5 laufen dann nicht, bis man sich per RDP anmeldet und `setup_vps.ps1 -SkipRepoOwnership` erneut ausführt (speichert das neue Passwort). **Alarm von außen (optional):** Mit der Benutzer-Variable `HEALTHCHECK_URL` (z. B. ein Ping-Link von healthchecks.io, `setx HEALTHCHECK_URL "<link>"`) meldet der Watchdog jede erfolgreiche Prüfung dorthin und schickt bei „keine Sitzung“ oder ab 3 Fehlschlägen `<link>/fail`. Bleiben die Pings aus – auch wenn der VPS ganz tot ist –, alarmiert der Dienst per E-Mail/App. Prüft sie länger als 15 Minuten nicht mehr, zeigt die Seite „VPS“ das an. Zustand/Log: `worker_python\data\tunnel_watchdog.json`, `logs\tunnel_watchdog.log` (Seite „VPS“: Tunnel-Kachel „Selbstheilung“ und Log-Tab „Tunnel“). Testlauf ohne Aktion: `powershell -ExecutionPolicy Bypass -File worker_python\ops\windows\tunnel_watchdog.ps1 -DryRun`. Abschalten: Aufgabe `ChartFo-Tunnel` in der Aufgabenplanung deaktivieren.

> **Umstellung eines bestehenden VPS (1225-A1.4):** Heißen die Aufgaben noch `AutoGrid-*`, benennt `ops\windows\rename_tasks.ps1` sie in einer Administrator-PowerShell um: erst `-DryRun` (zeigt nur an), dann ohne Schalter; zurück geht es mit `-Rollback`. Es löscht nichts (die alten Aufgaben werden deaktiviert) und startet oder beendet weder Worker noch Bots. Die MT5-Dienste und -Skripte mit dem alten Namen (`AutoGrid*.mq5`, Dateien `autogrid_…`) liest der Worker bis zu ihrem Austausch weiter. Beim Austausch den alten Dienst anhalten und den neuen starten.

> **Regel – Rechte:** `git` auf dem VPS **nie als Administrator** ausführen (auch nicht in einer Admin-PowerShell), Updates nur über das Dashboard bzw. die Seite „VPS“ (oder automatisch). Sonst gehören Dateien im Repo dem Administrator, der normale Worker kann sie nicht mehr überschreiben, und `git pull` bricht ab. Die Fernsteuerung hält sich selbst daran: Per SSH läuft nie `git`. Updates macht der Worker selbst oder die Aufgabe `ChartFo-Update`, beide mit normalen Rechten.

### Einmalige Einrichtung

1. **Mac – Schlüssel erzeugen** (ohne Passphrase, damit die Seite ohne Nachfrage verbinden kann):
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/autogrid_vps -N "" -C "autogrid-mac"
   cat ~/.ssh/autogrid_vps.pub
   ```
2. **VPS – einmal per RDP:** Das Repo mit dem normalen Benutzer auf den aktuellen Stand bringen (Dashboard → „Check for Updates“ → „Apply Update“). Scheitert das wegen Rechten („Permission denied“, „unable to unlink“), vorher in einer Administrator-PowerShell nur den Besitzer reparieren: `icacls C:\dev\auto-grid-nextJs /setowner <Benutzer> /T /C /Q`, dann das Update erneut über das Dashboard. Danach **PowerShell als Administrator** öffnen:
   ```powershell
   cd C:\dev\auto-grid-nextJs\worker_python\ops\windows
   powershell -ExecutionPolicy Bypass -File .\setup_vps.ps1 -PublicKey "ssh-ed25519 AAAA... autogrid-mac"
   ```
   Das Skript fragt einmal nach dem Windows-Passwort (für Auto-Login; es wird geprüft und als LSA-Secret gespeichert, nicht im Klartext). Es
   - installiert den OpenSSH-Server (nur Schlüssel-Login, Port 22),
   - trägt den Mac-Schlüssel ein,
   - gibt den Repo-Ordner wieder dem normalen Benutzer (repariert alte Admin-Dateien),
   - richtet Auto-Login ein und lässt das Windows-Passwort nicht mehr ablaufen (sonst passt das gespeicherte nach 42 Tagen nicht mehr; wer das Passwort selbst ändert, führt das Skript danach erneut aus),
   - entfernt bei MT5-Terminals (`terminal64.exe`) den Haken „Programm als Administrator ausführen“ und leert den Kompatibilitäts-Cache von Windows. Der Worker läuft ohne Adminrechte und startet MT5 selbst; mit dem Haken scheitert das mit `-10003` „IPC initialize failed, Process create failed“,
   - legt die Aufgaben `ChartFo-Start` (bei Anmeldung) und `ChartFo-Update` an, beide **ohne** höchste Rechte,
   - legt den Tunnel-Watchdog `ChartFo-Tunnel` an (alle 5 Minuten, siehe „Selbstheilung“ oben). Er läuft mit höchsten Rechten, nur damit der Reboot sicher klappt, und als S4U auch ohne angemeldete Sitzung; er ruft nie `git` auf und startet selbst keine Prozesse (den Worker nur über `ChartFo-Start`, den Tunnel über die Dienstverwaltung).

   Optionen: `-User <Name>` (Standard: aktueller Benutzer), `-SkipAutoLogon`, `-SkipRepoOwnership`, `-SkipTunnelWatchdog`. **Bestehender VPS:** Den Tunnel-Watchdog bekommt er mit einem erneuten Lauf in einer Administrator-PowerShell: `.\setup_vps.ps1 -SkipAutoLogon -SkipRepoOwnership` (mit `-PublicKey`, falls SSH schon eingerichtet ist). Das Skript darf beliebig oft laufen, z. B. nach einer neuen MT5-Installation. Liegt `start.bat` noch im Autostart-Ordner, dort entfernen.
3. **Firewall des VPS-Anbieters:** Port 22 (TCP) freigeben, falls der Anbieter eine eigene Firewall vor dem VPS hat. Am besten nur für die eigene IP.
4. **Mac – `frontend_nextjs/.env.local`** ergänzen (bewusst **ohne** `NEXT_PUBLIC_`, landet nie im Browser/Vercel):
   ```
   VPS_SSH_HOST=<Benutzer>@<VPS-IP>
   VPS_SSH_KEY=~/.ssh/autogrid_vps
   VPS_REPO_PATH=C:\dev\auto-grid-nextJs
   ```
   Test: `ssh -i ~/.ssh/autogrid_vps <Benutzer>@<VPS-IP> hostname`, danach `npm run dev:frontend` neu starten und die Seite „VPS“ öffnen.

Hinweise:
- Das RDP-Fenster künftig nur **schließen**, nicht abmelden. Bei einer Abmeldung enden MT5 und Worker (sie brauchen eine angemeldete Sitzung).
- Die Seite „VPS“ funktioniert nur im lokalen Frontend: Die Route `/api/vps/*` antwortet nur auf `localhost` und nur, wenn `VPS_SSH_HOST` gesetzt ist. Auf Vercel zeigt sie stattdessen einen Hinweis („nur lokal“) statt eines Fehlers – die Worker-Verbindung (Dashboard, Bots) läuft dort unabhängig davon über den Verbindungsdialog.
- **`-10003` „Process create failed“ nach einem Reboot:** `terminal64.exe` steht auf „Als Administrator ausführen“, der Worker (ohne Adminrechte) kann es nicht starten. `setup_vps.ps1` erneut ausführen (mit demselben `-PublicKey`; `-SkipAutoLogon -SkipRepoOwnership` sparen die Passwortabfrage und den Besitzer-Schritt). Wer den Registry-Eintrag unter `AppCompatFlags\Layers` von Hand löscht, muss danach `rundll32.exe apphelp.dll,ShimFlushCache` (als Administrator) ausführen, sonst bleibt der Fehler bis zum nächsten Reboot.
- Logs auf dem VPS: `worker_python\logs\worker_console.log` (Konsole des Workers), `logs\cloudflared.log` (Tunnel-Dienst), `logs\vps_update.log` (Updates über die Aufgabe), `logs\tunnel_watchdog.log` (Selbstheilung).
- **Analyse-Datenbank (`worker_python\data\market.sqlite`):** Kerzen, Deal-Archiv und Zonen-Register der Analyse-Seite (ANA-04/ANA-07). Der Worker sichert sie täglich und vor jeder Migration nach `data\backups\market-JJJJMMTT.sqlite` (die 7 neuesten bleiben). Größengrenze: `setx MARKET_DB_MAX_MB 10000` (Standard; darüber werden keine neuen Kerzen gespeichert). **Wiederherstellen:** Worker stoppen, dann im Ordner `worker_python` (normale Sitzung, nicht als Administrator) `.venv\Scripts\python -c "from src.utils import market_db; market_db.restore(r'data\backups\market-JJJJMMTT.sqlite')"` ausführen und den Worker starten. Die alte Datei bleibt als `market.sqlite.broken` liegen. Geht die Datei ganz verloren, baut der Worker sie leer neu auf; Kerzen kommen bei Bedarf wieder aus MT5, nur Deals, die MT5 nicht mehr hat, fehlen dann.

---

### Vorbereitung (Einmalig)
- **MetaTrader 5:** Muss geöffnet und eingeloggt sein.  
  `Extras` ➔ `Optionen` ➔ `Experten` ➔ **☑ Algorithmic Trading erlauben** aktivieren.  
  `Extras` ➔ `Optionen` ➔ `Community` ➔ **☑ Python-Integration** muss angehakt sein. Ohne diesen Dienst legt das Terminal keinen Kanal für Python an; der Worker meldet dann „… 'Python integration' kutusunu işaretleyin …“. Die Einstellung wirkt erst nach einem Neustart von MT5. Ein Terminal, das schon lief, arbeitet deshalb bis zum nächsten VPS-Neustart weiter; der Fehler fällt erst danach auf (so am 24.09.2026).

- **MetaTrader 5 installieren, wenn der VPS `download.terminal.free` nicht erreicht:** Auf manchen VPS ist das MetaQuotes-CDN blockiert (`mt5setup.exe` im Browser: `ERR_CONNECTION_TIMED_OUT`, `Test-NetConnection download.terminal.free -Port 443` schlägt fehl; `download.mql5.com` genauso). Die Broker-Server selbst sind dabei meist erreichbar. Vorgehen (so am 29.09.2026):
  1. `mt5setup.exe` (oder das Setup des Brokers, das seine Server schon enthält) auf dem Mac herunterladen und per SCP auf den VPS kopieren: `scp -i <VPS_SSH_KEY> mt5setup.exe <VPS_SSH_HOST>:C:/Users/<benutzer>/Downloads/` (Werte aus `frontend_nextjs/.env.local`; `VPS_SSH_HOST` enthält Benutzer und Adresse).
  2. Der Web-Installer lädt seine Dateien nach und fragt dann nach einem Proxy. Der Mac dient als SOCKS5-Proxy für den VPS, per SSH-Rückwärtstunnel (auf dem **Mac**, das Terminal offen lassen):
     ```bash
     ssh -N -R 1080 -o ServerAliveInterval=30 -i <VPS_SSH_KEY> <VPS_SSH_HOST>
     ```
     Im Proxy-Dialog des Installers: Server `127.0.0.1:1080`, Typ **SOCKS5**, Login und Passwort leer.
  3. Das installierte Terminal hat eine **eigene** Proxy-Einstellung (`Extras` ➔ `Optionen` ➔ `Server` ➔ `Proxy`, dieselben Werte). Ohne sie findet die Firmensuche im Dialog „Handelskonto eröffnen“ nur „MetaQuotes Ltd.“, aber nicht den Broker.
  4. Nach der Einrichtung des Kontos den Proxy im Terminal **wieder ausschalten** und den Tunnel beenden. Der Verkehr zum Broker läuft sonst über den Mac; bricht der Tunnel ab (Ruhezustand, WLAN-Wechsel), hängt MT5 bei `0 / 0 Kb`. Baut das Terminal ohne Proxy die Verbindung wieder auf, ist der Bot unabhängig vom Mac.
  5. Mehrere Terminals nebeneinander sind möglich: jedes in einen eigenen Ordner installieren und im Konto den passenden Terminal-Pfad wählen. Python-Integration und Algo-Handel (siehe oben) in jedem Terminal aktivieren.

- **Microsoft Visual C++ Redistributable 2015–2022 (x64):** Muss auf dem VPS installiert sein. Fehlt sie (kein `vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll` in `C:\Windows\System32`), kann `llvmlite` (über `numba`) seine DLL nicht laden und `import pandas_ta` scheitert mit `OSError: Could not find/load shared object file`. Der WS-Stream rechnet RSI/MACD dann mit reinem pandas (Hinweis `[Indicators] pandas-ta kullanılamıyor …` im Worker-Log). Installation einmal per RDP: `vc_redist.x64.exe` von Microsoft (https://aka.ms/vs/17/release/vc_redist.x64.exe) per Doppelklick in der GUI als Administrator installieren, danach den Worker neu starten. **Nicht** per SSH installieren und dabei kein `git` oder `pip` als Administrator ausführen (siehe „Regel – Rechte“).

- **API-Schlüssel (`WORKER_API_KEY`):** Der Worker ist über den Cloudflare Tunnel öffentlich erreichbar (er selbst lauscht nur auf `127.0.0.1:8000`; `WORKER_HOST=0.0.0.0` öffnet den Port wieder). Ohne Schlüssel kann jeder, der die URL kennt, Bots starten/stoppen, Einstellungen ändern oder `/api/system/update` auslösen. Beim Start ohne Schlüssel schreibt der Worker deshalb `⚠️ WARNING: WORKER_API_KEY ayarlı değil …` in die Konsole.
  1. Schlüssel erzeugen (z. B. auf dem Mac): `openssl rand -hex 32`
  2. Auf dem VPS dauerhaft als Benutzer-Umgebungsvariable setzen (danach `start.bat` **neu** per Doppelklick starten; bereits offene Konsolen sehen die Variable nicht):
     ```cmd
     setx WORKER_API_KEY "<schluessel>"
     ```
  3. Im Frontend (egal ob lokal oder auf Vercel) oben rechts auf den Verbindungs-Chip klicken, „VPS verbinden“ öffnen, die Tunnel-Adresse und denselben Schlüssel eintragen, testen, verbinden. Adresse und Schlüssel bleiben nur im `localStorage` dieses Browsers – lokal reicht alternativ weiterhin `NEXT_PUBLIC_WORKER_API_KEY` in `frontend_nextjs/.env.local` als Startwert (`npm run dev:frontend` danach neu starten, `NEXT_PUBLIC_*`-Variablen werden nur beim Start eingelesen).
  
  Ist `WORKER_API_KEY` gesetzt, verlangt der Worker den Schlüssel bei jedem `/api/*`-Request im Header `X-API-Key` (sonst `401`) und beim WebSocket `/ws/stream` als Query-Parameter `?api_key=…` (Browser können bei WebSockets keine Header setzen; sonst wird die Verbindung abgelehnt). Ist die Variable nicht gesetzt, läuft alles wie bisher ohne Schlüssel.
  
  **Mehrere Benutzer:** `WORKER_API_KEY` ist der Administrator-Schlüssel. Weitere Benutzer bekommen persönliche Schlüssel, die der Administrator im Frontend auf der Seite „Benutzer“ (`/users`) anlegt; damit sehen sie nur ihre eigenen Konten. Einrichtung und Betrieb: [`docs/mehrbenutzer.md`](mehrbenutzer.md).

  Reihenfolge beim Umstellen: erst im Frontend verbinden bzw. den neuen Schlüssel eintragen (ein Worker ohne Schlüssel ignoriert den Header), dann den Worker mit gesetztem `WORKER_API_KEY` neu starten. Schlüssel wechseln = im Verbindungsdialog neu verbinden (oder `.env.local`) und den Worker neu starten.
- **Telegram-Meldungen für den Formationsalarm (FRM-82, einmalig, optional):** Ein gemeinsamer Bot für alle Benutzer; ohne Schlüssel bleibt Telegram aus und der Worker startet nichts davon.
  1. In Telegram den Chat mit **@BotFather** öffnen, `/newbot` senden, Namen und Benutzernamen (endet auf `bot`) wählen. BotFather antwortet mit dem Schlüssel (Token). Den Schlüssel nirgends ins Repository, in Chats oder in Fotos kopieren; wurde er sichtbar, mit `/revoke` bei BotFather ersetzen.
  2. Auf dem VPS (normale Sitzung, nicht als Administrator) dauerhaft als Benutzer-Umgebungsvariablen setzen. `APP_PUBLIC_URL` ist die Adresse der App (Web-Oberfläche), die der Knopf „Grafikte aç“ öffnet (nur `http(s)`; ohne sie kommt die Nachricht ohne Knopf):
     ```cmd
     setx TELEGRAM_BOT_TOKEN "<schluessel-von-botfather>"
     setx APP_PUBLIC_URL "<adresse-der-app>"
     ```
  3. Worker **neu** starten (`start.bat` per Doppelklick; offene Konsolen sehen neue Variablen nicht). **Achtung:** Ein Neustart des Worker-Prozesses allein reicht nach `setx` nicht: Die Watchdog-Schleife (`run_uvicorn_watchdog.bat`) läuft weiter und gibt dem neuen Worker ihre alte Umgebung. Den VPS neu starten oder die Aufgabe `ChartFo-Start` neu starten; danach zeigt `GET /api/me/telegram` `configured: true`. Danach liest der Worker den Bot per Long-Polling (`getUpdates`); es wird keine Adresse nach außen geöffnet. Ein früher gesetzter Webhook des Bots wird beim Start entfernt (Webhook und Long-Polling laufen nicht zusammen).
  4. Jeder Benutzer verbindet seinen Chat selbst: `POST /api/me/telegram/link` liefert einen einmaligen Link (`https://t.me/<Bot>?start=<Code>`, 10 Minuten gültig, einmal benutzbar; der Worker speichert nur einen Hash). Im Chat auf „Start“ tippen. `/stop` löst die Verbindung. Zustand: `GET /api/me/telegram`; Testnachricht: `POST /api/me/telegram/test`. In der Oberfläche: Einstellungen › Benachrichtigungen › Telegram (Link oder QR-Code, Testnachricht, Trennen).
  5. Meldungen gehen nur an Zeilen mit eingeschaltetem Telegram-Kanal und nur bei eingeschaltetem `FORMATION_ALARM_WORKER=1`. Zustand der Warteschlange: Datei `worker_python\data\formation_alarm.sqlite` (Tabellen `tg_*`); der Schlüssel steht in keiner Datei des Workers und in keinem Log.
- **MT5-Passwörter:** Die API gibt gespeicherte Passwörter nicht mehr zurück (`GET /api/accounts` liefert nur `has_password`). Beim Bearbeiten eines Kontos bleibt das Passwortfeld leer; leer lassen = gespeichertes Passwort bleibt erhalten.

- **Handelsseiten für den Backtest (BKT-21, einmalig, optional):** Ohne diese Datei rechnet der Backtest wie bisher und kennt keine geschlossenen Handelszeiten. So legst du sie an: (1) `worker_python\ops\mt5\ChartFoTradeSessions.mq5` nach `<MT5-Datenordner>\MQL5\Scripts\` kopieren (MT5: *Datei → Datenordner öffnen*). (2) MetaEditor öffnen (F4), die Datei öffnen, kompilieren (F7, 0 Fehler). (3) Im MT5-Terminal in der Navigator-Liste unter *Skripte* `ChartFoTradeSessions` auf ein beliebiges Chart ziehen. (4) Im Reiter *Experten* steht „Symbole nach Common\Files\chartfo_trade_sessions.json geschrieben“. Der Worker liest die Datei ohne Neustart (Standardpfad `%APPDATA%\MetaQuotes\Terminal\Common\Files`, anders mit der Umgebungsvariable `CHARTFO_TRADE_SESSIONS_FILE`). Wiederholen, wenn der Broker seine Handelszeiten ändert oder neue Symbole in die Marktübersicht kommen. Das Skript wurde nicht gegen einen echten Terminal getestet.
- **Wirtschaftskalender für die Nachrichtenkarte (NWS-01, einmalig, optional):** MT5 liefert den Ereignisnamen nur in der Terminalsprache; für drei Sprachen braucht es drei Terminals (Deutsch, Englisch, Türkisch), mit einem Terminal gibt es eine Sprache. Je Terminal: (1) `worker_python\ops\mt5\ChartFoCalendar.mq5` nach `<MT5-Datenordner>\MQL5\Services\` kopieren (MT5: *Datei → Datenordner öffnen*). (2) MetaEditor (F4): Datei öffnen, kompilieren (F7, 0 Fehler). (3) Im Navigator unter *Dienste* mit Rechtsklick auf `ChartFoCalendar` *Dienst starten* wählen. (4) Im Reiter *Experten* steht „Dienst gestartet“; die Datei `Common\Files\chartfo_calendar_<Sprache>.json` (`de`, `en`, `tr`) wird jede Minute neu geschrieben. Der Worker liest alle Dateien ohne Neustart (Ordner wie oben, anders mit `CHARTFO_CALENDAR_DIR`). Der Dienst wurde nicht gegen einen echten Terminal getestet.

---

### 1. Terminal: FastAPI Backend (Worker)
Startet die Schnittstelle für MT5, Berechnungen und WebSockets.

```cmd
cd C:\dev\auto-grid-nextJs\worker_python
.venv\Scripts\activate
python -m uvicorn main:app --host 127.0.0.1 --port 8000
oder
.venv\Scripts\activate
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```
> **Erfolgskontrolle:** Zeigt am Ende `Application startup complete.` und `Uvicorn running on http://127.0.0.1:8000`.

---

### 2. Cloudflare Tunnel (Dienst `cloudflared`)
Macht den Worker auf dem VPS über das Internet erreichbar, damit das Frontend ihn ansprechen kann. Der Tunnel läuft als Windows-Dienst und braucht kein Terminal-Fenster. Die Adresse (eine schwer zu erratende Subdomain einer eigenen Domain) steht nie im Repo (`.claude/rules/public-address.md`).

Einmalig, in einer Administrator-PowerShell:

1. Im Cloudflare-Panel (Zero Trust → Networks → Tunnels → Tunnel wählen → „Install and run a connector“ → Windows) den angezeigten Befehl kopieren und ausführen. Er installiert den Dienst `cloudflared` und enthält das Token – nicht in Chat, Repo oder Log kopieren. Der Tunnel zeigt auf `http://127.0.0.1:8000`.
2. `worker_python\ops\windows\setup_tunnel.ps1` ausführen: setzt Metrics (`127.0.0.1:20241`), Log (`logs\cloudflared.log`), Neustart bei Absturz und das Start/Stop-Recht, fragt einmal nach der Adresse (`TUNNEL_HOSTNAME`, unsichtbare Eingabe) und prüft `/ready`. Das Skript installiert den Dienst nie neu und liest das Token nie.
3. `worker_python\ops\windows\connect-link.ps1` erzeugt den Verbindungs-Link für das Frontend.

> **Erfolgskontrolle:** `http://127.0.0.1:20241/ready` antwortet mit 200; die Seite „VPS“ zeigt „Mit Cloudflare verbunden“.
