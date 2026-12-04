@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0scripts\install-windows-desktop-app.ps1" (
  echo.
  echo ERROR: Required installer files were not found next to Install-Neuron-Mind.cmd.
  echo Please extract ALL files from neuron-mind-windows-kit.zip ^(right-click -^> Extract All^)
  echo into a normal folder first, then double-click Install-Neuron-Mind.cmd.
  echo.
  pause
  exit /b 1
)
echo Launching Neuron Mind Windows Desktop Installer...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-windows-desktop-app.ps1"
if errorlevel 1 (
  echo.
  echo Installation encountered an issue. Press any key to close...
  pause >nul
)
