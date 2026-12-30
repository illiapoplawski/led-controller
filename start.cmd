@echo off
cd /d "%~dp0"
start "" http://localhost:8065
node server.js
pause
