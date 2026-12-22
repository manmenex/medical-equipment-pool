<#
.SYNOPSIS
D45: host-side update agent. Run every minute by Task Scheduler
(install-update-agent.ps1). Lets an administrator update the app from
Settings > "อัพเดทระบบ" instead of typing the update command on this host.

.DESCRIPTION
TRUST MODEL. The backend container can write only <ControlDir>\requests\ (the
rest of the shared folder is mounted read-only into it, and the agent never
trusts anything in the shared folder anyway):
  * The AUTHORITATIVE published version lives in <StateDir>\state.json, outside
    any mount. <ControlDir>\available.json is a display-only copy.
  * A request is acted on only when its sha is a 40-hex string equal to the
    authoritative state AND equal to the base-branch head that GitHub verifies as
    deployable RIGHT NOW. Nothing else in the file (paths, commands, arguments)
    is ever used.

Each run (single instance, lock file in StateDir):
  1. Reads the branch head from git's public ref listing (a hint only). When it is
     new (or every ~10 minutes without a hint) asks GitHub's public REST API and
     publishes the head only when: its prebuilt-image builds succeeded, it is the
     merge commit of a merged PR, and that PR's head has all 18 required CI checks
     completed green (>100 runs fails closed).
  2. Downloads the published version's images ahead of time, 00:00-02:59 only (docker pull only: the
     running system is not touched), and removes old prebuilt images of this app.
  3. Watches for a request until the next scheduled run (~50 s), so a press on the
     button is picked up in seconds. If requests\request.json exists: it is consumed (deleted), re-verified as
     above, then status=running, the commit's ZIP is downloaded from the fixed
     public URL and .\update-online.ps1 -SourceZip -Version -Force runs with
     FIXED parameters. Output (secret-scrubbed) goes to update.log; status ends
     succeeded/failed with the exit code.
Each run also records the host's health and restarts a hung app container
(lib/HostWatch.ps1).
It never touches volumes, .env or backups; update-online.ps1 owns those rules.

Shared folder files (default C:\MEP\update-control): requests\request.json is
written by the app; available.json, status.json, update.log by this agent only.

Out of scope: automatic (unrequested) updates, rollback, updating this agent.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$ControlDir = $(if ($env:MEP_UPDATE_CONTROL_DIR) { $env:MEP_UPDATE_CONTROL_DIR } else { 'C:\MEP\update-control' }),
    [string]$StateDir = 'C:\MEP\update-agent',
    [string]$Branch = 'claude/medical-equipment-pool-0c7fz0',
    [int]$CheckIntervalMinutes = 10,
    [int]$WatchSeconds = 50
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/Common.ps1')
. (Join-Path $PSScriptRoot 'lib/UpdateAgent.ps1')
. (Join-Path $PSScriptRoot 'lib/HostWatch.ps1')

function Get-MepGitHubJson {
    param([Parameter(Mandatory)] [string]$Path)
    # Unauthenticated: the repository is public. No token is ever used or stored.
    return Invoke-RestMethod -Uri "https://api.github.com/repos/$Script:MepUpdateRepo/$Path" `
        -Headers @{ 'Accept' = 'application/vnd.github+json'; 'User-Agent' = 'mep-update-agent' } `
        -TimeoutSec 30 -ErrorAction Stop
}

function Get-MepHeadHint {
    # Never fails the run: without a hint the REST API interval applies.
    try {
        $r = Invoke-WebRequest -Uri "https://github.com/$Script:MepUpdateRepo.git/info/refs?service=git-upload-pack" `
            -Headers @{ 'User-Agent' = 'mep-update-agent' } -TimeoutSec 15 -ErrorAction Stop
        $text = if ($r.Content -is [byte[]]) { [Text.Encoding]::ASCII.GetString($r.Content) } else { "$($r.Content)" }
        return Get-MepHeadFromRefs -Text $text -Branch $Branch
    }
    catch { return $null }
}

function Invoke-AgentTool {
    <# A program with a time limit. Returns @{ Ok; Output }; never throws. Arguments are fixed or 40-hex derived. #>
    param([Parameter(Mandatory)] [string[]]$Arguments, [int]$TimeoutSeconds = 30, [switch]$YieldToRequest, [string]$FilePath = 'docker')
    $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
    try {
        $p = Start-Process -FilePath $FilePath -ArgumentList $Arguments -NoNewWindow -PassThru `
            -RedirectStandardOutput $out -RedirectStandardError $err -ErrorAction Stop
        $null = $p.Handle   # keeps ExitCode readable after exit
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while (-not $p.WaitForExit(1000)) {
            # An administrator who pressed the button must not wait for a download ahead;
            # the update pulls the rest itself (finished layers are kept).
            $yield = $YieldToRequest -and (Test-Path -LiteralPath $requestPath -PathType Leaf)
            if (-not $yield -and $clock.Elapsed.TotalSeconds -lt $TimeoutSeconds) { continue }
            try { $p.Kill($true) } catch { $null = $_ }
            return @{ Ok = $false; Output = @(); TimedOut = (-not $yield) }
        }
        $p.WaitForExit()
        return @{ Ok = ($p.ExitCode -eq 0); Output = @(Get-Content -LiteralPath $out) }
    }
    catch { return @{ Ok = $false; Output = @() } }
    finally { Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue }
}

function Invoke-AgentHostWatch {
    <# See lib/HostWatch.ps1. Never throws: watching must not stop updates from working. #>
    param([AllowNull()] [string]$Hint)
    try {
        # Tolerates a missing, partial or older file: every value has a default.
        $prev = Read-MepJsonFile $watchPath
        $get = { param($Name, $Default) if ($prev -is [pscustomobject] -and $prev.PSObject.Properties[$Name] -and $null -ne $prev.$Name) { $prev.$Name } else { $Default } }
        $runs = @{ backend = [int](& $get 'unhealthy_backend' 0); frontend = [int](& $get 'unhealthy_frontend' 0) }
        $tsOffline = [int](& $get 'tailscale_offline_runs' 0)
        $tsSilent = [int](& $get 'tailscale_silent_runs' 0)
        $lastSummary = "$(& $get 'summary' '')"
        $restarts = @(& $get 'restarts' @())      # start times, newest last
        $restartedAt = & $get 'last_restart_at' $null
        $restarted = & $get 'last_restarted' $null
        $stuckSince = & $get 'docker_stuck_since' $null
        $stuckRuns = [int](& $get 'docker_stuck_runs' 0)
        $dockerRestarts = @(& $get 'docker_restarts' @())

        $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($PSScriptRoot))
        $files = @(Get-ChildItem -LiteralPath $Script:BackupRoot -Filter 'mep-postgres-*' -File -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
        $backupAt = Get-MepNewestBackupTime -FileNames $files
        $upload = Read-MepJsonFile (Join-Path $Script:BackupRoot '.drive-upload-state.json')
        $uploadAt = if ($upload -and $upload.PSObject.Properties['last_success_at']) { $upload.last_success_at } else { $null }

        $ts = Get-Command 'tailscale.exe' -ErrorAction SilentlyContinue
        $tsPath = if ($ts) { $ts.Source } else { 'C:\Program Files\Tailscale\tailscale.exe' }
        $tailscale = 'none'
        if (Test-Path -LiteralPath $tsPath) {
            $r = Invoke-AgentTool -FilePath $tsPath -Arguments @('status', '--json', '--peers=false') -TimeoutSeconds 10
            $tailscale = switch (Get-MepToolAnswer $r) {
                'ok' { Get-MepTailscaleState -Json ($r.Output -join "`n") }
                'noanswer' { 'noanswer' }
                default { 'offline' }
            }
        }
        $tsSilent = if ($tailscale -ceq 'noanswer') { $tsSilent + 1 } else { 0 }
        # Silence says nothing about an outage seen before it: that count is kept.
        if ($tailscale -ceq 'offline') { $tsOffline++ } elseif ($tailscale -cne 'noanswer') { $tsOffline = 0 }

        $facts = [pscustomobject]@{
            internet = $(if ($Hint) { 'ok' } else { 'unreachable' }); tailscale = $tailscale
            docker = Get-MepToolAnswer (Invoke-AgentTool -Arguments @('info', '--format', '{{.ServerVersion}}') -TimeoutSeconds 20)
            backend = 'unknown'; frontend = 'unknown'; postgres = 'unknown'
        }
        if ($facts.docker -ceq 'ok') {
            foreach ($name in 'backend', 'frontend', 'postgres') {
                $listed = Invoke-AgentTool -Arguments @('ps', '-aq', '--filter', "label=com.docker.compose.project=$Script:ComposeProjectName", '--filter', "label=com.docker.compose.service=$name", '--filter', 'label=com.docker.compose.oneoff=False')
                if (-not $listed.Ok) { continue }
                $id = @($listed.Output) | Select-Object -First 1
                $facts.$name = 'missing'
                if ("$id" -cnotmatch '^[0-9a-f]{12,64}\z') { continue }
                $r = Invoke-AgentTool -Arguments @('inspect', '--format', '{{.State.Status}}/{{.State.Health.Status}}', "$id")
                $parts = @("$(@($r.Output) | Select-Object -First 1)".Split('/'))
                $state = $parts[0]
                $health = if ($parts.Count -gt 1) { $parts[1] } else { '' }
                $facts.$name = if ($state -ceq 'running' -and $health) { $health } elseif ($state) { $state } else { 'unknown' }
                $containerIds[$name] = "$id"
            }
        }
        # Runs count only while the database is healthy: right after a database outage the
        # app has not been probed again yet and will recover by itself.
        foreach ($name in 'backend', 'frontend') {
            $runs[$name] = if ($facts.postgres -ceq 'healthy' -and $facts.$name -ceq 'unhealthy') { $runs[$name] + 1 } else { 0 }
        }

        # Asked only while Docker is silent: a site that still answers needs no restart.
        if ($facts.docker -ceq 'noanswer' -and -not (Test-MepSiteAnswers -Port (Get-ConfiguredHttpPort))) {
            if (-not $stuckSince) { $stuckSince = & $nowIso; Add-WatchLog 'Docker is silent and the site does not answer' }
            $stuckRuns++
        }
        else { $stuckSince = $null; $stuckRuns = 0 }

        $summary = Get-MepWatchSummary -Facts $facts
        if ($summary -cne $lastSummary) { Add-WatchLog $summary }

        $save = {
            Write-MepJsonAtomic -Path $watchPath -Object ([ordered]@{
                    summary = $summary; unhealthy_backend = $runs.backend; unhealthy_frontend = $runs.frontend
                    tailscale_offline_runs = $tsOffline; tailscale_silent_runs = $tsSilent
                    restarts = @($restarts); last_restart_at = $restartedAt; last_restarted = $restarted
                    docker_stuck_since = $stuckSince; docker_stuck_runs = $stuckRuns; docker_restarts = @($dockerRestarts)
                })
        }
        # An administrator's update request goes first; the next run looks again.
        $waiting = Test-Path -LiteralPath $requestPath -PathType Leaf
        $hung = if ($waiting) { $null } else { Get-MepHungContainer -Facts $facts -UnhealthyRuns $runs -RestartTimes $restarts }
        if ($hung) {
            # The shared lock: never during an install, update, backup or stop.
            $m = $null
            try { $m = Enter-MepMutationLock } catch { Add-WatchLog "the hung $hung container was not restarted: the deployment lock is held" }
            if ($m) {
                try {
                    # Recorded first: if this cannot be written (full disk) nothing is
                    # restarted, so the limits always hold.
                    $restarts = @(@($restarts) + (& $nowIso) | Select-Object -Last $Script:MepMaxRestarts)
                    $runs[$hung] = 0
                    & $save
                    if ((Invoke-AgentTool -Arguments @('restart', $containerIds[$hung]) -TimeoutSeconds 90).Ok) {
                        $restartedAt = & $nowIso; $restarted = $hung
                        Add-WatchLog "restarted the hung $hung container"
                    }
                    else { Add-WatchLog "restarting the hung $hung container FAILED" }
                }
                finally { Exit-MepMutationLock $m }
            }
        }
        if (-not $waiting -and (Test-MepDockerRestartDue -StuckSince $stuckSince -StuckRuns $stuckRuns -RestartTimes $dockerRestarts)) {
            # The lock is per Windows session: looked at here for background jobs (backup, this
            # agent's updates) and again by restart-docker.ps1 for work on the signed-in desktop.
            $m = $null
            try { $m = Enter-MepMutationLock } catch { Add-WatchLog 'Docker was not restarted: the deployment lock is held' }
            if ($m) {
                Exit-MepMutationLock $m
                if (-not (Get-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -ErrorAction SilentlyContinue)) {
                    if ($stuckRuns % 10 -eq 0) { Add-WatchLog 'Docker was not restarted: not allowed yet (install-docker-restart.ps1 -Install)' }
                }
                else {
                    # Recorded first, so the limit holds whatever happens next.
                    $dockerRestarts = @(@($dockerRestarts) + (& $nowIso) | Select-Object -Last $Script:MepDockerMaxRestarts)
                    $stuckSince = $null; $stuckRuns = 0
                    & $save
                    try {
                        Start-ScheduledTask -TaskName $Script:MepDockerRestartTaskName -ErrorAction Stop
                        $restartedAt = & $nowIso; $restarted = 'docker'
                        Add-WatchLog 'asked for a restart of the hung Docker Desktop'
                    }
                    catch { Add-WatchLog "asking for a Docker restart FAILED: $($_.Exception.Message)" }
                }
            }
        }
        & $save
        Write-MepJsonAtomic -Path $hostPath -Object ([ordered]@{
                checked_at = (& $nowIso)
                disk_free_bytes = $drive.AvailableFreeSpace; disk_total_bytes = $drive.TotalSize
                last_backup_at = $(if ($backupAt) { $backupAt.ToString('o') } else { $null })
                last_upload_at = $uploadAt
                tailscale = (Get-MepTailscaleReport -State $tailscale -OfflineRuns $tsOffline -SilentRuns $tsSilent); internet = $facts.internet
                last_restart_at = $restartedAt; last_restarted = $restarted
            })
    }
    catch {
        try { Add-WatchLog "watch failed: $($_.Exception.Message)" } catch { $null = $_ }
    }
}

function Add-WatchLog {
    param([string]$Line)
    # Invariant: a Thai Windows would write Buddhist-era years.
    $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz', [Globalization.CultureInfo]::InvariantCulture)
    Add-Content -LiteralPath $watchLogPath -Value "[$stamp] $(Protect-MepUpdateLogLine $Line)" -Encoding utf8
    $lines = @(Get-Content -LiteralPath $watchLogPath)
    if ($lines.Count -gt $Script:MepHostWatchLogMaxLines) {
        $lines | Select-Object -Last ($Script:MepHostWatchLogMaxLines / 2) | Set-Content -LiteralPath $watchLogPath -Encoding utf8
    }
}

function Invoke-AgentImagePrefetch {
    <#
    Optimisation only: update.ps1 pulls whatever is missing itself. After a failure it is
    tried again 30 minutes later, so an unreachable registry cannot delay every run.
    #>
    param([Parameter(Mandatory)] [string]$Sha)
    $done = Read-MepJsonFile $prefetchPath
    if ($done -and "$($done.sha)" -ceq $Sha -and ($done.ok -or -not (Test-MepCheckDue -LastCheckedAt $done.at -IntervalMinutes 30))) { return }
    Write-MepJsonAtomic -Path $prefetchPath -Object ([ordered]@{ sha = $Sha; at = (& $nowIso); ok = $false })
    foreach ($name in 'backend', 'frontend') {
        $r = Invoke-AgentTool -Arguments @('pull', '--quiet', "ghcr.io/manmenex/medical-equipment-pool-${name}:$Sha") -TimeoutSeconds 300 -YieldToRequest
        if (-not $r.Ok) { return }   # keep the old images until the new pair is complete
    }
    Write-MepJsonAtomic -Path $prefetchPath -Object ([ordered]@{ sha = $Sha; at = (& $nowIso); ok = $true })
    # Free the disk: every update leaves a full set of images behind.
    $inUse = @(foreach ($name in 'backend', 'frontend') {
            $r = Invoke-AgentTool -Arguments @('image', 'inspect', '--format', '{{.Id}}', "mep-local-staging-${name}:local")
            if (-not $r.Ok) { return }   # cannot tell what is in use: remove nothing
            $r.Output
        })
    $images = @(foreach ($name in 'backend', 'frontend') {
            $r = Invoke-AgentTool -Arguments @('image', 'ls', '--no-trunc', '--format', '{{.Repository}}:{{.Tag}}|{{.ID}}', "ghcr.io/manmenex/medical-equipment-pool-$name")
            foreach ($line in $r.Output) { $parts = "$line".Split('|'); if ($parts.Count -eq 2) { [pscustomobject]@{ Ref = $parts[0]; Id = $parts[1] } } }
        })
    foreach ($ref in @(Select-MepStaleImageRefs -Images $images -KeepSha $Sha -InUseIds $inUse)) {
        $null = Invoke-AgentTool -Arguments @('image', 'rm', $ref)   # never -f: docker refuses while a container uses it
    }
}

function Add-AgentLog {
    param([string]$Line)
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ss')
    Add-Content -LiteralPath $logPath -Value "[$stamp] $(Protect-MepUpdateLogLine $Line)" -Encoding utf8
}

function Limit-AgentLog {
    if (-not (Test-Path -LiteralPath $logPath)) { return }
    $lines = @(Get-Content -LiteralPath $logPath)
    if ($lines.Count -gt $Script:MepUpdateLogMaxLines) {
        $lines | Select-Object -Last $Script:MepUpdateLogMaxLines | Set-Content -LiteralPath $logPath -Encoding utf8
    }
}

function Set-AgentStatus {
    param([string]$State, [string]$Sha, [string]$StartedAt, [string]$FinishedAt, [string]$Message)
    Write-MepJsonAtomic -Path $statusPath -Object ([ordered]@{
            state = $State; sha = $Sha; started_at = $StartedAt; finished_at = $FinishedAt; message = $Message
        })
}

function Publish-AgentState {
    param([string]$Sha)
    $obj = [ordered]@{ sha = $Sha; checked_at = (& $nowIso) }
    Write-MepJsonAtomic -Path $statePath -Object $obj        # authoritative, outside the mount
    Write-MepJsonAtomic -Path $availablePath -Object $obj    # display copy for the app
}

foreach ($d in @($ControlDir, $StateDir, (Join-Path $ControlDir 'requests'))) {
    if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
}
$availablePath = Join-Path $ControlDir 'available.json'
$requestPath = Join-Path (Join-Path $ControlDir 'requests') 'request.json'
$statusPath = Join-Path $ControlDir 'status.json'
$logPath = Join-Path $ControlDir 'update.log'
$statePath = Join-Path $StateDir 'state.json'
$processingPath = Join-Path $StateDir 'request.processing'
$hintPath = Join-Path $StateDir 'head-hint.json'
$prefetchPath = Join-Path $StateDir 'prefetch.json'
$hostPath = Join-Path $ControlDir 'host.json'
$watchPath = Join-Path $StateDir 'host-watch.json'
$watchLogPath = Join-Path $StateDir 'host-watch.log'
$containerIds = @{}
$runStarted = [Diagnostics.Stopwatch]::StartNew()
$lockPath = Join-Path $StateDir 'agent.lock'
$branchPath = [uri]::EscapeDataString($Branch).Replace('%2F', '/')
$fetch = { param($p) Get-MepGitHubJson $p }
$nowIso = { (Get-Date).ToUniversalTime().ToString('o') }

# Single instance: an exclusive file handle held for the whole run.
$lock = $null
try { $lock = [System.IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') } catch { exit 0 }

try {
    # A previous run that died mid-update leaves status=running; we hold the lock,
    # so nothing else is running it. Record that instead of looking stuck forever.
    $st = Read-MepJsonFile $statusPath
    if ($st -and "$($st.state)" -eq 'running') {
        Set-AgentStatus 'failed' "$($st.sha)" "$($st.started_at)" (& $nowIso) 'การอัพเดทถูกขัดจังหวะ / the update was interrupted'
        Remove-Item -LiteralPath $processingPath -Force -ErrorAction SilentlyContinue
    }

    # 1. Publish the newest verified version.
    $state = Read-MepJsonFile $statePath
    $last = if ($state -and $state.PSObject.Properties['checked_at']) { $state.checked_at } else { $null }
    $stateSha = if ($state) { "$($state.sha)" } else { '' }
    $hint = Get-MepHeadHint
    $seen = Read-MepJsonFile $hintPath
    if ($hint -and -not ($seen -and "$($seen.sha)" -ceq $hint)) {
        $seen = [pscustomobject]@{ sha = $hint; first_seen_at = (& $nowIso) }
        Write-MepJsonAtomic -Path $hintPath -Object $seen
    }
    $firstSeen = if ($hint) { $seen.first_seen_at } else { $null }
    if (Test-MepVerifyDue -HintSha $hint -StateSha $stateSha -LastCheckedAt $last -HintFirstSeenAt $firstSeen -IntervalMinutes $CheckIntervalMinutes) {
        try {
            $verified = Get-MepVerifiedGreenSha -Fetch $fetch -Branch $branchPath
            if ($verified) { Publish-AgentState $verified }
            elseif ($state -and (Test-MepUpdateSha "$($state.sha)")) { Publish-AgentState "$($state.sha)" }
        }
        catch {
            Add-AgentLog "check failed: $($_.Exception.Message)"
            Limit-AgentLog
        }
    }
    elseif ($hint -and $hint -ceq $stateSha) {
        Publish-AgentState $stateSha   # just compared with GitHub: still the newest
    }
    # Before the download ahead: a hung Docker would hold that up for minutes.
    Invoke-AgentHostWatch -Hint $hint

    # Keep the display copy in step with the authoritative state (it may have been tampered with).
    $state = Read-MepJsonFile $statePath
    if ($state -and (Test-MepUpdateSha "$($state.sha)")) {
        Copy-Item -LiteralPath $statePath -Destination "$availablePath.tmp" -Force
        Move-Item -LiteralPath "$availablePath.tmp" -Destination $availablePath -Force
        # 2. Download ahead, at night only: by day the unpacking kept the host's hard disk so
        # busy that Docker stopped answering. An update pressed by day downloads by itself,
        # before anything is stopped.
        if ((Test-MepQuietHour) -and -not (Test-Path -LiteralPath $requestPath -PathType Leaf)) { Invoke-AgentImagePrefetch "$($state.sha)" }
    }

    # 3. Handle a request (untrusted input), watching for one until the next scheduled run.
    while (-not (Test-Path -LiteralPath $requestPath -PathType Leaf) -and $runStarted.Elapsed.TotalSeconds -lt $WatchSeconds) {
        Start-Sleep -Seconds 2
    }
    if (Test-Path -LiteralPath $requestPath -PathType Leaf) {
        $state = Read-MepJsonFile $statePath
        $stateSha = if ($state) { "$($state.sha)" } else { '' }
        $raw = $null
        try { $raw = Get-Content -LiteralPath $requestPath -Raw -ErrorAction Stop } catch { $raw = $null }
        Remove-Item -LiteralPath $requestPath -Force -ErrorAction SilentlyContinue
        $sha = $null
        if ($null -ne $raw) {
            try {
                $verifiedNow = Get-MepVerifiedGreenSha -Fetch $fetch -Branch $branchPath
                $sha = Resolve-MepUpdateRequest -Json $raw -StateSha $stateSha -VerifiedSha $verifiedNow
            }
            catch { Add-AgentLog "re-verification failed: $($_.Exception.Message)" }
        }
        if (-not $sha) {
            Add-AgentLog 'ignored an update request that is not the verified, published version'
            Set-AgentStatus 'failed' '' (& $nowIso) (& $nowIso) 'คำขอไม่ผ่านการตรวจสอบเวอร์ชัน / request was not the verified available version'
            Limit-AgentLog
            return
        }

        $started = & $nowIso
        Set-Content -LiteralPath $logPath -Value '' -Encoding utf8
        Set-AgentStatus 'running' $sha $started $null 'กำลังอัพเดท / updating'
        Set-Content -LiteralPath $processingPath -Value $sha -Encoding ascii
        $zip = Join-Path (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))) "mep-$sha.zip"
        $exit = 1
        $message = ''
        try {
            Add-AgentLog "downloading $sha"
            Invoke-WebRequest -Uri (Get-MepUpdateZipUrl $sha) -OutFile $zip -TimeoutSec 600 -ErrorAction Stop
            Add-AgentLog 'running update-online.ps1'
            $pwsh = (Get-Process -Id $PID).Path
            # Fixed parameters only (-Yes: no console here to answer the Proceed prompt;
            # the admin's typed confirmation in the app is that answer). All streams
            # (*>&1, incl. Write-Host and errors) go to the log, scrubbed line by line.
            & $pwsh -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'update-online.ps1') `
                -SourceZip $zip -Version $sha -Force -Yes *>&1 | ForEach-Object {
                Add-Content -LiteralPath $logPath -Value (Protect-MepUpdateLogLine "$_") -Encoding utf8
            }
            $exit = $LASTEXITCODE
            $message = "exit code $exit"
        }
        catch {
            $message = "failed: $($_.Exception.Message)"
        }
        finally {
            Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $processingPath -Force -ErrorAction SilentlyContinue
        }
        Limit-AgentLog
        $outState = if ($exit -eq 0) { 'succeeded' } else { 'failed' }
        Set-AgentStatus $outState $sha $started (& $nowIso) (Protect-MepUpdateLogLine $message)
    }
}
finally {
    if ($lock) { $lock.Dispose() }
}
