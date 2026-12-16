# Writes the font families installed on this computer to stdout as a JSON array of names.
# Runs as a separate process because extension code cannot list fonts itself.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File list-fonts.ps1

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing

$collection = New-Object System.Drawing.Text.InstalledFontCollection
try {
  $names = @($collection.Families | ForEach-Object { $_.Name } | Sort-Object -Unique)
  [Console]::Out.Write((ConvertTo-Json -InputObject $names -Compress))
} finally {
  $collection.Dispose()
}
