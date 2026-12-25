<#
.SYNOPSIS
  Shelricktech SNIPER MT5 gateway - Windows installation check + setup.
.DESCRIPTION
  Verifies the prerequisites, then runs the proven bridge setup
  (bridge\SETUP_AND_RUN.bat): Python requirements (official MetaTrader5
  package), the per-installation bridge token, the MT5 terminal path prompt,
  and the desktop + Windows sign-in Startup shortcuts.

  It never asks for or stores MT5 credentials: the bridge uses the MT5
  terminal's own signed-in session, and only an identity-verified account
  snapshot can enable order actions. The app's existing account policy
  applies (verified DEMO first; REAL only with per-order confirmation and,
  for automatic REAL, its own typed phrase). Nothing here enables live
  trading by itself, and nothing is exposed beyond this PC (loopback only).

  Safe to re-run: setup reuses the existing token and shortcuts.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\bridge\install.ps1
#>
$ErrorActionPreference = 'Continue'
$bridgeDir = $PSScriptRoot
$root = Split-Path -Parent $bridgeDir

Write-Host '[gateway] Shelricktech MT5 gateway installation'
Write-Host "[gateway] Install folder: $root"

# --- Prerequisite checks (warnings only; SETUP_AND_RUN.bat does the real work) ---
$python = $null
foreach ($cmd in @('py', 'python')) {
  $found = Get-Command $cmd -ErrorAction SilentlyContinue
  if ($found) { $python = $found.Source; break }
}
if ($python) {
  $ver = & $python --version 2>&1
  Write-Host "[gateway] Python: $ver ($python)"
  if ($ver -match 'Python 3\.(9|10)\.') {
    Write-Host '[gateway] WARNING: Python 3.11 or newer is recommended for the current MetaTrader5 package.'
  }
} else {
  Write-Host '[gateway] WARNING: Python was not found on PATH. SETUP_AND_RUN.bat will look for the bundled runtime; install Python 3.11+ if it fails.'
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  Write-Host "[gateway] Node: $(& $node.Source --version) ($($node.Source))"
} else {
  Write-Host '[gateway] WARNING: Node.js was not found on PATH (needed by the local API on port 4100). Install Node 18+ or use the full local package.'
}

$terminal = $null
foreach ($candidate in @(
  (Join-Path $env:ProgramFiles 'MetaTrader 5\terminal64.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'MetaTrader 5\terminal64.exe')
)) {
  if ($candidate -and (Test-Path -LiteralPath $candidate)) { $terminal = $candidate; break }
}
if ($terminal) {
  Write-Host "[gateway] MT5 terminal: $terminal"
} else {
  Write-Host '[gateway] NOTE: terminal64.exe was not found in the default folders; setup will ask for its path.'
}

if (-not (Test-Path -LiteralPath (Join-Path $bridgeDir 'mt5_bridge.py'))) {
  Write-Error 'bridge\mt5_bridge.py is missing. Extract the complete local package first.'
  exit 1
}
if (-not (Test-Path -LiteralPath (Join-Path $bridgeDir 'SETUP_AND_RUN.bat'))) {
  Write-Error 'bridge\SETUP_AND_RUN.bat is missing. Extract the complete local package first.'
  exit 1
}

Write-Host '[gateway] Running bridge setup (requirements, token, shortcuts, first start)...'
& (Join-Path $bridgeDir 'SETUP_AND_RUN.bat')
$rc = $LASTEXITCODE
if ($null -eq $rc) { $rc = 0 }
Write-Host "[gateway] Setup finished with exit code $rc."
Write-Host '[gateway] Next: open http://127.0.0.1:8788/app, sign in to MT5 with the Exness DEMO account in the terminal, then verify the DEMO MODE ACTIVE banner in Sniper Entry.'
exit $rc
