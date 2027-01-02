@echo off
setlocal
set "SELF=%~f0"
cd /d "%~dp0"
if "%~1"=="plugin" goto plugin
tasklist /FI "IMAGENAME eq AfterFX.exe" 2>nul | find /I "AfterFX.exe" >nul
if not errorlevel 1 (
  echo.
  echo Please close After Effects first, then run this again.
  echo.
  pause
  exit /b 1
)
powershell -NoProfile -Command "Start-Process -FilePath $env:SELF -ArgumentList 'plugin' -Verb RunAs -Wait"
exit /b

:plugin
for /f "tokens=2,*" %%A in ('reg query "HKLM\SOFTWARE\Adobe\After Effects\27.0" /v PluginInstallPath 2^>nul ^| find "REG_SZ"') do call :gone "%%B"
for /f "delims=" %%D in ('dir /b /ad "%ProgramFiles%\Adobe\Adobe After Effects*" 2^>nul') do call :gone "%ProgramFiles%\Adobe\%%D\Support Files\Plug-ins"
echo.
echo Done. The plug-in is removed. The panel itself was not touched and works without it.
echo.
pause
exit /b

:gone
set "T=%~1"
if "%T:~-1%"=="\" set "T=%T:~0,-1%"
if exist "%T%\Curve Panel\CurvePanel.aex" del /q "%T%\Curve Panel\CurvePanel.aex"
if exist "%T%\Curve Panel\" rmdir "%T%\Curve Panel"
exit /b
