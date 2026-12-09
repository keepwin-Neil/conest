@echo off
setlocal
if not defined GODOT set "GODOT=%LOCALAPPDATA%\Microsoft\WinGet\Packages\GodotEngine.GodotEngine_Microsoft.Winget.Source_8wekyb3d8bbwe\Godot_v4.7.2-stable_win64.exe"
if not exist "%GODOT%" (
  echo 没找到 Godot 4.7.2：%GODOT%
  pause
  exit /b 1
)
start "" "%GODOT%" --path "%~dp0" res://scenes/home_visual.tscn
