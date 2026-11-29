# PR24D: register the existing backup.ps1 with Windows Task Scheduler so a
# backup happens on a cadence instead of only when an operator remembers.
#
# The real Windows validation (docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md)
# recorded RPO <= 1 hour as NOT PROVEN, for the plain reason that no
# scheduled backup existed: both backups taken were operator-initiated. An
# hourly schedule is the smallest thing that can make that claim provable.
#
# This module only ever SCHEDULES the existing entry script. It contains no
# second backup implementation, no alternative retention policy, and no way
# to bypass the mutation lock: every run goes through .\backup.ps1, which
# takes the same lock as install/update/stop and fails closed if another
# operation owns it.

$Script:BackupTaskName = 'MEP Local Staging Backup'
$Script:BackupTaskPath = '\'

function Get-MepBackupTaskName {
    return $Script:BackupTaskName
}

function Get-MepPwshPath {
    <#
    .SYNOPSIS
    Absolute path to the PowerShell 7 executable the scheduled task must
    run.

    .DESCRIPTION
    Explicitly pwsh, never powershell.exe. Under Windows PowerShell 5.1
    `$ErrorActionPreference = 'Stop'` turns `docker compose`'s ordinary
    stderr progress lines into terminating errors, so a task launched with
    5.1 would fail every hour with a message that is not an error at all
    ("Container mep-local-staging-postgres-1 Running"). That cost real
    operator time once already; a schedule that does it unattended, hourly,
    would be worse.
    #>
    # A persisted task path must be stable and launchable by Task Scheduler in
    # a non-interactive "run whether logged on or not" session. The Microsoft
    # Store (MSIX) build lives under ...\WindowsApps\Microsoft.PowerShell_<ver>_...
    # which changes on every Store update and cannot be launched from such a
    # session (task result 0x80070002, file not found). So: MSI path first,
    # then anything that is not under WindowsApps.
    $pf = $env:ProgramFiles
    if (-not $pf) { $pf = ${env:ProgramW6432} }
    if ($pf) {
        $msi = Join-Path $pf 'PowerShell\7\pwsh.exe'
        if (Test-Path -LiteralPath $msi) { return $msi }
    }

    $current = (Get-Process -Id $PID -ErrorAction SilentlyContinue).Path
    if ($current -and (Split-Path -Leaf $current) -in @('pwsh', 'pwsh.exe') -and -not (Test-MepStorePwshPath $current)) {
        return $current
    }
    $command = Get-Command -Name 'pwsh' -CommandType Application -All -ErrorAction SilentlyContinue |
        Where-Object { -not (Test-MepStorePwshPath $_.Source) } |
        Select-Object -First 1
    if ($command) { return $command.Source }
    throw (New-MepFailure (Get-MepStorePwshAction -Problem 'No stable (non-Store) PowerShell 7 was found, so a scheduled backup cannot be registered against it. / ไม่พบ PowerShell 7 แบบติดตั้งถาวร (ไม่ใช่ Microsoft Store) จึงลงทะเบียนงานสำรองข้อมูลไม่ได้'))
}

function Test-MepStorePwshPath {
    param([string]$Path)
    return [bool]($Path -and (($Path -replace '/', '\') -like '*\WindowsApps\*'))
}

function Get-MepStorePwshAction {
    param([string]$Problem)
    return @"
$Problem
ACTION: ติดตั้ง PowerShell 7 แบบ MSI / install the MSI build:
  winget install --id Microsoft.PowerShell --source winget
(installs to C:\Program Files\PowerShell\7), then rerun .\schedule-backup.ps1 -Install.
The task must run pwsh (not powershell.exe, not the Store/WindowsApps build).
"@
}

function Get-MepBackupScriptPath {
    $path = Join-Path $Script:DeploymentRoot 'backup.ps1'
    if (-not (Test-Path -LiteralPath $path)) {
        throw (New-MepFailure "backup.ps1 was not found at $path; refusing to register a schedule that would point at nothing.")
    }
    return $path
}

# Minute-of-hour the hourly run starts at. NOT :00 or :30 -- the other tools
# on this host (Nsmart Realtime, NsmartPMCAL, NsmartRepair) hit N Smart at
# those marks, and a backup must not compete with them. :15 is the choice.
$Script:BackupStartMinute = 15

function Get-MepNextBackupStart {
    <#
    .SYNOPSIS
    The first :15 past the hour that is at least 2 minutes away. Pure, so
    the "never :00 or :30" rule is testable.
    #>
    param([datetime]$Now = (Get-Date))
    $candidate = $Now.Date.AddHours($Now.Hour).AddMinutes($Script:BackupStartMinute)
    while ($candidate -lt $Now.AddMinutes(2)) { $candidate = $candidate.AddHours(1) }
    return $candidate
}

function Get-MepBackupSchedule {
    <#
    .SYNOPSIS
    The registered task, or $null. Never throws merely because the task
    does not exist -- "not scheduled" is a normal state to report.
    #>
    return Get-ScheduledTask -TaskName $Script:BackupTaskName -ErrorAction SilentlyContinue
}

function Register-MepScheduledTaskChecked {
    <#
    .SYNOPSIS
    Registers a scheduled task and only returns once Get-ScheduledTask proves
    it exists. Register-ScheduledTask can emit a NON-terminating error (wrong
    Windows password) and carry on, so callers used to print "registered" for
    a task that was never created. -ErrorAction Stop plus the read-back make
    failure terminal. The password is never logged or echoed.
    #>
    param(
        [Parameter(Mandatory)] [string]$TaskName,
        [Parameter(Mandatory)] $Action,
        [Parameter(Mandatory)] $Trigger,
        [Parameter(Mandatory)] $Settings,
        [Parameter(Mandatory)] [string]$User,
        [Parameter(Mandatory)] [string]$Password,
        [string]$Description = ''
    )
    try {
        Register-ScheduledTask -TaskName $TaskName `
            -Action $Action -Trigger $Trigger -Settings $Settings `
            -User $User -Password $Password -RunLevel Limited `
            -Description $Description -Force -ErrorAction Stop | Out-Null
    }
    catch {
        throw (New-MepFailure ("ลงทะเบียนไม่สำเร็จ: รหัสผ่าน Windows ไม่ถูกต้อง หรือสิทธิ์ไม่พอ (ถ้าล็อกอินด้วย PIN ให้ใช้รหัสผ่านจริงของบัญชี) / Registration failed: the Windows password is wrong or the account cannot register tasks (if you sign in with a PIN, use the real account password). Windows said: " + $_.Exception.Message))
    }
    if ($null -eq (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
        throw (New-MepFailure 'ลงทะเบียนไม่สำเร็จ: ตรวจไม่พบงานหลังลงทะเบียน / Registration failed: the task was not found after registering.')
    }
}

function Register-MepBackupSchedule {
    <#
    .SYNOPSIS
    Creates (or replaces) the recurring backup task.

    .PARAMETER IntervalHours
    How often to back up. Defaults to 1, which is what makes an RPO of one
    hour achievable at all; a larger value is a deliberate, stated
    weakening of that target.
    #>
    param(
        [int]$IntervalHours = 1,
        [Parameter(Mandatory)] [securestring]$Password,
        [string]$UserName = "$env:USERDOMAIN\$env:USERNAME"
    )

    if ($IntervalHours -lt 1 -or $IntervalHours -gt 24) {
        throw (New-MepFailure "IntervalHours must be between 1 and 24; got $IntervalHours.")
    }

    $pwshPath = Get-MepPwshPath
    $backupScript = Get-MepBackupScriptPath

    # -NonInteractive and a hidden window: this runs unattended, and must
    # never block on a prompt or flash a console at the operator every hour.
    $action = New-ScheduledTaskAction -Execute $pwshPath `
        -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -File `"$backupScript`"" `
        -WorkingDirectory $Script:DeploymentRoot

    # Starts at the next :15 and repeats from there, indefinitely -- see
    # $Script:BackupStartMinute for why not :00/:30.
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-MepNextBackupStart) `
        -RepetitionInterval (New-TimeSpan -Hours $IntervalHours)

    # IgnoreNew, not Parallel: a slow backup must never have the next hour's
    # run stack on top of it. backup.ps1 would fail closed on the mutation
    # lock anyway, but not even starting is cleaner than an hourly failure
    # in the log.
    #
    # ExecutionTimeLimit is deliberately shorter than a day but longer than
    # any plausible backup, so a wedged run is reaped rather than blocking
    # every subsequent one.
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew `
        -StartWhenAvailable `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Hours 2)

    # PR25A: "run whether the user is logged on or not". Registering with the
    # Windows account's PASSWORD (as the Owner's other tools on this host are
    # registered) makes Task Scheduler start the task in a non-interactive
    # session, so it fires at :15 even when nobody is signed in. The plain
    # password exists only for this one call and is cleared in finally; it is
    # never logged, echoed or stored by us (Windows keeps it in its own
    # credential store).
    #
    # Why not S4U (no password): S4U tasks get a logon token without network
    # credentials and without the user's cached secrets, and nothing in this
    # repository can prove the Docker CLI still reaches Docker Desktop's pipe
    # and the user's ~/.docker config under it. Password registration is the
    # arrangement already in use on this host. Docker Desktop itself must be
    # running (it starts when the account signs in at boot); see the runbook.
    $plain = $null
    try {
        $plain = [System.Net.NetworkCredential]::new('', $Password).Password
        Register-MepScheduledTaskChecked -TaskName $Script:BackupTaskName `
            -Action $action -Trigger $trigger -Settings $settings `
            -User $UserName -Password $plain `
            -Description "Runs deployment/local-staging/backup.ps1 (local backup + Google Drive upload) every $IntervalHours hour(s). Registered by schedule-backup.ps1."
    }
    finally {
        $plain = $null
    }

    Write-InstallLog -Phase 'schedule' -Message "Backup schedule registered (interval_hours=$IntervalHours, task='$Script:BackupTaskName')."
    return $IntervalHours
}

function Unregister-MepBackupSchedule {
    <#
    .SYNOPSIS
    Removes the task. Scoped to exactly the task this module registers --
    never a wildcard, never another task.
    #>
    $existing = Get-MepBackupSchedule
    if ($null -eq $existing) {
        Write-Host 'No backup schedule is registered; nothing to remove.'
        return $false
    }
    Unregister-ScheduledTask -TaskName $Script:BackupTaskName -Confirm:$false
    Write-InstallLog -Phase 'schedule' -Message "Backup schedule removed (task='$Script:BackupTaskName')."
    return $true
}

function Show-MepBackupScheduleStatus {
    <#
    .SYNOPSIS
    Reports whether a schedule exists and, if it does, whether it is
    actually succeeding. A registered task that fails every hour is worse
    than no task, because it looks like coverage.
    #>
    $task = Get-MepBackupSchedule
    if ($null -eq $task) {
        Write-Host 'Backup schedule: NOT REGISTERED' -ForegroundColor Yellow
        Write-Host '  Run .\schedule-backup.ps1 -Install to back up automatically.'
        Write-Host '  Until then every backup is manual, and an RPO target cannot be claimed.'
        return $false
    }

    Write-Host "Backup schedule: REGISTERED ($($task.State))" -ForegroundColor Green
    $execute = $null
    try { $execute = @($task.Actions)[0].Execute } catch { $execute = $null }
    if ($execute) {
        $execute = [Environment]::ExpandEnvironmentVariables(([string]$execute).Trim('"'))
        if ((Test-MepStorePwshPath $execute) -or -not (Test-Path -LiteralPath $execute)) {
            Write-Host "  WARNING: the task runs '$execute', which is a Microsoft Store (WindowsApps) path or does not exist." -ForegroundColor Red
            Write-Host (Get-MepStorePwshAction -Problem 'Task Scheduler cannot launch this path (last result 0x80070002 = file not found). / Task Scheduler เปิดไฟล์นี้ไม่ได้') -ForegroundColor Yellow
        }
    }
    $info = Get-ScheduledTaskInfo -TaskName $Script:BackupTaskName -ErrorAction SilentlyContinue
    if ($info) {
        Write-Host "  Last run:  $($info.LastRunTime)"
        Write-Host "  Next run:  $($info.NextRunTime)"
        # Task Scheduler informational codes are not failures: 0x41301 means
        # the task is running right now, 0x41303 that it has never run.
        $result = [int64]$info.LastTaskResult
        if ($result -eq 0) {
            Write-Host "  Last result: SUCCESS" -ForegroundColor Green
        }
        elseif ($result -eq 267009) {
            Write-Host "  Last result: RUNNING (กำลังรันอยู่)" -ForegroundColor Cyan
        }
        elseif ($result -eq 267011) {
            Write-Host "  Last result: NOT RUN YET" -ForegroundColor Yellow
        }
        elseif ($result -eq 267008) {
            Write-Host "  Last result: READY (SCHED_S_TASK_READY, not a failure)"
        }
        elseif ($result -eq 267014) {
            Write-Host "  Last result: FAILED (terminated, code $result)" -ForegroundColor Red
            Write-Host '  A registered schedule that fails is not backup coverage. Check logs/install-operations.log.' -ForegroundColor Yellow
        }
        else {
            Write-Host "  Last result: FAILED (code $result)" -ForegroundColor Red
            Write-Host '  A registered schedule that fails is not backup coverage. Check logs/install-operations.log.' -ForegroundColor Yellow
        }
    }
    Write-Host '  Off-host copy: run .\drive-backup.ps1 -Status (a Drive failure does not fail this task).'
    return $true
}
