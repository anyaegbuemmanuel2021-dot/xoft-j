@echo off
REM Tests desktop control (screen size, screenshot, window list) without moving the mouse or typing.
cd /d "%~dp0.."
node scripts\check-computer.mjs
pause
