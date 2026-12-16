@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js ^>= 22 is required but was not found in PATH.
  exit /b 1
)
node "%~dp0install.mjs" --verify %*
exit /b %ERRORLEVEL%
