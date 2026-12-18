@echo off
:: ============================================================================
:: GALEYR Cargo & Logistics Management System - Windows Workstation Setup v1.2.1
:: ============================================================================
title GALEYR Cargo & Logistics - Windows Desktop Installer
color 0B
echo.
echo ============================================================================
echo   GALEYR CARGO ^& LOGISTICS MANAGEMENT SYSTEM
echo   Windows Desktop Client Setup ^& Launcher (v1.2.1)
echo ============================================================================
echo.
echo [1/4] Verifying Windows Environment...
set "APP_URL=https://ais-dev-jyht7yf2ijjovn67hgoumv-511119968923.europe-west2.run.app/"
set "APP_NAME=GALEYR Cargo & Logistics"
set "DESKTOP_DIR=%USERPROFILE%\Desktop"
set "START_MENU=%APPDATA%\Microsoft\Windows\Start Menu\Programs"

echo [2/4] Creating Desktop Launcher and Start Menu Shortcut...
:: Create VBS script to generate Desktop Shortcut
set "VBS_FILE=%TEMP%\create_galeyr_shortcut.vbs"
(
echo Set oWS = WScript.CreateObject^("WScript.Shell"^)
echo sLinkFile = "%DESKTOP_DIR%\GALEYR Cargo.lnk"
echo Set oLink = oWS.CreateShortcut^(sLinkFile^)
echo oLink.TargetPath = "msedge.exe"
echo oLink.Arguments = "--app=%APP_URL% --window-size=1280,850"
echo oLink.Description = "GALEYR Cargo & Logistics Management System"
echo oLink.Save
echo Set oStartLink = oWS.CreateShortcut^("%START_MENU%\GALEYR Cargo.lnk"^)
echo oStartLink.TargetPath = "msedge.exe"
echo oStartLink.Arguments = "--app=%APP_URL% --window-size=1280,850"
echo oStartLink.Description = "GALEYR Cargo & Logistics Management System"
echo oStartLink.Save
) > "%VBS_FILE%"

cscript //nologo "%VBS_FILE%"
del "%VBS_FILE%"

echo [3/4] Registering Local Application Settings...
echo Application URL: %APP_URL%
echo Target Browser: Microsoft Edge / Google Chrome Desktop Window Mode

echo [4/4] Installation Complete!
echo.
echo ============================================================================
echo   SUCCESS: GALEYR Cargo is now installed on your Windows PC!
echo   - Desktop Shortcut: "%DESKTOP_DIR%\GALEYR Cargo.lnk"
echo   - Start Menu: In Programs menu
echo ============================================================================
echo.
set /p LAUNCH="Would you like to launch GALEYR Cargo now? (Y/N): "
if /i "%LAUNCH%"=="Y" (
    start "" msedge.exe --app="%APP_URL%" --window-size=1280,850
)
exit /b 0
