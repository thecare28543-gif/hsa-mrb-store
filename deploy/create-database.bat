@echo off
rem HSA MRB STORAGE - one-time: create the database "hsa_mrb_store" (owner rs_app) on this PC's PostgreSQL.
rem Asks for the password of the PostgreSQL "postgres" account (the one set when PostgreSQL was installed).
chcp 65001 >nul
setlocal
set "PSQL=C:\Program Files\PostgreSQL\18\bin\psql.exe"
if not exist "%PSQL%" (echo psql.exe not found: %PSQL% & pause & exit /b 1)
echo.
echo  HSA MRB STORAGE : create database hsa_mrb_store (owner rs_app)
echo  Type the password of the PostgreSQL "postgres" account and press Enter.
echo.
"%PSQL%" -h localhost -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE hsa_mrb_store OWNER rs_app ENCODING 'UTF8';"
if errorlevel 1 (
  echo.
  echo  Not created. If it says "already exists" that is fine - just run start-server.bat.
  pause & exit /b 1
)
echo.
echo  Done. Now double-click start-server.bat
pause
