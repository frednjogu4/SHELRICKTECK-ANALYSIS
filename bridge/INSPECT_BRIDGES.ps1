# READ-ONLY inspection of AURUM bridge processes, port ownership and installation folders.
# Owner report 25 Dec 2026: LIVE MT5 Connect returned IDENTITY_BOUND while the identity inspection looked identical.
#
# This script NEVER stops, starts or restarts a process, never logs MetaTrader 5 in or out, never clears
# a binding, never sends credentials and never writes a file. It prints masked labels only: folder names
# and short hashes, never full paths, account numbers, passwords or bridge tokens.
# The installation label is the same 12-character hash the app shows as "installation" in the
# Inspect bound identity panel, so you can tell which folder's bridge answered.
$ErrorActionPreference = 'SilentlyContinue'

function Get-PathLabel([string]$path) {
  if (-not $path) { return 'unknown' }
  $norm = [System.IO.Path]::GetFullPath($path).TrimEnd('\').Replace('/', '\').ToLowerInvariant()
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes('aurum-path|' + $norm))
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0, 12)
}
function Get-InstallName([string]$bridgeDir) {
  if (-not $bridgeDir) { return 'unknown' }
  $parent = Split-Path -Parent $bridgeDir
  return (Split-Path -Leaf $parent)
}
function Get-ScriptDir([string]$commandLine) {
  if ($commandLine -match '"([^"]*?(mt5_bridge|auto_bridge)\.py)"') { return (Split-Path -Parent $Matches[1]) }
  if ($commandLine -match '(\S*?(mt5_bridge|auto_bridge)\.py)') { return (Split-Path -Parent $Matches[1]) }
  return $null
}

Write-Host ''
Write-Host '=== AURUM bridge inspection (read-only: nothing is stopped, started, restarted or logged in) ===' -ForegroundColor Cyan
Write-Host ''

# 1. Every bridge-like process, listening or not.
$procs = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'mt5_bridge\.py|auto_bridge\.py|server[\\/]server\.js' })
Write-Host ('[1] Bridge-like processes running: ' + $procs.Count)
foreach ($p in $procs) {
  $kind = if ($p.CommandLine -match 'mt5_bridge\.py') { 'mt5_bridge.py (Connect / identity)' } elseif ($p.CommandLine -match 'auto_bridge\.py') { 'auto_bridge.py (Flask automation, never answers Connect)' } else { 'server.js (local API)' }
  $dir = Get-ScriptDir $p.CommandLine
  $started = try { $p.CreationDate.ToString('yyyy-MM-dd HH:mm:ss') } catch { 'unknown' }
  Write-Host ('    PID {0,-7} {1}  started {2}  folder "{3}"  installation {4}' -f $p.ProcessId, $kind, $started, (Get-InstallName $dir), (Get-PathLabel $dir))
}
$mt5Bridges = @($procs | Where-Object { $_.CommandLine -match 'mt5_bridge\.py' })
if ($mt5Bridges.Count -gt 1) { Write-Host '    WARNING: more than one mt5_bridge.py is running. Connect and the inspection can reach different bridges with different bindings.' -ForegroundColor Yellow }

# 2. Who owns each port.
Write-Host ''
Write-Host '[2] Port ownership'
$owners = @{}
foreach ($port in @(8788, 8787, 4100)) {
  $listen = @(Get-NetTCPConnection -LocalPort $port -State Listen)
  if (-not $listen.Count) { Write-Host ('    {0}: nobody listening' -f $port); continue }
  foreach ($c in $listen) {
    $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $c.OwningProcess)
    $what = if ($p.CommandLine -match 'mt5_bridge\.py') { 'mt5_bridge.py' } elseif ($p.CommandLine -match 'auto_bridge\.py') { 'auto_bridge.py' } elseif ($p.CommandLine -match 'server\.js') { 'server.js' } else { [string]$p.Name }
    $dir = Get-ScriptDir ([string]$p.CommandLine)
    $owners[$port] = $c.OwningProcess
    Write-Host ('    {0}: PID {1,-7} {2}  address {3}  installation {4}' -f $port, $c.OwningProcess, $what, $c.LocalAddress, (Get-PathLabel $dir))
  }
}
if ($owners.ContainsKey(8787) -and $owners.ContainsKey(8788)) {
  if ($owners[8787] -eq $owners[8788]) { Write-Host '    8787 and 8788 belong to the SAME process (expected).' -ForegroundColor Green }
  else { Write-Host '    8787 and 8788 belong to DIFFERENT processes: an old bridge holds one port. Connect and inspection may disagree.' -ForegroundColor Yellow }
}

# 3. What the 8788 bridge says about itself (public build facts only; no token is sent).
Write-Host ''
Write-Host '[3] Running bridge build (http://127.0.0.1:8788/build.json)'
try {
  $b = (Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8788/build.json' -Headers @{ 'Cache-Control' = 'no-cache' } -TimeoutSec 3).Content | ConvertFrom-Json
  Write-Host ('    page build {0}  running build {1}  bridge PID {2}  instance {3}  started {4}  restartRequired {5}' -f $b.id, $b.runningId, $b.pid, $b.instanceId, $b.startedAt, $b.restartRequired)
  if ($owners.ContainsKey(8788) -and $b.pid -and $owners[8788] -ne $b.pid) { Write-Host '    WARNING: build.json PID differs from the 8788 port owner.' -ForegroundColor Yellow }
  if ($b.restartRequired) { Write-Host '    STALE: this bridge was started from an older build than the files now on disk.' -ForegroundColor Yellow }
} catch { Write-Host '    not reachable (no bridge on 8788 or it is starting)' }

# 4. Installation folders on this PC (stale copies are a common cause of a second bridge).
Write-Host ''
Write-Host '[4] Installation folders containing bridge\mt5_bridge.py'
$roots = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('MyDocuments'), (Join-Path $env:USERPROFILE 'Downloads'),
  (Join-Path $env:USERPROFILE 'OneDrive\Desktop'), $env:LOCALAPPDATA, $env:USERPROFILE, 'C:\', 'D:\') | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
$found = @{}
foreach ($root in $roots) {
  Get-ChildItem -Path $root -Filter 'mt5_bridge.py' -Recurse -Depth 4 -File -ErrorAction SilentlyContinue |
    Where-Object { $_.DirectoryName -match '\\bridge$' -and $_.FullName -notmatch '\\(node_modules|\.git|Unselected files)\\' } |
    ForEach-Object { $found[$_.DirectoryName.ToLowerInvariant()] = $_ }
}
$running = @($mt5Bridges | ForEach-Object { (Get-PathLabel (Get-ScriptDir $_.CommandLine)) })
foreach ($f in $found.Values) {
  $dir = $f.DirectoryName
  $label = Get-PathLabel $dir
  $hit = Select-String -LiteralPath $f.FullName -Pattern '^BRIDGE_BUNDLE = "([^"]+)"' | Select-Object -First 1
  $bundle = if ($hit) { $hit.Matches[0].Groups[1].Value } else { 'unknown' }
  $build = try { (Get-Content -LiteralPath (Join-Path $dir 'pwa\build.json') -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { $null }
  $state = if ($running -contains $label) { 'RUNNING' } else { 'not running' }
  Write-Host ('    folder "{0}"  installation {1}  bundle {2}  build {3} ({4})  modified {5}  {6}' -f (Get-InstallName $dir), $label, $bundle, $build.id, $build.builtAt, $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm'), $state)
}
if ($found.Count -gt 1) { Write-Host '    More than one installation exists. Run only the newest one; start it with its own START_ALL_LOCAL.bat.' -ForegroundColor Yellow }

# 5. MetaTrader 5 terminals (several terminals can attach a bridge to the wrong account).
Write-Host ''
$terms = @(Get-CimInstance Win32_Process -Filter "Name='terminal64.exe'")
Write-Host ('[5] MetaTrader 5 terminals running: ' + $terms.Count)
foreach ($t in $terms) {
  if (-not $t.ExecutablePath) { Write-Host ('    PID {0,-7} folder unknown (run as the same Windows user as MT5)' -f $t.ProcessId); continue }
  $tdir = Split-Path -Parent $t.ExecutablePath
  Write-Host ('    PID {0,-7} folder "{1}"  terminal {2}' -f $t.ProcessId, (Split-Path -Leaf $tdir), (Get-PathLabel $tdir))
}
if ($terms.Count -gt 1) { Write-Host '    More than one terminal is open: the bridge attaches only to its configured terminal (terminal_path.txt).' -ForegroundColor Yellow }

Write-Host ''
Write-Host 'Compare the PID / installation above with the app: Sign-in > Inspect bound identity shows the bridge PID,' -ForegroundColor Cyan
Write-Host 'installation label and whether your last Connect reached the same process. Nothing was changed.' -ForegroundColor Cyan
Write-Host 'Share this output only after checking it: it contains no account numbers, passwords, tokens or full paths.'
