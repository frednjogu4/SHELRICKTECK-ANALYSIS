# Shared, fail-closed filtering for Windows startup transcripts. Never print a raw child line.
function Protect-StartupLogDirectory([string]$Directory) {
  try {
    if (!(Test-Path -LiteralPath $Directory)) { New-Item -ItemType Directory -Force -Path $Directory -ErrorAction Stop | Out-Null }
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if (!$sid -or $env:OS -ne 'Windows_NT') { throw 'Windows owner unavailable' }
    & icacls.exe $Directory /inheritance:r /grant:r ("*${sid}:(OI)(CI)F") *> $null; if ($LASTEXITCODE -ne 0) { throw 'ACL failed' }
  } catch { throw 'Startup log directory could not be protected.' }
}

function Protect-StartupLogFile([string]$Path) {
  if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'Startup log file was not created.' }
  try {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if (!$sid -or $env:OS -ne 'Windows_NT') { throw 'Windows owner unavailable' }
    & icacls.exe $Path /inheritance:r /grant:r ("*${sid}:F") *> $null; if ($LASTEXITCODE -ne 0) { throw 'ACL failed' }
  } catch { throw 'Startup log file could not be protected.' }
}

function Clear-OldStartupLogs([string]$Directory) {
  if (!(Test-Path -LiteralPath $Directory)) { return }
  $cutoff = (Get-Date).AddDays(-7)
  $files = @(Get-ChildItem -LiteralPath $Directory -Filter 'local-startup-*.log' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  for ($i = 0; $i -lt $files.Count; $i++) {
    if ($i -ge 20 -or $files[$i].LastWriteTime -lt $cutoff) { Remove-Item -LiteralPath $files[$i].FullName -Force -ErrorAction SilentlyContinue }
  }
}

function Get-SafeStartupLine([object]$Value) {
  if ($null -eq $Value) { return '' }
  $text = [string]$Value
  foreach ($item in (Get-ChildItem Env: -ErrorAction SilentlyContinue)) {
    if ($item.Name -match '(?i)(password|token|secret|api[_-]?key|authorization|credential|diag[_-]?key|account[_-]?sid|(?:from|recipient|phone)[_-]?number)' -and $item.Value.Length -ge 4) { $text = $text.Replace($item.Value, '[REDACTED]') }
  }
  $tokenFile = if ($env:AURUM_BRIDGE_TOKEN_FILE) { $env:AURUM_BRIDGE_TOKEN_FILE } else { Join-Path $PSScriptRoot 'bridge_token.txt' }
  if (Test-Path -LiteralPath $tokenFile -PathType Leaf) {
    try { $token = [string](Get-Content -LiteralPath $tokenFile -TotalCount 1 -ErrorAction Stop); if ($token.Length -ge 4) { $text = $text.Replace($token.Trim(), '[REDACTED]') } } catch { }
  }
  if ($text -match '(?i)Traceback \(most recent call last\)|File ["''][^"'']+["''], line \d+|\bat\s+[^\r\n]+:\d+:\d+|(?:node:)?internal/[^\s]+|^\s*At (?:line|[A-Z]:\\|/)|CategoryInfo\s*:') { return '[EXCEPTION_SUPPRESSED]' }
  $text = $text -replace '(?i)-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*', '[REDACTED]'
  $text = $text -replace '(?i)\b(?:pat_[A-Za-z0-9_-]+|sk-[A-Za-z0-9_-]+|sk_(?:live|test)_[A-Za-z0-9_]+|pplx-[A-Za-z0-9_-]+|cfat_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+|xox[baprs]-[A-Za-z0-9-]+|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AC[a-f0-9]{32}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|Bearer\s+[^\s,;]+|Basic\s+[A-Za-z0-9+/=]+)', '[REDACTED]'
  $text = $text -replace '(?i)(\b(?:[A-Za-z0-9_]*?(?:password|passwd|passphrase|token|secret|api[_-]?key|authorization|cookie|session[_-]?id)|(?:AURUM|DERIV|OPENAI|ANTHROPIC|PERPLEXITY|TWILIO|FIRECRAWL|WA)_[A-Z0-9_]+)\b["'']?\s*[:=]\s*)(?:"[^"]*"|''[^'']*''|[^\s,;}&]+)', '$1[REDACTED]'
  $text = $text -replace '(?i)(\b(?:account(?:[ _-]?(?:number|id|no))?|login(?:[ _-]?(?:id|number))?)\b["'']?\s*[:=#]?\s*)((?:CR|VRTC|MF|MLT|VRW|ROT)?[0-9]{4,20})(?![A-Za-z0-9])', { param($m) $m.Groups[1].Value + '••••' + $m.Groups[2].Value.Substring([Math]::Max(0,$m.Groups[2].Value.Length-4)) }
  $text = $text -replace '(?i)\b(?:CR|VRTC|MF|MLT|VRW|ROT)[0-9]{5,20}\b', { param($m) '••••' + $m.Value.Substring([Math]::Max(0,$m.Value.Length-4)) }
  $text = $text -replace '(?i)(?<![A-Za-z0-9_-])(?<!pid )(?<!pid:)(?<!pid=)\d{6,20}(?![A-Za-z0-9_-])', { param($m) '••••' + $m.Value.Substring([Math]::Max(0,$m.Value.Length-4)) }
  $text = $text -replace '(?i)(https?://)[^/\s:@]+:[^@\s/]+@', '$1[REDACTED]@'
  $text = $text -replace '(?i)(https?://[^\s?&#]+)[?#][^\s"'']+', '$1[REDACTED]'
  $text = $text -replace '(?i)(?:[A-Z]:\\|\\\\[^\\\s]+\\[^\\\s]+|/(?:home|Users|var|tmp|private|workspace)/)[^\s,;"'']+', '[PATH]'
  $text = $text -replace '[\x00-\x08\x0b-\x1f\x7f]', ' '
  if ($text.Length -gt 4096) { $text = $text.Substring(0,4096) }
  return $text
}

function Clear-StartupTranscriptHeaders([string]$Path) {
  if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { return }
  $lines = @(Get-Content -LiteralPath $Path -ErrorAction Stop)
  $clean = @($lines | ForEach-Object {
    $line = [string]$_
    if ($line -match '^\s*(?:Username|RunAs User|Machine|Host Application|Process ID|PSVersion|SerializationVersion|CLRVersion|WSManStackVersion|PSCompatibleVersions|PSRemotingProtocolVersion|BuildVersion)\s*:') { return }
    if ($line -match '^\s*(?:PowerShell transcript start|Windows PowerShell transcript start|PowerShell transcript end|Windows PowerShell transcript end)') { return '[startup transcript]' }
    Get-SafeStartupLine $line
  })
  try { [System.IO.File]::WriteAllLines($Path, $clean, [System.Text.UTF8Encoding]::new($false)); Protect-StartupLogFile $Path }
  catch { Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue; throw 'Startup transcript cleanup failed; log removed.' }
}
