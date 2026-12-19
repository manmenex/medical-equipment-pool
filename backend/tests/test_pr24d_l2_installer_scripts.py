"""PR24D-L2 (docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md §32):
static structural assertions on the local Staging/UAT PowerShell installer
scripts and their interaction with compose.yml.

Scope note (Fix Round 1): these are *structural* checks only. The
orchestration behavior they used to approximate -- build-before-migrate,
fail-closed bootstrap, stop-verification, lock coverage, state
classification -- is now covered by executed behavior tests in
deployment/local-staging/tests/Invoke-InstallerTests.ps1, which mock the
single native-command seam and call the real functions. What remains here
are the invariants best expressed as "this text must/must not appear
anywhere in the shipped scripts", which a behavior test cannot prove
(e.g. "no script anywhere uses Invoke-Expression").

True PowerShell syntax validation and the behavior tests both run in CI's
"PowerShell script validation" job (pwsh is preinstalled on GitHub-hosted
ubuntu-latest runners).
"""

import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOYMENT_ROOT = REPO_ROOT / "deployment" / "local-staging"
LIB_ROOT = DEPLOYMENT_ROOT / "lib"
TESTS_ROOT = DEPLOYMENT_ROOT / "tests"
COMPOSE_PATH = DEPLOYMENT_ROOT / "compose.yml"
GITIGNORE_PATH = REPO_ROOT / ".gitignore"

ENTRY_SCRIPTS = ["install.ps1", "start.ps1", "stop.ps1", "status.ps1", "update.ps1", "uninstall.ps1"]
LIB_MODULES = ["Common.ps1", "Operations.ps1"]
# Every script that changes deployment state must hold the shared mutation
# lock. status.ps1 is read-only and deliberately does not.
MUTATING_SCRIPTS = ["install.ps1", "start.ps1", "stop.ps1", "update.ps1", "uninstall.ps1"]


def _read(name: str) -> str:
    return (DEPLOYMENT_ROOT / name).read_text()


def _lib(name: str) -> str:
    return (LIB_ROOT / name).read_text()


def _all_ps1_paths() -> dict[str, Path]:
    paths = {name: DEPLOYMENT_ROOT / name for name in ENTRY_SCRIPTS}
    for name in LIB_MODULES:
        paths[f"lib/{name}"] = LIB_ROOT / name
    return paths


def _all_ps1_texts() -> dict[str, str]:
    return {name: path.read_text() for name, path in _all_ps1_paths().items()}


def _strip_comments_and_docstrings(text: str) -> str:
    """Removes `<# ... #>` block comments and `#`-prefixed line comments,
    so structural checks below inspect only executable PowerShell code --
    a prose mention inside a docstring/comment (e.g. "never pulls a
    `:latest` image tag") must never trip a check meant to catch actual
    usage."""
    without_blocks = re.sub(r"<#.*?#>", "", text, flags=re.DOTALL)
    lines = []
    for line in without_blocks.splitlines():
        if line.strip().startswith("#"):
            continue
        lines.append(line)
    return "\n".join(lines)


def _ps_function_body(code: str, function_name: str) -> str:
    """Returns the source of a single top-level PowerShell function, ending
    at the next top-level `function` declaration (or end of file). Slicing a
    fixed number of characters instead would bleed into the following
    function and make a per-function assertion silently wrong."""
    start = code.find(f"function {function_name} ")
    assert start != -1, f"function {function_name} not found"
    next_fn = code.find("\nfunction ", start + 1)
    return code[start:] if next_fn == -1 else code[start:next_fn]


# ---------------------------------------------------------------------------
# File layout
# ---------------------------------------------------------------------------


def test_all_expected_l2_files_exist():
    for name, path in _all_ps1_paths().items():
        assert path.is_file(), f"missing required installer file: {name}"
    assert (TESTS_ROOT / "Invoke-InstallerTests.ps1").is_file(), (
        "the PowerShell orchestration behavior tests must ship with the scripts they cover"
    )


def test_entry_scripts_dot_source_both_shared_modules():
    for name in ENTRY_SCRIPTS:
        text = _read(name)
        assert ". (Join-Path $PSScriptRoot 'lib/Common.ps1')" in text, (
            f"{name} must dot-source lib/Common.ps1 via a $PSScriptRoot-relative path"
        )
        if name != "status.ps1":
            # status.ps1 is read-only and needs only the primitives.
            assert ". (Join-Path $PSScriptRoot 'lib/Operations.ps1')" in text, (
                f"{name} must dot-source lib/Operations.ps1"
            )


# ---------------------------------------------------------------------------
# Command execution discipline (Fix Round 1, review §21/§33)
# ---------------------------------------------------------------------------


def test_no_invoke_expression_anywhere():
    for name, text in _all_ps1_texts().items():
        code = _strip_comments_and_docstrings(text)
        assert "Invoke-Expression" not in code, f"{name} must not use Invoke-Expression"


def test_native_command_execution_is_centralized():
    """Only Invoke-MepCommand may invoke a native binary directly, so exit
    codes are checked in exactly one place instead of being re-implemented
    (or forgotten) per call site."""
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "function Invoke-MepCommand" in common_code

    for name, text in _all_ps1_texts().items():
        if name == "lib/Common.ps1":
            continue
        code = _strip_comments_and_docstrings(text)
        assert "& docker" not in code, f"{name} must call docker through Invoke-MepCommand, not directly"
        assert "& git" not in code, f"{name} must call git through Invoke-MepCommand, not directly"
        assert "$LASTEXITCODE" not in code, (
            f"{name} must not handle $LASTEXITCODE itself -- Invoke-MepCommand owns exit-code checking"
        )


def test_no_native_command_output_silently_discarded():
    """`| Out-Null` after a native command hides both output and failure.
    Every Compose call must flow through Invoke-DockerCompose, whose
    result the caller inspects."""
    for name, text in _all_ps1_texts().items():
        code = _strip_comments_and_docstrings(text)
        assert not re.search(r"Invoke-DockerCompose[^\n]*\|\s*Out-Null", code), (
            f"{name} must not pipe a Compose result to Out-Null without checking its exit code"
        )


def test_docker_info_and_version_probes_allow_nonzero():
    """The Docker availability probes legitimately expect a non-zero exit
    when Docker is down; they must say so explicitly rather than throwing."""
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    for probe in ("docker-info", "compose-version"):
        idx = common_code.find(f"-Phase '{probe}'")
        assert idx != -1, f"expected a {probe} probe"
        window = common_code[max(0, idx - 300):idx]
        assert "-AllowNonZeroExit" in window, f"the {probe} probe must pass -AllowNonZeroExit"


# ---------------------------------------------------------------------------
# Mutation lock (Fix Round 1, P1-D / review §11-§15)
# ---------------------------------------------------------------------------


def test_mutation_lock_is_atomic_named_mutex_not_test_path():
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "System.Threading.Mutex" in common_code, (
        "the mutation lock must be an atomic named mutex, not a check-then-create file"
    )
    assert "function Enter-MepMutationLock" in common_code
    assert "function Exit-MepMutationLock" in common_code
    # The previous TOCTOU pattern (Test-Path on a lock file, then writing
    # it) must be gone entirely.
    assert "LockFilePath" not in common_code, "the non-atomic lock-file implementation must not remain"


def test_every_mutating_script_takes_the_lock_and_releases_it_in_finally():
    for name in MUTATING_SCRIPTS:
        code = _strip_comments_and_docstrings(_read(name))
        assert "Enter-MepMutationLock" in code, f"{name} mutates deployment state and must take the mutation lock"
        assert "Exit-MepMutationLock" in code, f"{name} must release the mutation lock"
        finally_index = code.find("finally {")
        exit_index = code.find("Exit-MepMutationLock", finally_index if finally_index != -1 else 0)
        assert finally_index != -1 and exit_index > finally_index, (
            f"{name} must release the mutation lock from a finally block so no failure path leaks it"
        )


def test_status_script_is_read_only_and_does_not_hold_the_lock():
    code = _strip_comments_and_docstrings(_read("status.ps1"))
    # It may *probe* the lock to report BUSY, but must release immediately
    # and must not wrap its reporting in a held lock.
    assert "Invoke-MepStop" not in code and "Invoke-MepInstall" not in code, (
        "status.ps1 must not perform any mutating operation"
    )
    probe_index = code.find("Enter-MepMutationLock")
    if probe_index != -1:
        release_index = code.find("Exit-MepMutationLock", probe_index)
        assert release_index != -1 and release_index - probe_index < 200, (
            "status.ps1 may only probe the lock and must release it immediately"
        )


def test_all_scripts_share_one_lock_namespace():
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "$Script:MutationLockName" in common_code
    # No script may define its own competing lock name.
    for name, text in _all_ps1_texts().items():
        if name == "lib/Common.ps1":
            continue
        assert "MutationLockName =" not in text, f"{name} must not define a second lock namespace"


# ---------------------------------------------------------------------------
# State inspection (Fix Round 1, P2 / review §16-§19)
# ---------------------------------------------------------------------------


def test_every_compose_ps_invocation_passes_all():
    """Plain `docker compose ps` hides stopped/exited containers, which is
    what made a fully stopped installation classifiable as healthy."""
    for name, text in _all_ps1_texts().items():
        code = _strip_comments_and_docstrings(text)
        for match in re.finditer(r"@\(\s*'ps'[^)]*\)", code):
            assert "'--all'" in match.group(0), (
                f"{name} must pass --all to docker compose ps (saw: {match.group(0)!r})"
            )


def test_state_classification_separates_required_from_optional_services():
    """Fix Round 3, P1. "Expected to exist normally" is not the same as
    "required for operational health". Redis is non-blocking by the
    backend's own contract, so it must not be able to demote a healthy
    deployment to PARTIAL — while still counting for fresh/orphan
    discovery."""
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "$Script:RequiredServices" in common_code
    assert "$Script:OptionalServices" in common_code
    assert "$Script:KnownServices" in common_code
    assert "$Script:ExpectedServices" not in common_code, (
        "the undifferentiated expected-service set must not survive; it conflated "
        "presence with requiredness"
    )

    required = re.search(r"\$Script:RequiredServices\s*=\s*@\(([^)]*)\)", common_code)
    optional = re.search(r"\$Script:OptionalServices\s*=\s*@\(([^)]*)\)", common_code)
    assert required and optional
    assert "redis" not in required.group(1), "redis must never be a required service"
    assert "redis" in optional.group(1), "redis must be declared optional"
    for service in ("postgres", "backend", "frontend"):
        assert service in required.group(1), f"{service} must be required"

    assert "function Get-InstallationState" in common_code
    for state in ("FRESH", "EXISTING_HEALTHY", "EXISTING_STOPPED", "PARTIAL", "AMBIGUOUS"):
        assert state in common_code, f"state classification must be able to return {state}"
    assert "EXISTING_DEGRADED" not in common_code, (
        "no new lifecycle state may be invented for Redis degradation"
    )


def test_operational_completeness_is_required_membership_not_a_magic_count():
    """The defect was a count comparison against the full service set,
    which encoded policy as a magic number."""
    body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Common.ps1")), "Get-InstallationState"
    )
    assert "$Script:RequiredServices | Where-Object { -not $states.ContainsKey($_) }" in body, (
        "completeness must be explicit required-service membership"
    )
    assert "-lt $Script:KnownServices.Count" not in body, "no magic complete-set count check"
    # Discovery scope still spans every known service, so an orphan Redis
    # keeps a machine from looking FRESH.
    assert "$known = @($Script:KnownServices" in body, (
        "fresh/orphan discovery must still consider every known service, Redis included"
    )
    # "Any running" is judged against required services only, so a leftover
    # Redis cannot mask an intentionally stopped application.
    assert "$anyRequiredRunning" in body
    assert "$Script:RequiredServices | Where-Object { Test-MepServiceRunning" in body


def test_redis_status_is_reported_as_degraded_but_never_gates_state():
    """Non-blocking must not mean invisible."""
    status_code = _strip_comments_and_docstrings(_read("status.ps1"))
    assert "Format-OptionalServiceHealth" in status_code, (
        "Redis must be rendered through the optional-service formatter"
    )
    assert "Degraded" in status_code, "Redis degradation must remain visible to the operator"
    assert "non-blocking" in _read("status.ps1"), (
        "status should say plainly that Redis is non-blocking"
    )


def test_completed_install_metadata_is_a_distinct_signal():
    """Metadata alone must not imply a healthy install, and it must record
    completion explicitly so a failed bootstrap leaves no success marker."""
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "InstallCompleted" in common_code
    assert "function Test-MepInstallCompleted" in common_code


# ---------------------------------------------------------------------------
# Image freshness and migration ordering (Fix Round 1, P1-A)
# ---------------------------------------------------------------------------


def test_operations_module_builds_images_explicitly():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    assert "function Invoke-MepBuildImages" in ops_code
    assert "'build', 'backend', 'frontend'" in ops_code, "the build step must build both application images explicitly"


def test_build_images_never_builds_the_legacy_sync_service():
    """legacy-sheet-sync reuses the backend image (compose.yml). A separate
    `build legacy-sheet-sync` rebuilt backend from scratch after a prebuilt
    pull (~7 min, failed) and aborted the update."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepBuildImages")
    assert "legacy" not in body.lower()
    assert "'build', 'backend', 'frontend'" in body


def test_migration_passes_no_unsupported_or_implicit_build_flag():
    """Fix Round 2, P1-A. `docker compose run` has no `--no-build` flag --
    the real CLI answers "unknown flag: --no-build", so a migration
    passing it could never run. `--build` is equally forbidden: it would
    add a second implicit build during migration and weaken the explicit
    build-once sequence. The guarantee comes from the preceding explicit
    `docker compose build`, not from a flag on `run`."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    assert "'--no-build'" not in ops_code, (
        "docker compose run does not accept --no-build; the installer must never pass it"
    )
    assert "'--build'" not in ops_code, (
        "migration must not request its own build; the explicit build step already ran"
    )
    migrate_index = ops_code.find("deploy_migrate.py")
    assert migrate_index != -1
    window = ops_code[max(0, migrate_index - 500):migrate_index]
    assert "'--no-deps'" in window, (
        "the migration one-off container must not start service dependencies"
    )
    assert "mep-local-staging-migrate" in window, (
        "the migration container must not reuse the backend service's fixed container_name"
    )


def test_state_inspection_does_not_require_the_generated_env_file():
    """Fix Round 2, P1-B. Every `docker compose` subcommand interpolates
    compose.yml, so `docker compose ps` fails on a fresh checkout -- which
    made a genuinely fresh machine classify AMBIGUOUS and blocked first
    install entirely. State inspection must therefore not go through
    Compose at all."""
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    body = _ps_function_body(common_code, "Invoke-DockerStateInspection")
    assert "Invoke-DockerCompose" not in body, (
        "state inspection must not run any docker compose command (it would need .env)"
    )
    assert "'ps', '--all'" in body, "state inspection must still see stopped containers"
    assert "label=com.docker.compose.project=" in body, (
        "state inspection must be scoped to the deterministic compose project label"
    )
    states_body = _ps_function_body(common_code, "Get-MepServiceStates")
    assert "Invoke-DockerStateInspection" in states_body, (
        "Get-MepServiceStates must route through the env-free state inspector"
    )
    assert "Invoke-DockerCompose" not in states_body


def test_update_requires_a_previously_completed_installation():
    """Fix Round 2, P1-C. The path PARTIAL -> update -> COMPLETED must not
    exist: update is not an installation-recovery mechanism."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepUpdate")
    completed_index = body.find("Test-MepInstallCompleted")
    assert completed_index != -1, "update must check completion explicitly"
    for later in ("Invoke-MepBuildImages", "Stop-MepApplication", "Invoke-MepMigration"):
        later_index = body.find(later)
        assert later_index != -1 and completed_index < later_index, (
            f"the completion precondition must be captured before {later}"
        )
    assert "'EXISTING_HEALTHY', 'EXISTING_STOPPED'" in body, (
        "update must accept only states representing a completed installation"
    )


def test_every_migration_call_site_is_preceded_by_the_postgres_health_gate():
    """Fix Round 4, P1/§16. The migration container runs with `--no-deps`,
    so Compose will not start the database for it. Update accepted
    EXISTING_STOPPED but never started PostgreSQL, making the advertised
    stopped-update path non-functional. Behavior tests assert the real
    call ordering; this is the structural backstop that no *new* migration
    path can be added without the gate."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    for func in ("Invoke-MepInstall", "Invoke-MepUpdate"):
        body = _ps_function_body(ops_code, func)
        pg_index = body.find("Start-MepPostgres")
        migrate_index = body.find("Invoke-MepMigration")
        assert migrate_index != -1, f"{func} must run the explicit migration"
        assert pg_index != -1, f"{func} must converge PostgreSQL before migrating"
        assert pg_index < migrate_index, (
            f"{func} must make PostgreSQL healthy BEFORE the migration"
        )


def test_update_branches_on_a_single_initial_state_snapshot():
    """Fix Round 4, §14/§6: the state is captured once, before any
    mutation, and the application stop is issued only when it was actually
    running."""
    body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Operations.ps1")), "Invoke-MepUpdate"
    )
    assert body.count("Get-InstallationState") == 1, (
        "update must not re-read state after mutating the deployment"
    )
    assert "$initialState = Get-InstallationState" in body
    assert "if ($initialState -eq 'EXISTING_HEALTHY') {" in body, (
        "the application stop must be conditional on having been running"
    )
    stop_index = body.find("Stop-MepApplication")
    pg_index = body.find("Start-MepPostgres")
    assert stop_index != -1 and stop_index < pg_index, (
        "the healthy path stops the application before the PostgreSQL gate"
    )


def test_update_never_stops_postgres():
    """Only backend/frontend are stopped; the database the migration needs
    is never taken down by an update."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    stop_body = _ps_function_body(ops_code, "Stop-MepApplication")
    assert "'stop', 'backend', 'frontend'" in stop_body
    assert "postgres" not in stop_body, "the application stop must never target PostgreSQL"


def test_update_metadata_write_cannot_create_the_completion_transition():
    """Fix Round 2, §15. Update may refresh SourceSha/LastUpdatedAtUtc but
    must never be the operation that flips InstallCompleted to true."""
    ops_body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Operations.ps1")), "Invoke-MepUpdate"
    )
    assert "Set-InstallMetadata -SourceSha $sourceSha -RequireExistingCompletion" in ops_body, (
        "update's metadata write must pass the completion guard"
    )
    common_body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Common.ps1")), "Set-InstallMetadata"
    )
    assert "RequireExistingCompletion" in common_body and "Test-MepInstallCompleted" in common_body, (
        "the metadata writer must enforce the guard, not merely accept the flag"
    )


def test_only_install_and_update_write_completion_metadata():
    """Fix Round 2, §17. start/stop/status/uninstall must never mark an
    installation completed."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    for func in ("Invoke-MepStart", "Invoke-MepStop", "Invoke-MepUninstall"):
        assert "Set-InstallMetadata" not in _ps_function_body(ops_code, func), (
            f"{func} must never write completion metadata"
        )
    for name in ENTRY_SCRIPTS:
        assert "Set-InstallMetadata" not in _strip_comments_and_docstrings(_read(name)), (
            f"{name} must not write completion metadata directly; only the orchestration may"
        )


def test_install_and_update_build_before_migrating():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    for func in ("Invoke-MepInstall", "Invoke-MepUpdate"):
        body = _ps_function_body(ops_code, func)
        build_index = body.find("Invoke-MepBuildImages")
        migrate_index = body.find("Invoke-MepMigration")
        assert build_index != -1, f"{func} must build images"
        assert migrate_index != -1, f"{func} must run the explicit migration"
        assert build_index < migrate_index, f"{func} must build before migrating"


def test_start_script_never_migrates_or_builds():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepStart")
    assert "Invoke-MepMigration" not in body, "start must never run a migration"
    assert "Invoke-MepBuildImages" not in body, "start must never rebuild images"


# ---------------------------------------------------------------------------
# Update safety (Fix Round 1, P1-C)
# ---------------------------------------------------------------------------


def test_update_risk_acknowledgement_bypass_was_removed_in_l3():
    """PR24D-L3 (§20): -AcknowledgeUpdateRisk existed only because no
    backup safety net had shipped. Now that a verified pre-update backup
    is mandatory, the switch is removed rather than left as a bypass that
    would permit a schema-changing update with no backup."""
    code = _strip_comments_and_docstrings(_read("update.ps1"))
    assert "AcknowledgeUpdateRisk" not in code, (
        "the risk-acknowledgement bypass must not survive the mandatory backup gate"
    )
    ops_body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Operations.ps1")), "Invoke-MepUpdate"
    )
    backup_index = ops_body.find("Invoke-MepBackup")
    assert backup_index != -1, "update must take a mandatory pre-update backup"
    for later in ("Stop-MepApplication", "Invoke-MepMigration"):
        later_index = ops_body.find(later)
        assert later_index != -1 and backup_index < later_index, (
            f"the pre-update backup must precede {later}"
        )


def test_stop_verification_checks_both_exit_code_and_running_state():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Stop-MepApplication")
    assert "$result.ExitCode -ne 0" in body, "the stop step must inspect its exit code"
    assert "Test-MepServiceRunning" in body, (
        "the stop step must verify the backend is actually stopped, not trust the exit code alone"
    )


def test_update_script_never_uses_latest_tag_or_git_mutation():
    code = _strip_comments_and_docstrings(_read("update.ps1"))
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    for body in (code, ops_code):
        assert ":latest" not in body
        assert "git pull" not in body
        assert "git checkout" not in body
    common_code = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "git checkout" not in common_code
    assert "git pull" not in common_code
    assert "'rev-parse', 'HEAD'" in common_code, "only a read-only git rev-parse is permitted"


# ---------------------------------------------------------------------------
# Uninstall safety
# ---------------------------------------------------------------------------


def test_uninstall_default_path_preserves_data():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepUninstall")
    remove_data_index = body.find("RemoveData")
    volumes_index = body.find("'--volumes'")
    assert volumes_index != -1, "destructive removal must go through an explicit --volumes call"
    assert remove_data_index != -1 and remove_data_index < volumes_index, (
        "the --volumes removal must be gated behind -RemoveData"
    )


def test_destructive_uninstall_verifies_configuration_was_actually_deleted():
    """Same class as P1-C: a swallowed removal failure would report
    "data removed" while .env -- and the generated secrets in it -- is
    still on disk."""
    body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Operations.ps1")), "Invoke-MepUninstall"
    )
    assert "Test-Path -LiteralPath $leftover" in body, (
        "destructive uninstall must verify removal rather than trust -ErrorAction SilentlyContinue"
    )
    verify_index = body.find("Test-Path -LiteralPath $leftover")
    completed_index = body.find("uninstall.ps1 completed (data removed")
    assert completed_index != -1 and verify_index < completed_index, (
        "the removal must be verified before uninstall reports success"
    )


def test_uninstall_requires_typed_confirmation_phrase():
    code = _strip_comments_and_docstrings(_read("uninstall.ps1"))
    assert "confirmationPhrase" in code
    assert "DELETE LOCAL STAGING DATA" in code
    confirm_index = code.find("confirmationPhrase")
    invoke_index = code.find("Invoke-MepUninstall")
    assert confirm_index < invoke_index, "the typed confirmation must be obtained before any removal runs"


# ---------------------------------------------------------------------------
# Secrets and credentials
# ---------------------------------------------------------------------------


def test_secret_generation_uses_cryptographic_randomness():
    text = _lib("Common.ps1")
    assert "RandomNumberGenerator" in text, "New-UrlSafeSecret must use a cryptographic RNG, not Get-Random"
    assert "Get-Random" not in text, "installer scripts must never use Get-Random for secret material"


def test_secret_generation_produces_url_safe_output():
    text = _lib("Common.ps1")
    assert "TrimEnd('=')" in text
    assert "Replace('+', '-')" in text
    assert "Replace('/', '_')" in text


def test_fresh_env_generation_refuses_to_overwrite_existing_env():
    text = _lib("Common.ps1")
    assert "New-LocalStagingEnvFile must not be called when .env already exists" in text


def test_env_generation_is_guarded_by_the_absence_of_an_env_file():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    guard_index = ops_code.find("if (-not (Test-EnvFileExists))")
    gen_index = ops_code.find("New-LocalStagingEnvFile")
    assert guard_index != -1 and gen_index != -1 and guard_index < gen_index, (
        "config generation must sit inside a Test-EnvFileExists guard so reinstall never regenerates secrets"
    )


def test_no_default_administrator_credentials_in_installer():
    # "ADMIN001" alone is not a credential (it appears only as a
    # placeholder example employee code in an operator prompt, matching
    # app.scripts.bootstrap_admin's own docstring example) -- the actual
    # risk this guards against is a hardcoded default *password*.
    for name, text in _all_ps1_texts().items():
        lowered = text.lower()
        for forbidden in ("admin@12345", "changeme", "password123"):
            assert forbidden not in lowered, f"{name} must not contain a default administrator credential: {forbidden!r}"
        assert "--password" not in text, f"{name} must never pass a password argument"


def test_bootstrap_output_is_never_written_to_the_installer_log():
    """The bootstrap CLI prints a one-time password to stdout. Its output
    may be shown on the console and inspected to classify a failure, but
    must never reach Write-InstallLog."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepAdminBootstrap")
    assert "Write-Host $line" in body, "bootstrap output is shown on the console"
    assert not re.search(r"Write-InstallLog[^\n]*\$result\.Output", body), (
        "bootstrap output must never be passed to Write-InstallLog"
    )
    assert not re.search(r"Write-InstallLog[^\n]*\$joined", body), (
        "bootstrap output must never be passed to Write-InstallLog"
    )


def test_admin_bootstrap_rejects_blank_required_fields():
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops_code, "Invoke-MepAdminBootstrap")
    assert "IsNullOrWhiteSpace" in body, "blank administrator fields must be rejected explicitly"


# ---------------------------------------------------------------------------
# PR24D-L1 invariants preserved
# ---------------------------------------------------------------------------


def test_compose_still_has_no_postgres_or_redis_lan_exposure():
    services = yaml.safe_load(COMPOSE_PATH.read_text())["services"]
    assert "ports" not in services["postgres"]
    assert "ports" not in services["redis"]
    # D29: backend publishes only the HN export listener, on 127.0.0.1.
    assert all(p.startswith("127.0.0.1:") for p in services["backend"].get("ports", []))


def test_compose_backend_fixed_container_name_preserved():
    compose = yaml.safe_load(COMPOSE_PATH.read_text())
    assert compose["services"]["backend"].get("container_name") == "mep-local-staging-backend"


def test_compose_no_deploy_replicas_and_no_scale_in_scripts():
    compose = yaml.safe_load(COMPOSE_PATH.read_text())
    assert "deploy" not in compose["services"].get("backend", {})
    for name, text in _all_ps1_texts().items():
        code = _strip_comments_and_docstrings(text)
        assert "--scale" not in code, f"{name} must never invoke `docker compose ... --scale`"


def test_redis_is_never_part_of_a_wait_call():
    """The application's readiness contract treats Redis as non-blocking;
    the installer must not reintroduce it as a startup gate."""
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    for match in re.finditer(r"@\([^)]*'--wait'[^)]*\)", ops_code):
        assert "redis" not in match.group(0).lower(), (
            f"redis must never appear in a --wait call (saw: {match.group(0)!r})"
        )
    body = _ps_function_body(ops_code, "Start-MepRedis")
    assert "'up', '-d', 'redis'" in body and "--wait" not in body, (
        "Redis must be started fire-and-forget, never health-gated"
    )


def test_compose_backend_worker_count_still_one():
    dockerfile_text = (REPO_ROOT / "backend" / "Dockerfile").read_text()
    match = re.search(r'"--workers",\s*"(\d+)"', dockerfile_text)
    assert match and match.group(1) == "1"


def test_production_cookie_secure_default_unchanged():
    config_text = (REPO_ROOT / "backend" / "app" / "core" / "config.py").read_text()
    assert "COOKIE_SECURE: bool | None = None" in config_text
    assert 'return self.ENVIRONMENT == "production"' in config_text


def test_local_staging_runtime_state_is_gitignored():
    gitignore_text = GITIGNORE_PATH.read_text()
    for pattern in (
        "deployment/local-staging/logs/",
        "deployment/local-staging/.install-metadata.json",
    ):
        assert pattern in gitignore_text, f".gitignore must cover {pattern}"


# ---------------------------------------------------------------------------
# PR24D-L3: backup / restore wrappers are orchestration over PR24C only
# ---------------------------------------------------------------------------


def test_l3_backup_and_restore_entry_scripts_exist():
    for name in ("backup.ps1", "restore.ps1"):
        assert (REPO_ROOT / "deployment" / "local-staging" / name).is_file(), f"missing {name}"
    assert (REPO_ROOT / "deployment" / "local-staging" / "lib" / "Backup.ps1").is_file()


def test_l3_wrappers_contain_no_backup_engine_of_their_own():
    """PowerShell is orchestration only. A second pg_dump/pg_restore/
    manifest/checksum/retention implementation is the failure mode this
    guards against."""
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    for forbidden in ("pg_dump", "pg_restore", "DEFAULT_RETENTION_DAYS"):
        assert forbidden not in code, f"the wrapper must not reimplement {forbidden}"
    for engine in ("scripts/backup_postgres.py", "scripts/restore_postgres.py", "scripts/prune_backups.py"):
        assert engine in code, f"the wrapper must delegate to PR24C's {engine}"


def test_l3_backup_and_restore_use_the_shared_mutation_lock():
    for name in ("backup.ps1", "restore.ps1"):
        code = _strip_comments_and_docstrings(_read(name))
        assert "Enter-MepMutationLock" in code, f"{name} must take the shared deployment lock"
        assert "Exit-MepMutationLock" in code and "finally" in code, f"{name} must release it in finally"
        assert "MutationLockName" not in code, f"{name} must not define a backup-specific lock"
    # PR24D-L3 §22: the shared function must never acquire the lock itself,
    # or an update (which already holds it) would recursively acquire it.
    lib_code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    assert "Enter-MepMutationLock" not in lib_code, (
        "Invoke-MepBackup must not acquire the lock; update.ps1 already holds it"
    )
    ops_code = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    assert "backup.ps1" not in ops_code, (
        "update must call the shared function, not shell out to backup.ps1 and deadlock on the mutex"
    )


def test_l3_retention_is_pr24c_thirty_day_policy_not_a_local_override():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    assert "prune_backups.py" in code
    assert "--retention-days" not in code, (
        "the local wrapper must not override the Owner-approved 30-day retention window"
    )


def test_l3_restore_preserves_every_pr24c_guard():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    assert "--force-non-empty-target" not in code, "the empty-target guard must not be bypassed"
    assert "--allow-production-restore" not in code
    assert "'--target-environment', 'local-staging-rehearsal'" in code, (
        "the rehearsal target must carry a non-production environment label"
    )
    # The same-source guard is manifest-derived; passing a source URL is
    # optional and unnecessary here, and must not be used to weaken it.
    assert "--source-database-url" not in code


def test_l3_restore_target_can_never_be_the_live_database():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    assert "RehearsalDatabasePrefix" in code
    body = _ps_function_body(code, "Invoke-MepRestoreRehearsal")
    assert "if ($rehearsalDb -eq $liveDb)" in body, (
        "the rehearsal target must be explicitly checked against the live database name"
    )
    # Cleanup is scoped to exactly the disposable database.
    assert "DROP DATABASE IF EXISTS $rehearsalDb" in body
    assert "--volumes" not in body, "rehearsal cleanup must never remove a volume"
    assert "volume rm" not in body


def test_l3_rehearsal_database_name_survives_postgres_identifier_folding():
    """The real Windows rehearsal at baseline b03c146 created one database
    and then looked for another. `CREATE DATABASE <name>` is an UNQUOTED
    identifier, which PostgreSQL folds to lower case; the same name also
    travels inside RESTORE_TARGET_DATABASE_URL, where libpq/asyncpg send it
    verbatim. The old 'yyyyMMddTHHmmssZ' stamp carried an uppercase T and Z,
    so the two spellings named different databases and the restore failed
    with `database "..." does not exist` -- after the checksum had passed.
    """
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    generator = _ps_function_body(code, "New-MepRehearsalDatabaseName")
    assert "ToLowerInvariant()" in generator, (
        "the generated rehearsal database name must be lower case, so the name "
        "PostgreSQL folds an unquoted identifier to is the same string the "
        "connection URL asks for"
    )

    body = _ps_function_body(code, "Invoke-MepRestoreRehearsal")
    assert "-cnotmatch '^[a-z0-9_]+$'" in body, (
        "the rehearsal must fail closed on any name that would not survive "
        "identifier folding -- case-SENSITIVELY, since a case-insensitive test "
        "would accept the very name that breaks"
    )
    # The guard has to run before anything is created, not after.
    assert body.index("-cnotmatch '^[a-z0-9_]+$'") < body.index("CREATE DATABASE"), (
        "the name must be validated before a database is created with it"
    )


def test_l3_no_credential_url_is_placed_on_a_command_line():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    # The backup relies on the container's own DATABASE_URL; the restore
    # target travels by environment variable NAME, never by value.
    assert "--database-url" not in code, "the backup must not pass a credential URL in argv"
    assert "'-e', 'RESTORE_TARGET_DATABASE_URL'" in code, (
        "the restore target URL must be passed by environment name, so its value stays out of argv"
    )
    assert "--target-database-url" not in code, "the target URL must not appear in argv"


def test_l3_backup_failures_are_never_downgraded_to_warnings():
    stripped = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    body = _ps_function_body(stripped, "Invoke-MepBackup")
    for required in ("checksum verification FAILED", "Database backup FAILED", "has no manifest beside it"):
        assert required in body, f"missing fail-closed path: {required}"
    # Fix Round 2 moved artifact identification into its own function, so
    # the fail-closed set spans the pair rather than living in one body.
    resolver = _ps_function_body(stripped, "Resolve-MepProducedBackup")
    assert body.count("throw") + resolver.count("throw") >= 7, (
        "integrity failures must throw, not warn"
    )
    assert "return" in resolver and resolver.count("throw") >= 4, (
        "artifact identification must fail closed on every ambiguity"
    )


def test_l3_backup_root_is_gitignored_and_outside_the_postgres_volume():
    gitignore = (REPO_ROOT / ".gitignore").read_text()
    assert "deployment/local-staging/backups/" in gitignore, "local backups must never be committed"
    common = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "$Script:BackupRoot = Join-Path $Script:DeploymentRoot 'backups'" in common, (
        "the backup root must live on the host beside the deployment, not inside the PostgreSQL volume"
    )
    compose = (REPO_ROOT / "deployment" / "local-staging" / "compose.yml").read_text()
    assert "backups" not in compose, "the backup root must not be mounted into the long-running services"


def test_l3_backup_environment_label_is_not_production():
    """The container runs ENVIRONMENT=production only to keep
    validate_production_secrets() active. Labelling local backups
    'production' would be misleading provenance."""
    common = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert "$Script:BackupEnvironmentLabel = 'local-staging'" in common


def test_l3_restore_wrapper_has_no_live_overwrite_mode():
    code = _strip_comments_and_docstrings(_read("restore.ps1"))
    assert "RestoreLive" not in code, (
        "PR24D-L3 is rehearsal-only; a live-recovery mode is a separate Owner-approved change"
    )
    assert "Invoke-MepRestoreRehearsal" in code


def test_l3_restore_target_url_env_fallback_did_not_weaken_any_guard():
    """PR24D-L3 changed restore_postgres.py's --target-database-url from
    argparse-required to an environment fallback, so a credential-bearing
    URL need not sit in argv. The target stays mandatory and every guard
    still runs."""
    src = (REPO_ROOT / "backend" / "scripts" / "restore_postgres.py").read_text()
    assert 'os.environ.get("RESTORE_TARGET_DATABASE_URL")' in src
    assert "if not args.target_database_url:" in src, "the target must still be mandatory"
    for guard in (
        "guard_restore_target",
        "DatabaseIdentity.from_manifest",
        "target_database_is_empty",
        "force_non_empty_target",
        "sha256_checksum",
        "get_alembic_revision",
        "get_representative_row_counts",
    ):
        assert guard in src, f"guard {guard} must survive unchanged"
    # The docstring deliberately *mentions* this flag to say it does not
    # exist, so assert on actual argparse definitions rather than prose.
    assert 'add_argument("--allow-production-restore"' not in src
    assert 'add_argument("--skip-prod-check"' not in src


def test_l3_restore_addresses_the_exact_artifact_the_operator_selected():
    """PR #137 Fix Round 1 (P1). Only the backup root is bind-mounted at
    /mep-backups, so addressing the archive by BASENAME alone meant an
    externally-supplied archive could silently resolve to a different,
    same-named archive inside the backup root -- rehearsing an artifact
    the operator never selected and reporting PASS for it."""
    body = _ps_function_body(_lib("Backup.ps1"), "Invoke-MepRestoreRehearsal")
    # The container path is now a variable bound to the resolved artifact,
    # never the bare file name pasted into the mount root.
    assert "'--backup-file', $containerBackupPath" in body
    assert '"/mep-backups/$($archive.Name)"' in body, (
        "the in-root case is still addressed directly"
    )
    assert "Test-MepPathIsDirectlyInside" in body, (
        "the in-root case must be decided by containment, not assumed"
    )
    # External archives are copied into a collision-safe staging path
    # inside the mount, together with the manifest restore depends on.
    assert ".restore-staging-" in body
    assert "[Guid]::NewGuid()" in body, "the staging path must be collision-safe"
    assert '"/mep-backups/$stagingName/$($archive.Name)"' in body


def test_l3_restore_refuses_an_archive_with_no_manifest():
    body = _ps_function_body(_lib("Backup.ps1"), "Invoke-MepRestoreRehearsal")
    assert '$manifestSource = "$($archive.FullName).manifest.json"' in body
    assert "if (-not (Test-Path -LiteralPath $manifestSource))" in body, (
        "a missing manifest must be a stated refusal, not an incidental copy error"
    )
    # The refusal must precede any rehearsal database work.
    assert body.index("$manifestSource") < body.index("CREATE DATABASE")


def test_l3_restore_staging_directory_is_always_cleaned_up():
    body = _ps_function_body(_lib("Backup.ps1"), "Invoke-MepRestoreRehearsal")
    finally_block = body[body.index("finally"):]
    assert "Remove-Item -LiteralPath $stagingDirectory -Recurse -Force" in finally_block, (
        "staging copies must be removed even when the rehearsal fails"
    )
    # Scoped to the per-run directory only -- never the backup root.
    assert "Remove-Item -LiteralPath $backupRoot" not in body


def test_l3_path_containment_helper_compares_the_immediate_parent():
    body = _ps_function_body(_lib("Backup.ps1"), "Test-MepPathIsDirectlyInside")
    assert "GetFullPath" in body, "both sides must be normalised before comparison"
    assert "GetDirectoryName" in body, (
        "containment is direct membership, not any-ancestor prefix matching"
    )
    assert "StringComparison" in body, (
        "case sensitivity must be chosen per-platform, not left to the default"
    )


def test_l3_backup_binds_verification_to_the_artifact_this_run_produced():
    """PR #137 Fix Round 2 (P1). The wrapper used to re-scan the backup
    directory after PR24C succeeded and verify whichever filename sorted
    newest, which loses the identity of the artifact the current
    invocation created."""
    # Comments stripped: the code deliberately EXPLAINS that it does not
    # consult Get-MepLatestBackup, so prose would false-positive here.
    body = _ps_function_body(_strip_comments_and_docstrings(_lib("Backup.ps1")), "Invoke-MepBackup")
    assert "Resolve-MepProducedBackup" in body, (
        "the artifact must come from PR24C's own reported path"
    )
    assert "Get-MepLatestBackup" not in body, (
        "a just-completed backup must never be identified by directory rescan"
    )


def test_l3_produced_backup_resolver_fails_closed_on_every_ambiguity():
    body = _ps_function_body(_strip_comments_and_docstrings(_lib("Backup.ps1")), "Resolve-MepProducedBackup")
    # Identity comes from PR24C's own success line.
    assert r"\[backup\]\s+OK:" in body
    for guard in (
        "$distinct.Count -eq 0",       # no reported artifact
        "$distinct.Count -gt 1",       # ambiguous
        "StartsWith($prefix",           # outside the mount
        "Test-Path -LiteralPath $hostPath",  # mapped host file absent
    ):
        assert guard in body, f"missing fail-closed guard: {guard}"
    # Nested and traversing paths are rejected by shape, not sanitised.
    assert "$leaf -match '[\\\\/]'" in body
    assert "'..'" in body
    # It must never fall back to the directory scan.
    assert "Get-MepLatestBackup" not in body


def test_l3_produced_backup_filename_pattern_matches_pr24c_generator():
    """The wrapper only accepts PR24C's own filename form. Pin that
    pattern against what pg_backup_lib actually generates, so the two
    cannot drift apart silently."""
    import re
    import sys

    body = _ps_function_body(_strip_comments_and_docstrings(_lib("Backup.ps1")), "Resolve-MepProducedBackup")
    match = re.search(r"\$leaf -notmatch '(\^mep-postgres-[^']+)'", body)
    assert match, "the accepted filename pattern must be present and greppable"
    pattern = match.group(1)

    sys.path.insert(0, str(REPO_ROOT / "backend" / "scripts"))
    try:
        from pg_backup_lib import backup_filename, utc_now
    finally:
        sys.path.pop(0)

    # The real generator's output must be accepted...
    for environment in ("local-staging", "staging", "Local-Staging"):
        produced = backup_filename(environment, utc_now())
        assert re.match(pattern, produced), (
            f"the wrapper would reject PR24C's own filename {produced!r}"
        )
    # ...and shapes PR24C never emits must not be.
    for rejected in (
        "mep-postgres-local-staging-20260101T000000Z.dump",  # unstripped env
        "mep-postgres-localstaging-20260101T000000Z.dump.partial",
        "mep-postgres-localstaging-2026.dump",
        "evil.dump",
        "mep-postgres-localstaging-20260101T000000Z.dump.manifest.json",
    ):
        assert not re.match(pattern, rejected), f"{rejected!r} must not be accepted"


def test_l3_latest_backup_lookup_is_still_used_for_default_restore_selection():
    """Get-MepLatestBackup is not wrong globally -- it answers 'which
    existing backup is newest?', which is exactly what restore.ps1 needs
    when the operator did not name one."""
    restore_body = _ps_function_body(_strip_comments_and_docstrings(_lib("Backup.ps1")), "Invoke-MepRestoreRehearsal")
    assert "Get-MepLatestBackup" in restore_body
    assert "IsNullOrWhiteSpace($BackupFile)" in restore_body, (
        "it must apply only when no archive was supplied"
    )


def test_l3_update_gate_is_satisfied_by_its_own_backup_artifact():
    body = _ps_function_body(_strip_comments_and_docstrings(_lib("Operations.ps1")), "Invoke-MepUpdate")
    assert "$preUpdateBackup = Invoke-MepBackup -Reason 'pre-update'" in body, (
        "the update must capture the artifact its own backup produced"
    )
    assert "Get-MepLatestBackup" not in body, (
        "an update must never accept a pre-existing backup as its gate"
    )
    # Still ordered before any migration.
    assert body.index("Invoke-MepBackup") < body.index("Invoke-MepMigration")


def test_function_returns_used_with_count_are_array_wrapped():
    """Real Windows execution at baseline e819d7bc crashed the installer
    with "The property 'Count' cannot be found on this object".

    PowerShell unrolls a function's return value: an empty array arrives at
    the caller as $null and a single-element array as a bare scalar. Under
    `Set-StrictMode -Version Latest`, `.Count` on either throws. Wrapping
    the CALL SITE in @(...) is the only reliable guard -- wrapping inside
    the function does not survive the return.
    """
    call_sites = [
        (_lib("Operations.ps1"), "@(Invoke-PrerequisiteChecks -FrontendPort (Get-ConfiguredHttpPort))"),
        (_read("install.ps1"), "$candidates = @(Get-LikelyLanIPv4Addresses)"),
        (_read("install.ps1"), "$lanCandidates = @(Get-LikelyLanIPv4Addresses)"),
        (_read("start.ps1"), "$lanCandidates = @(Get-LikelyLanIPv4Addresses)"),
        (_read("status.ps1"), "$lanCandidates = @(Get-LikelyLanIPv4Addresses)"),
    ]
    for source, expected in call_sites:
        assert expected in source, f"unguarded call site, .Count would throw: {expected}"

    # And the unguarded forms must be gone.
    for name in ("install.ps1", "start.ps1", "status.ps1"):
        code = _strip_comments_and_docstrings(_read(name))
        assert not re.search(r"=\s*Get-LikelyLanIPv4Addresses\s*$", code, re.MULTILINE), (
            f"{name} still assigns the helper's return without @(...)"
        )
    ops = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    assert not re.search(r"=\s*Invoke-PrerequisiteChecks\s", ops), (
        "the prerequisite call site must stay @(...)-wrapped"
    )


def test_invoke_mep_command_always_returns_a_collection():
    """A command printing exactly one line would otherwise unroll to a
    [string], and `.Count` on a string throws under StrictMode. Guaranteeing
    an array in the single seam fixes the contract for every caller."""
    common = _strip_comments_and_docstrings(_lib("Common.ps1"))
    assert '$output = @(& $FilePath @Arguments 2>&1 | ForEach-Object { "$_" })' in common, (
        "Invoke-MepCommand must wrap its captured output in @(...)"
    )


def test_prerequisite_branch_is_actually_exercised_by_behavior_tests():
    """The defect survived 83 behavior tests because every one of them
    passed -SkipPrerequisites, so the prerequisite branch had never run.
    Pin that at least one test now drives it without that switch."""
    tests = (TESTS_ROOT / "Invoke-InstallerTests.ps1").read_text()
    idx = tests.find("prerequisite gate survives ZERO failures")
    assert idx != -1, "the zero-failure regression test must exist"
    # Its Invoke-MepInstall call must NOT opt out of the prerequisite gate.
    body = tests[idx:idx + 1800]
    call = body[body.find("Invoke-MepInstall"):]
    assert "-SkipPrerequisites" not in call[:400], (
        "the regression test must exercise the real prerequisite branch"
    )


def test_no_container_healthcheck_probes_localhost():
    """Real Windows execution at baseline e3250091: the frontend container's
    HEALTHCHECK ran `wget -qO- http://localhost/` and failed on every single
    probe (FailingStreak 15) while nginx was serving perfectly.

    The container's /etc/hosts maps `localhost` to BOTH 127.0.0.1 and ::1.
    frontend/nginx.conf declares only `listen 80` (IPv4), and nginx's
    10-listen-on-ipv6-by-default.sh entrypoint deliberately skips adding
    `listen [::]:80` whenever the config differs from the packaged default
    -- which ours does. BusyBox wget resolved ::1 first and did not fall
    back to IPv4, so the probe was refused forever.

    Because Start-MepApplication uses `docker compose up --wait`, that one
    unhealthy container aborted the whole install before the Administrator
    bootstrap ran. Probe the address the server actually binds.
    """
    probes = {
        "frontend/Dockerfile": (REPO_ROOT / "frontend" / "Dockerfile").read_text(),
        "backend/Dockerfile": (REPO_ROOT / "backend" / "Dockerfile").read_text(),
        "deployment/local-staging/compose.yml": COMPOSE_PATH.read_text(),
    }
    checked = 0
    for name, text in probes.items():
        for line in text.splitlines():
            stripped = line.strip()
            if stripped.startswith("#"):
                continue
            is_probe = stripped.startswith("CMD ") or stripped.startswith("test: [")
            # Only HTTP probes are in scope. `pg_isready` and `redis-cli
            # ping` reach their server without naming an address at all, so
            # there is nothing to get wrong there.
            if not is_probe or "http://" not in stripped:
                continue
            assert "http://localhost" not in stripped, (
                f"{name}: an HTTP health probe targets `localhost`, which may "
                f"resolve to ::1 and be refused. Use 127.0.0.1: {stripped}"
            )
            assert "http://127.0.0.1" in stripped, (
                f"{name}: an HTTP health probe must name the loopback address "
                f"explicitly: {stripped}"
            )
            checked += 1
    # Guards against the check silently covering nothing if the probe
    # syntax ever changes shape.
    assert checked >= 3, f"expected to inspect at least 3 HTTP health probes, saw {checked}"


def test_frontend_image_healthcheck_is_executed_in_ci():
    """A build-only frontend job cannot catch a broken HEALTHCHECK -- that is
    exactly how this defect reached a real hospital PC. CI must actually run
    the image and read its health status."""
    workflow = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text()
    assert "frontend-healthcheck-smoke-test:" in workflow, (
        "CI must run the frontend image and assert its container health"
    )
    assert "docker build -t mep-frontend:ci ./frontend" in workflow
    assert "{{.State.Health.Status}}" in workflow, (
        "the job must read the container's real health status, not just that it started"
    )


def test_start_application_failure_names_container_health_not_readiness():
    """The old message blamed `GET /api/v1/ready`, but on the real machine
    the backend answered /api/v1/ready with 200 on every probe while the
    FRONTEND was unhealthy -- so the message sent the operator to read
    backend logs that showed nothing wrong."""
    body = _ps_function_body(
        _strip_comments_and_docstrings(_lib("Operations.ps1")), "Start-MepApplication"
    )
    assert "did not report healthy" in body, "the failure must name container health"
    assert "ps --all" in body, "it must point the operator at the container health table"
    assert "GET /api/v1/ready" not in body, (
        "it must not claim the backend was unready when any service may be at fault"
    )


# ---------------------------------------------------------------------------
# Scheduled backup (PR24D). docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md
# records "RPO <= 1 hour: NOT PROVEN" because nothing backed up on a schedule.
# These are structural; the behaviour is covered by
# deployment/local-staging/tests/Invoke-InstallerTests.ps1, which asserts what
# the task is actually asked to run.
# ---------------------------------------------------------------------------


def test_schedule_entry_script_exists_and_requires_powershell_7():
    """A new script gets the version declaration the older ones still lack.

    Running these scripts under Windows PowerShell 5.1 turns docker compose's
    ordinary stderr progress line into a terminating error. That is survivable
    when an operator is watching; an unattended hourly task that fails every
    hour for the same reason is not.
    """
    path = DEPLOYMENT_ROOT / "schedule-backup.ps1"
    assert path.is_file(), "schedule-backup.ps1 is missing"
    assert "#Requires -Version 7.0" in path.read_text()


def test_schedule_only_ever_schedules_the_existing_backup_entry_script():
    code = _strip_comments_and_docstrings(_lib("Schedule.ps1"))
    assert "Join-Path $Script:DeploymentRoot 'backup.ps1'" in code, (
        "the task must run the existing backup entry script, resolved from the "
        "deployment root rather than hardcoded"
    )
    # No second backup or restore implementation hiding in here. Checked as
    # CALLS, not as words: the operator-facing messages in this module
    # legitimately talk about docker and about restore.
    for forbidden_call in ("Invoke-MepCommand", "Invoke-DockerCompose", "Invoke-MepBackup", "Invoke-MepRestoreRehearsal"):
        assert forbidden_call not in code, (
            f"Schedule.ps1 must not call {forbidden_call}; it only registers backup.ps1, "
            "which owns the lock, the engine and the retention"
        )
    assert "Unregister-ScheduledTask -TaskName $Script:BackupTaskName" in code, (
        "removal must be scoped to exactly this module's own task"
    )


def test_schedule_never_launches_windows_powershell_51():
    """Asserted at the resolver, not by grepping for the word.

    `Get-MepPwshPath` is the only thing that decides what the task executes,
    and its operator-facing error message legitimately names powershell.exe
    to explain why it is refused.
    """
    code = _strip_comments_and_docstrings(_lib("Schedule.ps1"))
    resolver = _ps_function_body(code, "Get-MepPwshPath")
    assert "-in @('pwsh', 'pwsh.exe')" in resolver, (
        "the resolver must accept only pwsh"
    )
    assert "Get-Command -Name 'pwsh'" in resolver, "the PATH lookup must ask for pwsh by name"

    register = _ps_function_body(code, "Register-MepBackupSchedule")
    assert "-Execute $pwshPath" in register, (
        "the task's executable must come from the pwsh resolver, never a literal path"
    )


def test_schedule_pwsh_path_avoids_store_windowsapps_build():
    """The Store/MSIX pwsh path is versioned and not launchable by Task
    Scheduler non-interactively (0x80070002); a persisted path must avoid it."""
    code = _strip_comments_and_docstrings(_lib("Schedule.ps1"))
    resolver = _ps_function_body(code, "Get-MepPwshPath")
    assert "PowerShell\\7\\pwsh.exe" in resolver, "prefer the stable MSI install path"
    assert resolver.index("PowerShell\\7\\pwsh.exe") < resolver.index("Get-Process"), (
        "the MSI path must be tried before the current process path"
    )
    assert "Test-MepStorePwshPath" in resolver
    assert "-All" in resolver
    assert "WindowsApps" in code
    action = _ps_function_body(code, "Get-MepStorePwshAction")
    assert "winget install --id Microsoft.PowerShell --source winget" in action
    assert "schedule-backup.ps1 -Install" in action
    status = _ps_function_body(code, "Show-MepBackupScheduleStatus")
    assert "Test-MepStorePwshPath" in status and "Test-Path" in status, (
        "status must warn when the registered action path is Store-based or missing"
    )


def test_retention_is_tiered_for_an_hourly_cadence():
    """A flat 30-day window keeps 720 archives once a backup runs hourly."""
    prune = (REPO_ROOT / "backend" / "scripts" / "prune_backups.py").read_text()
    assert "select_tiered_prune_candidates" in prune
    assert "--hourly-retention-hours" in prune
    assert "--daily-retention-days" in prune
    # The runbook's documented command must keep working.
    assert '"--retention-days"' in prune


def test_scheduled_run_prunes_as_well_as_backs_up():
    """Otherwise an hourly schedule grows the directory forever."""
    backup_lib = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    assert "prune_backups.py" in backup_lib


# --- Optional nsmart-keyer awareness (Governance D38, compose profile `nsmart`) ---


def test_stop_includes_the_nsmart_profile_and_still_never_uses_down():
    ops = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops, "Invoke-MepStop")
    assert "'--profile', $Script:NsmartProfile" in body
    assert "'stop'" in body
    assert "'down'" not in body and "'-v'" not in body
    assert "$Script:NsmartProfile = 'nsmart'" in ops
    assert "$Script:NsmartService = 'nsmart-keyer'" in ops


def test_update_stops_nsmart_before_backup_and_restarts_only_if_it_was_running():
    ops = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops, "Invoke-MepUpdate")
    stop = body.index("$nsmartWasRunning = Stop-MepNsmart")
    backup = body.index("Invoke-MepBackup -Reason 'pre-update'")
    app_stop = body.index("Stop-MepApplication")
    migrate = body.index("Invoke-MepMigration")
    assert stop < backup < app_stop < migrate
    start_app = body.index("Start-MepApplication", migrate)
    restart = body.index("if ($nsmartWasRunning) { Start-MepNsmart }")
    assert restart > start_app, "nsmart-keyer is restarted only after the app is back up"

    stop_fn = _ps_function_body(ops, "Stop-MepNsmart")
    assert "if (-not (Test-MepNsmartRunning)) { return $false }" in stop_fn
    assert "'--profile', $Script:NsmartProfile, 'stop', $Script:NsmartService" in stop_fn
    assert "return $true" in stop_fn

    start_fn = _ps_function_body(ops, "Start-MepNsmart")
    assert "'--profile', $Script:NsmartProfile, 'up', '-d', $Script:NsmartService" in start_fn
    assert "'--build'" not in start_fn, "update only restarts it; it never rebuilds the tool"
    assert "throw" not in start_fn, "a failed restart must not fail the main update"


def test_nsmart_scripts_never_delete_volumes_backups_or_env():
    for path, fns in (
        ("Operations.ps1", ("Stop-MepNsmart", "Start-MepNsmart")),
        ("Backup.ps1", ("Invoke-MepNsmartVolumeBackup",)),
    ):
        code = _strip_comments_and_docstrings(_lib(path))
        for fn in fns:
            body = _ps_function_body(code, fn)
            assert "Remove-Item" not in body
            assert "'down'" not in body and "'rm'" not in body
            assert "'prune'" not in body


def test_backup_archives_the_nsmart_volume_only_when_it_exists():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    top = _ps_function_body(code, "Invoke-MepBackup")
    assert "Invoke-MepNsmartVolumeBackup" in top
    assert top.index("Invoke-MepBackupRetention") < top.index("Invoke-MepNsmartVolumeBackup")

    body = _ps_function_body(code, "Invoke-MepNsmartVolumeBackup")
    assert "_nsmart_data" in body
    assert "'volume', 'inspect'" in body
    assert "if ($probe.ExitCode -ne 0) { return $null }" in body
    assert body.index("'volume', 'inspect'") < body.index("'tar'"), "the volume probe gates the archive"
    assert ":/nsmart-data:ro" in body, "the live volume is mounted read-only"
    assert "mep-nsmart-" in body and ".tar.gz" in body
    assert "checksum_sha256" in body and ".manifest.json" in body


def test_update_online_clears_app_version_env_in_finally():
    code = _strip_comments_and_docstrings(_read("update-online.ps1"))
    assert "$env:MEP_APP_VERSION = $Version" in code
    finally_block = code[code.rindex("finally {"):]
    assert "Remove-Item Env:\\MEP_APP_VERSION" in finally_block


def test_runbook_section_14_no_longer_asks_for_a_manual_nsmart_stop():
    runbook = (REPO_ROOT / "docs" / "runbooks" / "CES_BCM_INSTALL_TH.md").read_text(encoding="utf-8")
    section = runbook[runbook.index("## 14."):]
    assert "ก่อนอัปเดต/กู้คืนฐานข้อมูลของระบบ" not in section
    assert "ต้องหยุดเอง ดูข้อ 14.6" not in section
    assert "nsmart_data" in section and "update.ps1" in section


def test_nsmart_volume_backup_is_non_fatal_and_runs_after_db_retention():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    top = _ps_function_body(code, "Invoke-MepBackup")
    call = top.index("Invoke-MepNsmartVolumeBackup")
    assert top.index("Invoke-MepBackupRetention") < call < top.index("return $archive")
    before = top[:call]
    assert before.rstrip().endswith("try {"), "the nsmart backup call must sit directly in a try block"
    after = top[call:]
    assert "catch {" in after and "-ForegroundColor Yellow" in after
    assert "-Level 'WARN'" in after
    assert "throw" not in after


def test_nsmart_backup_container_has_no_fixed_name():
    code = _strip_comments_and_docstrings(_lib("Backup.ps1"))
    body = _ps_function_body(code, "Invoke-MepNsmartVolumeBackup")
    assert "'--name'" not in body, "a fixed container name would collide with a leftover container"


# ---------------------------------------------------------------------------
# Prebuilt images (CI -> GHCR) for updates
# ---------------------------------------------------------------------------

PREBUILT_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "prebuilt-images.yml"
RUNBOOK_TH = REPO_ROOT / "docs" / "runbooks" / "CES_BCM_INSTALL_TH.md"


def test_prebuilt_workflow_pushes_sha_tagged_images_with_least_privilege():
    wf = PREBUILT_WORKFLOW.read_text(encoding="utf-8")
    assert "claude/medical-equipment-pool-0c7fz0" in wf
    assert "pull_request" not in wf, "images are built only from pushes to the trusted branch"
    assert "packages: write" in wf
    assert "secrets.GITHUB_TOKEN" in wf and "secrets.GHCR" not in wf
    assert "${{ github.sha }}" in wf, "tag must be the full commit SHA"
    assert "APP_VERSION=${{ github.sha }}" in wf and "APP_BUILD_TIME=" in wf
    assert "type=gha" in wf
    assert "./backend" in wf and "./frontend" in wf
    assert "-${{ matrix.name }}" in wf  # medical-equipment-pool-backend / -frontend


def test_compose_gives_backend_and_frontend_fixed_local_image_names():
    compose = COMPOSE_PATH.read_text(encoding="utf-8")
    assert "image: mep-local-staging-backend:local" in compose
    assert "image: mep-local-staging-frontend:local" in compose


def test_update_tries_prebuilt_images_then_falls_back_without_failing():
    ops = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    pull_fn = _ps_function_body(ops, "Invoke-MepPrebuiltImagePull")
    assert "ghcr.io/manmenex/medical-equipment-pool-backend" in ops
    assert "ghcr.io/manmenex/medical-equipment-pool-frontend" in ops
    assert "'pull'" in pull_fn and "'tag'" in pull_fn
    assert "-AllowNonZeroExit" in pull_fn
    assert "catch" in pull_fn and "return $false" in pull_fn and "throw" not in pull_fn
    assert "[0-9a-f]{40}" in pull_fn, "only a full SHA may be pulled"
    build_fn = _ps_function_body(ops, "Invoke-MepBuildImages")
    assert "$AllowPrebuilt" in build_fn
    assert "'build', 'backend', 'frontend'" in build_fn, "local build fallback must remain"
    update_body = _ps_function_body(ops, "Invoke-MepUpdate")
    assert "Invoke-MepBuildImages -AllowPrebuilt" in update_body
    install_body = _ps_function_body(ops, "Invoke-MepInstall")
    assert "AllowPrebuilt" not in install_body, "install always builds locally"


def test_update_logs_phase_timings_and_keeps_gate_order():
    ops = _strip_comments_and_docstrings(_lib("Operations.ps1"))
    body = _ps_function_body(ops, "Invoke-MepUpdate")
    phases = ["'pull/build'", "'backup'", "'stop'", "'migrate'", "'start'"]
    indexes = [body.find(f"-Phase {p}") for p in phases]
    assert all(i != -1 for i in indexes), indexes
    assert indexes == sorted(indexes)
    order = [
        "Invoke-MepBuildImages", "Invoke-MepBackup", "Stop-MepApplication",
        "Start-MepPostgres", "Invoke-MepMigration", "Start-MepApplication",
    ]
    positions = [body.find(name) for name in order]
    assert all(p != -1 for p in positions) and positions == sorted(positions)


def test_runbook_documents_one_time_ghcr_login_without_secrets():
    text = RUNBOOK_TH.read_text(encoding="utf-8")
    assert "docker login ghcr.io" in text
    assert "read:packages" in text
    assert "ห้ามวาง token" in text
    assert "build บนเครื่อง" in text
    import re
    assert not re.search(r"gh[pousr]_[A-Za-z0-9]{20,}", text), "no token may appear in the runbook"
    assert "down -v" not in PREBUILT_WORKFLOW.read_text(encoding="utf-8")
