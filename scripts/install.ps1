#Requires -Version 5.1
<#
.SYNOPSIS
    One-step Windows installer and AI agent MCP connector for Pinlist.
.DESCRIPTION
    Downloads the latest Pinlist Windows installer (or portable archive) from GitHub Releases,
    deploys the persistent MCP server to %APPDATA%\dev.pinlist.desktop\mcp\pinlist_mcp.py,
    and optionally connects Pinlist to Hermes, Codex, Claude Code, Antigravity, Cursor, or Claude Desktop.
.EXAMPLE
    $tmp = Join-Path $env:TEMP "pinlist-install.ps1"
    Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/canyrtcn/Pinlist/main/scripts/install.ps1 -OutFile $tmp
    powershell -NoProfile -ExecutionPolicy Bypass -File $tmp -Client hermes,codex -Verify -Launch
#>
[CmdletBinding()]
param(
    [string[]]$Client = @(),
    [string]$HermesHome = "",
    [string]$ReleaseTag = "",
    [string]$PortableDir = "",
    [switch]$SkipApp,
    [switch]$ForceInstall,
    [switch]$Launch,
    [switch]$DryRun,
    [switch]$Verify,
    [switch]$InsecureTls
)

$ErrorActionPreference = "Stop"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$Repo = "canyrtcn/Pinlist"
$GitRef = if ($ReleaseTag) { $ReleaseTag } else { "main" }
$SetupUrl = "https://raw.githubusercontent.com/$Repo/$GitRef/scripts/setup.py"

function Test-Python39 {
    param([string]$ExePath, [string[]]$PrefixArgs = @())
    try {
        $probeArgs = @() + $PrefixArgs + @("-c", "import sys; assert sys.version_info >= (3, 9); print(sys.executable)")
        $exe = (& $ExePath @probeArgs 2>$null | Select-Object -Last 1)
        if ($LASTEXITCODE -eq 0 -and $exe) {
            $trimmed = $exe.Trim()
            if ((Test-Path $trimmed) -and ($trimmed -notlike "*WindowsApps*")) {
                return $trimmed
            }
        }
    } catch {}
    return $null
}

function Resolve-Python {
    $py = Get-Command py -ErrorAction SilentlyContinue
    if ($py) {
        $resolved = Test-Python39 -ExePath $py.Source -PrefixArgs @("-3")
        if ($resolved) { return $resolved }
    }
    foreach ($name in @("python", "python3")) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd -and ($cmd.Source -notlike "*WindowsApps*")) {
            $resolved = Test-Python39 -ExePath $cmd.Source
            if ($resolved) { return $resolved }
        }
    }
    return $null
}

$PythonExe = Resolve-Python
$LocalSetup = if ($PSScriptRoot) { Join-Path $PSScriptRoot "setup.py" } else { "" }

if ($PythonExe) {
    $TempDir = $null
    $SetupPath = $LocalSetup
    if (-not $SetupPath -or -not (Test-Path $SetupPath)) {
        $TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("pinlist-bootstrap-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
        New-Item -ItemType Directory -Path $TempDir -Force | Out-Null
        $SetupPath = Join-Path $TempDir "setup.py"
        Invoke-WebRequest -Uri $SetupUrl -OutFile $SetupPath -UseBasicParsing
    }

    try {
        $ArgsList = @("-B", $SetupPath)
        if (-not $SkipApp) { $ArgsList += "--install-app" }
        if ($ForceInstall) { $ArgsList += "--force-install" }
        if ($PortableDir) { $ArgsList += @("--portable-dir", $PortableDir) }
        if ($ReleaseTag) { $ArgsList += @("--release-tag", $ReleaseTag) }
        $JoinedClients = (($Client | Where-Object { $_ -and $_.Trim() }) -join ",")
        if ($JoinedClients) { $ArgsList += @("--client", $JoinedClients) }
        if ($HermesHome) { $ArgsList += @("--hermes-home", $HermesHome) }
        if ($Launch) { $ArgsList += "--launch" }
        if ($InsecureTls) { $ArgsList += "--insecure-tls" }
        if ($DryRun) {
            $ArgsList += "--dry-run"
        } else {
            $ArgsList += "--apply"
        }
        if ($Verify -or (-not $DryRun)) { $ArgsList += "--verify" }

        & $PythonExe @ArgsList
        $code = $LASTEXITCODE
        if ($code -ne 0) { exit $code }
    } finally {
        if ($TempDir -and (Test-Path $TempDir)) {
            Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    exit 0
}

if ($SkipApp) {
    [Console]::Error.WriteLine("Python 3.9+ was not found. Install Python 3.9+ to configure the Pinlist MCP bridge.")
    exit 1
}

Write-Host "Python 3.9+ not found; installing Pinlist Windows app only (install Python 3.9+ later to connect AI MCP clients)." -ForegroundColor Yellow
$ApiUrl = if ($ReleaseTag) { "https://api.github.com/repos/$Repo/releases/tags/$ReleaseTag" } else { "https://api.github.com/repos/$Repo/releases/latest" }
$Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ "User-Agent" = "Pinlist-Installer" }
$Asset = $Release.assets | Where-Object { $_.name -like "*-setup.exe" } | Select-Object -First 1
if (-not $Asset) {
    [Console]::Error.WriteLine("No Windows setup executable found in release $($Release.tag_name).")
    exit 1
}
if ($DryRun) {
    Write-Host "Dry-run: would download $($Asset.name) and run silent installer (/S)."
    exit 0
}
$WasRunning = [bool](Get-Process -Name "Pinlist" -ErrorAction SilentlyContinue)
$TempExe = Join-Path ([System.IO.Path]::GetTempPath()) $Asset.name
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $TempExe -UseBasicParsing
try {
    if ($Asset.digest -and $Asset.digest -like "sha256:*") {
        $ExpectedHash = $Asset.digest.Substring(7).ToLowerInvariant()
        $ActualHash = (Get-FileHash -Path $TempExe -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($ActualHash -ne $ExpectedHash) {
            [Console]::Error.WriteLine("SHA-256 verification failed for $($Asset.name): expected $ExpectedHash, got $ActualHash")
            exit 1
        }
    }
    $Proc = Start-Process -FilePath $TempExe -ArgumentList "/S" -Wait -PassThru
    if ($Proc.ExitCode -ne 0) {
        [Console]::Error.WriteLine("Pinlist installer exited with code $($Proc.ExitCode).")
        exit $Proc.ExitCode
    }
    Write-Host "Pinlist $($Release.tag_name) installed successfully." -ForegroundColor Green
    $Exe = Join-Path $env:LOCALAPPDATA "Pinlist\Pinlist.exe"
    if (($Launch -or $WasRunning) -and (Test-Path $Exe)) {
        Start-Process -FilePath $Exe
    }
} finally {
    Remove-Item -Path $TempExe -Force -ErrorAction SilentlyContinue
}
