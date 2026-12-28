@echo off
setlocal
set "APP_DIR=C:\Users\amand\.gemini\antigravity\scratch\chemflow-asura2"
cd /d "%APP_DIR%"

:MENU
cls
echo ============================================================================
echo   ChemFlow Studio v14 -- ASURA 2.0 + Bottleneck Enhancements
echo   NRTL/UNIFAC ^| Dynamic Mode ^| MESH Distillation ^| Sizing ^| AI Build
echo ============================================================================
echo   Project: %APP_DIR%
echo.
echo   [1] Start Server ^& Open Workbench (workbench.html)
echo   [2] Open Flowsheet Editor + AI (flowsheet_editor.html)
echo   [3] Open Analytics Dashboard (index.html)
echo   [4] Open 3D Viewer (viewer3d.html)
echo   [5] Run Full Test Suite (npm test - 183 tests)
echo   [6] Run Bottleneck Enhancement Tests
echo   [7] Run ASURA 2.0 Hardening Check
echo   [8] Exit
echo ============================================================================
set /p CHOICE="Select an option (1-8): "

if "%CHOICE%"=="1" goto RUN_WB
if "%CHOICE%"=="2" goto RUN_EDITOR
if "%CHOICE%"=="3" goto RUN_ANALYTICS
if "%CHOICE%"=="4" goto RUN_3D
if "%CHOICE%"=="5" goto RUN_TESTS
if "%CHOICE%"=="6" goto RUN_BOTTLENECK_TESTS
if "%CHOICE%"=="7" goto RUN_HARDEN
if "%CHOICE%"=="8" exit /b 0
goto MENU

:ENSURE_SERVER
netstat -ano | findstr /R "127\.0\.0\.1:8080.*LISTENING" >nul 2>&1
if errorlevel 1 (
    echo Starting ChemFlow Studio server on http://127.0.0.1:8080 ...
    start "ChemFlow Studio Server" cmd /k "cd /d "%APP_DIR%" && set HOST=127.0.0.1 && set PORT=8080 && node server.mjs"
    timeout /t 2 /nobreak >nul
)
exit /b 0

:RUN_WB
echo.
call :ENSURE_SERVER
echo Opening Workbench at http://127.0.0.1:8080/workbench.html ...
start "" "http://127.0.0.1:8080/workbench.html"
goto MENU

:RUN_EDITOR
echo.
call :ENSURE_SERVER
echo Opening Flowsheet Editor + AI at http://127.0.0.1:8080/flowsheet_editor.html ...
start "" "http://127.0.0.1:8080/flowsheet_editor.html"
goto MENU

:RUN_ANALYTICS
echo.
call :ENSURE_SERVER
echo Opening Analytics Dashboard at http://127.0.0.1:8080/index.html ...
start "" "http://127.0.0.1:8080/index.html"
goto MENU

:RUN_3D
echo.
call :ENSURE_SERVER
echo Opening 3D Viewer at http://127.0.0.1:8080/viewer3d.html ...
start "" "http://127.0.0.1:8080/viewer3d.html"
goto MENU

:RUN_TESTS
echo.
call npm test
echo.
pause
goto MENU

:RUN_BOTTLENECK_TESTS
echo.
node --test tests\bottlenecks_enhancements.test.mjs
echo.
pause
goto MENU

:RUN_HARDEN
echo.
node tests\asura2_hardening.test.mjs
echo.
pause
goto MENU
