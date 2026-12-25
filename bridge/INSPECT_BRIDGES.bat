@echo off
rem READ-ONLY: lists AURUM bridge processes, port owners, installation folders and MT5 terminals.
rem Never stops, starts or restarts anything; never logs MT5 in; prints no account numbers, tokens or full paths.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSPECT_BRIDGES.ps1"
echo.
pause
