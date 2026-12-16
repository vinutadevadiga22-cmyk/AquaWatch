@echo off
title Water Quality App - FastAPI & Expo Go

echo ============================================
echo  Starting FastAPI Backend (Port 8000)...
echo ============================================
start "FastAPI Backend" cmd /k "cd /d "%~dp0WaterQualityProject\backend" && .venv\Scripts\python.exe -m uvicorn main:app --reload --host 0.0.0.0 --port 8000"

timeout /t 2 /nobreak >nul

echo.
echo ============================================
echo  Starting Expo Go (QR Code)...
echo ============================================
cd /d "%~dp0mobile"
call npx expo start --go --clear

pause
