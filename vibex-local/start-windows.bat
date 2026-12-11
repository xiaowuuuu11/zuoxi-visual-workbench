@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-windows.ps1"
if errorlevel 1 (
  echo.
  echo Startup failed. See pocketbase\logs\stderr.log
  pause
)
exit /b %errorlevel%
