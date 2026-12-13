@echo off
rem Double-click helper: runs the full quality-gate sequence and writes evidence to gate-logs\
cd /d "%~dp0.."
node scripts\run-gates.mjs %*
