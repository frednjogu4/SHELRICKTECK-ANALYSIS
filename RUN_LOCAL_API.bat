@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%APPDATA%\npm;%PATH%"
where node >nul 2>&1
if errorlevel 1 if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%APPDATA%\npm;%PATH%"
set "HOST=127.0.0.1"
set "PORT=4100"
if not defined ENVIRONMENT set "ENVIRONMENT=demo"
if not defined DERIV_TRADING_ENABLED set "DERIV_TRADING_ENABLED=false"
if not defined DERIV_ALLOW_BROWSER_EXEC set "DERIV_ALLOW_BROWSER_EXEC=false"
if not exist logs mkdir logs
set "API_LOG=%~dp0logs\local-api.log"
echo Starting local API on loopback (logs are redacted).
node scripts\secure-api-log.mjs --log "%API_LOG%" -- node server\server.js
set "API_EXIT=%ERRORLEVEL%"
echo.
echo AURUM Local API stopped with exit code %API_EXIT%.
echo Details were saved to logs\local-api.log.
pause
exit /b %API_EXIT%
