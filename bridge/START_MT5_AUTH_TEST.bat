@echo off
setlocal
rem Stop existing bridge instances first. This process cannot send, close or cancel orders.
set "AURUM_MT5_AUTH_TEST_MODE=1"
call "%~dp0SETUP_AND_RUN.bat"
endlocal
