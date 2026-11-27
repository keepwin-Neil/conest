@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
set "NODE_PATH="
set "COHABIT_DATA_DIR="
set "TEMP=%~dp0profiles\.temp"
set "TMP=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
start "" "%~dp0runtime\CohabitStudio.exe" "%~dp0app" --conest-profile=daily-candidate
exit /b %errorlevel%
