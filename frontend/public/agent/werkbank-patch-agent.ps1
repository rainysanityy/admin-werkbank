<#
  Admin-Werkbank – Patch-Agent für Windows Server / Windows

  Meldet stündlich offene Updates (Windows Update), Sicherheitsupdates und Neustart-Bedarf an die Werkbank.
  Der Agent pusht nur (HTTPS, Token je Server); die Werkbank bekommt keinen Zugang zum Server.

    C:\ProgramData\WerkbankAgent\token        Token aus der Werkbank (nur SYSTEM und Administratoren)
    C:\ProgramData\WerkbankAgent\agent.conf   WERKBANK_URL=https://werkbank.example.local

    .\werkbank-patch-agent.ps1 -Install -Url https://werkbank.example.local   Rechte setzen, Aufgabe anlegen, einmal melden
    .\werkbank-patch-agent.ps1                                               einmal melden
    .\werkbank-patch-agent.ps1 -DryRun                                       nur anzeigen
    .\werkbank-patch-agent.ps1 -Uninstall                                    Aufgabe entfernen
#>
[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$Uninstall,
  [switch]$DryRun,
  [string]$Url
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Version = '1.3.0-win'
$Dir = Join-Path $env:ProgramData 'WerkbankAgent'
$TokenFile = Join-Path $Dir 'token'
$ConfFile = Join-Path $Dir 'agent.conf'
$TaskName = 'Werkbank Patch-Agent'
$MaxPkgs = 500

function Fail([string]$Msg) { Write-Error "werkbank-patch-agent: $Msg"; exit 1 }

function Protect-Path([string]$Path) {
  # Vererbung aus, nur SYSTEM und Administratoren (SIDs, sprachunabhängig)
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  if (Test-Path $Path -PathType Leaf) { $acl = New-Object System.Security.AccessControl.FileSecurity }
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in 'S-1-5-18', 'S-1-5-32-544') {
    $id = New-Object System.Security.Principal.SecurityIdentifier($sid)
    $rule = if (Test-Path $Path -PathType Leaf) {
      New-Object System.Security.AccessControl.FileSystemAccessRule($id, 'FullControl', 'Allow')
    } else {
      New-Object System.Security.AccessControl.FileSystemAccessRule($id, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    }
    $acl.AddAccessRule($rule)
  }
  Set-Acl -Path $Path -AclObject $acl
}

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "Aufgabe entfernt. Token löschen: Remove-Item -Recurse '$Dir' (und in der Werkbank widerrufen)."
  exit 0
}

if ($Install) {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Fail 'bitte als Administrator ausführen' }
  if (-not (Test-Path $TokenFile)) { Fail "$TokenFile fehlt" }
  if ($Url) {
    if ($Url -notmatch '^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$') { Fail 'Url muss https://host[:port] sein' }
    Set-Content -Path $ConfFile -Value "WERKBANK_URL=$($Url.TrimEnd('/'))" -Encoding ASCII
  }
  Protect-Path $Dir
  Protect-Path $TokenFile
  if (Test-Path $ConfFile) { Protect-Path $ConfFile }
  $script = Join-Path $Dir 'werkbank-patch-agent.ps1'
  if ($PSCommandPath -ne $script) { Copy-Item -Force $PSCommandPath $script; Protect-Path $script }
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`""
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1) -RandomDelay (New-TimeSpan -Minutes 15)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
  Write-Output "Aufgabe '$TaskName' angelegt (stündlich, als SYSTEM). Erste Meldung jetzt:"
}

# ---------------------------------------------------------------- Konfiguration
$WerkbankUrl = ''
if (Test-Path $ConfFile) {
  foreach ($line in Get-Content $ConfFile) { if ($line -match '^WERKBANK_URL=(.+)$') { $WerkbankUrl = $Matches[1].Trim().Trim('"').TrimEnd('/') } }
}
if ($WerkbankUrl -notmatch '^https://[A-Za-z0-9.-]+(:[0-9]+)?$') { Fail "WERKBANK_URL fehlt in $ConfFile" }
$Token = ''
if (-not $DryRun) {
  if (-not (Test-Path $TokenFile)) { Fail "$TokenFile fehlt" }
  $Token = (Get-Content -Raw $TokenFile).Trim()
  if ($Token -notmatch '^wbp_[A-Za-z0-9_-]{43}$') { Fail 'Token hat ein ungültiges Format' }
}

function Clean([string]$s, [int]$max = 80) { $c = ($s -replace '[^A-Za-z0-9._+:~-]', ''); if ($c.Length -gt $max) { $c.Substring(0, $max) } else { $c } }

# ---------------------------------------------------------------- Stand ermitteln
$os = Get-CimInstance Win32_OperatingSystem
$uptime = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds

$packages = New-Object System.Collections.Generic.List[object]
$total = 0; $security = 0
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $result = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
  foreach ($u in $result.Updates) {
    $total++
    $isSec = $false
    foreach ($c in $u.Categories) { if ($c.Name -match 'Security|Sicherheit' -or $c.CategoryID -eq '0fa1201d-4330-4fa8-8ae9-b877473b6441') { $isSec = $true } }
    if ($u.MsrcSeverity) { $isSec = $true }
    if ($isSec) { $security++ }
    $kb = if ($u.KBArticleIDs.Count -gt 0) { "KB$($u.KBArticleIDs.Item(0))" } else { Clean ($u.Title -replace '\s+', '-') 120 }
    if ($packages.Count -lt $MaxPkgs -and $kb) {
      # ab 1.3: Titel, Schweregrad (MSRC), CVEs und Kategorie als Quelle
      $sev = ([string]$u.MsrcSeverity).ToLower(); if ($sev -notin @('critical', 'important', 'moderate', 'low')) { $sev = '' }
      $cves = @($u.CveIDs | Where-Object { $_ -match '^CVE-\d{4}-\d{4,8}$' } | Select-Object -First 20)
      $cat = ''; foreach ($c in $u.Categories) { if ($c.Type -eq 'UpdateClassification') { $cat = [string]$c.Name } }
      $title = [string]$u.Title; if ($title.Length -gt 200) { $title = $title.Substring(0, 200) }
      $packages.Add([ordered]@{ name = (Clean $kb 120); from = ''; to = (Clean ($u.LastDeploymentChangeTime.ToString('yyyy-MM'))); security = $isSec
        title = $title; severity = $sev; cves = $cves; repo = (($cat -replace '[^A-Za-z0-9._+:@/~ -]', '') | ForEach-Object { if ($_.Length -gt 80) { $_.Substring(0, 80) } else { $_ } }) })
    }
  }
} catch {
  Fail "Windows Update nicht abfragbar: $($_.Exception.Message)"
}

$reboot = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or
          (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')

$lastUpdate = $null
$history = @()
try {
  $hist = $session.CreateUpdateSearcher()
  $count = $hist.GetTotalHistoryCount()
  if ($count -gt 0) {
    $ok = @($hist.QueryHistory(0, [Math]::Min($count, 200)) | Where-Object { $_.ResultCode -eq 2 })
    $last = $ok | Sort-Object Date -Descending | Select-Object -First 1
    if ($last) { $lastUpdate = $last.Date.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
    # ab 1.3: erfolgreich installierte Updates je Tag (letzte 10 Tage mit Installationen)
    $history = @($ok | Group-Object { $_.Date.ToLocalTime().ToString('yyyy-MM-dd') } | Sort-Object Name | Select-Object -Last 10 |
      ForEach-Object { [ordered]@{ date = $_.Name; count = $_.Count } })
  }
} catch { $lastUpdate = $null }

# ab 1.3: Gründe für den Neustart und automatische Updates
$reasons = @()
if (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') { $reasons += 'Windows Update verlangt einen Neustart' }
if (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') { $reasons += 'Komponentenwartung (CBS): Neustart ausstehend' }
$auto = ''
try {
  $au = Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU' -ErrorAction Stop
  $na = $au.PSObject.Properties['NoAutoUpdate']; $ao = $au.PSObject.Properties['AUOptions']
  if ($na -and [int]$na.Value -eq 1) { $auto = 'aus (Richtlinie)' }
  elseif ($ao) { $auto = switch ([int]$ao.Value) { 2 { 'nur benachrichtigen' } 3 { 'herunterladen, Installation manuell' } 4 { 'automatisch installieren (geplant)' } default { "AUOptions $($ao.Value)" } } }
} catch { $auto = '' }
$wsus = $null
try { $wu = Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate' -ErrorAction Stop; if ($wu.PSObject.Properties['WUServer']) { $wsus = [string]$wu.WUServer } } catch { $wsus = $null }
$repos = @(); if ($wsus) { $repos += "WSUS $wsus" } else { $repos += 'Microsoft Update' }

$body = [ordered]@{
  agent_version    = $Version
  os_name          = ([string]$os.Caption).Trim().Substring(0, [Math]::Min(120, ([string]$os.Caption).Trim().Length))
  os_version       = [string]$os.Version
  pkg_manager      = 'windows'
  kernel_running   = Clean ([string]$os.Version) 120
  kernel_latest    = ''
  reboot_required  = [bool]$reboot
  updates_total    = $total
  updates_security = $security
  last_update_at   = $lastUpdate
  uptime_s         = $uptime
  packages         = @($packages)
  details          = [ordered]@{ auto_updates = $auto; reboot_reasons = @($reasons); services_restart = @(); kernels = @(); repos = @($repos); history = @($history) }
}
$json = $body | ConvertTo-Json -Depth 6 -Compress

if ($DryRun) { $body | ConvertTo-Json -Depth 6; exit 0 }

# ---------------------------------------------------------------- Senden
$proto = [Net.SecurityProtocolType]::Tls12
if ([enum]::GetNames([Net.SecurityProtocolType]) -contains 'Tls13') { $proto = $proto -bor [Net.SecurityProtocolType]::Tls13 }
[Net.ServicePointManager]::SecurityProtocol = $proto
try {
  $null = Invoke-RestMethod -Method Post -Uri "$WerkbankUrl/api/agent/patch-report" -Headers @{ Authorization = "Bearer $Token" } `
    -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 30 -UseBasicParsing
  Write-Output "gemeldet: $total Updates, davon $security Sicherheit, Neustart nötig: $reboot"
} catch {
  $code = $null
  try { $code = [int]$_.Exception.Response.StatusCode } catch { }
  switch ($code) {
    401 { Fail 'Token abgelehnt (widerrufen oder falsch) – in der Werkbank neu erzeugen' }
    403 { Fail 'abgelehnt: Meldung nur von der im Inventar hinterlegten IP-Adresse' }
    default { Fail "Werkbank nicht erreichbar: $($_.Exception.Message)" }
  }
}
