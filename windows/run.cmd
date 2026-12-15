@echo off
setlocal
set "STEAM_TOY_NODE=%LOCALAPPDATA%\SteamToyWorkbench\tools\node\node-v22.23.4-win-x64\node.exe"
if not exist "%STEAM_TOY_NODE%" (
  echo SteamToy private Node runtime is missing. See windows/README.md.
  exit /b 1
)
if "%~1"=="" (
  "%STEAM_TOY_NODE%" "%~dp0cli.mjs" watch
) else (
  "%STEAM_TOY_NODE%" "%~dp0cli.mjs" %*
)
