@echo off
rem Runs every quality gate and, only if all required gates pass on a clean tree,
rem pushes the verified HEAD (branch + fast-forward main, never force). Evidence: gate-logs\
cd /d "%~dp0.."
node scripts\run-gates.mjs --publish %*
