@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer from https://nodejs.org then run this again. & pause & exit /b 1)
node setup-duckdns.js || (pause & exit /b 1)
call start.bat
