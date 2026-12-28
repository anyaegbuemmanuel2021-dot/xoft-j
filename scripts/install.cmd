@echo off
REM XOFT AI installer for Windows 10/11 (needs Node.js 20+ from https://nodejs.org)
where node >nul 2>nul || (echo Node.js 20 or newer is required. Install it from https://nodejs.org & exit /b 1)
cd /d "%~dp0.."
call npm install --omit=dev --no-fund --no-audit || exit /b 1
if not exist .env copy .env.example .env >nul
echo.
echo XOFT is installed. Run scripts\start.cmd then open http://127.0.0.1:3000
