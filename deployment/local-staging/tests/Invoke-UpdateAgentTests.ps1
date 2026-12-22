<#
.SYNOPSIS
Pure-function tests for lib/UpdateAgent.ps1 (D45): SHA validation, check-run
evaluation, secret scrub, request acceptance. Same dependency-free harness as
Invoke-InstallerTests.ps1 (no Pester):

    pwsh -NoProfile -File deployment/local-staging/tests/Invoke-UpdateAgentTests.ps1
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Passed = 0
$script:Failed = 0
$script:Failures = @()

function Assert-True {
    param([Parameter(Mandatory)] [bool]$Condition, [Parameter(Mandatory)] [string]$Because)
    if (-not $Condition) { throw "Assertion failed: $Because" }
}
function Assert-Equal {
    param($Expected, $Actual, [Parameter(Mandatory)] [string]$Because)
    if ("$Expected" -ne "$Actual") { throw "Assertion failed: $Because (expected '$Expected', got '$Actual')" }
}
function Test-Case {
    param([Parameter(Mandatory)] [string]$Name, [Parameter(Mandatory)] [scriptblock]$Body)
    try { & $Body; $script:Passed++; Write-Host "  PASS  $Name" -ForegroundColor Green }
    catch {
        $script:Failed++
        $script:Failures += "$Name :: $($_.Exception.Message)"
        Write-Host "  FAIL  $Name" -ForegroundColor Red
        Write-Host "        $($_.Exception.Message)" -ForegroundColor Red
    }
}

. (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib/UpdateAgent.ps1')
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib/HostWatch.ps1')

$sha = 'a' * 40
function New-Run { param($Status, $Conclusion) [pscustomobject]@{ status = $Status; conclusion = $Conclusion } }

Test-Case 'sha: accepts exactly 40 lowercase hex' { Assert-True (Test-MepUpdateSha $sha) 'valid' }
Test-Case 'sha: rejects short, long, uppercase, non-hex, null, non-string' {
    foreach ($bad in @('abc', ('a' * 39), ('a' * 41), ('A' * 40), ('g' * 40), "$sha`n", '', $null, 5)) {
        Assert-True (-not (Test-MepUpdateSha $bad)) "rejected: '$bad'"
    }
}

Test-Case 'checks: all success/skipped/neutral is green' {
    Assert-True (Test-MepCheckRunsGreen @((New-Run 'completed' 'success'), (New-Run 'completed' 'skipped'), (New-Run 'completed' 'neutral'))) 'green'
}
Test-Case 'checks: none at all is not green' {
    Assert-True (-not (Test-MepCheckRunsGreen @())) 'empty'
    Assert-True (-not (Test-MepCheckRunsGreen $null)) 'null'
}
Test-Case 'checks: any failed/cancelled/in-progress/queued is not green' {
    foreach ($bad in @((New-Run 'completed' 'failure'), (New-Run 'completed' 'cancelled'), (New-Run 'completed' 'timed_out'),
            (New-Run 'in_progress' $null), (New-Run 'queued' $null), (New-Run 'completed' 'action_required'))) {
        Assert-True (-not (Test-MepCheckRunsGreen @((New-Run 'completed' 'success'), $bad))) "not green with $($bad.status)/$($bad.conclusion)"
    }
}

Test-Case 'scrub: redacts tokens, bearer, key=value, URL credentials' {
    $t = 'ghp_' + ('x' * 30)
    Assert-True ((Protect-MepUpdateLogLine "clone with $t now") -notmatch 'ghp_') 'ghp token'
    Assert-True ((Protect-MepUpdateLogLine 'Authorization: Bearer abc.def') -notmatch 'abc\.def') 'bearer'
    Assert-True ((Protect-MepUpdateLogLine 'POSTGRES_PASSWORD=hunter2') -notmatch 'hunter2') 'password'
    Assert-True ((Protect-MepUpdateLogLine 'postgresql://u:s3cret@db:5432/x') -notmatch 's3cret') 'url credentials'
    Assert-Equal 'plain line' (Protect-MepUpdateLogLine 'plain line') 'plain text unchanged'
    Assert-Equal '' (Protect-MepUpdateLogLine $null) 'null becomes empty'
}

Test-Case 'request: accepted only when equal to the published available sha' {
    Assert-Equal $sha (Get-MepAcceptedUpdateRequest -Json (@{ sha = $sha; requested_by_user_id = 'u'; requested_at = 'now' } | ConvertTo-Json) -AvailableSha $sha) 'match'
}
Test-Case 'request: mismatch, malformed, missing or invalid available are ignored' {
    $other = 'b' * 40
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json (@{ sha = $other } | ConvertTo-Json) -AvailableSha $sha)) 'different sha'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json 'not json' -AvailableSha $sha)) 'malformed'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json '[1,2]' -AvailableSha $sha)) 'array'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json '{}' -AvailableSha $sha)) 'no sha'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json (@{ sha = 'main' } | ConvertTo-Json) -AvailableSha $sha)) 'ref name, not sha'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json (@{ sha = $sha } | ConvertTo-Json) -AvailableSha '')) 'no available'
    Assert-True ($null -eq (Get-MepAcceptedUpdateRequest -Json (@{ sha = $sha } | ConvertTo-Json) -AvailableSha $null)) 'null available'
}
Test-Case 'request: extra fields such as paths or commands are never returned' {
    $r = Get-MepAcceptedUpdateRequest -Json (@{ sha = $sha; path = 'C:\x'; command = 'calc' } | ConvertTo-Json) -AvailableSha $sha
    Assert-Equal $sha $r 'only the sha comes back'
}

Test-Case 'download ahead: at night only' {
    foreach ($t in '00:00', '02:59') { Assert-True (Test-MepQuietHour -Now ([datetime]"2026-12-22T$t")) $t }
    foreach ($t in '03:00', '07:30', '13:16', '15:34', '23:59') { Assert-True (-not (Test-MepQuietHour -Now ([datetime]"2026-12-22T$t"))) $t }
}

Test-Case 'check due: first run, stale, fresh' {
    $now = [datetime]'2026-12-08T10:00:00Z'
    Assert-True (Test-MepCheckDue -LastCheckedAt $null -Now $now) 'never checked'
    Assert-True (Test-MepCheckDue -LastCheckedAt '2026-12-08T09:49:00Z' -Now $now) '11 min old'
    Assert-True (-not (Test-MepCheckDue -LastCheckedAt '2026-12-08T09:55:00Z' -Now $now)) '5 min old'
    Assert-True (Test-MepCheckDue -LastCheckedAt 'garbage' -Now $now) 'unparseable'
}

Test-Case 'zip url: fixed host, refuses non-sha' {
    Assert-Equal "https://github.com/manmenex/medical-equipment-pool/archive/$sha.zip" (Get-MepUpdateZipUrl $sha) 'url'
    $threw = $false
    try { Get-MepUpdateZipUrl '../evil' | Out-Null } catch { $threw = $true }
    Assert-True $threw 'throws'
}

Test-Case 'atomic json: writes and leaves no temp file' {
    $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("mep-ua-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    try {
        $p = Join-Path $dir 'available.json'
        Write-MepJsonAtomic -Path $p -Object ([ordered]@{ sha = $sha; checked_at = 'x' })
        Assert-Equal $sha (Read-MepJsonFile $p).sha 'roundtrip'
        Assert-Equal 1 @(Get-ChildItem $dir).Count 'only the target remains'
    }
    finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
}

# --- Verification against GitHub (review blockers on PR #372) -----------------

function New-Runs { param([string[]]$Names, $Conclusion = 'success') @($Names | ForEach-Object { [pscustomobject]@{ name = $_; status = 'completed'; conclusion = $Conclusion } }) }
$prNames = @($Script:MepRequiredPrChecks)
$imgNames = @($Script:MepRequiredImageChecks)

Test-Case 'required checks: the list is the 18 documented check runs' {
    Assert-Equal 18 $prNames.Count 'count'
    Assert-Equal 18 @($prNames | Select-Object -Unique).Count 'unique'
    Assert-True ($prNames -contains 'PowerShell script validation') 'PowerShell job'
    Assert-True ($prNames -contains 'Backend tests (non-PostgreSQL)') 'non-PG gate'
    Assert-True ($prNames -contains 'Backend tests (PostgreSQL)') 'PG gate'
}
Test-Case 'required checks: a single green run is not enough' {
    Assert-True (-not (Test-MepRequiredChecksGreen (New-Runs @('Frontend build')) $prNames -Total 1)) 'one green run'
    Assert-True (-not (Test-MepRequiredChecksGreen (New-Runs ($prNames | Select-Object -First 17)) $prNames -Total 17)) 'one required name missing (gate not yet created)'
}
Test-Case 'required checks: all present and green passes; one pending or failed does not' {
    Assert-True (Test-MepRequiredChecksGreen (New-Runs $prNames) $prNames -Total 18) 'all green'
    $pending = (New-Runs $prNames); $pending[3].status = 'in_progress'; $pending[3].conclusion = $null
    Assert-True (-not (Test-MepRequiredChecksGreen $pending $prNames -Total 18)) 'pending'
    $failed = (New-Runs $prNames); $failed[5].conclusion = 'failure'
    Assert-True (-not (Test-MepRequiredChecksGreen $failed $prNames -Total 18)) 'failed'
}
Test-Case 'required checks: more than 100 runs fails closed' {
    Assert-True (-not (Test-MepRequiredChecksGreen (New-Runs $prNames) $prNames -Total 101)) 'truncated list'
}

$head = 'c' * 40
$prHead = 'd' * 40
function New-FakeFetch {
    param($ImageRuns, $PrRuns, [bool]$Merged = $true, $MergeSha = $head)
    $map = @{
        "branches/b" = [pscustomobject]@{ commit = [pscustomobject]@{ sha = $head } }
        "commits/$head/check-runs?filter=latest&per_page=100" = [pscustomobject]@{ total_count = @($ImageRuns).Count; check_runs = $ImageRuns }
        "commits/$head/pulls" = @([pscustomobject]@{ merge_commit_sha = $MergeSha; merged_at = $(if ($Merged) { '2026-12-08T00:00:00Z' } else { $null }); head = [pscustomobject]@{ sha = $prHead } })
        "commits/$prHead/check-runs?filter=latest&per_page=100" = [pscustomobject]@{ total_count = @($PrRuns).Count; check_runs = $PrRuns }
    }
    return { param($p) $map[$p] }.GetNewClosure()
}
Test-Case 'verified head: published only when images and the merged PR head are all green' {
    $f = New-FakeFetch -ImageRuns (New-Runs $imgNames) -PrRuns (New-Runs $prNames)
    Assert-Equal $head (Get-MepVerifiedGreenSha -Fetch $f -Branch 'b') 'green'
}
Test-Case 'verified head: a single green check run is not published' {
    $f = New-FakeFetch -ImageRuns (New-Runs @('Build and push backend image')) -PrRuns (New-Runs $prNames)
    Assert-True ($null -eq (Get-MepVerifiedGreenSha -Fetch $f -Branch 'b')) 'only one image build present'
    $f2 = New-FakeFetch -ImageRuns (New-Runs $imgNames) -PrRuns (New-Runs @('Frontend build'))
    Assert-True ($null -eq (Get-MepVerifiedGreenSha -Fetch $f2 -Branch 'b')) 'CI of the PR head incomplete'
}
Test-Case 'verified head: not a merged PR merge commit is refused' {
    $f = New-FakeFetch -ImageRuns (New-Runs $imgNames) -PrRuns (New-Runs $prNames) -Merged $false
    Assert-True ($null -eq (Get-MepVerifiedGreenSha -Fetch $f -Branch 'b')) 'unmerged'
    $f2 = New-FakeFetch -ImageRuns (New-Runs $imgNames) -PrRuns (New-Runs $prNames) -MergeSha ('e' * 40)
    Assert-True ($null -eq (Get-MepVerifiedGreenSha -Fetch $f2 -Branch 'b')) 'different merge commit'
}

Test-Case 'request: a forged available.json plus a matching request is refused' {
    $forged = 'f' * 40
    $req = @{ sha = $forged } | ConvertTo-Json
    # Authoritative state (outside the mount) says $head; the shared available.json was forged to $forged.
    Assert-True ($null -eq (Resolve-MepUpdateRequest -Json $req -StateSha $head -VerifiedSha $head)) 'request for a sha the agent never published'
    # Even if state were somehow forged too, GitHub's verified head disagrees.
    Assert-True ($null -eq (Resolve-MepUpdateRequest -Json $req -StateSha $forged -VerifiedSha $head)) 'GitHub does not verify it'
    Assert-True ($null -eq (Resolve-MepUpdateRequest -Json (@{ sha = $head } | ConvertTo-Json) -StateSha $head -VerifiedSha $null)) 'nothing verified now (head not green)'
    Assert-True ($null -eq (Resolve-MepUpdateRequest -Json (@{ sha = $head } | ConvertTo-Json) -StateSha $head -VerifiedSha ('e' * 40))) 'head moved on since publish'
    Assert-Equal $head (Resolve-MepUpdateRequest -Json (@{ sha = $head } | ConvertTo-Json) -StateSha $head -VerifiedSha $head) 'legitimate request accepted'
}

Test-Case 'agent invokes update-online.ps1 non-interactively (-Force -Yes, all streams logged)' {
    # Owner 2026-12-08: without -Yes the child hit the "Proceed?" prompt under -NonInteractive and exited 1.
    $agentText = Get-Content -Raw -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'update-agent.ps1')
    Assert-True ($agentText -match '-SourceZip \$zip -Version \$sha -Force -Yes \*>&1') 'fixed params include -Yes and capture all streams'
}

# --- Faster updates (Owner 2026-12-22) ----------------------------------------

Test-Case 'head hint: reads the exact branch from the ref listing' {
    $b = 'claude/medical-equipment-pool-0c7fz0'
    $other = 'b' * 40
    $text = "001e# service=git-upload-pack`n0000017924af HEAD`0caps`n004a$other refs/heads/$b-old`n004a$other refs/heads/x/$b`n0047$sha refs/heads/$b`n003f$other refs/pull/1/head`n0000"
    Assert-Equal $sha (Get-MepHeadFromRefs -Text $text -Branch $b) 'exact branch only'
    Assert-True ($null -eq (Get-MepHeadFromRefs -Text '<html>error</html>' -Branch $b)) 'not a ref listing'
    Assert-True ($null -eq (Get-MepHeadFromRefs -Text $null -Branch $b)) 'nothing'
}
Test-Case 'verify due: a new head at once, a known head never, a stuck head at the interval' {
    $now = [datetime]'2026-12-22T10:00:00Z'
    $new = 'b' * 40
    $recent = '2026-12-22T09:58:00Z'; $old = '2026-12-22T09:49:00Z'
    Assert-True (Test-MepVerifyDue -HintSha $new -StateSha $sha -LastCheckedAt $recent -HintFirstSeenAt $recent -Now $now) 'new head'
    Assert-True (-not (Test-MepVerifyDue -HintSha $sha -StateSha $sha -LastCheckedAt $old -HintFirstSeenAt $old -Now $now)) 'already published'
    Assert-True (-not (Test-MepVerifyDue -HintSha $new -StateSha $sha -LastCheckedAt $recent -HintFirstSeenAt $old -Now $now)) 'stuck head, checked recently'
    Assert-True (Test-MepVerifyDue -HintSha $new -StateSha $sha -LastCheckedAt $old -HintFirstSeenAt $old -Now $now) 'stuck head, interval passed'
    Assert-True (-not (Test-MepVerifyDue -HintSha $null -StateSha $sha -LastCheckedAt $recent -HintFirstSeenAt $null -Now $now)) 'no hint, checked recently'
    Assert-True (Test-MepVerifyDue -HintSha $null -StateSha $sha -LastCheckedAt $old -HintFirstSeenAt $null -Now $now) 'no hint, interval passed'
    Assert-True (Test-MepVerifyDue -HintSha $null -StateSha '' -LastCheckedAt $null -HintFirstSeenAt $null -Now $now) 'first run'
}
Test-Case 'image cleanup: only our prebuilt tags, never the kept version or one in use' {
    $o = 'b' * 40; $u = 'c' * 40; $r = 'ghcr.io/manmenex/medical-equipment-pool'
    $images = @(
        [pscustomobject]@{ Ref = "$r-backend:$sha"; Id = 'sha256:new' }
        [pscustomobject]@{ Ref = "$r-backend:$o"; Id = 'sha256:old' }
        [pscustomobject]@{ Ref = "$r-frontend:$u"; Id = 'sha256:running' }
        [pscustomobject]@{ Ref = 'postgres:16-alpine'; Id = 'sha256:pg' }
        [pscustomobject]@{ Ref = 'mep-local-staging-backend:local'; Id = 'sha256:x' }
        [pscustomobject]@{ Ref = "ghcr.io/someone/medical-equipment-pool-backend:$o"; Id = 'sha256:y' }
        [pscustomobject]@{ Ref = "$r-backend:latest"; Id = 'sha256:z' }
    )
    $stale = @(Select-MepStaleImageRefs -Images $images -KeepSha $sha -InUseIds @('sha256:running'))
    Assert-Equal "$r-backend:$o" ($stale -join ',') 'exactly one'
    Assert-Equal 0 @(Select-MepStaleImageRefs -Images $null -KeepSha $sha).Count 'none'
}
Test-Case 'agent: never forces an image removal or prunes' {
    $agentText = Get-Content -Raw -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'update-agent.ps1')
    Assert-True ($agentText -notmatch "'prune'|'volume'|'-f'|'--force'") 'no prune, volume or forced docker call'
}

# --- Host watch (Owner 2026-12-22) --------------------------------------------

Test-Case 'host watch: backup time comes from the newest archive that has a manifest' {
    $a = 'mep-postgres-localstaging-20261222T011500Z.dump'; $b = 'mep-postgres-localstaging-20261222T021500Z.dump'
    $t = Get-MepNewestBackupTime -FileNames @($a, "$a.manifest.json", $b, 'mep-postgres-evil.dump')
    Assert-Equal '2026-12-22T01:15:00.0000000Z' $t.ToString('o') 'incomplete newer archive ignored'
    Assert-True ($null -eq (Get-MepNewestBackupTime -FileNames @())) 'none'
}
Test-Case 'host watch: tailscale state' {
    Assert-Equal 'online' (Get-MepTailscaleState -Json '{"BackendState":"Running","Self":{"Online":true}}') 'online'
    Assert-Equal 'offline' (Get-MepTailscaleState -Json '{"BackendState":"Running","Self":{"Online":false}}') 'no coordination'
    Assert-Equal 'offline' (Get-MepTailscaleState -Json '{"BackendState":"Stopped"}') 'stopped'
    Assert-Equal 'unknown' (Get-MepTailscaleState -Json 'oops') 'unreadable'
}
Test-Case 'host watch: a silent tool is not reported as down' {
    Assert-Equal 'ok' (Get-MepToolAnswer @{ Ok = $true; Output = @() }) 'answered'
    Assert-Equal 'noanswer' (Get-MepToolAnswer @{ Ok = $false; Output = @(); TimedOut = $true }) 'silent'
    Assert-Equal 'down' (Get-MepToolAnswer @{ Ok = $false; Output = @(); TimedOut = $false }) 'stopped early'
    Assert-Equal 'down' (Get-MepToolAnswer @{ Ok = $false; Output = @() }) 'refused'
    Assert-Equal 'unknown' (Get-MepTailscaleReport -State 'offline' -OfflineRuns 1) 'one offline answer'
    Assert-Equal 'offline' (Get-MepTailscaleReport -State 'offline' -OfflineRuns 2) 'offline twice'
    Assert-Equal 'unknown' (Get-MepTailscaleReport -State 'noanswer' -SilentRuns 9) 'silent for a while'
    Assert-Equal 'offline' (Get-MepTailscaleReport -State 'noanswer' -SilentRuns 10) 'silent for long'
    Assert-Equal 'online' (Get-MepTailscaleReport -State 'online') 'online'
    $silent = [pscustomobject]@{ docker = 'noanswer'; backend = 'unhealthy'; frontend = 'unknown'; postgres = 'healthy' }
    Assert-True ($null -eq (Get-MepHungContainer -Facts $silent -UnhealthyRuns @{ backend = 9; frontend = 0 } -RestartTimes @())) 'nothing restarted while Docker is silent'
}

Test-Case 'docker restart: ten minutes of silence and no site, at most twice a day' {
    $now = [datetime]::Parse('2026-12-22T08:00:00Z').ToUniversalTime()
    $due = { param($Since, $Runs, $Times) Test-MepDockerRestartDue -StuckSince $Since -StuckRuns $Runs -RestartTimes $Times -Now $now }
    Assert-True (& $due '2026-12-22T07:50:00Z' 5 @()) 'ten minutes'
    Assert-True (-not (& $due '2026-12-22T07:51:00Z' 9 @())) 'nine minutes'
    Assert-True (-not (& $due '2026-12-22T07:00:00Z' 4 @())) 'an old start but too few looks (host asleep)'
    Assert-True (-not (& $due '2026-12-22T07:50:00Z' 9 @('2026-12-22T07:45:00Z'))) 'the first restart may still be running'
    Assert-True (& $due '2026-12-22T07:50:00Z' 9 @('2026-12-22T07:39:00Z')) 'the first restart did not help'
    Assert-True (-not (& $due $null 0 @())) 'not stuck'
    Assert-True (& $due '2026-12-22T07:50:00Z' 9 @('2026-12-22T01:00:00Z')) 'once today'
    Assert-True (-not (& $due '2026-12-22T07:50:00Z' 9 @('2026-12-22T01:00:00Z', '2026-12-22T05:00:00Z'))) 'twice today'
    Assert-True (& $due '2026-12-22T07:50:00Z' 9 @('2026-12-21T07:00:00Z', '2026-12-22T05:00:00Z')) 'the first one is a day old'
}

Test-Case 'docker restart: fixed commands only, never the data' {
    $text = Get-Content -Raw -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'restart-docker.ps1')
    $code = $text -replace '(?s)<#.*?#>', '' -replace '(?m)#.*$', ''
    foreach ($bad in 'prune', 'volume', 'compose', '--shutdown', '--unregister', 'Restart-Computer', 'factory') {
        Assert-True ($code -notmatch [regex]::Escape($bad)) "no $bad"
    }
}

Test-Case 'host watch: restarts only a long-unhealthy app container with a healthy database' {
    $now = [datetime]'2026-12-22T10:00:00Z'
    function New-Facts { param($B = 'unhealthy', $F = 'healthy', $P = 'healthy', $D = 'ok') [pscustomobject]@{ internet = 'ok'; tailscale = 'online'; docker = $D; backend = $B; frontend = $F; postgres = $P } }
    $three = @{ backend = 3; frontend = 0 }
    Assert-Equal 'backend' (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns $three -RestartTimes @() -Now $now) 'hung'
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns @{ backend = 2; frontend = 0 } -RestartTimes @() -Now $now)) 'too early'
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts -P 'unhealthy') -UnhealthyRuns $three -RestartTimes @() -Now $now)) 'database problem'
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts -B 'starting') -UnhealthyRuns $three -RestartTimes @() -Now $now)) 'starting'
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts -B 'exited') -UnhealthyRuns $three -RestartTimes @() -Now $now)) 'stopped on purpose'
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns $three -RestartTimes @('2026-12-22T09:50:00Z') -Now $now)) 'cooldown'
    Assert-Equal 'backend' (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns $three -RestartTimes @('2026-12-22T09:40:00Z') -Now $now) 'cooldown over'
    $three3 = @('2026-12-22T07:00:00Z', '2026-12-22T08:00:00Z', '2026-12-22T09:00:00Z')
    Assert-True ($null -eq (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns $three -RestartTimes $three3 -Now $now)) 'tried three times already'
    Assert-Equal 'backend' (Get-MepHungContainer -Facts (New-Facts) -UnhealthyRuns $three -RestartTimes $three3 -Now $now.AddHours(4)) 'window over'
}

Write-Host ''
Write-Host "Passed: $script:Passed   Failed: $script:Failed" -ForegroundColor $(if ($script:Failed -eq 0) { 'Green' } else { 'Red' })
if ($script:Failed -gt 0) {
    $script:Failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 1
}
exit 0
