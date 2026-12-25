<#
.SYNOPSIS
  Shelricktech SNIPER MT5 gateway - stop.
.DESCRIPTION
  Stops ONLY this application's own processes listening on ports
  8788/8787/4100 whose command line is this package's bridge
  (mt5_bridge.py) or local API (server\server.js).

  It never stops the MetaTrader 5 terminal, never closes positions or
  orders, and never resets the emergency STOP. Open broker positions keep
  their broker-side SL/TP exactly as they are.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\bridge\stop-gateway.ps1
#>
$ErrorActionPreference = 'Continue'

$ports = @(8788, 8787, 4100)
$pattern = 'mt5_bridge\.py|server[\\/]server\.js'
$stopped = @()
$skipped = @()

foreach ($port in $ports) {
  $listeners = @()
  try { $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop) } catch { $listeners = @() }
  foreach ($pidValue in ($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
    if ($pidValue -le 0) { continue }
    $proc = $null
    try { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $pidValue) -ErrorAction Stop } catch { $proc = $null }
    if ($proc -and $proc.CommandLine -match $pattern) {
      try {
        Stop-Process -Id $pidValue -Force -ErrorAction Stop
        $stopped += "PID $pidValue (port $port)"
      } catch {
        $skipped += "PID $pidValue (port $port): $($_.Exception.Message)"
      }
    } elseif ($proc) {
      $skipped += "PID $pidValue (port $port): not this application, left running"
    }
  }
}

if ($stopped.Count -gt 0) {
  Write-Host '[gateway] Stopped:'
  $stopped | ForEach-Object { Write-Host "  $_" }
} else {
  Write-Host '[gateway] No running gateway processes found on ports 8788/8787/4100.'
}
$skipped | ForEach-Object { Write-Host "[gateway] Skipped: $_" }
Write-Host '[gateway] The MT5 terminal was not touched. Open positions keep their broker SL/TP.'
exit 0
