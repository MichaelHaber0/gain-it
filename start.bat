@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer from https://nodejs.org then run this again. & pause & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" || (echo This Node.js is too old. Install 22.13 or newer from https://nodejs.org & pause & exit /b 1)
if not exist node_modules\acme-client call npm ci --omit=dev || (echo Install failed. Check your internet connection. & pause & exit /b 1)
findstr /b /c:"DUCKDNS_TOKEN=" .env >nul 2>nul || start "" /b cmd /c "timeout /t 3 >nul & start http://localhost:3000"
call npm start
pause
