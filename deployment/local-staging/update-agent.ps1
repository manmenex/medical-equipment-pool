<#
.SYNOPSIS
D45: host-side update agent. Run every minute by Task Scheduler
(install-update-agent.ps1). Lets an administrator update the app from
Settings > "อัพเดทระบบ" instead of typing the update command on this host.

.DESCRIPTION
Each run (single instance, lock file):
  1. Every ~10 minutes (or when available.json is missing) asks GitHub's public
     REST API for the head of the base branch and its check runs. Only when at
     least one check exists and ALL are completed with success/skipped/neutral
     is the SHA published to available.json.
  2. If request.json exists: it is UNTRUSTED. It is accepted only when it holds a
     40-hex SHA equal to the available.json SHA this agent published. Nothing
     else in it (paths, commands, arguments) is ever used. Otherwise it is
     discarded and logged.
  3. For an accepted request: status=running, download that commit's ZIP from the
     fixed public GitHub URL, run .\update-online.ps1 -SourceZip -Version -Force
     with FIXED parameters, copy its output (secret-scrubbed) to update.log, and
     set status succeeded/failed with the exit code.
It never touches volumes, .env or backups; update-online.ps1 owns those rules
(a failed update leaves the running app as that script does today).

Files in the control folder (default C:\MEP\update-control):
  request.json  written by the app (untrusted)
  available.json, status.json, update.log, agent.lock  written by this agent only.

Out of scope: automatic (unrequested) updates, rollback, updating this agent.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$ControlDir = $(if ($env:MEP_UPDATE_CONTROL_DIR) { $env:MEP_UPDATE_CONTROL_DIR } else { 'C:\MEP\update-control' }),
    [string]$Branch = 'claude/medical-equipment-pool-0c7fz0',
    [int]$CheckIntervalMinutes = 10
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/UpdateAgent.ps1')

function Get-MepGitHubJson {
    param([Parameter(Mandatory)] [string]$Path)
    # Unauthenticated: the repository is public. No token is ever used or stored.
    return Invoke-RestMethod -Uri "https://api.github.com/repos/$Script:MepUpdateRepo/$Path" `
        -Headers @{ 'Accept' = 'application/vnd.github+json'; 'User-Agent' = 'mep-update-agent' } `
        -TimeoutSec 30 -ErrorAction Stop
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

if (-not (Test-Path -LiteralPath $ControlDir)) { New-Item -ItemType Directory -Path $ControlDir -Force | Out-Null }
$availablePath = Join-Path $ControlDir 'available.json'
$requestPath = Join-Path $ControlDir 'request.json'
$processingPath = Join-Path $ControlDir 'request.processing.json'
$statusPath = Join-Path $ControlDir 'status.json'
$logPath = Join-Path $ControlDir 'update.log'
$lockPath = Join-Path $ControlDir 'agent.lock'

# Single instance: an exclusive file handle held for the whole run.
$lock = $null
try { $lock = [System.IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') } catch { exit 0 }

try {
    $nowIso = { (Get-Date).ToUniversalTime().ToString('o') }

    # A previous run that died mid-update leaves status=running; we hold the lock,
    # so nothing else is running it. Record that instead of looking stuck forever.
    $st = Read-MepJsonFile $statusPath
    if ($st -and "$($st.state)" -eq 'running') {
        Set-AgentStatus 'failed' "$($st.sha)" "$($st.started_at)" (& $nowIso) 'การอัพเดทถูกขัดจังหวะ / the update was interrupted'
        Remove-Item -LiteralPath $processingPath -Force -ErrorAction SilentlyContinue
    }

    # 1. Publish the newest green version (every ~10 minutes).
    $available = Read-MepJsonFile $availablePath
    $last = if ($available -and $available.PSObject.Properties['checked_at']) { $available.checked_at } else { $null }
    if (-not $available -or -not (Test-MepUpdateSha "$($available.sha)") -or (Test-MepCheckDue -LastCheckedAt $last -IntervalMinutes $CheckIntervalMinutes)) {
        try {
            $head = (Get-MepGitHubJson "branches/$([uri]::EscapeDataString($Branch).Replace('%2F','/'))").commit.sha
            if (-not (Test-MepUpdateSha $head)) { throw 'GitHub returned a head value that is not a 40-hex commit id.' }
            $checks = Get-MepGitHubJson "commits/$head/check-runs?per_page=100"
            if ((Test-MepCheckRunsGreen $checks.check_runs) -and [int]$checks.total_count -le 100) {
                Write-MepJsonAtomic -Path $availablePath -Object ([ordered]@{ sha = $head; checked_at = (& $nowIso) })
            }
            elseif ($available -and (Test-MepUpdateSha "$($available.sha)")) {
                # Newest head is not green yet: keep the previous published version, refresh the check time.
                Write-MepJsonAtomic -Path $availablePath -Object ([ordered]@{ sha = "$($available.sha)"; checked_at = (& $nowIso) })
            }
        }
        catch {
            Add-AgentLog "check failed: $($_.Exception.Message)"
            Limit-AgentLog
        }
    }

    # 2. Handle a request (untrusted input).
    if (Test-Path -LiteralPath $requestPath -PathType Leaf) {
        $available = Read-MepJsonFile $availablePath
        $availableSha = if ($available) { "$($available.sha)" } else { '' }
        $raw = $null
        try { $raw = Get-Content -LiteralPath $requestPath -Raw -ErrorAction Stop } catch { $raw = $null }
        Remove-Item -LiteralPath $requestPath -Force -ErrorAction SilentlyContinue
        $sha = if ($null -ne $raw) { Get-MepAcceptedUpdateRequest -Json $raw -AvailableSha $availableSha } else { $null }
        if (-not $sha) {
            Add-AgentLog 'ignored an update request that did not match the available version'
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
            # Fixed parameters only. Output goes to the log, scrubbed line by line.
            & $pwsh -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'update-online.ps1') `
                -SourceZip $zip -Version $sha -Force 2>&1 | ForEach-Object {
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
        $state = if ($exit -eq 0) { 'succeeded' } else { 'failed' }
        Set-AgentStatus $state $sha $started (& $nowIso) (Protect-MepUpdateLogLine $message)
    }
}
finally {
    if ($lock) { $lock.Dispose() }
}
