# Expansion: PM/CAL Module — PR Plan (Draft)

> Approved direction (D49–D60, 2026-12-14); implementation starts after
> this governance change is merged. Reference implementation: the Owner's NsmartPMCAL tool
> (Apps Script `Code.gs` + `Index.html`, Python service exe).

## PR 0 — Governance (docs only)

Adopt D49–D60 into `docs/DECISION_LOG.md`, `AGENTS.md`,
`docs/BUSINESS_RULES.md`, `docs/ARCHITECTURE_GUARDRAILS.md`,
`docs/ROADMAP.md`.
**Done when:** guardrails no longer forbid PM/CAL/Repair/Recall or the
connector; Pool rules otherwise unchanged.

## PR 1 — Hospital-wide equipment register

- Table for N Smart devices keyed by BCM Code; link Pool devices by BCM Code.
- Worker-scoped API key + upsert endpoint.
- **Tests:** upsert idempotent; Pool device links; demo/loan never linked;
  non-worker key rejected.
- **Status (2026-12-14, on branch):** done. Also: `nsmart_sync` checkbox in
  Settings > export keys; "ไม่พบใน N Smart" flag (`missing_since`) set by
  `full-sync-complete`, cleared on re-send, never deleted.

## PR 2 — Connector worker skeleton + PM/CAL read sync

- Worker process: N Smart login (central account from host secrets),
  scheduled sync (default Mon–Sat 08:00–18:00 hourly), pushes PM, CAL,
  attachment flags, close-form options; heartbeat; last-sync status.
- **Tests:** API side with recorded fixtures (no live N Smart in CI); failed
  sync keeps previous data and shows the error.
- **Status (2026-12-14, on branch):** API side and worker (`backend/app/connector`,
  `python -m app.connector --once|--loop`, off unless
  `NSMART_CONNECTOR_ENABLED=true`) done and tested with a fake N Smart.
  N Smart login + PM/CAL list parsing ported from the NsmartPMCAL source
  (`app/connector/nsmart_http.py`, `nsmart_pages.py`, `html_source.py`;
  read-only GET guard kept; TLS verified by default, `NSMART_VERIFY_TLS`).
  `has_attachment` = N Smart Document filter ("any file"); the legacy
  per-job document-page check is not ported. Hospital-wide register reader
  ported from NsmartRepair (`asset_mast_list_new.php`; rows without ID CODE
  skipped; a short read never marks devices missing). First real run on CES-BCM
  (2026-12-15) read the register (48 pages), PM (57) and CAL (30) pages;
  the push waits only on an `nsmart_sync` key. Compose profile
  `nsmart-connector` (off by default); update.ps1 stops it before the
  backup and starts it again only if it was running. The prune is limited
  to the plan year read, and a kind with zero lines is never pruned.

## PR 3 — PM/CAL screens

- Overview, calendar, by department, checklist; filters; export
  Excel/CSV; Thai/English; attachment link to N Smart; open repairs per device.
- **Tests:** API filters/paging; export never contains HN; frontend tests for
  each view.
- **Status (PR 3a, 2026-12-19):** read API `GET /pmcal/jobs` (filters kind,
  derived state done/overdue/due, year, department, plan date range, search;
  paging), `GET /pmcal/summary`, `GET /pmcal/jobs/export` (CSV, Excel-ready
  BOM, formula guard); page `/pmcal` (summary per kind, filters, table/cards,
  link to the Pool device with the same BCM Code), entry card on Reports.
  **PR 3b (2026-12-19):** views รายการ / ปฏิทิน (per plan day and kind, a day
  click filters the list) / ตามหน่วยงาน (counts per department, a click filters
  the list), all over the same filters; `GET /pmcal/calendar?month=YYYY-MM`,
  `GET /pmcal/by-department`; Excel export (`format=xlsx`, every cell text,
  never a formula).
  **Still left:** checklist, English labels, direct link to the N Smart job
  page (needs N Smart's job id, not yet mirrored), open repairs per device
  (needs Repair).

## PR 4 — Reschedule

- Fixed reasons (ช่าง/Vendor เลื่อน, BME เลื่อน, แผนกเลื่อน, PO ไม่ออก,
  หาเครื่องไม่เจอ/ส่งซ่อม, อื่นๆ — "อื่นๆ" needs a note), optional time,
  full history, cancel.
- **Tests:** validation; latest-wins; history count; cancel.
- **Status (PR 4, 2026-12-19):** table `pmcal_reschedules` (migration 0060,
  keyed by the mirror's `job_key` so history survives a re-sync, no FKs);
  `GET/POST /pmcal/jobs/{id}/reschedules`, `POST /pmcal/reschedules/{id}/cancel`
  (add/cancel: administrator and equipment_pool_staff; read: every role).
  Latest non-cancelled row wins; rows are cancelled, never deleted; cancel is
  a conditional update (409 if already cancelled). The list shows the current
  reschedule and history count; a dialog on each row adds, lists and cancels.
  Nothing is sent to N Smart, and the N Smart plan date is unchanged.
  **Owner 2026-12-21:** the derived state (overdue/due) and "this month"
  count from the latest non-cancelled reschedule date when there is one,
  else from the N Smart plan date. The calendar still groups by plan date.

## PR 5 — N Smart command queue: close / bulk close

- Queue model + API + UI; shadow/live switch (admin); duplicate guard;
  cancel while pending; worker executes and re-reads to confirm.
- **Tests:** state machine; duplicate/skip reasons in bulk; ≤ 60 limit;
  shadow never sends; `uncertain` not retried.

## PR 6 — Attach file through the queue

- Upload photo/doc (≤ 15 MB each) to temp storage → worker attaches →
  file deleted.
- **Tests:** size/type limits; deletion after done and after cancel.

## PR 7 — Battery due dates

- Use the battery data the legacy NsmartRepair tool already produces today
  (`battery_effective.json`: master list + closed battery-replacement
  repairs, with its manual Y/N decisions). **NsmartRepair itself uploads
  the file to this system's API** after each of its syncs, with its own
  scoped key (`battery_upload`); no waiting for the Repair module
  (Owner 2026-12-14). Requires a small change in the legacy NsmartRepair
  tool (outside this repo).
- When the Repair module replaces NsmartRepair, the derivation (repair date
  from result text, else close date; checks do not count; manual Y/N for
  unclear jobs) moves into this system.
- **Tests:** upload rejected without the `battery_upload` key / bad JSON; import upsert by BCM Code; due/overdue display; stale-data notice when the legacy file is old.

## PR 8 — Pool dispatch warning

- Badge on dispatch for open repair / overdue PM/CAL; dispatch still allowed.
- **Tests:** warning shown/not shown; dispatch succeeds either way; Pool
  perf suite green.

## Cut-over

Run alongside the legacy PM/CAL web app; Owner switches when satisfied;
then stop the legacy service's queue writes so only one writer exists.

## Not in this phase

E-Cert (D60) · Repair module · Recall module.
