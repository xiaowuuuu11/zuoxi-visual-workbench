@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title 左西视觉工作台（开发模式）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vibex-local\start-windows.ps1"
if errorlevel 1 (
  echo.
  echo Startup failed. See pocketbase\logs\stderr.log
  pause
)
