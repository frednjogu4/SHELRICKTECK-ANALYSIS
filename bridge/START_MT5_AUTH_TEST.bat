@echo off
setlocal
rem An existing bridge is never stopped automatically. Stop only the intended instance yourself first if needed; this process cannot send, close or cancel orders.
set "AURUM_MT5_AUTH_TEST_MODE=1"
call "%~dp0SETUP_AND_RUN.bat"
endlocal
