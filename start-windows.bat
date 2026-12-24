@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 kenkyujo.py
) else (
  python kenkyujo.py
)
if errorlevel 1 (
  echo.
  echo If Python is missing, install it from https://www.python.org/downloads/
  echo and tick "Add python.exe to PATH", then open this file again.
)
pause
