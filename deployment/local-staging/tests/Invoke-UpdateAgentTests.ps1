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

Write-Host ''
Write-Host "Passed: $script:Passed   Failed: $script:Failed" -ForegroundColor $(if ($script:Failed -eq 0) { 'Green' } else { 'Red' })
if ($script:Failed -gt 0) {
    $script:Failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 1
}
exit 0
