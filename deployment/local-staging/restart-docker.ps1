<#
.SYNOPSIS
Restarts Docker Desktop when it hangs (D67). Started by update-agent.ps1 through the
on-demand task that install-docker-restart.ps1 registers; may also be run by hand.

.DESCRIPTION
The agent runs in a background session that cannot open Docker Desktop on the signed-in
desktop, so this script runs in the signed-in user's session instead.

Takes no input. Does nothing while an install, update, backup or stop holds the deployment
lock, or when Docker or the site answers again. First `docker desktop restart`; if Docker
still does not answer, ends Docker Desktop and its own WSL machine and opens it again.
Containers come back by their restart policy. Never touches volumes, images, .env or backups.
#>
#Requires -Version 7.0
[CmdletBinding()]
param([string]$StateDir = 'C:\MEP\update-agent')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/Common.ps1')
. (Join-Path $PSScriptRoot 'lib/HostWatch.ps1')
$logPath = Join-Path $StateDir 'host-watch.log'

function Add-RestartLog {
    param([string]$Line)
    $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz', [Globalization.CultureInfo]::InvariantCulture)
    try { Add-Content -LiteralPath $logPath -Value "[$stamp] docker restart: $Line" -Encoding utf8 } catch { $null = $_ }
    Write-Host $Line
}

function Invoke-Limited {
    <# Runs a program for at most the given time; $true when it ended with exit code 0. #>
    param([Parameter(Mandatory)] [string]$FilePath, [Parameter(Mandatory)] [string[]]$Arguments, [Parameter(Mandatory)] [int]$Seconds)
    $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
    try {
        $p = Start-Process -FilePath $FilePath -ArgumentList $Arguments -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err -ErrorAction Stop
        $null = $p.Handle
        if (-not $p.WaitForExit($Seconds * 1000)) { try { $p.Kill($true) } catch { $null = $_ }; return $false }
        return ($p.ExitCode -eq 0)
    }
    catch { return $false }
    finally { Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue }
}

function Test-DockerAnswers { return (Invoke-Limited -FilePath 'docker' -Arguments @('info', '--format', '{{.ServerVersion}}') -Seconds 20) }

function Wait-DockerAnswers {
    param([Parameter(Mandatory)] [int]$Seconds)
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
        if (Test-DockerAnswers) { return $true }
        Start-Sleep -Seconds 5
    }
    return $false
}

$lock = $null
try { $lock = Enter-MepMutationLock } catch { Add-RestartLog 'skipped: an update, backup or stop is running'; exit 0 }
try {
    if (Test-DockerAnswers) { Add-RestartLog 'not needed: Docker answers again'; exit 0 }
    if (Test-MepSiteAnswers -Port (Get-ConfiguredHttpPort)) { Add-RestartLog 'not needed: the site answers'; exit 0 }

    Add-RestartLog 'started'
    $null = Invoke-Limited -FilePath 'docker' -Arguments @('desktop', 'restart', '--timeout', '120') -Seconds 150
    if (Wait-DockerAnswers -Seconds 60) { Add-RestartLog 'done'; exit 0 }

    Add-RestartLog 'the ordinary restart did not help; closing Docker Desktop and opening it again'
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path -LiteralPath $exe)) { Add-RestartLog 'FAILED: Docker Desktop.exe was not found'; exit 1 }
    Get-Process -Name 'Docker Desktop', 'com.docker.backend', 'com.docker.build' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    # Docker's own machine only, never `wsl --shutdown`.
    $null = Invoke-Limited -FilePath 'wsl.exe' -Arguments @('--terminate', 'docker-desktop') -Seconds 30
    Start-Process -FilePath $exe
    if (Wait-DockerAnswers -Seconds 300) { Add-RestartLog 'done'; exit 0 }
    Add-RestartLog 'FAILED: Docker still does not answer; restart Windows'
    exit 1
}
catch { Add-RestartLog "FAILED: $($_.Exception.Message)"; exit 1 }
finally { Exit-MepMutationLock $lock }
