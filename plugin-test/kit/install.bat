@echo off
setlocal
set "SELF=%~f0"
cd /d "%~dp0"
if "%~1"=="plugin" goto plugin
if not exist "CurvePanelTest.aex" (
  echo.
  echo Please right-click the ZIP file and choose "Extract All" first,
  echo then run install.bat from the extracted folder.
  echo.
  pause
  exit /b 1
)
tasklist /FI "IMAGENAME eq AfterFX.exe" 2>nul | find /I "AfterFX.exe" >nul
if not errorlevel 1 (
  echo.
  echo Please close After Effects first, then run this again.
  echo.
  pause
  exit /b 1
)
echo Installing the test panel...
robocopy "panel" "%APPDATA%\Adobe\CEP\extensions\com.curvepanel.livetest" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo Copying the panel failed.
  pause
  exit /b 1
)
for %%V in (9 10 11 12 13) do reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo Windows now asks for permission to put the plug-in in the After Effects folder.
powershell -NoProfile -Command "Start-Process -FilePath $env:SELF -ArgumentList 'plugin' -Verb RunAs -Wait"
exit /b

:plugin
set "DONE="
for /f "tokens=2,*" %%A in ('reg query "HKLM\SOFTWARE\Adobe\After Effects\27.0" /v PluginInstallPath 2^>nul ^| find "REG_SZ"') do call :put "%%B"
if not defined DONE for /f "delims=" %%D in ('dir /b /ad "%ProgramFiles%\Adobe\Adobe After Effects*" 2^>nul') do call :put "%ProgramFiles%\Adobe\%%D\Support Files\Plug-ins"
echo.
if defined DONE (echo Done. Start After Effects, then open Window ^> Extensions ^> Curve Panel Test.) else (echo The plug-in could not be copied. Nothing was changed in After Effects.)
echo.
pause
exit /b

:put
set "T=%~1"
if "%T:~-1%"=="\" set "T=%T:~0,-1%"
if not exist "%T%\" exit /b
if not exist "%T%\Curve Panel Test\" mkdir "%T%\Curve Panel Test"
copy /y "CurvePanelTest.aex" "%T%\Curve Panel Test\CurvePanelTest.aex" >nul
if errorlevel 1 exit /b
set "DONE=1"
echo Plug-in copied to "%T%\Curve Panel Test"
exit /b
