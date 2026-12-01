# Windows owner-only startup. No terminal settings changes; REAL stays read-only.
# -Configure creates missing encrypted provider/signing secrets; never overwrites.
param([switch]$Configure)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows current-user DPAPI is required.' }
$root = Split-Path -Parent $PSScriptRoot
$privateDir = Join-Path $env:LOCALAPPDATA 'AURUM\private'
$providerFile = Join-Path $privateDir 'trading-economics.clixml'
$signingFile = Join-Path $privateDir 'news-signing.clixml'
function Reveal([Security.SecureString]$secret) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
if ($Configure) {
  New-Item -ItemType Directory -Force -Path $privateDir | Out-Null
  if (!(Test-Path -LiteralPath $providerFile)) {
    $provider = Read-Host 'Entitled Trading Economics calendar API key (private, hidden)' -AsSecureString
    if ($provider.Length -lt 1) { throw 'Provider key is required; no file written.' }
    $provider | Export-Clixml -LiteralPath $providerFile
  }
  if (!(Test-Path -LiteralPath $signingFile)) {
    $bytes = New-Object byte[] 48
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $signing = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    $signing | Export-Clixml -LiteralPath $signingFile
    [Array]::Clear($bytes,0,$bytes.Length)
  }
  Write-Host 'Missing secrets configured with Windows current-user DPAPI. Existing files were not overwritten.'
}
if (!(Test-Path -LiteralPath $providerFile) -or !(Test-Path -LiteralPath $signingFile)) {
  throw 'Private configuration absent. Run this script once with -Configure; never paste keys in chat.'
}
$names = @('TRADING_ECONOMICS_API_KEY','AURUM_NEWS_SIGNING_KEY','AURUM_MT5_ROUND_TRIP_FEE_PER_LOT')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
try {
  $env:TRADING_ECONOMICS_API_KEY = Reveal (Import-Clixml -LiteralPath $providerFile)
  $env:AURUM_NEWS_SIGNING_KEY = Reveal (Import-Clixml -LiteralPath $signingFile)
  if ($env:AURUM_NEWS_SIGNING_KEY.Length -lt 32) { throw 'Encrypted signing key invalid.' }
  if (!$env:AURUM_MT5_ROUND_TRIP_FEE_PER_LOT) {
    $fee = Read-Host 'Verified USD round-trip commission/fees per lot for this account (0 ONLY if verified free)'
    $value = 0.0
    if (![double]::TryParse($fee,[Globalization.NumberStyles]::Float,[Globalization.CultureInfo]::InvariantCulture,[ref]$value) -or [double]::IsNaN($value) -or [double]::IsInfinity($value) -or $value -lt 0) { throw 'Verified nonnegative fee required.' }
    $env:AURUM_MT5_ROUND_TRIP_FEE_PER_LOT = $fee
  }
  Write-Host 'Start only after stopping old local API/bridge windows; an existing API will NOT be reconfigured.'
  Write-Host 'No orders start here. Authenticate DEMO in the local app; review and confirm each entry.'
  Push-Location $root
  try { & $env:ComSpec /c 'call START_ALL_LOCAL.bat' } finally { Pop-Location }
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
}
