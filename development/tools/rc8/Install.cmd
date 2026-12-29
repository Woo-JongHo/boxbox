@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul || goto missing
where.exe npx.cmd >nul 2>nul || goto missing
node.exe .\verify.cjs
if errorlevel 1 goto failed
call npx.cmd --yes file:./boxbox-plugin-0.3.0-rc.8.tgz
if errorlevel 1 goto failed
echo Restart your host, review hooks, then check sample.ts in a new session.
popd
pause
exit /b 0
:missing
echo Please install Node.js 22.22.3 or newer with npm and reopen this installer.
:failed
echo Installation did not complete. Review the message above.
popd
pause
exit /b 1
