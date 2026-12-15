@echo off
setlocal
title meeting-AIsist - chequeo previo
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
echo Chequeo previo de meeting-AIsist (transcripcion, respuestas y calidad, ~1 minuto)...
echo Para una entrevista en ingles: "Chequeo previo.cmd" --en
echo.
call npm.cmd run preflight -- %*
echo.
pause
endlocal
