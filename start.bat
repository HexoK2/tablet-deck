@echo off
chcp 65001 >nul
title Tablet Deck
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERREUR] Node.js n'est pas installe sur ce PC.
  echo Installe la version LTS depuis https://nodejs.org puis relance start.bat
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\ws\package.json" (
  echo Installation des dependances, premiere fois seulement...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERREUR] npm install a echoue.
    pause
    exit /b 1
  )
)

node server.js
echo.
echo Le serveur s'est arrete.
pause
