@echo off
title Fredrick TRADING - Start all local services
setlocal
cd /d "%~dp0"
set "AURUM_ROOT=%~dp0"

if not exist "%~dp0bridge\SETUP_AND_RUN.bat" (
  echo [X] bridge\SETUP_AND_RUN.bat is missing.
  echo     Extract the complete local package, then run START_ALL_LOCAL.bat from its top folder.
  pause
  exit /b 1
)
if not exist "%~dp0server\server.js" (
  echo [X] server\server.js is missing. This local-only package is incomplete.
  pause
  exit /b 1
)
if not exist "%~dp0package.json" (
  echo [X] package.json is missing. Extract the complete local package first.
  pause
  exit /b 1
)

echo ============================================================
echo  Fredrick TRADING - one-click local startup
echo  Starts MT5 only if closed, then checks the API and private bridge.
echo  It opens a fresh Chrome tab once the local app on port 8788 is ready.
echo  Nothing is exposed publicly; keep this window open.
echo ============================================================
echo.

rem Verified automatic update before any service starts (Settings - System updates).
rem Installs only a CI-passed newer release that passed package verification, a verified backup
rem and sandbox health checks; rolls back on failure. Databases, journals and credentials are never replaced.
where node >nul 2>&1
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
rem Exit code 10 = launcher files changed: cmd.exe must not keep reading this file, so the
rem new launcher is started in a fresh window and this one ends (the block runs from memory).
rem Every path inside this block stays quoted: a folder name such as "... (token built in)" must not
rem close the block early (that made the window vanish before any line ran).
if exist "%~dp0scripts\auto-local-update.mjs" (
  where node >nul 2>&1 && node "%~dp0scripts\auto-local-update.mjs" --target "%~dp0." --mode launch
  if errorlevel 10 (
    echo [updates] Restarting the launcher so the updated version starts...
    start "Fredrick TRADING - Start all local services" "%ComSpec%" /c call "%~f0"
    exit /b 0
  )
  echo.
)
rem Keep the background update task installed (it checks while this app is closed).
if exist "%~dp0scripts\INSTALL_AUTO_UPDATES.ps1" powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "if(-not (Get-ScheduledTask -TaskName 'Shelricktech-Safe-Updates-*' -ErrorAction SilentlyContinue)){ & '%~dp0scripts\INSTALL_AUTO_UPDATES.ps1' }" >nul 2>&1

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Continue'; $root=$env:AURUM_ROOT.TrimEnd('\'); Set-Location -LiteralPath $root; $helper=Join-Path $root 'bridge\secure_startup.ps1'; if(!(Test-Path -LiteralPath $helper)){Write-Host 'Startup security filter missing; setup was not started.';exit 1}; try{. $helper; $logDir=Join-Path $root 'logs'; Protect-StartupLogDirectory $logDir; Clear-OldStartupLogs $logDir; $log=Join-Path $logDir ('local-startup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log'); $header=@{}; if((Get-Command Start-Transcript).Parameters.ContainsKey('UseMinimalHeader')){$header.UseMinimalHeader=$true}; Start-Transcript -Path $log -Force @header -ErrorAction Stop | Out-Null; Protect-StartupLogFile $log}catch{if($log -and (Test-Path -LiteralPath $log)){Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue};Write-Host 'Startup security log could not be protected; setup was not started.';exit 1}; Write-Host ('Startup log: logs\' + (Split-Path -Leaf $log)); Write-Host 'Running the complete setup and launch sequence...'; try{& cmd.exe /c 'call bridge\SETUP_AND_RUN.bat' 2>&1 | ForEach-Object {Write-Host (Get-SafeStartupLine $_)}; $rc=$LASTEXITCODE}finally{Stop-Transcript | Out-Null; try{Clear-StartupTranscriptHeaders $log}catch{Write-Host 'Startup transcript cleanup failed; log was removed.'}}; if ($null -eq $rc) { $rc=0 }; exit $rc"
set "RC=%ERRORLEVEL%"
echo.
echo Startup sequence ended with exit code %RC%.
echo The diagnostic log is in the package's logs folder.
echo Do not send bridge_token.txt, broker passwords, or unredacted account details.
if not "%RC%"=="0" pause
exit /b %RC%
