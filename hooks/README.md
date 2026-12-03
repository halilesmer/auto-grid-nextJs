# hooks/

Push öncesi ve Claude oturumu içindeki otomatik kontroller. Kurallar: [RULES.md](RULES.md).

## Kurulum (klonlanan her makinede bir kez)

```bash
bash hooks/install.sh
```

Bu, `git config core.hooksPath hooks` ayarlar. Claude Code hook'ları `.claude/settings.json` ile zaten aktiftir.

## Ne çalışır, ne zaman

| Hook | Tetikleyici | Kontrol | Süre |
|---|---|---|---|
| `pre-commit` | `git commit` | yasaklı dosya + gizli veri (staged) | <1 sn |
| `pre-push` | `git push` | yasaklı dosya, gizli veri, sürüm dosyaları, `tsc` + `eslint`, worker `.py` sözdizimi, uyumluluk uyarıları, proje günlüğü uyarısı (kod değişip `docs/journal/` kaydı yoksa, RULES §7) | ~5 sn |
| `claude/pre-bash-wait.sh` | Claude her `Bash` öncesi | ön planda bekleme döngüsü (`until/while` + `sleep`) veya ≥60 s `sleep` → engeller; `run_in_background` ya da `timeout ≤120` serbest (RULES §4.15, SYS-14) | <0,2 sn |
| `claude/pre-bash-kill.sh` | Claude her `Bash` öncesi | `pkill`/`killall`/`pgrep`+`kill`, kalıpta bu checkout'un yolu yoksa → engeller; kendi koşunu `scripts/features/precheck.sh --stop` durdurur (RULES §4.16, SYS-16) | <0,2 sn |
| `claude/pre-bash-shared-git.sh` | Claude her `Bash` öncesi | `git stash` her yerde; ana checkout'ta her `checkout`/`switch`/`pull`, `add -A`, `reset --hard`, `clean`, `commit -a`, `rebase`, `merge` → engeller; worktree'de yalnız stash (RULES §4.18, SYS-17) | <0,3 sn |
| `claude/pre-edit-main.sh` | Claude her `Edit`/`Write`/`NotebookEdit` öncesi | ana checkout'ta git'in yok saymadığı dosyayı düzenlemeyi engeller; worktree, gitignore'lu yol ve `.claude/artifacts/` serbest (RULES §4.19, SYS-18) | <0,2 sn |
| `claude/post-edit.sh` | Claude her `Edit`/`Write` sonrası | düzenlenen dosya: `eslint` / Python sözdizimi / gizli veri | ~3 sn |
| `claude/stop-check.sh` | Claude her tur sonunda | tüm değişiklikler: `tsc` + `eslint` + worker + gizli veri. Hata varsa Claude durmaz, düzeltir. Aynı değişiklik seti temiz geçtiyse tekrar çalışmaz. | ~5 sn |

`pre-commit` ve `pre-push` push/commit eden çalışma ağacını (worktree) denetler; `core.hooksPath` ana checkout'taki `hooks/`'u gösterse de `tsc`/`eslint`/`ast` ana checkout'a bakmaz. Worktree'de `node_modules` yoksa kontrol uyarıyla atlanır; ana checkout'unkine düşülmez. Test: `hooks/test_worktree_root.sh`.

Ortak mantık: `lib/checks.sh`. Hepsi taşınabilir bash (Windows'ta Git Bash); `node_modules` veya Python yoksa ilgili kontrol uyarıyla atlanır.

## Acil durumda atlamak

```bash
SKIP_HOOKS=1 git push
```

Sadece gerçekten gerekirse; PR açıklamasına yaz.

## Test hesabı

`test-account.example.md` → `test-account.local.md` olarak kopyala ve doldur (gitignore'lu, şifre içermez). Protokol: RULES.md §3.
