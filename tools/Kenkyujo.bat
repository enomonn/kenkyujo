@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "runtime\pythonw.exe" goto unpack
if not exist "kenkyujo.py" goto unpack
start "" "runtime\pythonw.exe" "kenkyujo.py"
exit /b
:unpack
echo.
echo   zipの中から直接開いています。
echo   先に、zipを右クリックして「すべて展開」を選び、
echo   展開したフォルダの中の Kenkyujo.bat を開いてください。
echo.
pause
