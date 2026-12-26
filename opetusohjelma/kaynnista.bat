@echo off
rem Kaynnistaa ohjelman Windowsissa: kaksoisnapsauta tata tiedostoa.
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
where py >nul 2>nul
if %errorlevel%==0 (py -3 palvelin.py %*) else (python palvelin.py %*)
if errorlevel 1 echo Tarvitset Python 3.11:n tai uudemman: https://www.python.org/downloads/
pause
