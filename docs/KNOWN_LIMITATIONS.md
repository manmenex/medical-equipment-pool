# Known Limitations

**Purpose:** Single home for current process/tooling limitations that affect how work gets reviewed or merged, and their workarounds
**Authority:** Operational fact-tracking, not policy. A workaround here does not change `docs/PROJECT_WORKFLOW.md` or the reviewer-agent prompt `docs/prompts/codex-pr-review.md`; it describes how to satisfy them given a current tooling constraint.
**Update trigger:** A limitation is discovered, its workaround changes, or it is resolved
**Maintainer:** Repository Owner

## No branch protection / required status checks enabled yet

**Symptom:** `.github/workflows/ci.yml` exists and fails closed (see `docs/DECISION_LOG.md`, "Infrastructure — GitHub Actions CI and AI review workflow"), but the base branch has no branch-protection rule requiring it to pass before merge.

**Impact:** A merge is not technically blocked by a red or pending check; the CI gate in `docs/PROJECT_WORKFLOW.md` (step 4) is currently enforced by process discipline, not repository configuration.

**Workaround:** The orchestrator re-verifies CI status on the exact head SHA immediately before merging, and merges with an expected-head-SHA guard (`docs/PROJECT_WORKFLOW.md`). Since 2026-12-13 the merge goes only through `scripts/safe-merge.sh <pr> <sha>`, which re-reads GitHub at merge time and refuses unless head equals the reviewed SHA, all 18 required check-runs are `success` and the PR is mergeable (`docs/PROJECT_WORKFLOW.md`, "Token budget").

**Resolution path:** A repository-settings change the Repository Owner performs directly — see `docs/REPOSITORY_STRATEGY.md`, "Branch protection and ruleset recommendation" ("requires applicable status checks once reliable CI exists... governance tasks do not mutate them"). Tracked as `docs/TECH_DEBT.md` TD-003 (partially resolved).

## Go-live initial pool import (Owner decision 2026-10-21, option "ข")

The initial import of the hospital pool list loads every Active item as `AVAILABLE_AT_POOL`, although about 312 of the 464 items are physically at wards. No opening-balance dispatch transactions are created (Owner accepted the risk; `docs/DECISION_LOG.md`, Governance 2026-10-21).

1. **Dispatch of an item that is actually out.** The system shows the item as available, so staff can dispatch it. The physical item is not at the pool, so staff must verify the item is in hand before dispatching.
2. **No receipt for a pre-system dispatch.** An item dispatched before go-live has no open transaction, so its return cannot be recorded as a receipt. No transaction is recorded; the item already shows as available, so staff simply return it to the shelf. The demo-only legacy sheet sync (merged, #188) runs alongside the app and may correct statuses.
3. **Asset Number is optional.** Most imported items have no Asset Number; the system shows "-". It is never filled in from Asset ID.
4. **No way yet to add an Asset Number to an existing item.** `EquipmentUpdate` lacks `asset_number`, so there is no API or UI for it. Follow-up work.

**Impact:** Pool counts and "available" lists are overstated until the ward-held items have come back.

**Resolution path:** Items 1 to 3 are operational (no code change planned); item 4 is a follow-up change.

## Offline operation (PR25E) limitations

Design and rationale: `docs/design/PR25D_OFFLINE_OPERATION_PLAN.md` (see 18.1); guides: `docs/runbooks/PR25E_OPERATOR_GUIDE_TH.md`, `docs/runbooks/PR25E_REVIEWER_GUIDE_TH.md`. Browser drills (E1, #179) are merged; manual drills on real devices are still pending as of 2026-11-28.

1. **Duplicate dispatch when the network drops mid-submit.** If a request commits on the server but the response is lost, the client keeps the row and re-sends the same `op_id`; this is idempotent. But if the operator, seeing "pending", re-enters the same dispatch as a new entry, it becomes a second operation. The server records it as a `conflict` (equipment no longer available) for review, and a local double-entry guard blocks the repeat on the same device. A repeat from another device is only caught by review.
2. **Shared device: another user's unsent dispatch cannot be received.** The offline receipt form offers only open dispatches from the reference snapshot plus the current user's own unsent dispatches. A dispatch that user A recorded on a shared device and has not sent is not offered to user B until it is sent or adopted (`docs/runbooks/PR25E_OPERATOR_GUIDE_TH.md` section 7). The equipment may meanwhile be physically returned with no receipt recordable on that device.
3. **Adoption (S5b).** (a) The "รายการค้างของผู้ใช้อื่น" panel is on `/sync-review` only; no badge elsewhere. (b) Only `pending`/`sending` rows can be adopted, not `conflict`, `rejected` or `held`. (c) The design 8.3 "Check other users' recent entries (48 h)" action is not built. (d) No offline-logout warning about unsynced items.
4. **Timeline scan cap.** The per-equipment timeline reads at most 2000 reviewable ledger rows (`MAX_SCAN_ROWS`); beyond that older rows are not shown.
5. **Clock offset via the `Date` header.** The client refines its clock offset from the `Date` response header. Browsers expose it to scripts only for same-origin responses (or when the server lists it in `Access-Control-Expose-Headers`); on a cross-origin deployment the offset updates from snapshot `server_time` only, which is less frequent.
6. **`auth_time` after deploy.** Adoption requires the JWT `auth_time` claim (password login within 15 minutes). Tokens issued before the release that added it have no `auth_time` and are treated as not fresh (fail closed): affected users log in again before adopting. Token refresh does not renew `auth_time`.
7. **Business time is resolution time.** Operations applied by a reviewer (Apply now, Apply sequence) count at the time of resolution, not the time of the event, in PR16 `business_date`/`shift` reporting; only `OP_TOO_OLD` items keep their stored time.
8. **No automatic resolution.** `SYNC_AUTO_SEQUENCE` is not implemented; every conflict needs a human (Owner decisions D7, D8). Collision statistics and CSV are the evidence for the post-pilot decision.
9. **Scope.** QR scanning and Item No / Asset Number search are online only; no offline admin, master data or reports; no sync while the app is closed (iOS does not allow it); unsynced data is protected only by the device screen lock; `transaction_no` is hidden offline and may be reissued after a restore.

**Impact:** Items 1 to 3 and 7 are handled by the review page; the rest are accepted for the pilot.

**Resolution path:** Follow-up slices after the pilot, to be scheduled in `docs/ROADMAP.md`.

## Login lockout is OFF by default (Owner decision 2026-11-01)

The per-account login lockout is disabled (`LOGIN_LOCKOUT_ENABLED=false`).
Failed logins are still counted and audited. **Go-live / PR25C checklist:
set `LOGIN_LOCKOUT_ENABLED=true` in the host `.env` (then run update/start)
before any external/internet access such as Cloudflare Tunnel.** See
`docs/DECISION_LOG.md`.

### Demo-period exception: Tailscale Funnel with lockout OFF (Owner decision 2026-11-24)

For the demo period only, the CES-BCM host is exposed through Tailscale Funnel
(public HTTPS URL, no identity gate in front of the app login; implemented in #191-#192), and the Owner
keeps `LOGIN_LOCKOUT_ENABLED=false`. Accepted risk: unlimited online password
guessing (failures are still counted and audited). Mitigations: admin
passwords of at least 12 characters (set by the admin; the application policy itself is now minimum 6 and rejects only very easy passwords, per the 2026-11-29 decision), and review of the audit log for failed
logins. This supersedes the checklist line above for the demo only; it still
applies before production go-live via Cloudflare. Administrators cannot view
passwords (one-way hashes, by design); an admin reset issues a one-time
temporary password instead. Production GO is not authorized. See
`docs/DECISION_LOG.md`.

## Related documents

| Concern | Document |
|---|---|
| Pipeline, roles, and merge rules | `docs/PROJECT_WORKFLOW.md` |
| Reviewer-agent prompt | `docs/prompts/codex-pr-review.md` |
| Where these limitations were discovered | `docs/DECISION_LOG.md` |
| Repository settings that cannot be changed through a governance PR | `docs/REPOSITORY_STRATEGY.md` |
| Open technical debt | `docs/TECH_DEBT.md` |
