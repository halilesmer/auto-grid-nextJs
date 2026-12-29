# 🤖 ChartFo (Algoritmik Ticaret Botu) Sistem Dokümantasyonu

Bu sistem, **Next.js 14+ (React/TypeScript)** frontend ve **Python FastAPI** worker (MT5 entegrasyonlu) mimarisinden oluşan bir **Algoritmik Ticaret (Algorithmic Trading) Botu** monorepo'sudur. Çoklu hesap, WebSocket tabanlı real-time iletişim ve dinamik state yönetimi desteklenmektedir.

---

## 📂 Proje Klasör Şablonu (Kroki)

📦 PROJE_KOK_DIZINI
┣ 📜 VERSION                    # Proje sürüm takip dosyası (v0.7.39)
┣ 📜 .gitignore
┣ 📜 .gitattributes
┣ 📂 .claude                    # Claude Code: rules/ (worker, frontend, tests), agents/, skills/
┣ 📂 .vscode                    # VS Code ayarları (Root workspace)
┃ ┣ 📜 settings.json            # CSS lint ignore (Tailwind v4 @theme/@utility direktifleri)
┃ ┗ 📜 tasks.json               # VS Code görevleri
┃
┣ 📂 frontend_nextjs            # Next.js 14+ Frontend (React, TypeScript, Tailwind)
┃ ┣ 📜 package.json
┃ ┣ 📜 package-lock.json        # Bağımlılık kilit dosyası
┃ ┣ 📜 next.config.ts
┃ ┣ 📜 tsconfig.json
┃ ┣ 📜 eslint.config.mjs
┃ ┣ 📜 postcss.config.mjs
┃ ┣ 📜 AGENTS.md
┃ ┣ 📜 CLAUDE.md
┃ ┣ 📜 README.md
┃ ┣ 📜 next-env.d.ts            # Next.js TypeScript declarations
┃ ┣ 📜 .env.local               # Yerel ortam değişkenleri
┃ ┣ 📂 .next                    # Build çıktısı (git-ignore)
┃ ┣ 📂 public                   # Statik varlıklar (ikonlar, PWA)
┃ ┃ ┣ 📜 icon-192.png
┃ ┃ ┣ 📜 icon-512.png
┃ ┃ ┗ 📜 manifest.json          # PWA manifest
┃ ┣ 📂 src
┃ ┃ ┣ 📂 app                    # App Router (Next.js 14+)
┃ ┃ ┃ ┣ 📜 layout.tsx           # Root layout
┃ ┃ ┃ ┣ 📜 page.tsx             # Ana sayfa (Dashboard)
┃ ┃ ┃ ┣ 📜 globals.css          # Global stiller (Tailwind), açık (:root) / koyu (.dark) tema token'ları
┃ ┃ ┃ ┣ 📜 version.ts           # Sürüm bilgisi
┃ ┃ ┃ ┣ 📂 vps                  # VPS uzaktan kontrol sayfası (sadece lokal, yalnızca admin; components/vps/)
┃ ┃ ┃ ┃ ┗ 📜 page.tsx
┃ ┃ ┃ ┣ 📂 users                # Kullanıcı yönetimi (yalnızca admin; components/users/, store/useUsersStore.ts, services/usersApi.ts)
┃ ┃ ┃ ┃ ┗ 📜 page.tsx
┃ ┃ ┃ ┣ 📂 api/vps/[action]     # Route Handler: SSH ile ops/windows/vps.ps1 (localhost + VPS_SSH_HOST)
┃ ┃ ┃ ┃ ┗ 📜 route.ts
┃ ┃ ┃ ┗ 📂 chart                # Analiz sayfası (menü „Analiz“): Grafik / İstatistik sekmeleri, hesap+bölge+tarih URL'de
┃ ┃ ┃   ┗ 📜 page.tsx
┃ ┃ ┣ 📂 components             # React bileşenleri
┃ ┃ ┃ ┣ 📜 BotControls.tsx      # Başlat/Durdur kontrolleri
┃ ┃ ┃ ┣ 📜 ConfirmModal.tsx     # Onay modalları
┃ ┃ ┃ ┣ 📜 LogViewer.tsx        # Log görüntüleyici
┃ ┃ ┃ ┣ 📜 SettingsForm.tsx     # Global Ayarlar (ORDER_TYPE, LOOP_INTERVAL)
┃ ┃ ┃ ┣ 📜 SymbolAutoComplete.tsx # Sembol otomatik tamamlama
┃ ┃ ┃ ┣ 📜 ZoneSettingsPanel.tsx # Bölge Ayarları Paneli (Dinamik Zone Yönetimi)
┃ ┃ ┃ ┣ 📂 connection            # Worker bağlantısı (tarayıcıda girilen adres + API key)
┃ ┃ ┃ ┃ ┣ 📜 ConnectionDialog.tsx # Adres+key formu, bağlantı-linki alanı, test/bağlan/bağlantıyı kes
┃ ┃ ┃ ┃ ┗ 📜 ConnectionGate.tsx  # Bağlantı yokken /vps hariç tüm sayfaların yerine rehber kart gösterir
┃ ┃ ┃ ┣ 📂 account              # Hesap yönetimi bileşenleri
┃ ┃ ┃ ┃ ┣ 📜 AccountSelector.tsx
┃ ┃ ┃ ┃ ┣ 📜 index.ts
┃ ┃ ┃ ┃ ┣ 📜 types.ts
┃ ┃ ┃ ┃ ┣ 📂 components
┃ ┃ ┃ ┃ ┃ ┣ 📜 AccountDropdown.tsx
┃ ┃ ┃ ┃ ┃ ┣ 📜 AccountForm.tsx
┃ ┃ ┃ ┃ ┃ ┣ 📜 AccountFormDialog.tsx
┃ ┃ ┃ ┃ ┃ ┣ 📜 EnvTypeBadge.tsx
┃ ┃ ┃ ┃ ┃ ┣ 📜 MT5PathSelector.tsx
┃ ┃ ┃ ┃ ┃ ┣ 📜 PasswordField.tsx
┃ ┃ ┃ ┃ ┃ ┗ 📜 index.ts
┃ ┃ ┃ ┃ ┗ 📂 hooks
┃ ┃ ┃ ┃   ┣ 📜 useAccountForm.ts
┃ ┃ ┃ ┃   ┣ 📜 useAccounts.ts
┃ ┃ ┃ ┃   ┣ 📜 useMT5Scanner.ts
┃ ┃ ┃ ┃   ┗ 📜 index.ts
┃ ┃ ┃ ┣ 📂 dashboard            # Dashboard özel bileşenleri
┃ ┃ ┃ ┃ ┣ 📜 SaveSettingsBar.tsx
┃ ┃ ┃ ┃ ┣ 📜 UpdateModal.tsx
┃ ┃ ┃ ┃ ┗ 📜 index.ts
┃ ┃ ┃ ┣ 📂 ui                   # Temel UI bileşenleri
┃ ┃ ┃ ┃ ┣ 📜 ErrorToast.tsx
┃ ┃ ┃ ┃ ┣ 📜 InputField.tsx
┃ ┃ ┃ ┃ ┣ 📜 tooltip.tsx          # Tooltip + InfoHint (i) + FieldLabel (Popover API/top-layer); hint zorunlu, bkz. hooks/RULES.md §5
┃ ┃ ┃ ┃ ┗ 📜 index.ts
┃ ┃ ┃ ┣ 📂 analysis             # Analiz sayfası: DateRangePicker (broker günü, hazır aralıklar, GG.AA.YY), ZoneSelect (setup seçimi „Sembol · Setup n“), LicenseInfo (TradingView NOTICE), BrokerClockNotice, DataQualityBanner (eksik veri, kapatılamaz), TradesTable (işlem arşivi: kısmi/ters çevirme/„setup bilinmiyor“, düğmeyle MFE/MAE, grafiğe atlama; grafik ve istatistik sekmesinde), stats/ (StatsTab: kapsam hesap/sembol/setup, StatsKpis, BreakdownTable: setup karşılaştırması, CurveChart)
┃ ┃ ┃ ┃ ┗ 📂 chart              # Grafik sekmesi: ChartCore (lightweight-charts, mumlar + boşluklar, RSI bölmesi, fiyat çizgileri), primitives.ts (bölge bandı, eksik veri taraması, piyasa arası çizgileri), TimeframeSelect
┃ ┃ ┃ ┗ 📂 zone                 # Zone (Bölge) ayar bileşenleri; arayüzde sembol kartı + setup kartları (ZON-20)
┃ ┃ ┃   ┣ 📜 SymbolCard.tsx
┃ ┃ ┃   ┣ 📜 AddSymbolDialog.tsx
┃ ┃ ┃   ┣ 📜 ZoneCard.tsx
┃ ┃ ┃   ┣ 📜 ZoneHeader.tsx
┃ ┃ ┃   ┣ 📜 ZoneBasicFields.tsx
┃ ┃ ┃   ┣ 📜 ZoneGridFields.tsx
┃ ┃ ┃   ┣ 📜 ZoneSellFields.tsx
┃ ┃ ┃   ┣ 📜 ZoneBreakoutFields.tsx
┃ ┃ ┃   ┣ 📜 ZoneExitFields.tsx
┃ ┃ ┃   ┣ 📜 ZoneFractalFields.tsx
┃ ┃ ┃   ┣ 📜 FieldSwitch.tsx
┃ ┃ ┃   ┣ 📜 index.ts
┃ ┃ ┃   ┗ 📜 types.ts
┃ ┃ ┣ 📂 hooks                  # Custom React hooks
┃ ┃ ┃ ┣ 📜 useAccountSettings.ts # Hesabın ayarlarını yükler (loadedAccount ile; geç gelen yanıt atılır)
┃ ┃ ┃ ┣ 📜 useMarketRates.ts    # GET /market/{id}/rates: grafik mumları (sayfalı, eski yanıt atılır, 60 sn'de bir uç yenilenir)
┃ ┃ ┃ ┣ 📜 useExcursions.ts     # MFE/MAE: düğmeyle sembol başına M1 yükler (en fazla 100.000 mum), hesap değişince sonuçlar atılır
┃ ┃ ┃ ┣ 📜 useDealsHistory.ts   # GET /history/{id}/deals: deal arşivi + bölge kaydı (eski yanıt atılır, aralık şimdiye uzanıyorsa 2 dk'da bir)
┃ ┃ ┃ ┣ 📜 useLiveTrades.ts     # Bot metriklerinden açık pozisyon/emir listesi (5 sn, useBotRuntimeStore.liveData)
┃ ┃ ┃ ┣ 📜 useSetupLabel.ts     # Analiz sayfasında setup adı „Sembol · Setup n“ (sembol kartlarıyla aynı; silinmiş setup: kayıttaki sembol ve ad)
┃ ┃ ┃ ┣ 📜 useAnalysisParams.ts # Analiz sayfasının URL durumu (tab, account, zone, range/from/to)
┃ ┃ ┃ ┣ 📜 useBrokerClock.ts    # GET /market/{id}/clock: broker saatinin UTC farkı
┃ ┃ ┃ ┣ 📜 useSymbolDetails.ts
┃ ┃ ┃ ┣ 📜 useZoneActions.ts
┃ ┃ ┃ ┣ 📜 useZoneDirtyTracking.ts
┃ ┃ ┃ ┣ 📜 useZoneFieldHandlers.ts
┃ ┃ ┃ ┗ 📜 index.ts
┃ ┃ ┣ 📂 services               # API servis katmanı
┃ ┃ ┃ ┣ 📜 api.ts               # Genel API istemcisi
┃ ┃ ┃ ┣ 📜 marketApi.ts         # Analiz verisi: broker saati, mumlar (/rates)
┃ ┃ ┃ ┣ 📜 historyApi.ts        # Deal arşivi (/history/{id}/deals)
┃ ┃ ┃ ┗ 📜 zoneApi.ts           # Zone API işlemleri
┃ ┃ ┣ 📂 lib                    # Kütüphane yardımcıları
┃ ┃ ┃ ┣ 📂 analysis             # Saf TS: candles.ts (mum/boşluk/piyasa arası, RSI, canlı mum), levels.ts (botun grid kademeleri, levels.py ile aynı), tradePairing.ts (deal → işlem: position_id, kısmi kapanış, INOUT, bölge kaydı; docs/analyse-regeln.md §2), fractals.ts (find_fractals ile aynı), stats.ts / curves.ts / groupings.ts (istatistik sekmesi; sembol ve setup'a göre dağılım), excursions.ts (MFE/MAE, docs/analyse-regeln.md §4); backtest de bunları kullanır (plan: `lib/backtest/` engine/broker/data, BKT-02…13)
┃ ┃ ┃ ┣ 📂 backtest             # Tarayıcıda backtest: commission.ts (lot başına komisyon önerisi, BKT-04); engine/ (botun TS kopyası, her Python modülü için bir dosya, başlıkta kaynak: orchestrator, handler, validation, placement, instantEntry, orderManager, zoneSelector, zoneState, orders, config, pyRound …; Python golden dosyalarıyla aynı olay dizisi, BKT-02); broker/simBroker.ts (parite modu: FakeMT5 gibi emir fiyatından dolum), broker/pathBroker.ts (gerçek koşu: mum yolunda tetikleme, gap dolumu, kâr/komisyon/swap, tam yol MFE/MAE), broker/costs.ts (sembol anlık görüntüsü, kâr, komisyon, swap, spread), candles/ (loadRates, bars: üst zaman dilimleri geleceksiz, displayBars: tamamlanmış ve en çok 50.000 grafik mumu, pathModel: O→L→H→C), runner.ts + runJob.ts + backtest.worker.ts + protocol.ts (koşu çekirdeği, iş, Web Worker, mesajlar; BKT-04/09)
┃ ┃ ┃ ┣ 📜 chartTheme.ts        # Grafik renkleri tema token'larından (çalışma anında okunur)
┃ ┃ ┃ ┣ 📜 serverTime.ts        # Zaman modeli: broker günü (MT5 zamanı, UTC aritmetiği), hazır aralıklar, yarı açık aralıklar (docs/analyse-regeln.md §1)
┃ ┃ ┃ ┣ 📜 vps.ts               # VPS aksiyonları ve tipleri (sayfa + route ortak)
┃ ┃ ┃ ┣ 📂 server
┃ ┃ ┃ ┃ ┗ 📜 vpsSsh.ts          # ssh çağrısı (sadece sunucu tarafı)
┃ ┃ ┃ ┣ 📜 connectionCode.ts    # Adres normalizasyonu + bağlantı-linki (#connect=…) encode/decode; saf fonksiyonlar
┃ ┃ ┃ ┣ 📜 connection.ts        # probeWorker(): GET /system/platform ile adres+key testi (ok/insecure/unauthorized/unreachable/notWorker)
┃ ┃ ┃ ┗ 📜 api.ts               # axiosInstance + getWorkerHeaders()/apiUrl(); adres/key useConnectionStore'dan okunur (build-time değil)
┃ ┃ ┣ 📂 i18n                   # Çok dillilik (tr/en/de)
┃ ┃ ┃ ┣ 📜 config.ts            # Diller, varsayılan (tr), storage anahtarı, <html lang> init script
┃ ┃ ┃ ┣ 📜 translate.ts         # translate(locale, key, params): {yer} tutucuları, çoğul (_one/_other), yedek sıra
┃ ┃ ┃ ┣ 📜 format.ts            # Sayı/para/saat biçimleyicileri (locale'e göre)
┃ ┃ ┃ ┣ 📜 index.ts             # useT(), t(), useFormat()
┃ ┃ ┃ ┗ 📂 messages             # Bölüm başına bir dosya (common, dashboard, bot, zone, vps …), tr/en/de yan yana; hints.ts = tüm tooltip metinleri (`<etiket-anahtarı>.hint`)
┃ ┃ ┣ 📂 store                  # Zustand state management (Modüler)
┃ ┃ ┃ ┣ 📜 index.ts             # Barrel export
┃ ┃ ┃ ┣ 📜 types.ts             # Store type tanımları
┃ ┃ ┃ ┣ 📜 useAccountStore.ts   # Hesap yönetimi state
┃ ┃ ┃ ┣ 📜 useBotRuntimeStore.ts # Bot çalışma durumu state
┃ ┃ ┃ ┣ 📜 useLogsStore.ts      # Log yönetimi state
┃ ┃ ┃ ┣ 📜 useSettingsStore.ts  # Ayarlar state; loadedAccount = ayarların ait olduğu hesap
┃ ┃ ┃ ┣ 📜 useAnalysisPrefsStore.ts # Analiz sayfası görünüm anahtarları (localStorage, skipHydration)
┃ ┃ ┃ ┣ 📜 useSystemStore.ts    # Sistem durumu state
┃ ┃ ┃ ┣ 📜 useLocaleStore.ts    # Dil tercihi (tr/en/de), localStorage'a persist
┃ ┃ ┃ ┣ 📜 useThemeStore.ts     # Tema tercihi (Açık/Koyu/Sistem), localStorage'a persist
┃ ┃ ┃ ┣ 📜 useConnectionStore.ts # Worker adresi+API key (localStorage'a persist, cihaza özel); yoksa NEXT_PUBLIC_API_URL/KEY başlangıç değeri olur
┃ ┃ ┃ ┣ 📜 useConnectionDialogStore.ts # Bağlantı dialogunun açık/kapalı durumu (persist edilmez)
┃ ┃ ┃ ┣ 📜 useWebSocketManager.ts # WebSocket bağlantı yönetimi
┃ ┃ ┃ ┗ 📂 utils
┃ ┃ ┃   ┣ 📜 resetStores.ts     # Store sıfırlama yardımcıları
┃ ┃ ┃   ┗ 📜 selectAccount.ts   # Tek noktadan hesap seçimi (Dashboard + Analiz): eski hesabın ayar/çalışma durumu hemen temizlenir
┃ ┃ ┗ 📂 utils                  # Genel yardımcı fonksiyonlar
┃ ┃   ┗ 📜 zoneHelpers.ts
┃ ┗ 📂 .vscode                  # Frontend VS Code ayarları
┃   ┣ 📜 settings.json          # Tailwind associations, CSS/SCSS/Less validation kapatma
┃   ┗ 📜 css.customdata.json    # Tailwind v4 IntelliSense (@theme, @utility, @variant, @source, @plugin)
┃
┣ 📂 worker_python              # Python FastAPI Worker (MT5 Entegrasyonu)
┃ ┣ 📜 main.py                  # FastAPI giriş noktası (WebSocket + REST)
┃ ┣ 📜 requirements.txt         # Python bağımlılıkları
┃ ┣ 📂 src
┃ ┃ ┣ 📂 api                    # API katmanı (Modüler Router Yapısı)
┃ ┃ ┃ ┣ 📜 __init__.py
┃ ┃ ┃ ┣ 📜 access.py            # Hesap sahipliği kontrolü (`account_access` bağımlılığı: kullanıcı yalnızca kendi hesaplarına erişir, aksi 404)
┃ ┃ ┃ ┣ 📜 accounts.py          # Hesap CRUD endpoint'leri (şifre asla dönmez → has_password; `owner` alanı)
┃ ┃ ┃ ┣ 📜 auth.py              # Anahtar → rol (admin/kullanıcı): WORKER_API_KEY = admin, kişisel anahtar = kullanıcı (X-API-Key başlığı / WS ?api_key=)
┃ ┃ ┃ ┣ 📜 bot_control.py       # Bot başlat/durdur/temizle endpoint'leri
┃ ┃ ┃ ┣ 📜 errors.py            # Merkezi hata yönetimi
┃ ┃ ┃ ┣ 📜 helpers.py           # API yardımcı fonksiyonları
┃ ┃ ┃ ┣ 📜 logs.py              # Log endpoint'leri
┃ ┃ ┃ ┣ 📜 market.py            # Analiz sayfası veri uçları: time-check (admin, ANA-13), clock (ANA-10), rates/coverage (ANA-04), /history/{id}/deals (ANA-07), imports (CSV içe aktarma, BKT-05)
┃ ┃ ┃ ┣ 📜 models.py            # Pydantic modelleri
┃ ┃ ┃ ┣ 📜 settings.py          # Ayarlar endpoint'leri
┃ ┃ ┃ ┣ 📜 symbols.py           # Sembol endpoint'leri
┃ ┃ ┃ ┣ 📜 system.py            # Sistem durumu endpoint'leri
┃ ┃ ┃ ┣ 📜 ui_state.py          # UI state endpoint'leri
┃ ┃ ┃ ┣ 📜 users.py             # Kullanıcı yönetimi (yalnızca admin) ve GET /auth/me
┃ ┃ ┃ ┣ 📜 users_store.py       # configs/users.json: kullanıcı başına kişisel anahtar (yalnızca sha256 özeti saklanır)
┃ ┃ ┃ ┗ 📜 ws_server.py         # WebSocket sunucusu (Real-time iletişim)
┃ ┃ ┣ 📂 core                   # Çekirdek ticaret mantığı (Modüler Mimarisi - v0.7.33+)
┃ ┃ ┃ ┣ 📜 __init__.py          # Paket başlatma
┃ ┃ ┃ ┣ 📜 auto_grid_engine.py  # **LEGACY** - Eski monolitik motor (geriye uyumluluk için tutuldu)
┃ ┃ ┃ ┣ 📜 bot_runner.py        # Bot çalıştırma döngüsü
┃ ┃ ┃ ┣ 📜 clock.py             # Motorun saati (canlıda gerçek saat; örnek çözümlerde simüle saat, tests/parity)
┃ ┃ ┃ ┣ 📜 grid_helpers.py      # Yardımcılar - fiyat/lot normalizasyonu, logging, market açık kontrolü, timeframe map
┃ ┃ ┃ ┣ 📜 grid_metrics.py      # Canlı metrikler - P/L, pozisyon/emir sayısı ve listeleri (en fazla 500, analiz grafiği), kaldırılan fraktal kurgularının kalan emirleri (legacy_setup_orders), MT5 bağlantı/market durumu
┃ ┃ ┃ ┣ 📜 grid_orders.py       # MT5 Emir/Pozisyon CRUD - get/cancel/modify, pending order gönderme (magic no), açan emrin hacmi (history) → kısmi dolumda kalan lot; zone_magic/zone_index_by_magic: emir/pozisyonun bölgesi sıradan değil magic'ten bulunur
┃ ┃ ┃ ┣ 📜 grid_position_sync.py # Zombi temizliği & kısmi dolum - pasif bölge temizliği, TP/SL senkron, kalan lot
┃ ┃ ┃ ┣ 📜 grid_remote.py       # Uzaktan mobil sinyal - MT5 $1/$2 Buy Limit + GRID:START/STOP komutları
┃ ┃ ┃ ┣ 📜 legacy_setup_orders.py # Kaldırılan fraktal ek kurgularının (ENG-29) MT5'te kalan emirleri: bölge emri sayılmaz; ayardaki LEGACY_SETUP_ORDERS=delete ise iptal
┃ ┃ ┃ ┣ 📜 indicator_calc.py    # Teknik indikatörler - RSI/MACD (pandas-ta fallback ile saf pandas)
┃ ┃ ┃ ┣ 📜 saved_stops.py       # Motorun kalıcı durdurmaları (1227-A3.1): telefondan STOP ve reddedilen çıkış kapatmaları değişince data/stops_<id>.json'a yazılır, bot açılışında okunur
┃ ┃ ┃ ┣ 📜 broker_clock.py      # Broker saatinin UTC'ye farkı (tek kaynak): ilerleyen tick'lerle kanıt, sürekli yeniden ölçüm; is_market_open ve spread_guard kullanır
┃ ┃ ┃ ┣ 📜 spread_guard.py      # ENG-31: broker saati broker_clock'tan, aynı tick spread kontrolü, magic bazında giriş kilidi, hesap/sembol medyan öğrenmesi ve kalıcı veri; TS karşılığı engine/spreadGuard.ts
┃ ┃ ┃ ┣ 📜 grid_orchestrator.py # Orkestratör - aktif bölge tespiti, giriş/çıkış, clear_on_exit, dynamic grid koordinasyonu
┃ ┃ ┃ ┣ 📜 grid_order_manager.py # Emir yönetimi - zombi emirler, TP/SL senkronu (fiyat geçtiyse bekler), kısmi dolum tamamlama (açan emre göre, max pozisyonda yok), bölge çıkışı
┃ ┃ ┃ ┣ 📜 grid_zone_selector.py # Bölge seçimi - en uygun bölge tespiti, filtreleme
┃ ┃ ┃ ┣ 📜 grid_zone_state.py   # Bölge state yönetimi - bölge durumu, geçişler, veri tutımı; rekey_zone_state: bölge silinince sıraya bağlı durumu (aktif bölge, PAUSE/AUTO_CLEAR + ui_state dosyası, fraktal takibi) magic'e göre yeni sıraya taşır; restore_zone_states: bot açılışında PAUSE/AUTO_CLEAR korunur
┃ ┃ ┃ ┣ 📂 grid_execution       # Grid Execution Paketi (v0.7.36+)
┃ ┃ ┃ ┃ ┣ 📜 __init__.py
┃ ┃ ┃ ┃ ┣ 📜 config.py          # Grid konfigürasyonu
┃ ┃ ┃ ┃ ┣ 📜 exceptions.py      # Grid özel istisnaları
┃ ┃ ┃ ┃ ┣ 📜 fractal_entry.py   # Fraktal giriş modu: fraktal seviyesinde emir, taşıma, SL/TP, SAR takibi
┃ ┃ ┃ ┃ ┣ 📜 fractal_signals.py # Fraktal / ATR / Parabolic SAR hesapları (saf fonksiyonlar)
┃ ┃ ┃ ┃ ┣ 📜 handler.py         # Grid işlem ana handler
┃ ┃ ┃ ┃ ┣ 📜 levels.py          # Grid seviye hesaplamaları
┃ ┃ ┃ ┃ ┣ 📜 placement.py       # Emir yerleştirme mantığı
┃ ┃ ┃ ┃ ┗ 📜 validation.py      # Grid doğrulama kuralları
┃ ┃ ┃ ┣ 📜 loop.py              # Ana çalışma döngüsü
┃ ┃ ┃ ┣ 📜 reconnection.py      # Yeniden bağlanma mantığı
┃ ┃ ┃ ┣ 📜 startup.py           # Başlangıç инициализация
┃ ┃ ┃ ┣ 📜 state.py             # Core state yönetimi
┃ ┃ ┃ ┗ 📜 wrappers.py          # Wrapper fonksiyonları
┃ ┃ ┗ 📂 utils                  # Yardımcı modüller
┃ ┃   ┣ 📜 auto_updater.py      # origin/main'i AUTO_UPDATE_MINUTES'ta bir kontrol eder (değer her turda kayıt defterinden), güncelleyip yeniden başlatır
┃ ┃   ┣ 📜 bot_manager.py       # Süreç yönetimi
┃ ┃   ┣ 📜 bot_stops.py         # Yeniden başlatmada korunan durdurmaların dosya biçimi; sıfırlamayı yalnız duran bot için /start yapar (reset_for_manual_start)
┃ ┃   ┣ 📜 bot_watchdog.py      # Çöken/asılı botu otomatik yeniden başlatan bekçi; liste data/watched_bots.json (reboot sonrası devam)
┃ ┃   ┣ 📜 console_tee.py       # Worker konsolunu logs/worker_console.log'a da yazar (VPS sayfası okur)
┃ ┃   ┣ 📜 elevation.py         # Worker yönetici (admin) haklarıyla mı? (UAC split token) → açılışta uyarı, git pull yok
┃ ┃   ┣ 📜 config.py            # Konfigürasyon okuma/yazma
┃ ┃   ┣ 📜 mt5_connection.py    # MT5 bağlantı yönetimi (Ana orkestrasyon)
┃ ┃   ┣ 📜 mt5_errors.py        # Hata kod ayrıştırma (-10003/-10004 IPC, 10002 login), zombi killer (180 sn'den genç terminale dokunmaz), Python kanalı kontrolü ('Python integration' kapalıysa net hata), LIVE/DEMO güvenlik
┃ ┃   ┣ 📜 mt5_helpers.py       # İç bağlantı yöneticisi (retry/timeout, veri sorgusu kipi `data_query`), sembol çekme, MT5 terminal log yedekleme
┃ ┃   ┣ 📜 market_db.py         # Analiz veritabanı (SQLite data/market.sqlite): mumlar + aralık durumları, deal arşivi, bölge kaydı, CSV offset modu, yedek/geri yükleme
┃ ┃   ┣ 📜 csv_import.py        # CSV mum içe aktarma (BKT-05): sabit veya satır başına broker UTC farkı, parça yükleme, doğrulama, kısa yazma partileri, commit, csv:<id> kaynağından okuma
┃ ┃   ┣ 📜 market_sync.py       # MT5 → veritabanı: yalnızca eksik mum/deal parçaları, parça parça ve tek tek (canlı botu korur)
┃ ┃   ┣ 📜 mt5_market.py        # Analiz için salt-okunur MT5 sorguları (zaman kontrolü: broker saati ↔ UTC, son M1 mumları, son işlem, hedging/netting, sembol kâr hesabı türü)
┃ ┃   ┣ 📜 paths.py             # Yol yönetimi
┃ ┃   ┣ 📜 profiler.py          # Performans ölçümü
┃ ┃   ┣ 📜 self_updater.py      # git pull (+ requirements.txt değiştiyse pip; admin haklarıyla asla), yeniden başlatma, CLI: python -m src.utils.self_updater update|check
┃ ┃   ┣ 📜 state_manager.py     # Pozisyon/emir state senkronizasyonu
┃ ┃   ┣ 📜 trade_utils.py       # Ticaret yardımcıları
┃ ┃   ┗ 📜 zone_magic.py        # Bölgelerin kalıcı magic numarası (ENG-27): zone_magic/zone_index_by_magic (API + motor ortak), ayar kaydında worker verir (ZONE_MAGIC_MAX, tekrar verilmez), remap_ui_states; ui_<id>_order.json: ui_state sırasının ait olduğu bölge listesi
┃ ┣ 📂 ops/windows              # VPS uzaktan kontrol: setup_vps.ps1 (tek seferlik, admin, -PublicKey artık opsiyonel), vps.ps1 (Mac'ten SSH ile çağrılır; admin haklı kalıntıları bulur/sonlandırır: fix-elevated), bootstrap.ps1 (sıfır VPS: git/python/vcredist kurar, repo/venv/api-key'i RunLevel Limited bir görevle (bootstrap-user.ps1) kurar, setup_vps.ps1'i çağırır, worker'ı başlatır, connect-link.ps1 ile bağlantı linki verir)
┃ ┣ 📂 data                     # State dosyaları (state_*.json, watched_bots.json)
┃ ┣ 📂 logs                     # Log dosyaları
┃ ┗ 📂 .venv                    # Python sanal ortam (git-ignore)
┃
┣ 📂 docs                       # Dokümantasyon
┃ ┣ 📜 proje_dosya_krokisi.md   # Proje genel yapısı (Bu dosya)
┃ ┣ 📜 my_notes.md              # Geliştirici notları
┃ ┣ 📜 ara_yüz_dönüşüm.md       # Streamlit → Next.js dönüşüm notları
┃ ┣ 📜 MT5_&_Web_Entegrasyonu.md # MT5 ve Web entegrasyon detayları
┃ ┣ 📜 opencode-rules.md        # OpenCode kuralları
┃ ┣ 📂 architecture_python      # Python mimari belgeleri
┃ ┃ ┗ 📜 genel_arch.md          # Genel mimari dokümantasyonu
┃ ┣ 📜 windows_start_guide.md   # Windows başlatma + Mac'ten uzaktan kontrol kurulumu (setup_vps.ps1, /vps sayfası) - Almanca
┃ ┗ 📂 NGrok                    # Dağıtım dokümantasyonu (eski ngrok anlatımı içerir; tünel artık Cloudflare Tunnel)
┃   ┗ 📜 Sistem ve Canlıya Alma.md # Deployment - Vercel ayarları, VPS servis komutları, API test uç noktaları

---

## ⚙️ Mimarî Bileşenler ve Etkileşim Yapısı

### 1. Monorepo Yapısı
Proje **frontend_nextjs** (Next.js) ve **worker_python** (FastAPI) iki ana paketten oluşur. Her biri bağımsız geliştirilebilir, test edilebilir ve deploy edilebilir.

### 2. Frontend ↔ Worker İletişimi (WebSocket + REST)
Eski mimarideki JSON dosya köprüleri (logs/met_*, logs/ui_*) **WebSocket** ile değiştirildi:

| Yön | Protokol | Amaç |
|-----|----------|------|
| Worker → Frontend | WebSocket (Push) | Canlı metrikler (P/L, pozisyonlar), log akışı, durum değişiklikleri |
| Frontend → Worker | WebSocket + REST | Komutlar (Başlat/Durdur/Temizle), ayar güncellemeleri, hesap seçimi |
| Frontend → Worker | REST (HTTP) | Hesap listesi, ayar yükleme/kaydetme, durum sorgulama |

**WebSocket Mesaj Formatı (Örnek):**
```json
{ "type": "metrics", "account": "12345", "data": { "pl": 125.50, "positions": [...] } }
{ "type": "command", "action": "start", "account": "12345", "settings": {...} }
```

### 3. State Management
- **Frontend**: Zustand (6 Domain Store + WebSocket Manager)
  - `useAccountStore.ts` - Hesap listesi, seçili hesap, hesap CRUD
  - `useBotRuntimeStore.ts` - Bot çalışma durumu, başlat/durdur, sembol seçimi
  - `useSettingsStore.ts` - Global ayarlar, zone ayarları
  - `useLogsStore.ts` - Log mesajları, filtreleme
  - `useSystemStore.ts` - Sistem durumu, bağlantı durumu, versiyon
  - `useLocaleStore.ts` - Arayüz dili (`tr`/`en`/`de`), `useThemeStore` ile aynı kalıp: `persist` + `skipHydration`, `layout.tsx`'teki inline script (`i18n/config.ts`) `<html lang>`'ı ilk paint'ten önce koyar, sonrasını `components/layout/LocaleSync.tsx` yönetir. Metinler `src/i18n/messages/<bölüm>.ts` içinde (her bölümde tr/en/de yan yana, tsc aynı anahtarları zorlar); bileşenlerde `useT()`, bileşen dışında (hook içi toast, store, `apiError`) `t()`; sayı/saat için `useFormat()`
  - `useThemeStore.ts` - Tema tercihi ve çözülmüş tema (`resolvedTheme`); tek `persist` kullanan store. İlk paint'teki `.dark` class'ını `layout.tsx`'teki inline script (`lib/theme.ts`) koyar, sonrasını `components/layout/ThemeSync.tsx` yönetir
  - `useConnectionStore.ts` - Worker adresi + API key (aynı `persist`+`skipHydration` kalıbı, `components/layout/ConnectionSync.tsx` rehydrate eder). Vercel'de build-time env yok: adres/key sadece bu tarayıcının `localStorage`'ında durur, worker'a doğrudan tarayıcıdan gider (Vercel sunucusu görmez). `lib/api.ts`'teki `axiosInstance`/`apiUrl()`/`getWorkerHeaders()` ve `useWebSocketManager`'daki `toWsUrl()` her istekte buradan okur; bağlantı yoksa `NotConnectedError` fırlatılır. `ConnectionGate` bağlantı yokken `/vps` hariç tüm sayfaların yerine bir rehber kart gösterir. Bağlantı-linki (`#connect=…`, `lib/connectionCode.ts`) adres+key'i doldurur ama hiçbir zaman sessizce kaydetmez – kullanıcı dialogda onaylamalı. worker_python/ops/windows/connect-link.ps1 (planlanan) aynı kod biçimini üretecek.
  - `useWebSocketManager.ts` - WebSocket bağlantı yaşam döngüsü, reconnect, mesaj routing
- **Worker**: `state_manager.py` - MT5 "Source of Truth" prensibiyle pozisyon/emir senkronizasyonu, `data/state_*.json` dosyalarına yazım
- **Configs**: `worker_python/configs/` - `accounts.json`, `settings_*.json`

### 4. Worker Süreç Yönetimi
- `bot_runner.py`: Grid motoru döngüsünü çalıştırır
- `bot_manager.py`: Alt süreç (subprocess) başlatma/durdurma, PID takibi (`logs/pid_*.txt`)
- `bot_watchdog.py`: Start ile başlatılan bot çökerse veya 10 dk metrik yazmazsa (asılı) worker onu yeniden başlatır; Stop ile izleme biter. İzleme listesi yalnızca bellekte (worker yeniden başlarsa ölmüş botlar başlatılmaz, çalışanlar devralınır). 30 dk içinde 5 denemeden sonra vazgeçer. Loglar `[WATCHDOG]` önekiyle hesap loguna yazılır.
- `mt5_connection.py`: MT5 terminal bağlantı havuzu ve yeniden bağlanma mantığı

### 5. Worker Modüler Core Mimarisi (v0.7.33+)
`auto_grid_engine.py` monolitik yapısından **20+ odaklı modüle** ayrıldı (Single Responsibility Principle):

| Modül | Kategori | Sorumluluk | Ana İşlev |
|-------|----------|------------|-----------|
| `grid_orchestrator.py` | **Orkestrasyon** | **Ana Orkestratör** | Aktif bölge tespiti, giriş/çıkış koordinasyonu, clear_on_exit, dynamic grid yönetimi |
| `grid_order_manager.py` | **Orkestrasyon** | Emir Yönetimi | Emir yaşam döngüsü, batch emir işlemleri, emir durum takibi |
| `grid_zone_selector.py` | **Orkestrasyon** | Bölge Seçimi | En uygun bölge tespiti, sembol/fiyat filtreleme, öncelik sıralama |
| `grid_zone_state.py` | **Orkestrasyon** | Bölge State | Bölge durumu (ACTIVE/PENDING/COMPLETED), geçişler, veri tutımı |
| `grid_execution/` (paket) | **Grid Motoru** | Kayan Ağ (Sliding Grid) | Grid step/anchor hesaplama, emir yerleştirme/silme, TP/SL yönetimi |
| &nbsp;&nbsp;`├── config.py` | | Grid Konfig | Grid parametreleri, validation |
| &nbsp;&nbsp;`├── exceptions.py` | | İstisnalar | Grid özel hata sınıfları |
| &nbsp;&nbsp;`├── fractal_entry.py` | | Fraktal Girişi | `entry_mode: "fractal"`: yön başına en yeni N fraktala (`fractal_order_count` / `sell_fractal_order_count`, varsayılan 1) birer bekleyen emir (Stop/Limit), yeni fraktalda taşıma, elle silinen emri `data/fractal_state_<hesap>.json` ile hatırlama |
| &nbsp;&nbsp;`├── fractal_signals.py` | | Göstergeler | MT5 ile aynı Fraktal, ATR (SMA) ve Parabolic SAR |
| &nbsp;&nbsp;`├── handler.py` | | Ana Handler | Grid işlem koordinasyonu |
| &nbsp;&nbsp;`├── levels.py` | | Seviyeler | Grid seviye/fiyat hesaplamaları |
| &nbsp;&nbsp;`├── placement.py` | | Yerleştirme | Emir gönderme, modifikasyon, iptal |
| &nbsp;&nbsp;`└── validation.py` | | Doğrulama | Sembol, lot, fiyat doğrulama kuralları |
| `grid_orders.py` | **MT5 Gateway** | MT5 Emir CRUD | Tüm MT5 emir/pozisyon CRUD, pending order, magic number yönetimi (bölgenin kalıcı `magic`'i, ENG-27; sıra = magic değil) |
| `grid_position_sync.py` | **Senkonizasyon** | Pozisyon Mutabakati | Zombi temizliği, kısmi dolum takibi, TP/SL senkron, kalan lot emri |
| `grid_remote.py` | **Uzaktan Kontrol** | Mobil Sinyal | MT5 $1/$2 Buy Limit, GRID:START/STOP komut dinleme |
| `grid_metrics.py` | **Telemetri** | Canlı Metrikler | P/L, pozisyon/emir sayısı, MT5 bağlantı/market durumu → WebSocket broadcast |
| `grid_helpers.py` | **Yardımcılar** | Paylaşılan Util | Fiyat/lot normalizasyonu, logging, market açık kontrolü, timeframe mapping |
| `indicator_calc.py` | **Teknik Analiz** | İndikatörler | RSI/MACD hesaplama (pandas-ta fallback ile saf pandas) |
| `bot_runner.py` | **Çalıştırma** | Bot Döngüsü | Ana çalışma döngüsü, modül koordinasyonu |
| `loop.py` | **Çalıştırma** | Döngü Mantığı | Periyodik işlem döngüsü, timing kontrolü |
| `reconnection.py` | **Çalıştırma** | Yeniden Bağlanma | MT5/WebSocket yeniden bağlanma stratejileri |
| `startup.py` | **Çalıştırma** | Başlatma | İlk başlangıç inizializasyonu, state restore |
| `state.py` | **Çalıştırma** | Core State | Çalışma anı state yönetimi |
| `wrappers.py` | **Çalıştırma** | Wrapper'lar | Yardımcı wrapper fonksiyonları |
| `auto_grid_engine.py` | **LEGACY** | Eski Motor | **DEPRECATED** - Geriye uyumluluk için korundu |

**Veri Akışı (Modüler):**
```
grid_orchestrator (Ana Orkestratör)
    ├──→ grid_zone_selector → grid_zone_state
    ├──→ spread_guard → kendi bekleyen emirlerini cancel_order ile temizler (remote PAUSE öncesinde)
    ├──→ grid_order_manager → grid_orders → MT5
    ├──→ grid_execution (paket) → grid_orders → MT5
    ├──→ grid_position_sync → grid_orders → MT5
    ├──→ grid_remote (bağımsız dinleme)
    ├──→ grid_metrics → WebSocket → Frontend
    └──→ loop/reconnection/startup/state/wrappers (çalışma altyapısı)
```

**Hata Yönetimi Katmanı:**
- `mt5_errors.py`: Hata kod ayrıştırma (-10003/-10004 IPC, 10002 login), zombi MT5 process killer (açılmakta olan, 180 sn'den genç terminali öldürmez), Python kanalı (named pipe `MT5.Terminal.<SHA-256>`) kontrolü: terminal açık ama kanal yoksa MT5'te 'Python integration' kapalıdır, initialize denenmeden net hata döner, LIVE/DEMO güvenlik doğrulaması
- `mt5_helpers.py`: İç bağlantı yöneticisi (retry/timeout), sembol çekme, MT5 terminal log yedekleme. Veri sorguları (sembol listesi, analiz) `data_query=True` ile bağlanır: terminal zaten o hesaptaysa (ve sunucudaysa) `login()` çağrılmaz; terminal başka bir hesaptaysa ve o hesabın botu çalışıyorsa oturum değiştirilmez, hata döner (`mt5_terminal_guard.running_bot_session_error`)
- `api/errors.py`: Merkezi API hata yönetimi, standart hata response formatı

### 6. API Katmanı (Modüler Router Yapısı - v0.7.34+)
`routes.py` monolitik yapısından **11 modüler router'a** ayrıldı:

| Router | Endpoint Önek | Sorumluluk |
|--------|---------------|------------|
| `accounts.py` | `/api/accounts` | Hesap listeleme, oluşturma, güncelleme, silme, test bağlantısı |
| `bot_control.py` | `/api/bot` | Başlat, durdur, temizle, durum sorgulama |
| `settings.py` | `/api/settings` | Global/Zone ayarları yükleme, kaydetme |
| `symbols.py` | `/api/symbols` | Sembol arama, detay, tick bilgisi |
| `logs.py` | `/api/logs` | Log sorgulama, filtreleme, indirme |
| `market.py` | `/api/market` | Analiz sayfası verisi: `/market/{id}/time-check` (yalnızca admin, salt-okunur): broker saati, son M1 mumları, son işlem, hesap modeli; `/market/{id}/clock` (kendi hesabı): broker saati farkı, 10 dk önbellek, MT5'e ulaşılamazsa son güvenilir ölçüm; `/market/{id}/rates` ve `/coverage` (mum veritabanı, eksik parçalar MT5'ten), `/history/{id}/deals` (deal arşivi + bölge kaydı), `/market/{id}/imports` (CSV mum içe aktarma, kaynak `csv:<id>`, BKT-05). Kurallar: `docs/analyse-regeln.md` |
| `system.py` | `/api/system` | MT5-Terminal-Scanner, platform bilgisi (bağlantı testi için de kullanılır, SYS-07), update-check/update (yalnızca admin); update-check Git işlemini thread'de bekler, platform yanıtını engellemez; ayrı bir `/health` yok |
| `ui_state.py` | `/api/ui-state` | UI state kaydetme/yükleme (panel genişlikleri, vb.) |
| `models.py` | - | Paylaşılan Pydantic modelleri (Request/Response) |
| `helpers.py` | - | API ortak yardımcı fonksiyonları (`_public_account`: yanıtlardan şifreyi çıkarır) |
| `auth.py` | - | `WORKER_API_KEY` ayarlıysa (veya kullanıcı varsa) `/api/*` için `X-API-Key`, `/ws/stream` için `?api_key=` zorunlu (middleware: `main.py`). Anahtar bir role çözülür: `WORKER_API_KEY` = admin (her hesabı görür), kişisel anahtar = kullanıcı (yalnızca kendi hesapları). Bkz. `docs/mehrbenutzer.md` |
| `access.py` | - | Sahiplik kontrolü: hesaba bağlı her route `Depends(account_access)` kullanır; kullanıcı için yabancı/olmayan hesap 404 |
| `users.py` | `/api/users`, `/api/auth/me` | Kullanıcı ekleme/anahtar yenileme/silme (yalnızca admin), kimlik sorgusu |
| `errors.py` | - | Merkezi exception handler, hata response formatı |
| `ws_server.py` | `/ws` | WebSocket bağlantı yönetimi; her bağlantıya `?account_id=` ile seçilen hesabın metriklerini gönderir (parametresiz: ilk hesap). API sürecinin MT5'i yalnızca bağlı olduğu hesap için kullanılır, diğer hesaplar bot sürecinin metrik dosyasından (`logs/<id>/met_<id>.json`) |

### 7. Dağıtım (Deployment)

| Ortam | Frontend | Worker |
|-------|----------|--------|
| Geliştirme | `npm run dev` (Turbopack) | `python main.py` (uvicorn reload) |
| Üretim | `npm run build && npm start` (Vercel/Docker) | `gunicorn -k uvicorn.workers.UvicornWorker main:app` (Systemd/Docker) |
| Tünel | Vercel/Cloudflare Pages | Cloudflare Tunnel (WebSocket için; eskiden ngrok) |

---

## 🔄 Eski Mimari vs Yeni Mimari Karşılaştırması

| Özellik | Eski (Streamlit + Python) | Yeni (Next.js + FastAPI) |
|---------|---------------------------|--------------------------|
| Arayüz | Streamlit (Sunucu taraflı render) | Next.js 14 App Router (Client/Server Components) |
| State | Streamlit session_state + JSON dosyaları | Zustand (6 Domain Store) + WebSocket (Real-time) |
| Backend İletişim | JSON dosya köprüleri (logs/ klasörü) | WebSocket (ws://) + REST API (Modüler Router) |
| MT5 Erişimi | Subprocess her hesap için izole | Worker süreç içinde bağlantı havuzu |
| Gerçek Zamanlılık | Polling (saniyede bir dosya okuma) | Push tabanlı WebSocket |
| Paket Yönetimi | pip + requirements.txt | npm (frontend) + pip (worker) |
| UI Kütüphanesi | Streamlit native + custom CSS | React + Tailwind CSS + Shadcn/UI |
| PWA Desteği | Özel betiklerle (pwa_installer.py) | Next.js PWA (next-pwa) yerleşik |
| Worker Core | Monolitik `auto_grid_engine.py` | 20+ Modül (SRP, Test Edilebilir) |
| API | Tek `routes.py` | 11 Modüler Router |

---

## 📁 Önemli Veri Akışları

1. **Başlatma**: Frontend → REST `/api/accounts` → Hesap listesi → Seçim → WebSocket `start` komutu → Worker `bot_runner` başlatır
2. **Metrik Akışı**: Worker (MT5) → `grid_orchestrator` → `grid_metrics` → WebSocket broadcast → Frontend `useBotRuntimeStore`/`useSystemStore` günceller → UI yeniden render
3. **Ayar Değişikliği**: Frontend `SettingsForm` / `ZoneSettingsPanel` → REST `/api/settings` + WebSocket `update_settings` → Worker `config.py` kaydeder → Motor çalışma anında uygular
4. **Durum Kurtarma**: Worker başlangıçta `state_manager.py` ile MT5'ten açık pozisyon/emirleri çeker → `data/state_*.json` yeniden inşa edilir → Frontend'e `state_restored` eventi gönderilir
5. **Grid İşlem Döngüsü**: `grid_orchestrator` → `grid_zone_selector` → `grid_execution` (grid math) → `grid_orders` (MT5 emir CRUD) → `grid_position_sync` (zombi/kısmi dolum) → `grid_metrics` (telemetri)

---

## 🎨 UI/UX Yapısı

### Sayfa Yapısı

| Rota | Açıklama | Ana Bileşenler |
|------|----------|----------------|
| `/` | **Dashboard (Ana Sayfa)** | AccountSelector, ZoneSettingsPanel (sol 2/3), LogViewer, BotControls, SettingsForm (sağ 1/3), 📈 Grafik Butonu |
| `/chart` | **Grafik** (tek grafik, mod yok: UI-22) | Formasyon ve setup katmanları aynı mumlarda (zaman dilimi, eksik veri, piyasa araları, bölge bandı, kademeler, pozisyon/emirler, RSI); hesap/sembol/tarih aralığı seçimi, lisans bilgisi; durum URL'de (`?account=&symbol=&zone=&tf=&range=`), eski `mode=` yok sayılır |
| `/stats` | **İstatistik** (UI-23) | KPI, eğriler, bölge/setup dağılımı, MFE/MAE (`StatsTab`); hesap/setup/tarih aralığı seçimi; durum URL'de (`?account=&zone=&range=`); eski `/chart?…&tab=stats` buraya yönlendirilir; ortak durum `hooks/useChartContext.ts` |
| `/backtest` | **Backtest** *(B7/B8: BKT-08/11/12/13/14, Codex)* | İki sekme (BKT-33, `BacktestTabs`, adreste `tab=`): "Formasyon" (henüz boş, plan 1208-B1) ve varsayılan "Grid". Grid sekmesi: en çok 6 yerel setup kopyası, aynı anda 2 bağımsız koşu, ortak ZoneFieldsEditor ile düzenleme, çoğaltma ve silme; karşılaştırma tablosu ve equity overlay, KPI/sonuç özeti, grafik + tekrar oynatma (B6; en çok 50.000 tamamlanmış mum ve replay imlecinden sonraki veriler gizli), işlem tablosu. Hesaplama tarayıcıda (`lib/backtest/`, Web Worker), worker mum/sembol verisini sağlar. Setup ve koşu durumu `useBacktestStore`, worker haritası `useBacktestRun` içindedir. Aynı dönem ve bilinen hesap para birimi için bağımsız equity toplamı mümkündür; alternatif mum yolları birlikte toplanmaz. PresetPanel ve backtestPresetApi kullanıcıya ait preset'leri GET/POST /api/backtest/presets ve PUT/DELETE /api/backtest/presets/{id} üzerinden yönetir (api/backtest_presets.py; market.sqlite migration 3). BKT-14: LiveCompareSection ("Live-Vergleich") tamamlanan koşuları devralır, canlı deal'leri magic'e göre backtest işlemleriyle eşler (`lib/backtest/liveCompare.ts`) ve raporu GET/POST /api/backtest/reports, GET/DELETE /api/backtest/reports/{id} ile saklar (api/backtest_reports.py; market.sqlite migration 5, tablo backtest_reports; kullanıcı yalnız kendi raporlarını, admin hepsini görür). TransferDialog hedef hesabı/setup'ı seçer; useZoneTransferStore ve useZoneTransfer kaydedilmiş ayarlar yüklendikten sonra yalnız taslağı değiştirir. Yeni setup pasiftir; otomatik kayıt yoktur. Plan: `docs/journal/2026-10-06-backtest-module-plan.md` |
| `/formasyon` | Yönlendirme | `/chart` adresine yönlendirir (sorgu dizesi korunur; eski `mode=` yok sayılır); Formasyon artık `/chart` tek grafiğinin bir katmanıdır (`components/chart-page/OneChart.tsx`) |
| `/vps` | **Ayarlara yönlendirme** (eski VPS sayfası) | Ayar penceresini “VPS ve sistem” bölümünde açar ve `/` rotasına gider. İçerik `components/settings/system/*` (Durum, Güncelleme, Yeniden başlatma, Loglar) ve `SystemSection`; VpsElevatedWarning (admin haklı süreçler), AutoUpdateRow, `useVps` (SSH, yalnız localhost) ve `useWorkerSystem` (worker API) kullanılır |

### Bileşen Sorumlulukları

| Bileşen | Sorumluluk | State Kaynağı |
|---------|------------|---------------|
| `ZoneSettingsPanel.tsx` | **Semboller ve setup'lar (ZON-20)**: bölgeleri sembole göre gruplar (sembol kartı, içinde her setup için ZoneCard), Sembol Ekle / Setup Ekle / sil, Kaydet | `useSettingsStore` (`engineOrder`) + REST API |
| `SettingsForm.tsx` | **Global Ayarlar**: ORDER_TYPE, LOOP_INTERVAL_SECONDS | `useSettingsStore` + REST API |
| `BotControls.tsx` | Bot Başlat/Durdur, Temizle, Sembol Seçimi, Canlı Metrik Gösterimi | `useBotRuntimeStore`, `useAccountStore` |
| `AccountSelector.tsx` | Hesap seçimi, yeni hesap ekleme, bağlantı testi | `useAccountStore` |
| `SymbolAutoComplete.tsx` | Sembol arama, otomatik tamamlama, klavye navigasyonu | `useSymbolDetails` hook |
| `LogViewer.tsx` | Real-time log akışı, filtreleme, seviye renklendirme | `useLogsStore` |
| `SaveSettingsBar.tsx` | Değişiklik takibi, kaydet/iptal barı | `useSettingsStore` (dirty tracking) |
| `UpdateModal.tsx` | Versiyon güncelleme bildirimi, changelog | `useSystemStore` |

### Hesap Bileşenleri (`components/account/`)

| Bileşen | Sorumluluk |
|---------|------------|
| `AccountSelector.tsx` | Ana hesap seçim dropdown, yeni hesap butonu |
| `AccountForm.tsx` | Hesap oluşturma/düzenleme formu |
| `AccountFormDialog.tsx` | Form modal wrapper |
| `../settings/AccountsSection.tsx` | Ayarlar › MT5 hesapları: hesap listesi, bot durdurma, log, düzenleme, silme |
| `AccountDropdown.tsx` | Hesap liste dropdown içeriği |
| `EnvTypeBadge.tsx` | LIVE/DEMO ortam etiketi |
| `MT5PathSelector.tsx` | MT5 terminal yol seçici |
| `PasswordField.tsx` | Güvenli şifre girişi (göster/gizle) |

### Zone Bileşenleri (`components/zone/`)

| Bileşen | Sorumluluk |
|---------|------------|
| `SymbolCard.tsx` | Sembol kartı: sembol alanı (tüm setup'lara uygulanır), setup sayısı, fiyat, piyasa durumu, Setup Ekle |
| `AddSymbolDialog.tsx` | Sembol Ekle penceresi: sembol seçilir, ilk setup otomatik oluşur |
| `ZoneCard.tsx` | Tek setup'ın (bölgenin) kartı |
| `ZoneHeader.tsx` | Setup başlığı („Setup n“), aktif/pasif toggle, Kaydet, Test, silme menüsü |
| `ZoneBasicFields.tsx` | Order Type (BOTH'ta yanında „BUY/SELL aynı“ anahtarı), Min/Max fiyat, giriş modu (sembol, sembol kartının başında) |
| `ZoneGridFields.tsx` | Grid adımı, lot, TP, SL; „zarara göre aralık“ anahtarı grid adımı ve önizlemesinin altında aynı blokta; „ilk pozisyonu hemen aç“ SL yanında |
| `ZoneSellFields.tsx` | Satış yönü ayarları (ayrı grid, lot, TP, SL) |
| `ZoneBreakoutFields.tsx` | „Sadece trend yönünde“ anahtarı, pullback, alt/üst seviyeler, maks. pozisyon |
| `ZoneExitFields.tsx` | „Bölgeden çıkınca temizle“ anahtarı ve yanında yön, hedef, kapsam, tetikleyici, zaman dilimi |
| `ZoneFractalFields.tsx` | Fraktal girişi: emir türü, zaman dilimi, lot, emir sayısı, maks. pozisyon; SL anahtarı + SL yöntemi; „TP tutar olarak“ anahtarı + TP; sonraki emir kayıp sınırı (Forex pip / broker tick), fiyat mesafesi önizlemesi |
| `FieldSwitch.tsx` | Alan satırındaki anahtar: kontrol ettiği alanın yanında, giriş kutularının hizasında (kompakt setup, ZON-20) |

### Hook'lar (`hooks/`)

| Hook | Sorumluluk |
|------|------------|
| `useAccountSettings.ts` | Hesabın ayarlarını `useSettingsStore`'a yükler (`always` = Dashboard, `ifMissing` = Analiz: kaydedilmemiş değişiklikler kalır) |
| `useAnalysisParams.ts` | Analiz sayfasının URL durumu |
| `useBrokerClock.ts` | Broker saati farkı (`/market/{id}/clock`) |
| `useSymbolDetails.ts` | Sembol detayları (digits, point, min/max lot, swap), cache'leme |
| `useZoneActions.ts` | Zone CRUD aksiyonları (add, remove, update, reorder, duplicate) |
| `useZoneDirtyTracking.ts` | Form değişiklik takibi, kaydet/iptal durumu |
| `useZoneFieldHandlers.ts` | Alan seviyesi event handler'lar, validasyon |

---

## 📝 Proje Sürümü

**Mevcut Sürüm: v0.7.39**

Bu dokümantasyon projenin **tam dosya yapısını** ve **mimari bileşenlerini** yansıtmaktadır. Tüm dosya yolları mevcut repo yapısıyla senkronize edilmiştir.

## Ortak grafik çalışma alanı (2026-10-30)

- `src/components/chart-workspace/`: analiz, backtest ve formasyon grafikleri için çizim araçları, gösterge penceresi ve görünüm ayarları.
- `src/lib/chart-workspace/`: tipli ayarlar, RSI/EWO dahil gösterge hesapları, araç grupları, isteğe bağlı yerel çizim birleştirmesi ve replay çizim görünürlüğü.
- `src/store/useChartWorkspaceStore.ts`: tarayıcı genelindeki görünüm/şablonlar; kaynak, hesap, sembol ve bağlama göre ayrılmış grafik belgeleri; isteğe bağlı ortak çizimler ve sekmeler arası güvenli yerel kayıt.
- Analiz adresinde setup yoksa serbest grafik açılır. `mode=setup` ve eski `zone=` bağlantıları setup bağlamını korur.
- Broker zamanı, mevcut market API kimlik doğrulaması ve veri kalitesi uyarıları korunur. Worker ve işlem mantığı değişmez.

## Formasyon alarmı worker'da, Telegram kanalı (plan 1219-A1, 2026-12-20)

Formasyon alarmını artık yalnız worker karşılaştırır ve bildirir (karar 1219-A1.3). Tarayıcı bildirimleri worker'dan alır. Plan ve fazlar: `docs/journal/2026-12-19-formation-alarm-worker-telegram-plan.md`.

- **Deno tarama servisi (FRM-80):** `worker_python/src/utils/scan_service.py` bir Deno alt süreci başlatır (`deno` pip paketinden, sabit sürüm). Servis `frontend_nextjs/scan-service/main.ts`: stdin/stdout'ta satır başına bir JSON; komutlar `ping`, `plan`, `scan`, `prepare`, `evaluate`, `format`. Tarayıcının formasyon kodunu aynen çalıştırır (`scanFromCandles`, `mergePages`, `evaluateAlarm`). İzin yalnız `frontend_nextjs/` okuma: ağ yok, yazma yok, ortam yok. Mumları worker kendi sürecinde okur (`market_sync.get_rates`) ve işe koyar. Çökme sonrası yeniden başlar (30 dk'da en çok 5). Durum: `GET /api/system/scan-service`.
- **Alarm zamanlayıcısı (FRM-81):** `formation_alarm.py` iş parçacığı 30 sn'de bir bakar; her hesabın broker saatine göre yeni M15 mumu varsa kullanıcıların alarm ürünlerini tarar. Aynı hesap, ürün ve ayar bir kez taranır; her kullanıcı sonucu kendi hafızasıyla karşılaştırır. Erişim her turda `can_access_account` ile denetlenir. Hafıza, geçmiş (kullanıcı ve hesap başına son 100) ve kesinti durumu `data/formation_alarm.sqlite` içinde (`formation_alarm_db.py`). Anahtar `FORMATION_ALARM_WORKER=1`; sınır `FORMATION_ALARM_MAX_PRODUCTS` (50), servis sayısı `FORMATION_ALARM_SERVICES` (1–2). Durum: `GET /api/system/formation-alarm` (yönetici).
- **Telegram akışı (FRM-82, FRM-83):** Tek ortak bot, anahtar yalnız VPS ortamında (`TELEGRAM_BOT_TOKEN`). `telegram_bot.py` long polling ile `/start <kod>` ve `/stop` okur; kullanıcı Ayarlar › Bildirimler › Telegram sekmesinde (`TelegramTab.tsx`) tek kullanımlık kodla sohbetini bağlar. Bildirim, hafıza ve geçmişle aynı işlemde kuyruğa yazılır (`tg_*` tabloları); gönderen iş parçacığı metni servis komutu `format` ile kullanıcının dilinde yapar (`alarmTelegram.ts`). Bir turda 3'ten çok bildirim varsa tek özet mesaj gider. "Grafikte aç" düğmesi `APP_PUBLIC_URL/chart?alarm=<kayıt no>` açar; bağlantıda hesap numarası yoktur. Alarm tablosunda Telegram sütunu maske bit 9'dur (set = açık).
- **Telegram formasyon resmi (FRM-92, FRM-93, FRM-94):** `formation_alarm.py` tarama anında bildirimin formasyonunu ve o zaman diliminin mumlarını `telegram_shots.py` içinde bellekte tutar. `telegram_bot.py` gönderirken `shot_browser.render` görünmeyen Edge/Chrome ile `/shot` sayfasını açar, veriyi `window.chartfoShot(...)` ile verir ve ekran resmini alır; sayfa worker'a hiç bağlanmaz. Resim, metin ve düğme tek `sendPhoto` mesajıdır; resim yoksa metin gider.
- **Tek kaynak (FRM-84):** Worker yeni bildirimi `ws_server.py` üzerinden o kullanıcının açık bağlantılarına `formation_alarm` mesajı olarak yollar. Tarayıcıda `FormationAlarmFeed.tsx` kartı gösterir; Web Lock'u tutan sekme sistem bildirimini ve sesi de verir. Geçmiş `GET/DELETE /api/me/formation-alarm/history`; sayfa açılınca "son açılıştan beri" kartı bu cihazın gördüğü son numaradan sonrakileri gösterir. Ürünlerin otomatik araması tarayıcıda görüntü için sürer.
