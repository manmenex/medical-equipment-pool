# Project Workflow

**Purpose:** The requirement-to-merge pipeline, the AI agent team that runs it, and its non-negotiables
**Authority:** Authoritative for the pipeline, the agent roles, and the merge rules. Where `docs/PROJECT_PLAYBOOK.md`, `docs/prompts/`, or any older document still describes the earlier Claude -> Codex -> ChatGPT -> Owner pipeline, this document supersedes it (Owner decision, 2026-10-13; see `docs/DECISION_LOG.md`).
**Update trigger:** Change to the pipeline, the agent team, or a non-negotiable
**Maintainer:** Repository Owner

## Why it changed

The earlier pipeline routed every PR through Codex, ChatGPT, and the Owner
before merge, and required a separate Governance PR for any process change.
The Owner had become the gateway for every step, and backend CI alone took
24-29 minutes per push. Codex and ChatGPT are no longer part of this project.
The Owner now sets direction and decides what happens next; the agent team
below carries a PR from requirement to merge and reports what it did.

## The pipeline

```text
Owner request
  -> Orchestrator (Claude) plans and splits the work
  -> Implementer agents build on separate branches, one PR each
  -> GitHub Actions CI (must be fully green)
  -> Reviewer agent reviews the exact green head SHA
  -> Squash merge (by the orchestrator, against that SHA)
  -> Report to the Owner
```

1. **Owner request.** The Owner states what they want. The orchestrator
   asks only when a decision is genuinely the Owner's (business rules,
   scope trade-offs); otherwise it chooses and states the choice.
2. **Plan.** The orchestrator checks the request against
   `docs/BUSINESS_RULES.md`, `docs/ARCHITECTURE_GUARDRAILS.md`,
   `knowledge/adr/`, and `docs/ROADMAP.md`, and splits it into PR-sized
   tasks.
3. **Implement.** Implementer agents work in parallel, each in its own git
   worktree and branch, each producing one PR. Two agents never edit the
   same files at the same time.
4. **CI.** Every check in `.github/workflows/ci.yml` must be green on the
   exact head SHA. A red check goes straight back to the implementer, not
   to review.
   The required set is unchanged at 18 check-runs: backend non-PostgreSQL
   shards 0-4 of 5 plus their gate ("Backend tests (non-PostgreSQL)"),
   PostgreSQL shards 0-2 of 3 plus their gate, Alembic migration validation,
   backend Docker smoke test, frontend build, Playwright drills, frontend
   image healthcheck, dependency lock drift, `git diff --check`, and
   PowerShell validation. The rule is "all required checks green on the head
   SHA"; if the set ever changes, this paragraph changes in the same PR. Each
   non-PostgreSQL shard runs `pytest -n 4` (pytest-xdist, test-only) over its
   disjoint slice; the shard gates still prove every test ran exactly once.
   PostgreSQL shards stay serial because they share one scratch database.
   A new push to a PR cancels that PR's superseded CI run.
5. **Review.** (S-lane PRs: orchestrator self-review, see Token budget.) The reviewer agent reviews the green head SHA against
   `docs/DEFINITION_OF_DONE.md`: correctness, security, database and
   transaction safety, test quality, and conformance to the business rules
   and guardrails. A process or governance change is reviewed in the same
   PR as the work it serves; no separate Governance PR is needed.
6. **Merge.** Ask the Owner before every release (Owner 2026-12-22): a merge
   publishes a version that the department host downloads. Finished work waits
   in open PRs and is released together at the time the Owner names; urgent
   fixes are asked about too. Then the orchestrator squash-merges against the
   reviewed head SHA, re-verified immediately beforehand.
7. **Report.** The Owner is told, for every merged PR: what changed, the
   test and CI results, and anything still unproven or risky. The Owner
   decides what to do next.

## Improvement cycle (Owner 2026-12-25)

For performance and reliability problems whose cause is not proven:

1. **Baseline.** Measure first, and write down the numbers and the period.
2. **Stop criterion.** Agree with the Owner what "good enough" means before
   changing anything.
3. **One change.** Change only the most likely cause; keep everything else as is.
4. **Measure again** over the same hours of a comparable day. First check that
   the change is really in place. Compare count, total time and longest case.
5. **Keep or revert,** and record the result in `knowledge/BUG_LESSONS.md`,
   also when the guess was wrong.
6. Criterion met: report to the Owner. Not met: back to step 1.

Unattended agents that find and fix bugs by themselves are not used: the system
is in daily hospital use, and the Owner approves each release.

## The agent team

| Agent | Model | At most | Does | Does not |
|---|---|---|---|---|
| Orchestrator | Claude (the session the Owner talks to) | 1 | Plans, assigns, merges, reports | Skip CI; merge its own code without review (S-lane: self-review of the diff only; CI still required) |
| Implementer | Sonnet, low effort | 5 at once (Owner 2026-11-29; split by files so no two touch the same file) | Code and tests for one PR in its own worktree | Merge; review its own PR; touch another agent's files |
| Reviewer | Opus, low effort | 1 per PR, started fresh (see Token budget) | Reviews green M/L PRs from the diff; approves or returns findings | Write the fix it asks for; review a red or pending head |
| Helper | Haiku, low effort | 5 at once | Read-only and mechanical work: searching code, summarising CI logs, checking links and wording | Write application code or tests that merge without the reviewer |

The Repository Owner sets direction, makes business decisions, and alone
authorizes Production deployment. (D45, 2026-12-08: the Owner delegates the GO for a version to admin accounts through the in-app "อัพเดทระบบ" button; the orchestrator tells the Owner in chat when a merged version is ready to update.)

## Token budget (Owner 2026-12-13: same speed, about half the tokens)

Every PR is sized into one of three lanes. The orchestrator picks the lane
and states it in the PR body.

| Lane | When | Who writes | Who reviews |
|---|---|---|---|
| S (small) | Docs, messages, one-file UI tweaks, test fixes, config; about 50 changed lines or fewer, no migration, no auth/HN/export/host-script logic | Orchestrator directly, no implementer agent | Orchestrator self-review of the diff; CI is the gate |
| M (medium) | Ordinary features and fixes | One implementer agent | A fresh reviewer agent per PR |
| L (risky) | Migrations, auth/roles, HN, export API, host/update scripts, security | One implementer agent | A fresh reviewer agent per PR, thorough |

Rules that save tokens without slowing work:

- **No long-lived agents.** Start each reviewer fresh per PR and give it the
  PR number, head SHA and a 3–5 line brief; it reads the diff, not the
  history. Resuming one agent across many PRs makes every call re-read its
  whole growing context. An implementer is resumed only for fix rounds on
  its own PR.
- **Diff-only review.** The reviewer reads the PR diff and only the files
  the diff touches, replies `APPROVE <sha>` or a numbered must-fix list in
  at most 15 lines, and omits praise and restatements.
- **Tight implementer briefs.** Name the files, the acceptance criteria and
  the tests to run; the implementer runs targeted tests only (CI runs the
  full suite) and reports the head SHA plus at most 10 lines.
- **Batch small items.** Related S-lane items from one Owner message go in
  one PR.
- **One CI watcher per head,** in the background, printing one summary line
  when done; never poll in the foreground.
- **Merge only on the watcher's all-green line.** A watcher output with any
  non-success line blocks the merge (2026-12-08: #374 merged with one red
  check).
- **Short Owner reports:** what merged, the update command, what to check.

No repeat mistakes (Owner 2026-12-13). Each past orchestrator error has a
mechanical guard, not a promise:

- **Merged with a red check (#374)** → merge only through
  `scripts/safe-merge.sh <pr> <sha>`. It re-reads GitHub at merge time
  and refuses unless head == reviewed SHA, all 18 runs exist and are all
  `success`, and the PR is `clean`. Never call the merge API directly.
- **Test or script written but never run (#372 duplicate parameter, #374
  quoting)** → code that cannot run locally (PowerShell here) is S-lane
  never; it is M/L, and its CI job must be green before review is asked.
  Run every test you add at least once locally when the toolchain exists.
- **Host-run script failed on first real use (#372 `-Yes`)** → any script a
  scheduler runs must be exercised non-interactively end to end (CI or a
  harness that invokes it the way the scheduler does) before merge.
- **Wrong meaning of a date or shift (#369)** → every date/shift selector
  change carries a test with events just before and after 08:00/20:00.
- **Before writing any fix,** search `knowledge/BUG_LESSONS.md` for the
  area and follow its "Prevent" lines; every bug-fix PR adds an entry.

## Non-negotiables

- **CI is the hard gate.** Implementer and reviewer are models from the
  same family and can share blind spots; the test suite is the check that
  does not. Nothing merges unless every CI check is green on the exact head
  SHA. The reviewer never approves a red or pending head. For S-lane PRs
  CI is the only independent check.
- **Loop limit.** If one problem has taken 5 fix rounds, stop that
  approach: write down what was tried and why it failed, then change
  approach. If the new approach also fails after 5 rounds, stop and report
  to the Owner instead of continuing.
- **New commits invalidate review.** A commit pushed after review needs a
  new review of the new head SHA before merge (S-lane: a fresh self-review
  plus green CI on the new head).
- **Squash merge with an expected-head-SHA guard.**
- **Production deployment is the Owner's decision.** Merging to the base
  branch is not a deployment; nothing in this pipeline deploys to
  Production or marks it GO.
- **Domain guardrails are unchanged.** The rules in `AGENTS.md`,
  `docs/BUSINESS_RULES.md`, and `docs/ARCHITECTURE_GUARDRAILS.md` still
  bind every agent. An agent does not change them unless the Owner asks.
- **Report honestly.** Every report states what was verified and what was
  not, including evidence class (for example, that a local rehearsal is not
  Managed-Staging evidence).

## Knowledge Update Policy

Before merge, every PR must assess whether it needs updates to any of:

- `knowledge/PROJECT_MEMORY.md`
- `knowledge/CONTEXT.md`
- `knowledge/CHANGE_HISTORY.md`
- `docs/DECISION_LOG.md`
- `docs/ROADMAP.md`
- `docs/BUSINESS_RULES.md`
- `docs/ARCHITECTURE_GUARDRAILS.md`

Only update the files a PR actually affects. The reviewer re-checks this
assessment.

## Related documents

| Concern | Document |
|---|---|
| Review checklist | `docs/DEFINITION_OF_DONE.md` |
| Review format and severity definitions | `docs/prompts/codex-pr-review.md` (used by the reviewer agent) |
| Git/branch/merge/release policy | `docs/REPOSITORY_STRATEGY.md` |
| Known process limitations | `docs/KNOWN_LIMITATIONS.md` |

## How to record a rule change

When the Owner changes or adds a business rule, a guardrail, or a data
format, record it in this order. Domain guardrail, business-rule and Roadmap
boundary changes need their own Governance PR (`AGENTS.md`); this checklist
is the content of that PR.

1. Add a new `docs/DECISION_LOG.md` entry (append-only, next free Dx, date,
   decision, what it amends, source, status). Never edit an older entry.
2. Update the "Current rules at a glance" list at the top of
   `docs/BUSINESS_RULES.md` (and the affected detailed section).
3. Add a "⚠ Amended by Dx: ..." line at the top of each older section the
   decision partly supersedes; keep the old text as history.
4. If the rule is a guardrail, update the compact line in `AGENTS.md` and the
   matching bullet in `docs/ARCHITECTURE_GUARDRAILS.md`.
5. Update `knowledge/PROJECT_MEMORY.md` (and `knowledge/CONTEXT.md` if the
   current work or baseline changed) so the fast orientation matches.
6. Update `docs/ROADMAP.md` if scope, order or status changed.
