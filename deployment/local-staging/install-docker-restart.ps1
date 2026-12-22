<#
.SYNOPSIS
D67: allow, remove or inspect the automatic restart of a hung Docker Desktop.

.DESCRIPTION
-Install registers an on-demand task that runs restart-docker.ps1 in the signed-in
user's own session, without a password and without extra rights. It has no schedule: only
update-agent.ps1 starts it, when Docker is silent AND the site does not answer for five
minutes, at most twice in 24 hours. It works only while that user is signed in to Windows,
as Docker Desktop itself does.

.EXAMPLE
.\install-docker-restart.ps1 -Install
.\install-docker-restart.ps1 -Remove
.\install-docker-restart.ps1            # status
#>
#Requires -Version 7.0
[CmdletBinding()]
param([switch]$Install, [switch]$Remove, [string]$StateDir = 'C:\MEP\update-agent')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/Common.ps1')
. (Join-Path $PSScriptRoot 'lib/Schedule.ps1')
. (Join-Path $PSScriptRoot 'lib/HostWatch.ps1')

try {
    if ($Install -and $Remove) { throw 'Specify -Install or -Remove, not both.' }
    $existing = Get-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -ErrorAction SilentlyContinue
    if ($Remove) {
        if ($existing) { Unregister-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -Confirm:$false }
        Write-Host 'Automatic Docker restart: OFF' -ForegroundColor Yellow
        exit 0
    }
    if ($Install) {
        # A task registered by an elevated window may not be startable by the ordinary agent.
        $me = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        if ($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'Run this in an ordinary PowerShell window, not "Run as administrator".'
        }
        $script = Join-Path $PSScriptRoot 'restart-docker.ps1'
        if (-not (Test-Path -LiteralPath $script)) { throw "restart-docker.ps1 not found at $script" }
        $action = New-ScheduledTaskAction -Execute (Get-MepPwshPath) `
            -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$script`" -StateDir `"$StateDir`"" -WorkingDirectory $PSScriptRoot
        $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -Priority 5   # the default (7) would leave Docker Desktop below normal
        Register-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -Action $action -Principal $principal -Settings $settings `
            -Description 'Runs deployment/local-staging/restart-docker.ps1 when update-agent.ps1 finds Docker hung (D67).' -Force -ErrorAction Stop | Out-Null
        if ($null -eq (Get-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -ErrorAction SilentlyContinue)) { throw 'The task was not found after registering.' }
        Write-Host 'Automatic Docker restart: ON (nothing was restarted now)' -ForegroundColor Green
        exit 0
    }
    if ($existing) { Write-Host "Automatic Docker restart: ON ($($existing.State))" -ForegroundColor Green }
    else { Write-Host 'Automatic Docker restart: OFF. Run .\install-docker-restart.ps1 -Install' -ForegroundColor Yellow }
    exit 0
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
