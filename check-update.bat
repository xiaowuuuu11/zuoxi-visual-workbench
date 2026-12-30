@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title 检查更新 - 左西视觉工作台

set "NODE_EXE="
if exist "%~dp0vibex-local\runtime\node\node.exe" set "NODE_EXE=%~dp0vibex-local\runtime\node\node.exe"
if not defined NODE_EXE (
  where node >nul 2>nul && set "NODE_EXE=node"
)
if not defined NODE_EXE (
  set "NODE_VER_DIR=%USERPROFILE%\.workbuddy\binaries\node\versions"
  if exist "!NODE_VER_DIR!" (
    for /f "delims=" %%D in ('dir /b /ad /o-n "!NODE_VER_DIR!" 2^>nul') do (
      if exist "!NODE_VER_DIR!\%%D\node.exe" (
        set "NODE_EXE=!NODE_VER_DIR!\%%D\node.exe"
        goto :node_found
      )
    )
  )
)
:node_found
if not defined NODE_EXE (
  echo [错误] 未检测到 Node.js 18 或更高版本，请先安装：https://nodejs.org/
  pause
  exit /b 1
)

"%NODE_EXE%" scripts\update.cjs --check
echo.
set /p "ANS=是否现在检查并安装更新？(Y/N): "
if /i not "%ANS%"=="Y" exit /b 0

netstat -ano | findstr /c:":8000" | findstr /i "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo 请先关闭正在运行的左西视觉工作台窗口，再运行本脚本。
  pause
  exit /b 1
)

set "UPDATER_NODE=!NODE_EXE!"
if /i not "!NODE_EXE!"=="node" (
  set "TMPNODE=%TEMP%\zuoxi-visual-workbench-updater-node.exe"
  copy /Y "!NODE_EXE!" "!TMPNODE!" >nul 2>nul
  if not errorlevel 1 set "UPDATER_NODE=!TMPNODE!"
)
"!UPDATER_NODE!" scripts\update.cjs --check-and-apply
echo.
pause
