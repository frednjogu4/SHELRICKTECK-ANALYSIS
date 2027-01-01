@echo off
setlocal
title Fredrick TRADING - Update and Start Local App
cd /d "%~dp0"
set "AURUM_UPDATER_BAT=%~f0"
set "AURUM_UPDATER_DIR=%~dp0"
rem Preserve the caller's quotes around paths containing spaces, parentheses or ampersands.
set AURUM_UPDATER_ARGS=%*
set "AURUM_NO_PAUSE="
if not "%~1"=="" for %%A in (%*) do if /I "%%~A"=="--no-pause" set "AURUM_NO_PAUSE=1"
if not "%~1"=="" for %%A in (%*) do if /I "%%~A"=="--help" set "AURUM_NO_PAUSE=1"

echo ============================================================
echo  Fredrick TRADING - One-Click Update and Start
echo  Target URL: http://127.0.0.1:8788/app
echo  Default: update GitHub main, back up, restart and verify.
echo  Options: --update  --start-only  --update-only  --dry-run  --no-restart
echo           --target "C:\AURUM"  --no-pause  --help
echo ============================================================
echo.

(
  rem Always run this file's embedded updater so a downloaded BAT works even beside an older PowerShell copy.
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$raw=[System.IO.File]::ReadAllText($env:AURUM_UPDATER_BAT,[System.Text.Encoding]::UTF8); $m='#'+' === AURUM_PS_UPDATER_PAYLOAD ==='; $i=$raw.IndexOf($m); if($i -lt 0){Write-Error 'Updater payload missing'; exit 1}; & ([ScriptBlock]::Create($raw.Substring($i)))"
  if errorlevel 1 (
    echo.
    echo [X] The requested update or startup did not complete. The lines above give the reason.
    echo     Running MT5 and local tokens/data were NOT modified.
    if not defined AURUM_NO_PAUSE pause
    exit /b 1
  ) else (
    echo.
    if not defined AURUM_NO_PAUSE pause
    exit /b 0
  )
)

# === AURUM_PS_UPDATER_PAYLOAD ===
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$rawArgs = if ($env:AURUM_UPDATER_ARGS) { $env:AURUM_UPDATER_ARGS.Trim() } elseif ($args -and $args.Count -gt 0) { ($args -join ' ').Trim() } else { '' }
$explicitTarget = ''
if ($rawArgs -match '(?:^|\s)--target(?:\s+|=)"([^"]+)"') {
  $explicitTarget = $Matches[1]
} elseif ($rawArgs -match '(?:^|\s)--target(?:\s+|=)(\S+)') {
  $explicitTarget = $Matches[1]
}
# Flags are options only outside quoted paths. A folder named "--dry-run" is not an option.
$optionArgs = [regex]::Replace($rawArgs, '"[^"]*"', '')
$dryRun = [bool]($optionArgs -match '(^|\s)--dry-run(\s|$)')
$startOnly = [bool]($optionArgs -match '(^|\s)--start-only(\s|$)')
$updateOnly = [bool]($optionArgs -match '(^|\s)--update-only(\s|$)')
$skipRestart = [bool](($optionArgs -match '(^|\s)--no-restart(\s|$)') -or $updateOnly -or $dryRun)
if ($optionArgs -match '(^|\s)--help(\s|$)') {
  Write-Host 'UPDATE_LOCAL_APP.bat - one Windows file to update and start AURUM.'
  Write-Host '  No options / --update: download GitHub main, back up, update, restart and verify the local app.'
  Write-Host '  --start-only: start the existing installation without downloading an app update.'
  Write-Host '  --update-only / --no-restart: update files only; stop intended AURUM services yourself first.'
  Write-Host '  --dry-run: preview changes without replacing files or stopping services.'
  Write-Host '  --target "C:\AURUM": select the existing installation when running from Downloads.'
  Write-Host '  --no-pause: do not pause at the end; useful from a terminal or shortcut.'
  Write-Host '  --help: display this help and exit without changing anything.'
  exit 0
}
if ($startOnly -and $skipRestart) {
  Write-Host '[STOPPED] --start-only cannot be combined with --dry-run, --no-restart or --update-only.'
  exit 1
}

$zipUrl = if ($env:AURUM_UPDATE_ZIP_URL) {
  $env:AURUM_UPDATE_ZIP_URL
} else {
  'https://codeload.github.com/frednjogu4/SHELRICKTECK-ANALYSIS/zip/refs/heads/main'
}

$packageTrees = @('bridge', 'server', 'src', 'scripts', 'public', 'cloudflare')
$packageRootFiles = @(
  'index.html',
  'README.md',
  'SUPPORTED_ARCHITECTURE.md',
  'docs/archive/AUDIT_REPORT.md',
  'docs/MT5_MANUAL_EXECUTION_READINESS.md',
  'docs/GUARDED_MANUAL_MARKET_ORDERS.md',
  'docs/ROLLBACK_NOVEMBER_30.md',
  'docs/verification/rollback-november30/source-manifest.json',
  'CLOUDFLARE_WORKER_MIGRATION.md',
  'docs/archive/README.before-remediation.md',
  'vite.config.js',
  'wrangler.jsonc',
  'START_LOCAL_MARKET_COMMAND_CENTRE.bat',
  'START_ALL_LOCAL.bat',
  'SETUP_AND_RUN_LOCAL.bat',
  'RUN_LOCAL_API.bat',
  'START_LOCAL_API.bat',
  'UPDATE_LOCAL_APP.bat',
  'LOCAL_HOSTING_README.md',
  'LOCAL_HOST_ONLY.txt',
  'LOCAL_UPDATE_NOTES.txt',
  'START_HERE_LOCAL_PACKAGE.txt',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'server/lib/mastrategy.js',
  'server/lib/mastrategy.d.ts',
  'server/lib/trendcore.js',
  'server/lib/trendcore.d.ts'
)
# Upper limit for the restarted service to prove itself, and for waiting on another updater. It normally takes seconds.
$verifySeconds = 300
$script:launcher = $null
$applyStarted = $false
if ($env:AURUM_UPDATE_VERIFY_SECONDS -match '^\d{1,3}$') { $verifySeconds = [Math]::Min(600, [Math]::Max(15, [int]$env:AURUM_UPDATE_VERIFY_SECONDS)) }
$preservedRelPaths = @(
  'bridge/sniper_execution_journal.jsonl',
  'bridge/supervisor_audit.jsonl',
  'bridge/order_management_journal.jsonl',
  'bridge/autotrade_journal.jsonl',
  'bridge/owner_risk_limits.jsonl',
  'bridge/owner_fees.jsonl',
  'bridge/emergency_stop.json',
  'bridge/bridge_token.txt',
  'bridge/terminal_path.txt',
  'bridge/python_runtime.txt',
  'bridge/.dev-watch.json',
  '.env',
  '.env.local'
)
$preservedDirPrefixes = @(
  'server/data/',
  'logs/',
  'node_modules/',
  'backups/',
  'updates/'
)

function Normalize-Dir([string]$p) {
  if ([string]::IsNullOrWhiteSpace($p)) { return '' }
  try {
    return [System.IO.Path]::GetFullPath($p.Trim().TrimEnd('\', '/'))
  } catch {
    return ''
  }
}

function Test-AurumRoot([string]$dir) {
  $d = Normalize-Dir $dir
  if (-not $d -or -not (Test-Path -LiteralPath $d -PathType Container)) { return $false }
  $hasPkg = Test-Path -LiteralPath (Join-Path $d 'package.json') -PathType Leaf
  $hasBridge = Test-Path -LiteralPath (Join-Path $d 'bridge\mt5_bridge.py') -PathType Leaf
  $hasLauncher = (Test-Path -LiteralPath (Join-Path $d 'START_ALL_LOCAL.bat') -PathType Leaf) -or
                 (Test-Path -LiteralPath (Join-Path $d 'START_LOCAL_MARKET_COMMAND_CENTRE.bat') -PathType Leaf)
  return ($hasPkg -and $hasBridge -and $hasLauncher)
}

function Test-IsPreservedRel([string]$relPosix) {
  if ($relPosix -match '(?i)\.(sqlite3?|db)(-(wal|shm|journal))?$') { return $true }
  if ($preservedRelPaths -contains $relPosix) { return $true }
  foreach ($pref in $preservedDirPrefixes) {
    if ($relPosix.StartsWith($pref, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Get-ListeningPids([int]$port) {
  $pids = New-Object System.Collections.Generic.List[int]
  try {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
      foreach ($pidVal in ($conns | Select-Object -ExpandProperty OwningProcess -Unique)) {
        if ($pidVal -gt 0 -and -not $pids.Contains([int]$pidVal)) {
          $pids.Add([int]$pidVal)
        }
      }
      return $pids
    }
  } catch {}
  try {
    $lines = netstat -ano | Select-String -Pattern (":$port\s+.*LISTENING\s+(\d+)\s*$")
    foreach ($m in $lines) {
      $val = [int]$m.Matches[0].Groups[1].Value
      if ($val -gt 0 -and -not $pids.Contains($val)) { $pids.Add($val) }
    }
  } catch {}
  return $pids
}

function Get-ProcInfo([int]$procId) {
  try {
    $cim = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
    $gp = Get-Process -Id $procId -ErrorAction SilentlyContinue
    return [PSCustomObject]@{
      ProcessId   = $procId
      Name        = if ($gp) { [string]$gp.ProcessName } elseif ($cim) { [string]$cim.Name } else { '' }
      CommandLine = if ($cim -and $cim.CommandLine) { [string]$cim.CommandLine } else { '' }
      ExePath     = if ($cim -and $cim.ExecutablePath) { [string]$cim.ExecutablePath } else { '' }
      StartedAt   = if ($cim -and $cim.CreationDate) { [datetime]$cim.CreationDate } else { $null }
      ParentPid   = if ($cim -and $cim.ParentProcessId) { [int]$cim.ParentProcessId } else { 0 }
      WindowTitle = if ($gp -and $gp.MainWindowTitle) { [string]$gp.MainWindowTitle } else { '' }
    }
  } catch {
    return $null
  }
}

function Resolve-RootFromCommandLine([string]$cmd, [string]$markerRegex, [int]$upLevels) {
  if ([string]::IsNullOrWhiteSpace($cmd)) { return '' }
  $matchesList = [regex]::Matches($cmd, '"([^"]+)"|(\S+)')
  foreach ($m in $matchesList) {
    $tok = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
    # A relative path would be read against THIS window's folder and name the wrong installation.
    if ($tok -match $markerRegex -and [System.IO.Path]::IsPathRooted($tok) -and (Test-Path -LiteralPath $tok)) {
      $cur = Split-Path -Parent ([System.IO.Path]::GetFullPath($tok))
      for ($i = 0; $i -lt $upLevels; $i++) {
        if ($cur) { $cur = Split-Path -Parent $cur }
      }
      if (Test-AurumRoot $cur) { return (Normalize-Dir $cur) }
    }
  }
  return ''
}

function Find-TargetAurumRoot {
  if ($explicitTarget) {
    $norm = Normalize-Dir $explicitTarget
    if (-not (Test-AurumRoot $norm)) {
      throw "The --target folder '$explicitTarget' is not an AURUM local package folder (missing package.json, bridge\mt5_bridge.py, or START_ALL_LOCAL.bat)."
    }
    return $norm
  }

  # 1. Check live process on port 8788 first so we always update the exact folder serving http://127.0.0.1:8788/app
  foreach ($p in (Get-ListeningPids 8788)) {
    $info = Get-ProcInfo $p
    if ($info) {
      $r = Resolve-RootFromCommandLine $info.CommandLine 'mt5_bridge\.py$' 1
      if ($r) { return $r }
      $r = Resolve-RootFromCommandLine $info.CommandLine 'wrangler\.jsonc$' 0
      if ($r) { return $r }
    }
  }

  # 2. Check the folder containing UPDATE_LOCAL_APP.bat (or parent of bridge\UPDATE_LOCAL_APP.ps1) if already configured
  $selfDir = Normalize-Dir $env:AURUM_UPDATER_DIR
  $psParent = if ($PSScriptRoot) { Normalize-Dir (Split-Path -Parent $PSScriptRoot) } else { '' }
  foreach ($candSelf in @($selfDir, $psParent)) {
    if ($candSelf -and (Test-AurumRoot $candSelf)) {
      $hasToken = Test-Path -LiteralPath (Join-Path $candSelf 'bridge\bridge_token.txt') -PathType Leaf
      $hasNodeMods = Test-Path -LiteralPath (Join-Path $candSelf 'node_modules') -PathType Container
      if ($hasToken -or $hasNodeMods) { return $candSelf }
    }
  }

  # 3. Check live process on port 4100 (local Express API or its parent RUN_LOCAL_API.bat window)
  foreach ($p in (Get-ListeningPids 4100)) {
    $info = Get-ProcInfo $p
    if ($info) {
      $r = Resolve-RootFromCommandLine $info.CommandLine 'server[\\/]server\.js$' 1
      if ($r) { return $r }
      if ($info.ParentPid -gt 0) {
        $pInfo = Get-ProcInfo $info.ParentPid
        if ($pInfo) {
          $r = Resolve-RootFromCommandLine $pInfo.CommandLine 'RUN_LOCAL_API\.bat$' 0
          if ($r) { return $r }
        }
      }
    }
  }

  # 4. Check Desktop & Startup shortcuts created by SETUP_AND_RUN.bat
  try {
    $wsh = New-Object -ComObject WScript.Shell
    $deskLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Fredrick TRADING (local app).lnk'
    if (Test-Path -LiteralPath $deskLnk) {
      $wd = Normalize-Dir ($wsh.CreateShortcut($deskLnk).WorkingDirectory)
      if (Test-AurumRoot $wd) { return $wd }
    }
    $autoLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Fredrick TRADING AutoStart.lnk'
    if (Test-Path -LiteralPath $autoLnk) {
      $wd = Normalize-Dir ($wsh.CreateShortcut($autoLnk).WorkingDirectory)
      if ($wd) {
        $parentWd = Normalize-Dir (Split-Path -Parent $wd)
        if (Test-AurumRoot $parentWd) { return $parentWd }
      }
    }
  } catch {}

  # 5. Scan Downloads and Desktop (up to 2 levels) preferring any folder that already has bridge\bridge_token.txt
  $userHome = [Environment]::GetFolderPath('UserProfile')
  $discovered = New-Object System.Collections.Generic.List[string]
  foreach ($base in @((Join-Path $userHome 'Downloads'), (Join-Path $userHome 'Desktop'))) {
    if (-not (Test-Path -LiteralPath $base -PathType Container)) { continue }
    foreach ($d1 in (Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue)) {
      if (Test-AurumRoot $d1.FullName) { $discovered.Add((Normalize-Dir $d1.FullName)) }
      foreach ($d2 in (Get-ChildItem -LiteralPath $d1.FullName -Directory -ErrorAction SilentlyContinue)) {
        if (Test-AurumRoot $d2.FullName) { $discovered.Add((Normalize-Dir $d2.FullName)) }
      }
    }
  }
  if ($discovered.Count -gt 0) {
    foreach ($cand in $discovered) {
      if (Test-Path -LiteralPath (Join-Path $cand 'bridge\bridge_token.txt') -PathType Leaf) {
        return $cand
      }
    }
  }

  # 6. Fall back to a freshly extracted package folder containing UPDATE_LOCAL_APP.bat (or first discovered folder)
  if (Test-AurumRoot $selfDir) { return $selfDir }
  if ($psParent -and (Test-AurumRoot $psParent)) { return $psParent }
  if ($discovered.Count -gt 0) { return $discovered[0] }

  throw "Could not automatically locate your existing AURUM local package folder. Move UPDATE_LOCAL_APP.bat into the folder that holds START_ALL_LOCAL.bat and double-click it again."
}

function Get-FileSha256([string]$path) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.IO.File]::ReadAllBytes($path)
    return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

# What a listener on one of the three ports is. Anything not recognised is 'unrelated' and is never stopped.
function Get-AurumRole([int]$port, $info) {
  if ($info.Name -match '^(?i)terminal(64)?(\.exe)?$') { return 'mt5' }
  if ($port -ne 4100) {
    if ($info.CommandLine -match 'mt5_bridge\.py' -or $info.WindowTitle -match 'Exness MT5 Bridge') { return 'bridge' }
    if (($info.CommandLine -match 'wrangler' -and $info.CommandLine -match 'wrangler\.jsonc') -or $info.WindowTitle -match 'Shelricktech Local Dashboard') { return 'wrangler' }
    return 'unrelated'
  }
  if ($info.CommandLine -match 'server[\\/]server\.js' -or $info.WindowTitle -match 'Fredrick AURUM Local API') { return 'api' }
  if ($info.ParentPid -gt 0) {
    $parent = Get-ProcInfo $info.ParentPid
    if ($parent -and ($parent.CommandLine -match 'RUN_LOCAL_API\.bat' -or $parent.WindowTitle -match 'Fredrick AURUM Local API')) { return 'api' }
  }
  return 'unrelated'
}

# The installation folder a process was started from, or '' when its command line has no full path.
function Get-ProcessRoot($info, [string]$role) {
  if ($role -eq 'bridge') { return (Resolve-RootFromCommandLine $info.CommandLine 'mt5_bridge\.py$' 1) }
  if ($role -eq 'wrangler') { return (Resolve-RootFromCommandLine $info.CommandLine 'wrangler\.jsonc$' 0) }
  if ($role -eq 'api') { return (Resolve-RootFromCommandLine $info.CommandLine 'server[\\/]server\.js$' 1) }
  return ''
}

# Every AURUM process that owns a port, after checking that no port belongs to another program or another folder.
# Throws before anything is stopped.
function Get-VerifiedAurumProcesses([string]$rootDir) {
  $found = New-Object System.Collections.Generic.List[object]
  foreach ($port in @(8788, 8787, 4100)) {
    foreach ($procId in (Get-ListeningPids $port)) {
      $info = Get-ProcInfo $procId
      if (-not $info) { continue }
      $role = Get-AurumRole $port $info
      if ($role -eq 'mt5') { continue }
      if ($role -eq 'unrelated') {
        throw "Port $port is occupied by unrelated process PID $procId ($($info.Name)). Refusing to terminate unrelated process; aborting safely."
      }
      $procRoot = Get-ProcessRoot $info $role
      if ($procRoot -and $procRoot -ine (Normalize-Dir $rootDir)) {
        throw "Port $port is served by another installation ($procRoot, PID $procId), not by $rootDir. Nothing was stopped."
      }
      if (@($found | Where-Object { $_.ProcessId -eq $procId }).Count -eq 0) {
        $found.Add([PSCustomObject]@{ ProcessId = $procId; Role = $role; Port = $port; StartedAt = $info.StartedAt; Name = $info.Name; ExePath = $info.ExePath; Root = $procRoot })
      }
      if ($role -eq 'api' -and $info.ParentPid -gt 0) {
        $parentInfo = Get-ProcInfo $info.ParentPid
        if ($parentInfo -and ($parentInfo.CommandLine -match 'RUN_LOCAL_API\.bat' -or $parentInfo.WindowTitle -match 'Fredrick AURUM Local API') -and
            @($found | Where-Object { $_.ProcessId -eq $info.ParentPid }).Count -eq 0) {
          $found.Add([PSCustomObject]@{ ProcessId = $info.ParentPid; Role = 'api window'; Port = $port; StartedAt = $parentInfo.StartedAt; Name = $parentInfo.Name; ExePath = $parentInfo.ExePath; Root = '' })
        }
      }
    }
  }
  return $found
}

# Stops exactly the processes that were identified. A process id that now belongs to another program is skipped.
# Throws when a port is not free afterwards: files are never replaced under a running program.
function Stop-AurumProcesses($procs) {
  foreach ($p in @($procs)) {
    if (-not $p) { continue }
    $now = Get-ProcInfo $p.ProcessId
    if (-not $now -or [string]$now.StartedAt -ne [string]$p.StartedAt) { continue }
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  }
  $waitUntil = (Get-Date).AddSeconds(20)
  $busy = @()
  do {
    $busy = @(foreach ($port in @(8788, 8787, 4100)) { if (@(Get-ListeningPids $port).Count -gt 0) { $port } })
    if ($busy.Count -eq 0) { return }
    Start-Sleep -Milliseconds 300
  } while ((Get-Date) -lt $waitUntil)
  throw "Port(s) $($busy -join ', ') are still in use 20 seconds after the local services were stopped."
}

# One updater at a time. This is the same lock file the automatic updater uses (logs\auto-update.lock).
function Enter-UpdateLock([string]$rootDir) {
  $path = Join-Path $rootDir 'logs\auto-update.lock'
  $deadline = (Get-Date).AddSeconds($verifySeconds)
  $told = $false
  while ($true) {
    try {
      $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
      try {
        $bytes = [System.Text.Encoding]::ASCII.GetBytes((@{ pid = $PID; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } | ConvertTo-Json -Compress))
        $fs.Write($bytes, 0, $bytes.Length)
      } finally { $fs.Dispose() }
      return $path
    } catch {
      if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        if ((Get-Date) -ge $deadline) { throw "The update lock $path could not be created. Nothing was changed." }
        Start-Sleep -Milliseconds 300
        continue
      }
    }
    $abandoned = $false
    try {
      $text = [System.IO.File]::ReadAllText($path)
      if (((Get-Date).ToUniversalTime() - [System.IO.File]::GetLastWriteTimeUtc($path)).TotalHours -gt 3) { $abandoned = $true }
      elseif ($text -match '"pid"\s*:\s*(\d+)') {
        $holder = Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue
        if (-not $holder -or $holder.ProcessName -notmatch '^(?i)(node|powershell|pwsh)$') { $abandoned = $true }
      }
      if ($abandoned) {
        $aside = "$path.abandoned-$PID"
        Move-Item -LiteralPath $path -Destination $aside -Force
        if ([System.IO.File]::ReadAllText($aside) -ne $text) { Move-Item -LiteralPath $aside -Destination $path }
        else { Remove-Item -LiteralPath $aside -Force }
        continue
      }
    } catch {}
    if ((Get-Date) -ge $deadline) {
      throw "Another update of this folder is still running (it holds $path). Nothing was changed. Wait until it finishes, then run this again."
    }
    if (-not $told) { Write-UpdateLog "      Another update of this folder is running; waiting for it to finish (up to $verifySeconds seconds)..."; $told = $true }
    Start-Sleep -Seconds 1
  }
}

# Release identity ------------------------------------------------------------------------------------------------
# The Build ID is the fingerprint of the page itself (scripts/build-revision.mjs), so it is recalculated from the bytes.
function Get-PageMetaId([string]$html) {
  $m = [regex]::Match($html, '<meta name="aurum-build" content="([^"]+)">')
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}
function Get-PageContentId([string]$html) {
  $plain = [regex]::Replace($html, '<meta name="aurum-build(?:-git)?" content="[^"]*">', '')
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return 'b' + ([System.BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($plain)))).Replace('-', '').ToLowerInvariant().Substring(0, 12) } finally { $sha.Dispose() }
}
function Get-SwBuildId([string]$js) {
  $m = [regex]::Match($js, "const VERSION = 'aurum-local-([^']+)'")
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}
function Get-DiskBuildId([string]$rootDir) {
  try { return [string](([System.IO.File]::ReadAllText((Join-Path $rootDir 'bridge\pwa\build.json')) | ConvertFrom-Json).id) } catch { return '' }
}
# GitHub writes the full commit into the comment at the end of every source archive.
function Get-ArchiveCommit([string]$zipPath) {
  $fs = [System.IO.File]::OpenRead($zipPath)
  try {
    $tail = New-Object byte[] 62
    if ($fs.Length -lt 62) { return '' }
    $null = $fs.Seek(-62, [System.IO.SeekOrigin]::End)
    $null = $fs.Read($tail, 0, 62)
    $text = [System.Text.Encoding]::ASCII.GetString($tail)
    if ($text.StartsWith("PK$([char]5)$([char]6)") -and $tail[20] -eq 40 -and $text.Substring(22) -match '^[0-9a-f]{40}$') { return $text.Substring(22) }
    return ''
  } finally { $fs.Dispose() }
}

# Files of $shaByRel that are not byte for byte the expected file.
function Get-WrongFiles([string]$rootDir, $shaByRel) {
  $wrong = New-Object System.Collections.Generic.List[string]
  foreach ($rel in $shaByRel.Keys) {
    if ((Get-FileSha256 (Join-Path $rootDir ($rel -replace '/', '\'))) -ne $shaByRel[$rel]) { $wrong.Add($rel) }
  }
  return $wrong
}

# Puts a finished, already checked file in place with a rename, so the old or the new file is there, never half of one.
function Install-FileAtomically([string]$stagedFile, [string]$dst) {
  $parent = Split-Path -Parent $dst
  if (-not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  for ($try = 1; ; $try++) {
    try {
      if (Test-Path -LiteralPath $dst -PathType Leaf) { [System.IO.File]::Replace($stagedFile, $dst, [NullString]::Value, $true) }
      else { [System.IO.File]::Move($stagedFile, $dst) }
      return
    } catch {
      if ($try -ge 20) { throw "Could not replace $dst : $($_.Exception.Message)" }
      Start-Sleep -Milliseconds 250
    }
  }
}

# Live verification -----------------------------------------------------------------------------------------------
# A new, uncached, direct request every time (no proxy, no connection reuse).
function Get-Fresh([string]$url) {
  $req = [System.Net.HttpWebRequest]::Create($url + '?fresh=' + [guid]::NewGuid().ToString('N'))
  $req.Proxy = $null
  $req.KeepAlive = $false
  $req.Timeout = 5000
  $req.ReadWriteTimeout = 5000
  $req.CachePolicy = New-Object System.Net.Cache.RequestCachePolicy([System.Net.Cache.RequestCacheLevel]::NoCacheNoStore)
  $resp = $null
  try { $resp = $req.GetResponse() } catch {
    $inner = $_.Exception
    while ($inner -and -not ($inner -is [System.Net.WebException])) { $inner = $inner.InnerException }
    if (-not $inner -or -not $inner.Response) { throw }
    $resp = $inner.Response
  }
  try {
    $ms = New-Object System.IO.MemoryStream
    $resp.GetResponseStream().CopyTo($ms)
    return [PSCustomObject]@{ Status = [int]$resp.StatusCode; Bytes = $ms.ToArray(); Text = [System.Text.Encoding]::UTF8.GetString($ms.ToArray()) }
  } finally { $resp.Close() }
}
function Get-BytesSha256([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
}

function New-RestartMarker([string]$rootDir, [string]$buildId) {
  $nonce = [guid]::NewGuid().ToString('N')
  $dir = Join-Path $rootDir 'updates'
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllText((Join-Path $dir 'restart-check.json'), (@{ nonce = $nonce; buildId = $buildId; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } | ConvertTo-Json -Compress))
  return $nonce
}

# Does exactly one thing: is the process that owns $port the one this run started from $rootDir?
function Test-PortOwner([string]$rootDir, [int]$port, [string]$wantRole, [datetime]$notBefore) {
  $pids = @(Get-ListeningPids $port)
  if ($pids.Count -eq 0) { return [PSCustomObject]@{ Problem = "nothing is listening on port $port yet"; Final = $false; Id = 0 } }
  foreach ($procId in $pids) {
    $info = Get-ProcInfo $procId
    if (-not $info) { return [PSCustomObject]@{ Problem = "the process on port $port is changing"; Final = $false; Id = 0 } }
    $role = Get-AurumRole $port $info
    if ($role -ne $wantRole) { return [PSCustomObject]@{ Problem = "port $port belongs to another program (PID $procId, $($info.Name)), not to this application"; Final = $true; Id = $procId } }
    $procRoot = Get-ProcessRoot $info $role
    if ($procRoot -and $procRoot -ine (Normalize-Dir $rootDir)) { return [PSCustomObject]@{ Problem = "port $port is served from another folder ($procRoot, PID $procId)"; Final = $true; Id = $procId } }
    if ($info.StartedAt -and $info.StartedAt -lt $notBefore.AddSeconds(-2)) { return [PSCustomObject]@{ Problem = "port $port is still served by a process from before the restart (PID $procId, started $($info.StartedAt.ToString('HH:mm:ss')))"; Final = $true; Id = $procId } }
  }
  return [PSCustomObject]@{ Problem = ''; Final = $false; Id = [int]$pids[0] }
}

# One complete check. Problem is '' only when every part agrees. Final means that waiting cannot fix it.
function Test-LiveRelease([string]$rootDir, [string]$expectedId, [string]$mode, [string]$nonce, [datetime]$notBefore) {
  $r = [PSCustomObject]@{ Problem = ''; Final = $false; LiveId = ''; LiveGit = ''; Owners = '' }
  $bridgeProves = $false; $apiProves = $false
  try {
    $bridgeProves = [System.IO.File]::ReadAllText((Join-Path $rootDir 'bridge\mt5_bridge.py')) -match 'restart-check\.json'
    $apiProves = Test-Path -LiteralPath (Join-Path $rootDir 'server\lib\runtimeidentity.js') -PathType Leaf
  } catch {}
  $wantId = $expectedId -and $expectedId -notmatch '^none'
  try {
    if ($mode -eq 'bridge') {
      $owner = Test-PortOwner $rootDir 8788 'bridge' $notBefore
      if ($owner.Problem) { $r.Problem = $owner.Problem; $r.Final = $owner.Final; return $r }
      $r.Owners = "8788=$($owner.Id)"
      $ready = Get-Fresh 'http://127.0.0.1:8788/ready'
      if ($ready.Status -ne 200 -or $ready.Text -notmatch 'AURUM local app bridge ready') { $r.Problem = 'the application on port 8788 is not ready'; return $r }
    }
    if ($wantId) {
      $build = Get-Fresh 'http://127.0.0.1:8788/build.json'
      $b = $null
      try { $b = $build.Text | ConvertFrom-Json } catch {}
      if ($build.Status -ne 200 -or -not $b -or -not $b.id) {
        $r.Problem = if ($b -and $b.error) { "build.json answered '$($b.error)'" } else { "build.json answered HTTP $($build.Status) without a Build ID" }
        return $r
      }
      $r.LiveId = [string]$b.id
      $r.LiveGit = if ($b.git) { [string]$b.git } else { '' }
      if ($r.LiveId -cne $expectedId) {
        $disk = Get-DiskBuildId $rootDir
        $r.Problem = "http://127.0.0.1:8788/build.json reported '$($r.LiveId)' instead of '$expectedId'"
        if ($disk -cne $expectedId) { $r.Final = $true; $r.Problem += ". The installed files now carry '$disk': another program changed them during this update" }
        return $r
      }
      if ($mode -eq 'bridge' -and $bridgeProves) {
        if ([string]$b.runningId -cne $expectedId) { $r.Problem = "port 8788 serves the files of '$expectedId', but the running program was started from '$($b.runningId)'"; return $r }
        if ([string]$b.restartNonce -cne $nonce -or [int]$b.pid -ne $owner.Id) { $r.Problem = 'the program that answers on port 8788 was not started by this run'; return $r }
      }
      $page = Get-Fresh 'http://127.0.0.1:8788/app'
      if ($page.Status -ne 200 -or (Get-PageMetaId $page.Text) -cne $expectedId) { $r.Problem = "the page at /app is not Build ID '$expectedId' (HTTP $($page.Status), '$(Get-PageMetaId $page.Text)')"; return $r }
      if ($mode -eq 'bridge') {
        if ((Get-BytesSha256 $page.Bytes) -ne (Get-FileSha256 (Join-Path $rootDir 'bridge\app.html'))) { $r.Problem = 'the page at /app is not the installed file'; return $r }
        $sw = Get-Fresh 'http://127.0.0.1:8788/sw.js'
        if ((Get-SwBuildId $sw.Text) -cne $expectedId) { $r.Problem = "the service worker is not from Build ID '$expectedId'"; return $r }
      }
    }
    if ($mode -eq 'bridge' -and (Test-Path -LiteralPath (Join-Path $rootDir 'server\server.js') -PathType Leaf)) {
      $api = Test-PortOwner $rootDir 4100 'api' $notBefore
      if ($api.Problem) { $r.Problem = $api.Problem; $r.Final = $api.Final; return $r }
      $r.Owners += " 4100=$($api.Id)"
      $health = Get-Fresh 'http://127.0.0.1:4100/api/health'
      $h = $null
      try { $h = $health.Text | ConvertFrom-Json } catch {}
      if ($health.Status -ne 200 -or -not $h -or $h.ok -ne $true) { $r.Problem = "the local API on port 4100 is not healthy (HTTP $($health.Status))"; return $r }
      if ($wantId -and $h.PSObject.Properties['release'] -and [string]$h.release.id -cne $expectedId) { $r.Problem = "the local API on port 4100 reports release '$($h.release.id)' instead of '$expectedId'"; return $r }
      if ($apiProves) {
        if ($wantId -and [string]$h.running.buildId -cne $expectedId) { $r.Problem = "the local API was started from '$($h.running.buildId)' instead of '$expectedId'"; return $r }
        if ([string]$h.running.restartNonce -cne $nonce -or [int]$h.running.pid -ne $api.Id) { $r.Problem = 'the local API that answers was not started by this run from this folder'; return $r }
      }
    }
  } catch {
    $r.Problem = "not answering yet ($($_.Exception.GetBaseException().Message))"
  }
  return $r
}

# Bounded wait, then a short stability period: five complete checks in a row from the same processes.
function Wait-LiveRelease([string]$rootDir, [string]$expectedId, [string]$mode, [string]$nonce, [datetime]$notBefore) {
  $deadline = (Get-Date).AddSeconds($verifySeconds)
  $good = 0; $owners = ''; $shown = ''
  $last = $null
  while ($true) {
    $last = Test-LiveRelease $rootDir $expectedId $mode $nonce $notBefore
    if (-not $last.Problem) {
      if ($good -gt 0 -and $owners -ne $last.Owners) { $good = 0 }
      $owners = $last.Owners
      $good++
      if ($good -ge 5) { return $last }
      Start-Sleep -Seconds 2
      continue
    }
    if ($good -gt 0) { Write-UpdateLog "      The service stopped being healthy: $($last.Problem)" }
    elseif ($last.Problem -ne $shown) { Write-UpdateLog "      Waiting: $($last.Problem)" }
    $good = 0; $shown = $last.Problem
    if ($last.Final -or (Get-Date) -ge $deadline) { throw "Live verification failed: $($last.Problem)." }
    Start-Sleep -Seconds 1
  }
}

function Open-AurumLocalAppTab([string]$appUrl = 'http://127.0.0.1:8788/fresh') {
  $chromeCandidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($chromeExe in $chromeCandidates) {
    if ($chromeExe -and (Test-Path -LiteralPath $chromeExe -PathType Leaf)) {
      try {
        Start-Process -FilePath $chromeExe -ArgumentList '--new-tab', $appUrl -WindowStyle Normal | Out-Null
        return
      } catch {}
    }
  }
  try {
    Start-Process -FilePath $appUrl | Out-Null
  } catch {}
}

# Ends the setup window this run opened (that one process only), so it cannot start programs during a rollback.
function Stop-Launcher {
  if ($script:launcher -and -not $script:launcher.HasExited) { Stop-Process -Id $script:launcher.Id -Force -ErrorAction SilentlyContinue }
  $script:launcher = $null
}

function Start-AurumServices([string]$rootDir, [string]$mode) {
  $hasStartAll = Test-Path -LiteralPath (Join-Path $rootDir 'START_ALL_LOCAL.bat') -PathType Leaf
  $hasCmdCentre = Test-Path -LiteralPath (Join-Path $rootDir 'START_LOCAL_MARKET_COMMAND_CENTRE.bat') -PathType Leaf
  $tokenPath = Join-Path $rootDir 'bridge\bridge_token.txt'
  $pyRuntimePath = Join-Path $rootDir 'bridge\python_runtime.txt'
  $autoStartBat = Join-Path $rootDir 'bridge\AUTO_START.bat'
  $mt5Script = Join-Path $rootDir 'bridge\START_MT5_IF_CLOSED.ps1'
  $mt5PathFile = Join-Path $rootDir 'bridge\terminal_path.txt'

  if (($mode -eq 'wrangler' -and $hasCmdCentre) -or (-not $hasStartAll -and $hasCmdCentre)) {
    Start-Process -FilePath (Join-Path $rootDir 'START_LOCAL_MARKET_COMMAND_CENTRE.bat') -WorkingDirectory $rootDir -WindowStyle Normal | Out-Null
    return
  }

  if (Test-Path -LiteralPath $mt5Script -PathType Leaf) {
    try {
      & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $mt5Script -PathFile $mt5PathFile -NoPrompt | Out-Null
    } catch {}
  }

  $canAutoStart = $false
  if ((Test-Path -LiteralPath $tokenPath -PathType Leaf) -and (Test-Path -LiteralPath $pyRuntimePath -PathType Leaf) -and (Test-Path -LiteralPath $autoStartBat -PathType Leaf)) {
    $savedPy = (Get-Content -LiteralPath $pyRuntimePath -TotalCount 1 -ErrorAction SilentlyContinue)
    if ($savedPy -and (Test-Path -LiteralPath $savedPy.Trim() -PathType Leaf)) {
      $canAutoStart = $true
    }
  }
  if ($canAutoStart) {
    # Keep the exact candidate release installed while its restarted services are verified.
    # AUTO_START normally checks for a newer release first; suppress that check for this child process.
    $previousSkipAutoUpdate = $env:AURUM_SKIP_AUTO_UPDATE
    try {
      $env:AURUM_SKIP_AUTO_UPDATE = '1'
      # Not -Wait: Windows PowerShell would also wait for the bridge this starts, which never ends by itself.
      $p = Start-Process -FilePath $autoStartBat -WorkingDirectory (Join-Path $rootDir 'bridge') -PassThru -WindowStyle Normal
      $null = $p.Handle   # keeps the exit code readable
      $script:launcher = $p
    } finally {
      if ($null -eq $previousSkipAutoUpdate) {
        Remove-Item Env:AURUM_SKIP_AUTO_UPDATE -ErrorAction SilentlyContinue
      } else {
        $env:AURUM_SKIP_AUTO_UPDATE = $previousSkipAutoUpdate
      }
    }
    if ($p.WaitForExit(300000)) {
      if ($p.ExitCode -eq 0) { return }
      Write-UpdateLog "      The quick start ended with code $($p.ExitCode); running the complete setup instead..."
    } else {
      Write-UpdateLog '      The quick start did not finish within 5 minutes; running the complete setup instead...'
      Stop-Launcher
    }
    Stop-AurumProcesses (Get-VerifiedAurumProcesses $rootDir)
  }
  # Not START_ALL_LOCAL.bat: that launcher runs the automatic updater first, which would install a newer release
  # over the one being verified (24 Dec 2026: expected bf027725c0d7d, found bb48391e1436b).
  $script:launcher = Start-Process -FilePath $env:ComSpec -ArgumentList '/c', 'call bridge\SETUP_AND_RUN.bat' -WorkingDirectory $rootDir -PassThru -WindowStyle Normal
}

function Restore-AurumBackup([string]$rootDir, [string]$backupDir) {
  $manifestPath = Join-Path $backupDir 'backup-manifest.json'
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Rollback failed: backup-manifest.json missing in $backupDir"
  }
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $filesDir = Join-Path $backupDir 'files'
  foreach ($prop in $manifest.sha256ByRelPath.PSObject.Properties) {
    $rel = [string]$prop.Name
    $expectedSha = [string]$prop.Value
    if (Test-IsPreservedRel $rel) { continue }
    $src = Join-Path $filesDir ($rel -replace '/', '\')
    $dst = Join-Path $rootDir ($rel -replace '/', '\')
    $dstParent = Split-Path -Parent $dst
    if (-not (Test-Path -LiteralPath $dstParent -PathType Container)) {
      New-Item -ItemType Directory -Force -Path $dstParent | Out-Null
    }
    if ((Get-FileSha256 $dst) -eq $expectedSha) { continue }
    for ($try = 1; ; $try++) {
      try { [System.IO.File]::Copy($src, $dst, $true); break } catch { if ($try -ge 20) { throw }; Start-Sleep -Milliseconds 250 }
    }
    if ((Get-FileSha256 $dst) -ne $expectedSha) {
      throw "Rollback checksum mismatch on $rel"
    }
  }
  foreach ($addedRel in $manifest.addedIfApplied) {
    $r = [string]$addedRel
    if (Test-IsPreservedRel $r) { continue }
    $dst = Join-Path $rootDir ($r -replace '/', '\')
    if (Test-Path -LiteralPath $dst -PathType Leaf) {
      Remove-Item -LiteralPath $dst -Force -ErrorAction SilentlyContinue
      if (Test-Path -LiteralPath $dst -PathType Leaf) { throw "Rollback could not remove $r, which the update had added" }
    }
  }
  return [string]$manifest.previousBuildId
}

$targetRoot = Find-TargetAurumRoot
if ($startOnly) {
  try {
    $procs = @(Get-VerifiedAurumProcesses $targetRoot)
    $dashboard = @($procs | Where-Object { $_.Port -eq 8788 })
    if ($dashboard.Count -gt 0) {
      $disk = Get-DiskBuildId $targetRoot
      $live = Get-Fresh 'http://127.0.0.1:8788/build.json'
      $build = $null
      if ($live.Status -eq 200) { try { $build = $live.Text | ConvertFrom-Json } catch {} }
      if (-not $disk -or -not $build -or [string]$build.id -cne $disk) {
        throw "The running dashboard cannot be verified against this installation. Close only the intended old AURUM console and retry; nothing was stopped."
      }
      Write-Host "[OK] The existing local app is already running: Build ID $disk. No update was requested."
      Open-AurumLocalAppTab 'http://127.0.0.1:8788/app'
      exit 0
    }
    if (@(Get-ListeningPids 8788).Count -gt 0) { throw 'Port 8788 is occupied by an unidentified process. Nothing was stopped.' }
    $setup = Join-Path $targetRoot 'bridge\SETUP_AND_RUN.bat'
    if (-not (Test-Path -LiteralPath $setup -PathType Leaf)) { throw 'bridge\SETUP_AND_RUN.bat is missing. Extract the complete local package before starting.' }
    Write-Host "[START] Starting the existing local installation without downloading an app update: $targetRoot"
    Push-Location -LiteralPath $targetRoot
    try {
      & $env:ComSpec /c 'call bridge\SETUP_AND_RUN.bat'
      $code = $LASTEXITCODE
    } finally { Pop-Location }
    if ($code -ne 0) { throw "Local startup exited with code $code." }
    exit 0
  } catch {
    Write-Host "[STOPPED] $($_.Exception.Message)"
    exit 1
  }
}
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$logsDir = Join-Path $targetRoot 'logs'
if (-not (Test-Path -LiteralPath $logsDir -PathType Container)) {
  New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
}
$logFile = Join-Path $logsDir ("local-update-" + $stamp + ".log")
$logLines = New-Object System.Collections.Generic.List[string]

function Write-UpdateLog([string]$msg) {
  $ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $entry = "[$ts] $msg"
  $logLines.Add($entry)
  [System.IO.File]::WriteAllLines($logFile, $logLines, [System.Text.Encoding]::UTF8)
  Write-Host $msg
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ('aurum-local-update-' + [guid]::NewGuid().ToString('N').Substring(0, 10))
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
$incomingDir = Join-Path $targetRoot ('updates\incoming-' + $stamp)
$lockPath = ''

try {
  Write-UpdateLog "[1/7] Located local package folder: $targetRoot"
  Write-UpdateLog "      Update log: $logFile"
  if ($dryRun) { Write-UpdateLog "      Mode: DRY-RUN (read-only verification; zero files or processes will be modified)" }
  else { $lockPath = Enter-UpdateLock $targetRoot }
  $oldBuildId = Get-DiskBuildId $targetRoot
  if (-not $oldBuildId) { $oldBuildId = 'none (pre-repair package)' }
  Write-UpdateLog "      Current installed Build ID: $oldBuildId"

  $zipFile = Join-Path $tempDir 'aurum-main.zip'
  $extractDir = Join-Path $tempDir 'extracted'
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

  Write-UpdateLog "[2/7] Downloading & verifying latest approved release..."
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
  if ($zipUrl -match '^https?://') {
    Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipFile -TimeoutSec 120
  } elseif (Test-Path -LiteralPath $zipUrl -PathType Leaf) {
    Copy-Item -LiteralPath $zipUrl -Destination $zipFile -Force
  } else {
    throw "Download source not reachable: $zipUrl"
  }

  if (-not (Test-Path -LiteralPath $zipFile -PathType Leaf) -or ((Get-Item -LiteralPath $zipFile).Length -lt 50000)) {
    throw "Downloaded archive is missing or unexpectedly small. Aborting without changing local files."
  }

  $releaseCommit = Get-ArchiveCommit $zipFile
  Expand-Archive -LiteralPath $zipFile -DestinationPath $extractDir -Force
  $subDirs = @(Get-ChildItem -LiteralPath $extractDir -Directory)
  $srcRoot = if ($subDirs.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $subDirs[0].FullName 'bridge\app.html'))) {
    $subDirs[0].FullName
  } elseif (Test-Path -LiteralPath (Join-Path $extractDir 'bridge\app.html')) {
    $extractDir
  } else {
    throw "Extracted archive did not contain bridge\app.html in an expected root folder."
  }

  $requiredFiles = @(
    'bridge\app.html',
    'bridge\pwa\build.json',
    'bridge\pwa\sw.js',
    'bridge\mt5_bridge.py',
    'server\server.js',
    'server\lib\strength.js',
    'package.json'
  )
  foreach ($req in $requiredFiles) {
    $fullReq = Join-Path $srcRoot $req
    if (-not (Test-Path -LiteralPath $fullReq -PathType Leaf) -or ((Get-Item -LiteralPath $fullReq).Length -eq 0)) {
      throw "Downloaded release failed verification: missing or empty $req"
    }
  }

  $newBuildObj = Get-Content -LiteralPath (Join-Path $srcRoot 'bridge\pwa\build.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $newBuildId = [string]$newBuildObj.id
  $newGitSha = if ($newBuildObj.git) { [string]$newBuildObj.git } else { 'n/a' }
  if ([string]::IsNullOrWhiteSpace($newBuildId)) {
    throw "Downloaded bridge\pwa\build.json has no valid Build ID."
  }
  $newAppHtml = [System.IO.File]::ReadAllText((Join-Path $srcRoot 'bridge\app.html'), [System.Text.Encoding]::UTF8)
  $newSwJs = [System.IO.File]::ReadAllText((Join-Path $srcRoot 'bridge\pwa\sw.js'), [System.Text.Encoding]::UTF8)
  # All of it must be one release: the label on the page, the page's own fingerprint, the service worker and the copies in dist.
  $identity = [ordered]@{
    'the label in bridge\app.html'    = (Get-PageMetaId $newAppHtml)
    'the content of bridge\app.html'  = (Get-PageContentId $newAppHtml)
    'bridge\pwa\sw.js'                = (Get-SwBuildId $newSwJs)
  }
  foreach ($part in $identity.Keys) {
    if ($identity[$part] -cne $newBuildId) { throw "Release consistency check failed: $part is '$($identity[$part])', but build.json says '$newBuildId'. Nothing was changed." }
  }
  foreach ($pair in @(@('dist\index.html', 'bridge\app.html'), @('dist\build.json', 'bridge\pwa\build.json'))) {
    $distSha = Get-FileSha256 (Join-Path $srcRoot $pair[0])
    if ($distSha -and $distSha -ne (Get-FileSha256 (Join-Path $srcRoot $pair[1]))) { throw "Release consistency check failed: $($pair[0]) and $($pair[1]) belong to different releases. Nothing was changed." }
  }
  Write-UpdateLog "      Verified incoming release Build ID: $newBuildId (git: $newGitSha$(if ($releaseCommit) { ', release commit ' + $releaseCommit.Substring(0, 12) }))"

  if ((Test-Path -LiteralPath (Join-Path $targetRoot 'server\lib\snipersignalstore.js')) -and
      -not (Test-Path -LiteralPath (Join-Path $srcRoot 'server\lib\snipersignalstore.js'))) {
    throw 'UPDATE_WOULD_REGRESS_CAPABILITY: incoming release lacks your durable scanner. Keep the current installation.'
  }

  # Collect candidate canonical entries (relPosix -> fullSrcPath)
  $candidateList = New-Object System.Collections.Generic.List[PSCustomObject]
  foreach ($rootFile in $packageRootFiles) {
    $srcPath = Join-Path $srcRoot $rootFile
    if (Test-Path -LiteralPath $srcPath -PathType Leaf) {
      $candidateList.Add([PSCustomObject]@{ Rel = $rootFile; Src = $srcPath })
    }
  }
  foreach ($tree in $packageTrees) {
    $srcTree = Join-Path $srcRoot $tree
    if (-not (Test-Path -LiteralPath $srcTree -PathType Container)) { continue }
    foreach ($f in (Get-ChildItem -LiteralPath $srcTree -Recurse -File)) {
      if ($f.Extension -eq '.pyc' -or $f.Name -eq '.DS_Store' -or $f.FullName -match '[\\/]__pycache__[\\/]') { continue }
      $rel = $f.FullName.Substring($srcRoot.Length).TrimStart('\', '/') -replace '\\', '/'
      if (Test-IsPreservedRel $rel) { continue }
      $candidateList.Add([PSCustomObject]@{ Rel = $rel; Src = $f.FullName })
    }
  }
  $distMirrorPairs = @(
    @('dist/index.html', 'bridge/app.html'),
    @('dist/AURUM_Workspace.html', 'bridge/app.html'),
    @('dist/build.json', 'bridge/pwa/build.json'),
    @('dist/sw.js', 'bridge/pwa/sw.js'),
    @('dist/manifest.webmanifest', 'bridge/pwa/manifest.webmanifest'),
    @('dist/_headers', 'public/_headers'),
    @('dist/icons/icon-192.png', 'bridge/pwa/icons/icon-192.png'),
    @('dist/icons/icon-512.png', 'bridge/pwa/icons/icon-512.png'),
    @('dist/icons/icon-maskable-512.png', 'bridge/pwa/icons/icon-maskable-512.png'),
    @('dist/icons/apple-touch-icon.png', 'bridge/pwa/icons/apple-touch-icon.png'),
    @('dist/icons/favicon-32.png', 'bridge/pwa/icons/favicon-32.png')
  )
  foreach ($pair in $distMirrorPairs) {
    $dRel = $pair[0]
    $fRel = $pair[1]
    if (Test-IsPreservedRel $dRel) { continue }
    $dSrc = Join-Path $srcRoot ($dRel -replace '/', '\')
    $fSrc = Join-Path $srcRoot ($fRel -replace '/', '\')
    if (Test-Path -LiteralPath $dSrc -PathType Leaf) {
      $candidateList.Add([PSCustomObject]@{ Rel = $dRel; Src = $dSrc })
    } elseif (Test-Path -LiteralPath $fSrc -PathType Leaf) {
      $candidateList.Add([PSCustomObject]@{ Rel = $dRel; Src = $fSrc })
    }
  }

  # SHA-256 of every file of this release, taken from the checked download. The installation must equal it.
  $releaseSha = [ordered]@{}
  $changedEntries = New-Object System.Collections.Generic.List[object]
  foreach ($entry in $candidateList) {
    if ((Test-IsPreservedRel $entry.Rel) -or $releaseSha.Contains($entry.Rel)) { continue }
    $releaseSha[$entry.Rel] = Get-FileSha256 $entry.Src
    if ((Get-FileSha256 (Join-Path $targetRoot ($entry.Rel -replace '/', '\'))) -ne $releaseSha[$entry.Rel]) { $changedEntries.Add($entry) }
  }
  $changedCount = $changedEntries.Count

  if ($dryRun) {
    Write-UpdateLog "[DRY-RUN OK] $changedCount of $($candidateList.Count) canonical file(s) would update ($oldBuildId -> $newBuildId, git $newGitSha)."
    Write-UpdateLog "             Zero files were modified and zero processes were stopped."
    exit 0
  }

  # Snapshot stable local configuration only; mutable runtime is never read.
  $preservedBefore = @{}
  foreach ($rel in $preservedRelPaths) {
    $pFull = Join-Path $targetRoot ($rel -replace '/', '\')
    if ($rel -match '(?i)(journal|audit)\.jsonl$|emergency_stop\.json$') { continue }
    if (Test-Path -LiteralPath $pFull -PathType Leaf) {
      $preservedBefore[$rel] = Get-FileSha256 $pFull
    }
  }
  # Private runtime is a no-read/no-write zone. SQLite/WAL and journals may
  # be locked or legitimately change while the scanner runs. Byte hashing a
  # live database is neither an integrity proof nor a consistent backup.
  Write-UpdateLog '      Runtime data excluded from reads, copies and rollback (server/data, databases).'

  # Verify port ownership BEFORE stopping anything or touching any files
  $launchMode = 'bridge'
  $aurumProcsToStop = @()
  if (-not $skipRestart) {
    Write-UpdateLog "[3/7] Verifying running processes on ports 8788, 8787, and 4100 (MT5 & unrelated apps are NEVER stopped)..."
    $aurumProcsToStop = @(Get-VerifiedAurumProcesses $targetRoot)
    foreach ($p in $aurumProcsToStop) {
      if ($p.Role -eq 'wrangler') { $launchMode = 'wrangler' }
      Write-UpdateLog "      Port $($p.Port): $($p.Role), PID $($p.ProcessId), $($p.ExePath), folder $(if ($p.Root) { $p.Root } else { 'not shown by Windows' })"
    }
  } else {
    Write-UpdateLog "[3/7] Skipping process inspection (--no-restart)."
  }

  # Create timestamped backup BEFORE stopping services or replacing files
  $backupsRoot = Join-Path $targetRoot 'backups'
  New-Item -ItemType Directory -Force -Path $backupsRoot | Out-Null
  $backupDir = Join-Path $backupsRoot ("backup-" + $stamp)
  $backupFilesDir = Join-Path $backupDir 'files'
  New-Item -ItemType Directory -Force -Path $backupFilesDir | Out-Null

  $backupHashes = [ordered]@{}
  $addedIfApplied = New-Object System.Collections.Generic.List[string]
  foreach ($entry in $candidateList) {
    $existingPath = Join-Path $targetRoot ($entry.Rel -replace '/', '\')
    if (Test-Path -LiteralPath $existingPath -PathType Leaf) {
      $bDst = Join-Path $backupFilesDir ($entry.Rel -replace '/', '\')
      $bParent = Split-Path -Parent $bDst
      if (-not (Test-Path -LiteralPath $bParent -PathType Container)) {
        New-Item -ItemType Directory -Force -Path $bParent | Out-Null
      }
      $originalSha = Get-FileSha256 $existingPath
      [System.IO.File]::Copy($existingPath, $bDst, $true)
      $backupHashes[$entry.Rel] = Get-FileSha256 $bDst
      if ($backupHashes[$entry.Rel] -ne $originalSha) { throw "Backup copy of $($entry.Rel) does not match the original. Nothing was changed." }
    } else {
      $addedIfApplied.Add($entry.Rel)
    }
  }
  $backupManifestObj = [ordered]@{
    createdAt       = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    previousBuildId = $oldBuildId
    backedUpCount   = $backupHashes.Count
    sha256ByRelPath = $backupHashes
    addedIfApplied  = $addedIfApplied
  }
  [System.IO.File]::WriteAllText((Join-Path $backupDir 'backup-manifest.json'), ($backupManifestObj | ConvertTo-Json -Depth 6), [System.Text.Encoding]::UTF8)

  # Never prune owner backups implicitly; deletion needs separate approval.
  Write-UpdateLog "[4/7] Created timestamped backup ($($backupHashes.Count) files): $backupDir"

  # Stage the changed files next to the installation and check them while the old version keeps running.
  $stagedByRel = @{}
  $n = 0
  New-Item -ItemType Directory -Force -Path $incomingDir | Out-Null
  foreach ($entry in $changedEntries) {
    $stagedFile = Join-Path $incomingDir ("{0:d5}" -f $n++)
    [System.IO.File]::Copy($entry.Src, $stagedFile, $true)
    if ((Get-FileSha256 $stagedFile) -ne $releaseSha[$entry.Rel]) { throw "The staged copy of $($entry.Rel) is damaged. Nothing was changed." }
    $stagedByRel[$entry.Rel] = $stagedFile
  }

  $applyStarted = $true
  try {
    if (-not $skipRestart -and $aurumProcsToStop.Count -gt 0) {
      Write-UpdateLog "      Stopping $($aurumProcsToStop.Count) verified AURUM process(es)..."
      Stop-AurumProcesses $aurumProcsToStop
    }

    Write-UpdateLog "[5/7] Replacing approved canonical files ($changedCount changed of $($candidateList.Count))..."
    $selfFull = if ($env:AURUM_UPDATER_BAT) { [System.IO.Path]::GetFullPath($env:AURUM_UPDATER_BAT) } else { '' }
    foreach ($entry in $changedEntries) {
      Install-FileAtomically $stagedByRel[$entry.Rel] (Join-Path $targetRoot ($entry.Rel -replace '/', '\'))
    }
    $wrong = @(Get-WrongFiles $targetRoot $releaseSha)
    if ($wrong.Count -gt 0) { throw "Partial installation: $($wrong.Count) file(s) are not from release $newBuildId ($(($wrong | Select-Object -First 3) -join ', '))" }
    Write-UpdateLog "      All $($releaseSha.Count) installed files match release $newBuildId (SHA-256)."

    # Verify local-only files + server\data were preserved byte-for-byte
    foreach ($kv in $preservedBefore.GetEnumerator()) {
      $pFull = Join-Path $targetRoot ($kv.Key -replace '/', '\')
      if ((Get-FileSha256 $pFull) -ne $kv.Value) {
        throw "Safety check failed: preserved local file $($kv.Key) changed unexpectedly."
      }
    }

    $installedUpdater = Join-Path $targetRoot 'UPDATE_LOCAL_APP.bat'
    if (-not (Test-Path -LiteralPath $installedUpdater -PathType Leaf) -and $selfFull -and (Test-Path -LiteralPath $selfFull -PathType Leaf)) {
      [System.IO.File]::Copy($selfFull, $installedUpdater, $true)
    }

    try {
      $desk = [Environment]::GetFolderPath('Desktop')
      if ($desk -and (Test-Path -LiteralPath $desk -PathType Container)) {
        $wsh = New-Object -ComObject WScript.Shell
        $lnk = $wsh.CreateShortcut((Join-Path $desk 'Fredrick TRADING - Update Local App.lnk'))
        $lnk.TargetPath = $installedUpdater
        $lnk.WorkingDirectory = $targetRoot
        $lnk.Save()
      }
    } catch {}

    if (-not $skipRestart) {
      Write-UpdateLog "[6/7] Restarting local service ($launchMode) for http://127.0.0.1:8788/app..."
      $restartNonce = New-RestartMarker $targetRoot $newBuildId
      $restartedAt = Get-Date
      Start-AurumServices $targetRoot $launchMode

      Write-UpdateLog "[7/7] Verifying live http://127.0.0.1:8788/build.json, the page, the running programs and the local API against Build ID $newBuildId (up to $verifySeconds s)..."
      $live = Wait-LiveRelease $targetRoot $newBuildId $launchMode $restartNonce $restartedAt
      $wrong = @(Get-WrongFiles $targetRoot $releaseSha)
      if ($wrong.Count -gt 0) { throw "Live verification failed: $($wrong.Count) installed file(s) were changed by another program during this update ($(($wrong | Select-Object -First 3) -join ', '))." }
      $liveId = $live.LiveId
      $liveGit = $live.LiveGit

      # What is installed now, for the automatic updater. Without a commit in the archive the old note would be wrong.
      $receipt = Join-Path $logsDir 'auto-update-receipt.json'
      if ($releaseCommit) {
        [System.IO.File]::WriteAllText($receipt, (([ordered]@{ sha = $releaseCommit; uiBuild = $newBuildId; appliedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } | ConvertTo-Json -Compress) + "`n"))
      } elseif (Test-Path -LiteralPath $receipt -PathType Leaf) { Remove-Item -LiteralPath $receipt -Force }
      Open-AurumLocalAppTab

      $apiStatus = if ($launchMode -eq 'bridge') { "healthy, Build ID $liveId" } else { 'not applicable (Wrangler dashboard mode)' }

      Write-UpdateLog ""
      Write-UpdateLog "============================================================"
      Write-UpdateLog " [OK] http://127.0.0.1:8788/app IS NOW UP TO DATE"
      Write-UpdateLog " Folder updated:    $targetRoot"
      Write-UpdateLog " Previous Build ID: $oldBuildId"
      Write-UpdateLog " Live Build ID:     $liveId (git: $liveGit)"
      Write-UpdateLog " Local API (4100):  $apiStatus"
      Write-UpdateLog " Backup saved at:   $backupDir"
      Write-UpdateLog " Update log:        $logFile"
      Write-UpdateLog " Preserved intact:  bridge_token.txt, terminal_path.txt, server\data, MT5"
      Write-UpdateLog "============================================================"
    } else {
      Write-UpdateLog "[6/7] Skipped service restart (--no-restart)."
      if (@(Get-ListeningPids 8788).Count -gt 0 -or @(Get-ListeningPids 4100).Count -gt 0) { Write-UpdateLog "      The running programs are still the previous release. Close them and start START_ALL_LOCAL.bat to use $newBuildId." }
      Write-UpdateLog "[7/7] Verified on-disk Build ID $newBuildId (backup at $backupDir)."
    }
  } catch {
    $errMsg = $_.Exception.Message
    Write-UpdateLog "[ERROR] Update failed: $errMsg"
    Write-UpdateLog "[ROLLBACK] Automatically restoring previous version ($oldBuildId) from $backupDir..."
    $stopError = ''
    if (-not $skipRestart) {
      # The failed release may be running already. It is stopped first, or it would go on running over the old files.
      Stop-Launcher
      try { Stop-AurumProcesses (Get-VerifiedAurumProcesses $targetRoot) } catch { $stopError = $_.Exception.Message; Write-UpdateLog "[ROLLBACK] $stopError" }
    }
    $restoredId = Restore-AurumBackup $targetRoot $backupDir
    foreach ($kv in $preservedBefore.GetEnumerator()) {
      $pFull = Join-Path $targetRoot ($kv.Key -replace '/', '\')
      if ((Get-FileSha256 $pFull) -ne $kv.Value) {
        throw "Rollback safety check failed on preserved file $($kv.Key)"
      }
    }
    if ((Get-DiskBuildId $targetRoot) -cne $restoredId -and $restoredId -notmatch '^none') { throw "Rollback safety check failed: Build ID on disk is '$(Get-DiskBuildId $targetRoot)', expected '$restoredId'" }
    Write-UpdateLog "[ROLLBACK] Files of Build ID $restoredId are back and match the backup. Preserved files verified intact."
    if (-not $skipRestart) {
      $rollbackError = $stopError
      if (-not $rollbackError) {
        Write-UpdateLog "[ROLLBACK] Restarting restored local service ($restoredId) and checking it..."
        try {
          $restartNonce = New-RestartMarker $targetRoot $restoredId
          $restartedAt = Get-Date
          Start-AurumServices $targetRoot $launchMode
          $null = Wait-LiveRelease $targetRoot $restoredId $launchMode $restartNonce $restartedAt
        } catch { $rollbackError = $_.Exception.Message }
      }
      if ($rollbackError) {
        Write-UpdateLog "[ROLLBACK NEEDS ATTENTION] The previous files ($restoredId) are back, but the running service is not confirmed: $rollbackError"
        Write-UpdateLog "                           Close the Fredrick TRADING windows and start START_ALL_LOCAL.bat."
        throw "Update failed ($errMsg). The files were rolled back to $restoredId, but the service still needs a restart: $rollbackError"
      }
    }
    Write-UpdateLog "[ROLLBACK COMPLETE] Restored previous Build ID: $restoredId$(if (-not $skipRestart) { '; the service runs it and is healthy' })."
    throw "Update failed and was automatically rolled back to $restoredId ($errMsg)"
  }
} catch {
  # The reason always reaches the window and the log, also when the update is refused before anything starts.
  Write-UpdateLog "[STOPPED] $($_.Exception.Message)"
  if (-not $applyStarted) { Write-UpdateLog '          Nothing was changed: no file was replaced and no program was stopped.' }
  exit 1
} finally {
  foreach ($work in @($tempDir, $incomingDir)) {
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if ($lockPath) { Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue }
}
