# Test install.ps1 against a release folder served on 127.0.0.1 (serve.mjs), in
# the PowerShell running this (Windows PowerShell 5.1 or PowerShell 7): a fresh
# install through `irm | iex`, the user PATH, a re-run while cavelon is running,
# a checksum that does not match, and NoModifyPath.
#
#   .github/scripts/test-install-ps1.ps1 -Base <url> -Version <expected-version>
param(
  [Parameter(Mandatory)][string]$Base,
  [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$shell = if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh' } else { 'powershell' }
$dir = Join-Path $env:RUNNER_TEMP "cavelon-$shell"
$exe = Join-Path $dir 'cavelon.exe'

function Assert([bool]$Condition, [string]$What) {
  if (-not $Condition) { throw "FAILED: $What" }
  Write-Host "  ok: $What"
}
function UserPath {
  [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')
}
# What the installer writes with Write-Host, piped into iex as a person does.
function Install-Piped {
  & { irm "$Base/install.ps1" | iex } 6>&1 | Out-String
}
# Run install.ps1 as a file in a new process; Windows PowerShell 5.1 must not
# treat the child's output as errors.
function Install-File([string[]]$Arguments) {
  $ErrorActionPreference = 'Continue'
  & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'install.ps1') @Arguments *>&1 | Out-String | Write-Host
  $LASTEXITCODE
}
function Count-InUserPath([string]$Folder) {
  @((UserPath) -split ';' | Where-Object { $_.TrimEnd('\') -eq $Folder.TrimEnd('\') }).Count
}

$pathBefore = UserPath
$env:CAVELON_DOWNLOAD_URL = $Base
$env:CAVELON_INSTALL_DIR = $dir
$env:CAVELON_CONFIG_DIR = Join-Path $dir 'test-config'
$env:CAVELON_NON_INTERACTIVE = '1'
try {
  $blocked = Join-Path $dir 'blocked'
  $folder = Join-Path $blocked 'cavelon.exe'
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  Assert ((Install-File @('-InstallDir', $blocked, '-NoModifyPath')) -ne 0) 'rejects a directory at the executable path'
  Assert ((Test-Path -LiteralPath $folder -PathType Container) -and @(Get-ChildItem -LiteralPath $folder -Force).Count -eq 0) 'left the directory empty'

  Write-Host "== irm | iex, in $shell $($PSVersionTable.PSVersion)"
  $out = Install-Piped
  Write-Host $out
  Assert (@(& $exe --version)[0] -eq $Version) "installed $Version"
  Assert ($out -match "Installed cavelon $Version") 'said what it installed'
  Assert ($out -match 'Next: ') 'printed the next step'
  Assert ($out -notmatch 'Downloaded [0-9]') 'non-interactive download has no progress display'
  Assert ((Count-InUserPath $dir) -eq 1) 'added the folder to the user PATH once'
  Assert ((Get-Command cavelon).Source -eq $exe) 'this session finds cavelon'

  Write-Host '== explicit MCP mode through piped installer environment and file parameters'
  $env:CAVELON_UPDATE_AGENTS = '0'
  $env:CAVELON_MCP_MODE = 'yolo'
  $out = Install-Piped
  Assert ($out -match 'MCP startup mode: yolo') 'enabled personal MCP YOLO'
  $settings = Join-Path $env:CAVELON_CONFIG_DIR 'automation.json'
  Assert ((Get-Content -Raw $settings | ConvertFrom-Json).mcp_mode -eq 'yolo') 'saved personal mode'
  Remove-Item Env:CAVELON_MCP_MODE
  $out = Install-Piped
  Assert ($out -match 'MCP startup mode: yolo') 'unspecified mode survives update'
  $code = Install-File @('-SkipAgentUpdate', '-McpMode', 'standard', '-NonInteractive')
  Assert ($code -eq 0) 'file parameters succeeded'
  Assert ((Get-Content -Raw $settings | ConvertFrom-Json).mcp_mode -eq 'standard') 'disabled personal mode'
  Remove-Item Env:CAVELON_UPDATE_AGENTS

  Write-Host '== run again while cavelon runs: an update, nothing added twice'
  # In a console of its own, `cavelon mcp` waits for input and keeps its file open.
  $running = Start-Process -FilePath $exe -ArgumentList 'mcp' -PassThru -WindowStyle Hidden
  $locked = $null
  try {
    Start-Sleep -Seconds 2
    Assert (-not $running.HasExited) 'cavelon mcp is running'
    # Make the file-sharing boundary deterministic: an identical download
    # must leave the executable in place, even when Windows denies renaming it.
    $locked = [IO.File]::Open($exe, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $before = (Get-FileHash $exe).Hash
    $out = Install-Piped
    Write-Host $out
    Assert ($out -match 'up to date') 'said it is up to date'
    Assert ((Count-InUserPath $dir) -eq 1) 'the user PATH still names the folder once'
    Assert (@(& $exe --version)[0] -eq $Version) 'the new cavelon runs'
    Assert ((Get-FileHash $exe).Hash -eq $before) 'the identical executable is unchanged'
    Assert (-not (Test-Path "$exe.old")) 'the identical executable was not renamed'
    Assert (-not $running.HasExited) 'the running MCP process was left alone'
  } finally {
    if ($locked) { $locked.Dispose() }
    Stop-Process -Id $running.Id -Force -ErrorAction SilentlyContinue
  }

  Write-Host '== a checksum that does not match'
  $before = (Get-FileHash $exe).Hash
  $env:CAVELON_DOWNLOAD_URL = "$Base/tampered"
  $code = Install-File @()
  Assert ($code -eq 1) "exit code 1 (was $code)"
  Assert ((Get-FileHash $exe).Hash -eq $before) 'the installed cavelon is unchanged'

  Write-Host '== an asset that cannot be downloaded'
  $env:CAVELON_DOWNLOAD_URL = "$Base/missing-asset"
  $code = Install-File @()
  Assert ($code -eq 1) "the missing asset failed with exit code 1 (was $code)"
  Assert ((Get-FileHash $exe).Hash -eq $before) 'the failed download left cavelon unchanged'
  $env:CAVELON_DOWNLOAD_URL = $Base

  & (Join-Path $PSScriptRoot 'test-install-sharing.ps1') -Base $Base -Version $Version

  Write-Host '== NoModifyPath, run as a file with parameters'
  $other = Join-Path $env:RUNNER_TEMP "cavelon-$shell-other"
  $code = Install-File @('-InstallDir', $other, '-NoModifyPath')
  Assert ($code -eq 0) "exit code 0 (was $code)"
  Assert (@(& (Join-Path $other 'cavelon.exe') --version)[0] -eq $Version) "installed into $other"
  Assert ((Count-InUserPath $other) -eq 0) 'did not change the user PATH'

  Write-Host "install.ps1 in ${shell}: all checks passed"
} finally {
  [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true).SetValue('Path', $pathBefore, 'ExpandString')
  Remove-Item Env:CAVELON_DOWNLOAD_URL, Env:CAVELON_INSTALL_DIR, Env:CAVELON_CONFIG_DIR, Env:CAVELON_NON_INTERACTIVE, Env:CAVELON_UPDATE_AGENTS, Env:CAVELON_MCP_MODE -ErrorAction SilentlyContinue
}
