@echo off
setlocal
if not defined GODOT set "GODOT=%LOCALAPPDATA%\Microsoft\WinGet\Packages\GodotEngine.GodotEngine_Microsoft.Winget.Source_8wekyb3d8bbwe\Godot_v4.7.2-stable_win64.exe"
if not defined NODE set "NODE=node"
set "ROOT=%~dp0"
set "LIB=%ROOT%..\profiles\test-home-core"

if not exist "%LIB%" mkdir "%LIB%"
if not exist "%GODOT%" (
  echo 没找到 Godot 4.7.2：%GODOT%
  pause
  exit /b 1
)

echo 启动家庭核心桥……
start "CoNest Home Bridge" "%NODE%" "%ROOT%bridge\home-core-bridge.mjs" --library "%LIB%" --ensure-role "测试角色" --port 8766 --token test-token --config "%ROOT%data\home-bridge.json"
timeout /t 3 /nobreak >nul

echo 启动小屋……
start "" "%GODOT%" --path "%ROOT%"
