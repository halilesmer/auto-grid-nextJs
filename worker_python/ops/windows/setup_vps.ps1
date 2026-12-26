#Requires -RunAsAdministrator
# Einmalige Einrichtung des VPS fuer die Fernsteuerung vom Mac (Frontend-Seite /vps).
# In einer Administrator-PowerShell ausfuehren; darf beliebig oft wiederholt werden.
#
#   cd C:\dev\auto-grid-nextJs\worker_python\ops\windows
#   powershell -ExecutionPolicy Bypass -File .\setup_vps.ps1 -PublicKey "ssh-ed25519 AAAA... mac"
#
# -PublicKey ist optional: ohne ihn wird kein SSH eingerichtet (kein Mac mit der Seite "VPS"
# geplant, z. B. bei bootstrap.ps1) und die Schritte 1-2 entfallen; alles andere (3-6) laeuft
# trotzdem, damit MT5-Rechte-Fix, Auto-Login und die Aufgaben ChartFo-Start/-Update entstehen.
#
# Was passiert (mit -PublicKey):
#   1. OpenSSH-Server installieren, automatisch starten, Port 22 freigeben, NUR Key-Login
#   2. Den Mac-Schluessel (-PublicKey) eintragen
#   3. Besitzer des Repo-Ordners auf den normalen Benutzer setzen (repariert Dateien, die
#      frueher per "git pull als Administrator" dem Administrator gehoerten)
#   4. Auto-Login nach Neustart (Passwort als LSA-Secret, nicht im Klartext in der Registry).
#      Das Passwort laeuft danach nicht mehr ab: Windows verlangt sonst alle 42 Tage ein neues, das
#      gespeicherte passt nicht mehr, und nach dem naechsten Reboot startet nichts (2026-11-17).
#      Wer das Windows-Passwort selbst aendert, fuehrt dieses Skript danach erneut aus.
#   5. Bei MT5-Terminals den Haken "Programm als Administrator ausfuehren" entfernen (sonst kann
#      der Worker ohne Adminrechte MT5 nicht starten: -10003 "Process create failed")
#   6. Geplante Aufgaben (normaler Benutzer, OHNE hoechste Rechte):
#        ChartFo-Start    bei Anmeldung -> start.bat (Worker); auch "Worker neu starten"
#        ChartFo-Update   nur auf Abruf -> vps.ps1 update-local (git pull + pip + start.bat)
#   7. Tunnel-Watchdog ChartFo-Tunnel alle 5 Minuten -> tunnel_watchdog.ps1 (prueft den
#      Cloudflare-Tunnel, startet ihn neu und rebootet den VPS
#      nach mehreren Fehlschlaegen). Laeuft mit hoechsten Rechten (fuer den Reboot) und als S4U auch
#      ohne Sitzung (meldet ein gescheitertes Auto-Login), ruft aber nie git auf;
#      -SkipTunnelWatchdog laesst ihn weg.
#   (Gleiche Aufgaben mit dem alten Namen AutoGrid-* werden deaktiviert, nicht geloescht.)
#   8. Cloudflare-Tunnel: existiert der Dienst cloudflared, ruft das Skript setup_tunnel.ps1 auf
#      (Einstellungen, Neustart bei Absturz, Rechte, TUNNEL_HOSTNAME); -SkipCloudflared laesst es weg.
#      Der Dienst selbst wird einmal mit dem Befehl aus dem Cloudflare-Panel installiert.
#
# Danach: git auf dem VPS NIE als Administrator ausfuehren. Updates nur ueber das Dashboard
# bzw. die VPS-Seite im Mac-Frontend (oder automatisch, AUTO_UPDATE_MINUTES).
# Datei bewusst nur ASCII: Windows PowerShell 5.1 liest Skripte ohne BOM als ANSI.
param(
    [string]$PublicKey = '',
    # Windows-Benutzer, unter dem MT5 und der Worker laufen (Standard: der aktuelle)
    [string]$User = $env:USERNAME,
    [switch]$SkipAutoLogon,
    [switch]$SkipRepoOwnership,
    [switch]$SkipTunnelWatchdog,
    [switch]$SkipCloudflared
)

$ErrorActionPreference = 'Stop'
$WorkerDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$RepoRoot = (Resolve-Path (Join-Path $WorkerDir '..')).Path
$Account = "$env:USERDOMAIN\$User"
$AdminsSid = 'S-1-5-32-544'
$SystemSid = 'S-1-5-18'

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    $text" -ForegroundColor Green }
function Warn($text) { Write-Host "    $text" -ForegroundColor Yellow }
function Disable-OldTask($name) {
    # 1225-A1.4: sonst liefen Worker bzw. Watchdog doppelt. Nur deaktivieren, nie loeschen.
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
        Disable-ScheduledTask -TaskName $name | Out-Null
        Ok "$name (alter Name) deaktiviert"
    }
}

if ($PublicKey -and -not $PublicKey.Trim().StartsWith('ssh-')) {
    throw 'PublicKey sieht nicht wie ein SSH-Schluessel aus (erwartet "ssh-ed25519 AAAA...").'
}

# --------------------------------------------------------------------------- 1.-2. OpenSSH + Schluessel
if ($PublicKey) {
    Step 'OpenSSH-Server'
    $cap = Get-WindowsCapability -Online | Where-Object { $_.Name -like 'OpenSSH.Server*' } | Select-Object -First 1
    if (-not $cap) { throw 'OpenSSH.Server ist auf diesem Windows nicht verfuegbar.' }
    if ($cap.State -ne 'Installed') {
        Add-WindowsCapability -Online -Name $cap.Name | Out-Null
        Ok 'installiert'
    } else {
        Ok 'bereits installiert'
    }
    Set-Service -Name sshd -StartupType Automatic
    Start-Service sshd
    if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' `
            -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
    }
    Ok 'Dienst laeuft und startet automatisch, Port 22 offen'

    Step "Mac-Schluessel fuer $Account"
    # sshd liest fuer Administratoren NUR administrators_authorized_keys (Match Group administrators),
    # fuer normale Benutzer ~\.ssh\authorized_keys. Die Gruppenpruefung (Get-LocalGroupMember) ist
    # unter Windows unzuverlaessig - deshalb in beide Dateien eintragen.
    $keyFiles = @(
        @{ path = (Join-Path $env:ProgramData 'ssh\administrators_authorized_keys'); grant = @("*${AdminsSid}:F", "*${SystemSid}:F") },
        @{ path = (Join-Path "C:\Users\$User" '.ssh\authorized_keys'); grant = @("${Account}:F", "*${SystemSid}:F") }
    )
    foreach ($kf in $keyFiles) {
        New-Item -ItemType Directory -Force -Path (Split-Path $kf.path) | Out-Null
        $existing = if (Test-Path $kf.path) { @(Get-Content $kf.path) } else { @() }
        if ($existing -notcontains $PublicKey.Trim()) {
            Add-Content -Path $kf.path -Value $PublicKey.Trim() -Encoding ascii
            Ok "eingetragen in $($kf.path)"
        } else {
            Ok "bereits vorhanden in $($kf.path)"
        }
        $icaclsArgs = @($kf.path, '/inheritance:r')
        foreach ($g in $kf.grant) { $icaclsArgs += @('/grant', $g) }
        & icacls.exe @icaclsArgs | Out-Null
    }

    # Nur noch Key-Login (RDP bleibt davon unberuehrt). Direktiven VOR dem ersten "Match"-Block einfuegen.
    $config = Join-Path $env:ProgramData 'ssh\sshd_config'
    $lines = @(Get-Content $config | Where-Object { $_ -notmatch '^\s*#?\s*(PasswordAuthentication|PubkeyAuthentication)\s' })
    $lines = @('PubkeyAuthentication yes', 'PasswordAuthentication no') + $lines
    Set-Content -Path $config -Value $lines -Encoding ascii
    Restart-Service sshd
    Ok 'Passwort-Login per SSH deaktiviert, nur Schluessel'
} else {
    Step 'OpenSSH-Server + Mac-Schluessel'
    Ok 'uebersprungen (kein -PublicKey angegeben)'
}

# --------------------------------------------------------------------------- 3. Repo-Besitzer
if (-not $SkipRepoOwnership) {
    Step "Besitzer von $RepoRoot -> $Account"
    & icacls.exe $RepoRoot /setowner $Account /T /C /Q | Out-Null
    & icacls.exe $RepoRoot /grant "${Account}:(OI)(CI)F" /T /C /Q | Out-Null
    Ok 'Dateien gehoeren wieder dem normalen Benutzer (git/Worker koennen sie ueberschreiben)'
}

# --------------------------------------------------------------------------- 4. Auto-Login
if (-not $SkipAutoLogon) {
    Step "Auto-Login fuer $Account"
    $secure = Read-Host "Windows-Passwort von $Account (fuer Auto-Login nach Neustart)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        Add-Type -AssemblyName System.DirectoryServices.AccountManagement
        $ctx = New-Object System.DirectoryServices.AccountManagement.PrincipalContext('Machine')
        if (-not $ctx.ValidateCredentials($User, $plain)) {
            throw 'Passwort falsch - Auto-Login nicht eingerichtet. Skript erneut ausfuehren.'
        }

        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class ChartFoLsa {
    [StructLayout(LayoutKind.Sequential)]
    struct LSA_UNICODE_STRING { public UInt16 Length; public UInt16 MaximumLength; public IntPtr Buffer; }

    [StructLayout(LayoutKind.Sequential)]
    struct LSA_OBJECT_ATTRIBUTES {
        public int Length; public IntPtr RootDirectory; public IntPtr ObjectName;
        public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService;
    }

    [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr systemName, ref LSA_OBJECT_ATTRIBUTES attrs, uint access, out IntPtr policy);
    [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr policy, ref LSA_UNICODE_STRING key, ref LSA_UNICODE_STRING data);
    [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr handle);
    [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);

    static LSA_UNICODE_STRING Str(string s) {
        var u = new LSA_UNICODE_STRING();
        u.Buffer = Marshal.StringToHGlobalUni(s);
        u.Length = (UInt16)(s.Length * 2);
        u.MaximumLength = (UInt16)((s.Length + 1) * 2);
        return u;
    }

    public static void Store(string key, string value) {
        var attrs = new LSA_OBJECT_ATTRIBUTES();
        attrs.Length = Marshal.SizeOf(attrs);
        IntPtr policy;
        uint status = LsaOpenPolicy(IntPtr.Zero, ref attrs, 0x000F0FFF, out policy);
        if (status != 0) throw new Win32Exception(LsaNtStatusToWinError(status));
        var k = Str(key);
        var v = Str(value);
        try {
            status = LsaStorePrivateData(policy, ref k, ref v);
            if (status != 0) throw new Win32Exception(LsaNtStatusToWinError(status));
        } finally {
            Marshal.FreeHGlobal(k.Buffer);
            Marshal.FreeHGlobal(v.Buffer);
            LsaClose(policy);
        }
    }
}
'@
        [ChartFoLsa]::Store('DefaultPassword', $plain)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        $plain = $null
    }
    $winlogon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
    Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '1'
    Set-ItemProperty $winlogon -Name DefaultUserName -Value $User
    Set-ItemProperty $winlogon -Name DefaultDomainName -Value $env:USERDOMAIN
    # Klartext-Passwort und Anmelde-Zaehler (beendet Auto-Login nach n Starts) entfernen
    Remove-ItemProperty $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
    Remove-ItemProperty $winlogon -Name AutoLogonCount -ErrorAction SilentlyContinue
    # Ablaufendes Passwort = Auto-Login bricht still nach dem naechsten Passwortwechsel (1117-A1.1)
    Set-LocalUser -Name $User -PasswordNeverExpires $true
    Ok "Passwort von $User laeuft nicht mehr ab (sonst passt das gespeicherte nach 42 Tagen nicht mehr)"
    Ok 'Auto-Login aktiv. RDP-Fenster kuenftig nur schliessen, NICHT abmelden (sonst stoppen MT5/Worker).'
}

# --------------------------------------------------------------------------- 5. MT5 ohne Admin-Zwang
Step 'MT5-Terminals ohne "Als Administrator ausfuehren"'
# Der Worker laeuft ohne Adminrechte (Aufgabe unten) und startet terminal64.exe selbst. Steht dort
# der Kompatibilitaets-Haken RUNASADMIN, scheitert der Start mit Windows-Fehler 740 und MT5 meldet
# -10003 "IPC initialize failed, Process create failed". Andere Kompatibilitaets-Flags bleiben.
$layerKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers'
)
try {
    $sid = (New-Object Security.Principal.NTAccount($Account)).Translate([Security.Principal.SecurityIdentifier]).Value
    if (Test-Path "Registry::HKEY_USERS\$sid") {
        $layerKeys += "Registry::HKEY_USERS\$sid\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers"
    } else {
        Warn "$Account ist nicht angemeldet - nur die Einstellung fuer alle Benutzer wird geprueft."
    }
} catch {
    Warn "SID von $Account nicht gefunden - nur die Einstellung fuer alle Benutzer wird geprueft."
}
$fixed = 0
foreach ($key in $layerKeys) {
    if (-not (Test-Path $key)) { continue }
    $item = Get-Item $key
    foreach ($name in @($item.Property | Where-Object { $_ -like '*\terminal64.exe' })) {
        $flags = @("$($item.GetValue($name))" -split '\s+' | Where-Object { $_ })
        if ($flags -notcontains 'RUNASADMIN') { continue }
        $rest = @($flags | Where-Object { $_ -ne 'RUNASADMIN' })
        if (@($rest | Where-Object { $_ -ne '~' }).Count -eq 0) {
            Remove-ItemProperty -Path $key -Name $name
        } else {
            Set-ItemProperty -Path $key -Name $name -Value ($rest -join ' ')
        }
        Ok "entfernt: $name"
        $fixed++
    }
}
if ($fixed -gt 0) {
    # Windows merkt sich die alte Entscheidung im Kompatibilitaets-Cache. Der Eigenschaften-Dialog
    # leert ihn selbst, eine Registry-Aenderung nicht: ohne Flush bleibt Fehler 740 bis zum Reboot.
    & rundll32.exe 'apphelp.dll,ShimFlushCache'
    Ok 'Kompatibilitaets-Cache geleert; der Worker kann MT5 jetzt ohne Adminrechte starten'
} else {
    Ok 'kein MT5-Terminal mit "Als Administrator ausfuehren" gefunden'
}

# --------------------------------------------------------------------------- 6. Aufgaben
Step 'Geplante Aufgaben (normaler Benutzer, ohne hoechste Rechte)'
$principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

$startAction = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$WorkerDir\start.bat`"" -WorkingDirectory $WorkerDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $Account
$trigger.Delay = 'PT30S'  # Netzwerk/Desktop erst fertig laden
Register-ScheduledTask -TaskName 'ChartFo-Start' -Action $startAction -Trigger $trigger `
    -Principal $principal -Settings $settings -Force | Out-Null
Ok 'ChartFo-Start: bei Anmeldung -> start.bat'
Disable-OldTask 'AutoGrid-Start'

$vps = Join-Path $PSScriptRoot 'vps.ps1'
$updateAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$vps`" update-local" -WorkingDirectory $WorkerDir
Register-ScheduledTask -TaskName 'ChartFo-Update' -Action $updateAction `
    -Principal $principal -Settings $settings -Force | Out-Null
Ok 'ChartFo-Update: auf Abruf (Update, wenn der Worker nicht laeuft)'
Disable-OldTask 'AutoGrid-Update'

# --------------------------------------------------------------------------- 7. Tunnel-Watchdog
Step 'Tunnel-Watchdog (Selbstheilung ohne Fernzugriff)'
if ($SkipTunnelWatchdog) {
    Warn 'uebersprungen (-SkipTunnelWatchdog)'
} else {
    # Hoechste Rechte nur fuer shutdown /r. Das Skript startet Prozesse nie selbst (nur ueber
    # ChartFo-Start, RunLevel Limited) und ruft nie git auf - es entstehen keine Admin-Prozesse.
    # S4U: laeuft auch ohne angemeldete Sitzung und ohne gespeichertes Passwort. Mit Interactive
    # schwieg der Watchdog genau dann, wenn das Auto-Login scheiterte (2026-11-17, 1117-A1.3).
    $tunnelPrincipal = New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Highest
    $tunnelSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Minutes 4) -MultipleInstances IgnoreNew -StartWhenAvailable
    $tunnel = Join-Path $PSScriptRoot 'tunnel_watchdog.ps1'
    $tunnelAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
        -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$tunnel`"" -WorkingDirectory $WorkerDir
    # Ohne -RepetitionDuration wiederholt sich der Ausloeser unbegrenzt (auch nach einem Reboot)
    $tunnelTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName 'ChartFo-Tunnel' -Action $tunnelAction -Trigger $tunnelTrigger `
        -Principal $tunnelPrincipal -Settings $tunnelSettings -Force | Out-Null
    Ok 'ChartFo-Tunnel: alle 5 min Cloudflare-Tunnel pruefen, neu starten, notfalls Reboot (auch ohne Sitzung)'
    Disable-OldTask 'AutoGrid-Tunnel'
    if (-not [Environment]::GetEnvironmentVariable('HEALTHCHECK_URL', 'User')) {
        Warn 'Kein Alarm von aussen: HEALTHCHECK_URL fehlt (z. B. Ping-Link von healthchecks.io, setx HEALTHCHECK_URL "<link>").'
    }
    Ok "Log: $WorkerDir\logs\tunnel_watchdog.log"
}

# --------------------------------------------------------------------------- 8. Cloudflare-Tunnel
Step 'Cloudflare-Tunnel (Dienst cloudflared)'
if ($SkipCloudflared) {
    Warn 'uebersprungen (-SkipCloudflared)'
} elseif (Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue) {
    & (Join-Path $PSScriptRoot 'setup_tunnel.ps1') -User $User
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { Warn "setup_tunnel.ps1 endete mit Exit $LASTEXITCODE" }
} else {
    Warn 'Dienst cloudflared nicht installiert - ohne Tunnel ist der Worker nicht erreichbar. Installation und Einrichtung: siehe setup_tunnel.ps1.'
}

$startup = [Environment]::GetFolderPath('Startup')
$old = @(Get-ChildItem $startup -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*start*' })
if ($old.Count -gt 0) {
    Warn "Im Autostart-Ordner liegt noch: $($old.Name -join ', ') - bitte entfernen (ChartFo-Start ersetzt es)."
}

Step 'Fertig'
if ($PublicKey) {
    Write-Host @"
    Auf dem Mac in frontend_nextjs/.env.local eintragen:
      VPS_SSH_HOST=$User@<VPS-IP>
      VPS_SSH_KEY=~/.ssh/autogrid_vps
      VPS_REPO_PATH=$RepoRoot
    Test vom Mac:  ssh -i ~/.ssh/autogrid_vps $User@<VPS-IP> hostname

    Regel: git auf dem VPS nie als Administrator ausfuehren. Updates nur ueber das Dashboard
    bzw. die VPS-Seite im Mac-Frontend.
"@
} else {
    Write-Host @"
    Ohne -PublicKey: kein SSH eingerichtet, die Seite "VPS" bleibt aus. Steuerung laeuft ueber
    die Web-Oberflaeche (Verbindungslink/-dialog); spaeter per SSH nachruesten:
      setup_vps.ps1 -PublicKey "ssh-ed25519 AAAA... mac" -SkipAutoLogon -SkipRepoOwnership

    Regel: git auf dem VPS nie als Administrator ausfuehren. Updates laufen ueber den Worker
    selbst (AUTO_UPDATE_MINUTES) bzw. die Aufgabe ChartFo-Update.
"@
}
