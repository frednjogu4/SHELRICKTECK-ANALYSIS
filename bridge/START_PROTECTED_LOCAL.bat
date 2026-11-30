@echo off
setlocal
rem Fee estimate is non-secret and account-specific; never ask for passwords here.
echo Set a verified round-trip commission/fee estimate per lot in account USD.
echo Enter explicit 0 ONLY for a verified commission-free account.
set "AURUM_MT5_ROUND_TRIP_FEE_PER_LOT="
set /p "AURUM_MT5_ROUND_TRIP_FEE_PER_LOT=Round-trip fee per lot: "
rem Additional reserve; actual slippage can exceed this estimate.
set "AURUM_MT5_QUALITY_SLIPPAGE_POINTS=2"
call "%~dp0SETUP_AND_RUN.bat"
endlocal
