@echo off
rem Puts back Orca's own page files after OpenCode Theme. Double-click it when Orca does not open.
rem It needs neither Orca nor the plugin. The saved originals are in %LOCALAPPDATA%\orca-opencode-theme.
setlocal
title Restore Orca
set "OPENCODE_THEME_SELF=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "$t = [IO.File]::ReadAllText($env:OPENCODE_THEME_SELF); & ([scriptblock]::Create($t.Substring($t.IndexOf('#' + 'PS#'))))"
set "RESULT=%ERRORLEVEL%"
echo.
pause
exit /b %RESULT%
#PS#
$ErrorActionPreference = 'Stop'
$latin1 = [Text.Encoding]::GetEncoding(28591)
$store = Join-Path $env:LOCALAPPDATA 'orca-opencode-theme'
$found = 0
$bad = 0

function Get-Sha([byte[]] $bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { -join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) } finally { $sha.Dispose() }
}

# app.asar opens with a list of Orca's files and their hashes. It names the pages this Orca shipped.
function Read-AsarList([string] $path) {
  $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
  $reader = New-Object IO.BinaryReader ([IO.File]::Open($path, 'Open', 'Read', $share))
  try {
    [void] $reader.ReadBytes(12)
    $latin1.GetString($reader.ReadBytes($reader.ReadInt32()))
  } finally { $reader.Close() }
}

foreach ($folder in @(Get-ChildItem -LiteralPath $store -Directory -ErrorAction SilentlyContinue)) {
  try {
    # First, so the plugin stays away even if something below fails.
    [IO.File]::WriteAllText((Join-Path $folder.FullName 'paused'), 'recovery')
    $state = [IO.File]::ReadAllText((Join-Path $folder.FullName 'state.json')) | ConvertFrom-Json
    if (-not (Test-Path -LiteralPath $state.asar)) { continue }
    $list = Read-AsarList $state.asar
    foreach ($copy in @(Get-ChildItem -LiteralPath $folder.FullName -Filter '*.original')) {
      if ($copy.Name -notmatch '^((?:web-)?index\.html)\.([0-9a-f]{64})\.original$') { continue }
      $name = $Matches[1]
      $hash = $Matches[2]
      $found++
      $target = Join-Path $state.renderer $name
      $shipped = [regex]::Matches($list, '"' + [regex]::Escape($name) + '":\{[^{}]*\{[^{}]*"hash":"([0-9a-f]{64})"') |
        ForEach-Object { $_.Groups[1].Value }
      if ($shipped -notcontains $hash) {
        Write-Host "$name - left alone: Orca has been updated since this copy was saved."
        continue
      }
      $bytes = [IO.File]::ReadAllBytes($copy.FullName)
      if ((Get-Sha $bytes) -ne $hash) { throw "the saved copy of $name is damaged" }
      if ((Test-Path -LiteralPath $target) -and (Get-Sha ([IO.File]::ReadAllBytes($target))) -eq $hash) {
        Write-Host "$name - already the original."
        continue
      }
      $temp = "$target.opencode-theme.tmp"
      [IO.File]::WriteAllBytes($temp, $bytes)
      if (Test-Path -LiteralPath $target) { [IO.File]::Replace($temp, $target, [NullString]::Value) }
      else { [IO.File]::Move($temp, $target) }
      if ((Get-Sha ([IO.File]::ReadAllBytes($target))) -ne $hash) { throw "$name could not be written" }
      Write-Host "$name - restored."
    }
  } catch {
    $bad++
    Write-Host "Problem: $($_.Exception.Message)" -ForegroundColor Red
  }
}

Write-Host ''
if ($bad -gt 0) {
  Write-Host 'Orca could not be fully restored. Installing Orca again over the top fixes its pages and keeps your data.' -ForegroundColor Red
  exit 1
}
if ($found -eq 0) {
  Write-Host 'There are no saved Orca pages here, so nothing was changed.'
  exit 2
}
Write-Host "Orca has its own pages again. You can open it now." -ForegroundColor Green
Write-Host 'The chat colors stay off until you click "OpenCode colors paused" in Orca''s status bar.'
exit 0
