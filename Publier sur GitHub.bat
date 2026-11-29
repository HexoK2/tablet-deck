@echo off
chcp 65001 >nul
title Tablet Deck : publication sur GitHub
cd /d "%~dp0"
rem Publie ce dossier sur GitHub. config.json, config.local.json et tes fichiers perso restent sur ce PC (.gitignore).

where git >nul 2>nul
if errorlevel 1 (
  echo Git n'est pas installe. Installation...
  winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
  echo Ferme cette fenetre puis relance "Publier sur GitHub.bat".
  pause
  exit /b
)
where gh >nul 2>nul
if errorlevel 1 (
  echo GitHub CLI n'est pas installe. Installation...
  winget install -e --id GitHub.cli --accept-package-agreements --accept-source-agreements
  echo Ferme cette fenetre puis relance "Publier sur GitHub.bat".
  pause
  exit /b
)

gh auth status >nul 2>nul
if errorlevel 1 (
  echo Connexion a ton compte GitHub...
  gh auth login --web
)

if not exist ".git" (
  git init -b main
)
git add -A
echo.
echo Fichiers qui vont etre publies :
git status --short
echo.
choice /m "Tout est bon (aucun fichier perso dans la liste)"
if errorlevel 2 exit /b

git commit -m "Tablet Deck" >nul 2>nul
git remote get-url origin >nul 2>nul
if errorlevel 1 (
  gh repo create tablet-deck --public --source . --push --description "Une tablette Android comme pupitre pour Claude Code et Cowork, avec tableau blanc partage"
) else (
  git push
)
echo.
pause
