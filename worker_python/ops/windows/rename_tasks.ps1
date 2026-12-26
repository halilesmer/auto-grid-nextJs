#Requires -RunAsAdministrator
# 1225-A1.4: benennt die geplanten Aufgaben AutoGrid-Start/-Update/-Tunnel auf dem VPS in ChartFo-* um.
# In einer Administrator-PowerShell ausfuehren; darf beliebig oft wiederholt werden.
#
#   powershell -ExecutionPolicy Bypass -File .\rename_tasks.ps1 -DryRun     nur zeigen, was passiert
#   powershell -ExecutionPolicy Bypass -File .\rename_tasks.ps1             umbenennen
#   powershell -ExecutionPolicy Bypass -File .\rename_tasks.ps1 -Rollback   zurueck zu den alten Namen
#
# Je Aufgabe: XML der alten exportieren, unter dem neuen Namen anlegen (gleiches Konto, Anmeldetyp,
# RunLevel, Ausloeser), zurueckgelesen vergleichen und erst dann die alte deaktivieren. Weicht etwas
# ab, wird die neue deaktiviert und die alte bleibt. Es wird nichts geloescht, keine Aufgabe
# gestartet oder beendet; Worker und Bots laufen weiter. Laeuft gerade ein Update, passiert nichts.
# Die Ausgabe nennt weder Konto noch Pfade.
# Datei bewusst nur ASCII: Windows PowerShell 5.1 liest Skripte ohne BOM als ANSI.
param(
    [switch]$DryRun,
    [switch]$Rollback
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Jobs = @('Start', 'Update', 'Tunnel')

function Get-Task($name) {
    return Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
}

function Test-Enabled($task) {
    return [bool]($task -and "$($task.State)" -ne 'Disabled')
}

function Test-UpdateRunning {
    foreach ($name in @('ChartFo-Update', 'AutoGrid-Update')) {
        $task = Get-Task $name
        if ($task -and "$($task.State)" -eq 'Running') { return $true }
    }
    $git = @(Get-CimInstance Win32_Process -Filter "Name='git.exe'" |
        Where-Object { $_.CreationDate -and ((Get-Date) - $_.CreationDate).TotalMinutes -lt 15 })
    return ($git.Count -gt 0)
}

function Get-TaskDefinition($name) {
    # Konto/Anmeldetyp/RunLevel, Ausloeser und Aktion, wie Windows sie gespeichert hat
    [xml]$xml = Export-ScheduledTask -TaskName $name
    return (@($xml.Task.Principals.OuterXml, $xml.Task.Triggers.OuterXml, $xml.Task.Actions.OuterXml) -join "`n")
}

function Rename-Job($job) {
    $old = "AutoGrid-$job"
    $new = "ChartFo-$job"
    $oldTask = Get-Task $old
    $newTask = Get-Task $new
    if (-not $oldTask) {
        Write-Host "$job : keine Aufgabe $old - nichts zu tun."
        return
    }
    if (-not (Test-Enabled $oldTask)) {
        if (Test-Enabled $newTask) {
            Write-Host "$job : bereits umgestellt ($old ist deaktiviert)."
            return
        }
        $message = "$job : weder $old noch $new ist aktiv. rename_tasks.ps1 -Rollback aktiviert $old wieder."
        if ($DryRun) {
            Write-Host $message
            return
        }
        throw $message
    }
    if ($DryRun) {
        Write-Host "$job : wuerde $new aus $old anlegen, vergleichen und danach $old deaktivieren."
        return
    }
    $definition = Export-ScheduledTask -TaskName $old
    Register-ScheduledTask -TaskName $new -Xml $definition -Force | Out-Null
    $same = $false
    try {
        $same = (Get-TaskDefinition $new) -ceq (Get-TaskDefinition $old)
    } finally {
        if (-not $same) {
            Disable-ScheduledTask -TaskName $new | Out-Null
        }
    }
    if (-not $same) { throw "$new weicht von $old ab. $new ist deaktiviert, $old bleibt." }
    try {
        Disable-ScheduledTask -TaskName $old | Out-Null
    } catch {
        # sonst waeren beide aktiv (zwei Worker/Watchdogs)
        Disable-ScheduledTask -TaskName $new | Out-Null
        throw
    }
    Write-Host "$job : $new angelegt, $old deaktiviert."
}

function Undo-Job($job) {
    $old = "AutoGrid-$job"
    $new = "ChartFo-$job"
    if (-not (Get-Task $old)) {
        Write-Host "$job : keine Aufgabe $old - $new bleibt, wie sie ist."
        return
    }
    if ($DryRun) {
        Write-Host "$job : wuerde $old aktivieren und $new deaktivieren."
        return
    }
    Enable-ScheduledTask -TaskName $old | Out-Null
    if (Get-Task $new) { Disable-ScheduledTask -TaskName $new | Out-Null }
    Write-Host "$job : $old wieder aktiv."
}

function Test-ExactlyOneActive {
    # Erfolg nur, wenn je Aufgabe genau ein Name aktiv ist (keiner = kein Start/Watchdog, zwei = doppelt)
    foreach ($job in $Jobs) {
        $active = @(@("AutoGrid-$job", "ChartFo-$job") | Where-Object { Test-Enabled (Get-Task $_) })
        if ($active.Count -ne 1) {
            throw ("$job : $($active.Count) aktive Aufgaben statt genau einer. -Rollback aktiviert die alte wieder; " +
                'fehlt die Aufgabe ganz, setup_vps.ps1 ausfuehren.')
        }
    }
}

try {
    if (Test-UpdateRunning) {
        throw 'Ein Update laeuft. Nichts geaendert - in ein paar Minuten erneut ausfuehren.'
    }
    foreach ($job in $Jobs) {
        if ($Rollback) { Undo-Job $job } else { Rename-Job $job }
    }
    if (-not $DryRun) { Test-ExactlyOneActive }
    $code = 0
} catch {
    # Fehlertexte von Windows koennen Konto oder Pfade nennen: ausblenden
    $message = "$($_.Exception.Message)"
    foreach ($secret in @($env:USERNAME, $env:COMPUTERNAME, $env:USERDOMAIN)) {
        if ($secret) { $message = $message -replace [regex]::Escape($secret), '<...>' }
    }
    $message = $message -replace '[A-Za-z]:\\\S*', '<...>'
    Write-Host "Abbruch: $message" -ForegroundColor Red
    $code = 1
}

Write-Host "`nAufgaben:"
foreach ($prefix in @('AutoGrid', 'ChartFo')) {
    foreach ($job in $Jobs) {
        $task = Get-Task "$prefix-$job"
        $state = if ($task) { "$($task.State)" } else { 'fehlt' }
        Write-Host ("  {0,-16} {1}" -f "$prefix-$job", $state)
    }
}
exit $code
