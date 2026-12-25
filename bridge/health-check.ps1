<#
.SYNOPSIS
  Shelricktech SNIPER MT5 gateway - health check.
.DESCRIPTION
  Read-only checks, no credentials read or printed:
    1. Bridge app server ready on http://127.0.0.1:8788/ready
    2. Served build identity from http://127.0.0.1:8788/build.json
    3. Local API health on http://127.0.0.1:4100/api/health
    4. MT5 terminal process present (informational only)
    5. Installation token file exists (existence only; contents never read)

  Exit code 0 when the bridge is ready, 1 otherwise.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\bridge\health-check.ps1
#>
$ErrorActionPreference = 'Continue'
$failures = 0

function Check($label, $ok, $detail) {
  if ($ok) { Write-Host "[PASS] $label - $detail" }
  else { Write-Host "[FAIL] $label - $detail"; $script:failures++ }
}

# 1) Bridge ready
$ready = $false; $readyDetail = 'no response'
try {
  $r = Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8788/ready' -TimeoutSec 5
  $ready = ($r.StatusCode -eq 200 -and $r.Content -match 'AURUM local app bridge ready')
  $readyDetail = "HTTP $($r.StatusCode)"
} catch { $readyDetail = $_.Exception.Message }
Check 'Bridge app (8788 /ready)' $ready $readyDetail

# 2) Served build identity
$buildOk = $false; $buildDetail = 'no response'
try {
  $b = Invoke-RestMethod 'http://127.0.0.1:8788/build.json' -TimeoutSec 5
  if ($b.id) { $buildOk = $true; $buildDetail = "build $($b.id)" } else { $buildDetail = 'build.json without id' }
} catch { $buildDetail = $_.Exception.Message }
Check 'Served build (8788 /build.json)' $buildOk $buildDetail

# 3) Local API health (loopback only; a non-network HTTP answer still proves the API process responded)
$apiOk = $false; $apiDetail = 'no response'
try {
  $h = Invoke-RestMethod 'http://127.0.0.1:4100/api/health' -TimeoutSec 5
  $apiOk = ($h.ok -eq $true); $apiDetail = "ok=$($h.ok) runtime=$($h.runtime)"
} catch { $apiDetail = $_.Exception.Message }
Check 'Local API (4100 /api/health)' $apiOk $apiDetail

# 4) MT5 terminal process (informational: presence only, never stopped or signalled)
$terminal = Get-Process -Name 'terminal64' -ErrorAction SilentlyContinue
if ($terminal) {
  Write-Host "[INFO] MT5 terminal process present (PID $($terminal.Id -join ', ')) - sign-in state is verified inside the app, not here."
} else {
  Write-Host '[INFO] No terminal64 process seen - start MT5 and sign in to the Exness account before trading.'
}

# 5) Token file existence (contents are never read or printed)
$tokenPath = Join-Path $PSScriptRoot 'bridge_token.txt'
Check 'Bridge token file exists' (Test-Path -LiteralPath $tokenPath) $tokenPath

if ($failures -gt 0) {
  Write-Host "[gateway] $failures check(s) failed. Start the gateway with bridge\start-gateway.ps1, then fill the app's MT5 connection panel."
  exit 1
}
Write-Host '[gateway] All checks passed. Open http://127.0.0.1:8788/app and verify the account banner in Sniper Entry.'
exit 0
