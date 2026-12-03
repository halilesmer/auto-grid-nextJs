# Baut den Verbindungs-Link fuer die Web-Oberflaeche: #connect=<code>, wobei <code> base64url
# (UTF-8-JSON {"v":1,"u":"<https-Adresse>","k":"<API-Schluessel>"}) ist - exakt das Format, das
# frontend_nextjs/src/lib/connectionCode.ts liest (decodeConnectionCode). Kopiert den Link in
# die Zwischenablage (falls verfuegbar) und gibt ihn aus. Auch spaeter einzeln nutzbar, z. B.
# nach einem Schluesselwechsel oder um ein weiteres Geraet zu verbinden.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File connect-link.ps1 [-FrontendUrl <url>] [-Domain <host>]
#
# Ohne -Domain: die Benutzer-Variable TUNNEL_HOSTNAME (Cloudflare-Tunnel, setup_tunnel.ps1).
# Datei bewusst nur ASCII.
param(
    [string]$FrontendUrl = 'https://auto-grid-next-js.vercel.app',
    [string]$Domain = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Get-ApiKey {
    # setx setzt die Benutzer-Variable; eine schon offene Sitzung sieht sie evtl. nicht in $env
    $key = [Environment]::GetEnvironmentVariable('WORKER_API_KEY', 'User')
    if (-not $key) { $key = $env:WORKER_API_KEY }
    return $key
}

function Get-PublicHost {
    if ($Domain) { return $Domain }
    $tunnelHost = [Environment]::GetEnvironmentVariable('TUNNEL_HOSTNAME', 'User')
    if ($tunnelHost) { return $tunnelHost.Trim() }
    return $null
}

function ConvertTo-Base64Url([byte[]]$bytes) {
    return [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

$apiKey = Get-ApiKey
if (-not $apiKey) {
    throw 'WORKER_API_KEY ist nicht gesetzt. setx WORKER_API_KEY "<schluessel>" ausfuehren, Worker neu starten, dann erneut versuchen.'
}

$publicHost = Get-PublicHost
if (-not $publicHost) {
    throw 'Adresse nicht gefunden. -Domain angeben oder setup_tunnel.ps1 ausfuehren (setzt TUNNEL_HOSTNAME).'
}

$address = "https://$publicHost"
$code = [ordered]@{ v = 1; u = $address; k = $apiKey } | ConvertTo-Json -Compress
$code = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes($code))
$link = "$FrontendUrl/#connect=$code"

$copied = $false
try {
    Set-Clipboard -Value $link
    $copied = $true
} catch {}

Write-Host ''
Write-Host 'Verbindungs-Link (Adresse + API-Schluessel - wie ein Passwort behandeln, nicht oeffentlich teilen):' -ForegroundColor Cyan
Write-Host $link
if ($copied) {
    Write-Host '(in der Zwischenablage - im Browser einfach einfuegen)' -ForegroundColor DarkGray
} else {
    Write-Host '(Zwischenablage nicht verfuegbar - Link von Hand kopieren)' -ForegroundColor DarkGray
}
