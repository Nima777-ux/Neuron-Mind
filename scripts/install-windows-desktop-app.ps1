param(
  [string]$AppUrl = "https://ais-pre-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app",
  [string]$DevAppUrl = "https://ais-dev-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app",
  [string]$InstallDir = (Join-Path $env:LocalAppData "NeuronMind")
)

$ErrorActionPreference = "Stop"
$SourceRoot = Split-Path -Parent $PSScriptRoot

function Find-DesktopAppBrowser {
  $pf = ${env:ProgramFiles}
  $pf86 = ${env:ProgramFiles(x86)}
  $la = ${env:LocalAppData}

  $candidates = New-Object System.Collections.Generic.List[string]
  foreach ($base in @($pf86, $pf, $la)) {
    if ([string]::IsNullOrWhiteSpace($base)) { continue }
    $candidates.Add((Join-Path $base "Microsoft\Edge\Application\msedge.exe"))
    $candidates.Add((Join-Path $base "Microsoft\Edge Beta\Application\msedge.exe"))
    $candidates.Add((Join-Path $base "Microsoft\Edge Dev\Application\msedge.exe"))
    $candidates.Add((Join-Path $base "Google\Chrome\Application\chrome.exe"))
    $candidates.Add((Join-Path $base "Google\Chrome Beta\Application\chrome.exe"))
    $candidates.Add((Join-Path $base "BraveSoftware\Brave-Browser\Application\brave.exe"))
    $candidates.Add((Join-Path $base "Vivaldi\Application\vivaldi.exe"))
    $candidates.Add((Join-Path $base "Chromium\Application\chrome.exe"))
  }

  foreach ($p in $candidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }

  foreach ($regBase in @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths"
  )) {
    foreach ($exeName in @("msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe")) {
      $keyPath = Join-Path $regBase $exeName
      if (Test-Path $keyPath) {
        $val = (Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue).'(default)'
        if ($val -and (Test-Path $val)) { return $val }
      }
    }
  }

  foreach ($clientsBase in @(
    "HKLM:\SOFTWARE\Clients\StartMenuInternet",
    "HKCU:\SOFTWARE\Clients\StartMenuInternet"
  )) {
    if (Test-Path $clientsBase) {
      foreach ($clientName in @("Microsoft Edge", "Google Chrome", "Brave", "Vivaldi")) {
        $cmdKey = Join-Path $clientsBase "$clientName\shell\open\command"
        if (Test-Path $cmdKey) {
          $rawCmd = [string](Get-ItemProperty -Path $cmdKey -ErrorAction SilentlyContinue).'(default)'
          if ($rawCmd -match '^"?([^"]+?\.exe)"?') {
            $exeCandidate = $Matches[1].Trim()
            if ($exeCandidate -and (Test-Path $exeCandidate)) { return $exeCandidate }
          }
        }
      }
    }
  }

  foreach ($cmdName in @("msedge.exe", "chrome.exe", "brave.exe")) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $cmd.Source }
  }

  return $null
}

function Test-LocalPortOpen([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(35, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    try { $client.Close() } catch {}
    try { $client.Dispose() } catch {}
  }
}

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  Neuron Mind - Windows 10/11 Desktop App Installer  " -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host ""

$browserExe = Find-DesktopAppBrowser
if ($browserExe) {
  Write-Host "Detected app runtime: $browserExe" -ForegroundColor Gray
} else {
  Write-Host "Note: Edge/Chrome not detected in standard paths; shortcuts will use your default Windows browser." -ForegroundColor Yellow
}

# Stop any previously running desktop bridge so fresh bundle & launcher take effect immediately
for ($p = 41735; $p -le 41745; $p++) {
  if (-not (Test-LocalPortOpen -Port $p)) { continue }
  try {
    Invoke-WebRequest -Uri "http://localhost:${p}/api/desktop-bridge-shutdown" -TimeoutSec 1 -UseBasicParsing | Out-Null
    Start-Sleep -Milliseconds 150
  } catch {}
}
try {
  Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*launch-neuron-mind.ps1*" } |
    ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe' OR Name = 'chrome.exe' OR Name = 'brave.exe' OR Name = 'vivaldi.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*NeuronMind*browser-profile*" } |
    ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
  Start-Sleep -Milliseconds 250
} catch {}

# Copy bundled offline application + launcher + icon into %LocalAppData%\NeuronMind
$DestAppDir = Join-Path $InstallDir "app"
$DestScriptsDir = Join-Path $InstallDir "scripts"
New-Item -ItemType Directory -Force -Path $InstallDir, $DestAppDir, $DestScriptsDir | Out-Null

if (Test-Path (Join-Path $SourceRoot "app")) {
  Write-Host "[1/4] Installing offline application bundle to $DestAppDir ..."
  if (Test-Path $DestAppDir) {
    Remove-Item -Path (Join-Path $DestAppDir "*") -Recurse -Force -ErrorAction SilentlyContinue
  }
  Copy-Item -Path (Join-Path $SourceRoot "app\*") -Destination $DestAppDir -Recurse -Force
}

$IconSource = Join-Path $SourceRoot "neuron-mind.ico"
$IconDest = Join-Path $InstallDir "neuron-mind.ico"
if (Test-Path $IconSource) {
  Copy-Item -Path $IconSource -Destination $IconDest -Force
}

$InstalledLaunchScript = Join-Path $DestScriptsDir "launch-neuron-mind.ps1"
Copy-Item -Path (Join-Path $PSScriptRoot "launch-neuron-mind.ps1") -Destination $InstalledLaunchScript -Force
if (Test-Path (Join-Path $SourceRoot "Uninstall-Neuron-Mind.cmd")) {
  Copy-Item -Path (Join-Path $SourceRoot "Uninstall-Neuron-Mind.cmd") -Destination (Join-Path $InstallDir "Uninstall-Neuron-Mind.cmd") -Force
}

$RunCmdPath = Join-Path $InstallDir "NeuronMind.cmd"
@"
@echo off
powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\launch-neuron-mind.ps1" -AppUrl "$AppUrl" -DevAppUrl "$DevAppUrl" -AppDir "%~dp0app"
"@ | Set-Content -Path $RunCmdPath -Encoding ASCII

$RunVbsPath = Join-Path $InstallDir "NeuronMind.vbs"
@"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName) & "\scripts\launch-neuron-mind.ps1"" -AppUrl ""$AppUrl"" -DevAppUrl ""$DevAppUrl"" -AppDir """ & CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName) & "\app""", 0, False
"@ | Set-Content -Path $RunVbsPath -Encoding ASCII

# Remove Mark-of-the-Web zone blocks from installed scripts and assets
try {
  Get-ChildItem -Path $InstallDir -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
} catch {}

Write-Host "[2/4] Creating Desktop and Start Menu shortcuts ..."
$desktopPath = [Environment]::GetFolderPath("Desktop")
$startMenuPath = Join-Path $env:AppData "Microsoft\Windows\Start Menu\Programs"
$shell = New-Object -ComObject WScript.Shell
$psExePath = (Get-Command "powershell.exe" -ErrorAction SilentlyContinue).Source
if (-not $psExePath) {
  $psExePath = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
}
$shortcutArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$InstalledLaunchScript`" -AppUrl `"$AppUrl`" -DevAppUrl `"$DevAppUrl`" -AppDir `"$DestAppDir`""

foreach ($dir in @($desktopPath, $startMenuPath)) {
  if ([string]::IsNullOrWhiteSpace($dir)) { continue }
  try {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $lnkPath = Join-Path $dir "Neuron Mind.lnk"
    $shortcut = $shell.CreateShortcut($lnkPath)
    $shortcut.TargetPath = $psExePath
    $shortcut.Arguments = $shortcutArgs
    $shortcut.WindowStyle = 7
    $shortcut.WorkingDirectory = $InstallDir
    $shortcut.Description = "Neuron Mind - Bilingual Personal AI Assistant (Online & Offline)"
    if (Test-Path $IconDest) {
      $shortcut.IconLocation = "$IconDest,0"
    }
    $shortcut.Save()
  } catch {}
}

Write-Host "[3/4] Registering Neuron Mind in Windows Apps & Features ..."
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NeuronMind"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name "DisplayName" -Value "Neuron Mind"
Set-ItemProperty -Path $regPath -Name "Publisher" -Value "Neuron Mind"
Set-ItemProperty -Path $regPath -Name "DisplayVersion" -Value "1.0.0"
Set-ItemProperty -Path $regPath -Name "InstallLocation" -Value $InstallDir
Set-ItemProperty -Path $regPath -Name "UninstallString" -Value "`"$(Join-Path $InstallDir 'Uninstall-Neuron-Mind.cmd')`""
Set-ItemProperty -Path $regPath -Name "NoModify" -Type DWord -Value 1
Set-ItemProperty -Path $regPath -Name "NoRepair" -Type DWord -Value 1
if (Test-Path $IconDest) {
  Set-ItemProperty -Path $regPath -Name "DisplayIcon" -Value $IconDest
}

Write-Host "[4/4] Launching Neuron Mind Desktop App ..." -ForegroundColor Green
$StateMarkerFile = Join-Path $InstallDir "last-launch-mode.txt"
if (Test-Path $StateMarkerFile) {
  Remove-Item -Path $StateMarkerFile -Force -ErrorAction SilentlyContinue
}
$launchArgLine = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$InstalledLaunchScript`" -AppUrl `"$AppUrl`" -DevAppUrl `"$DevAppUrl`" -AppDir `"$DestAppDir`""
Start-Process -FilePath $psExePath -ArgumentList $launchArgLine -WindowStyle Hidden

$appLaunched = $false
for ($try = 0; $try -lt 20 -and (-not $appLaunched); $try++) {
  Start-Sleep -Milliseconds 300
  if (Test-Path $StateMarkerFile) {
    $appLaunched = $true
    break
  }
  for ($p = 41735; $p -le 41745; $p++) {
    if (-not (Test-LocalPortOpen -Port $p)) { continue }
    try {
      $ping = Invoke-WebRequest -Uri "http://localhost:${p}/api/desktop-bridge-ping" -TimeoutSec 1 -UseBasicParsing
      if ($ping.StatusCode -eq 200 -and $ping.Content -like "*desktop-bridge*") {
        $appLaunched = $true
        break
      }
    } catch {}
  }
}

Write-Host ""
if ($appLaunched) {
  Write-Host "Installation complete! Neuron Mind is running as a Windows Desktop App and added to your Desktop and Start Menu." -ForegroundColor Green
} else {
  Write-Host "Installation files are copied, but the desktop app window took longer than expected to respond." -ForegroundColor Yellow
  Write-Host "Double-click 'Neuron Mind' on your Desktop to launch it." -ForegroundColor Yellow
  exit 1
}
