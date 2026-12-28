@echo off
REM Tests every configured AI provider and service with your real keys.
cd /d "%~dp0.."
node scripts\live-check.mjs %*
pause
