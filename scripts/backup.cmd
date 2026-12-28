@echo off
REM Backs up data\ to backups\xoft-backup-<timestamp>. Safe to run while XOFT is running (the database file is replaced atomically).
cd /d "%~dp0.."
node scripts\backup.mjs %*
