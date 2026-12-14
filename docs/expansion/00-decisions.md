# Expansion: PM/CAL, Repair, Recall — Draft Decisions

> **Status: DRAFT — awaiting Owner approval.** Nothing in this folder changes
> any current guardrail. `AGENTS.md`, `docs/BUSINESS_RULES.md`,
> `docs/ARCHITECTURE_GUARDRAILS.md` and `docs/ROADMAP.md` stay authoritative
> until a Governance PR adopts these decisions (proposed IDs D49–D60, after
> the latest logged D48).

Source: Owner discussion, 2026-12-14 (planning session, no code written).

## Why

The Equipment Pool MVP is stable. The Owner already runs three standalone
tools (Python service exe + Google Apps Script web app) for PM/CAL, Repair
and Recall, all reading N Smart. N Smart can no longer be developed, and
moving ~5,000 devices with their attachments to N Smart Plus is impractical.
The goal is to bring these workflows into this system as modules that share
one login, one layout/settings, one database and one host with the Pool,
while N Smart stays the system of record.

## Proposed decisions

| ID | Decision | Replaces / narrows |
|---|---|---|
| D49 | Repository: extend **this** repo as a modular system (Pool, PM/CAL, Repair, Recall). No separate repo. | — |
| D50 | PM/calibration, repair and recall workflows are **in scope** as modules. | Lifts "no PM/calibration/recall workflow" |
| D51 | **N Smart remains the system of record** (equipment register, repair/PM/CAL work orders, attachments). This system reads it on a schedule and shows, tracks and acts on it. | — |
| D52 | This system may **read from and write to N Smart only through a connector worker** — a separate process, never the web request path. Writes (open job, close job, bulk close, attach file) go through an audited command queue with `shadow` / `live` modes. The core app never calls N Smart directly. | Replaces "never writes to, calls, or depends on a MEMS (N Smart)" |
| D53 | The connector uses **one central N Smart account**. Who did the work is the technician chosen in the N Smart form; who issued the command is the signed-in user, recorded in our audit. Credentials live only in host config/secrets, never in the repo. | — |
| D54 | **Attachments stay in N Smart.** This system stores no attachment permanently; it shows links. A file uploaded for "attach to N Smart" is held only until the worker has sent it, then deleted (name kept for history). | — |
| D55 | The equipment register covers **every device in the hospital**, synced from N Smart, keyed by **BCM Code**. Demo/loan devices (D14/D27) exist in the Pool only and are never matched to N Smart. | Widens the Pool-only register |
| D56 | The **four Pool equipment states are unchanged** and apply only to Pool devices. Repair / PM / CAL status is separate data. At Pool dispatch, a device with an open repair or an overdue PM/CAL shows a **warning only; dispatch is not blocked**. | — |
| D57 | Users: Pool staff, technicians, BME engineers and heads, all on the **same accounts** as today. Every user may use and edit every module, including live writes to N Smart. Ward staff remain non-users. | Widens user groups; keeps "ward staff are not users" |
| D58 | The **Recall worker runs on a Windows machine** (ECRI via Edge login, openFDA, Microsoft Word) and produces **.docx** reports so the Owner can edit them. It talks to the core app through the API, like the N Smart connector. | — |
| D59 | Rollout per module in order **PM/CAL → Repair → Recall**; each legacy Apps Script tool keeps running until its module replaces it. No fixed deadline. Recall is redesigned, not ported. | — |
| D60 | **E-Cert is deferred** (needs outside connections; not in use now). Not built in PM/CAL phase 1. | — |

## Unchanged

- HN rules (D15, D29) and every Pool guardrail not named above.
- Ward staff are not application users.
- No cleaning state; receipt is one atomic operation.

## Open (decide when the module is reached)

- Repair: exact job-open/close fields and the technician list source.
- Recall: full redesign (ECRI session loss, openFDA lag, matching errors were all problems in the legacy tool).
- E-Cert: scope and outside connection approach (D60).
