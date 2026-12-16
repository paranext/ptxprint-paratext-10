<#
.SYNOPSIS
Starts Platform.Bible with this extension (`npm start`) and makes sure no processes are left over.

.DESCRIPTION
1. Stops processes left over from an earlier run: anything running a program inside paranext-core
   (Electron, the C# data provider), node and dotnet processes started from paranext-core or this
   repo, PTXprint runs started by this extension, and whatever is listening on the renderer dev
   server port (1212).
2. Puts this script in a Windows job object that kills every process in it when the job closes.
   Everything `npm start` starts joins the job, so when this script ends for any reason (Ctrl+C,
   closing the window, npm exiting, being killed), Windows ends all of them.

.PARAMETER CleanOnly
Only stop leftover processes, then exit.

.PARAMETER WhatIf
List the leftover processes that would be stopped, and stop nothing.

.EXAMPLE
npm run dev
npm run dev:clean
#>
[CmdletBinding()]
param(
  [switch]$CleanOnly,
  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'

$extensionDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$coreDir = if ($env:PARANEXT_CORE_DIR) { $env:PARANEXT_CORE_DIR } else { Join-Path $extensionDir '..\paranext-core' }
$coreDir = (Resolve-Path $coreDir).Path
$rendererPort = 1212

function Get-PathForms([string]$dir) {
  # A folder reached through a junction or symbolic link can show up under either path
  $forms = @($dir)
  $current = $dir
  while ($current) {
    $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
    if ($item -and $item.LinkType -and $item.Target) {
      $target = @($item.Target)[0]
      $rest = $dir.Substring($current.Length)
      $forms += (Join-Path $target $rest).TrimEnd('\')
      break
    }
    $parent = Split-Path $current -Parent
    if (-not $parent -or $parent -eq $current) { break }
    $current = $parent
  }
  return $forms
}

$coreDirs = Get-PathForms $coreDir
$extensionDirs = Get-PathForms $extensionDir

function Test-PathUnder([string]$path, [string[]]$dirs) {
  if (-not $path) { return $false }
  foreach ($dir in $dirs) {
    if ($path.StartsWith($dir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Test-Mentions([string]$text, [string[]]$dirs) {
  foreach ($dir in $dirs) {
    if ($text.IndexOf($dir, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  }
  return $false
}

function Get-LeftoverProcesses {
  $leftovers = @{}
  $all = Get-CimInstance Win32_Process
  # Processes this script started are not leftovers
  $ancestors = @{}
  $current = $all | Where-Object ProcessId -eq $PID
  while ($current) {
    $ancestors[[int]$current.ProcessId] = $true
    $parentId = $current.ParentProcessId
    $current = $all | Where-Object { $_.ProcessId -eq $parentId -and -not $ancestors.ContainsKey([int]$_.ProcessId) }
  }

  foreach ($process in $all) {
    $id = [int]$process.ProcessId
    if ($ancestors.ContainsKey($id)) { continue }
    $name = $process.Name.ToLowerInvariant()
    $commandLine = "$($process.CommandLine)"
    $reason = $null
    if (Test-PathUnder $process.ExecutablePath $coreDirs) {
      $reason = 'program is inside paranext-core'
    } elseif ($name -in @('node.exe', 'dotnet.exe', 'electron.exe') -and
      ((Test-Mentions $commandLine $coreDirs) -or (Test-Mentions $commandLine $extensionDirs))) {
      $reason = 'started from paranext-core or this repo'
    } elseif ($name -eq 'ptxprint.exe' -and $commandLine -like '*ptxprint-paratext-10*') {
      $reason = 'PTXprint run started by this extension'
    }
    if ($reason) { $leftovers[$id] = [pscustomobject]@{ Id = $id; Name = $process.Name; Reason = $reason } }
  }

  $listeners = Get-NetTCPConnection -LocalPort $rendererPort -State Listen -ErrorAction SilentlyContinue
  foreach ($listener in $listeners) {
    $id = [int]$listener.OwningProcess
    if ($id -le 4 -or $ancestors.ContainsKey($id) -or $leftovers.ContainsKey($id)) { continue }
    $process = $all | Where-Object ProcessId -eq $id
    $leftovers[$id] = [pscustomobject]@{ Id = $id; Name = $process.Name; Reason = "listening on port $rendererPort" }
  }
  return $leftovers.Values | Sort-Object Name, Id
}

function Stop-LeftoverProcesses {
  $leftovers = @(Get-LeftoverProcesses)
  if ($leftovers.Count -eq 0) {
    Write-Host 'No leftover processes.'
    return
  }
  foreach ($leftover in $leftovers) {
    if ($WhatIf) {
      Write-Host "Would stop $($leftover.Name) ($($leftover.Id)): $($leftover.Reason)"
      continue
    }
    Write-Host "Stopping $($leftover.Name) ($($leftover.Id)): $($leftover.Reason)"
    # /T also stops the process's children
    & taskkill.exe /PID $leftover.Id /T /F 2>&1 | Out-Null
  }
}

function Enter-KillOnCloseJob {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class KillOnCloseJob
{
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr securityAttributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();

    // Never closed on purpose: Windows closes it when this process ends, which kills the job.
    static IntPtr job;

    public static void EnterCurrentProcess()
    {
        job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();

        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        int length = Marshal.SizeOf(info);
        IntPtr infoPtr = Marshal.AllocHGlobal(length);
        try
        {
            Marshal.StructureToPtr(info, infoPtr, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, infoPtr, (uint)length))
                throw new System.ComponentModel.Win32Exception();
        }
        finally
        {
            Marshal.FreeHGlobal(infoPtr);
        }

        if (!AssignProcessToJobObject(job, GetCurrentProcess()))
            throw new System.ComponentModel.Win32Exception();
    }
}
'@
  [KillOnCloseJob]::EnterCurrentProcess()
}

Stop-LeftoverProcesses
if ($CleanOnly -or $WhatIf) { exit 0 }

Enter-KillOnCloseJob
Write-Host 'Starting Platform.Bible. Every process it starts ends when this script ends (Ctrl+C to stop).'
Push-Location $extensionDir
try {
  & npm.cmd start
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
