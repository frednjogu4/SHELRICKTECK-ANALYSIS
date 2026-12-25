<#
.SYNOPSIS
  Shelricktech SNIPER MT5 gateway - start.
.DESCRIPTION
  Thin wrapper over bridge\AUTO_START.bat, the proven start path:
  verified automatic-update launch check first, then MT5 (only if closed),
  the local API (127.0.0.1:4100), the MT5 bridge (127.0.0.1:8788), and the
  app page. Reuses an already-healthy bridge whose live build matches this
  folder. Loopback only; no credential is requested or stored here.

  Before starting, sign in to the Exness DEMO account inside the MT5
  terminal itself. A terminal connection alone is not enough: the app
  verifies the account identity (demo/real, login, server) from an
  identity-verified snapshot before any order action is enabled.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\bridge\start-gateway.ps1
#>
$ErrorActionPreference = 'Continue'

$autoStart = Join-Path $PSScriptRoot 'AUTO_START.bat'
if (-not (Test-Path -LiteralPath $autoStart)) {
  Write-Error "AUTO_START.bat is missing next to this script ($PSScriptRoot). Extract the complete local package first."
  exit 1
}

Write-Host '[gateway] Starting via AUTO_START.bat (update check, MT5 if closed, API, bridge, app)...'
& $autoStart
$rc = $LASTEXITCODE
if ($null -eq $rc) { $rc = 0 }
if ($rc -ne 0) {
  Write-Host '[gateway] Start did not complete. Run bridge\health-check.ps1 to see which part is missing.'
}
exit $rc
