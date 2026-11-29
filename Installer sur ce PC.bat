@echo off
chcp 65001 >nul
title Tablet Deck : installation
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe sur ce PC. Installation...
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  echo.
  echo Si l'installation a marche, ferme cette fenetre puis relance "Installer sur ce PC.bat".
  echo Sinon, installe la version LTS depuis https://nodejs.org
  pause
  exit /b
)

if not exist "node_modules\ws\package.json" (
  echo Installation des dependances...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERREUR] npm install a echoue.
    pause
    exit /b 1
  )
)

node installer.js
if errorlevel 1 (
  pause
  exit /b 1
)

set PORT=4545
for /f "usebackq" %%p in (`node -p "require('./config-loader').loadConfig().port||4545"`) do set PORT=%%p

netsh advfirewall firewall show rule name=TabletDeck >nul 2>nul
if errorlevel 1 (
  choice /m "Autoriser la tablette dans le pare-feu Windows (reseau prive seulement)"
  if not errorlevel 2 powershell -NoProfile -Command "Start-Process netsh -Verb RunAs -ArgumentList 'advfirewall firewall add rule name=TabletDeck dir=in action=allow protocol=TCP localport=%PORT% profile=private'"
)

choice /m "Creer un raccourci Tablet Deck sur le Bureau"
if not errorlevel 2 powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Tablet Deck.lnk'); $s.TargetPath='%~dp0start.bat'; $s.WorkingDirectory='%~dp0'; $s.Save()"

echo.
echo Installation terminee. Lance start.bat (ou le raccourci du Bureau) pour demarrer.
pause
