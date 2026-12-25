@echo off
setlocal
cd /d "%~dp0"
if not exist "panel\index.html" (
  echo.
  echo Please right-click the ZIP file and choose "Extract All" first,
  echo then run install.bat from the extracted folder.
  echo.
  pause
  exit /b 1
)
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.curvepanel.ae"
echo Installing Curve Panel...
robocopy "panel" "%DEST%" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo.
  echo Copying failed. Close After Effects and try again.
  pause
  exit /b 1
)
for %%V in (9 10 11 12 13) do reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo.
echo Done. Restart After Effects, then open Window ^> Extensions ^> Curve Panel.
echo.
pause
