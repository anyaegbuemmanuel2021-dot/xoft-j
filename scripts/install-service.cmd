@echo off
REM Starts XOFT automatically when you sign in to Windows (Task Scheduler, current user, no admin rights needed).
cd /d "%~dp0.."
schtasks /Create /TN "XOFT AI" /TR "\"%CD%\scripts\start.cmd\"" /SC ONLOGON /RL LIMITED /F
if errorlevel 1 (echo Could not create the scheduled task. & exit /b 1)
echo XOFT will start at your next sign-in. To start it now run scripts\start.cmd. To remove: scripts\uninstall-service.cmd
