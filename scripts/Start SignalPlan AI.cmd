@echo off
setlocal
title SignalPlan - OpenAI connection
where node.exe >nul 2>nul || (
  echo Please install Node.js 22 or newer from https://nodejs.org/ and reopen this file.
  pause
  exit /b 1
)
node.exe "%~dp0signalplan-ai.mjs"
if errorlevel 1 pause
