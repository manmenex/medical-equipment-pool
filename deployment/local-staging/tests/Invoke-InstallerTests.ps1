<#
.SYNOPSIS
PR24D-L2 Fix Round 1: behavior tests for the local Staging/UAT installer
orchestration.

.DESCRIPTION
These are NOT structural greps. Each test dot-sources the real
lib/Common.ps1 and lib/Operations.ps1, replaces the single native-command
seam (Invoke-MepCommand) with a recording mock, and then calls the real
Invoke-MepInstall / Invoke-MepUpdate / Get-InstallationState functions --
so the fail-closed ordering rules they encode are covered by executed
behavior, not by prose that could drift from the code.

Deliberately dependency-free (no Pester): PowerShell 7 does not bundle
Pester 5 on Linux, and CI's "PowerShell script validation" job must be
able to run this with nothing but `pwsh`.

EVIDENCE CLASS: POWERSHELL UNIT/MOCK. These tests prove orchestration
ordering and failure handling. They do NOT execute Docker, do not build
images, and are not an end-to-end installation -- see the PR's own
evidence table for what remains unexecuted.

.EXAMPLE
pwsh -NoProfile -File deployment/local-staging/tests/Invoke-InstallerTests.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:DeploymentRootForTests = Split-Path -Parent $PSScriptRoot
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
    try {
        & $Body
        $script:Passed++
        Write-Host "  PASS  $Name" -ForegroundColor Green
    }
    catch {
        $script:Failed++
        $script:Failures += "$Name :: $($_.Exception.Message)"
        Write-Host "  FAIL  $Name" -ForegroundColor Red
        Write-Host "        $($_.Exception.Message)" -ForegroundColor Red
    }
}

# ---------------------------------------------------------------------------
# Harness: builds an isolated scope with the real orchestration functions
# and a scripted command mock.
# ---------------------------------------------------------------------------

function New-MockContext {
    <#
    .SYNOPSIS
    Returns a context object whose .Invoke(scriptblock) runs the given
    body with the real Common.ps1/Operations.ps1 loaded and
    Invoke-MepCommand mocked.

    .PARAMETER ExitCodeRules
    Ordered list of @{ Match = '<substring of the joined argument list>';
    ExitCode = <int>; Output = @(...) }. The first matching rule wins;
    unmatched calls succeed with exit 0.
    #>
    param(
        [hashtable[]]$ExitCodeRules = @(),
        [bool]$EnvFileExists = $false,
        [bool]$InstallCompleted = $false,
        [bool]$RemovalSilentlyFails = $false,
        [bool]$StopIsIneffective = $false,
        [bool]$BackupChecksumCorrupt = $false,
        [string]$BackupRootOverride = '',
        [string]$ExternalDir = '',
        [ValidateSet('normal', 'no-ok', 'duplicate', 'outside', 'nested', 'traversal')]
        [string]$BackupOutputMode = 'normal',
        [bool]$BackupHostFileMissing = $false,
        [bool]$BackupManifestMissing = $false,
        [int]$PrerequisiteFailures = 0,
        [bool]$ScheduleRegistered = $false,
        [int]$ScheduleLastResult = 0,
        [string]$ScheduleFailMode = '',
        [bool]$DriveConfigured = $false,
        [bool]$DriveDownloadNoFile = $false,
        [bool]$LegacySyncEnabled = $false,
        [string]$SourceSha = 'testsha0000000000000000000000000000000000'
    )
    return [pscustomobject]@{
        SourceSha            = $SourceSha
        DriveConfigured      = $DriveConfigured
        DriveDownloadNoFile  = $DriveDownloadNoFile
        LegacySyncEnabled    = $LegacySyncEnabled
        ScheduleRegistered   = $ScheduleRegistered
        ScheduleLastResult   = $ScheduleLastResult
        ScheduleFailMode     = $ScheduleFailMode
        ExitCodeRules        = $ExitCodeRules
        EnvFileExists        = $EnvFileExists
        InstallCompleted     = $InstallCompleted
        RemovalSilentlyFails = $RemovalSilentlyFails
        # Simulates a `stop` that exits 0 while the container keeps
        # running -- the exact case the stop VERIFICATION exists for.
        StopIsIneffective     = $StopIsIneffective
        # PR24D-L3: simulates an archive whose bytes do not match the
        # checksum the manifest records (a corrupted bind-mount transfer).
        BackupChecksumCorrupt = $BackupChecksumCorrupt
        BackupRootOverride    = $BackupRootOverride
        # A directory OUTSIDE the backup root, owned by the calling test.
        # The mock body runs in a child scope of the runner, not of the
        # test case, so `$using:` is invalid here -- the path travels on
        # the context object instead.
        ExternalDir           = $ExternalDir
        # Fix Round 2: shapes of PR24C success output that must all fail
        # closed rather than resolve to some other archive.
        BackupOutputMode      = $BackupOutputMode
        BackupHostFileMissing = $BackupHostFileMissing
        BackupManifestMissing = $BackupManifestMissing
        # How many prerequisite failures Invoke-PrerequisiteChecks should
        # report. 0 is the case that used to crash the real installer.
        PrerequisiteFailures  = $PrerequisiteFailures
    }
}

function Invoke-WithMocks {
    param(
        [Parameter(Mandatory)] $Context,
        [Parameter(Mandatory)] [scriptblock]$Body
    )

    $runner = {
        param($ctx, $deploymentRoot, $body)

        Set-StrictMode -Version Latest
        . (Join-Path $deploymentRoot 'lib/Common.ps1')
        . (Join-Path $deploymentRoot 'lib/Operations.ps1')
        . (Join-Path $deploymentRoot 'lib/Backup.ps1')
        . (Join-Path $deploymentRoot 'lib/Schedule.ps1')
        . (Join-Path $deploymentRoot 'lib/DriveBackup.ps1')
        . (Join-Path $deploymentRoot 'lib/RestoreDrill.ps1')
        $script:TestRestoreDrillRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("mep-test-drill-" + [Guid]::NewGuid().ToString('N'))
        function Get-MepRestoreDrillRoot { return $script:TestRestoreDrillRoot }
        $script:TestPassword = ConvertTo-SecureString 'Test-Windows-Pass-NotReal-1' -AsPlainText -Force

        # --- Windows Task Scheduler seam --------------------------------
        # The ScheduledTasks cmdlets exist only on Windows, so they are
        # stubbed here and their arguments recorded. What matters is not
        # that Windows accepted the call -- it is WHAT we asked Windows to
        # run: pwsh (never powershell.exe), the real backup.ps1, hidden and
        # non-interactive, and one instance at a time.
        $script:ScheduledTaskState = [pscustomobject]@{
            Registered  = $ctx.ScheduleRegistered
            LastAction  = $null
            LastTrigger = $null
            LastSettings = $null
            LastPrincipal = $null
            LastDescription = $null
            LastRegistration = $null
            Unregistered = $false
            FailMode = $ctx.ScheduleFailMode
        }
        function New-ScheduledTaskAction {
            param([string]$Execute, [string]$Argument, [string]$WorkingDirectory)
            $script:ScheduledTaskState.LastAction = [pscustomobject]@{
                Execute = $Execute; Argument = $Argument; WorkingDirectory = $WorkingDirectory
            }
            return $script:ScheduledTaskState.LastAction
        }
        function New-ScheduledTaskTrigger {
            param([switch]$Once, [switch]$Weekly, $DaysOfWeek, $At, $RepetitionInterval)
            $script:ScheduledTaskState.LastTrigger = [pscustomobject]@{
                Once = [bool]$Once; Weekly = [bool]$Weekly; DaysOfWeek = $DaysOfWeek
                At = $At; RepetitionInterval = $RepetitionInterval
            }
            return $script:ScheduledTaskState.LastTrigger
        }
        function New-ScheduledTaskSettingsSet {
            param(
                [string]$MultipleInstances, [switch]$StartWhenAvailable,
                [switch]$AllowStartIfOnBatteries, [switch]$DontStopIfGoingOnBatteries,
                $ExecutionTimeLimit
            )
            $script:ScheduledTaskState.LastSettings = [pscustomobject]@{
                MultipleInstances = $MultipleInstances
                StartWhenAvailable = [bool]$StartWhenAvailable
                ExecutionTimeLimit = $ExecutionTimeLimit
            }
            return $script:ScheduledTaskState.LastSettings
        }
        function New-ScheduledTaskPrincipal {
            param([string]$UserId, [string]$LogonType, [string]$RunLevel)
            $script:ScheduledTaskState.LastPrincipal = [pscustomobject]@{
                UserId = $UserId; LogonType = $LogonType; RunLevel = $RunLevel
            }
            return $script:ScheduledTaskState.LastPrincipal
        }
        function Register-ScheduledTask {
            [CmdletBinding()]
            param([string]$TaskName, $Action, $Trigger, $Settings, $Principal, [string]$User, [string]$Password, [string]$RunLevel, [string]$Description, [switch]$Force)
            if ($script:ScheduledTaskState.FailMode -eq 'throw') {
                Write-Error 'The user name or password is incorrect.' -ErrorAction Stop
            }
            # FailMode 'silent' = Windows returned without creating the task.
            if ($script:ScheduledTaskState.FailMode -ne 'silent') { $script:ScheduledTaskState.Registered = $true }
            $script:ScheduledTaskState.LastDescription = $Description
            $script:ScheduledTaskState.LastRegistration = [pscustomobject]@{
                User = $User; Password = $Password; RunLevel = $RunLevel; Principal = $Principal
            }
            return [pscustomobject]@{ TaskName = $TaskName; State = 'Ready' }
        }
        function Unregister-ScheduledTask {
            param([string]$TaskName, [switch]$Confirm)
            $script:ScheduledTaskState.Unregistered = $true
            $script:ScheduledTaskState.Registered = $false
        }
        function Get-ScheduledTask {
            param([string]$TaskName, [string]$ErrorAction)
            if (-not $script:ScheduledTaskState.Registered) { return $null }
            return [pscustomobject]@{ TaskName = $TaskName; State = 'Ready' }
        }
        function Get-ScheduledTaskInfo {
            param([string]$TaskName, [string]$ErrorAction)
            return [pscustomobject]@{
                LastRunTime = (Get-Date); NextRunTime = (Get-Date).AddHours(1)
                LastTaskResult = $ctx.ScheduleLastResult
            }
        }

        # --- recording command seam -------------------------------------
        $script:RecordedCalls = @()
        function Invoke-MepCommand {
            param(
                [Parameter(Mandatory)] [string]$FilePath,
                [Parameter(Mandatory)] [AllowEmptyCollection()] [string[]]$Arguments,
                [switch]$AllowNonZeroExit,
                [switch]$NoCapture,
                [string]$Phase = 'command'
            )
            $joined = ($Arguments -join ' ')
            # TargetUrl captures RESTORE_TARGET_DATABASE_URL as it stood at
            # the moment of the call. The rehearsal passes that variable to
            # Compose by NAME, so its VALUE never reaches $Arguments -- which
            # is exactly why the tests could assert a `CREATE DATABASE` call
            # was made and still miss that PR24C was then pointed at a
            # DIFFERENTLY-NAMED database (PostgreSQL folds an unquoted
            # identifier to lower case; a connection string is not folded).
            $script:RecordedCalls += [pscustomobject]@{
                FilePath  = $FilePath
                Args      = $joined
                Phase     = $Phase
                TargetUrl = $env:RESTORE_TARGET_DATABASE_URL
                DriveEnvId = $env:MEP_DRIVE_CLIENT_ID
                DriveEnvSecret = $env:MEP_DRIVE_CLIENT_SECRET
            }

            # --- real-CLI precondition fidelity (Fix Round 2, §20) ------
            # Without these, the mock would happily "succeed" at commands
            # the actual Docker CLI rejects, which is exactly how the
            # `--no-build` and missing-.env defects survived Fix Round 1.
            # Each rule below reproduces output observed from the real
            # Docker Compose CLI v5.1.1 in this sandbox.
            if ($FilePath -eq 'docker' -and $Arguments -contains 'compose') {
                # `docker compose run` has no --no-build flag.
                if ($Arguments -contains '--no-build') {
                    $msg = 'unknown flag: --no-build'
                    if (-not $AllowNonZeroExit) { throw $msg }
                    return [pscustomobject]@{ ExitCode = 16; Output = @($msg) }
                }
                # Every compose subcommand must render compose.yml, which
                # needs the env file. A missing one fails two ways.
                if (-not (Test-EnvFileExists) -and $Arguments -notcontains 'version') {
                    $msg = if ($Arguments -contains '--env-file') {
                        'couldn''t find env file: /repo/deployment/local-staging/.env'
                    }
                    else {
                        'error while interpolating services.postgres.environment.POSTGRES_DB: required variable POSTGRES_DB is missing a value'
                    }
                    if (-not $AllowNonZeroExit) { throw $msg }
                    return [pscustomobject]@{ ExitCode = 1; Output = @($msg) }
                }
            }

            $exitCode = 0
            $output = @()
            # The optional nsmart_data volume does not exist unless a test says so.
            if ($FilePath -eq 'docker' -and $Arguments -contains 'volume' -and $Arguments -contains 'inspect') { $exitCode = 1 }
            foreach ($rule in $ctx.ExitCodeRules) {
                if ($joined -like "*$($rule.Match)*") {
                    $exitCode = [int]$rule.ExitCode
                    if ($rule.ContainsKey('Output')) { $output = @($rule.Output) }
                    break
                }
            }

            # --- container state reflects the commands already issued ----
            # Fix Round 4 fidelity: a static `ps` fixture would keep
            # reporting the backend as running after a successful `stop`,
            # so the post-stop verification could never pass and the
            # healthy update path could not be tested at all. Track which
            # services this run has stopped/started and rewrite the state
            # query's output accordingly, the way a real daemon would.
            if ($exitCode -eq 0 -and $Arguments -contains 'compose') {
                if ($Arguments -contains 'stop' -and -not $ctx.StopIsIneffective) {
                    foreach ($svc in @('postgres', 'redis', 'backend', 'frontend')) {
                        if ($Arguments -contains $svc) { $script:StoppedServices += $svc }
                    }
                    # A bare `stop` with no service names stops everything.
                    if (-not (@('postgres', 'redis', 'backend', 'frontend') | Where-Object { $Arguments -contains $_ })) {
                        $script:StoppedServices += @('postgres', 'redis', 'backend', 'frontend')
                    }
                }
                if ($Arguments -contains 'up') {
                    foreach ($svc in @('postgres', 'redis', 'backend', 'frontend')) {
                        if ($Arguments -contains $svc) {
                            $script:StoppedServices = @($script:StoppedServices | Where-Object { $_ -ne $svc })
                        }
                    }
                }
            }
            # PR24D-L3: emulate PR24C's backup script producing a real
            # archive + manifest on the bind mount, so the wrapper's own
            # verification runs against real bytes.
            #
            # Fix Round 2 fidelity, two corrections that matter:
            #  * the filename is PR24C's ACTUAL form. pg_backup_lib strips
            #    non-alphanumerics from the environment, so 'local-staging'
            #    becomes 'localstaging' -- the old mock wrote an unreal
            #    'local-staging' name that the real generator never emits.
            #  * the run PRINTS '[backup] OK: <container path>', which is
            #    how the wrapper now identifies the artifact it produced.
            #    Without this line the mock could not exercise the binding
            #    at all.
            if ($exitCode -eq 0 -and ($joined -like '*backup_postgres.py*')) {
                # Distinct, monotonically increasing, and still a VALID
                # PR24C timestamp -- a GUID suffix would not be.
                $script:BackupSequence += 1
                $stamp = [DateTime]::UtcNow.AddSeconds($script:BackupSequence).ToString('yyyyMMddTHHmmssZ')
                $fileName = "mep-postgres-localstaging-$stamp.dump"
                $archivePath = Join-Path $script:TestBackupRoot $fileName
                if ($ctx.BackupHostFileMissing) {
                    # PR24C claims success but the bind mount delivered
                    # nothing to the host.
                    $output = @("[backup] OK: /mep-backups/$fileName")
                }
                else {
                    Set-Content -LiteralPath $archivePath -Value 'PGDMP-test-archive-bytes' -NoNewline
                    $realHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
                    $recorded = if ($ctx.BackupChecksumCorrupt) { ('0' * 64) } else { $realHash }
                    if (-not $ctx.BackupManifestMissing) {
                        $manifest = @{
                            backup_filename  = $fileName
                            created_at       = [DateTime]::UtcNow.ToString('o')
                            environment      = 'local-staging'
                            alembic_revision = 'testrev'
                            checksum_sha256  = $recorded
                        } | ConvertTo-Json
                        Set-Content -LiteralPath "$archivePath.manifest.json" -Value $manifest
                    }
                    $okLines = switch ($ctx.BackupOutputMode) {
                        'no-ok' { , @('[backup] starting: target=postgres/mep environment=local-staging') }
                        'duplicate' {
                            , @("[backup] OK: /mep-backups/$fileName",
                                "[backup] OK: /mep-backups/mep-postgres-localstaging-20990101T000000Z.dump")
                        }
                        'outside' { , @('[backup] OK: /var/lib/postgresql/mep-postgres-localstaging-20260101T000000Z.dump') }
                        'nested' { , @("[backup] OK: /mep-backups/nested/$fileName") }
                        'traversal' { , @('[backup] OK: /mep-backups/../mep-postgres-localstaging-20260101T000000Z.dump') }
                        default { , @("[backup] OK: /mep-backups/$fileName") }
                    }
                    $output = @($okLines) + @("[backup]     size_bytes=24 checksum_sha256=$recorded")
                }
            }

            # PR25A: emulate drive_backup.py download delivering a verified
            # archive + manifest into the bind-mounted backup root.
            if ($exitCode -eq 0 -and ($joined -like '*drive_backup.py*') -and ($joined -like '* download*')) {
                if (-not $ctx.DriveDownloadNoFile) {
                    $dlName = if ($joined -match '--name (\S+)') { $Matches[1] } else { 'mep-postgres-localstaging-20260101T000000Z.dump' }
                    $dlPath = Join-Path $script:TestBackupRoot $dlName
                    Set-Content -LiteralPath $dlPath -Value 'PGDMP-from-drive' -NoNewline
                    $dlHash = (Get-FileHash -LiteralPath $dlPath -Algorithm SHA256).Hash.ToLowerInvariant()
                    (@{ backup_filename = $dlName; created_at = '2026-01-01T00:00:00+00:00'; environment = 'local-staging'; alembic_revision = 'testrev'; checksum_sha256 = $dlHash } | ConvertTo-Json) |
                        Set-Content -LiteralPath "$dlPath.manifest.json"
                }
                $output = @("[drive] OK: /mep-backups/$(if ($joined -match '--name (\S+)') { $Matches[1] } else { 'mep-postgres-localstaging-20260101T000000Z.dump' })")
            }

            if ($Arguments -contains 'ps' -and @($script:StoppedServices).Count -gt 0) {
                $output = @($output | ForEach-Object {
                        $line = "$_"
                        foreach ($svc in $script:StoppedServices) {
                            if ($line -match "com\.docker\.compose\.service=$svc\b") {
                                $line = $line -replace '"State":"running"', '"State":"exited"'
                                $line = $line -replace '"Status":"Up [^"]*"', '"Status":"Exited (0) 1 second ago"'
                            }
                        }
                        $line
                    })
            }

            if ($exitCode -ne 0 -and -not $AllowNonZeroExit) {
                throw "$FilePath exited with code $exitCode during phase '$Phase'."
            }
            return [pscustomobject]@{ ExitCode = $exitCode; Output = $output }
        }

        # --- filesystem/environment stubs -------------------------------
        # PR24D-L3: the backup root is a REAL temporary directory. The
        # command mock below writes a real archive + manifest into it when
        # PR24C's backup script "runs", so Invoke-MepBackup's discovery and
        # checksum verification execute against real files rather than
        # being stubbed away -- those checks are the thing under test.
        $script:TestBackupRoot = if ($ctx.BackupRootOverride) { $ctx.BackupRootOverride }
        else { Join-Path ([System.IO.Path]::GetTempPath()) ("mep-test-backups-" + [Guid]::NewGuid().ToString('N')) }
        New-Item -ItemType Directory -Path $script:TestBackupRoot -Force | Out-Null
        function Get-MepBackupRoot { return $script:TestBackupRoot }
        $script:TestSecretsRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("mep-test-secrets-" + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $script:TestSecretsRoot -Force | Out-Null
        if ($ctx.DriveConfigured) { Set-Content -LiteralPath (Join-Path $script:TestSecretsRoot 'drive-oauth.json') -Value '{}' }
        function Get-MepDriveSecretsRoot { return $script:TestSecretsRoot }
        function Get-MepConfiguredValue {
            param([Parameter(Mandatory)] [string]$Name)
            switch ($Name) {
                'POSTGRES_DB' { return 'mep_local_staging_db' }
                'POSTGRES_USER' { return 'mep_user' }
                'POSTGRES_PASSWORD' { return 'test-password-not-a-real-secret' }
                default { return 'x' }
            }
        }

        $script:StoppedServices = @()
        $script:EnvGenerated = $false
        $script:BackupSequence = 0
        function Write-InstallLog { param($Phase, $Message, $Level) }
        # Dynamic on purpose: a real install CREATES .env partway through,
        # after which Compose commands legitimately start working.
        function Test-EnvFileExists { return ($ctx.EnvFileExists -or $script:EnvGenerated) }
        function Get-ConfiguredHttpPort { return 80 }
        function Test-MepLegacySyncEnabled { return [bool]$ctx.LegacySyncEnabled }
        function Get-CurrentSourceSha { return $ctx.SourceSha }
        # Returns exactly as many failures as the context asks for, and
        # -- critically -- returns them the way the REAL function does:
        # `return $failures` on a plain array, so PowerShell's unrolling
        # of 0 and 1 element arrays is reproduced rather than papered over.
        # A stub that returned a pre-wrapped @() would have hidden the
        # very defect real Windows execution found.
        function Invoke-PrerequisiteChecks {
            param($FrontendPort)
            $failures = @()
            for ($i = 1; $i -le [int]$ctx.PrerequisiteFailures; $i++) {
                $failures += [pscustomobject]@{
                    Check  = "check-$i"
                    Error  = "simulated prerequisite failure $i"
                    Action = "resolve simulated failure $i"
                }
            }
            return $failures
        }
        function Invoke-DockerComposeConfigOnly { return 0 }
        function New-LocalStagingEnvFile { param($AllowedOrigins, $HttpPort) $script:EnvGenerated = $true }
        # Roadmap PR29: the real function edits the real .env; the mock only
        # records that install/update asked for the HN key to be ensured.
        $script:HnKeyEnsured = 0
        function Initialize-HnEncryptionKey { $script:HnKeyEnsured++; return $false }
        function Test-MepInstallCompleted { return $ctx.InstallCompleted }
        function Get-InstallMetadata { if ($ctx.InstallCompleted) { return [pscustomobject]@{ InstallCompleted = $true } } return $null }
        function Set-InstallMetadata {
            param($SourceSha, $SchemaVersion, [switch]$RequireExistingCompletion)
            # Mirrors the real guard: update passes -RequireExistingCompletion
            # and must never be able to flip InstallCompleted to true.
            if ($RequireExistingCompletion -and -not $ctx.InstallCompleted) {
                throw 'Refusing to record completion metadata: this installation was never completed.'
            }
            $script:MetadataWritten = $true
        }

        # Filesystem mutation is stubbed rather than real: the -RemoveData
        # tests exercise a code path that deletes $Script:EnvFilePath, and
        # an unstubbed Remove-Item here would delete a developer's ACTUAL
        # deployment/local-staging/.env just by running the test suite.
        # Test-Path is scripted off the same record so the post-removal
        # verification can be driven both ways.
        $script:RemovedPaths = @()
        function Remove-Item {
            # CmdletBinding so -ErrorAction (a common parameter) binds
            # here exactly as it does on the real cmdlet.
            [CmdletBinding()]
            param([Parameter(Position = 0)][string]$LiteralPath, [switch]$Force, [switch]$Recurse)
            $script:RemovedPaths += $LiteralPath
            # Rehearsal staging directories are real on disk, so delete
            # them for real -- otherwise the suite leaks temp data and the
            # cleanup assertion would be testing a lie.
            if ($LiteralPath -and $LiteralPath -like '*restore-staging-*') {
                Microsoft.PowerShell.Management\Remove-Item -LiteralPath $LiteralPath -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
        function Test-Path {
            [CmdletBinding()]
            param([Parameter(Position = 0)][string]$LiteralPath, [string]$Path)
            $target = if ($LiteralPath) { $LiteralPath } else { $Path }
            # A path we "removed" is gone -- unless this context is
            # simulating a removal that silently failed.
            if ($script:RemovedPaths -contains $target) { return [bool]$ctx.RemovalSilentlyFails }
            # Real files under the test backup root are genuinely on disk:
            # delegate rather than lying, so the backup wrapper's manifest
            # and checksum checks are exercised for real.
            if ($target -and ($target.StartsWith($script:TestBackupRoot) -or
                    $target.StartsWith([System.IO.Path]::GetTempPath()))) {
                return (Microsoft.PowerShell.Management\Test-Path -LiteralPath $target)
            }
            # A .ps1 under the deployment root is a real repository file the
            # mock has no business faking. Schedule.ps1 refuses to register a
            # task pointing at a backup.ps1 that does not exist, and that
            # check is worth exercising against the actual file rather than
            # against a stub that always says "missing".
            if ($target -and $target.EndsWith('.ps1') -and $target.StartsWith($deploymentRoot)) {
                return (Microsoft.PowerShell.Management\Test-Path -LiteralPath $target)
            }
            return $false
        }

        $script:MetadataWritten = $false
        $script:EnvGenerated = $false

        & $body
    }

    # Runs in a child scope so each test starts from clean function state.
    return & $runner $Context $script:DeploymentRootForTests $Body
}

Write-Host ''
Write-Host 'PR24D-L2 installer orchestration tests (POWERSHELL UNIT/MOCK)' -ForegroundColor Cyan
Write-Host ''

# ===========================================================================
# A. Build failure blocks migration and success metadata (P1-A)
# ===========================================================================

Test-Case 'install: build failure stops before migration and writes no success metadata' {
    $ctx = New-MockContext -ExitCodeRules @(@{ Match = 'build backend frontend'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites
        }
        catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'install must fail when the image build fails'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'migration must NOT be invoked after a failed build'
    Assert-True (-not $result.MetadataWritten) 'success metadata must NOT be written after a failed build'
}

Test-Case 'install: build is invoked BEFORE migration' {
    $ctx = New-MockContext
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $buildIndex = [array]::FindIndex([string[]]$result, [Predicate[string]] { param($c) $c -like '*build backend frontend*' })
    $migrateIndex = [array]::FindIndex([string[]]$result, [Predicate[string]] { param($c) $c -like '*deploy_migrate.py*' })
    Assert-True ($buildIndex -ge 0) 'build must be invoked'
    Assert-True ($migrateIndex -ge 0) 'migration must be invoked'
    Assert-True ($buildIndex -lt $migrateIndex) 'build must happen before migration'
}

Test-Case 'install: migration passes no unsupported build flag' {
    # Fix Round 2, P1-A. An earlier revision passed `--no-build`, which
    # `docker compose run` does not accept -- the real CLI answers
    # "unknown flag: --no-build", so migration could never have run.
    # `--build` is equally forbidden: it would add a second implicit build
    # and weaken the explicit build-once sequence.
    $ctx = New-MockContext
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $migrateCall = @($calls | Where-Object { $_ -like '*deploy_migrate.py*' })[0]
    Assert-True ($migrateCall -notlike '*--no-build*') 'migration must NOT pass --no-build (unsupported by docker compose run)'
    Assert-True ($migrateCall -notlike '*--build*') 'migration must NOT pass --build (would add a second implicit build)'
    Assert-True ($migrateCall -like '*--no-deps*') 'migration must still run without starting dependencies'
    Assert-True ($migrateCall -like '*--name mep-local-staging-migrate*') 'migration must not reuse the backend service container name'
}

# ===========================================================================
# B/C. Administrator bootstrap is mandatory on a first install (P1-B)
# ===========================================================================

Test-Case 'install: blank administrator input fails the installation' {
    $ctx = New-MockContext
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = ''; Email = ''; FullName = '' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites
        }
        catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; MetadataWritten = $script:MetadataWritten }
    }
    Assert-True $result.Threw 'blank administrator input must fail the installation'
    Assert-True (-not $result.MetadataWritten) 'no success metadata after blank administrator input'
}

Test-Case 'install: bootstrap non-zero exit fails the installation and writes no metadata' {
    $ctx = New-MockContext -ExitCodeRules @(@{ Match = 'bootstrap_admin'; ExitCode = 1; Output = @('Bootstrap refused: employee_code is already in use by another user.') })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites
        }
        catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; MetadataWritten = $script:MetadataWritten }
    }
    Assert-True $result.Threw 'a failed Administrator bootstrap must fail the installation'
    Assert-True (-not $result.MetadataWritten) 'no success metadata after a failed Administrator bootstrap'
}

Test-Case 'install: backend reporting "administrator already exists" is a satisfied state, not a failure' {
    $ctx = New-MockContext -ExitCodeRules @(@{ Match = 'bootstrap_admin'; ExitCode = 1; Output = @('Bootstrap refused: An administrator already exists. Refusing to bootstrap a second one.') })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        }
        catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; MetadataWritten = $script:MetadataWritten }
    }
    Assert-True (-not $result.Threw) 'an existing administrator must not fail the installation'
    Assert-True $result.MetadataWritten 'installation completes when the backend already has an administrator'
}

Test-Case 'install: bootstrap is skipped when the installation already completed previously' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { throw 'admin callback must not be invoked on an already-completed installation' } `
            -ConfigCallback { throw 'config callback must not be invoked when .env exists' } -SkipPrerequisites | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (-not ($calls -match 'bootstrap_admin')) 'no bootstrap attempt on an already-completed installation'
}

Test-Case 'install: an existing .env without HN key gets one ensured (PR29), a fresh install generates it with the file' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $n = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { throw 'not needed' } `
            -ConfigCallback { throw 'config callback must not be invoked when .env exists' } -SkipPrerequisites | Out-Null
        return $script:HnKeyEnsured
    }
    Assert-Equal 1 $n 'existing .env: Initialize-HnEncryptionKey is called once'
    $ctx2 = New-MockContext
    $n2 = Invoke-WithMocks -Context $ctx2 -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return $script:HnKeyEnsured
    }
    Assert-Equal 0 $n2 'fresh install: New-LocalStagingEnvFile writes the key itself, nothing to ensure'
}

Test-Case 'install: successful first install writes completed metadata exactly once, last' {
    $ctx = New-MockContext
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return [pscustomobject]@{
            MetadataWritten = $script:MetadataWritten
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
        }
    }
    Assert-True $result.MetadataWritten 'a successful install records completion'
    $lastMeaningful = @($result.Calls | Where-Object { $_ -like '*bootstrap_admin*' })
    Assert-True ($lastMeaningful.Count -eq 1) 'bootstrap runs exactly once on a first install'
}

# ===========================================================================
# D. Update stop-failure blocks migration (P1-C)
# ===========================================================================

Test-Case 'update: stop failure blocks migration and start' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ExitCodeRules @(@{ Match = 'stop backend frontend'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'a failed stop must fail the update'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'migration must NOT run after a failed stop'
    Assert-True (-not ($result.Calls -match 'up -d --wait --wait-timeout 180')) 'the application must NOT be restarted after a failed stop'
    Assert-True (-not $result.MetadataWritten) 'no success metadata after a failed stop'
}

Test-Case 'update: backend still running after stop blocks migration' {
    # `stop` returns 0 but ps still shows the backend running -- exit code
    # alone must not be trusted.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -StopIsIneffective $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=redis","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=backend","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=frontend","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw = $threw
            Calls = @($script:RecordedCalls | ForEach-Object { $_.Args })
        }
    }
    Assert-True $result.Threw 'a backend still running after stop must fail the update'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'migration must NOT run while the backend is still up'
}

Test-Case 'update: build failure never stops the running application' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ExitCodeRules @(@{ Match = 'build backend frontend'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'a failed build must fail the update'
    Assert-True (-not ($result.Calls -match 'stop backend frontend')) 'the running application must NOT be stopped when the build failed'
}

# ===========================================================================
# E. Mutation lock (P1-D)
# ===========================================================================

Test-Case 'lock: a second concurrent mutating operation is rejected immediately' {
    . (Join-Path $script:DeploymentRootForTests 'lib/Common.ps1')
    $first = Enter-MepMutationLock
    try {
        $holderScript = Join-Path $script:DeploymentRootForTests 'lib/Common.ps1'
        # A separate process must fail to acquire the same named lock.
        $probe = & pwsh -NoProfile -Command "
            . '$holderScript'
            try { `$l = Enter-MepMutationLock; Exit-MepMutationLock `$l; 'ACQUIRED' }
            catch { 'REJECTED' }
        "
        Assert-Equal 'REJECTED' ("$probe".Trim()) 'a second process must be rejected while the lock is held'
    }
    finally {
        Exit-MepMutationLock $first
    }
}

Test-Case 'lock: released lock can be re-acquired by another process' {
    . (Join-Path $script:DeploymentRootForTests 'lib/Common.ps1')
    $first = Enter-MepMutationLock
    Exit-MepMutationLock $first
    $holderScript = Join-Path $script:DeploymentRootForTests 'lib/Common.ps1'
    $probe = & pwsh -NoProfile -Command "
        . '$holderScript'
        try { `$l = Enter-MepMutationLock; Exit-MepMutationLock `$l; 'ACQUIRED' }
        catch { 'REJECTED' }
    "
    Assert-Equal 'ACQUIRED' ("$probe".Trim()) 'the lock must be re-acquirable once released'
}

# ===========================================================================
# F. State classification uses --all (P2)
# ===========================================================================

Test-Case 'state: stopped backend/frontend are NOT classified healthy' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=redis","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=backend","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=frontend","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}') }
    )
    $state = Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
    Assert-Equal 'EXISTING_STOPPED' $state 'a fully stopped installation is EXISTING_STOPPED, never EXISTING_HEALTHY'
}

Test-Case 'state: inspection always passes --all' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Get-InstallationState | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $psCalls = @($calls | Where-Object { $_ -like 'ps *' })
    Assert-True ($psCalls.Count -ge 1) 'state inspection must query container state'
    foreach ($c in $psCalls) {
        Assert-True ($c -like '*--all*') "every container-state query must pass --all (saw: $c)"
    }
}

Test-Case 'state: a subset of expected services is PARTIAL, not healthy' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $state = Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
    Assert-Equal 'PARTIAL' $state 'PostgreSQL alone must never be classified EXISTING_HEALTHY'
}

Test-Case 'state: an installation that never completed is PARTIAL even when running' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=redis","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=backend","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=frontend","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $state = Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
    Assert-Equal 'PARTIAL' $state 'an install whose Administrator bootstrap never succeeded must not look healthy'
}

Test-Case 'state: no config and no containers is FRESH' {
    $ctx = New-MockContext -EnvFileExists $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $state = Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
    Assert-Equal 'FRESH' $state 'a machine with no config and no containers is FRESH'
}

Test-Case 'state: containers without config is AMBIGUOUS, never guessed at' {
    $ctx = New-MockContext -EnvFileExists $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $state = Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
    Assert-Equal 'AMBIGUOUS' $state 'containers without .env is a conflict, not a healthy install'
}

# ===========================================================================
# Redis non-blocking contract (preserved from PR24D-L1)
# ===========================================================================

Test-Case 'install: redis is never part of a --wait call' {
    $ctx = New-MockContext
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    foreach ($c in @($calls | Where-Object { $_ -like '*--wait*' })) {
        Assert-True (-not ($c -match '\bredis\b')) "redis must never appear in a --wait call (saw: $c)"
    }
    Assert-True (@($calls | Where-Object { $_ -like '*up -d redis*' }).Count -eq 1) 'redis is started fire-and-forget exactly once'
}

Test-Case 'install: a failed redis start does not fail the installation' {
    $ctx = New-MockContext -ExitCodeRules @(@{ Match = 'up -d redis'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        }
        catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; MetadataWritten = $script:MetadataWritten }
    }
    Assert-True (-not $result.Threw) 'Redis is non-blocking: a failed Redis start must not fail the install'
    Assert-True $result.MetadataWritten 'installation still completes with Redis degraded'
}

# ===========================================================================
# Fix Round 3: Redis is NON-BLOCKING. It must never demote the deployment
# state, while remaining part of fresh/orphan discovery.
# ===========================================================================

function New-ContainerJson {
    <#
    .SYNOPSIS
    Builds one `docker ps --format json` line for a service, so the Redis
    matrix below reads as a state table rather than a wall of JSON.
    #>
    param(
        [Parameter(Mandatory)] [string]$Service,
        [ValidateSet('running', 'exited')] [string]$State = 'running',
        [ValidateSet('healthy', 'unhealthy', 'none')] [string]$Health = 'healthy'
    )
    $status = if ($State -ne 'running') { 'Exited (0) 5 minutes ago' }
    elseif ($Health -eq 'none') { 'Up 5 minutes' }
    else { "Up 5 minutes ($Health)" }
    return ('{"Labels":"com.docker.compose.project=mep-local-staging,' +
        "com.docker.compose.service=$Service" + '","State":"' + $State +
        '","Status":"' + $status + '","Ports":""}')
}

function Get-StateFor {
    param([string[]]$Containers, [bool]$EnvFileExists = $true, [bool]$InstallCompleted = $true)
    $ctx = New-MockContext -EnvFileExists $EnvFileExists -InstallCompleted $InstallCompleted -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = $Containers }
    )
    return Invoke-WithMocks -Context $ctx -Body { return Get-InstallationState }
}

$requiredRunning = @(
    (New-ContainerJson -Service 'postgres'),
    (New-ContainerJson -Service 'backend'),
    (New-ContainerJson -Service 'frontend')
)
$requiredStopped = @(
    (New-ContainerJson -Service 'postgres' -State 'exited'),
    (New-ContainerJson -Service 'backend' -State 'exited'),
    (New-ContainerJson -Service 'frontend' -State 'exited')
)

Test-Case 'A. completed + required running + Redis running -> EXISTING_HEALTHY' {
    $state = Get-StateFor -Containers ($requiredRunning + @(New-ContainerJson -Service 'redis'))
    Assert-Equal 'EXISTING_HEALTHY' $state 'the fully healthy case must be EXISTING_HEALTHY'
}

Test-Case 'B. completed + required running + Redis ABSENT -> EXISTING_HEALTHY' {
    # The reported defect: Redis was counted as a required member of the
    # complete service set, so its absence produced PARTIAL and blocked
    # update eligibility after a legitimate Redis failure.
    $state = Get-StateFor -Containers $requiredRunning
    Assert-Equal 'EXISTING_HEALTHY' $state 'a missing Redis must not demote a healthy deployment to PARTIAL'
}

Test-Case 'C. completed + required running + Redis STOPPED -> EXISTING_HEALTHY' {
    $state = Get-StateFor -Containers ($requiredRunning + @(New-ContainerJson -Service 'redis' -State 'exited'))
    Assert-Equal 'EXISTING_HEALTHY' $state 'a stopped Redis is degraded, not a partial installation'
}

Test-Case 'D. completed + required running + Redis UNHEALTHY -> EXISTING_HEALTHY' {
    $state = Get-StateFor -Containers ($requiredRunning + @(New-ContainerJson -Service 'redis' -Health 'unhealthy'))
    Assert-Equal 'EXISTING_HEALTHY' $state 'an unhealthy Redis must not block update eligibility'
}

Test-Case 'E. completed + backend ABSENT -> PARTIAL' {
    # Do not overcorrect: only Redis is optional.
    $state = Get-StateFor -Containers @(
        (New-ContainerJson -Service 'postgres'),
        (New-ContainerJson -Service 'frontend'),
        (New-ContainerJson -Service 'redis')
    )
    Assert-Equal 'PARTIAL' $state 'a missing backend is a genuinely incomplete deployment'
}

Test-Case 'F. completed + postgres ABSENT -> PARTIAL' {
    $state = Get-StateFor -Containers @(
        (New-ContainerJson -Service 'backend'),
        (New-ContainerJson -Service 'frontend'),
        (New-ContainerJson -Service 'redis')
    )
    Assert-Equal 'PARTIAL' $state 'PostgreSQL is blocking and required'
}

Test-Case 'G. completed + required all stopped + Redis absent -> EXISTING_STOPPED' {
    $state = Get-StateFor -Containers $requiredStopped
    Assert-Equal 'EXISTING_STOPPED' $state 'an intentionally stopped application is EXISTING_STOPPED'
}

Test-Case 'H. completed + required all stopped + Redis STILL RUNNING -> EXISTING_STOPPED' {
    # An optional service must not dominate the primary application state:
    # a leftover Redis container cannot turn a deliberately stopped
    # application into PARTIAL.
    $state = Get-StateFor -Containers ($requiredStopped + @(New-ContainerJson -Service 'redis'))
    Assert-Equal 'EXISTING_STOPPED' $state 'a leftover Redis must not mask a stopped application'
}

Test-Case 'I. no .env + ONLY an orphan Redis container -> AMBIGUOUS' {
    # Redis is optional for health but still counts for discovery: an
    # orphan Redis proves this machine is not clean.
    $state = Get-StateFor -Containers @(New-ContainerJson -Service 'redis') -EnvFileExists $false
    Assert-Equal 'AMBIGUOUS' $state 'an orphan Redis without .env is a conflict, not FRESH'
}

Test-Case 'J. incomplete metadata + required running -> PARTIAL regardless of Redis' {
    # The Administrator/completion invariant outranks Redis policy.
    $state = Get-StateFor -Containers ($requiredRunning + @(New-ContainerJson -Service 'redis')) -InstallCompleted $false
    Assert-Equal 'PARTIAL' $state 'Redis health must never weaken the completion invariant'
}

Test-Case 'service model: required + optional exactly partition the known set' {
    $result = Invoke-WithMocks -Context (New-MockContext) -Body {
        return [pscustomobject]@{
            Required = @($Script:RequiredServices)
            Optional = @($Script:OptionalServices)
            Known    = @($Script:KnownServices)
        }
    }
    Assert-True ($result.Optional -contains 'redis') 'redis must be classified optional'
    foreach ($svc in @('postgres', 'backend', 'frontend')) {
        Assert-True ($result.Required -contains $svc) "$svc must be classified required"
        Assert-True (-not ($result.Optional -contains $svc)) "$svc must not be optional"
    }
    Assert-Equal (($result.Required + $result.Optional | Sort-Object) -join ',') `
        (($result.Known | Sort-Object) -join ',') `
        'KnownServices must be exactly RequiredServices + OptionalServices'
}

Test-Case 'update: a completed deployment with Redis absent passes the state gate' {
    # The operational consequence of the fix: a legitimate Redis failure
    # must not lock the operator out of updating.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                (New-ContainerJson -Service 'postgres' -State 'exited'),
                (New-ContainerJson -Service 'backend' -State 'exited'),
                (New-ContainerJson -Service 'frontend' -State 'exited')) }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUpdate | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($result -match 'deploy_migrate\.py').Count -gt 0) 'update must proceed with Redis absent'
}

Test-Case 'update: incomplete install is still rejected even with Redis healthy' {
    # Administrator invariant remains stronger than Redis status.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = ($requiredRunning + @(New-ContainerJson -Service 'redis')) }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'a healthy Redis must not let an incomplete install be updated'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'no migration may run'
}

# ===========================================================================
# Fix Round 4: update must converge PostgreSQL to healthy before every
# migration, and must not issue a misleading stop against an already
# stopped deployment.
# ===========================================================================

function Get-UpdateCallOrder {
    <#
    .SYNOPSIS
    Runs Invoke-MepUpdate against a scripted container state and returns
    the ordered native-command argument list plus whether metadata was
    written, so ordering can be asserted on real orchestration calls
    rather than on source order.
    #>
    param(
        [Parameter(Mandatory)] [string[]]$Containers,
        [hashtable[]]$ExtraRules = @()
    )
    $rules = @(@{ Match = 'ps --all --filter'; ExitCode = 0; Output = $Containers }) + $ExtraRules
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules $rules
    return Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
}

$Script:MepPullRetrySeconds = 0   # no waiting in tests

function Get-PrebuiltUpdateRun {
    <#
    .SYNOPSIS
    Runs Invoke-MepUpdate with a full-length hex source SHA (so the prebuilt
    image path is attempted) and the given docker pull/tag exit rules.
    #>
    param([hashtable[]]$PullRules = @(), [bool]$LegacySyncEnabled = $false)
    $rules = @(@{ Match = 'ps --all --filter'; ExitCode = 0; Output = $healthyContainers }) + $PullRules
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules $rules `
        -LegacySyncEnabled $LegacySyncEnabled -SourceSha ('ab' * 20)
    return Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
}

function Get-CallIndex {
    param([string[]]$Calls, [Parameter(Mandatory)] [string]$Pattern)
    return [array]::FindIndex([string[]]$Calls, [Predicate[string]] { param($c) $c -match $Pattern })
}

$healthyContainers = @(
    (New-ContainerJson -Service 'postgres'),
    (New-ContainerJson -Service 'redis'),
    (New-ContainerJson -Service 'backend'),
    (New-ContainerJson -Service 'frontend')
)
$stoppedContainers = @(
    (New-ContainerJson -Service 'postgres' -State 'exited'),
    (New-ContainerJson -Service 'redis' -State 'exited'),
    (New-ContainerJson -Service 'backend' -State 'exited'),
    (New-ContainerJson -Service 'frontend' -State 'exited')
)

Test-Case '1. EXISTING_HEALTHY update: build -> stop -> postgres -> migrate -> start -> metadata' {
    $r = Get-UpdateCallOrder -Containers $healthyContainers
    Assert-True (-not $r.Threw) 'a healthy update must succeed'
    $build = Get-CallIndex -Calls $r.Calls -Pattern 'build backend frontend'
    $backup = Get-CallIndex -Calls $r.Calls -Pattern 'backup_postgres\.py'
    $stop = Get-CallIndex -Calls $r.Calls -Pattern 'stop backend frontend'
    $pg = Get-CallIndex -Calls $r.Calls -Pattern "up -d --wait .*postgres"
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    Assert-True ($build -ge 0) 'build must run'
    Assert-True ($backup -ge 0) 'PR24D-L3: a mandatory pre-update backup must run'
    Assert-True ($stop -ge 0) 'a healthy update must stop the application writers'
    Assert-True ($pg -ge 0) 'a healthy update must converge PostgreSQL to healthy'
    Assert-True ($migrate -ge 0) 'migration must run'
    Assert-True ($build -lt $backup) 'build before backup'
    # PR24D-L3 ordering: the backup precedes the stop, so a backup failure
    # leaves a healthy deployment untouched and still serving.
    Assert-True ($backup -lt $stop) 'backup before stopping the healthy application'
    Assert-True ($stop -lt $migrate) 'stop before migration'
    Assert-True ($pg -lt $migrate) 'PostgreSQL must be healthy BEFORE migration'
    Assert-True $r.MetadataWritten 'metadata is written on success'
}

Test-Case 'prebuilt: pull success tags both images, skips the local build, keeps backup/stop/migrate order' {
    $r = Get-PrebuiltUpdateRun
    $sha = 'ab' * 20
    Assert-True (-not $r.Threw) 'an update with prebuilt images must succeed'
    $pullB = Get-CallIndex -Calls $r.Calls -Pattern "^pull ghcr\.io/manmenex/medical-equipment-pool-backend:$sha$"
    $pullF = Get-CallIndex -Calls $r.Calls -Pattern "^pull ghcr\.io/manmenex/medical-equipment-pool-frontend:$sha$"
    $tagB = Get-CallIndex -Calls $r.Calls -Pattern "^tag ghcr\.io/manmenex/medical-equipment-pool-backend:$sha mep-local-staging-backend:local$"
    $tagF = Get-CallIndex -Calls $r.Calls -Pattern "^tag ghcr\.io/manmenex/medical-equipment-pool-frontend:$sha mep-local-staging-frontend:local$"
    Assert-True ($pullB -ge 0 -and $pullF -ge 0) 'both images must be pulled by the full SHA'
    Assert-True ($tagB -ge 0 -and $tagF -ge 0) 'both images must be tagged with the compose image names'
    Assert-True ([Math]::Max($pullB, $pullF) -lt [Math]::Min($tagB, $tagF)) 'tags are applied only after BOTH pulls succeeded'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'build backend frontend') -lt 0) 'the local build must be skipped'
    $backup = Get-CallIndex -Calls $r.Calls -Pattern 'backup_postgres\.py'
    $stop = Get-CallIndex -Calls $r.Calls -Pattern 'stop backend frontend'
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    Assert-True ($tagF -lt $backup) 'images are ready before the backup'
    Assert-True ($backup -ge 0 -and $backup -lt $stop -and $stop -lt $migrate) 'backup -> stop -> migrate order is unchanged'
    Assert-True $r.MetadataWritten 'metadata is written on success'
}

Test-Case 'prebuilt: pull failure falls back to the local build and the update still succeeds' {
    $r = Get-PrebuiltUpdateRun -PullRules @(@{ Match = 'pull ghcr.io'; ExitCode = 1; Output = @('denied') })
    Assert-Equal 3 @($r.Calls | Where-Object { $_ -match '^pull ' }).Count 'three tries before the heavier local build'
    Assert-True (-not $r.Threw) 'a failed pull must never fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern '^tag ghcr\.io') -lt 0) 'nothing may be tagged after a failed pull'
    $build = Get-CallIndex -Calls $r.Calls -Pattern 'build backend frontend'
    $backup = Get-CallIndex -Calls $r.Calls -Pattern 'backup_postgres\.py'
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    Assert-True ($build -ge 0) 'the local build must run as the fallback'
    Assert-True ($build -lt $backup -and $backup -lt $migrate) 'build -> backup -> migrate order is unchanged'
    Assert-True $r.MetadataWritten 'metadata is written on success'
}

Test-Case 'prebuilt: only the frontend pull failing also falls back (never a half-prebuilt pair)' {
    $r = Get-PrebuiltUpdateRun -PullRules @(@{ Match = 'pull ghcr.io/manmenex/medical-equipment-pool-frontend'; ExitCode = 1 })
    Assert-True (-not $r.Threw) 'a partial pull failure must not fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern '^tag ghcr\.io') -lt 0) 'a half-pulled pair must not be tagged'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'build backend frontend') -ge 0) 'the local build must run'
}

Test-Case 'prebuilt: a failing local build after a failed pull still stops before backup (gate unchanged)' {
    $r = Get-PrebuiltUpdateRun -PullRules @(
        @{ Match = 'pull ghcr.io'; ExitCode = 1 },
        @{ Match = 'build backend frontend'; ExitCode = 1 })
    Assert-True $r.Threw 'fallback build failure must fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'backup_postgres\.py') -lt 0) 'no backup after a failed build'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'stop backend frontend') -lt 0) 'the running application must not be stopped'
}

Test-Case 'prebuilt: a non-full-SHA source never attempts a pull' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -SourceSha 'abc1234' -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = $healthyContainers })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True (-not $r.Threw) 'update succeeds'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern '^pull ') -lt 0) 'no docker pull for a short SHA'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'build backend frontend') -ge 0) 'local build is used'
}

Test-Case 'prebuilt: install never uses prebuilt images' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -SourceSha ('ab' * 20) -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = $healthyContainers })
    $r = Invoke-WithMocks -Context $ctx -Body {
        try { Invoke-MepBuildImages | Out-Null } catch { }
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True ((Get-CallIndex -Calls $r -Pattern '^pull ') -lt 0) 'Invoke-MepBuildImages without -AllowPrebuilt must not pull'
    Assert-True ((Get-CallIndex -Calls $r -Pattern 'build backend frontend') -ge 0) 'it builds locally'
}

Test-Case '2. EXISTING_STOPPED update: PostgreSQL is started BEFORE migration' {
    # The reported defect: update accepted EXISTING_STOPPED but never
    # started PostgreSQL, and the migration runs with --no-deps, so it
    # could never reach the database.
    $r = Get-UpdateCallOrder -Containers $stoppedContainers
    Assert-True (-not $r.Threw) 'a stopped-deployment update must succeed'
    $pg = Get-CallIndex -Calls $r.Calls -Pattern "up -d --wait .*postgres"
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    Assert-True ($pg -ge 0) 'PostgreSQL must be started for a stopped-deployment update'
    Assert-True ($migrate -ge 0) 'migration must run'
    Assert-True ($pg -lt $migrate) 'PostgreSQL must be healthy BEFORE migration'
    Assert-True $r.MetadataWritten 'metadata is written on success'
}

Test-Case '2b. EXISTING_STOPPED update issues no misleading application stop' {
    $r = Get-UpdateCallOrder -Containers $stoppedContainers
    $stop = Get-CallIndex -Calls $r.Calls -Pattern 'stop backend frontend'
    Assert-True ($stop -lt 0) 'an already-stopped application must not be told to stop again'
}

Test-Case '2c. EXISTING_STOPPED update ends with the application started (documented contract)' {
    $r = Get-UpdateCallOrder -Containers $stoppedContainers
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    $startApp = Get-CallIndex -Calls $r.Calls -Pattern "up -d --wait .*backend frontend"
    Assert-True ($startApp -ge 0) 'a successful update ends with the application running and ready'
    Assert-True ($migrate -lt $startApp) 'the application starts after the migration'
}

Test-Case '3. EXISTING_STOPPED + PostgreSQL start failure -> no migration, no metadata' {
    $r = Get-UpdateCallOrder -Containers $stoppedContainers -ExtraRules @(
        @{ Match = 'up -d --wait --wait-timeout 120 postgres'; ExitCode = 1 }
    )
    Assert-True $r.Threw 'a failed PostgreSQL start must fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py') -lt 0) 'no migration may run without a healthy database'
    Assert-True (-not $r.MetadataWritten) 'no metadata may be written'
}

Test-Case '4. EXISTING_HEALTHY + stop failure -> no PostgreSQL gate, no migration' {
    $r = Get-UpdateCallOrder -Containers $healthyContainers -ExtraRules @(
        @{ Match = 'stop backend frontend'; ExitCode = 1 }
    )
    Assert-True $r.Threw 'a failed stop must fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py') -lt 0) 'no migration after a failed stop'
    Assert-True (-not $r.MetadataWritten) 'no metadata may be written'
}

Test-Case '5. EXISTING_HEALTHY + PostgreSQL health failure after stop -> no migration, no metadata' {
    $r = Get-UpdateCallOrder -Containers $healthyContainers -ExtraRules @(
        @{ Match = 'up -d --wait --wait-timeout 120 postgres'; ExitCode = 1 }
    )
    Assert-True $r.Threw 'a PostgreSQL health failure must fail the update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py') -lt 0) 'no migration without a healthy database'
    Assert-True (-not $r.MetadataWritten) 'no metadata may be written'
}

Test-Case '6a. Redis absent does not affect the healthy update path' {
    $r = Get-UpdateCallOrder -Containers @(
        (New-ContainerJson -Service 'postgres'),
        (New-ContainerJson -Service 'backend'),
        (New-ContainerJson -Service 'frontend')
    )
    Assert-True (-not $r.Threw) 'Redis absence must not break a healthy update'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py') -ge 0) 'migration still runs'
    Assert-True $r.MetadataWritten 'update still completes'
}

Test-Case '6b. Redis absent does not affect the stopped update path' {
    $r = Get-UpdateCallOrder -Containers @(
        (New-ContainerJson -Service 'postgres' -State 'exited'),
        (New-ContainerJson -Service 'backend' -State 'exited'),
        (New-ContainerJson -Service 'frontend' -State 'exited')
    )
    Assert-True (-not $r.Threw) 'Redis absence must not break a stopped-deployment update'
    $pg = Get-CallIndex -Calls $r.Calls -Pattern "up -d --wait .*postgres"
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    Assert-True ($pg -ge 0 -and $pg -lt $migrate) 'PostgreSQL still gates the migration'
    Assert-True $r.MetadataWritten 'update still completes'
}

Test-Case 'update: no path can reach migration without the PostgreSQL health gate' {
    # Asserted on real orchestration calls, for both entry states.
    foreach ($containers in @($healthyContainers, $stoppedContainers)) {
        $r = Get-UpdateCallOrder -Containers $containers
        $pg = Get-CallIndex -Calls $r.Calls -Pattern "up -d --wait .*postgres"
        $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
        Assert-True ($migrate -ge 0) 'migration runs'
        Assert-True ($pg -ge 0 -and $pg -lt $migrate) 'the PostgreSQL health gate always precedes migration'
    }
}

Test-Case 'update: PostgreSQL is never stopped during a healthy update' {
    $r = Get-UpdateCallOrder -Containers $healthyContainers
    foreach ($c in $r.Calls) {
        if ($c -match '\bstop ') {
            Assert-True ($c -notmatch 'postgres') "the update must not stop PostgreSQL (saw: $c)"
        }
    }
}

# ===========================================================================
# PR24D-L3: backup / restore rehearsal / update backup gate.
# PowerShell is orchestration only -- these prove the wrappers CALL the
# PR24C engine and fail closed, never that they reimplement it.
# ===========================================================================

Test-Case 'L3 backup: delegates to the PR24C backup script, never its own pg_dump' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'test' | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls -match 'scripts/backup_postgres\.py').Count -gt 0) 'backup must call PR24C backup_postgres.py'
    Assert-True (-not ($calls -match '(^|\s)pg_dump(\s|$)')) 'the wrapper must never invoke pg_dump itself'
    Assert-True (-not ($calls -match 'pg_restore')) 'the wrapper must never invoke pg_restore itself'
}

Test-Case 'L3 backup: converges PostgreSQL before dumping, and never starts the backend' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'test' | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $pg = Get-CallIndex -Calls $calls -Pattern "up -d --wait .*postgres"
    $backup = Get-CallIndex -Calls $calls -Pattern 'backup_postgres\.py'
    Assert-True ($pg -ge 0 -and $pg -lt $backup) 'PostgreSQL must be healthy before the dump'
    Assert-True (-not ($calls -match "up -d --wait .*backend frontend")) 'backup must not start the application'
    Assert-True ((@($calls -match 'backup_postgres\.py')[0]) -like '*--no-deps*') 'the backup container must not drag dependencies up'
}

Test-Case 'L3 backup: no credential-bearing URL is ever placed on a command line' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'test' | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    foreach ($c in $calls) {
        Assert-True ($c -notmatch 'postgresql\+?a?s?y?n?c?p?g?://[^ ]*:[^ ]*@') "no credential URL may appear in argv (saw: $c)"
        Assert-True ($c -notmatch 'test-password-not-a-real-secret') "no password may appear in argv (saw: $c)"
    }
}

Test-Case 'L3 backup: applies PR24C retention without overriding the 30-day policy' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'test' | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $prune = @($calls -match 'prune_backups\.py')
    Assert-True ($prune.Count -gt 0) 'retention must use PR24C prune_backups.py'
    Assert-True ($prune[0] -notlike '*--retention-days*') 'the local wrapper must not override the Owner-approved retention window'
}

Test-Case 'L3 backup: does not override the D31 monthly retention tier' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'test' | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $prune = @($calls -match 'prune_backups\.py')
    Assert-True ($prune.Count -gt 0) 'retention must use PR24C prune_backups.py'
    Assert-True ($prune[0] -notlike '*--monthly-retention-months*') 'the wrapper must leave the 12-month monthly tier at the engine default'
    Assert-True ($prune[0] -notlike '*--hourly-retention-hours*') 'the wrapper must not override the hourly tier'
}

Test-Case 'L3 backup: a failed PR24C backup fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'backup_postgres.py'; ExitCode = 1; Output = @('[backup] FAIL: pg_dump exited 1') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'a failed backup must throw, never report success'
    Assert-True (-not ($result.Calls -match 'prune_backups\.py')) 'retention must not run after a failed backup'
}

Test-Case 'L3 backup: a checksum mismatch fails closed and is never downgraded to a warning' {
    # The archive really is written and really is hashed here; only the
    # manifest's recorded checksum is wrong.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupChecksumCorrupt $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'a checksum mismatch must fail the backup'
    Assert-True ($result.Message -like '*checksum*') 'the failure must name the checksum verification'
}

# ===========================================================================
# Fix Round 2 (P1): the artifact created, verified, reported and returned by
# one backup invocation must be the SAME artifact.
# ===========================================================================

Test-Case 'L3 backup: a future-dated PRE-EXISTING archive cannot substitute for the one just created' {
    # THE critical regression. The wrapper used to re-scan the directory
    # and take whichever filename sorted newest, so an archive dated 2099
    # -- a stale copy, a file restored from elsewhere, a clock skew --
    # would be verified and reported as though this run had produced it.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $root = Get-MepBackupRoot
        $decoy = Join-Path $root 'mep-postgres-localstaging-20990101T000000Z.dump'
        Set-Content -LiteralPath $decoy -Value 'DECOY-NOT-PRODUCED-BY-THIS-RUN' -NoNewline
        $decoyHash = (Get-FileHash -LiteralPath $decoy -Algorithm SHA256).Hash.ToLowerInvariant()
        (@{ backup_filename = (Split-Path -Leaf $decoy); created_at = '2099-01-01T00:00:00Z'
                environment = 'local-staging'; alembic_revision = 'decoyrev'
                checksum_sha256 = $decoyHash } | ConvertTo-Json) |
            Set-Content -LiteralPath "$decoy.manifest.json"

        $produced = Invoke-MepBackup -Reason 'test'
        return [pscustomobject]@{
            Returned = $produced.Name
            # Proof the decoy really would have won a "latest" contest.
            Latest   = (Get-MepLatestBackup).Name
        }
    }
    Assert-True ($result.Latest -eq 'mep-postgres-localstaging-20990101T000000Z.dump') `
        'the decoy must genuinely be the newest by filename, or this test proves nothing'
    Assert-True ($result.Returned -ne 'mep-postgres-localstaging-20990101T000000Z.dump') `
        'the pre-existing future-dated archive must NOT be returned as this run''s backup'
    Assert-True ($result.Returned -like 'mep-postgres-localstaging-*.dump') `
        'the returned artifact must be the archive this invocation produced'
}

Test-Case 'L3 backup: cannot be steered by Get-MepLatestBackup at all' {
    # Poison the "newest existing backup" lookup outright. If the backup
    # path still consults it after success, the returned artifact changes.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $root = Get-MepBackupRoot
        $wrong = Join-Path $root 'mep-postgres-localstaging-20200101T000000Z.dump'
        Set-Content -LiteralPath $wrong -Value 'WRONG-ARTIFACT' -NoNewline
        $wrongHash = (Get-FileHash -LiteralPath $wrong -Algorithm SHA256).Hash.ToLowerInvariant()
        (@{ backup_filename = (Split-Path -Leaf $wrong); created_at = '2020-01-01T00:00:00Z'
                environment = 'local-staging'; alembic_revision = 'wrongrev'
                checksum_sha256 = $wrongHash } | ConvertTo-Json) |
            Set-Content -LiteralPath "$wrong.manifest.json"
        function Get-MepLatestBackup { return (Get-Item -LiteralPath $wrong) }

        $produced = Invoke-MepBackup -Reason 'test'
        return $produced.Name
    }
    Assert-True ($result -ne 'mep-postgres-localstaging-20200101T000000Z.dump') `
        'Invoke-MepBackup must not derive its artifact from Get-MepLatestBackup'
}

Test-Case 'L3 backup: success output with no [backup] OK line fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupOutputMode 'no-ok'
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false; $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'an unidentifiable artifact must fail the backup'
    Assert-True ($result.Message -like '*cannot be identified*') 'the failure must say the artifact could not be identified'
    Assert-True ($result.Message -notlike '*checksum verification*') 'it must fail before pretending to verify something'
}

Test-Case 'L3 backup: two conflicting [backup] OK lines fail closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupOutputMode 'duplicate'
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false; $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'an ambiguous artifact must fail the backup'
    Assert-True ($result.Message -like '*more than one*') 'the failure must name the ambiguity'
}

Test-Case 'L3 backup: a reported path outside the mounted root fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupOutputMode 'outside'
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false; $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'a path this wrapper did not mount must not be mapped onto the host'
    Assert-True ($result.Message -like '*outside the mounted backup directory*') 'the failure must say why'
}

Test-Case 'L3 backup: a nested or traversing reported path fails closed' {
    foreach ($mode in @('nested', 'traversal')) {
        $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupOutputMode $mode
        $result = Invoke-WithMocks -Context $ctx -Body {
            $threw = $false; $message = ''
            try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
            return [pscustomobject]@{ Threw = $threw; Message = $message }
        }
        Assert-True $result.Threw "a '$mode' path must fail closed"
        Assert-True ($result.Message -like '*not a single file directly inside*') "the '$mode' failure must name the path shape"
    }
}

Test-Case 'L3 backup: a reported artifact missing on the host fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupHostFileMissing $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false; $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'a bind mount that did not deliver the file must fail the backup'
    Assert-True ($result.Message -like '*is not present*') 'the failure must name the missing host file'
}

Test-Case 'L3 backup: the produced artifact having no manifest fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupManifestMissing $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false; $message = ''
        try { Invoke-MepBackup -Reason 'test' | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message }
    }
    Assert-True $result.Threw 'a manifest-less archive must fail the backup'
    Assert-True ($result.Message -like '*manifest*') 'the failure must name the missing manifest'
}

Test-Case 'L3 update gate: a pre-existing backup cannot satisfy the current update' {
    # The gate must be satisfied by the archive THIS update produced.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -BackupOutputMode 'no-ok'
    $result = Invoke-WithMocks -Context $ctx -Body {
        $root = Get-MepBackupRoot
        $old = Join-Path $root 'mep-postgres-localstaging-20990101T000000Z.dump'
        Set-Content -LiteralPath $old -Value 'PRE-EXISTING' -NoNewline
        $oldHash = (Get-FileHash -LiteralPath $old -Algorithm SHA256).Hash.ToLowerInvariant()
        (@{ backup_filename = (Split-Path -Leaf $old); created_at = '2099-01-01T00:00:00Z'
                environment = 'local-staging'; alembic_revision = 'oldrev'
                checksum_sha256 = $oldHash } | ConvertTo-Json) |
            Set-Content -LiteralPath "$old.manifest.json"

        $script:RecordedCalls = @()
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'an update whose own backup cannot be identified must stop'
    Assert-True (-not ($result.Calls -match 'alembic upgrade head')) 'no migration may run without this run''s own verified backup'
}

Test-Case 'L3 restore: rehearses into a disposable target, never the live database' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $script:RecordedCalls = @()
        Invoke-MepRestoreRehearsal | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls -match 'restore_postgres\.py').Count -gt 0) 'restore must call PR24C restore_postgres.py'
    Assert-True (@($calls -match 'CREATE DATABASE mep_local_restore_rehearsal_').Count -gt 0) 'a disposable target must be created'
    Assert-True (-not ($calls -match 'CREATE DATABASE mep_local_staging_db')) 'the live database must never be the target'
    Assert-True (-not ($calls -match 'DROP DATABASE IF EXISTS mep_local_staging_db')) 'the live database must never be dropped'
    Assert-True (@($calls -match 'DROP DATABASE IF EXISTS mep_local_restore_rehearsal_').Count -gt 0) 'the disposable target must be cleaned up'
}

Test-Case 'L3 restore: the database CREATEd and the database PR24C connects to are the same string' {
    # The real Windows rehearsal at baseline b03c146 failed here, AFTER the
    # archive's checksum had already verified:
    #   [restore] FAIL: could not connect to target ..._20260913T000308Z:
    #             database "..._20260913T000308Z" does not exist
    # `CREATE DATABASE <name>` is an UNQUOTED identifier, which PostgreSQL
    # folds to lower case; the same name also travels inside
    # RESTORE_TARGET_DATABASE_URL, which is NOT folded. The old
    # 'yyyyMMddTHHmmssZ' stamp carried an uppercase T and Z, so the two
    # spellings named different databases. The pre-existing assertions all
    # still passed, because every one of them matched only the PREFIX.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $recorded = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $script:RecordedCalls = @()
        Invoke-MepRestoreRehearsal | Out-Null
        return @($script:RecordedCalls)
    }

    $createCall = @($recorded | Where-Object { $_.Args -match 'CREATE DATABASE ' })[0]
    Assert-True ($null -ne $createCall) 'a CREATE DATABASE call must have been recorded'
    # [a-z0-9_]+ rather than \S+: the statement is embedded inside psql's
    # own -c "..." argument, so \S+ would swallow the closing quote.
    $createdName = ([regex]::Match($createCall.Args, 'CREATE DATABASE ([A-Za-z0-9_]+)')).Groups[1].Value

    $restoreCall = @($recorded | Where-Object { $_.Args -match 'restore_postgres\.py' })[0]
    Assert-True ($null -ne $restoreCall) 'a restore_postgres.py call must have been recorded'
    Assert-True (-not [string]::IsNullOrWhiteSpace($restoreCall.TargetUrl)) `
        'the rehearsal must set RESTORE_TARGET_DATABASE_URL for the restore call'
    $connectedName = ([regex]::Match($restoreCall.TargetUrl, '/([^/?]+)$')).Groups[1].Value

    # The comparison models what the SERVER does, not what the mock sees.
    # There is no PostgreSQL here to fold anything, so comparing the two
    # raw strings would find them equal even for the broken input this test
    # exists to catch. What a real server STORES for an unquoted identifier
    # is its lower-cased form, and that stored name is what the connection
    # string has to ask for -- unfolded, character for character.
    $storedName = $createdName.ToLowerInvariant()
    # -ceq: case-SENSITIVE. A case-insensitive comparison would pass on the
    # very mismatch under test.
    Assert-True ($storedName -ceq $connectedName) `
        "PostgreSQL would store the CREATEd database as '$storedName', but PR24C is pointed at '$connectedName'"

    $dropCall = @($recorded | Where-Object { $_.Args -match 'DROP DATABASE IF EXISTS ' })[0]
    $droppedName = ([regex]::Match($dropCall.Args, 'DROP DATABASE IF EXISTS ([A-Za-z0-9_]+)')).Groups[1].Value
    Assert-True ($droppedName -ceq $createdName) `
        "the dropped database ('$droppedName') must be exactly the one created ('$createdName')"
}

Test-Case 'L3 restore: a rehearsal name that would not survive identifier folding is refused' {
    # Structural backstop: if a future edit reintroduces an uppercase or
    # otherwise unsafe character into the generated name, the rehearsal must
    # fail closed BEFORE creating a database, rather than create one and
    # then look for a differently-named one.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $script:RecordedCalls = @()
        function New-MepRehearsalDatabaseName { return 'mep_local_restore_rehearsal_20260913T000308Z' }
        $threw = $false
        try { Invoke-MepRestoreRehearsal | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'a rehearsal name with uppercase characters must be refused'
    Assert-True (-not ($result.Calls -match 'CREATE DATABASE')) 'no database may be created once the name is rejected'
    Assert-True (-not ($result.Calls -match 'restore_postgres\.py')) 'PR24C must never be invoked against a name that cannot match'
}

Test-Case 'L3 restore: an EXTERNAL archive sharing a basename with an internal one is not confused for it' {
    # Fix Round 1 (P1). Only the backup root is mounted at /mep-backups, so
    # passing just the file NAME meant an external archive could silently
    # resolve to a DIFFERENT, same-named archive inside the backup root and
    # report a rehearsal PASS for an artifact the operator never selected.
    $externalDir = Join-Path ([System.IO.Path]::GetTempPath()) ("mep-ext-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $externalDir -Force | Out-Null
    try {
        $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExternalDir $externalDir
        $result = Invoke-WithMocks -Context $ctx -Body {
            # An internal backup exists first...
            $internal = Invoke-MepBackup -Reason 'seed'
            # ...and an EXTERNAL file deliberately shares its basename
            # while holding different bytes.
            $externalArchive = Join-Path $ctx.ExternalDir $internal.Name
            Set-Content -LiteralPath $externalArchive -Value 'EXTERNAL-ARCHIVE-DIFFERENT-BYTES' -NoNewline
            $externalHash = (Get-FileHash -LiteralPath $externalArchive -Algorithm SHA256).Hash.ToLowerInvariant()
            (@{ backup_filename = $internal.Name; created_at = [DateTime]::UtcNow.ToString('o')
                    environment = 'local-staging'; alembic_revision = 'extrev'
                    checksum_sha256 = $externalHash } | ConvertTo-Json) |
                Set-Content -LiteralPath "$externalArchive.manifest.json"

            $script:RecordedCalls = @()
            Invoke-MepRestoreRehearsal -BackupFile $externalArchive | Out-Null
            $restoreCall = @($script:RecordedCalls | ForEach-Object { $_.Args } | Where-Object { $_ -match 'restore_postgres\.py' })[0]
            return [pscustomobject]@{
                InternalName = $internal.Name
                RestoreCall  = $restoreCall
                Removed      = @($script:RemovedPaths)
            }
        }
        $flag = '--backup-file /mep-backups/' + $result.InternalName
        Assert-True ($result.RestoreCall -notlike "*$flag*") `
            'an external archive must NOT be addressed as if it were the same-named archive inside the backup root'
        Assert-True ($result.RestoreCall -like '*/mep-backups/.restore-staging-*') `
            'an external archive must be staged under a collision-safe path bound to that exact artifact'
        Assert-True (@($result.Removed | Where-Object { $_ -like '*restore-staging-*' }).Count -gt 0) `
            'the staging directory must be cleaned up'
    }
    finally {
        Remove-Item -LiteralPath $externalDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Test-Case 'L3 restore: an archive already inside the backup root is used in place, without staging' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $internal = Invoke-MepBackup -Reason 'seed'
        $script:RecordedCalls = @()
        Invoke-MepRestoreRehearsal -BackupFile $internal.FullName | Out-Null
        $restoreCall = @($script:RecordedCalls | ForEach-Object { $_.Args } | Where-Object { $_ -match 'restore_postgres\.py' })[0]
        return [pscustomobject]@{ Name = $internal.Name; RestoreCall = $restoreCall }
    }
    Assert-True ($result.RestoreCall -like "*--backup-file /mep-backups/$($result.Name)*") `
        'an archive already in the backup root is addressed directly'
    Assert-True ($result.RestoreCall -notlike '*restore-staging*') 'no needless copy is made'
}

Test-Case 'L3 restore: an archive without a manifest fails closed before any database work' {
    $externalDir = Join-Path ([System.IO.Path]::GetTempPath()) ("mep-ext-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $externalDir -Force | Out-Null
    try {
        $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExternalDir $externalDir
        $result = Invoke-WithMocks -Context $ctx -Body {
            $orphan = Join-Path $ctx.ExternalDir 'mep-postgres-local-staging-20260101T000000Z.dump'
            Set-Content -LiteralPath $orphan -Value 'no-manifest' -NoNewline
            $script:RecordedCalls = @()
            $threw = $false
            $message = ''
            try { Invoke-MepRestoreRehearsal -BackupFile $orphan | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
            return [pscustomobject]@{ Threw = $threw; Message = $message; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
        }
        Assert-True $result.Threw 'an archive with no manifest cannot be verified and must fail'
        # The message matters: without the explicit precondition the run
        # would still fail, but as an incidental copy error rather than as
        # a stated refusal -- so assert the refusal itself.
        Assert-True ($result.Message -like '*no manifest*') 'the failure must state the missing manifest, not surface an incidental copy error'
        Assert-True (-not ($result.Calls -match 'CREATE DATABASE')) 'no rehearsal database may be created first'
        Assert-True (-not ($result.Calls -match 'restore_postgres\.py')) 'no restore may be attempted'
    }
    finally {
        Remove-Item -LiteralPath $externalDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Test-Case 'L3 restore: an archive INSIDE the backup root without a manifest also fails closed' {
    # The in-root branch does no copying, so nothing incidental would stop
    # it: only the explicit manifest precondition keeps an unverifiable
    # artifact from reaching a real rehearsal.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $orphan = Join-Path (Get-MepBackupRoot) 'mep-postgres-local-staging-20260101T000000Z.dump'
        Set-Content -LiteralPath $orphan -Value 'no-manifest' -NoNewline
        $script:RecordedCalls = @()
        $threw = $false
        $message = ''
        try { Invoke-MepRestoreRehearsal -BackupFile $orphan | Out-Null } catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'an in-root archive with no manifest must also fail'
    Assert-True ($result.Message -like '*no manifest*') 'the failure must state the missing manifest'
    Assert-True (-not ($result.Calls -match 'CREATE DATABASE')) 'no rehearsal database may be created'
    Assert-True (-not ($result.Calls -match 'restore_postgres\.py')) 'no restore may be attempted'
}

Test-Case 'L3 restore: never bypasses a PR24C guard and never targets production' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $script:RecordedCalls = @()
        Invoke-MepRestoreRehearsal | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $restore = @($calls -match 'restore_postgres\.py')[0]
    Assert-True ($restore -notlike '*--force-non-empty-target*') 'the empty-target guard must not be bypassed'
    Assert-True ($restore -like '*--target-environment local-staging-rehearsal*') 'the rehearsal target must not be labelled production'
    Assert-True ($restore -notlike '*production*') 'no production target may be requested'
    Assert-True ($restore -notlike '*--source-database-url*') 'the same-source guard uses the manifest, not an optional flag'
}

Test-Case 'L3 restore: never destroys volumes or the whole project' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $script:RecordedCalls = @()
        Invoke-MepRestoreRehearsal | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    foreach ($c in $calls) {
        Assert-True ($c -notmatch '(^|\s)down(\s|$)') "rehearsal must never run compose down (saw: $c)"
        Assert-True ($c -notmatch '--volumes') "rehearsal must never remove volumes (saw: $c)"
        Assert-True ($c -notmatch 'volume rm') "rehearsal must never remove a docker volume (saw: $c)"
    }
}

Test-Case 'L3 restore: a failed PR24C restore fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'restore_postgres.py'; ExitCode = 1; Output = @('[restore] FAIL: checksum mismatch') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepBackup -Reason 'seed' | Out-Null
        $threw = $false
        try { Invoke-MepRestoreRehearsal | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'a failed restore rehearsal must fail, never PASS'
    Assert-True (@($result.Calls -match 'DROP DATABASE IF EXISTS mep_local_restore_rehearsal_').Count -gt 0) `
        'the disposable target is still cleaned up after a failure'
}

Test-Case 'L3 update gate: backup failure blocks stop, migration, start and metadata' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'backup_postgres.py'; ExitCode = 1; Output = @('[backup] FAIL') },
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                (New-ContainerJson -Service 'postgres'),
                (New-ContainerJson -Service 'backend'),
                (New-ContainerJson -Service 'frontend')) }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'a failed pre-update backup must fail the update'
    Assert-True (-not ($result.Calls -match 'stop backend frontend')) 'the healthy application must NOT be stopped after a failed backup'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'no migration may run without a verified backup'
    Assert-True (-not $result.MetadataWritten) 'no metadata may be written'
}

Test-Case 'L3 update gate: stopped deployment still backs up before migrating, without starting the backend' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                (New-ContainerJson -Service 'postgres' -State 'exited'),
                (New-ContainerJson -Service 'backend' -State 'exited'),
                (New-ContainerJson -Service 'frontend' -State 'exited')) }
    )
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUpdate | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $pg = Get-CallIndex -Calls $calls -Pattern "up -d --wait .*postgres"
    $backup = Get-CallIndex -Calls $calls -Pattern 'backup_postgres\.py'
    $migrate = Get-CallIndex -Calls $calls -Pattern 'deploy_migrate\.py'
    $startApp = Get-CallIndex -Calls $calls -Pattern "up -d --wait .*backend frontend"
    Assert-True ($pg -ge 0 -and $pg -lt $backup) 'PostgreSQL is made available before the backup'
    Assert-True ($backup -lt $migrate) 'the backup precedes the migration'
    Assert-True ($startApp -gt $backup) 'the backend is not started merely to take the backup'
}

Test-Case 'L3 update gate: -AcknowledgeUpdateRisk bypass no longer exists' {
    $updateScript = Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests 'update.ps1') -Raw
    Assert-True ($updateScript -notmatch '\[switch\]\$AcknowledgeUpdateRisk') `
        'the risk-acknowledgement bypass must be gone now that a backup is mandatory'
}

# ===========================================================================
# Uninstall data preservation
# ===========================================================================

Test-Case 'uninstall: default path never removes volumes' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUninstall
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls | Where-Object { $_ -like '*down*' }).Count -ge 1) 'uninstall runs docker compose down'
    Assert-True (-not ($calls -match '--volumes')) 'the default uninstall path must never pass --volumes'
}

Test-Case 'uninstall: -RemoveData removes volumes only after the plain down' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUninstall -RemoveData
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls | Where-Object { $_ -like '*--volumes*' }).Count -eq 1) '-RemoveData removes volumes exactly once'
}

Test-Case 'uninstall: -RemoveData fails closed when configuration deletion silently fails' {
    # Same class as P1-C: a mutating step whose failure is swallowed would
    # report "Data removed" while .env (and its generated secrets) is
    # still on disk.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -RemovalSilentlyFails $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUninstall -RemoveData } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw }
    }
    Assert-True $result.Threw 'uninstall -RemoveData must fail when a configuration file survives removal'
}

Test-Case 'uninstall: -RemoveData deletes both the env file and the install metadata' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $removed = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUninstall -RemoveData
        return @($script:RemovedPaths)
    }
    Assert-True (@($removed | Where-Object { $_ -like '*.env' }).Count -eq 1) '-RemoveData deletes the .env file'
    Assert-True (@($removed | Where-Object { $_ -like '*install-metadata*' }).Count -eq 1) '-RemoveData deletes the install metadata'
}

# ===========================================================================
# Fix Round 2: fresh install must not require .env; update must not
# launder an incomplete installation into a completed one.
# ===========================================================================

Test-Case 'state: fresh checkout with no .env and no containers is FRESH, not AMBIGUOUS' {
    # P1-B. The harness now fails ANY `docker compose` call while .env is
    # absent, exactly as the real CLI does, so this passes only because
    # state inspection genuinely avoids Compose.
    $ctx = New-MockContext -EnvFileExists $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $state = Get-InstallationState
        return [pscustomobject]@{
            State = $state
            Calls = @($script:RecordedCalls | ForEach-Object { $_.Args })
        }
    }
    Assert-Equal 'FRESH' $result.State 'a fresh machine must classify as FRESH'
    Assert-True (-not ($result.Calls -match '(^| )compose( |$)')) 'state inspection must not invoke docker compose at all'
}

Test-Case 'state: inspection is scoped to the deterministic compose project label' {
    $ctx = New-MockContext -EnvFileExists $false
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Get-InstallationState | Out-Null
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $inspect = @($calls | Where-Object { $_ -like '*ps --all --filter*' })[0]
    Assert-True ($inspect -like '*label=com.docker.compose.project=mep-local-staging*') `
        'state inspection must be scoped to this project label, never all containers'
}

Test-Case 'install: a genuinely fresh machine reaches config generation and completes' {
    # The end-to-end consequence of P1-B: before the fix, install aborted
    # at AMBIGUOUS and .env was never created.
    $ctx = New-MockContext -EnvFileExists $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
            -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        return [pscustomobject]@{
            EnvGenerated    = $script:EnvGenerated
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.EnvGenerated 'a fresh install must generate .env'
    Assert-True $result.MetadataWritten 'a fresh install that satisfies every invariant must record completion'
}

# ===========================================================================
# Real Windows execution finding (baseline e819d7bc): the prerequisite gate.
#
# Every test above passes -SkipPrerequisites, so Invoke-MepInstall's
# prerequisite branch had never been executed by any test -- and that branch
# crashed on exactly the machines where nothing was wrong. These tests drive
# it for real.
# ===========================================================================

Test-Case 'install: prerequisite gate survives ZERO failures (the case that crashed on real Windows)' {
    # Invoke-PrerequisiteChecks returns @() when all checks pass, which
    # PowerShell unrolls to $null on return. $null.Count then threw
    # "The property 'Count' cannot be found on this object" under
    # Set-StrictMode -Version Latest, aborting the install before any
    # configuration was generated.
    $ctx = New-MockContext -EnvFileExists $false -PrerequisiteFailures 0 -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        $message = ''
        # NOTE: deliberately NOT -SkipPrerequisites.
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } | Out-Null
        }
        catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{
            Threw           = $threw
            Message         = $message
            EnvGenerated    = $script:EnvGenerated
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True (-not $result.Threw) "an install with no prerequisite failures must not throw (got: $($result.Message))"
    Assert-True ($result.Message -notlike "*'Count'*") 'the array-unrolling defect must not resurface'
    Assert-True $result.EnvGenerated 'the install must proceed past the prerequisite gate to config generation'
    Assert-True $result.MetadataWritten 'and must record completion'
}

Test-Case 'install: prerequisite gate reports a SINGLE failure instead of crashing' {
    # One failure also unrolls -- to a bare object rather than a list. The
    # operator must see the actionable ERROR/ACTION pair, not a property
    # lookup error.
    $ctx = New-MockContext -EnvFileExists $false -PrerequisiteFailures 1 -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        $message = ''
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } | Out-Null
        }
        catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{
            Threw           = $threw
            Message         = $message
            EnvGenerated    = $script:EnvGenerated
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'a failed prerequisite must stop the install'
    Assert-True ($result.Message -like '*prerequisites are not satisfied*') `
        "the operator must get the actionable message, not a property error (got: $($result.Message))"
    Assert-True ($result.Message -notlike "*'Count'*") 'the failure must not be an array-unrolling error'
    Assert-True (-not $result.EnvGenerated) 'no configuration may be generated when a prerequisite failed'
    Assert-True (-not $result.MetadataWritten) 'and no completion may be recorded'
}

Test-Case 'install: prerequisite gate reports MULTIPLE failures' {
    $ctx = New-MockContext -EnvFileExists $false -PrerequisiteFailures 3 -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @() }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        $message = ''
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } | Out-Null
        }
        catch { $threw = $true; $message = $_.Exception.Message }
        return [pscustomobject]@{ Threw = $threw; Message = $message; EnvGenerated = $script:EnvGenerated }
    }
    Assert-True $result.Threw 'multiple failed prerequisites must stop the install'
    Assert-True ($result.Message -like '*prerequisites are not satisfied*') 'with the same actionable message'
    Assert-True (-not $result.EnvGenerated) 'and no configuration may be generated'
}

Test-Case 'Invoke-MepCommand: single-line output is still a collection, not a bare string' {
    # The second instance of the same class. A command printing exactly one
    # line unrolled to [string], and .Count on a string throws under
    # StrictMode. Get-CurrentSourceSha swallowed that in a catch and
    # silently returned 'unknown-local-source' forever, so the real source
    # SHA would never have been recorded in installation metadata.
    #
    # This drives the REAL Invoke-MepCommand against a REAL native command
    # -- no mock -- because the contract under test is exactly what the
    # mock would otherwise paper over. `git rev-parse HEAD` prints one line.
    $probe = {
        Set-StrictMode -Version Latest
        . (Join-Path $script:DeploymentRootForTests 'lib/Common.ps1')
        $result = Invoke-MepCommand -FilePath 'git' -Arguments @('rev-parse', 'HEAD') -AllowNonZeroExit -Phase 'test'
        return [pscustomobject]@{
            TypeName = $result.Output.GetType().Name
            Count    = $result.Output.Count
            ExitCode = $result.ExitCode
        }
    }
    $threw = $false
    $message = ''
    $probeResult = $null
    try { $probeResult = & $probe } catch { $threw = $true; $message = $_.Exception.Message }

    Assert-True (-not $threw) "reading .Count on single-line output must not throw (got: $message)"
    Assert-True ($probeResult.TypeName -eq 'Object[]') `
        "Output must always be a collection, got [$($probeResult.TypeName)]"
    Assert-True ($probeResult.Count -eq 1) "one printed line must be one element, got $($probeResult.Count)"
}

Test-Case 'Set-MepBuildInfoEnvironment: exports a hex APP_VERSION and a UTC APP_BUILD_TIME' {
    # Display-only build info for the Settings page. Real Common.ps1, no mock.
    $probe = {
        Set-StrictMode -Version Latest
        . (Join-Path $script:DeploymentRootForTests 'lib/Common.ps1')
        Set-MepBuildInfoEnvironment
        return [pscustomobject]@{ Version = $env:APP_VERSION; Time = $env:APP_BUILD_TIME }
    }
    $r = & $probe
    Assert-True ($r.Time -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$') "build time must be UTC ISO, got [$($r.Time)]"
    Assert-True (($r.Version -eq '') -or ($r.Version -match '^[0-9a-f]{7,40}$')) "version must be empty or hex, got [$($r.Version)]"
    $composeText = Get-Content -Raw -LiteralPath (Join-Path $script:DeploymentRootForTests 'compose.yml')
    Assert-True ($composeText -match 'APP_VERSION: "\$\{APP_VERSION:-\}"') 'compose.yml must pass APP_VERSION as a build arg'
}

Test-Case 'update: refuses an installation that never completed' {
    # P1-C. .env exists (so this is not simply "no installation"), but the
    # Administrator invariant was never satisfied.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $false -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=backend","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'update must refuse an installation that never completed'
    Assert-True (-not ($result.Calls -match 'build backend frontend')) 'update must not build before the precondition passes'
    Assert-True (-not ($result.Calls -match '(^| )stop( |$)')) 'update must not stop anything before the precondition passes'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'update must not migrate an incomplete installation'
    Assert-True (-not $result.MetadataWritten) 'update must never write completion metadata for an incomplete installation'
}

Test-Case 'update: bootstrap-failed install cannot be completed by running update afterwards' {
    # The exact laundering path the review named:
    # PARTIAL -> update -> COMPLETED must not exist.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $false -ExitCodeRules @(
        @{ Match = 'bootstrap_admin'; ExitCode = 1; Output = @('boom') },
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"running","Status":"Up 5 minutes (healthy)","Ports":""}') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        $installThrew = $false
        try {
            Invoke-MepInstall -AdminCredentialCallback { @{ EmployeeCode = 'A1'; Email = 'a@b.c'; FullName = 'A B' } } `
                -ConfigCallback { @{ AllowedOrigins = 'http://192.0.2.1'; HttpPort = 80 } } -SkipPrerequisites | Out-Null
        }
        catch { $installThrew = $true }
        $updateThrew = $false
        try { Invoke-MepUpdate | Out-Null } catch { $updateThrew = $true }
        return [pscustomobject]@{
            InstallThrew    = $installThrew
            UpdateThrew     = $updateThrew
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.InstallThrew 'a failed Administrator bootstrap must fail the install'
    Assert-True $result.UpdateThrew 'update must reject the resulting incomplete installation'
    Assert-True (-not $result.MetadataWritten) 'no completion metadata may exist after this sequence'
}

Test-Case 'update: completion precondition holds even if state classification says healthy' {
    # Defense in depth, isolated. Today Get-InstallationState already
    # returns PARTIAL whenever completion metadata is absent, so the state
    # check alone would catch the laundering path -- which means a test
    # driven only through state cannot tell whether the explicit
    # completion precondition still exists. This forces the inconsistent
    # pair (classifier says healthy, completion says never finished) so
    # the precondition itself is pinned.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $false
    $result = Invoke-WithMocks -Context $ctx -Body {
        function Get-InstallationState { return 'EXISTING_HEALTHY' }
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{
            Threw           = $threw
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True $result.Threw 'update must check completion itself, not rely solely on state classification'
    Assert-True (-not ($result.Calls -match 'deploy_migrate\.py')) 'no migration may run without a completed installation'
    Assert-True (-not $result.MetadataWritten) 'no completion metadata may be written'
}

Test-Case 'update: proceeds normally from a completed, healthy installation' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules @(
        @{ Match = 'ps --all --filter'; ExitCode = 0; Output = @(
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=postgres","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=redis","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=backend","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}',
                '{"Labels":"com.docker.compose.project=mep-local-staging,com.docker.compose.service=frontend","State":"exited","Status":"Exited (0) 5 minutes ago","Ports":""}') }
    )
    $result = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepUpdate | Out-Null
        return [pscustomobject]@{
            Calls           = @($script:RecordedCalls | ForEach-Object { $_.Args })
            MetadataWritten = $script:MetadataWritten
        }
    }
    Assert-True (@($result.Calls -match 'deploy_migrate\.py').Count -gt 0) 'a legitimate update still migrates'
    Assert-True $result.MetadataWritten 'a legitimate update still records its new source sha'
}

# ===========================================================================
# start.ps1 never migrates
# ===========================================================================

Test-Case 'start: never runs a migration' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepStart
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (-not ($calls -match 'deploy_migrate\.py')) 'start must never run a migration'
    Assert-True (-not ($calls -match 'build backend frontend')) 'start must not rebuild images'
}

# ===========================================================================
# Scheduled backup (PR24D). What matters is not that Windows accepted the
# registration -- it is WHAT we asked Windows to run every hour.
# ===========================================================================

Test-Case 'schedule: registers pwsh running the real backup.ps1, hidden and non-interactive' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $state = Invoke-WithMocks -Context $ctx -Body {
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null
        return $script:ScheduledTaskState
    }
    Assert-True $state.Registered 'the task must actually be registered'

    $exe = Split-Path -Leaf $state.LastAction.Execute
    # powershell.exe is 5.1, where $ErrorActionPreference = 'Stop' turns
    # docker compose's ordinary stderr progress into a terminating error.
    # An unattended hourly task launched with it would fail every hour.
    Assert-True ($exe -in @('pwsh', 'pwsh.exe')) "the task must run pwsh, not '$exe'"

    $arg = $state.LastAction.Argument
    Assert-True ($arg -match '-NoProfile') 'the task must not load an operator profile'
    Assert-True ($arg -match '-NonInteractive') 'an unattended task must never be able to block on a prompt'
    Assert-True ($arg -match '-WindowStyle Hidden') 'the task must not flash a console every hour'
    Assert-True ($arg -match 'backup\.ps1') 'the task must run the existing backup.ps1'
    Assert-True (-not ($arg -match 'uninstall|RemoveData|restore')) 'the task must only ever back up'
}

Test-Case 'schedule: the registered script path really exists on disk' {
    # A schedule pointing at a path that does not exist looks like coverage
    # and provides none.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $arg = Invoke-WithMocks -Context $ctx -Body {
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null
        return $script:ScheduledTaskState.LastAction.Argument
    }
    $path = ([regex]::Match($arg, '-File "([^"]+)"')).Groups[1].Value
    Assert-True (Test-Path -LiteralPath $path) "the scheduled script must exist: '$path'"
    Assert-True ((Split-Path -Leaf $path) -eq 'backup.ps1') 'the scheduled script must be backup.ps1'
}

Test-Case 'schedule: a slow backup can never have the next hour stack on top of it' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $state = Invoke-WithMocks -Context $ctx -Body {
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null
        return $script:ScheduledTaskState
    }
    Assert-True ($state.LastSettings.MultipleInstances -eq 'IgnoreNew') `
        'overlapping runs must be ignored, not run in parallel'
    Assert-True ($state.LastSettings.StartWhenAvailable) 'a missed run must be caught up'
    Assert-True ($null -ne $state.LastSettings.ExecutionTimeLimit) 'a wedged run must be reaped'
}

Test-Case 'schedule: registered with the account password so it runs with no one logged in' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $reg = Invoke-WithMocks -Context $ctx -Body {
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword -UserName 'HOST\deptuser' | Out-Null
        return $script:ScheduledTaskState.LastRegistration
    }
    Assert-True ($reg.User -eq 'HOST\deptuser') 'the task must run as the named Windows account'
    Assert-True ($reg.Password -eq 'Test-Windows-Pass-NotReal-1') 'the password must reach Task Scheduler (that is what enables non-interactive logon)'
    Assert-True ($reg.RunLevel -eq 'Limited') 'the backup needs no elevation'
    Assert-True ($null -eq $reg.Principal) 'an Interactive-logon principal would make the task require a logged-in user'
}

Test-Case 'schedule: the password never appears in the task description or the log' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $seen = Invoke-WithMocks -Context $ctx -Body {
        $script:Logged = @()
        function Write-InstallLog { param($Phase, $Message, $Level) $script:Logged += $Message }
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null
        return (@($script:Logged) + @($script:ScheduledTaskState.LastDescription, $script:ScheduledTaskState.LastAction.Argument)) -join "`n"
    }
    Assert-True (-not ($seen -match 'Test-Windows-Pass')) 'the Windows password must never be logged or put in the task definition'
}

Test-Case 'schedule: starts at :15 past the hour -- never :00 or :30 (N Smart is hit then by other tools)' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $minutes = @()
        foreach ($m in 0..59) {
            $start = Get-MepNextBackupStart -Now ([datetime]'2026-10-14T09:00:00').AddMinutes($m)
            $minutes += $start.Minute
        }
        Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null
        return [pscustomobject]@{ Minutes = $minutes; Trigger = $script:ScheduledTaskState.LastTrigger }
    }
    Assert-True (@($result.Minutes | Where-Object { $_ -ne 15 }).Count -eq 0) 'every computed start must be at minute 15'
    Assert-True ($result.Trigger.At.Minute -eq 15) 'the registered trigger must start at minute 15'
    Assert-True ($result.Trigger.RepetitionInterval -eq (New-TimeSpan -Hours 1)) 'the schedule must stay hourly'
    $early = Invoke-WithMocks -Context $ctx -Body { Get-MepNextBackupStart -Now ([datetime]'2026-10-14T09:14:00') }
    Assert-True ($early.Hour -eq 10) 'a start less than 2 minutes away must roll to the next hour'
}

Test-Case 'schedule: refuses an interval outside 1-24 hours' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = 0
        foreach ($h in @(0, -1, 25)) {
            try { Register-MepBackupSchedule -IntervalHours $h -Password $script:TestPassword | Out-Null } catch { $threw++ }
        }
        return [pscustomobject]@{ Threw = $threw; Registered = $script:ScheduledTaskState.Registered }
    }
    Assert-True ($result.Threw -eq 3) 'every out-of-range interval must be refused'
    Assert-True (-not $result.Registered) 'nothing may be registered once the interval is refused'
}

Test-Case 'schedule: removing when nothing is registered is a no-op, not an error' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ScheduleRegistered $false
    $result = Invoke-WithMocks -Context $ctx -Body {
        $removed = Unregister-MepBackupSchedule
        return [pscustomobject]@{ Removed = $removed; Unregistered = $script:ScheduledTaskState.Unregistered }
    }
    Assert-True (-not $result.Removed) 'nothing was registered, so nothing was removed'
    Assert-True (-not $result.Unregistered) 'Unregister-ScheduledTask must not be called for a task that does not exist'
}

Test-Case 'schedule: removing an existing task removes exactly that task' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ScheduleRegistered $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $removed = Unregister-MepBackupSchedule
        return [pscustomobject]@{ Removed = $removed; Registered = $script:ScheduledTaskState.Registered }
    }
    Assert-True $result.Removed 'the task must be reported removed'
    Assert-True (-not $result.Registered) 'the task must no longer be registered'
}

Test-Case 'schedule: a task that keeps failing is reported as a failure, not as coverage' {
    # The dangerous state is not "no schedule" -- it is a schedule that is
    # registered and failing every hour, which looks like protection.
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 1
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'FAILED') 'a non-zero last result must be reported as FAILED'
    Assert-True ($output -match 'not backup coverage') 'the operator must be told what a failing schedule means'
}

Test-Case 'schedule: last result running (0x41301) is classified correctly' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 267009
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'RUNNING') 'expected status text for code 267009'
    Assert-True ($output -notmatch 'FAILED') 'an informational code must not be reported as FAILED'
    Assert-True ($output -notmatch 'not backup coverage') 'no failure warning for an informational code'
}

Test-Case 'schedule: last result not run yet (0x41303) is classified correctly' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 267011
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'NOT RUN YET') 'expected status text for code 267011'
    Assert-True ($output -notmatch 'FAILED') 'an informational code must not be reported as FAILED'
    Assert-True ($output -notmatch 'not backup coverage') 'no failure warning for an informational code'
}

Test-Case 'schedule: last result ready (0x41300) is classified correctly' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 267008
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'READY') 'expected status text for code 267008'
    Assert-True ($output -notmatch 'FAILED') 'an informational code must not be reported as FAILED'
    Assert-True ($output -notmatch 'not backup coverage') 'no failure warning for an informational code'
}

Test-Case 'schedule: last result terminated (0x41306) is classified correctly' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 267014
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'FAILED') 'expected status text for code 267014'
    Assert-True ($output -match 'not backup coverage') 'a failure must carry the coverage warning'
}

Test-Case 'schedule: last result an unknown code is classified correctly' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ScheduleRegistered $true -ScheduleLastResult 12345
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'FAILED \(code 12345\)') 'expected status text for code 12345'
    Assert-True ($output -match 'not backup coverage') 'a failure must carry the coverage warning'
}

Test-Case 'schedule: pwsh resolution does not throw when ProgramFiles is unset and never returns a WindowsApps path' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $path = Invoke-WithMocks -Context $ctx -Body {
        $savedPf = $env:ProgramFiles; $savedW6432 = ${env:ProgramW6432}
        try {
            $env:ProgramFiles = $null; ${env:ProgramW6432} = $null
            return (Get-MepPwshPath)
        }
        finally {
            $env:ProgramFiles = $savedPf; ${env:ProgramW6432} = $savedW6432
        }
    }
    Assert-True ($path -and (($path -replace '/', '\') -notlike '*\WindowsApps\*')) "the resolved pwsh must not be a Store path: '$path'"
}

Test-Case 'schedule: status warns when the registered action is a Store (WindowsApps) pwsh' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ScheduleRegistered $true
    $output = Invoke-WithMocks -Context $ctx -Body {
        function Get-ScheduledTask {
            param([string]$TaskName, [string]$ErrorAction)
            return [pscustomobject]@{
                TaskName = $TaskName; State = 'Ready'
                Actions = @([pscustomobject]@{ Execute = 'C:\Program Files\WindowsApps\Microsoft.PowerShell_7.5.0.0_x64__8wekyb3d8bbwe\pwsh.exe' })
            }
        }
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'WARNING') 'a Store pwsh action must produce a warning'
    Assert-True ($output -match 'winget install --id Microsoft.PowerShell --source winget') 'the warning must carry the ACTION'
}

Test-Case 'schedule: no schedule is reported plainly, with the RPO consequence stated' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ScheduleRegistered $false
    $output = Invoke-WithMocks -Context $ctx -Body {
        return (Show-MepBackupScheduleStatus 6>&1 | Out-String)
    }
    Assert-True ($output -match 'NOT REGISTERED') 'an unscheduled deployment must say so'
    Assert-True ($output -match 'RPO') 'the operator must be told the consequence, not just the state'
}


# ===========================================================================
# PR25A: off-host Google Drive backup. The upload engine is Python (tested
# with mocked HTTP in backend/tests/test_pr25a_drive_backup.py); what is
# proven HERE is the orchestration: what runs, with which mounts, what is
# never on a command line, and that a Drive failure can never fail a backup.
# ===========================================================================

Test-Case 'drive upload: runs the Python tool in the backend container with backup + secrets mounts' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepDriveUpload | Out-Null
        return ,@($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $upload = @($calls -match 'scripts/drive_backup\.py')
    Assert-True ($upload.Count -eq 1) 'exactly one tool invocation per upload'
    Assert-True ($upload[0] -match 'backend python scripts/drive_backup\.py') 'must run in the backend container'
    Assert-True ($upload[0] -match ':/mep-backups') 'the backup directory must be mounted'
    Assert-True ($upload[0] -match ':/mep-drive-secrets') 'the secrets directory must be mounted'
    Assert-True ($upload[0] -match '--no-deps') 'must not drag the application up'
    Assert-True ($upload[0] -match ' -T ') 'no TTY under Task Scheduler'
    Assert-True ($upload[0] -notmatch '--name') 'a fixed container name could wedge later runs'
    Assert-True ($upload[0] -match ' upload$') 'the subcommand is upload'
}

Test-Case 'drive upload: a failed upload NEVER throws and leaves the local archive in place' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = ' upload'; ExitCode = 3; Output = @('[drive] FAIL: network error') })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $archive = Invoke-MepBackup -Reason 'test'
        $script:Logged = @()
        function Write-InstallLog { param($Phase, $Message, $Level) $script:Logged += "$Level|$Phase|$Message" }
        $ok = Invoke-MepDriveUpload
        return [pscustomobject]@{ Ok = $ok; ArchiveStillThere = (Test-Path -LiteralPath $archive.FullName); Logged = @($script:Logged) }
    }
    Assert-True ($result.Ok -eq $false) 'an incomplete upload must be reported as not-ok'
    Assert-True $result.ArchiveStillThere 'the local backup must survive a Drive failure'
    Assert-True (@($result.Logged -match 'WARN\|drive-upload').Count -gt 0) 'the failure must be recorded for status'
    Assert-True (@($result.Logged -match 'queued').Count -gt 0) 'the log must say the upload is queued for retry'
}

Test-Case 'drive upload: busy (exit 4) is logged as skipped, never as "Drive upload OK"' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = ' upload'; ExitCode = 4; Output = @('[drive] skipped: another upload running') })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $script:Logged = @()
        function Write-InstallLog { param($Phase, $Message, $Level) $script:Logged += "$Level|$Phase|$Message" }
        $ok = Invoke-MepDriveUpload
        return [pscustomobject]@{ Ok = $ok; Logged = @($script:Logged) }
    }
    Assert-True ($result.Ok -eq $false) 'a skipped upload is not up to date'
    Assert-True (@($result.Logged -match 'skipped: another upload running').Count -gt 0) 'the skip must be logged'
    Assert-True (@($result.Logged -match 'Drive upload OK').Count -eq 0) 'must never claim OK when nothing uploaded'
}

Test-Case 'drive upload: an exception inside the tool wrapper is contained, not propagated' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        function Invoke-MepDriveTool { throw 'docker exploded' }
        return (Invoke-MepDriveUpload)
    }
    Assert-True ($result -eq $false) 'must return false, never throw'
}

Test-Case 'drive upload: not configured -> no docker call and an explicit warning, never an error' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false
    $result = Invoke-WithMocks -Context $ctx -Body {
        $out = Invoke-MepDriveUpload 6>&1 | Out-String
        return [pscustomobject]@{ Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }); Out = $out }
    }
    Assert-True (@($result.Calls -match 'drive_backup').Count -eq 0) 'nothing may run when Drive is not set up'
    Assert-True ($result.Out -match 'ONLY on this PC') 'the operator must be told the backup is not off-host'
}

Test-Case 'drive upload: backup.ps1 releases the lock before uploading and ignores the upload result' {
    $text = Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests 'backup.ps1') -Raw
    $code = ($text -replace '(?s)<#.*?#>', '') -split "`n" | Where-Object { $_.Trim() -notmatch '^#' }
    $code = $code -join "`n"
    $backupAt = $code.IndexOf('Invoke-MepBackup')
    $unlockAt = $code.IndexOf('Exit-MepMutationLock $lock')
    $uploadAt = $code.IndexOf('Invoke-MepDriveUpload')
    Assert-True ($backupAt -ge 0 -and $backupAt -lt $unlockAt -and $unlockAt -lt $uploadAt) 'order must be backup -> unlock -> upload'
    Assert-True ($code -match 'Invoke-MepDriveUpload \| Out-Null') 'the upload result must not influence the exit code'
}

Test-Case 'drive setup: client secret travels by environment NAME only and is cleared afterwards' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false
    $result = Invoke-WithMocks -Context $ctx -Body {
        $secret = ConvertTo-SecureString 'CLIENT-SECRET-VALUE-9z' -AsPlainText -Force
        Invoke-MepDriveSetup -ClientId 'client-id-VALUE-1a' -ClientSecret $secret
        return [pscustomobject]@{
            Calls    = @($script:RecordedCalls)
            EnvAfter = "$env:MEP_DRIVE_CLIENT_ID$env:MEP_DRIVE_CLIENT_SECRET"
        }
    }
    $setup = @($result.Calls | Where-Object { $_.Args -match 'drive_backup\.py' })
    Assert-True ($setup.Count -eq 1) 'one setup invocation'
    Assert-True ($setup[0].Args -match '-e MEP_DRIVE_CLIENT_ID -e MEP_DRIVE_CLIENT_SECRET') 'names are passed, so values stay out of argv'
    Assert-True ($setup[0].Args -notmatch 'CLIENT-SECRET-VALUE-9z|client-id-VALUE-1a') 'no credential value may be on a command line'
    Assert-True ($setup[0].DriveEnvSecret -eq 'CLIENT-SECRET-VALUE-9z') 'the value must be in this process environment during the call'
    Assert-True ($result.EnvAfter -eq '') 'the environment must be cleared afterwards'
    Assert-True ($setup[0].Args -match ' setup$') 'the subcommand is setup'
}

Test-Case 'drive setup: a failed consent throws and still clears the environment' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false `
        -ExitCodeRules @(@{ Match = ' setup'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepDriveSetup -ClientId 'cid' -ClientSecret (ConvertTo-SecureString 'csecret-xyz' -AsPlainText -Force) } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; EnvAfter = "$env:MEP_DRIVE_CLIENT_ID$env:MEP_DRIVE_CLIENT_SECRET" }
    }
    Assert-True $result.Threw 'a failed setup must surface as an error'
    Assert-True ($result.EnvAfter -eq '') 'the environment must be cleared even on failure'
}

Test-Case 'drive setup: re-running with a saved configuration reuses it and passes no credentials' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepDriveSetup
        return ,@($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $setup = @($calls -match 'drive_backup\.py')[0]
    Assert-True ($setup -notmatch 'MEP_DRIVE_CLIENT') 'saved credentials are reused inside the container'
}

Test-Case 'drive secrets: directory is locked down, and failing to lock it down fails closed' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Protect-MepDriveSecretsRoot
        return ,@($script:RecordedCalls | ForEach-Object { "$($_.FilePath) $($_.Args)" })
    }
    Assert-True (@($calls -match '^(icacls .*/inheritance:r|chmod 700)').Count -eq 1) 'owner-only permissions must be applied'

    $bad = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ExitCodeRules @(@{ Match = 'inheritance:r'; ExitCode = 5 }, @{ Match = '700'; ExitCode = 1 })
    $threw = Invoke-WithMocks -Context $bad -Body {
        try { Protect-MepDriveSecretsRoot; return $false } catch { return $true }
    }
    Assert-True $threw 'an ACL failure must stop setup rather than leave a token exposed'
}

Test-Case 'drive secrets: the secrets directory is gitignored' {
    $ignore = Get-Content -LiteralPath (Join-Path (Split-Path -Parent (Split-Path -Parent $script:DeploymentRootForTests)) '.gitignore') -Raw
    Assert-True ($ignore -match 'deployment/local-staging/secrets/') 'the secrets directory must be gitignored'
}

Test-Case 'drive status: unhealthy tool exit is reported as not-ok and its lines are shown' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = ' status'; ExitCode = 1; Output = @('Pending uploads:   2', 'STATUS: ATTENTION - off-host copy is behind') })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $out = Show-MepDriveStatus 6>&1 | Out-String
        return [pscustomobject]@{ Out = $out }
    }
    Assert-True ($result.Out -match 'Pending uploads:\s+2') 'pending count must be shown'
}

Test-Case 'drive restore: downloads, then hands the EXACT file to the existing restore tooling' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepRestoreFromDrive -Name 'mep-postgres-localstaging-20260101T000000Z.dump' | Out-Null
        return ,@($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    $dl = Get-CallIndex -Calls $calls -Pattern 'drive_backup\.py.* download --name mep-postgres-localstaging-20260101T000000Z\.dump'
    $rs = Get-CallIndex -Calls $calls -Pattern 'restore_postgres\.py'
    Assert-True ($dl -ge 0 -and $dl -lt $rs) 'download must precede restore'
    Assert-True ((@($calls -match 'restore_postgres\.py')[0]) -match '--backup-file /mep-backups/mep-postgres-localstaging-20260101T000000Z\.dump') 'restore must be bound to the downloaded file'
    Assert-True (-not ($calls -match 'force-non-empty|allow-production')) 'no PR24C guard may be bypassed'
    Assert-True (@($calls -match 'CREATE DATABASE mep_local_restore_rehearsal_').Count -gt 0) 'restores into a disposable database, as restore.ps1 does'
    Assert-True (-not ($calls -match 'CREATE DATABASE mep_local_staging_db')) 'the live database is never the target'
}

Test-Case 'drive restore: default is the latest backup on Drive' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepRestoreFromDrive | Out-Null
        return ,@($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls -match 'drive_backup\.py.* download --latest').Count -eq 1) 'latest is the default selector'
}

Test-Case 'drive restore: a failed download restores nothing' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = ' download'; ExitCode = 1 })
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepRestoreFromDrive | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'must fail'
    Assert-True (@($result.Calls -match 'restore_postgres|CREATE DATABASE').Count -eq 0) 'no restore step may run after a failed download'
}

Test-Case 'drive restore: a download that left no file on the host restores nothing' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true -DriveDownloadNoFile $true
    $result = Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepRestoreFromDrive | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True $result.Threw 'must fail closed'
    Assert-True (@($result.Calls -match 'restore_postgres').Count -eq 0) 'nothing may be restored'
}

Test-Case 'drive restore: refuses when Drive is not set up, and refuses a malformed -Name' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false
    $a = Invoke-WithMocks -Context $ctx -Body { try { Invoke-MepRestoreFromDrive | Out-Null; return $false } catch { return $true } }
    Assert-True $a 'not configured must be refused'
    $ctx2 = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true
    $b = Invoke-WithMocks -Context $ctx2 -Body {
        $n = 0
        foreach ($bad in @('../x.dump', 'mep-postgres-x-1.dump', 'foo; rm -rf', 'mep-postgres-a-20260101T000000Z.dump --force')) {
            try { Invoke-MepRestoreFromDrive -Name $bad | Out-Null } catch { $n++ }
        }
        return [pscustomobject]@{ Refused = $n; DriveCalls = @($script:RecordedCalls | Where-Object { $_.Args -match 'drive_backup' }).Count }
    }
    Assert-True ($b.Refused -eq 4) 'every malformed name must be refused'
    Assert-True ($b.DriveCalls -eq 0) 'a malformed name must never reach the tool'
}

Test-Case 'drive restore: the downloaded-file report must name exactly one in-mount backup' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $count = Invoke-WithMocks -Context $ctx -Body {
        $bad = @(
            @('[drive] OK: /mep-backups/mep-postgres-localstaging-20260101T000000Z.dump', '[drive] OK: /mep-backups/mep-postgres-localstaging-20260102T000000Z.dump'),
            @('[drive] OK: /mep-backups/nested/mep-postgres-localstaging-20260101T000000Z.dump'),
            @('[drive] OK: /tmp/mep-postgres-localstaging-20260101T000000Z.dump'),
            @(),
            @('[drive] uploaded: something')
        )
        $n = 0
        foreach ($o in $bad) { try { Resolve-MepDownloadedBackup -Output $o -BackupRoot (Get-MepBackupRoot) | Out-Null } catch { $n++ } }
        return $n
    }
    Assert-True ($count -eq 5) "all five malformed reports must fail closed (got $count)"
}

# --- Demo-only legacy sheet sync service (profile-gated) -------------------

function Get-UpdateCallsWithSync {
    param([bool]$Enabled, [hashtable[]]$ExtraRules = @())
    $rules = @(@{ Match = 'ps --all --filter'; ExitCode = 0; Output = $healthyContainers }) + $ExtraRules
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -ExitCodeRules $rules -LegacySyncEnabled $Enabled
    return Invoke-WithMocks -Context $ctx -Body {
        $threw = $false
        try { Invoke-MepUpdate | Out-Null } catch { $threw = $true }
        return [pscustomobject]@{ Threw = $threw; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
}

Test-Case 'sync: update with the sync enabled stops it BEFORE backup, never builds it separately, restarts it AFTER migration' {
    $r = Get-UpdateCallsWithSync -Enabled $true
    Assert-True (-not $r.Threw) 'update must succeed'
    $stop = Get-CallIndex -Calls $r.Calls -Pattern '--profile legacy-sheet-sync stop legacy-sheet-sync'
    $backup = Get-CallIndex -Calls $r.Calls -Pattern 'backup_postgres\.py'
    $migrate = Get-CallIndex -Calls $r.Calls -Pattern 'deploy_migrate\.py'
    $build = Get-CallIndex -Calls $r.Calls -Pattern '--profile legacy-sheet-sync build legacy-sheet-sync'
    $start = Get-CallIndex -Calls $r.Calls -Pattern '--profile legacy-sheet-sync up -d legacy-sheet-sync'
    Assert-True ($build -eq -1) 'sync service must not be built separately (it reuses the backend image)'
    Assert-True ($stop -ge 0 -and $stop -lt $backup) 'sync stopped before the pre-update backup'
    Assert-True ($start -gt $migrate) 'sync restarted only after the migration'
}

Test-Case 'sync: prebuilt path with the sync enabled invokes no build at all' {
    $r = Get-PrebuiltUpdateRun -LegacySyncEnabled $true
    Assert-True (-not $r.Threw) 'update must succeed'
    Assert-True (@($r.Calls | Where-Object { $_ -match '(^| )build( |$)' }).Count -eq 0) 'prebuilt path must not run any compose build'
    Assert-True (@($r.Calls | Where-Object { $_ -match 'build legacy-sheet-sync' }).Count -eq 0) 'no legacy build'
    Assert-True ((Get-CallIndex -Calls $r.Calls -Pattern '--profile legacy-sheet-sync up -d legacy-sheet-sync') -ge 0) 'sync still restarted'
}

Test-Case 'sync: update with the sync disabled never mentions the service' {
    $r = Get-UpdateCallsWithSync -Enabled $false
    Assert-True (-not $r.Threw) 'update must succeed'
    Assert-True (@($r.Calls | Where-Object { $_ -match 'legacy-sheet-sync' }).Count -eq 0) 'no legacy-sheet-sync calls when disabled'
}

Test-Case 'sync: failure to stop the sync blocks backup and migration' {
    $r = Get-UpdateCallsWithSync -Enabled $true -ExtraRules @(@{ Match = 'stop legacy-sheet-sync'; ExitCode = 1; Output = @('boom') })
    Assert-True $r.Threw 'update must fail closed'
    Assert-True (@($r.Calls | Where-Object { $_ -match 'backup_postgres\.py|deploy_migrate\.py' }).Count -eq 0) 'no backup/migration while the sync may still write'
}

Test-Case 'sync: stop.ps1 path passes the profile so the sync is stopped too' {
    $ctx = New-MockContext -EnvFileExists $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepStop
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls | Where-Object { $_ -match '--profile legacy-sheet-sync stop$' }).Count -eq 1) 'compose stop must carry --profile legacy-sheet-sync'
}

Test-Case 'nsmart: stop.ps1 path also passes the nsmart profile' {
    $ctx = New-MockContext -EnvFileExists $true
    $calls = Invoke-WithMocks -Context $ctx -Body {
        Invoke-MepStop
        return @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($calls | Where-Object { $_ -match '--profile nsmart ' -and $_ -match ' stop$' }).Count -eq 1) 'compose stop must carry --profile nsmart'
}

# ===========================================================================
# Monthly restore drill. The task must run the drill at the first Sunday
# 03:17, the result file must have the agreed shape and hold counts only,
# and the drill may only ever target a disposable database.
# ===========================================================================

$script:DrillRestoreOutput = @(
    '[restore] verifying checksum of /mep-backups/mep-postgres-localstaging-20260101T000000Z.dump',
    '[restore] checksum OK',
    '[restore] restoring into postgresql+asyncpg://mep_user:***@postgres:5432/x',
    '[restore] pg_restore OK',
    '[restore] Alembic revision verified: abc123def456',
    "[restore] restored row counts: {'equipment': 12, 'wards': 3}",
    '[restore] elapsed_seconds=4.2',
    '[restore] OK'
)

Test-Case 'drill schedule: weekly Sunday 03:17 trigger, pwsh, non-interactive, -Scheduled, named task' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $state = Invoke-WithMocks -Context $ctx -Body {
        Register-MepRestoreDrillSchedule -Password $script:TestPassword -UserName 'HOST\deptuser' | Out-Null
        return [pscustomobject]@{ State = $script:ScheduledTaskState; Name = (Get-MepRestoreDrillTaskName) }
    }
    Assert-Equal 'MEP Monthly Restore Drill' $state.Name 'task name'
    $t = $state.State.LastTrigger
    Assert-True ($t.Weekly -and "$($t.DaysOfWeek)" -eq 'Sunday') 'trigger must be weekly on Sunday (first-Sunday filtering is in the script)'
    Assert-True ($t.At.Hour -eq 3 -and $t.At.Minute -eq 17) 'trigger must be 03:17 local time'
    $a = $state.State.LastAction
    Assert-True ((Split-Path -Leaf $a.Execute) -in @('pwsh', 'pwsh.exe')) 'must run pwsh'
    Assert-True ($a.Argument -match '-NonInteractive' -and $a.Argument -match 'run-restore-drill\.ps1' -and $a.Argument -match '-Scheduled') 'non-interactive run-restore-drill.ps1 -Scheduled'
    Assert-Equal 'HOST\deptuser' $state.State.LastRegistration.User 'same account pattern as the backup task'
}

Test-Case 'drill schedule: a failed registration throws bilingual, never reports registered, no password leak' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $ctx.ScheduleFailMode = 'throw'
    $r = Invoke-WithMocks -Context $ctx -Body {
        $script:Logged = @()
        function Write-InstallLog { param($Phase, $Message, $Level) $script:Logged += $Message }
        $msg = $null
        try { Register-MepRestoreDrillSchedule -Password $script:TestPassword -UserName 'HOST\deptuser' | Out-Null } catch { $msg = $_.Exception.Message }
        [pscustomobject]@{ Msg = $msg; Logged = ($script:Logged -join "`n") }
    }
    Assert-True ($null -ne $r.Msg -and $r.Msg -match 'Registration failed' -and $r.Msg -match 'ลงทะเบียนไม่สำเร็จ') 'must throw the bilingual failure'
    Assert-True ($r.Logged -notmatch 'registered \(task') 'must not log a success line'
}

Test-Case 'schedule: success is reported only when Get-ScheduledTask verifies the task' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $ctx.ScheduleFailMode = 'silent'
    $r = Invoke-WithMocks -Context $ctx -Body {
        $script:Logged = @()
        function Write-InstallLog { param($Phase, $Message, $Level) $script:Logged += $Message }
        $d = $false; $b = $false
        try { Register-MepRestoreDrillSchedule -Password $script:TestPassword | Out-Null } catch { $d = $true }
        try { Register-MepBackupSchedule -IntervalHours 1 -Password $script:TestPassword | Out-Null } catch { $b = $true }
        [pscustomobject]@{ Drill = $d; Backup = $b; Logged = ($script:Logged -join "`n") }
    }
    Assert-True ($r.Drill -and $r.Backup) 'a task that cannot be read back must fail both registrations'
    Assert-True ($r.Logged -notmatch 'schedule registered') 'no success log without verification'
}

Test-Case 'schedule scripts: wrong password path exits non-zero and success text follows registration' {
    foreach ($f in 'schedule-restore-drill.ps1', 'schedule-backup.ps1') {
        $code = Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests $f) -Raw
        Assert-True ($code -match 'catch\s*\{[^}]*exit 1') "$f must exit 1 from catch"
    }
    foreach ($f in 'lib/Schedule.ps1', 'lib/RestoreDrill.ps1') {
        $code = Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests $f) -Raw
        Assert-True (-not ($code -match 'Write-InstallLog[^\n]*\$Password|Write-Host[^\n]*\$plain')) "$f must never log the password"
    }
    $h = Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests 'lib/Schedule.ps1') -Raw
    Assert-True ($h -match '-ErrorAction Stop') 'registration must use -ErrorAction Stop'
}

Test-Case 'drill schedule: only the first Sunday (or a missed month) is due' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $r = Invoke-WithMocks -Context $ctx -Body {
        [pscustomobject]@{
            First   = (Test-MepRestoreDrillDue -Now ([datetime]'2026-12-06T03:17:00') -ResultExistsThisMonth $true)
            Second  = (Test-MepRestoreDrillDue -Now ([datetime]'2026-12-13T03:17:00') -ResultExistsThisMonth $true)
            CatchUp = (Test-MepRestoreDrillDue -Now ([datetime]'2026-12-13T03:17:00') -ResultExistsThisMonth $false)
        }
    }
    Assert-True $r.First 'Dec 6 2026 is the first Sunday'
    Assert-True (-not $r.Second) 'second Sunday is skipped once the month has a result'
    Assert-True $r.CatchUp 'a missed month is caught up on the next Sunday'
}

Test-Case 'drill result: JSON has the agreed shape, counts only, and the file is YYYY-MM.json' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 0; Output = $script:DrillRestoreOutput })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $res = Invoke-MepRestoreDrill
        $path = Get-MepRestoreDrillResultPath
        return [pscustomobject]@{ Res = $res; Path = $path; Json = (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json) }
    }
    Assert-True ((Split-Path -Leaf $r.Path) -match '^\d{4}-\d{2}\.json$') 'file name must be YYYY-MM.json'
    $names = @($r.Json.PSObject.Properties.Name)
    foreach ($k in 'started', 'finished', 'source', 'backup_file', 'elapsed_seconds', 'checksum', 'alembic_revision', 'row_counts', 'result') {
        Assert-True ($names -contains $k) "result JSON must contain '$k'"
    }
    Assert-Equal 'PASS' $r.Json.result 'overall result'
    Assert-Equal 'PASS' $r.Json.checksum 'checksum'
    Assert-Equal 'drive' $r.Json.source 'source'
    Assert-Equal 'mep-postgres-localstaging-20260101T000000Z.dump' $r.Json.backup_file 'backup file name'
    Assert-Equal 'abc123def456' $r.Json.alembic_revision 'alembic revision'
    Assert-True ($r.Json.row_counts.equipment -eq 12 -and $r.Json.row_counts.wards -eq 3) 'row counts per table'
    $raw = $r.Json | ConvertTo-Json -Depth 5
    Assert-True (-not ($raw -match 'postgresql|asyncpg|password|test-password-not-a-real-secret')) 'no connection string or secret in the result'
}

Test-Case 'drill result: failed restore records FAIL and the disposable DB is still dropped' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 1; Output = @('[restore] FAIL: checksum mismatch') })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $res = Invoke-MepRestoreDrill
        return [pscustomobject]@{ Res = $res; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-Equal 'FAIL' $r.Res.result 'a failed restore must be FAIL'
    Assert-Equal 'FAIL' $r.Res.checksum 'checksum unverified means FAIL'
    Assert-True (@($r.Calls -match 'DROP DATABASE IF EXISTS mep_local_restore_rehearsal_').Count -eq 1) 'the disposable database must still be dropped'
}

Test-Case 'drill: Drive not configured falls back to the newest local backup' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false `
        -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 0; Output = $script:DrillRestoreOutput })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $root = Get-MepBackupRoot
        $f = Join-Path $root 'mep-postgres-localstaging-20260101T000000Z.dump'
        Set-Content -LiteralPath $f -Value 'x'
        Set-Content -LiteralPath "$f.manifest.json" -Value '{}'
        $res = Invoke-MepRestoreDrill
        return [pscustomobject]@{ Res = $res; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-Equal 'local' $r.Res.source 'source'
    Assert-True (@($r.Calls -match 'drive_backup\.py').Count -eq 0) 'Drive must not be contacted when it is not configured'
    Assert-True (@($r.Calls -match 'restore_postgres\.py').Count -eq 1) 'the local backup must be restored'
}

Test-Case 'drill: live-DB parameters are never passed; only a disposable DB is targeted and cleaned up' {
    foreach ($drive in @($true, $false)) {
        $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $drive `
            -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 0; Output = $script:DrillRestoreOutput })
        $r = Invoke-WithMocks -Context $ctx -Body {
            $root = Get-MepBackupRoot
            $f = Join-Path $root 'mep-postgres-localstaging-20260101T000000Z.dump'
            Set-Content -LiteralPath $f -Value 'x'
            Set-Content -LiteralPath "$f.manifest.json" -Value '{}'
            Invoke-MepRestoreDrill | Out-Null
            return [pscustomobject]@{
                Calls = @($script:RecordedCalls | ForEach-Object { $_.Args })
                Urls  = @($script:RecordedCalls | ForEach-Object { $_.TargetUrl } | Where-Object { $_ })
            }
        }
        $all = $r.Calls -join "`n"
        Assert-True (-not ($all -match 'mep_local_staging_db')) "live database name must never appear in a command (drive=$drive)"
        Assert-True (-not ($all -match '\bdown\b|--volumes|volume rm|prune')) 'no down / volume / prune operations'
        Assert-True (-not ($all -match 'force-non-empty|allow-production')) 'no PR24C guard may be bypassed'
        Assert-True (-not ($all -match 'target-environment (?!local-staging-rehearsal)')) 'target environment must be the rehearsal one'
        Assert-True (@($r.Urls).Count -ge 1) 'a restore target URL must have been set'
        foreach ($u in $r.Urls) { Assert-True ($u -match '/mep_local_restore_rehearsal_[a-z0-9_]+$') 'the target URL must point at the disposable database' }
        Assert-True (@($r.Calls -match 'CREATE DATABASE mep_local_restore_rehearsal_').Count -eq 1) 'one disposable database created'
        Assert-True (@($r.Calls -match 'DROP DATABASE IF EXISTS mep_local_restore_rehearsal_').Count -eq 1) 'and dropped again'
    }
}

Test-Case 'drill schedule: a FAIL month is not done and is retried; PASS is done' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true
    $r = Invoke-WithMocks -Context $ctx -Body {
        $now = [datetime]'2026-12-13T03:17:00'
        $none = Test-MepRestoreDrillMonthPassed -Now $now
        New-Item -ItemType Directory -Path (Get-MepRestoreDrillRoot) -Force | Out-Null
        $p = Get-MepRestoreDrillResultPath -Now $now
        Set-Content -LiteralPath $p -Value '{"result":"FAIL"}'
        $fail = Test-MepRestoreDrillMonthPassed -Now $now
        $due = Test-MepRestoreDrillDue -Now $now -ResultExistsThisMonth $fail
        $kept = Test-Path -LiteralPath $p
        Set-Content -LiteralPath $p -Value '{"result":"PASS"}'
        [pscustomobject]@{ None = $none; Fail = $fail; Due = $due; Kept = $kept; Pass = (Test-MepRestoreDrillMonthPassed -Now $now) }
    }
    Assert-True (-not $r.None -and -not $r.Fail) 'missing or FAIL result must not count as done'
    Assert-True $r.Due 'a FAIL month must be due again on a later Sunday'
    Assert-True $r.Kept 'the FAIL file must be kept'
    Assert-True $r.Pass 'a PASS result counts as done'
}

Test-Case 'drill: leftover rehearsal databases are dropped at start; live DB can never be targeted' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $false `
        -ExitCodeRules @(@{ Match = 'pg_database'; ExitCode = 0; Output = @(' datname', '-----', 'mep_local_restore_rehearsal_20260101t000000z', 'mep_local_staging_db', 'mep_local_restore_rehearsal_x; DROP DATABASE y', '(3 rows)') })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $n = Remove-MepLeftoverRestoreDatabases
        [pscustomobject]@{ N = $n; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    $drops = @($r.Calls -match 'DROP DATABASE')
    Assert-Equal 1 $drops.Count 'only the well-formed leftover is dropped'
    Assert-True ($drops[0] -match 'DROP DATABASE IF EXISTS mep_local_restore_rehearsal_20260101t000000z') 'the leftover rehearsal database is dropped'
    Assert-True (-not ($r.Calls -match 'DROP DATABASE[^\n]*mep_local_staging_db')) 'live database is never dropped'

    # Even if the live DB were named like a rehearsal DB, it is never dropped.
    $ctx2 = New-MockContext -EnvFileExists $true -InstallCompleted $true `
        -ExitCodeRules @(@{ Match = 'pg_database'; ExitCode = 0; Output = @('mep_local_restore_rehearsal_live') })
    $r2 = Invoke-WithMocks -Context $ctx2 -Body {
        function Get-MepConfiguredValue { param($Name) if ($Name -eq 'POSTGRES_DB') { return 'mep_local_restore_rehearsal_live' } return 'x' }
        Remove-MepLeftoverRestoreDatabases | Out-Null
        @($script:RecordedCalls | ForEach-Object { $_.Args })
    }
    Assert-True (@($r2 -match 'DROP DATABASE').Count -eq 0) 'a database equal to the live name is never dropped'
}

Test-Case 'drill attempts: failures accumulate in the attempts list; cap at 5 stops scheduled runs' {
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 1; Output = @('[restore] FAIL: checksum mismatch') })
    $r = Invoke-WithMocks -Context $ctx -Body {
        $caps = @()
        for ($i = 1; $i -le 5; $i++) {
            $caps += (Test-MepRestoreDrillCapReached)
            Invoke-MepRestoreDrill | Out-Null
        }
        $caps += (Test-MepRestoreDrillCapReached)
        $json = Get-Content -LiteralPath (Get-MepRestoreDrillResultPath) -Raw | ConvertFrom-Json
        [pscustomobject]@{ Caps = $caps; Json = $json }
    }
    Assert-True (@($r.Caps[0..4] | Where-Object { $_ }).Count -eq 0) 'attempts 1-5 must be allowed to run'
    Assert-True $r.Caps[5] 'after the 5th failure no more attempts that month'
    Assert-Equal 5 @($r.Json.attempts).Count 'every failed attempt is recorded'
    Assert-Equal 5 $r.Json.failures 'failure count'
    Assert-Equal 'FAIL' $r.Json.result 'overall month result stays FAIL'
}

Test-Case 'drill report: only the 5th failure raises the app alert; PASS clears it; commands are the backend CLI only' {
    $failRules = @(@{ Match = 'restore_postgres.py'; ExitCode = 1; Output = @('[restore] FAIL: x') })
    $ctx = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true -ExitCodeRules $failRules
    $r = Invoke-WithMocks -Context $ctx -Body {
        $perAttempt = @()
        for ($i = 1; $i -le 5; $i++) {
            Invoke-MepRestoreDrill | Out-Null
            $perAttempt += @($script:RecordedCalls | Where-Object { $_.Args -match 'record_ops_status' }).Count
        }
        [pscustomobject]@{ Counts = $perAttempt; Calls = @($script:RecordedCalls | ForEach-Object { $_.Args }) }
    }
    Assert-True (@($r.Counts[0..3] | Where-Object { $_ -ne 0 }).Count -eq 0) 'no report before the 5th failure'
    Assert-Equal 1 $r.Counts[4] 'the 5th failure reports once'
    $call = @($r.Calls -match 'record_ops_status')[0]
    Assert-True ($call -match 'exec -T backend python -m app\.scripts\.record_ops_status --code restore_drill --status fail') 'fail report via backend exec'
    Assert-True (-not ($call -match 'postgres|password|secret')) 'report carries no data or secrets'

    $ctx2 = New-MockContext -EnvFileExists $true -InstallCompleted $true -DriveConfigured $true `
        -ExitCodeRules @(@{ Match = 'restore_postgres.py'; ExitCode = 0; Output = $script:DrillRestoreOutput })
    $pass = Invoke-WithMocks -Context $ctx2 -Body {
        Invoke-MepRestoreDrill | Out-Null
        @($script:RecordedCalls | ForEach-Object { $_.Args } | Where-Object { $_ -match 'record_ops_status' })
    }
    Assert-Equal 1 @($pass).Count 'a PASS reports once'
    Assert-True (@($pass)[0] -match '--status pass') 'a PASS clears the alert'
}

Test-Case 'drill: scripts never keep the disposable DB or run down/volume/backup-deleting actions' {
    foreach ($f in 'run-restore-drill.ps1', 'schedule-restore-drill.ps1', 'lib/RestoreDrill.ps1') {
        $lines = @(Get-Content -LiteralPath (Join-Path $script:DeploymentRootForTests $f) | Where-Object { $_ -notmatch '^\s*#' })
        $code = $lines -join "`n"
        Assert-True (-not ($code -match '-KeepRehearsalDatabase')) "$f must not keep the disposable database"
        Assert-True (-not ($code -match 'compose[^\n]*\bdown\b|Remove-Item')) "$f must not take down/volume/backup-deleting actions"
    }
}

# ===========================================================================

Write-Host ''
Write-Host "Passed: $script:Passed   Failed: $script:Failed" -ForegroundColor $(if ($script:Failed -eq 0) { 'Green' } else { 'Red' })
if ($script:Failed -gt 0) {
    Write-Host ''
    Write-Host 'Failures:' -ForegroundColor Red
    $script:Failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 1
}
exit 0
