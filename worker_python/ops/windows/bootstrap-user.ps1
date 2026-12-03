# Nicht-erhoehter Teil von bootstrap.ps1: klont das Repo (nur wenn es fehlt, kein "git pull" -
# Rechte-Regel), legt die Python-venv an, installiert requirements.txt, erzeugt (falls noetig)
# WORKER_API_KEY. Laeuft NIE direkt, sondern
# als geplante Aufgabe mit RunLevel Limited (bootstrap.ps1 registriert/startet/entfernt sie
# wieder), damit git/pip garantiert ohne Adminrechte laufen - sonst gehoeren die Repo-Dateien
# hinterher dem Administrator und der normale Worker kann sie nicht mehr ueberschreiben.
#
# Schreibt am Ende IMMER genau ein JSON-Objekt {ok, message, ...} nach -ResultFile; bootstrap.ps1
# wartet darauf. Der Cloudflare-Tunnel (Dienst cloudflared, Token) wird hier nie angefasst:
# setup_tunnel.ps1 richtet ihn ein (Administrator).
#
# Datei bewusst nur ASCII: Windows PowerShell 5.1 liest Skripte ohne BOM als ANSI.
param(
    [Parameter(Mandatory = $true)] [string]$RepoPath,
    [Parameter(Mandatory = $true)] [string]$RepoUrl,
    [Parameter(Mandatory = $true)] [string]$ResultFile
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Test-Elevated {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Write-Result([bool]$ok, [string]$message, [hashtable]$extra) {
    $obj = [ordered]@{ ok = $ok; message = $message }
    if ($extra) { foreach ($key in $extra.Keys) { $obj[$key] = $extra[$key] } }
    ($obj | ConvertTo-Json -Compress -Depth 5) | Set-Content -Path $ResultFile -Encoding utf8
}

try {
    # Zweite Absicherung neben "RunLevel Limited": bricht ab, falls diese Datei je direkt
    # (erhoeht) aufgerufen wird, statt ueber die geplante Aufgabe.
    if (Test-Elevated) {
        throw 'bootstrap-user.ps1 laeuft mit Adminrechten - abgebrochen. git/pip duerfen auf dem VPS nie als Administrator laufen.'
    }

    # 1) Repo: klonen nur wenn es noch nicht existiert. NIE "git pull" hier (Rechte-Regel;
    #    Updates laufen ueber den Worker selbst bzw. die Aufgabe AutoGrid-Update).
    if (-not (Test-Path (Join-Path $RepoPath '.git'))) {
        $parent = Split-Path $RepoPath -Parent
        if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
        & git clone $RepoUrl $RepoPath
        if ($LASTEXITCODE -ne 0) { throw "git clone fehlgeschlagen (Exit $LASTEXITCODE)." }
    }
    $workerDir = Join-Path $RepoPath 'worker_python'
    if (-not (Test-Path $workerDir)) { throw "worker_python fehlt unter $RepoPath - falscher RepoUrl/RepoPath?" }

    # 2) Python-venv + requirements
    $venvPython = Join-Path $workerDir '.venv\Scripts\python.exe'
    if (-not (Test-Path $venvPython)) {
        & python -m venv (Join-Path $workerDir '.venv')
        if ($LASTEXITCODE -ne 0) { throw "python -m venv fehlgeschlagen (Exit $LASTEXITCODE)." }
    }
    & $venvPython -m pip install --upgrade pip --quiet --disable-pip-version-check
    & $venvPython -m pip install -r (Join-Path $workerDir 'requirements.txt') --quiet --disable-pip-version-check
    if ($LASTEXITCODE -ne 0) { throw "pip install fehlgeschlagen (Exit $LASTEXITCODE)." }

    # 3) API-Schluessel: nur erzeugen, wenn noch keiner gesetzt ist (setx = Benutzer-Variable)
    $key = [Environment]::GetEnvironmentVariable('WORKER_API_KEY', 'User')
    if (-not $key) {
        $bytes = New-Object byte[] 32
        (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($bytes)
        $key = -join ($bytes | ForEach-Object { $_.ToString('x2') })
        & setx.exe WORKER_API_KEY $key | Out-Null
    }

    Write-Result $true 'Repo, Python-Umgebung und API-Schluessel eingerichtet.' $null
} catch {
    Write-Result $false $_.Exception.Message $null
    exit 1
}
