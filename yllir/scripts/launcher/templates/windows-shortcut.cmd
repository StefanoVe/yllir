@rem yllir-shortcut v1
@echo off
setlocal DisableDelayedExpansion
rem Opens the Yllir master screen for the campaign folder this file is in.
rem Written by Yllir; refreshed by the framework when it changes.
rem Keep this file CRLF and UTF-8 without BOM. Non-ASCII text is printed after chcp 65001.
rem Closing the console window ends the master screen: the launcher and the server run as
rem children of this window. The server also exits 60 s after its last browser tab closes.
rem The window stays open only when the launcher fails (pause below).
rem The framework is the newest usable installation next to the recorded one (PowerShell line).
chcp 65001 >nul
set "HERE=%~dp0"
set "HERE=%HERE:~0,-1%"
set "FW="
if exist "%USERPROFILE%\.yllir\framework-path" set /p FW=<"%USERPROFILE%\.yllir\framework-path"
set "RECORDED=%FW%"
set "YLLIR_RECORDED=%RECORDED%"
set "FW="
for /f "usebackq delims=" %%F in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='SilentlyContinue';$r=([string]$env:YLLIR_RECORDED).Trim();$uP='';$uK=-1;$aP='';$aK=-1;if($r -ne ''){$par=Split-Path -Parent $r;foreach($d in @(Get-ChildItem -LiteralPath $par -Directory)){$st=Join-Path $d.FullName 'scripts\launcher\start.ps1';$pj=Join-Path $d.FullName '.claude-plugin\plugin.json';if(-not (Test-Path -LiteralPath $st -PathType Leaf)){continue};if(-not (Test-Path -LiteralPath $pj -PathType Leaf)){continue};try{$txt=[IO.File]::ReadAllText($pj)}catch{continue};$m=[regex]::Match($txt,'.version.\s*:\s*.(\d+)\.(\d+)\.(\d+)');if(-not $m.Success){continue};$k=([long]$m.Groups[1].Value)*1000000000000+([long]$m.Groups[2].Value)*1000000+([long]$m.Groups[3].Value);$p=$d.FullName;$tie=($p -ieq $r);if(-not (Test-Path -LiteralPath (Join-Path $p '.orphaned_at'))){if($k -gt $uK -or ($k -eq $uK -and $tie)){$uK=$k;$uP=$p}};if($k -gt $aK -or ($k -eq $aK -and $tie)){$aK=$k;$aP=$p}}};if($uP -eq ''){$uP=$aP};if($uP -ne ''){Write-Output $uP}"`) do set "FW=%%F"
if "%FW%"=="" set "FW=%RECORDED%"
if "%FW%"=="" set "FW={{FRAMEWORK_DEFAULT}}"
if not exist "%FW%\scripts\launcher\start.ps1" set "FW={{FRAMEWORK_DEFAULT}}"
if not exist "%FW%\scripts\launcher\start.ps1" (
  echo {{NOT_FOUND}}
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%FW%\scripts\launcher\start.ps1" "%HERE%" --lang {{LANG}}
if errorlevel 1 pause
