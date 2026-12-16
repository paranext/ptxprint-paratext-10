# Shows a Save As dialog for a PDF and writes the chosen path to stdout (nothing if cancelled).
# Runs as a separate process because the extension API has no file dialog yet.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -STA -File save-dialog.ps1 <default name>
param([string]$DefaultName = 'print.pdf')

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms

# A hidden topmost owner makes the dialog open in front of Paratext
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$dialog = New-Object System.Windows.Forms.SaveFileDialog
$dialog.Title = 'Save PDF'
$dialog.Filter = 'PDF files (*.pdf)|*.pdf'
$dialog.DefaultExt = 'pdf'
$dialog.OverwritePrompt = $true
$dialog.FileName = $DefaultName
try {
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write($dialog.FileName)
  }
} finally {
  $dialog.Dispose()
  $owner.Dispose()
}
