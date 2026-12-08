<#
.SYNOPSIS
D45: register, remove, or inspect the host update agent (update-agent.ps1) that
powers Settings > "อัพเดทระบบ".

.DESCRIPTION
-Install creates the shared folder (default C:\MEP\update-control, the folder
compose.yml mounts into the backend as /mep-update), restricts it to SYSTEM,
Administrators and the task account where Windows allows, and registers a Task
Scheduler job that runs update-agent.ps1 every minute, whether or not anyone is
logged in (same password-registration arrangement as schedule-backup.ps1; the
password is passed straight to Task Scheduler and never stored or logged).

The task runs the agent with fixed arguments only. The agent never reads a path,
command or argument from the folder's request file. -Remove deletes the task only;
the folder, backups, .env and volumes are never touched.

After the first install, no restart is needed when the stack was updated to this version with
update-online.ps1 (it already recreated the backend with the mount); otherwise restart with .\start.ps1 so the
backend container gets the /mep-update mount.

.EXAMPLE
.\install-update-agent.ps1 -Install
.\install-update-agent.ps1 -Remove
.\install-update-agent.ps1            # status
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$Remove,
    [string]$ControlDir = 'C:\MEP\update-control',
    # The agent's AUTHORITATIVE state lives here, outside any container mount.
    [string]$StateDir = 'C:\MEP\update-agent',
    [string]$UserName = "$env:USERDOMAIN\$env:USERNAME"
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/Common.ps1')
. (Join-Path $PSScriptRoot 'lib/Schedule.ps1')
. (Join-Path $PSScriptRoot 'lib/UpdateAgent.ps1')

Write-Host ''
Write-Host '=== Medical Equipment Pool -- Update Agent (D45) ===' -ForegroundColor Cyan

function Initialize-MepUpdateControlDir {
    param([Parameter(Mandatory)] [string]$Path, [Parameter(Mandatory)] [string]$User)
    if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Path $Path -Force | Out-Null }
    try {
        # Best effort: no inherited "Users" write access. SYSTEM, Administrators and
        # the task account keep full control. The backend container only gets
        # requests\ read-write (compose.yml); the agent's own re-verification against GitHub
        # is the real trust boundary, not these ACLs.
        $acl = Get-Acl -LiteralPath $Path
        $acl.SetAccessRuleProtection($true, $false)
        foreach ($id in @('NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators', $User)) {
            $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
                $id, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
            $acl.AddAccessRule($rule)
        }
        Set-Acl -LiteralPath $Path -AclObject $acl
    }
    catch {
        Write-Host "  (could not tighten folder permissions: $($_.Exception.Message))" -ForegroundColor Yellow
    }
}

try {
    if ($Install -and $Remove) { throw 'Specify -Install or -Remove, not both.' }
    $existing = Get-ScheduledTask -TaskName $Script:MepUpdateTaskName -ErrorAction SilentlyContinue

    if ($Remove) {
        if ($existing) {
            Unregister-ScheduledTask -TaskName $Script:MepUpdateTaskName -Confirm:$false
            Write-Host 'Update agent task removed. The folder was not touched.' -ForegroundColor Green
        }
        else { Write-Host 'No update agent task is registered; nothing to remove.' }
        exit 0
    }

    if ($Install) {
        $agent = Join-Path $PSScriptRoot 'update-agent.ps1'
        if (-not (Test-Path -LiteralPath $agent)) { throw "update-agent.ps1 not found at $agent" }
        Initialize-MepUpdateControlDir -Path $ControlDir -User $UserName
        Initialize-MepUpdateControlDir -Path $StateDir -User $UserName
        # The only folder the backend container may write (mounted read-write; the rest of
        # $ControlDir is mounted read-only into it).
        $requestsDir = Join-Path $ControlDir 'requests'
        if (-not (Test-Path -LiteralPath $requestsDir)) { New-Item -ItemType Directory -Path $requestsDir -Force | Out-Null }
        $securePassword = Read-Host -Prompt "Windows password for $UserName (needed so the task runs when no one is logged in)" -AsSecureString
        $action = New-ScheduledTaskAction -Execute (Get-MepPwshPath) `
            -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$agent`" -ControlDir `"$ControlDir`" -StateDir `"$StateDir`"" `
            -WorkingDirectory $PSScriptRoot
        $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
        $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
            -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3)
        $plain = $null
        try {
            $plain = [System.Net.NetworkCredential]::new('', $securePassword).Password
            Register-MepScheduledTaskChecked -TaskName $Script:MepUpdateTaskName -Action $action -Trigger $trigger `
                -Settings $settings -User $UserName -Password $plain `
                -Description 'Runs deployment/local-staging/update-agent.ps1 every minute (D45). Registered by install-update-agent.ps1.'
        }
        finally { $plain = $null }
        Write-Host "Update agent registered (every minute). Control folder: $ControlDir" -ForegroundColor Green
        Write-Host 'If this version was installed with update-online.ps1, no restart is needed. Do NOT run .\update.ps1 for this (it rebuilds locally).' -ForegroundColor Yellow
        exit 0
    }

    if ($existing) { Write-Host "Update agent: REGISTERED ($($existing.State)); folder $ControlDir" -ForegroundColor Green }
    else { Write-Host 'Update agent: NOT REGISTERED. Run .\install-update-agent.ps1 -Install' -ForegroundColor Yellow }
    exit 0
}
catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
