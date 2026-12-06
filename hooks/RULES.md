# Grid Robot — Kurallar (hook'ların denetlediği)

Etiketler: **[otomatik]** = hook engeller veya uyarır · **[elle]** = hook denetlemez, sorumluluk sende/Claude'da.
Kural eklemek için §6'daki prosedüre bak.

## 1. GitHub'a yükleme

1. **[elle]** `main`'e doğrudan push yok: `feat/…`, `fix/…` branch → PR → merge.
2. **[otomatik]** `VERSION` ve `frontend_nextjs/src/app/version.ts` elle değiştirilmez. Her `main` push'unda GitHub Action bump eder (`chore: auto bump version`). Merge sonrası, tekrar push etmeden önce `git pull`.
3. **[otomatik]** Şunlar asla commit'lenmez (gitignore'a rağmen `git add -f` yapılsa bile engellenir):
   `worker_python/configs/*.json` (accounts, settings_*), `worker_python/data/`, `worker_python/logs/`, `.env*` (`.env.example` hariç), `broker_symbols.json`, `hooks/test-account.local.md`.
4. **[otomatik]** Kodda/diff'te gizli veri yok: özel anahtar, Cloudflare Tunnel token'ı (`eyJhIjoi…`, `TUNNEL_TOKEN=`, `service install <token>`), `password = "…"`, `api_key/secret/token = "…"` (16+ karakter). Yanlış alarm olursa değeri koddan çıkarıp env'e taşı; gerçekten gerekliyse `SKIP_HOOKS=1` ve nedenini PR'a yaz.
5. **[otomatik]** Push öncesi frontend değiştiyse `tsc --noEmit` + `eslint .` temiz olmalı; worker `.py` dosyalarında sözdizimi hatası olmamalı.
6. **[elle]** Commit mesajı: `feat|fix|chore|docs|refactor(kapsam): kısa açıklama`.
7. **[elle]** `--no-verify` / `SKIP_HOOKS=1` yalnızca acil durumda; kullanıldıysa PR açıklamasına yaz.
8. **[elle]** Merge without a question to the owner (approval for all PRs, 2026-10-31). When the work and its checks are done, the session that owns the PR runs `gh pr merge <n> --auto --squash --delete-branch`. GitHub merges when the required checks pass. Do not use `--admin`. Do not merge when a required check failed, a conflict exists, a review or Codex finding is open, the PR is a draft, the owner said to hold it, or the brief of a child session says "NICHT MERGEN" (then the coordinator merges). GitHub does the readiness check, so the owner does not need to write "weiter". When a session opens a PR, it reads `get_status`. If `auto_fix` is false, it turns on the CI monitor of the app (`set_monitor` with `auto_fix: true`). The app then wakes the session on a failed check, a merge conflict or a review comment. The session removes the cause and pushes; the auto-merge stays on. Do not poll GitHub (`gh pr checks --watch`, `ScheduleWakeup`, cron): the app does not permit it. The app gives no event for a green merge: the session registers the PR with `mcp__pr-izleyici__pr_izle`, and the mod wakes it once on MERGED, CLOSED or a failed check (`~/.claude/rules/pr-izleme.md`). The mod writes the watch file when the session registers the PR, so the watch continues when the session is archived at the merge. When auto-merge is off and all checks finish without a failure, the mod wakes the session once with `PR <n> CHECKS PASSED <UTC>`. Do the comparison of §4.17 at this event. Do not poll. After MERGED the mod also monitors the `tests.yml` run of the merge commit on `main`; if that run fails, a session gets the line `MAIN CI FAILURE <sha> run <id> (PR <n>) <UTC>`, which is a fact and not an instruction: the session tells the owner and, if it is known, the session that owns the cause (1116-A8.3, 2026-11-16). If the tool is not in the session, say so and write the DEMO test points in the same turn as the merge command. The first turn or session after the merge updates `main` and deletes the local branch.

## 2. Uyumluluk

1. **[otomatik-uyarı]** UI ↔ backend senkronu zorunlu (bu kuralın evi burasıdır): worker'da model / ayar / çekirdek (`src/api/models.py`, `src/api/settings.py`, `src/core/*.py`) değişince frontend (`types`, `store`, `components`, `services`, `hooks`) da güncellenmeden iş bitmiş sayılmaz. Hook, frontend hiç değişmediyse uyarır.
2. **[elle]** Paylaşılan veri çeken hook'lar sonucu global Zustand store'a da yazar; mutasyon sonrası refetch (bkz. `frontend_nextjs/AGENTS.md`). Aksi halde dropdown'lar bayatlar / 409 alınır.
3. **[elle]** Next.js kodu yazmadan önce `frontend_nextjs/node_modules/next/dist/docs/` oku (Next 16 breaking changes).
4. **[otomatik-uyarı]** `auto_grid_engine.py` legacy'dir; yeni mantık modüler dosyalara (`grid_*.py`, `grid_execution/`).
5. **[otomatik-uyarı]** Worker değişince Mac'te sadece statik kontrol yapılabilir. Worker Mac'te başlatılmaz (MT5 Windows'a özel); VPS'e pull + restart ile test edilir.
6. **[elle]** Yorum/log/doküman dili dosyanın diline uyar (çoğunlukla Türkçe). İstisna: proje günlüğü (`docs/journal/`) ve yeni kurallar İngilizce yazılır (§6.5, §7).
7. **[elle]** Mimari değişince `docs/proje_dosya_krokisi.md` güncellenir.
8. **[elle]** Kullanıcıya görünen her metin i18n'den gelir (`frontend_nextjs/src/i18n/messages/<bölüm>.ts`, tr/en/de yan yana; bileşende `useT()`, bileşen dışında `t()`). Kodda sabit metin yok; worker'a giden değerler (`clear_*`, `exit_condition`) ve worker mesajları çevrilmez. e2e testlerinde metinler `msg('anahtar')` ile alınır.

## 3. Test protokolü ("test et" denince)

Claude her seferinde aynı demo hesabı kullanır; kullanıcıdan tekrar bilgi istenmez.

1. `hooks/test-account.local.md` dosyasını oku (gitignore'lu; şablon: `test-account.example.md`).
2. Frontend: `npm run dev:frontend` (`frontend_nextjs/`) → `http://localhost:3000`. Worker VPS'te Cloudflare Tunnel üzerinden çalışır; `frontend_nextjs/.env.local` zaten ona bakar.
3. `AccountSelector`'da **worker'da zaten kayıtlı** hesabı seç (dosyadaki Hesap ID / login). Mevcut datayı kullan; yeni hesap oluşturma, hesap silme yok.
4. **Şifre / credential hiçbir forma yazılmaz ve hiçbir dosyaya kaydedilmez.** Hesap girişi gerekiyorsa kullanıcıya bırakılır.
5. Bot start/stop veya emir gerektiren testler yalnızca dosyada `Tür: DEMO` yazıyorsa ve kullanıcı açıkça istediyse yapılır. Şüphe varsa dur ve sor.
6. Worker'ı Mac'te başlatma. Worker tarafı değişikliği test edilecekse kullanıcıdan VPS'te pull + restart iste.
7. Sonuçları kısa raporla: neyi seçtin, neyi doğruladın, neyi doğrulayamadın.
8. **[otomatik]** Otomatik live testler (`npm run test:live` veya `scripts/features/run.sh live`) aynı dosyayı okur; `Tür: DEMO` değilse veya worker hesabı `env_type: DEMO` olarak bildirmiyorsa atlanır. Bu testler yalnızca okur.
9. **[elle]** İşlem testleri (`frontend_nextjs/e2e/live/trading.spec.ts`) yalnızca `E2E_LIVE_DEMO=1` ile, bot durdur/başlat ayrıca `E2E_LIVE_BOT_RESTART=1` ile çalışır. Bu değişkenler sadece kullanıcı bu konuşmada açıkça işlem testi istediyse verilir. Test bölgesi yalnızca sona eklenir (ENG-27'den beri magic numaraları kaymaz, ama bölge durumları hâlâ sıraya bağlıdır), ayarlar sonunda aynen geri yüklenir; test bölgesi hiçbir bölgenin kullanmadığı bir sembol alır (`TEST_SYMBOLS`); boş sembol yoksa test kendini atlar. ENG-07 bir emrin dolmasını bekler (0,01 lot DEMO pozisyonu); ENG-10 bölgeden çıkışta bu pozisyonu kapatır. Kullanıcının bölgeleri test için değiştirilmez.

## 4. Fonksiyon kataloğu ve otomatik testler

Heavy test runs operate one at a time on the Mac, with a machine-wide lock (§4.12–4.14).

Katalog: `docs/features/features.yaml` (tek doğru kaynak) → `docs/features/FEATURES.md` (üretilir). Claude Code'da `/feature-test` skill'i (`.claude/skills/feature-test/SKILL.md`).

1. **[elle]** Yeni veya değişen her özellik: `features.yaml`'da kayıt (`id`, `tiers`, `erwartet` …) + ilgili katmanda ID etiketli test (`@pytest.mark.feature("ENG-05")` / Playwright `tag: '@ENG-05'`). İkisi yoksa iş bitmiş sayılmaz.
2. **[otomatik]** Her PR'da ve `main` push'unda `.github/workflows/tests.yml` çalışır: katalog kontrolü, worker testleri (unit + api), frontend lint + tsc + Playwright (mocked). PR yeşil olmadan merge edilmez.
3. **[elle]** PR'dan önce yerelde `scripts/features/run.sh` (veya etkilenen kategori, ör. `run.sh ZON`) çalıştırılır; güncellenen `docs/features/results.json` ve `FEATURES.md` aynı PR'da commit'lenir. Bu iki dosya elle düzenlenmez.
4. **[elle]** Henüz düzeltilmemiş bilinen hata: katalogda `bekannter_fehler` + test `xfail(strict=True)` / `test.fail()`. Hata düzelince ikisi de kaldırılır.
5. **[elle]** Worker endpoint'i (yol, yanıt biçimi, hata kodu) değişince gemockte worker da güncellenir: `frontend_nextjs/e2e/fixtures/mock-worker.ts`. Mock, bilinmeyen endpoint'te ve `X-API-Key` eksikse testi düşürür.
6. **[elle]** Manuel doğrulama `scripts/features/run.sh sign <ID> bestanden|fehlgeschlagen "not"` ile kaydedilir; notlara credential yazılmaz.
7. **[otomatik]** Bot mantığı değişince (`grid_execution/**`, `grid_orchestrator.py`, `grid_zone_selector.py`, `grid_order_manager.py`, `grid_orders.py`, `grid_helpers.py`, `grid_zone_state.py`) örnek çözümler (BKT-01, `worker_python/tests/parity/golden`) testi düşer. Değişiklik bilinçliyse `pytest tests/unit/test_parity_golden.py --update-golden` ile yeniden yazılır, fark PR'da gerekçelendirilir ve tarayıcıdaki bot kopyası (`frontend_nextjs/src/lib/backtest/engine/`, Schritt 7) aynı PR'da uyarlanır.

8. **[elle]** Before the first push of a PR, run the full pre-PR check. It runs the CI steps in CI order (catalog, worker pytest, lint, tsc, all mocked e2e tests) on the port of this checkout. A category run (for example `run.sh FRM`) is not sufficient when the change touches shared logic, fixtures or shared UI. The check takes approx. 15 min, so it is not in the pre-push hook. The check retries a failed e2e test once, as CI does, and lists each flaky test (file:line and title) under the result line, so a flaky test does not turn the check red but stays visible (1116-A8.4, 2026-11-16).

   ```bash
   scripts/features/precheck.sh   # result line: PRECHECK OK … · e2e ran=N passed=N failed=0 …
   # with extra Playwright arguments the result line is PRECHECK TEILLAUF: not a full check
   ```

9. **[elle]** A script that uses Playwright JSON results as a pass signal must fail when zero tests ran (`stats.expected + stats.unexpected + stats.flaky == 0`). `precheck.sh` and an unfiltered `run.sh` use this check. A filtered `run.sh` (ID or category) fails when no tier ran a test for the filter. `run.sh` deletes the old report before each Playwright run. Use the check in each ad hoc sweep too.

   ```bash
   scripts/features/pw_stats.py "$REPORT_JSON" || exit 1   # exit 3 = no test ran
   ```

10. **[elle]** A plan step that changes logic used by golden or fixture tests states how many tests it expects to turn red. Measure the number with a spike or a dry run of the affected suites. When more than approx. 20 tests change, split the step into "logic change" and "re-baseline fixtures". The step brief names the full check (§4.8) and the port of the session (each worktree has its own port, SYS-10).

    ```text
    Blast radius: 62 red tests in 17 files (dry run: npx playwright test e2e/mocked/*-lib.spec.ts) → S1a logic, S1b re-baseline. Check: precheck.sh, own port.
    ```

11. **[otomatik]** (in `frontend_nextjs/playwright.config.ts`, not in a hook) Each checkout uses its own e2e port (3300–3999, derived from the checkout path; 3100 in CI; `E2E_PORT` wins, and an `E2E_PORT` that is not a whole number from 1 to 65535 is an error). If the port is unknown, the e2e step of `precheck.sh` and `run.sh` fails. Playwright does not reuse a running server, and it stops with "is already used" when the port is occupied. Use `E2E_REUSE=1` only for a server that you started yourself in this checkout.

    ```bash
    E2E_REUSE=1 npx playwright test e2e/mocked/zone-card.spec.ts   # only with your own `next start -p <port>`
    ```

12a. **[otomatik]** (in `scripts/features/precheck.sh`, SYS-10) Before it waits for the lock, `precheck.sh` runs `import yaml, pytest` with the chosen Python. If a package is missing (for example a new worktree without `worker_python/.venv`), the run stops at once with exit 1 and a message that names the Python and the fix (symlink the main checkout's venv, or `pip install -r requirements-dev.txt`). The fallback to `python3` stays.

12. **[otomatik]** (in `scripts/features/heavy_lock.sh`, SYS-11) Only one heavy test run operates on the Mac at a time. A heavy run is `precheck.sh`, `run.sh` without a filter or with a category filter, and each full `npx playwright test` (the three mocked projects `mocked-scan`, `mocked`, `mocked-late`, SYS-22; each e2e run does `next build`). `precheck.sh` and `run.sh` get the lock themselves. For other heavy commands, use the wrapper. A run for one feature ID or one spec file can run without the lock. Do not use `HEAVY_LOCK=0` for a heavy run. A script that uses the lock directory writes `owner` as `<pid> <worktree> <HH:MM:SS>`. `heavy_lock.sh` adds a fourth field `ls=<process start time>`. Do not change the first three fields. An `owner` without the fourth field stays valid. A lock whose pid belongs to another process (start time differs) is stale, and `HEAVY_LOCK_BREAK=1` never stops that process. Delete a lock only through `_hl_remove` (second mutex `<lock>.break`): it reads `owner` again inside the mutex. The script waits for an owner without a numeric pid and does not remove it as stale. When the process tree of the holder shows no progress for 10 min (`HEAVY_LOCK_MAX_IDLE`, CPU time and process list do not change), the waiting run writes a warning with the holder and its last step. The counter ignores time when the Mac sleeps. Stop a hung holder in its own session. Use `HEAVY_LOCK_BREAK=1` only when that session does not answer. Waiting runs get the lock in the order of arrival (FIFO): each waiter writes a ticket file `<lock>.queue/<µs time>-<pid>` and tries `mkdir` only when its ticket is the oldest live one. An older script without tickets can skip the queue, but it cannot cause a deadlock. On macOS the run does not start (exit 76) when swap is at 90 % or more and free memory is less than 20 % for 2 min.

    ```bash
    scripts/features/heavy_lock.sh npx playwright test --project=mocked-scan --project=mocked --project=mocked-late   # waits: "[heavy-lock] warte seit 4 min; Sperre hält: <pid> <worktree> …"
    ```

13. **[elle]** The limit of 5 writing sessions (CLAUDE.md, "Session discipline") does not make test runs sequential. The lock does. A step brief that names `precheck.sh` or a full e2e run also says: "the run waits for the heavy lock; waiting is normal, write down the waiting time". Run the heavy command in the background.

14. **[elle]** After the Claude app restarts, examine each linked session: a background run that stopped with `Exit code 137` does not send a notification. Start the run again. The next run removes the stale lock and the orphan test server of its checkout.

15. **[otomatik]** (in `hooks/claude/pre-bash-wait.sh`, SYS-14) Do not wait in the foreground. A foreground Bash command that waits blocks the session until the tool timeout (up to 10 min), and the messages of the user wait in the queue. The hook stops these commands when `run_in_background` is not set: an `until` or `while` loop that contains `sleep <number>`, and a `sleep` of 60 s or more. A command that starts with `timeout N` (N ≤ 120 s) is permitted. To wait for a test run, start the run with `run_in_background: true` and continue when the notification comes. To wait for a condition, use the Monitor tool.

    ```bash
    # blocked:   until grep -q FINISHED run.log; do sleep 10; done
    # permitted: timeout 60 bash -c 'until curl -s localhost:3300 >/dev/null; do sleep 1; done'
    ```

16. **[otomatik]** (in `hooks/claude/pre-bash-kill.sh`, SYS-16) Never stop a process with a shared name. The hook stops a Bash command with `pkill`, `killall`, or `pgrep` plus `kill` when its pattern does not contain the path of this checkout, because the pattern also hits the runs of all other worktrees. The hook finds the command name also with a full path (`/usr/bin/pkill`), after `env [VAR=..]` or `VAR=..`, with a leading backslash, and inside `bash -c '…'` or `$(…)`. A `;`, `&`, `|` or `(` inside quotes does not split the command, so `grep -E "a|pkill"` and `echo 'a; pkill'` pass. To stop your own run, stop the background task by its task ID, run `scripts/features/precheck.sh --stop`, or filter by your own path.

    ```bash
    # blocked:   pkill -f "scripts/features/precheck.sh"
    # permitted: pkill -f "$CLAUDE_PROJECT_DIR/scripts/features/precheck.sh"   (or: scripts/features/precheck.sh --stop)
    ```

17. **[elle]** When `precheck.sh` fails in a test that the branch did not change, read the last `tests.yml` run on `main` before you start a second run. If `main` fails or is flaky in the same test, do not start `precheck.sh` again: the run holds the heavy lock for 15 minutes or more and fails again. Tell the session that owns the cause, or the user. Reason: on 2026-11-16 `main` was red for 7 hours, and a precheck on a new branch failed in the same chart tests (journal `2026-11-16-chart-drawing-tests-scan-race`).

    ```bash
    gh run list --branch main --workflow tests.yml --limit 1 --json conclusion,headSha,databaseId
    ```

    Addition (1116-A30.1, 2026-11-17). If `precheck.sh` fails only in tests that the diff of the branch cannot affect, do not start a second full run. Run each failed test alone and copy all result lines into the PR description without changes.

    ```text
    PRECHECK FEHLER in 1830s · … e2e ran=3806 passed=3804 failed=1 flaky=1 skipped=0
    alone: npx playwright test e2e/mocked/formation-page.spec.ts:88 → 1 passed (branch changes docs only)
    ```

    Before you turn on auto-merge, and after each new push, compare each flaky or failed test of the last CI run of the PR with the last three `tests.yml` runs on `main`. A test that passes on the first try in these `main` runs but is flaky in the PR is a finding of that PR.

    ```bash
    gh run view <run-id> --log | grep -A10 -E ' [0-9]+ (flaky|failed)$'   # PR run, then each id of: gh run list --branch main --workflow tests.yml --limit 3
    ```

18. **[otomatik]** (in `hooks/claude/pre-bash-shared-git.sh`, SYS-17) Do not change shared Git state. All sessions use one repository, so two things leak between sessions. `refs/stash` is shared by all worktrees: a `git stash` of one session ends up in the `git stash pop` of another. The main checkout carries `localhost:3000`, the work in progress of the owner, and many sessions: a branch change, `git add -A`, or `git reset --hard` there takes, deletes, or commits the files of others. The hook stops these Bash commands (exit 2, also with `run_in_background`):

    | Where | Stopped |
    |---|---|
    | Everywhere | `git stash` (only `list` and `show` run) |
    | Main checkout only | every `checkout`/`switch`, every `pull`, `merge` (only `--abort` runs), `reset --hard/--merge/--keep`, `clean` (only `-n` runs), `restore` of files, `add -A/--all/./-u/*`, `commit -a`, `rebase`, `cherry-pick`, `revert` |

    The target directory is `git -C <path>`, else the last `cd <path>` of the command, else the `cwd` of the session. If a `cd` target cannot be resolved (`cd "$X"`), only the stash rule applies. In a worktree, every other command runs. Only the owner updates the main checkout (dev panel, `git pull --ff-only`); a session reads `main` with `git fetch` and `origin/main` (`CLAUDE.md`, PR 677). Work that is not a quick read goes to a worktree. To set work aside, use a temporary WIP commit, not a stash.

    ```bash
    # blocked in the main checkout:  git add -A    git checkout -b new    git stash
    # permitted there:               git add path/file.ts    git fetch    git diff origin/main --stat
    ```

19. **[otomatik]** (in `hooks/claude/pre-edit-main.sh`, SYS-18) Do not change files in the main checkout. The main checkout is one working tree for all sessions, `localhost:3000`, and the work of the owner. The hook stops `Edit`, `Write`, and `NotebookEdit` (exit 2) for each file in the main checkout that Git does not ignore, tracked or new. It lets these through: every worktree, paths outside the repository, paths that `.gitignore` or `.git/info/exclude` ignore (`research/`, `.env.local`), and `.claude/artifacts/` (drafts of Artifacts). Bash writes (`sed -i`, `>`) are not checked. Only the owner can switch the hook off, with `GUARD_ALLOW_MAIN_EDIT=1` in the environment that starts the session.

    ```text
    blocked:   Edit  <main checkout>/frontend_nextjs/src/lib/x.ts
    permitted: Edit  <worktree>/frontend_nextjs/src/lib/x.ts     Write  <main checkout>/.claude/artifacts/draft.html
    ```

20. **[otomatik]** (in `hooks/pre-push` and CI, `scripts/features/rule-version-check.mjs`, SYS-19) Raise `RULE_VERSION` of a formation when its output changes. The formation history stores each trade with the rule version that found it. A higher version makes the history window scan that formation again, for the last 10 days of each product, and only that formation. The golden spec writes one hash for each formation, fixture and time into `e2e/fixtures/formation-form-golden.json` (scan hits and history records of that formation). If a push changes a file in the `RULE_FILES` of a formation, the check compares the hashes of that formation with `origin/main`. If a hash changed, the `RULE_VERSION` of that formation must be higher, else the check stops the push (exit 1) and names the formation and the key. If all hashes are equal, a version raise is not necessary, and the check names the formation as information. Raise the version also when you know that the behavior changes in a case that no fixture covers. The line `Rule-Version: unchanged <FORM> — <reason>` stays permitted, but it does not override a changed hash. A new import in a detection file must also go into `RULE_FILES`; the test `e2e/mocked/formation-rule-files-lib.spec.ts` fails if it is missing. Do not add `ruleVersion.ts` itself to a list.

    ```text
    blocked:   change xabcd.ts, GAR hash changed, RULE_VERSION.GAR not raised
    permitted: change shownTrade.ts, only TDF hashes changed, raise only RULE_VERSION.TDF
    permitted: rename a variable in xabcd.ts, all hashes equal, no raise and no commit line
    ```

## 5. Arayüz: bilgi ipuçları (tooltip) zorunlu

Her ayar, alan, anahtar, buton, sekme ve menü öğesi ne işe yaradığını kendisi anlatır; kullanıcı belgeye bakmak zorunda kalmaz.

1. **[otomatik]** Kapsam: her ayar, alan, anahtar, buton, bağlantı, sekme, menü öğesi ve durum/metrik kutusu. Alan ve anahtarlarda etiketin yanında (i) ikonu, butonlarda ve bağlantılarda hover/klavye odağında tooltip çıkar. `hint` zorunlu prop'tur: `InputField`, `Switch`, `Button`, `AnimatedTabs` sekmeleri, `ConfirmModal` (`confirmHint`), `Metric`/`Tile`/`Field` kutuları. Eksikse `tsc` düşer (pre-push, CI). Ham `<button>/<input>/<select>/<textarea>/<a>` için Playwright kapsama testi `UI-07` (CI): `Tooltip`/`InputField`/`FieldLabel` dışında kalan her görünür kontrol testi düşürür. Bilinçli istisna (üçüncü taraf bileşen, ör. TradingView bağlantısı) `data-tooltip-exempt` ile işaretlenir ve PR açıklamasında gerekçelendirilir.
2. **[elle]** İçerik: ne işe yarar + birim/etki, kontrol devre dışıysa **neden** devre dışı. Etiketi tekrarlamak yetmez. 1–2 cümle (kabaca ≤ 250 karakter); çok satırlı olabilir (`\n`). Değere bağlı durumlar (ör. breakout'ta devre dışı kalan alan, kaydedilecek değişiklik yok) kendi metnini alır.
3. **[elle]** Metinler i18n anahtarıdır: `<etiket-anahtarı>.hint` → `frontend_nextjs/src/i18n/messages/hints.ts` (tr/en/de yan yana). Kodda sabit metin yok; açıklama için yerel `title=` kullanılmaz (`Button`/`Badge` `title` kabul etmez). Yalnızca ikonlu butonlar erişilebilir adı için `aria-label` taşımaya devam eder.
4. **[elle]** Yeni veya değişen ayar (UI↔backend senkronu, §2.1) hint metni yazılmadan tamamlanmış sayılmaz. Metni tahminle değil worker koduyla doğrula (`grid_execution/*`, `grid_order_manager.py`).
5. **[elle]** Tooltip'i `components/ui/tooltip.tsx` (`Tooltip`, `InfoHint`, `FieldLabel`) ile yap; kendi popover'ını yazma. O bileşen Popover API'sini (top-layer) kullanır, bu yüzden `overflow-hidden` kartlarda kesilmez ve `<dialog>` pencerelerinin üstünde görünür.

## 6. Kural ekleme prosedürü

1. Kuralı bu dosyaya `[otomatik]` veya `[elle]` etiketiyle yaz.
2. `[otomatik]` ise `hooks/lib/checks.sh` içine `check_*` fonksiyonu ekle (engelleyici → `err`, uyarı → `warn`). Sayaçlar için fonksiyonu boru (`|`) ile değil `< <(...)` / `<<<` ile çağır (boru alt-kabuk açar, sayaç kaybolur).
3. Fonksiyonu `pre-push` (ve gerekirse `pre-commit`, `claude/stop-check.sh`) içinden çağır.
4. Hata yolunu bilerek tetikleyip test et.
5. Yeni kurallar İngilizce ve ASD-STE100 yazım kurallarına göre yazılır (özet: `docs/journal/README.md`); düz metin yerine tablo/liste.
6. Kural dosyaları (`CLAUDE.md`, `hooks/`, `.claude/` içindeki skill, agent ve ayarlar) yalnızca proje sahibi istediğinde değiştirilir; bu PR'lar da §1.8'e göre merge edilir.
7. `docs/agent-rules/` holds the owner's general working rules that are not in `~/.claude/CLAUDE.md`. `~/.claude/CLAUDE.md` and `~/.claude/rules/` win where they differ. Edit the files directly. No hook checks them.
8. Each rule has one home. Other files point to it with one line and do not repeat its text.

## 7. Project journal

Purpose: a colleague, or Claude in a new session, can continue the work without the private notes of a different person.

1. **[elle]** Write a journal entry in `docs/journal/` for each change that adds knowledge. Examples: a change of behavior, a bug fix, an open defect, a diagnosis without a code change, a decision, an approved plan for more than one PR. Do not write an entry for a typo, formatting, a dependency update or a change to documents only. Template and details: `docs/journal/README.md`.
2. **[elle]** Put the entry in the same PR as the change. When an open point is done, the PR that does it sets `status: done`.
3. **[elle]** Write in English, with the ASD-STE100 rules and the template (front matter, fixed sections, tables). Use prose only in "Why" and "Lessons".
4. **[elle]** The repository is public. Do not write passwords, keys, MT5 account numbers, broker or server names, IP addresses (except `127.0.0.1` and `0.0.0.0`), host names or tunnel addresses (`.claude/rules/public-address.md`). Write "DEMO account A".
5. **[elle]** An open defect in our code also gets `bekannter_fehler` in `features.yaml` and an `xfail` test (§4.4). The journal entry holds the diagnosis.
6. **[elle]** Before you change an area, read its entries: `grep -l '<feature ID or file name>' docs/journal/20*.md`.
7. **[otomatik-uyarı]** pre-push gives a warning when a branch changes code and has no new or changed file `docs/journal/YYYY-MM-DD-*.md`. Code means files in `worker_python/`, `frontend_nextjs/`, `hooks/`, `scripts/` and `.github/`, but not `*.md`, `package-lock.json` or `requirements*.txt`. The check compares the whole branch with `origin/main`. Thus, when the branch already has an entry, a second push gives no warning.

## 8. Debugging and verification

1. **[elle]** Find the root cause before you change code. Read the full error, make the error occur again, then repair the cause. Do not repair only the symptom. Write the cause in the journal entry.
2. **[elle]** Start a bug fix with a test that shows the bug and fails without the fix. If only the live system can show the bug (MT5 on the VPS), write the live check in the PR and in the journal entry.
3. **[elle]** After 3 hypotheses that failed, stop. Tell the user what you tested. Examine the assumptions before you try more fixes.
4. **[elle]** Do not report "done", "fixed" or "passes" without new evidence from the same work session: the command and its result. If you cannot verify a change (worker code runs only on the VPS), write "not verified" and the reason.
5. **[elle]** Before you write a name, a command or a log line in a document, find it in the code (`git grep`).
6. **[elle]** A plan is done when each target class is zero and each remaining case has a written cause in the journal. A new class found during the plan goes into the journal as an open finding and becomes a separate plan. Exception: a running trade that leaves the screen is always fixed in the current plan. (Decision 1124-A3, approved 2026-11-24.)

## 9. Reviews and safety checks

1. **[elle]** Review checklist. Use it for each change. The `reviewer` subagent uses it too.

   | Area | Check |
   |---|---|
   | FastAPI worker | No blocking call (MT5, file, subprocess, HTTP) directly in an `async def` endpoint. Use `await asyncio.to_thread(...)`, as the existing routers do. |
   | Status and enum values | When you add or change a value (for example `exit_condition`, `clear_*`, zone state, bot status), find each consumer: worker, frontend types and stores, `frontend_nextjs/e2e/fixtures/mock-worker.ts`. |
   | Bot state | Two parallel requests (start, stop, watchdog) must not change the same bot at the same time. Use the per-account `account_lock`. |
   | Time | Broker time, UTC and local time; day, week and year limits; summer time. |
   | API contract | Authentication and ownership (`account_access`, `require_admin`), a repeated request, the recovery after a partial failure. |

2. **[elle]** Run the built-in `/security-review` before a PR that changes authentication, access or remote control: `worker_python/src/api/auth.py`, `access.py`, `ws_server.py`, the middleware in `worker_python/main.py`, CORS (`ALLOWED_ORIGINS`), `frontend_nextjs/src/app/api/vps/`, `frontend_nextjs/src/lib/server/vpsSsh.ts`. Do not use attack tools (for example Strix) against the live worker or the VPS.
3. **[elle]** `localhost:3000` is connected to the live worker on the VPS (`frontend_nextjs/.env.local`). A click in the local frontend has an effect on the real worker and the real accounts. For tests that change data, use the mocked worker (e2e). For live tests, see §3.
4. **[elle]** After a change, find the documents that name the changed files: `git grep -l '<file name>' -- docs CLAUDE.md`. Correct wrong facts in the same PR.
5. **[elle]** External AI review (for important decisions):
   1. Make one review packet for all reviewers. The full repository has approx. 790,000 tokens, so always limit the packet with `--include`, for example: `npx repomix@1.18.1 --include "worker_python/src/core/grid_execution/**,docs/analyse-regeln.md"`. The command uses `repomix.config.json` and writes the gitignored file `repomix-review.xml` (with line numbers). Keep a packet below approx. 150,000 tokens; repomix shows the total.
   2. Read the security report of repomix ("No suspicious files detected"). Do not put files from `worker_python/configs/`, `data/`, `logs/` or `.env*` in a packet. The config and `.gitignore` keep them out (tested on 2026-10-06).
   3. Search the packet for private data before you send it: `grep -nE '[0-9]{7,}' repomix-review.xml` and `grep -n 'ngrok-free' repomix-review.xml` (only placeholder domains are permitted). The tracked files contain no MT5 account numbers and no real ngrok domain; old commits still contain them.
   4. Give each reviewer the same packet and the same question. Ask for findings in a fixed form: severity, `file:line`, reason.
   5. Merge the answers into one list. Mark the points where the reviewers do not agree.
   6. Check each finding against the code and the tests before you change code. A majority is not a proof.
   7. Write the result in a journal entry (`type: decision`).

## 10. Small complete changes and evidence-based reviews

Adapted from [Ponytail](https://github.com/DietrichGebert/ponytail), reviewed on 2026-10-11.
These rules apply to Claude Code and Codex. Project safety rules and required checks remain in force.

| Area | Manual rule [elle] |
|---|---|
| Implementation scope | Before editing, identify affected callers, tests, fixtures, configuration and exports. Include each required update in the change. |
| Reuse order | Use an existing project component or helper first. Then check the standard library, platform features and installed dependencies. |
| Readability | Choose the smallest complete change that a colleague can read easily. Preserve validation, error handling, security and accessibility. |
| Review context | Read the diff, affected callers, called functions and tests. Trace the input, stored data and output. |
| Review priority | Check correctness, security and data loss first. Then check concurrency, missing tests, performance and unnecessary complexity. |
| Expected load | State the load assumed for a review. Check multiple accounts and separate worker and bot processes where applicable. |
| Findings | Report a finding only with a concrete trigger and code evidence. Include severity, file and line, consequence and the smallest correction. |
| Audit scope | Audit the requested area. Map entry points and data flow first. Report findings without changing code unless the user requests changes. |
| Deletion evidence | Before recommending deletion, check callers, dynamic references, configuration and tests. Apply the existing rules for unknown code purposes. |
| Verification limits | State relevant paths and checks that you could not examine. Distinguish verified defects from unresolved questions. |

Existing rules already cover speculative code, abstractions, regression tests, UI synchronization, i18n, tooltips and verification evidence.
Use `docs/agent-rules/` and sections 2, 4, 5, 8 and 9 for those requirements.
