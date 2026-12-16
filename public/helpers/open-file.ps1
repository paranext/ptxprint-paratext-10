# Opens a file in the program Windows uses for it, or asks that program to print it.
# Runs as a separate process because extension code cannot start other programs' verbs itself.
# Writes "opened" or "printed" to stdout. If the program has no Print verb, the file is opened
# instead, so the person can print from there.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File open-file.ps1 <open|print> <path>
param(
  [ValidateSet('open', 'print')][string]$Action = 'open',
  [Parameter(Mandatory = $true)][string]$Path
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
  [Console]::Error.Write("No file at $Path")
  exit 2
}

if ($Action -eq 'print') {
  $verbs = (New-Object System.Diagnostics.ProcessStartInfo -ArgumentList $Path).Verbs
  if ($verbs -contains 'print') {
    Start-Process -FilePath $Path -Verb Print
    [Console]::Out.Write('printed')
    exit 0
  }
}

Start-Process -FilePath $Path
[Console]::Out.Write('opened')
