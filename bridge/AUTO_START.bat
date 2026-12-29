@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0mt5_bridge.py" exit /b 1
if not exist "%~dp0bridge_token.txt" exit /b 1
if not exist "%~dp0python_runtime.txt" exit /b 1
set /p PY_EXE=<"%~dp0python_runtime.txt"
if not exist "%PY_EXE%" exit /b 1
set /p AURUM_BRIDGE_TOKEN=<"%~dp0bridge_token.txt"
rem Automatic verified update before any service starts (Settings - System updates).
rem The installer sets this while verifying the exact package it just installed.
rem Do not let the background updater replace that candidate during post-update health checks.
if "%AURUM_SKIP_AUTO_UPDATE%"=="1" goto updates_done
rem Same launch check as START_ALL_LOCAL.bat: installs only a CI-passed, verified
rem release while local services are stopped. Exit code 10 means files changed, so
rem this launcher restarts itself fresh and the updated version starts. When the
rem check cannot run (offline, no Node), startup continues with the current version.
if not exist "%~dp0..\scripts\auto-local-update.mjs" goto updates_done
where node >nul 2>&1
if not errorlevel 1 goto updates_have_node
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>&1 || goto updates_done
:updates_have_node
node "%~dp0..\scripts\auto-local-update.mjs" --target "%~dp0.." --mode launch
if errorlevel 10 goto updates_restart
goto updates_done
:updates_restart
start "Shelricktech local app" /min "%ComSpec%" /c call "%~f0"
exit /b 0
:updates_done
rem Keep the background update task installed (it checks while this app is closed).
if exist "%~dp0..\scripts\INSTALL_AUTO_UPDATES.ps1" powershell -NoProfile -ExecutionPolicy Bypass -Command "if(-not (Get-ScheduledTask -TaskName 'Shelricktech-Safe-Updates-*' -ErrorAction SilentlyContinue)){ & '%~dp0..\scripts\INSTALL_AUTO_UPDATES.ps1' }" >nul 2>&1
if exist "%~dp0..\LOCAL_HOST_ONLY.txt" if not exist "%~dp0..\server\server.js" exit /b 1
if exist "%~dp0..\server\server.js" (
  set "AURUM_LOCAL_API_TOKEN=%AURUM_BRIDGE_TOKEN%"
  call "%~dp0..\START_LOCAL_API.bat"
  if errorlevel 1 exit /b 1
  set "AURUM_UPSTREAM=http://127.0.0.1:4100"
  set "AURUM_LOCAL_API_AUTH=1"
  set "AURUM_LOCAL_API_TOKEN=%AURUM_BRIDGE_TOKEN%"
  set "AURUM_BRIDGE_ALLOWED_ORIGINS="
) else (
  set "AURUM_UPSTREAM=https://aurum-staging.up.railway.app"
  set "AURUM_LOCAL_API_AUTH="
  set "AURUM_LOCAL_API_TOKEN="
  set "AURUM_BRIDGE_ALLOWED_ORIGINS=aurum-staging.up.railway.app"
)
rem START_LOCAL_API.bat changes the working directory to the package root.
cd /d "%~dp0"
rem Start MT5 only if closed; never stop or restart an existing terminal.
if exist "%~dp0terminal_path.txt" set /p AURUM_MT5_PATH=<"%~dp0terminal_path.txt"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File ".\START_MT5_IF_CLOSED.ps1" -PathFile ".\terminal_path.txt" -NoPrompt >nul 2>&1
if exist "%~dp0terminal_path.txt" set /p AURUM_MT5_PATH=<"%~dp0terminal_path.txt"
if not exist "%~dp0terminal_path.txt" set "AURUM_MT5_PATH="
rem Reuse an already healthy local bridge ONLY when its live /build.json matches this folder's pwa\build.json
rem and it was started from that build. A different or occupied listener is never stopped or restarted automatically.
set "AURUM_PWA_BUILD_JSON=%~dp0pwa\build.json"
powershell -NoProfile -Command "try{$r=Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8788/ready' -TimeoutSec 2;if($r.StatusCode -eq 200 -and $r.Content -match 'AURUM local app bridge ready'){$disk=(Get-Content -LiteralPath $env:AURUM_PWA_BUILD_JSON -Raw -Encoding UTF8|ConvertFrom-Json).id;$b=(Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8788/build.json' -Headers @{'Cache-Control'='no-cache'} -TimeoutSec 2).Content|ConvertFrom-Json;$run=if($b.runningId){$b.runningId}else{$b.id};if($disk -and $b.id -eq $disk -and $run -eq $disk){exit 0}}}catch{};exit 1" >nul 2>&1
if not errorlevel 1 goto open_app
powershell -NoProfile -Command "$busy=Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object {$_.LocalPort -in 8787,8788};if($busy){$busy|Select-Object LocalPort,OwningProcess|Format-Table;exit 1};exit 0" >nul 2>&1
if errorlevel 1 (
  echo [X] BRIDGE_MULTIPLE_INSTANCES: another listener owns a bridge port. No process was stopped or restarted.
  echo     Inspect the PID and installation locally; choose and stop only the intended extra process yourself.
  exit /b 1
)
start "Fredrick TRADING - Exness MT5 Bridge" /min "%PY_EXE%" "%~dp0mt5_bridge.py"
set /a tries=0
:wait_for_bridge
powershell -NoProfile -Command "try{$r=Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8788/ready' -TimeoutSec 2;if($r.StatusCode -eq 200 -and $r.Content -match 'AURUM local app bridge ready'){exit 0}}catch{};exit 1" >nul 2>&1
if not errorlevel 1 goto open_app
set /a tries+=1
if %tries% GEQ 60 goto bridge_start_timeout
timeout /t 1 /nobreak >nul
goto wait_for_bridge
:bridge_start_timeout
exit /b 1
:open_app
set "AURUM_CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "AURUM_CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined AURUM_CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "AURUM_CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined AURUM_CHROME if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "AURUM_CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if defined AURUM_CHROME (
  start "" "%AURUM_CHROME%" --new-tab "http://127.0.0.1:8788/app"
) else (
  start "" "http://127.0.0.1:8788/app"
)
exit /b 0
