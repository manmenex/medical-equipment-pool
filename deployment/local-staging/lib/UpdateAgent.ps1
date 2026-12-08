# D45 (docs/DECISION_LOG.md): helpers for update-agent.ps1, the host-side agent
# that lets an administrator press "อัพเดทระบบ" in Settings instead of typing
# the update command on this host.
#
# Trust boundary: the shared folder is written by the app (request.json ONLY)
# and by this agent (available.json, status.json, update.log). request.json is
# UNTRUSTED input: only a full 40-hex SHA equal to the available.json SHA this
# agent published itself is accepted; nothing else in the file is ever used as a
# path, command or argument. These helpers are pure (no network, no docker) so
# tests/Invoke-UpdateAgentTests.ps1 can exercise them.

Set-StrictMode -Version Latest

$Script:MepUpdateRepo = 'manmenex/medical-equipment-pool'
$Script:MepUpdateDefaultBranch = 'claude/medical-equipment-pool-0c7fz0'
$Script:MepUpdateTaskName = 'MEP Update Agent'
$Script:MepUpdateDefaultControlDir = 'C:\MEP\update-control'
$Script:MepUpdateLogMaxLines = 400

function Test-MepUpdateSha {
    <# A full commit id: exactly 40 lowercase hex characters. Case-sensitive on purpose. #>
    param($Value)
    return ($Value -is [string]) -and ($Value -cmatch '^[0-9a-f]{40}\z')
}

function Test-MepCheckRunsGreen {
    <#
    .SYNOPSIS
    True only when at least one check run exists and every one is completed
    with conclusion success, skipped or neutral. In-progress, queued, failed,
    cancelled, timed out, action_required or stale runs all mean "not ready".
    #>
    param($CheckRuns)
    $runs = @($CheckRuns | Where-Object { $null -ne $_ })
    if ($runs.Count -eq 0) { return $false }
    foreach ($run in $runs) {
        if ("$($run.status)" -ne 'completed') { return $false }
        if ("$($run.conclusion)" -notin @('success', 'skipped', 'neutral')) { return $false }
    }
    return $true
}

function Protect-MepUpdateLogLine {
    <# Redacts anything resembling a token, password or credentialed URL. #>
    param([AllowNull()] [string]$Line)
    if ($null -eq $Line) { return '' }
    $s = $Line
    $s = [regex]::Replace($s, '(?i)(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})', '***')
    $s = [regex]::Replace($s, '(?i)bearer\s+\S+', 'Bearer ***')
    $s = [regex]::Replace($s, '(?i)((?:password|passwd|secret|token|api[_-]?key|encryption[_-]?key)\s*[=:]\s*)\S+', '${1}***')
    $s = [regex]::Replace($s, '://[^\s:/@]+:[^\s@]+@', '://***@')
    return $s
}

function Get-MepAcceptedUpdateRequest {
    <#
    .SYNOPSIS
    Returns the requested SHA when request.json is acceptable, otherwise $null.
    Acceptable = valid JSON object whose sha is a 40-hex string EQUAL to the
    SHA this agent published in available.json. Everything else (extra fields,
    paths, commands, arguments) is ignored, never used.
    #>
    param(
        [Parameter(Mandatory)] [string]$Json,
        [AllowNull()] [string]$AvailableSha
    )
    if (-not (Test-MepUpdateSha $AvailableSha)) { return $null }
    if ($Json.Length -gt 16384) { return $null }
    try { $obj = $Json | ConvertFrom-Json -ErrorAction Stop } catch { return $null }
    if ($null -eq $obj -or $obj -isnot [pscustomobject]) { return $null }
    if ($null -eq $obj.PSObject.Properties['sha']) { return $null }
    $sha = $obj.sha
    if (-not (Test-MepUpdateSha $sha)) { return $null }
    if ($sha -cne $AvailableSha) { return $null }
    return $sha
}

function Test-MepCheckDue {
    <# True when no check has been made yet or the last one is at least $IntervalMinutes old. #>
    param(
        [AllowNull()] $LastCheckedAt,
        [datetime]$Now = (Get-Date).ToUniversalTime(),
        [int]$IntervalMinutes = 10
    )
    if ($null -eq $LastCheckedAt) { return $true }
    try { $last = ([datetime]$LastCheckedAt).ToUniversalTime() } catch { return $true }
    return (($Now - $last).TotalMinutes -ge $IntervalMinutes)
}

function Write-MepJsonAtomic {
    <# Writes JSON to a temp file in the same folder, then renames over the target. #>
    param(
        [Parameter(Mandatory)] [string]$Path,
        [Parameter(Mandatory)] $Object
    )
    $tmp = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        $Object | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $tmp -Encoding utf8
        Move-Item -LiteralPath $tmp -Destination $Path -Force
    }
    finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
}

function Read-MepJsonFile {
    param([Parameter(Mandatory)] [string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try { return (Get-Content -LiteralPath $Path -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop) } catch { return $null }
}

function Get-MepUpdateZipUrl {
    param([Parameter(Mandatory)] [string]$Sha)
    if (-not (Test-MepUpdateSha $Sha)) { throw 'Refusing to build a download URL from a value that is not a 40-hex commit id.' }
    return "https://github.com/$Script:MepUpdateRepo/archive/$Sha.zip"
}
