# Real run of the one-click updater on Windows: real files, real ports, real programs, synthetic settings.
# Nothing here is mocked except MetaTrader 5, which is stood in for by an idle program called terminal64.exe.
# Run by .github/workflows/windows-updater.yml. Not for a PC with the application installed: it uses ports 8788, 8787 and 4100.
param([string]$Repo = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$work = Join-Path $env:TEMP ('updater e2e (1) ' + [guid]::NewGuid().ToString('N').Substring(0, 6))   # a folder name with a space and brackets, like "Extract All"
$app = Join-Path $work 'installed app'
$env:AURUM_UPDATE_VERIFY_SECONDS = '150'
$script:failed = 0; $script:report = New-Object System.Collections.Generic.List[string]
New-Item -ItemType Directory -Force -Path $work | Out-Null

$clock = [Diagnostics.Stopwatch]::StartNew()
function Say($t) { if ($t -match '^==') { $t += " [" + [int]$clock.Elapsed.TotalSeconds + " s]" }; Write-Host $t; $script:report.Add($t) }
function Check([string]$what, $ok, $detail = '') { if ($ok) { Say "  ok    $what" } else { $script:failed++; Say "  FAIL  $what $detail" } }
function Native([scriptblock]$b) { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { & $b 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $old } }
function New-Release([string]$ref, [string]$label, [string]$fault) {
  $dir = Join-Path $work "src-$label"
  Native { git -c core.autocrlf=false clone -q --no-hardlinks $Repo $dir } | Out-Null
  Native { git -C $dir config core.autocrlf false; git -C $dir checkout -q $ref } | Out-Null
  $id = (Get-Content (Join-Path $dir 'bridge\pwa\build.json') -Raw | ConvertFrom-Json).id
  if ($label -notmatch '^plain') {
    $id = Native { node (Join-Path $PSScriptRoot 'make-release.mjs') $dir $label $fault } | Select-Object -Last 1
    Native { git -C $dir add -u -f; git -C $dir -c user.name=test -c user.email=test@example.invalid commit -qm $label } | Out-Null
  }
  $zip = Join-Path $work "$label.zip"
  Native { git -C $dir archive --format=zip --prefix=release/ -o $zip HEAD } | Out-Null
  return [PSCustomObject]@{ Id = $id; Zip = $zip; Commit = (Native { git -C $dir rev-parse HEAD } | Select-Object -Last 1) }
}
function Update($release, [string]$bat = (Join-Path $app 'UPDATE_LOCAL_APP.bat'), [string]$more = '') {
  if ($clock.Elapsed.TotalMinutes -gt 32) { throw 'out of time' }
  $env:AURUM_UPDATE_ZIP_URL = $release.Zip
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $file = Join-Path $work ('update-' + [guid]::NewGuid().ToString('N') + '.txt')
  $p = Start-Process $env:ComSpec -ArgumentList "/c `"`"$bat`" --no-pause $more`"" -PassThru -NoNewWindow -RedirectStandardOutput $file
  $null = $p.Handle
  $done = $p.WaitForExit(480000)
  if (-not $done) { Native { taskkill /PID $p.Id /T /F } | Out-Null; Start-Sleep 2 }
  $text = Get-Content -LiteralPath $file -Raw
  if (-not $done) { $text += "`nTEST: the updater did not finish within 8 minutes" }
  $code = if ($done) { $p.ExitCode } else { -1 }
  return [PSCustomObject]@{ Code = $code; Text = $text; Seconds = [int]$sw.Elapsed.TotalSeconds }
}
# The automatic updater writes every step here. The running application may only look for an update and note that one is
# available (UPDATE_AVAILABLE, DOWNLOAD_FAILED, PACKAGE_REJECTED before an install); any attempt to install starts with INSTALL_STARTED.
function Second-Installs { Get-Content -LiteralPath (Join-Path $app 'updates\history.jsonl') -ErrorAction SilentlyContinue | Where-Object { $_ -match '"event":"(INSTALL|ROLL)' } }
function Last-Log { Get-Content -LiteralPath (Get-ChildItem (Join-Path $app 'logs') -Filter 'local-update-*.log' | Sort-Object LastWriteTime | Select-Object -Last 1).FullName -Raw }
function Json([string]$url) { try { $r = Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 5; return ($r.Content | ConvertFrom-Json) } catch { return $null } }
function Owner([int]$port) { [int](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess) }
# Not -Wait: that would also wait for the bridge the file starts.
function Start-App {
  $p = Start-Process (Join-Path $app 'bridge\AUTO_START.bat') -WorkingDirectory (Join-Path $app 'bridge') -PassThru -WindowStyle Normal
  $null = $p.Handle
  if ($p.WaitForExit(120000)) { return $p.ExitCode } else { Stop-Process -Id $p.Id -Force; return -1 }
}
function Stop-App { foreach ($p in 8788, 8787, 4100) { $o = Owner $p; if ($o) { Stop-Process -Id $o -Force -ErrorAction SilentlyContinue } }; Start-Sleep 2 }
function Hash([string]$p) { (Get-FileHash -LiteralPath (Join-Path $app $p) -Algorithm SHA256).Hash }
function Set-Bystanders {
  $fake = Join-Path $work 'terminal64.exe'; Copy-Item "$env:SystemRoot\System32\PING.EXE" $fake
  $script:bystanders = @(
    (Start-Process $fake -ArgumentList '-n', '100000', '127.0.0.1' -PassThru -WindowStyle Hidden),
    (Start-Process node -ArgumentList '-e', '"require(''http'').createServer((q,r)=>r.end(''other'')).listen(5999,''127.0.0.1'')"' -PassThru -WindowStyle Hidden),
    (Start-Process python -ArgumentList '-m', 'http.server', '5998', '--bind', '127.0.0.1' -PassThru -WindowStyle Hidden))
}
$private = @{ 'bridge\bridge_token.txt' = 'synthetic-e2e-token-000000'; '.env.local' = 'KEEP=1'; 'server\data\e2e-journal.json' = '{"keep":true}'; 'bridge\owner_risk_limits.jsonl' = '{"keep":true}' }
# The restarted application looks for updates by itself one minute after it starts and then holds the same lock for a moment.
# That is allowed only for that program, while it runs, and only until it is done. A lock left by this updater is a failure.
function Check-Lock {
  $lock = Join-Path $app 'logs\auto-update.lock'
  # The application's background check keeps its lock file open for writing, so it must be opened in shared mode to be read.
  $text = ''; $why = ''
  try {
    $fs = New-Object IO.FileStream($lock, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
    try { $text = (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
  } catch { $why = $_.Exception.GetBaseException().Message }
  if (-not $text) { Check 'no lock left behind' (-not (Test-Path -LiteralPath $lock)) "unreadable: $why"; return }
  $holder = if ($text -match '"pid":\s*(\d+)') { Get-CimInstance Win32_Process -Filter "ProcessId=$($Matches[1])" }
  $own = $holder -and $holder.CommandLine -match 'auto-local-update\.mjs'
  for ($i = 0; $i -lt 90 -and (Test-Path -LiteralPath $lock); $i++) { Start-Sleep 1 }
  $gone = -not (Test-Path -LiteralPath $lock)
  if ($own -or -not $gone) { Check "the lock belongs to the application's own background check, which released it" ($own -and $gone) "lock=$text holder=$($holder.CommandLine)" }
  else { Check 'the lock was released while it was being examined, by a program that had already ended' ($gone -and -not $holder) "lock=$text holder=$($holder.CommandLine)" }
}
function Check-Untouched {
  foreach ($k in $private.Keys) { Check "kept: $k" ((Get-Content -LiteralPath (Join-Path $app $k) -Raw) -eq $private[$k]) }
  Check 'MT5 stand-in and unrelated Node and Python programs still run' (@($bystanders | Where-Object { $_.HasExited }).Count -eq 0)
  Check 'no staging folder left behind' (@(Get-ChildItem (Join-Path $app 'updates') -Filter 'incoming-*' -ErrorAction SilentlyContinue).Count -eq 0)
  Check-Lock
}
function Check-Live([string]$id, [bool]$proves = $true) {
  $b = Json 'http://127.0.0.1:8788/build.json'; $h = Json 'http://127.0.0.1:4100/api/health'
  $disk = (Get-Content -LiteralPath (Join-Path $app 'bridge\pwa\build.json') -Raw | ConvertFrom-Json).id
  Check "disk, live page service and local API all report $id" ($disk -eq $id -and $b.id -eq $id -and $h.release.id -eq $id) "disk=$disk live=$($b.id) api=$($h.release.id)"
  if ($proves) {
    Check 'both running programs were started from that build' ($b.runningId -eq $id -and $h.running.buildId -eq $id) "bridge=$($b.runningId) api=$($h.running.buildId)"
    Check 'the answering programs own the ports' ($b.pid -eq (Owner 8788) -and $h.running.pid -eq (Owner 4100))
  }
}
function Started([int]$port) { $o = Owner $port; if ($o) { (Get-CimInstance Win32_Process -Filter "ProcessId=$o").CreationDate } }

try {
  Say '== Preparing releases'
  $old = New-Release '0a812de' 'plain-old' ''        # the build that was on the owner's PC: b0591f6738952
  $published = New-Release 'bf82fa6' 'plain-published' ''   # the release on main when the updater was repaired; its programs do not report what they were started from
  $current = New-Release 'HEAD' 'plain-current' ''
  $next = New-Release 'HEAD' 'next' ''
  $later = New-Release 'HEAD' 'later' ''
  $broken = New-Release 'HEAD' 'broken' 'broken'
  $mixed = New-Release 'HEAD' 'mixed' 'mixed'
  Say "  installed=$($old.Id) current=$($current.Id) next=$($next.Id) later=$($later.Id)"
  Expand-Archive $old.Zip (Join-Path $work 'x'); Move-Item (Join-Path $work 'x\release') $app
  Push-Location $app; Native { cmd /c 'npm ci --omit=dev --no-audit --no-fund >nul 2>&1' } | Out-Null; Native { python -m pip install -q -r bridge\requirements.txt } | Out-Null; Pop-Location
  New-Item -ItemType Directory -Force -Path (Join-Path $app 'server\data') | Out-Null
  foreach ($k in $private.Keys) { [IO.File]::WriteAllText((Join-Path $app $k), $private[$k]) }
  [IO.File]::WriteAllText((Join-Path $app 'bridge\python_runtime.txt'), (Get-Command python).Source + "`r`n")
  New-Item -ItemType Directory -Force -Path (Join-Path $app 'logs') | Out-Null
  [IO.File]::WriteAllText((Join-Path $app 'logs\auto-update-receipt.json'), '{"sha":"bf82fa682207ea202d6e4c4cc3e7a27cf374af75","uiBuild":"bb48391e1436b"}')   # the wrong note the failed update left
  Set-Bystanders
  $started = Start-App
  Check 'the old build runs before the first update' ($started -eq 0 -and (Json 'http://127.0.0.1:8788/build.json').id -eq $old.Id) "code=$started"
  $loose = Join-Path $work 'Downloads'; New-Item -ItemType Directory $loose | Out-Null
  Copy-Item (Join-Path $Repo 'UPDATE_LOCAL_APP.bat') $loose; $loose = Join-Path $loose 'UPDATE_LOCAL_APP.bat'
  $staleSibling = Join-Path (Split-Path -Parent $loose) 'bridge\UPDATE_LOCAL_APP.ps1'
  New-Item -ItemType Directory -Force (Split-Path -Parent $staleSibling) | Out-Null
  [IO.File]::WriteAllText($staleSibling, "throw 'STALE ADJACENT POWERSHELL MUST NOT RUN'")

  Say '== 0. The standalone BAT ignores stale siblings, shows help and reuses a running app without updating'
  $pidBefore = Owner 8788
  $r = Update $published $loose '--help'
  Check 'help comes from the downloaded BAT itself' ($r.Code -eq 0 -and $r.Text -match 'one Windows file' -and $r.Text -notmatch 'STALE ADJACENT' -and (Owner 8788) -eq $pidBefore) $r.Text
  $r = Update $published $loose '--start-only'
  Check 'start-only reuses the running build without stopping it or downloading' ($r.Code -eq 0 -and $r.Text -match 'already running' -and $r.Text -notmatch 'Downloading' -and (Owner 8788) -eq $pidBefore) $r.Text
  $r = Update $published $loose '--start-only --dry-run'
  Check 'conflicting start/update modes are refused without stopping anything' ($r.Code -ne 0 -and $r.Text -match 'cannot be combined' -and (Owner 8788) -eq $pidBefore) $r.Text

  Say '== 1. A release that cannot start, over the old build b0591f6738952: automatic rollback'
  $before = Hash 'bridge\mt5_bridge.py'; $t = Get-Date
  $r = Update $broken $loose
  Check "stops with an error ($($r.Seconds) s)" ($r.Code -ne 0)
  Check 'says the rollback is complete and healthy' ($r.Text -match 'ROLLBACK COMPLETE') $r.Text
  Check 'the old program file is back' ((Hash 'bridge\mt5_bridge.py') -eq $before)
  Check-Live $old.Id $false
  Check 'the old release was really restarted' ((Started 8788) -gt $t -and (Started 4100) -gt $t)
  Check-Untouched

  Say '== 2a. Preview, then the owner''s first use: the new updater from Downloads installs the published release over b0591f6738952'
  $pidBefore = Owner 8788
  $r = Update $published $loose '--dry-run'
  Check "the preview succeeds and changes nothing ($($r.Seconds) s)" ($r.Code -eq 0 -and (Owner 8788) -eq $pidBefore -and (Hash 'bridge\mt5_bridge.py') -eq $before) $r.Text
  $r = Update $published $loose
  Check "succeeds ($($r.Seconds) s)" ($r.Code -eq 0) $r.Text
  $script:good = Last-Log
  Check-Live $published.Id $false
  Check-Untouched

  Say '== 2b. The published release to this one: same page, so the same Build ID, but different programs'
  $r = Update $current $loose
  Check "succeeds ($($r.Seconds) s)" ($r.Code -eq 0) $r.Text
  Check-Live $current.Id
  $note = Get-Content -LiteralPath (Join-Path $app 'logs\auto-update-receipt.json') -Raw | ConvertFrom-Json
  Check 'the install note names the installed commit' ($note.sha -eq $current.Commit -and $note.uiBuild -eq $current.Id)
  Check-Untouched

  Say '== 3. The path that failed on 24 December: no quick start available, complete setup instead'
  Remove-Item -LiteralPath (Join-Path $app 'bridge\python_runtime.txt')
  $earlier = @(Second-Installs).Count
  $r = Update $next
  Check "succeeds ($($r.Seconds) s)" ($r.Code -eq 0) $r.Text
  Check-Live $next.Id
  Check 'no second updater installed anything during the update' (@(Second-Installs | Select-Object -Skip $earlier).Count -eq 0) (Second-Installs | Out-String)
  Check-Untouched

  Say '== 4. A mixed package is refused before anything is stopped'
  $pidBefore = Owner 8788
  $r = Update $mixed
  Check 'refused' ($r.Code -ne 0 -and $r.Text -match 'consistency check failed' -and $r.Text -match 'no file was replaced') $r.Text
  Check 'the running application was not interrupted' ((Owner 8788) -eq $pidBefore)
  Check-Live $next.Id

  Say '== 5. One file cannot be replaced: no half-installed release'
  $held = [IO.File]::Open((Join-Path $app 'dist\index.html'), 'Open', 'Read', 'Read')
  $r = Update $later
  $held.Dispose()
  Check 'stops with an error and rolls back' ($r.Code -ne 0 -and $r.Text -match 'ROLLBACK COMPLETE') $r.Text
  Check-Live $next.Id
  Check-Untouched

  Say '== 6. Another program changes the files during the check (what happened on 24 December)'
  $foreign = Start-Job -ArgumentList $app, (Join-Path $work 'src-plain-current') -ScriptBlock {
    param($app, $src)
    $until = (Get-Date).AddMinutes(4)
    while ((Get-Date) -lt $until) {
      $log = Get-ChildItem (Join-Path $app 'logs') -Filter 'local-update-*.log' | Sort-Object LastWriteTime | Select-Object -Last 1
      if ($log -and (Get-Content -LiteralPath $log.FullName -Raw) -match '\[7/7\]') { break }
      Start-Sleep -Milliseconds 200
    }
    foreach ($f in 'bridge\app.html', 'bridge\pwa\build.json', 'bridge\pwa\sw.js') { Copy-Item -LiteralPath (Join-Path $src $f) (Join-Path $app $f) -Force }
  }
  # The newest log must be the one of this update, so the previous ones are moved away first.
  Get-ChildItem (Join-Path $app 'logs') -Filter 'local-update-*.log' | ForEach-Object { Move-Item -LiteralPath $_.FullName ($_.FullName + '.old') }
  $r = Update $later
  Remove-Job $foreign -Force
  Check 'not accepted, and the message names the cause' ($r.Code -ne 0 -and $r.Text -match 'another program') $r.Text
  Check 'rolled back' ($r.Text -match 'ROLLBACK COMPLETE') $r.Text
  $script:rolled = Last-Log
  Check-Live $next.Id
  Check-Untouched

  Say '== 7. Another updater is at work: this one waits, then leaves everything alone'
  $lock = Join-Path $app 'logs\auto-update.lock'
  $env:AURUM_UPDATE_VERIFY_SECONDS = '15'
  [IO.File]::WriteAllText($lock, "{`"pid`":$($bystanders[1].Id)}")
  $r = Update $later
  Check 'refused' ($r.Code -ne 0 -and $r.Text -match 'still running' -and $r.Text -match 'no file was replaced') $r.Text
  Check 'its lock was not taken away' (Test-Path -LiteralPath $lock)
  $env:AURUM_UPDATE_VERIFY_SECONDS = '150'
  Say '== 8. The lock of a run that no longer exists does not block'
  [IO.File]::WriteAllText($lock, '{"pid":999999}')
  $r = Update $later
  Check "succeeds ($($r.Seconds) s)" ($r.Code -eq 0) $r.Text
  Check-Live $later.Id
  Check-Untouched

  Check 'the automatic updater never installed during any scenario' (@(Second-Installs).Count -eq 0) (Second-Installs | Out-String)
  Say '== 9. Another program owns port 8788: it is left alone and nothing changes'
  Stop-App
  $other = Start-Process python -ArgumentList '-m', 'http.server', '8788', '--bind', '127.0.0.1' -PassThru -WindowStyle Hidden; Start-Sleep 3
  $r = Update $next
  Check 'refused' ($r.Code -ne 0 -and $r.Text -match 'unrelated process' -and $r.Text -match 'no file was replaced') $r.Text
  Check 'the other program still runs' (-not $other.HasExited -and (Owner 8788) -eq $other.Id)
  $a = Start-App
  Check 'AUTO_START.bat does not stop it either' ($a -ne 0 -and -not $other.HasExited)
  Check 'installed files unchanged' ((Get-Content -LiteralPath (Join-Path $app 'bridge\pwa\build.json') -Raw | ConvertFrom-Json).id -eq $later.Id)
  Stop-Process -Id $other.Id -Force
} catch {
  $script:failed++; Say "  FAIL  the test itself stopped: $($_.Exception.Message) $($_.ScriptStackTrace)"
} finally {
  Stop-App
  $bystanders | Where-Object { $_ -and -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue
}
function Note([string]$level, [string]$title, [string]$text) {
  if ($text.Length -gt 3900) { $text = $text.Substring(0, 3900) }
  Write-Host ("::$level title=$title::" + $text.Replace('%', '%25').Replace("`r", '').Replace("`n", '%0A'))
}
$all = $report -join "`n"
Note $(if ($failed) { 'error' } else { 'notice' }) "Updater on Windows: $failed failed" $all
if ($all.Length -gt 3900) { Note 'notice' 'Updater on Windows (continued)' $all.Substring(3900) }
if ($script:good) { Note 'notice' 'Successful update' $script:good }
if ($script:rolled) { Note 'notice' 'Rollback' $script:rolled }
if ($failed) { exit 1 }
