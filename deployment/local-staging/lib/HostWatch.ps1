# Host watch (Owner 2026-12-22): once a minute update-agent.ps1 records facts about this
# host that the app cannot see from inside its container, for four purposes:
#   * <ControlDir>\host.json   - read by the app (read-only mount) for the admin alerts:
#                                disk space, backup age, Drive upload age, Tailscale.
#   * <StateDir>\host-watch.log - one line per CHANGE of GitHub reachability / Tailscale / Docker /
#                                container state, so the next outage can be explained.
#   * a restart of Docker Desktop itself when it hangs (D67, only once
#     install-docker-restart.ps1 has allowed it).
#   * restart of a hung backend or frontend container (Docker only restarts one that
#     exits, never one that is running but unhealthy).
# No secret, address, account or device name is read into these files. The functions here
# are pure so tests/Invoke-UpdateAgentTests.ps1 can exercise them.

Set-StrictMode -Version Latest

$Script:MepHostWatchLogMaxLines = 2000
$Script:MepHungAfterRuns = 3          # about 3 minutes unhealthy, after Docker's own retries
$Script:MepRestartCooldownMinutes = 15
$Script:MepMaxRestarts = 3             # within $MepRestartWindowHours: a lasting fault needs a person
$Script:MepRestartWindowHours = 6
$Script:MepDockerRestartTaskName = 'MEP Docker Restart'
$Script:MepDockerStuckMinutes = 10
$Script:MepDockerMaxRestarts = 2       # in 24 hours

function Get-MepNewestBackupTime {
    <# UTC time from the newest complete archive's own file name, or $null. #>
    param([AllowNull()] $FileNames)
    $names = @($FileNames | Where-Object { $_ })
    $times = foreach ($n in $names) {
        if ($n -cmatch '^mep-postgres-[a-z0-9]+-(\d{8}T\d{6}Z)\.dump\z' -and $names -ccontains "$n.manifest.json") { $Matches[1] }
    }
    $newest = @($times | Sort-Object -Descending) | Select-Object -First 1
    if (-not $newest) { return $null }
    $style = [Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal
    return [datetime]::ParseExact($newest, "yyyyMMdd'T'HHmmss'Z'", [Globalization.CultureInfo]::InvariantCulture, $style)
}

function Get-MepTailscaleState {
    <# 'online', 'offline' or 'unknown' from `tailscale status --json`. Nothing else is kept. #>
    param([AllowNull()] [string]$Json)
    try { $o = $Json | ConvertFrom-Json -ErrorAction Stop } catch { return 'unknown' }
    if ($null -eq $o -or $null -eq $o.PSObject.Properties['BackendState']) { return 'unknown' }
    if ("$($o.BackendState)" -cne 'Running') { return 'offline' }
    $self = if ($o.PSObject.Properties['Self']) { $o.Self } else { $null }
    if ($null -ne $self -and $self.PSObject.Properties['Online'] -and $self.Online -eq $false) { return 'offline' }
    return 'online'
}

function Get-MepToolAnswer {
    <#
    'ok', 'noanswer' (still silent at the time limit) or 'down' (it refused). A host busy
    with an update can leave Docker silent for minutes while every container keeps
    running, so silence is never recorded as "down" (2026-12-22).
    #>
    param([Parameter(Mandatory)] [hashtable]$Result)
    if ($Result.Ok) { return 'ok' }
    if ($Result['TimedOut']) { return 'noanswer' }
    return 'down'
}

function Get-MepTailscaleReport {
    <#
    What the app is told. One slow answer is not an outage: 'offline' from the second run
    on, and silence only after about ten minutes of it.
    #>
    param([Parameter(Mandatory)] [string]$State, [int]$OfflineRuns, [int]$SilentRuns)
    if ($State -ceq 'noanswer') { if ($SilentRuns -ge 10) { return 'offline' } else { return 'unknown' } }
    if ($State -ceq 'offline' -and $OfflineRuns -lt 2) { return 'unknown' }
    return $State
}

function Get-MepWatchSummary {
    <# The one-line state whose changes are logged. #>
    param([Parameter(Mandatory)] $Facts)
    return ('github={0} tailscale={1} docker={2} backend={3} frontend={4} postgres={5}' -f
        $Facts.internet, $Facts.tailscale, $Facts.docker, $Facts.backend, $Facts.frontend, $Facts.postgres)
}

function Test-MepSiteAnswers {
    <# $true for any HTTP answer, also an error page: then the containers are running. #>
    param([Parameter(Mandatory)] [int]$Port)
    try {
        $null = Invoke-WebRequest -Uri "http://localhost:$Port/api/v1/ready" -TimeoutSec 10 -SkipHttpErrorCheck -NoProxy -ErrorAction Stop
        return $true
    }
    catch { return $false }
}

function Test-MepDockerRestartDue {
    <#
    D67: Docker silent AND the site not answering, seen in every run for ten minutes, not
    asked for in the last 20 minutes (the task's own limit) and not twice already in 24 hours. A Docker that refuses ('down') was closed or
    is starting: that is left alone.
    #>
    param(
        [AllowNull()] $StuckSince,
        [int]$StuckRuns,
        [AllowNull()] $RestartTimes,
        [datetime]$Now = (Get-Date).ToUniversalTime()
    )
    if (-not $StuckSince -or $StuckRuns -lt 5) { return $false }
    if (($Now - ([datetime]$StuckSince).ToUniversalTime()).TotalMinutes -lt $Script:MepDockerStuckMinutes) { return $false }
    $ages = @(foreach ($t in @($RestartTimes | Where-Object { $_ })) { ($Now - ([datetime]$t).ToUniversalTime()).TotalMinutes })
    if (@($ages | Where-Object { $_ -lt 20 }).Count -gt 0) { return $false }
    $recent = @($ages | Where-Object { $_ -lt 24 * 60 })
    return ($recent.Count -lt $Script:MepDockerMaxRestarts)
}

function Get-MepHungContainer {
    <#
    .SYNOPSIS
    'backend', 'frontend' or $null: the container to restart now. Only when it has been
    unhealthy for several runs, PostgreSQL itself is healthy (restarting the app cannot
    cure a database problem), nothing was restarted recently, and restarting has not
    already been tried several times. Never PostgreSQL.
    #>
    param(
        [Parameter(Mandatory)] $Facts,
        [Parameter(Mandatory)] [hashtable]$UnhealthyRuns,
        [AllowNull()] $RestartTimes,
        [datetime]$Now = (Get-Date).ToUniversalTime()
    )
    if ($Facts.docker -cne 'ok' -or $Facts.postgres -cne 'healthy') { return $null }
    $ages = @(foreach ($t in @($RestartTimes | Where-Object { $_ })) { ($Now - ([datetime]$t).ToUniversalTime()).TotalMinutes })
    if (@($ages | Where-Object { $_ -lt $Script:MepRestartCooldownMinutes }).Count -gt 0) { return $null }
    if (@($ages | Where-Object { $_ -lt $Script:MepRestartWindowHours * 60 }).Count -ge $Script:MepMaxRestarts) { return $null }
    foreach ($name in 'backend', 'frontend') {
        if ($Facts.$name -ceq 'unhealthy' -and [int]$UnhealthyRuns[$name] -ge $Script:MepHungAfterRuns) { return $name }
    }
    return $null
}
