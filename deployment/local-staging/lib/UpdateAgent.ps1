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

function Test-MepQuietHour {
    <# 00:00 to 02:59 host time: before the weekly restore drill (03:17) and far from shift changes. #>
    param([datetime]$Now = (Get-Date))
    return ($Now.Hour -lt 3)
}

function Get-MepHeadFromRefs {
    <#
    .SYNOPSIS
    The branch head in git's public ref listing (.../info/refs?service=git-upload-pack),
    or $null. Only a HINT that something new may exist: it is not limited like the REST
    API (60 calls an hour per address), so it can be read every minute. It never
    decides what is deployable; Get-MepVerifiedGreenSha does.
    #>
    param([AllowNull()] [string]$Text, [Parameter(Mandatory)] [string]$Branch)
    if ([string]::IsNullOrEmpty($Text)) { return $null }
    $m = [regex]::Match($Text, "(?m)([0-9a-f]{40}) refs/heads/$([regex]::Escape($Branch))\r?$")
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Test-MepVerifyDue {
    <#
    .SYNOPSIS
    Whether to spend REST API calls on a verification now.
      * no published version yet, or no hint available: the plain interval;
      * the head is the published version: no need;
      * a new head: at once and on every run for $FastMinutes (its images build for
        about a minute after a merge), then back to the interval, so a head that never
        turns green cannot use up the hourly API limit.
    #>
    param(
        [AllowNull()] [string]$HintSha, [AllowNull()] [string]$StateSha,
        [AllowNull()] $LastCheckedAt, [AllowNull()] $HintFirstSeenAt,
        [datetime]$Now = (Get-Date).ToUniversalTime(),
        [int]$IntervalMinutes = 10, [int]$FastMinutes = 6
    )
    $intervalDue = Test-MepCheckDue -LastCheckedAt $LastCheckedAt -Now $Now -IntervalMinutes $IntervalMinutes
    if (-not (Test-MepUpdateSha $HintSha)) { return $intervalDue -or -not (Test-MepUpdateSha $StateSha) }
    if ($HintSha -ceq $StateSha) { return $false }
    if (-not (Test-MepCheckDue -LastCheckedAt $HintFirstSeenAt -Now $Now -IntervalMinutes $FastMinutes)) { return $true }
    return $intervalDue
}

function Select-MepStaleImageRefs {
    <#
    .SYNOPSIS
    Prebuilt image tags that may be removed from this host: OUR two GHCR repositories
    only, never the version to keep, never an image a local tag still uses.
    -Images: objects with Ref ("repo:tag") and Id.
    #>
    param($Images, [Parameter(Mandatory)] [string]$KeepSha, [string[]]$InUseIds = @())
    foreach ($i in @($Images | Where-Object { $null -ne $_ })) {
        if ("$($i.Ref)" -cnotmatch '^ghcr\.io/manmenex/medical-equipment-pool-(backend|frontend):([0-9a-f]{40})\z') { continue }
        if ($Matches[2] -ceq $KeepSha) { continue }
        if ($InUseIds -ccontains "$($i.Id)") { continue }
        "$($i.Ref)"
    }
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

# ---------------------------------------------------------------------------
# Verification against GitHub (review blockers on PR #372)
# ---------------------------------------------------------------------------

# The 18 required CI check runs of a PR head (docs/PROJECT_WORKFLOW.md). CI runs
# on pull requests only, so these are read from the merged PR's head commit.
$Script:MepRequiredPrChecks = @(
    (0..4 | ForEach-Object { "Backend tests (non-PostgreSQL) shard $_/5" })
    'Backend tests (non-PostgreSQL)'
    (0..2 | ForEach-Object { "Backend tests (PostgreSQL) shard $_/3" })
    'Backend tests (PostgreSQL)'
    'Alembic migration upgrade validation'
    'Backend production Docker image (build + runtime smoke test)'
    'Frontend build'
    'Offline browser drills (Playwright)'
    'Frontend image healthcheck (build + container health)'
    'Dependency lock drift'
    'git diff --check'
    'PowerShell script validation'
)
# The prebuilt-images workflow runs on the base-branch commit itself (push).
$Script:MepRequiredImageChecks = @('Build and push backend image', 'Build and push frontend image')

function Test-MepRequiredChecksGreen {
    <#
    .SYNOPSIS
    True only when EVERY required check name is present among the runs and is
    completed with success/skipped/neutral, no run at all is failing or pending,
    and the list was not truncated (Total > 100 fails closed). One green run
    among many missing ones is NOT enough.
    #>
    param($CheckRuns, [Parameter(Mandatory)] [string[]]$RequiredNames, [int]$Total = -1)
    $runs = @($CheckRuns | Where-Object { $null -ne $_ })
    if ($Total -gt 100 -or ($Total -ge 0 -and $Total -ne $runs.Count)) { return $false }
    if (-not (Test-MepCheckRunsGreen $runs)) { return $false }
    $names = @($runs | ForEach-Object { "$($_.name)" })
    foreach ($required in $RequiredNames) {
        if ($names -cnotcontains $required) { return $false }
    }
    return $true
}

function Get-MepVerifiedGreenSha {
    <#
    .SYNOPSIS
    The base-branch head SHA when (and only when) it is safe to deploy, else $null:
      * its image builds (prebuilt-images) all succeeded, and
      * it is the merge commit of a merged PR whose head had all 18 required
        checks green.
    -Fetch is a scriptblock taking a repo-relative API path and returning parsed
    JSON (injected so tests never touch the network).
    #>
    param([Parameter(Mandatory)] [scriptblock]$Fetch, [Parameter(Mandatory)] [string]$Branch)
    $head = (& $Fetch "branches/$Branch").commit.sha
    if (-not (Test-MepUpdateSha $head)) { return $null }
    $img = & $Fetch "commits/$head/check-runs?filter=latest&per_page=100"
    if (-not (Test-MepRequiredChecksGreen $img.check_runs $Script:MepRequiredImageChecks -Total ([int]$img.total_count))) { return $null }
    $pr = @(& $Fetch "commits/$head/pulls") | Where-Object { $_.merge_commit_sha -ceq $head -and $_.merged_at } | Select-Object -First 1
    if (-not $pr) { return $null }
    $prHead = $pr.head.sha
    if (-not (Test-MepUpdateSha $prHead)) { return $null }
    $ci = & $Fetch "commits/$prHead/check-runs?filter=latest&per_page=100"
    if (-not (Test-MepRequiredChecksGreen $ci.check_runs $Script:MepRequiredPrChecks -Total ([int]$ci.total_count))) { return $null }
    return $head
}

function Resolve-MepUpdateRequest {
    <#
    .SYNOPSIS
    The SHA to deploy, or $null. The request must equal BOTH the agent's own
    authoritative state (kept outside the shared folder) AND the head GitHub
    verifies as green right now. The shared available.json is display-only and
    is never an input here.
    #>
    param([Parameter(Mandatory)] [string]$Json, [AllowNull()] [string]$StateSha, [AllowNull()] [string]$VerifiedSha)
    $sha = Get-MepAcceptedUpdateRequest -Json $Json -AvailableSha $StateSha
    if (-not $sha) { return $null }
    if (-not (Test-MepUpdateSha $VerifiedSha) -or $sha -cne $VerifiedSha) { return $null }
    return $sha
}
