@echo off
cd /d "%~dp0"
set "BIN=%USERPROFILE%\mariadb\mariadb-11.8.10-winx64\bin"
netstat -ano -p tcp | "%SystemRoot%\System32\find.exe" "127.0.0.1:3307 " >nul || (start "MariaDB" /min "%BIN%\mariadbd.exe" "--defaults-file=%USERPROFILE%\mariadb\dados\my.ini" --bind-address=127.0.0.1 & "%SystemRoot%\System32\timeout.exe" /t 6 >nul)
"%BIN%\mariadb.exe" -uroot -P3307 -h127.0.0.1 -e "use barbearia" >nul 2>&1 || (
  "%BIN%\mariadb.exe" -uroot -P3307 -h127.0.0.1 -e "create database barbearia character set utf8mb4"
  "%BIN%\mariadb.exe" -uroot -P3307 -h127.0.0.1 barbearia < banco\esquema.sql
)
node src\servidor.ts
pause
