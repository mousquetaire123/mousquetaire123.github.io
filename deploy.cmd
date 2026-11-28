@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 exit /b 1

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Please install Node.js 20.19.0 or newer, then try again.
  set "BLOG_DEPLOY_EXIT=1"
  goto :finish
)

node "%~dp0tools\deploy.cjs" %*
set "BLOG_DEPLOY_EXIT=%ERRORLEVEL%"

:finish
echo.
if not defined CI pause
popd
exit /b %BLOG_DEPLOY_EXIT%
