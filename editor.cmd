@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 exit /b 1
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Please install Node.js 20.19.0 or newer.
  pause
  popd
  exit /b 1
)
if not exist "node_modules\hexo\package.json" (
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto :failed
)
node tools\editor\server.cjs --open %*
if errorlevel 1 goto :failed
popd
exit /b 0
:failed
echo [ERROR] Editor stopped. See the message above.
pause
popd
exit /b 1
