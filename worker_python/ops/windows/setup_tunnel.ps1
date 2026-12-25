#Requires -RunAsAdministrator
# Richtet den Cloudflare-Tunnel auf dem VPS ein (1202-A12.1). In einer Administrator-PowerShell
# ausfuehren; darf beliebig oft wiederholt werden. setup_vps.ps1 ruft dieses Skript auf, sobald der
# Dienst "cloudflared" existiert.
#
#   powershell -ExecutionPolicy Bypass -File .\setup_tunnel.ps1
#
# Voraussetzung: der Dienst "cloudflared" ist schon installiert. Das macht man einmal mit dem Befehl
# aus dem Cloudflare-Panel (Zero Trust -> Networks -> Tunnels -> Tunnel -> "Install and run a
# connector", Windows), ausgefuehrt in einer Administrator-PowerShell. Der Befehl enthaelt das
# Tunnel-Token. Dieses Skript installiert den Dienst NIE neu und liest das Token NIE: es fasst
# weder den ImagePath des Dienstes noch das Token an, und gibt nichts davon aus.
#
# Was passiert:
#   1. Dienst pruefen (fehlt er: Anleitung, Abbruch)
#   2. Einstellungen als Umgebung des Dienstes (HKLM\...\Services\cloudflared\Environment,
#      REG_MULTI_SZ; vorhandene Eintraege bleiben): Metrics nur lokal auf 127.0.0.1:20241 (dort
#      fragt der Tunnel-Watchdog /ready ab), Log in logs\cloudflared.log, Stufe warn
#   3. Neustart bei Absturz (nach 20 s, 20 s, 60 s)
#   4. Der Benutzer darf den Dienst starten/stoppen (SDDL-Eintrag, bestehende Rechte bleiben)
#   5. TUNNEL_HOSTNAME (Benutzer-Variable) fehlt? Dann einmal nachfragen. Die Adresse steht nie im
#      Repo, nie in einem Log und wird hier nicht ausgegeben (.claude/rules/public-address.md).
#   6. Dienst neu starten (damit die Umgebung gilt) und warten, bis /ready 200 meldet
# Datei bewusst nur ASCII: Windows PowerShell 5.1 liest Skripte ohne BOM als ANSI.
param(
    # Windows-Benutzer, unter dem der Worker laeuft (Standard: der aktuelle)
    [string]$User = $env:USERNAME,
    [int]$MetricsPort = 20241,
    [switch]$SkipRestart
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WorkerDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$ServiceName = 'cloudflared'
$ServiceKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName"
$Account = "$env:USERDOMAIN\$User"

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    $text" -ForegroundColor Green }
function Warn($text) { Write-Host "    $text" -ForegroundColor Yellow }

# --------------------------------------------------------------------------- 1. Dienst
Step 'Dienst cloudflared'
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $svc) {
    Warn 'Der Dienst cloudflared ist nicht installiert.'
    Write-Host @'
    Einmalig installieren (Administrator-PowerShell), mit dem Befehl aus dem Cloudflare-Panel:
      Zero Trust -> Networks -> Tunnels -> Tunnel waehlen -> "Install and run a connector" -> Windows
    Der Befehl enthaelt das Token: nicht in Chat, Repo oder Log kopieren. Danach dieses Skript erneut starten.
'@
    exit 1
}
Ok "vorhanden (Status $($svc.Status)); wird nicht neu installiert"

# --------------------------------------------------------------------------- 2. Umgebung des Dienstes
Step 'Einstellungen (Umgebung des Dienstes)'
$logsDir = Join-Path $WorkerDir 'logs'
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
$wanted = [ordered]@{
    TUNNEL_METRICS  = "127.0.0.1:$MetricsPort"
    TUNNEL_LOGFILE  = (Join-Path $logsDir 'cloudflared.log')
    TUNNEL_LOGLEVEL = 'warn'
}
# Nur den Wert "Environment" lesen und schreiben, nie ImagePath
$current = @()
$existing = Get-ItemProperty -Path $ServiceKey -Name 'Environment' -ErrorAction SilentlyContinue
if ($existing -and $existing.Environment) { $current = @($existing.Environment) }
$kept = @($current | Where-Object {
        $name = ($_ -split '=', 2)[0]
        $name -and -not $wanted.Contains($name)
    })
$merged = @($kept) + @($wanted.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" })
$changed = (($current | Sort-Object) -join "`n") -ne (($merged | Sort-Object) -join "`n")
if ($changed) {
    Set-ItemProperty -Path $ServiceKey -Name 'Environment' -Value $merged -Type MultiString
    Ok "gesetzt: TUNNEL_METRICS=127.0.0.1:$MetricsPort, TUNNEL_LOGFILE=logs\cloudflared.log, TUNNEL_LOGLEVEL=warn"
} else {
    Ok 'schon gesetzt'
}

# --------------------------------------------------------------------------- 3. Neustart bei Absturz
Step 'Neustart bei Absturz'
& sc.exe failure $ServiceName reset= 86400 actions= restart/20000/restart/20000/restart/60000 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "sc failure fehlgeschlagen (Exit $LASTEXITCODE)" }
Ok 'restart nach 20 s / 20 s / 60 s'

# --------------------------------------------------------------------------- 4. Rechte fuer den Benutzer
Step "Start/Stop-Recht fuer $Account"
try {
    $sid = (New-Object Security.Principal.NTAccount($Account)).Translate([Security.Principal.SecurityIdentifier]).Value
    $sddl = ((& sc.exe sdshow $ServiceName) | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1).Trim()
    if ($sddl -notmatch '^D:') { throw 'SDDL des Dienstes nicht lesbar' }
    if ($sddl.Contains(";;;$sid)")) {
        Ok 'Recht ist schon eingetragen'
    } else {
        # LC Status, RP Start, WP Stop, LO Abfrage, RC Lesen. Der neue Eintrag steht vorn, alle
        # bestehenden Eintraege (SYSTEM, Administratoren, ...) bleiben unveraendert.
        $ace = "(A;;LCRPWPLORC;;;$sid)"
        $newSddl = $sddl -replace '^(D:[A-Z]*)', ('$1' + $ace)
        & sc.exe sdset $ServiceName $newSddl | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "sc sdset fehlgeschlagen (Exit $LASTEXITCODE)" }
        Ok 'eingetragen'
    }
} catch {
    Warn "Recht nicht gesetzt: $($_.Exception.Message) (Administratoren duerfen den Dienst trotzdem steuern)"
}

# --------------------------------------------------------------------------- 5. TUNNEL_HOSTNAME
Step 'Oeffentliche Adresse (TUNNEL_HOSTNAME)'
$hostname = [Environment]::GetEnvironmentVariable('TUNNEL_HOSTNAME', 'User')
if ($hostname) {
    Ok 'ist gesetzt (Wert wird nicht angezeigt)'
} elseif ($User -ne $env:USERNAME) {
    Warn "Fehlt. Als Benutzer $User ausfuehren:  setx TUNNEL_HOSTNAME `"<adresse>`""
} else {
    $secure = Read-Host -Prompt 'Adresse des Tunnels, nur der Host ohne https:// (Eingabe bleibt unsichtbar)' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $value = "$value".Trim().ToLowerInvariant()
    if ($value -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') {
        Warn 'Das sieht nicht wie ein Host aus (z. B. abc.example.com, ohne https:// und ohne Pfad). Nichts gespeichert.'
    } else {
        [Environment]::SetEnvironmentVariable('TUNNEL_HOSTNAME', $value, 'User')
        Ok 'gespeichert (Benutzer-Variable, Wert wird nicht angezeigt)'
    }
}

# --------------------------------------------------------------------------- 6. Neustart + Pruefung
Step 'Dienst neu starten und pruefen'
if ($SkipRestart) {
    Warn 'uebersprungen (-SkipRestart); die neuen Einstellungen gelten erst nach einem Neustart des Dienstes'
} else {
    Restart-Service -Name $ServiceName -Force
    $ready = $false
    $deadline = (Get-Date).AddSeconds(40)
    while ((Get-Date) -lt $deadline -and -not $ready) {
        Start-Sleep -Seconds 2
        try {
            $res = Invoke-WebRequest -Uri "http://127.0.0.1:$MetricsPort/ready" -TimeoutSec 3 -UseBasicParsing
            $ready = ($res.StatusCode -eq 200)
        } catch {}
    }
    if ($ready) { Ok "verbunden: http://127.0.0.1:$MetricsPort/ready -> 200" }
    else { Warn "Noch keine Verbindung zu Cloudflare (/ready auf Port $MetricsPort). Log: $logsDir\cloudflared.log" }
}

Step 'Fertig'
Write-Host '    Tunnel-Watchdog (Aufgabe ChartFo-Tunnel) prueft ab jetzt den Dienst; vps.ps1 status meldet ihn unter "cloudflared".'
