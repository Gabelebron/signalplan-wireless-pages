@echo off
setlocal
cd /d "%~dp0"
echo SignalPlan ^| Set up shared Astra analysis
echo.
echo This setup uses the existing avantor-site-budget-planner Firebase project.
echo It configures SIGNALPLAN_OPENAI_API_KEY in Google Secret Manager and
echo deploys only the signalplan codebase. API and hosting costs may apply.
echo Sign in with the Firebase project administrator account.
echo Never enter your OpenAI key until the Firebase secret prompt appears.
echo.
if not exist backend\index.mjs (
  echo Extract the entire setup package into a folder first.
  pause
  exit /b 1
)
where node.exe >nul 2>nul || (
  echo Install Node.js 22 or 24 first and open this file again.
  pause
  exit /b 1
)
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" || goto :failed
choice /m "Continue with hosted setup"
if errorlevel 2 exit /b 0
call npm.cmd ci --prefix backend --ignore-scripts --no-fund --no-audit
if errorlevel 1 goto :failed
call npx.cmd --yes firebase-tools@16.0.1 login
if errorlevel 1 goto :failed
echo.
echo Next, provide your OpenAI API key at the hidden Firebase secret prompt.
call npx.cmd --yes firebase-tools@16.0.1 functions:secrets:set SIGNALPLAN_OPENAI_API_KEY --project avantor-site-budget-planner
if errorlevel 1 goto :failed
call npx.cmd --yes firebase-tools@16.0.1 deploy --only functions:signalplan --project avantor-site-budget-planner
if errorlevel 1 goto :failed
echo.
echo In SignalPlan select Team, Always-on AI service, Check and enable cloud AI.
echo Confirm the service is ready, then try Import with AI.
pause
exit /b 0
:failed
echo Setup could not finish. Review the message above before retrying.
echo Keep API keys, administrator codes and CLI logs private.
pause
exit /b 1
