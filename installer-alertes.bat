@echo off
chcp 65001 >nul
rem Rebranche Claude Code sur Tablet Deck dans chaque projet (alertes + onglet Suivi)
cd /d "%~dp0"
node installer.js --alertes
pause
