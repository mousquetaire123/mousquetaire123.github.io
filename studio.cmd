@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 exit /b 1
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Please install Node.js 20.19.0 or newer.
  goto :failed
)
if not exist "node_modules\hexo\package.json" goto :install
if not exist "node_modules\codemirror\package.json" goto :install
goto :start

:install
call npm ci --no-audit --no-fund
if errorlevel 1 goto :failed

:start
node tools\studio\server.cjs --open %*
if errorlevel 1 goto :failed
popd
exit /b 0

:failed
echo [ERROR] Studio stopped. See the message above.
if not defined CI pause
popd
exit /b 1
