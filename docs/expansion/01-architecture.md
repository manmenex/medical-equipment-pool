# Expansion: Architecture (Draft)

> Approved direction (D49–D60, 2026-12-14). Plan, not yet built.

## Shape

```
                 ┌──────────────── Department host ────────────────┐
 Browser ──────► │ Core app (FastAPI + React)                      │
 (staff)         │  modules: Pool | PM/CAL | Repair | Recall       │
                 │  one DB, one login, one layout/settings         │
                 │        ▲  internal API (scoped key)             │
                 │        │                                        │
                 │  N Smart connector worker (separate process) ───┼──► N Smart (HTTPS, central account)
                 └────────┼────────────────────────────────────────┘
                          │ same API
                 Windows (CES-BCM host or another): Recall worker ──► openFDA, ECRI (Edge), Word (.docx)
```

- **Core app never calls N Smart or any outside site.** Workers pull work and
  push results over the API, following the existing `keying_report`
  pattern (D34/D35/D42).
- A slow or down N Smart / ECRI can only delay sync; Pool pages are never
  on that path.

## Data

| Area | Owner | Notes |
|---|---|---|
| Equipment register (hospital-wide) | N Smart → synced | key = BCM Code; Pool devices link to it; demo/loan devices Pool-only |
| PM / CAL work orders | N Smart → synced | read-only mirror + last-sync time |
| Repair work orders | N Smart → synced | open jobs shown on PM/CAL and Pool |
| Attachment presence | N Smart → synced | flag + link only, no file stored |
| Reschedules | **this system** | history rows, latest wins, cancel allowed |
| Battery due / change dates | legacy NsmartRepair → uploaded | NsmartRepair posts `battery_effective.json` to the API (scoped key); derivation moves here with the Repair module |
| N Smart command queue | **this system** | audited, see below |
| Close-form dropdown options | N Smart → synced | refreshed each sync |

Synced tables are replaced/upserted only by the worker; users never edit
them directly.

## Command queue (writes to N Smart)

- Actions: `open`, `close`, `bulk_close` (≤ 60 jobs), `attach`.
- States: `pending → running → done | failed | uncertain | cancelled`.
  `uncertain` = sent but not confirmed; never retried automatically.
- Mode switch `shadow` (prepare, do not send) / `live`, set in admin settings.
- Duplicate guard: one pending/running close per work order.
- Cancel only while `pending`.
- Audit: who queued, when, payload, result, worker host. Every user may queue.
- Attach: file held in temp storage until `done`/`cancelled`, then deleted
  (≤ 15 MB per file, photo + document).
- Worker heartbeat shown in settings.

## Modules and UI

- One app shell; module switcher in the existing layout; settings page
  extended per module.
- Bilingual + light/dark already exist — reuse.
- Pool dispatch screen gets a **warning badge** (open repair / overdue
  PM/CAL); no change to Pool states or flows.

## Performance guardrails

- Module tables and queries are separate from Pool transaction tables.
- Sync writes run in the worker's batches, not in user requests.
- Pool response-time checks (existing perf suite) must stay green on every
  expansion PR.
