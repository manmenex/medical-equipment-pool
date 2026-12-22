# Decision Log

**Purpose:** Concise, evidenced record of major decisions made from Roadmap PR5 through the CI/AI-review-workflow infrastructure PR, with rationale
**Authority:** Historical navigation; the source cited by each entry controls current policy. Continues `docs/PROJECT_MEMORY.md`, which covers Roadmap PR1 through Governance Pack v1.0 (the period immediately before this log begins).
**Update trigger:** Major decision made during a Roadmap or infrastructure PR's implementation or its review-fix rounds
**Maintainer:** Documentation/Governance Engineer

## 2026-07-28 — Documentation audit and post-PR18 Roadmap alignment

- **Decision:** Keep existing Roadmap PR1–PR15 numbering, use PR16–PR18 for
  reporting/shift/output, PR19–PR22 for legacy import and reconciliation, PR23
  for cutover readiness, and PR24 for Go-live/deployment.
- **Reason:** This preserves repository Roadmap numbering while honoring the
  required order that legacy migration and reconciliation precede Go-live.
  GitHub PR numbers remain a separate sequence.
- **Reporting contract:** Actual transaction timestamp, `business_date`, and
  `shift` are distinct. Shift is operational/reporting metadata; there are no
  separate Day/Night tables and shift is not an equipment lifecycle state.
- **Migration contract:** Version 1 imports Equipment Master plus only the
  AppSheet equipment receive-data and equipment issue-data history sheets.
  Equipment Verify Checklist history is excluded. Existing hospital QR codes
  are preserved. PR20 owns BCM, Item Number, equipment attributes, existing
  hospital QR linkage, equipment duplicate detection, and equipment-record
  validation. PR21 owns Receive/Issue history, legacy BME-name preservation
  and user mapping, Ward normalization and mapping, transaction-row duplicate
  detection, and transaction source references. PR22 owns cross-import
  validation, reconciliation, source traceability verification, duplicate
  review, and unified legacy/new history validation.
- **Source:** `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `docs/DOCUMENTATION_AUDIT.md`.
- **Status:** Approved documentation alignment; implementation not started.

## 2026-07-31 — Roadmap PR18A printing/export architecture design

- **Decision:** Approve `docs/design/PR18_PRINTING_EXPORT_PLAN.md` as the
  architecture design for Roadmap PR18's output layer. PR18 keeps the existing
  PR17 report semantics as the source of truth and adds output adapters around
  them: browser print, backend PDF export, and Excel `.xlsx` export. The design
  establishes an internal output-neutral `ReportDocument` model, a dedicated
  print-data API shape, backend-owned dataset construction, format-specific
  adapters, and explicit security/resource-limit review requirements for bulk
  output.
- **Open decisions:** PR18A does **not** resolve the Owner Decisions listed in
  the design: export extent, branding configuration ownership, and maximum
  synchronous output size. Any implementation behavior depending on those
  decisions must wait until they are resolved and recorded.
- **Scope boundary:** GitHub PR #71 is documentation-only. It does not implement
  browser print, PDF generation, Excel generation, routes, DTOs, dependencies,
  migrations, API behavior, frontend UI, or business-rule changes.
- **Review chronology:** PR #71 was reviewed in multiple Codex rounds. The
  final reviewed head `cdb7672588fa7e76fadcab3669148dbd75786fa8` resolved the
  original design blockers (browser-print data contract, bulk-export security
  treatment, PDF dependency/deployment criteria) and the later scope/metadata
  blockers (PR71-H3/H4). GitHub PR #71 was squash-merged as
  `6ba2c666a11043d03669abdb65f966061dd02cfa`.
- **Consequences:** Roadmap PR18A design is complete and merged. Roadmap PR18
  runtime implementation is **not** complete and has not begun in this entry.
  PR18B — the shared backend dataset and document model slice — is the next
  implementation step.

## 2026-07-31 — Roadmap PR18A Owner Decisions #1 and #3 (Export Extent and Row Limit)

- **Decision:** The Repository Owner confirms, before PR18B implementation began:
  - **Owner Decision #1 — Export extent:** Interpretation **A** — export/print
    output covers all rows matching the active report filters, bounded by a
    synchronous row limit, never only the currently visible cursor page.
  - **Owner Decision #3 — Maximum synchronous output size:** `5,000` rows,
    shared across every output format PR18B's own dataset-retrieval/print-data
    path serves. This is the evidenced, approved value — not the legacy
    exporter's 50,000-row cap, which the design (§8) explicitly names as
    precedent only, not pre-approval. It is scaled instead to this system's
    confirmed real-world operating scale (`docs/KNOWN_LIMITATIONS.md`: "low
    hundreds of devices, thousands of transactions per year"). A future
    format-specific slice (PR18D PDF, PR18E Excel) may adopt a stricter,
    rendering-cost-driven limit of its own; this value is not upgraded to a
    universal ceiling for those slices by this decision.
- **Owner Decision #2 — Branding configuration ownership:** Remains **unresolved** by this
  entry — it is out of scope for PR18B (branding is not part of PR18B's
  metadata surface) and is deferred to whichever future slice first needs it.
- **Context:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §23 flagged all three
  Owner Decisions as blocking before any behavior depending on them could be
  implemented (§22 "PR18B... Dependencies: Owner Decisions #1-#3 resolved
  before behavior depending on them merges"). Decisions #1 and #3 directly
  gate PR18B's own full-result dataset builder and row-limit behavior;
  Decision #2 does not.
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §8/§18/§23. Recorded
  immediately before Roadmap PR18B (branch `feature/pr18b-export-foundation`,
  baseline `e1b358ac201812be84ce538360f2c2619dac3f0a`, GitHub PR #72's squash
  merge) began implementation.
- **Status:** Decided. Implemented by Roadmap PR18B (see the entry below).
- **Consequences:** PR18B's full-result dataset builder
  (`app.services.report_export_service._fetch_all_matching_rows`) and its
  `MAX_EXPORT_ROWS = 5000` constant directly implement these two decisions.
  Owner Decision #2 (branding) remains open and blocks no part of PR18B.

## Roadmap PR18B — Backend Export Foundation

- **Decision:** Implement the architecture-approved PR18A design's first
  implementation slice (`docs/design/PR18_PRINTING_EXPORT_PLAN.md` §22 "PR18B
  — Shared backend dataset and document model"): a backend-only, output-neutral
  export foundation for the three Roadmap PR17 report families, reusing their
  existing query functions and response DTOs unchanged. **This slice does not
  implement browser print, PDF export, or Excel export** — those remain
  PR18C/PR18D/PR18E, not started here.
- **What was built:**
  - `app/schemas/report_export.py`: `ReportIdentity` (the three stable report
    identities), the internal `ExportDocument`/`ExportMetadata`/`ExportColumn`/
    `ExportRow` model (design §7.2 — never a public API contract), and the
    versioned, API-facing `PrintDocumentOut` DTO the future PR18C browser-print
    adapter will consume, with an explicit `to_print_document_out()` mapping
    function keeping the two deliberately distinct.
  - `app/utils/export_filename.py`: the deterministic filename-stem generator
    (design §15), producing `{report-id}_{date-or-range}_{shift-or-all}_
    {generated-utc}` with no extension (the future renderer supplies that).
  - `app/services/report_export_service.py`: the backend-owned, bounded
    full-result dataset retrieval loop (`_fetch_all_matching_rows`, generic
    over `report_query_service.search_receive_report`/`search_issue_report`/
    `equipment_crud.list_for_verify_checklist`, called unchanged with the
    caller's filters); the three report-document builders (Receive, Issue,
    Equipment Verify Checklist); Thai-first column definitions matching the
    existing on-screen tables; master-data name resolution (ward/category/
    department) via one bounded batch query per lookup, never per row; and
    `MAX_EXPORT_ROWS = 5000` (Owner Decision #3, above).
  - `app/core/exceptions.py::ExportTooLargeError` (`EXPORT_TOO_LARGE`, `422`):
    raised when the full matching-row count exceeds `MAX_EXPORT_ROWS` —
    rejects outright, never truncates silently (design §8).
  - `GET /reports/{report_id}/print-data` (`app/api/v1/reports.py`): one typed
    route dispatching to the three builders, gated by the same
    `VIEW_AND_REPORT_ROLES` every existing report endpoint uses, accepting no
    `cursor` parameter and never following a client-supplied one. Returns
    `PrintDocumentOut`. Logs one safe, structured operational output event per
    attempt (`report_export_service.log_export_attempt`, extending
    `app.core.logging._EXTRA_FIELDS`) — document metadata only, never a
    persistent `audit_logs` row (design §13: PR18 does not introduce a new
    persistent domain audit record without Owner approval).
- **Explicit non-goals:** No browser-print UI, print CSS, PDF renderer/library,
  `.xlsx` renderer/dependency, CSV, asynchronous export jobs, persistent
  generated-file storage, digital signatures, hospital branding, or new
  permission — all confirmed absent from this diff.
- **Testing:** `backend/tests/test_pr18b_report_export.py` (filename
  generation, output-neutral document/metadata construction, row-limit
  behavior, authorization parity, filter/eligibility parity with the existing
  on-screen `GET /reports/receive`/`GET /reports/issue`, item_no exclusion, no
  persistent audit-log row, no transaction-state mutation);
  `backend/tests/test_postgres_integration.py` (PostgreSQL-backed proof that
  the full-result retrieval loop returns every matching row exactly once
  across real multi-page round trips, authorization parity, and row-limit
  rejection with no partial document).
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §5-§8, §13-§15, §18,
  §22; the Owner Decision entry immediately above. Branch
  `feature/pr18b-export-foundation`, baseline
  `e1b358ac201812be84ce538360f2c2619dac3f0a` (GitHub PR #72's squash merge).
- **Status:** Merged as GitHub PR #73, squash SHA
  `c72929ba4649fd75d1f81e4630b4e4feb3d136be`.
- **Consequences:** The backend export foundation exists; no browser print,
  PDF, or Excel output exists yet. Roadmap PR18 is not complete. PR18C
  (browser print presentation) is the next planned slice.

## Roadmap PR18C — Browser Print

- **Decision:** Implement the architecture-approved PR18A design's second
  implementation slice (`docs/design/PR18_PRINTING_EXPORT_PLAN.md` §9/§22
  "PR18C — Browser print presentation"): a dedicated, Thai-first browser-print
  view for all three Roadmap PR17 report families, consuming only the merged
  PR18B `GET /reports/{report_id}/print-data` endpoint. **This slice does not
  implement PDF or Excel export** — those remain PR18D/PR18E, not started
  here. No backend file changed; no migration added.
- **What was built:**
  - `frontend/src/pages/ReportPrintPage.tsx`: a dedicated print route
    (`/reports/:reportId/print`), deliberately declared outside the
    `AppShell`-wrapping route (mirrors `/login`'s own "bare page" shape) so no
    navigation/dashboard chrome ever appears in the printed output, but still
    guarded by `ProtectedRoute`. Fetches exactly one `PrintDocumentOut` for the
    report identity in the URL. The page forwards every query param present
    on the page that linked here; `frontend/src/services/printReports.ts`'s
    `getReportPrintData` removes only the two pagination controls (`cursor`,
    `limit`) that this route never accepts — enforced inside the service
    itself, not only by page-level preprocessing, so a caller cannot leak
    pagination parameters through it either way. The print-data endpoint
    always returns the complete bounded result set for the active filters
    (Owner Decision #1), never one cursor page. Every other query parameter is
    forwarded rather than silently removed by frontend logic. What actually
    happens to a forwarded parameter server-side depends on whether it is one
    of the eleven filters `GET /reports/{report_id}/print-data`
    (`backend/app/api/v1/reports.py`) declares in its route signature: a
    **declared** filter that does not apply to the current report identity is
    rejected by the already-merged PR18B applicability check
    (`_reject_inapplicable_print_data_filters`) with a structured
    `400 INVALID_INPUT`, surfaced here as a visible error rather than
    silently discarded on the frontend. An **undeclared** query key — one not
    in that route's parameter list at all — is not bound to anything by
    FastAPI's request parsing and may currently be ignored server-side
    without error; this is not the same guarantee as the declared-filter
    case, and this document does not claim every unknown query parameter
    produces `400 INVALID_INPUT`. The backend remains authoritative only for
    the filters actually represented in the endpoint's contract.
    The Print button is enabled only once all of the following hold: the
    current print-data request succeeded, the current `PrintDocumentOut`
    exists, and that document's own font-readiness check
    (`frontend/src/hooks/usePrintFontsReady.ts`) resolved successfully
    (design §9: "invokes the browser's native print dialog only after data
    and fonts are ready"). **This check is built on `document.fonts.load()`,
    not `document.fonts.ready`.** Per the CSS Font Loading Module Level 3
    spec, `FontFaceSet.ready` is defined to only ever fulfill — it "is not
    rejected" even when an individual font face fails to load — so no
    `.then(onFulfilled, onRejected)` written against it can ever observe a
    real font-load failure; an earlier round of this implementation
    mistakenly relied on that promise's reject branch as a failure detector,
    which was dead code in every real browser. `FontFaceSet.load(font, text)`
    is the API the spec defines to reject on a genuine network/parse
    failure for the specific font(s) requested, so the hook calls it
    explicitly for both weights (400/700) `print.css` declares. This also
    removes the original timing concern entirely: because the load is
    requested directly rather than discovered from rendered content, there
    is no "before the content has painted" race to guard against. The check
    is fail-closed — a genuine rejection from `document.fonts.load()` lands
    on an explicit Thai error state with a retry action and never enables
    Print — and tied to the specific document currently on screen via a
    monotonically increasing generation token, so a stale check belonging to
    a since-superseded document can never override a newer document's
    status. `window.print()` is never auto-invoked, and `handlePrint` itself
    refuses to call it unless every readiness condition above still holds.
  - `frontend/src/components/print/PrintDocumentView.tsx`: the purely
    presentational renderer — report title, generation metadata (generated
    time/by/timezone/report identity/template version), the backend-resolved
    human-readable applied-filter summary, row count, and a table using the
    exact column/row order `PrintDocumentOut` returned. Renders a clear Thai
    empty-state message for a zero-row document rather than treating it as an
    error (design §9/§19). No hospital name or logo (Owner Decision #2 remains
    unresolved) — uses design §16's own explicit interim fallback: a
    product-neutral Thai title, "Medical Equipment Pool" as a secondary system
    label, and a neutral footer with report identity/template version/
    generation time.
  - `frontend/src/services/printReports.ts` +
    `frontend/src/types/index.ts` (`PrintDocumentOut`/`PrintColumnOut`/
    `PrintRowOut`/`PrintMetadataOut`/`PrintFilterSummaryOut`/`ReportIdentity`):
    the typed client and contract mirroring the backend PR18B DTOs field for
    field (pagination-stripping behavior described above).
  - `frontend/src/styles/print.css`: print CSS scoped to the print route's own
    Vite code-split chunk only (confirmed by build output — the app's global
    stylesheet is untouched). Defines named CSS pages (`@page portrait-a4`/
    `@page landscape-a4`) for design §9's per-report orientation (Receive and
    Issue landscape; Equipment Verify Checklist portrait — no
    implementation-time clipping evidence to justify the design's own
    documented exception), repeated `<thead>` via `display:
    table-header-group`, `break-inside: avoid` on rows, and a documented
    acknowledgment that page numbers/running headers/margin substitution are
    not promised (design §9).
  - `frontend/public/fonts/noto-sans-thai-{400,700}-{thai,latin}.woff2` +
    `OFL.txt`: closes the deployment gap design §17 explicitly flags (the
    Tailwind font stack has named `"Noto Sans Thai"` since early in the
    project without ever bundling it) — a self-hosted, SIL Open Font License
    1.1 webfont, scoped to the print view's `@font-face` declarations only
    (not the global app font stack), with its license text committed verbatim
    alongside it.
  - Each of `ReceiveReportPage.tsx`/`IssueReportPage.tsx`/
    `EquipmentVerifyChecklistPage.tsx` gained one "พิมพ์รายงาน" link opening
    the corresponding print route in a new tab, carrying that page's exact
    current `location.search` verbatim — no filter re-derivation.
- **Explicit non-goals:** No PDF generation, no browser-controlled page
  numbering, no scheduled/automatic printing, no document-verification QR, no
  digital signature, no hospital logo/name, no backend route or contract
  change — all confirmed absent from this diff.
- **Testing:** `frontend/src/pages/ReportPrintPage.test.tsx` (report-identity
  validation, unmodified filter forwarding including report-inapplicable and
  unrecognized filters, loading/error/retry, metadata and backend-order
  column/row rendering, empty-state rendering, Print-button readiness gating
  including the fail-closed rejected-font-check path and its retry action,
  `window.print()` never auto-invoked and never reachable while font
  readiness has failed, the on-screen toolbar carrying the `.no-print`
  class); `frontend/src/hooks/usePrintFontsReady.test.ts` (proof that
  `document.fonts.load()`, not `document.fonts.ready`, is what the hook
  calls; the fail-closed and stale-result-guard behavior in isolation,
  including proof that a slow-resolving or slow-rejecting document-A check
  can never override a newer document-B's status once B has superseded it,
  and that `retry()` recovers from a failed check); `frontend/src/services/printReports.test.ts`
  (exact endpoint/params, `cursor`/`limit` stripped by the service itself
  even when passed directly to it, every other filter — including a
  report-inapplicable or unrecognized one — preserved unchanged); one added
  test per existing report page (`ReceiveReportPage.test.tsx`/
  `IssueReportPage.test.tsx`/`EquipmentVerifyChecklistPage.test.tsx`) proving
  the print link carries the page's current applied filters. Full existing
  frontend suite re-run with no regression.
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §9, §16, §17, §20.3,
  §22. Branch `feature/pr18c-browser-print`, baseline
  `4da1ebc016d48b2dece9362e029ecd15eb9dd31b` (GitHub PR #74's squash merge,
  the documentation-only governance sync recording Roadmap PR18B's
  completion — itself built directly on GitHub PR #73's own squash merge,
  `c72929ba4649fd75d1f81e4630b4e4feb3d136be`).
  Corrected in a second Codex review round (PR18C-H1R/PR18C-H2R) to make
  print readiness document-identity-aware and to replace an interim
  per-report-identity filter allowlist with pagination-only stripping,
  keeping the backend the sole authority on filter applicability. Corrected
  again in a third review round (PR18C-H1R2) after that second round's
  "fail-closed" font check turned out to rely on `document.fonts.ready`
  rejecting on font-load failure — which the CSS Font Loading Module Level 3
  spec defines it to never do (`FontFaceSet.ready` "is not rejected"), so
  the branch was dead code in every real browser. Replaced with
  `document.fonts.load()`, the API the spec does define to reject on a
  genuine network/parse failure, which also removed the original
  render-timing race entirely since the load is requested explicitly rather
  than discovered from rendered content. Corrected a fourth time
  (PR18C-H1/PR18C-H2R2/PR18C-H3) to close three remaining gaps: a resolved
  `document.fonts.load()` was treated as success even when it resolved with
  an empty FontFace array (no matching face actually loaded); readiness was
  stored in a plain `status` state variable that could still read a previous
  document's "ready" result on the very first render after the current
  document changed, before any effect had run to reset it; and an
  unavailable Font Loading API (or a missing `.load()` method) fell back to
  "ready" instead of failing closed. `frontend/src/hooks/usePrintFontsReady.ts`
  now derives status fresh on every render by comparing the outcome of the
  most recently completed check against the document identity it belongs
  to, and adds a distinct `"unsupported"` status for a browser that cannot
  run the check at all. The final review correction requires each declared
  font weight (400 and 700) to return a non-empty match independently, so one
  loaded weight cannot mask another missing weight. No backend file changed
  in any correction round; no PR18B behavior affected. Independent review
  recorded substantive APPROVE on exact head
  `9f764bcaf540a7546f0dd166e8628809521d620e` after all prior blockers were
  resolved.
- **Status:** Merged as GitHub PR #75, squash SHA
  `e919a2af8cc7ca11ab72bee274cb70e76c27ce8a`.
- **Consequences:** Receive Report, Issue Report, and Equipment Verify
  Checklist can each now be browser-printed from the merged PR18B foundation.
  Roadmap PR18D (backend PDF export) is built on this baseline — see the
  entry below. No Excel output exists yet.

## Roadmap PR18D — Backend PDF Export

- **Decision:** Implement the architecture-approved PR18A design's third
  implementation slice (`docs/design/PR18_PRINTING_EXPORT_PLAN.md` §10/§22
  "PR18D"): server-rendered PDF export for all three Roadmap PR17 report
  families, built on the merged PR18B `ExportDocument`/dataset builders —
  no new report/query logic. **This slice does not resolve Owner Decision
  #2 (branding configuration ownership)**, which remains open; PDF uses the
  same interim neutral branding fallback (design §16) already used by
  PR18C Browser Print. No Excel export; that remains PR18E.
- **Renderer selection (design §10.2 requires this comparison before any
  PDF dependency is pinned):** WeasyPrint (BSD-3-Clause) was compared
  against alternatives on Thai shaping/glyph coverage, font embedding,
  deterministic rendering, license compatibility, native/system
  dependencies, container/deployment impact, security update path,
  concurrency/memory behavior, and testing support, and selected as the
  server-controlled HTML/CSS-to-PDF renderer. Tested version: WeasyPrint
  69.0 (latest on PyPI at implementation time), requiring the Debian 12
  runtime packages `libpango-1.0-0`, `libpangoft2-1.0-0`,
  `libharfbuzz-subset0` (added to `backend/Dockerfile` and, for CI, to both
  pytest-running jobs in `.github/workflows/ci.yml`). pdfplumber (MIT,
  tested version 0.11.10) is used only by the test suite to parse and
  validate generated PDF content (embedded fonts, extracted text,
  per-character glyph data) — it is never imported by application/runtime
  code.
- **Font-asset finding and correction (design §10.2's own required
  pre-implementation font verification):** The existing
  `frontend/public/fonts/noto-sans-thai-{400,700}-{thai,latin}.woff2`
  assets — split by `unicode-range` into a Thai-glyph file and a
  Latin-glyph file per weight, exactly how Browser Print (PR18C) loads
  them — were verified empirically against WeasyPrint 69.0 before any
  rendering code was written, per the design's requirement. WeasyPrint
  69.0 does not reliably render that two-file/`unicode-range` split: once
  the rendered text contains enough distinct Thai glyphs, it silently
  subsets/merges the two files incorrectly and draws the wrong glyph for
  some Latin characters (reproduced and confirmed via two independent PDF
  text-extraction libraries, pdfplumber and PyMuPDF, and by visually
  inspecting a rasterized page). A single, non-split font file per weight
  — covering both Thai and Latin glyphs together — does not trigger this
  bug. This finding was reported to, and the correction below was
  explicitly approved by, the Repository Owner before any font asset was
  added, per the design's own stop condition for an unreliable font.
  - **Correction:** `backend/app/assets/fonts/NotoSansThai-{Regular,Bold}.ttf`
    — the same Noto Sans Thai typeface (no font-family change), repackaged
    as one merged static TTF per weight (400/700), sourced from the
    official upstream [notofonts/thai](https://github.com/notofonts/thai)
    GitHub Releases (release `NotoSansThai-v2.002`, the release's own
    "full" static TTF build, which merges in Latin/Latin-1 coverage — the
    release's "unhinted"/"hinted" static builds contain Thai-script glyphs
    only and are not usable alone for report content that mixes Thai and
    Latin/numeric text). SIL Open Font License 1.1 (`OFL.txt`, the license
    file from the same release archive), the same license already accepted
    for the `frontend/public/fonts/` copy. See
    `backend/app/assets/fonts/NOTICE.md` for the full provenance record.
    `frontend/public/fonts/` and `frontend/src/styles/print.css` are
    unchanged — Browser Print continues to use the split `.woff2` assets
    exactly as PR18C shipped them; only the backend PDF renderer uses the
    merged TTF assets, because only the backend PDF renderer is affected
    by this bug. This is an implementation-correctness decision about a
    third-party renderer's font-subsetting behavior, not a branding or
    typography decision.
- **Initial implementation (superseded — see "Review round 1/2/3 fixes" and
  "Final merged implementation" below for what actually shipped and merged;
  kept here verbatim as historical context, not the current production
  behavior):**
  - `backend/app/services/report_pdf_service.py`: `render_pdf(document:
    ExportDocument) -> bytes`, a synchronous, CPU-bound function. Builds a
    complete, self-contained HTML document (both fonts embedded as base64
    `data:` URIs, not `file://` paths or a `url_fetcher`) mirroring
    `PrintDocumentView.tsx`'s presentational structure (neutral secondary
    label, Thai report title, generation metadata, applied-filter summary,
    row count, column/row table or empty-state message, neutral footer),
    then renders it via `weasyprint.HTML(string=...).write_pdf()`. Never
    mutates the `ExportDocument` it is given. Per-report-identity page
    orientation (landscape for Receive/Issue, portrait for Equipment
    Verify Checklist) matches Browser Print's own
    `frontend/src/utils/printFormat.ts` `PRINT_ORIENTATION` mapping. (This
    function itself, and its HTML/font-embedding approach, is unchanged by
    every later review round — only how it is *called* changed; see below.)
  - `backend/app/api/v1/reports.py`: `GET /reports/{report_id}/pdf`,
    reusing `_build_export_document_for_request` — a new helper factored
    out of the existing `print-data` route so both routes dispatch through
    the exact same filter-validation and dataset-builder call sites, never
    a duplicated or divergent one. Same `VIEW_AND_REPORT_ROLES`
    authorization, same filter-applicability/date-range validation, same
    `MAX_EXPORT_ROWS` bound (design §8/§18: PR18D adopts, not
    re-derives, PR18B's approved synchronous row limit) and
    `ExportTooLargeError` → structured `422 EXPORT_TOO_LARGE` handling as
    `print-data`. At this stage, `render_pdf` ran via a bare
    `asyncio.to_thread` call with **no timeout or concurrency bound of its
    own** (superseded by review round 1's H1, below). Response is
    `application/pdf` with
    `Content-Disposition: attachment; filename="{filename_stem}.pdf"`,
    reusing the existing `ExportMetadata.filename_stem` (PR18B) with only
    the `.pdf` extension appended — no new filename logic.
  - `backend/requirements.txt`: `weasyprint>=69.0` (runtime) and
    `pdfplumber>=0.11.10` (test-only), added to the existing single,
    floor-pinned manifest — **floor-pinned with `>=`, not yet exact-pinned**
    (superseded by review round 1's H2, below).
  - `backend/Dockerfile`: adds `libpango-1.0-0 libpangoft2-1.0-0
    libharfbuzz-subset0` to the existing `apt-get install` line.
    `.github/workflows/ci.yml`: adds the same three packages to both
    pytest-running jobs (`backend-tests`, `backend-postgres-tests`), since
    neither job builds the Docker image and WeasyPrint loads Pango/HarfBuzz
    at runtime via `cffi`, not via a pip wheel. **No job actually built the
    Docker image at this stage** (superseded by review round 1's H4 and
    round 2's H2, below).
- **Review round 1 fixes (Codex review `4838921407` on PR #77, reviewed head
  `0f3b66e`; findings H1–H8):**
  - H1: bounded PDF rendering with an explicit timeout
    (`RENDER_TIMEOUT_SECONDS = 30`) and concurrency limit
    (`MAX_CONCURRENT_RENDERS = 4`) via the new
    `report_pdf_service.render_pdf_bounded`, an async wrapper around the
    existing synchronous `render_pdf`. A timeout raises the new
    `PdfRenderTimeoutError` (503); the semaphore is released in a `finally`
    block so a timeout or failure always frees its concurrency slot.
  - H2: exact-pinned `weasyprint==69.0` and `pdfplumber==0.11.10` (were
    `>=`), since the approved engineering comparison and the
    font-corruption finding are both specific to these exact tested
    versions.
  - H3: renderer failures (timeout or any other exception) now log their
    own distinguishable export-attempt event (`render_timeout`/
    `render_error`), reusing the existing `log_export_attempt`/outcome
    mechanism — no second event system.
  - H4: added a `backend-docker-build` CI job that smoke-builds the
    production Docker image (previously never built anywhere in CI).
  - H5/H6: rebased onto the latest governance baseline (`beedc4d`, GitHub
    PR #76) and corrected a baseline SHA typo (`e919a2af7...` →
    `e919a2af8...`) across `docs/DECISION_LOG.md`, `docs/ROADMAP.md`, and
    code comments.
  - H7: removed a vacuous `... or True` test assertion and a similarly weak
    `"<b>" in text or "b" in text` check; replaced both with real,
    content-stream-order-based per-character/per-cell assertions.
  - H8: stripped trailing whitespace from
    `backend/app/assets/fonts/OFL.txt` (now byte-identical to the frontend
    copy).
- **Review round 2 fixes (H1–H3):**
  - H1: `render_pdf_bounded` now ties semaphore release to actual renderer
    *completion* (a `Task` done-callback plus `asyncio.shield`) instead of
    the caller's request lifetime, so a client-facing timeout no longer
    frees a concurrency slot while the WeasyPrint worker thread is still
    running. Three new deterministic regression tests prove the bound
    holds under timeout and concurrent load.
  - H2: replaced the round-1 build-only Docker CI job with a production
    image smoke test that boots the container, migrates, seeds, logs in,
    and requests a real PDF export, asserting HTTP 200/`application/pdf`/
    `%PDF`.
  - H3: the Dockerfile now installs from a grep-filtered
    `requirements.runtime.txt` so `pdfplumber` and other test-only
    packages never ship in the production image; `requirements.txt` itself
    is unchanged (still one file, per the approved PR18D plan).
- **Review round 3 fixes (H1–H2):**
  - H1: `render_pdf_bounded` now uses **one total deadline**
    (`RENDER_TIMEOUT_SECONDS`) covering both the wait for renderer capacity
    *and* the active render, not a budget that only started once a slot
    was acquired — a request stuck behind other renders can no longer
    queue indefinitely and only then receive a full render timeout on top
    of that wait; if the deadline passes while still queued, the renderer
    is never started at all. Six new regression tests cover queue-only
    timeouts, queue-plus-render total-budget bounding, and that round 2's
    renderer-lifetime concurrency accounting still holds.
  - H2: fixed the Docker smoke test's seed step, which was failing because
    migration `0009_role_consolidation` already creates the confirmed
    roles (including `administrator`) as part of a plain
    `alembic upgrade head` on a fresh database, and `app/scripts/seed.py`
    unconditionally re-inserted them. `seed_reference_data` now reuses any
    pre-existing role/admin row instead of assuming an empty table — the
    fix that actually makes the documented `alembic upgrade head` +
    `python -m app.scripts.seed` deployment sequence
    (`docs/06-deployment-guide.md`) work at all, not only this smoke test.
    The smoke test's PDF assertions now also check the full `%PDF-` header
    and a non-trivial response body size.
- **Final merged implementation (what actually shipped in GitHub PR #77;
  this — not "Initial implementation" above — is the current production
  behavior):**
  - `GET /reports/{report_id}/pdf` calls
    `report_pdf_service.render_pdf_bounded`, not a bare synchronous
    `render_pdf`/`asyncio.to_thread` pairing. `render_pdf_bounded` enforces
    `MAX_CONCURRENT_RENDERS = 4` via a semaphore and
    `RENDER_TIMEOUT_SECONDS = 30` as **one total deadline covering both
    queue wait and active rendering** — a request that never obtains a
    renderer slot within the deadline is rejected with
    `PdfRenderTimeoutError` (503) without ever starting a render.
  - **Renderer-lifetime concurrency accounting:** the semaphore slot is
    released only when the renderer `Task` itself completes (via
    `Task.add_done_callback` plus `asyncio.shield`), never merely when the
    caller's request times out — so a client-facing timeout can never free
    a slot while WeasyPrint is still actively rendering in the background.
  - **Exact-pinned dependencies:** `backend/requirements.txt` declares
    `weasyprint==69.0` and `pdfplumber==0.11.10` (not `>=`), since the
    approved renderer comparison and the font-corruption finding are both
    specific to these exact tested versions.
  - **Dependency isolation:** the production Docker image installs from a
    grep-filtered `requirements.runtime.txt`, so `pdfplumber` and other
    test-only packages are never present in the production image;
    `requirements.txt` remains the single source-of-truth manifest file.
  - **Production Docker PDF smoke validation:** CI boots the production
    image, runs `alembic upgrade head`, runs the seed script, logs in, and
    requests a real PDF export end to end, asserting HTTP 200,
    `Content-Type: application/pdf`, the full `%PDF-` header, and a
    non-trivial response body size — not merely that the image builds.
  - **Seed-idempotency correction:** `app.scripts.seed.seed_reference_data`
    reuses any pre-existing role/admin row instead of assuming an empty
    table, since migration `0009_role_consolidation` already creates the
    confirmed roles on a fresh install — a real deployment-sequence
    correction (`docs/06-deployment-guide.md`), not only a test-fixture
    fix.
  - Distinguishable `render_timeout`/`render_error` export-attempt log
    outcomes (via the existing `log_export_attempt` mechanism) and
    content-stream-order-based (not substring/vacuous) PDF text-extraction
    test assertions are both part of the merged state.
  - Everything else described under "Initial implementation" above — the
    renderer/font selection, the HTML-document construction inside
    `render_pdf` itself, the route's authorization/filter/row-limit
    handling, and the response headers/filename — is unchanged by the
    review rounds and remains accurate for the merged state.
- **Explicit non-goals:** No Excel export, no async/background export job,
  no persisted generated file, no external resource fetch during
  rendering, no new synchronous row limit (reuses PR18B's), no change to
  Browser Print or PR17 report business semantics — all confirmed absent
  from this diff.
- **Testing:** `backend/tests/test_pr18d_pdf_export.py` — unit tests
  against `report_pdf_service.render_pdf` directly (valid PDF structure;
  both font weights embedded under a genuine subset tag, never a system
  fallback; a regression test reproducing the exact realistic mixed
  Thai/Latin sentence that triggered the pre-implementation corruption
  finding, verified via per-glyph, content-stream-order character
  inspection scoped to one table cell — not merely "starts with `%PDF`";
  per-report-identity page orientation; empty-result-set handling;
  neutral-branding presence; HTML-special-character escaping) and API
  tests against `GET /{report_id}/pdf` (authorized-role success,
  unauthenticated 401, unsupported `report_id` 422, reversed date-range and
  inapplicable-filter 400s, row-limit-exceeded 422 with a JSON error body
  — never partial PDF bytes, ASCII-safe `Content-Disposition` filename, no
  persistent audit-log write, no transaction-state mutation, and seeded
  end-to-end content checks for both a transaction report and the
  Equipment Verify Checklist's Thai status label). Added across the three
  review rounds, on top of the above: renderer-lifetime concurrency-bound
  regression tests against `render_pdf_bounded` (round 2, 3 tests);
  queue-only-timeout and queue-plus-render total-budget regression tests
  against `render_pdf_bounded` (round 3, 6 tests); and a dedicated
  production Docker-image smoke test (`.github/workflows/ci.yml`) that
  boots the actual production image and performs one full end-to-end PDF
  export request, asserting the `%PDF-` header and a non-trivial response
  body size (round 2 introduced the job; round 3 completed its assertions
  and fixed the seed-step dependency it relies on).
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §8, §10, §16, §18,
  §22. Branch `feature/pr18d-pdf-export`, baseline
  `beedc4d32c8d3ae6b6a418f36aa49b3177209b3f` (GitHub PR #76's squash merge,
  the documentation-only governance sync recording Roadmap PR18C's
  completion — itself built directly on GitHub PR #75's own squash merge,
  `e919a2af8cc7ca11ab72bee274cb70e76c27ce8a`, Roadmap PR18C). Renderer/font
  decisions above were presented to,
  and explicitly approved by, the Repository Owner before implementation
  proceeded (renderer comparison and recommendation approved first; the
  font-asset correction approved separately after the empirical finding
  above).
- **Status:** Merged as GitHub PR #77, squash SHA
  `bc274e6176f225518db4ebaf0b5ed643c653aaa7`.
- **Consequences:** Receive Report, Issue Report, and Equipment Verify
  Checklist can each now be exported as a backend-rendered PDF, reusing the
  PR18B foundation and PR18C's neutral branding. Owner Decision #2
  (branding configuration ownership) remains open — this entry does not
  resolve it. Excel output remains PR18E; Roadmap PR18 is not yet
  complete as of this entry — see "Roadmap PR18E" and "Roadmap PR18 —
  Printing and Export Complete" below for its subsequent completion.

## Roadmap PR18E — Excel `.xlsx` Export

- **Decision:** Implement the architecture-approved PR18A design's fourth
  implementation slice (`docs/design/PR18_PRINTING_EXPORT_PLAN.md` §11/§22
  "PR18E"): a backend Excel `.xlsx` adapter for all three Roadmap PR17
  report families, built on the merged PR18B `ExportDocument`/dataset
  builders — no new report/query logic, no second reporting engine. Same
  interim neutral branding fallback (design §16) already used by PR18C
  Browser Print and PR18D PDF; **this slice does not resolve Owner
  Decision #2** (branding configuration ownership), which remains open.
- **Excel library selection (task requirement: compare at least `openpyxl`
  and `xlsxwriter` before adding any dependency):**

  | Criterion | `openpyxl` | `xlsxwriter` |
  |---|---|---|
  | Maintenance | Actively maintained, widely adopted | Actively maintained, widely adopted |
  | License | MIT | BSD-2-Clause |
  | Memory usage at this bound (≤5,000 rows) | Low; standard mode is fast/low-memory at this scale | Low; comparable at this scale |
  | Streaming capability | Has its own write-only/streaming mode | Has a "constant memory" streaming mode |
  | Formatting support | Fonts, fills, alignment, number formats, freeze panes, autofilter, column widths — all present | Same feature set for these requirements |
  | Read capability | Can read/parse an existing `.xlsx` (already used by `app.services.import_service` for the PR12 Excel import path) | Write-only by design — cannot read a workbook at all |
  | Testing | This adapter's own tests can open and assert on the generated workbook with `openpyxl.load_workbook`, zero new test dependency | Would still need `openpyxl` (or another reader) as a *new test-only dependency*, since `xlsxwriter` cannot read back what it wrote |
  | Deployment impact | Already an existing, vetted runtime dependency (`backend/requirements.txt`, unpinned floor `>=3.1.5`) used by both `app.services.import_service` (`.xlsx` import parsing) and the legacy `app.services.report_service.export_xlsx` | Would be an entirely new runtime dependency with its own license/security-update surface |

  **Recommendation: `openpyxl`.** It is already a vetted, actively-used
  dependency in this exact codebase for both reading (Roadmap PR12 import)
  and writing (the legacy exporter) `.xlsx` files, so reusing it adds zero
  net-new dependency surface, license review, or CVE-monitoring burden.
  `xlsxwriter`'s headline strength — a very large streaming export — is not
  a real differentiator at the approved `MAX_EXPORT_ROWS = 5000` row bound,
  and adding it *alongside* `openpyxl` (which import parsing would still
  require regardless, since `xlsxwriter` cannot read a workbook at all)
  would mean carrying two Excel-writing libraries for the same job — the
  task's own instruction ("Do not add dependencies until the recommendation
  is documented") is satisfied by adding none. No change to
  `backend/requirements.txt`.
- **Streaming/write-only mode was deliberately not adopted:** design §11/§18
  say `.xlsx` "should use write-only/streaming generation where compatible
  with the required formatting." `openpyxl`'s write-only mode cannot
  reliably combine a metadata block, a frozen header row, an autofilter
  range, per-cell number formats, and formula-injection-safe text in one
  worksheet the way this adapter requires. At the approved 5,000-row bound,
  standard (buffered) `openpyxl` generation is fast and low-memory in
  practice — the same reasoning the pre-existing legacy
  `report_service.export_xlsx` already relies on for up to 50,000 rows.
- **Formula-injection mitigation (design §11/security):** cells whose
  string value begins with `=`, `+`, `-`, or `@` are written with a leading
  single quote (`'`) prefix — the standard, portable OWASP-documented
  CSV/Excel formula-injection defense — so the cell is always stored and
  displayed as literal text, never interpreted as a formula, in Excel or
  any other spreadsheet tool that might import the file. Only
  `value_type == "string"` cells are ever checked; `ExportDocument`'s own
  construction-time invariant guarantees no other declared value type can
  hold a `str` at all.
- **What was built:**
  - `backend/app/services/report_xlsx_service.py`: `build_workbook_sync
    (document: ExportDocument) -> bytes`, a synchronous, CPU-bound
    function. Writes a single worksheet (design §22 PR18E non-goal: "no
    multiple worksheets unless approved by design") containing a metadata
    block (secondary label, Thai report title, generation timestamp/
    timezone/generated-by/template-version/row-count, applied-filter
    summary), then a table with the document's declared columns in order —
    frozen header row, autofilter scoped to the header+data range only,
    bounded column widths, wrapped cell text, native Excel date/datetime
    cell types (timezone-converted to the document's own declared display
    timezone and stripped of `tzinfo`, since `openpyxl`/Excel's datetime
    cell type has no timezone concept), native numeric cells for
    integer/decimal columns, Thai-labeled text for boolean columns
    (matching `report_pdf_service._format_value`'s own convention), and
    genuinely blank cells for `None` (not a "-" placeholder, so
    spreadsheet features like `COUNTBLANK`/filtering behave correctly).
    Never mutates the `ExportDocument` it is given.
  - `backend/app/api/v1/reports.py`: `GET /reports/{report_id}/xlsx`,
    reusing the existing `_build_export_document_for_request` helper (the
    same one `print-data` and `pdf` already share) — no third, divergent
    dataset-building call site. Same `VIEW_AND_REPORT_ROLES` authorization,
    same filter-applicability/date-range validation, same
    `MAX_EXPORT_ROWS` bound and `ExportTooLargeError` → structured `422
    EXPORT_TOO_LARGE` handling as `print-data`/`pdf`. `build_workbook_sync`
    runs via `asyncio.to_thread` (the same pattern
    `report_pdf_service.render_pdf` and
    `import_service._parse_workbook_sync` already use for CPU-bound work),
    so it never blocks the event loop. **Superseded by the round 1 review
    fix below:** the route now calls the bounded wrapper
    `build_workbook_bounded`, which layers its own timeout/concurrency
    bound on top (a lighter one than PDF's, since `openpyxl` at the
    approved row bound has none of the native-library layout/font-shaping
    cost that motivated PDF's bound) — see "Round 1 review fixes" below.
    Response
    is `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
    with `Content-Disposition: attachment; filename="{filename_stem}.xlsx"`,
    reusing the existing `ExportMetadata.filename_stem` (PR18B) with only
    the `.xlsx` extension appended — no new filename logic. A renderer
    failure logs its own distinguishable `render_error` operational
    export-attempt event before re-raising, mirroring PR18D review
    `4838921407`'s H3 fix for the PDF route.
- **Explicit non-goals:** No CSV, no charts, no formulas derived from
  document content, no macros, no pivot tables, no multiple worksheets, no
  async/background export job, no persisted generated file, no new
  synchronous row limit (reuses PR18B's), no change to Browser Print, PDF
  export, `ExportDocument`, or PR17 report business semantics — all
  confirmed absent from this diff.
- **Testing:** `backend/tests/test_pr18e_excel_export.py` — unit tests
  against `report_xlsx_service.build_workbook_sync` directly (valid
  `.xlsx` structure; per-report-identity worksheet title; metadata-block
  content; header row matches declared columns in order; empty-result-set
  handling; native date/datetime cell types with correct timezone
  conversion, not preformatted text; genuinely blank cells for `None`;
  native numeric cells; Thai-labeled boolean cells; frozen header row and
  scoped autofilter; bounded column widths; single-worksheet-only;
  formula-injection escaping for all four prefix characters, parametrized,
  plus a matching "safe value is not escaped" counter-test) and API tests
  against `GET /{report_id}/xlsx` (authorized-role success, unauthenticated
  401, unsupported `report_id` 422, reversed date-range and
  inapplicable-filter 400s, row-limit-exceeded 422 with a JSON error body
  — never a partial workbook, ASCII-safe `Content-Disposition` filename, no
  persistent audit-log write, no transaction-state mutation, seeded
  end-to-end content checks for both a transaction report and the
  Equipment Verify Checklist's Thai status label, `item_no` absence from
  Equipment Verify Checklist output, unexpected-generation-error 500 with
  a distinguishable logged outcome distinct from `"success"`) plus
  regression tests proving `print-data` and `pdf` are unaffected.
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §11, §12, §16,
  §18, §22. Branch `feature/pr18e-excel-export`, baseline
  `bc274e6176f225518db4ebaf0b5ed643c653aaa7` (GitHub PR #77's squash
  merge, Roadmap PR18D). The library comparison above is documented in
  this PR's own description and this entry, per the task's explicit
  requirement to document the recommendation before adding any
  dependency — no new dependency was added.
- **Status:** Merged as GitHub PR #78, squash SHA
  `5d8cf7d8f378f6231d43e330310f664f6c19560f`.
- **Round 1 review fixes (reviewed head
  `cd524e5ffd87ad7cb40487031207354cf92e2e1d`, fixed in `8aea062`):**
  Codex's independent review found two gaps not covered by the description
  above. **H1 — workbook-wide formula-injection protection:** the
  as-implemented adapter sanitized report *row* values but not the
  metadata block; `generated_by_display_name` (a user's editable
  `full_name`) and applied-filter values (backend-resolved ward/category/
  equipment/operator display names — administrator-editable free text via
  `report_export_service._filter_summary`) could reach the workbook
  unsanitized. Fixed by introducing `report_xlsx_service._write_cell`, the
  single call site every string write in the module now goes through
  (report rows, report title, secondary label, every metadata line,
  applied-filter labels/values, header row) — `_cell_value_for` no longer
  sanitizes independently. **H2 — Excel export admission control:** the
  as-implemented adapter bounded only row count, not concurrent or queued
  generation. Fixed by adding `report_xlsx_service.build_workbook_bounded`,
  reusing PR18D's `render_pdf_bounded` protection model unchanged in
  structure (bounded semaphore, one total deadline covering queue wait and
  active generation, renderer-lifetime concurrency accounting via a
  `Task.add_done_callback` release) with Excel-specific constants
  (`MAX_CONCURRENT_RENDERS = 8`, `RENDER_TIMEOUT_SECONDS = 15`, both looser
  than PDF's 4/30s given `openpyxl`'s lighter resource profile at the
  approved row bound). A new `XlsxRenderTimeoutError` (503,
  `XLSX_RENDER_TIMEOUT`) mirrors `PdfRenderTimeoutError`. 21 new tests (14
  for H1, 7 for H2) were added to `backend/tests/test_pr18e_excel_export.py`
  (65 tests total).
- **Consequences:** Receive Report, Issue Report, and Equipment Verify
  Checklist can each now be exported as a backend-generated `.xlsx`
  workbook, reusing the PR18B foundation and the PR18C/PR18D neutral
  branding fallback. Owner Decision #2 (branding configuration ownership)
  remains open — this entry does not resolve it. **All three committed
  PR18 output formats (browser print, PDF, Excel) are now merged.** Roadmap
  PR18 is not marked complete by this entry; that final governance
  synchronization (recording the actual merged baseline for every slice)
  is PR18F's job — see "Roadmap PR18 — Printing and Export Complete"
  below.

## Roadmap PR18 — Printing and Export Complete (PR18F governance synchronization)

- **Decision:** Record Roadmap PR18 (Printing and Export) as complete, now
  that every committed output-format implementation slice —
  PR18B (backend export foundation), PR18C (Browser Print), PR18D (backend
  PDF export), and PR18E (Excel `.xlsx` export) — is merged. This is a
  documentation-only governance synchronization (`docs/design/PR18_
  PRINTING_EXPORT_PLAN.md` §22 "PR18F"); it changes no runtime behavior,
  route, schema, or business rule.
- **What PR18 delivered, end to end:**
  - a shared, output-neutral `ExportDocument` backend foundation (stable
    report identities, metadata, deterministic typed columns/rows,
    schema-invariant validation, bounded full-result retrieval, filter
    applicability enforcement, human-readable applied-filter metadata,
    bounded historical operator lookup, internal `print-data` endpoint) —
    PR18B;
  - Browser Print for Receive Report, Issue Report, and Equipment Verify
    Checklist, entirely backend-driven, with fail-closed font readiness
    bound to the current document identity — PR18C;
  - backend PDF export (WeasyPrint, embedded backend-only Thai font
    assets, neutral branding fallback, deterministic filenames, bounded
    concurrency/admission control with a total timeout covering queue
    wait, renderer-lifetime concurrency accounting, production Docker
    image validation and PDF smoke test, no generated-file persistence) —
    PR18D;
  - backend Excel `.xlsx` export for the same three reports (workbook
    metadata, Thai headers, frozen header row, autofilter, deterministic
    columns/order, workbook-wide formula-injection protection through one
    centralized write helper, bounded concurrency/admission control with a
    total timeout covering queue wait and active generation,
    renderer-lifetime concurrency accounting, no silent truncation, no
    migration) — PR18E.
  - Across all three output adapters, report semantics, eligibility,
    ordering, and filtering remain exactly PR17's — no adapter reconstructs
    or duplicates reporting logic, and no adapter introduced a database
    migration.
- **Unresolved:** **Owner Decision #2 (branding configuration ownership)
  remains open.** Every PR18 output format uses the same interim neutral
  fallback approved in the PR18A design (no hospital name, no department
  name, no logo, a Thai product-neutral report title, "Medical Equipment
  Pool" as the secondary label, a neutral footer) — this entry does not
  resolve Owner Decision #2, and no deployment/environment-managed or
  Administrator-managed branding configuration exists anywhere in the
  repository.
- **Source:** `docs/design/PR18_PRINTING_EXPORT_PLAN.md` §22–§25. Branch
  `docs/pr18f-governance-sync`, baseline
  `5d8cf7d8f378f6231d43e330310f664f6c19560f` (GitHub PR #78's squash merge,
  Roadmap PR18E).
- **Status:** Roadmap PR18 marked complete by this entry, on the strength
  of PR18B/PR18C/PR18D/PR18E all being merged. PR19 (Legacy Import
  Foundation) is the next planned Roadmap item and is **not** implemented
  by this entry.
- **Consequences:** Receive Report, Issue Report, and Equipment Verify
  Checklist can each be viewed, browser-printed, PDF-exported, and
  Excel-exported. `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `knowledge/CONTEXT.md`, and `knowledge/PROJECT_MEMORY.md` are updated
  alongside this entry to reflect the same completion and baseline.

## 2026-08-03 — Roadmap PR19 approved split: PR19A (backend) / PR19B (frontend skeleton)

- **Decision:** Approve splitting Roadmap PR19 ("Legacy Import Foundation")
  into two independent-scope implementation slices — **PR19A** (backend)
  and **PR19B** (frontend skeleton). "Parallel" describes their scope and
  dependency relationship only — neither is stacked on, nor blocked by, the
  other's unmerged branch. It does **not** mean the two slices share one
  frozen implementation baseline commit:
  - **PR19A — Legacy Import Foundation (backend):** the staged,
    validation-first, traceable import framework itself — API contract,
    session/document model, validation and dry-run mechanics. At the time
    this entry was originally written, PR19A had not started. **Update
    (post-authoring, this same still-unmerged governance PR):** PR19A's
    architecture design has since merged —
    `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`, GitHub PR **#83**,
    squash SHA `38a21e8c6094fcf8686b1ba5ae4807c0aa1bbbf7` — branched directly
    from `729d1aa2f40db60a6056ecbb5bc1ab8e64e92e52` in genuine parallel with
    this governance PR and PR19B (exactly what "independent-scope, not
    stacked" was meant to allow; PR19A's branch did not wait for this PR to
    merge). That design defines PR19A's authoritative API/session/document
    model contract and further decomposes PR19A into implementation slices
    **PR19A1/PR19A2/PR19A3** (design §25). **Second update (2026-08-10,
    this same entry): all three implementation slices have since merged.**
    PR19A1 (schema, session/source lifecycle, CAS) merged as GitHub PR
    **#84**, squash SHA `7d58986095c4df6a425dc9cfd8298851eee86c17`. PR19A2
    (validation foundation) merged as GitHub PR **#85**, squash SHA
    `7e5e6f2d81057ca7d8c73bb32b6d8139b3807a4f`. PR19A3 (dry-run, execution,
    recovery, retention) merged as GitHub PR **#86**, squash SHA
    `7f13a1e85e9b6a4828170c4b12bc2be27b15de39`. **PR19A (Legacy Import
    Foundation, backend) is now fully complete.** See "Roadmap PR19A
    complete: PR19A1 + PR19A2 + PR19A3 merged" (new entry, below) for the
    full slice-by-slice implementation and review chronology. This does
    **not** by itself close this Exception Record — see "Expiration /
    Follow-up" below, updated accordingly.
  - **PR19B — Legacy Import Frontend Skeleton:** a frontend-only, mock-data
    UI prototype of the future import workflow, for early hospital-user
    workflow review ahead of PR19A's real contract. Branched from
    `729d1aa2f40db60a6056ecbb5bc1ab8e64e92e52` (GitHub PR #79, the PR18F
    governance synchronization) — the latest approved baseline at the time
    PR19B's branch was created. Implemented on branch
    `feature/pr19b-import-frontend-skeleton`, Draft PR **#80** — not yet
    independently reviewed or merged at the time of this entry. **Third
    update (2026-08-11, this same entry):** PR19B was reconciled against
    PR19A's merged contract at reviewed head
    `71dc97df583f60c3e9f8bccbbcb2e72b0b7307d5` (REQUEST CHANGES — findings
    PR80-H1 and PR80-H2), fixed at `6139bd4abd44c0a4ac07bf6ac63bf1b897dad653`
    (REQUEST CHANGES — remaining finding PR80-H1R), and fixed again at the
    final reviewed head `5edf1bfd8de7013eb74f300193456c9e5c0f0332`
    (**APPROVE**, CI green 6/6). PR19B then merged as GitHub PR **#80**,
    real squash-merge SHA `04f5bf5c76b51744981d1cc8072c074e604224e9`. **PR19B
    (Legacy Import Frontend Skeleton) is now fully complete.** See "Roadmap
    PR19B merged: Exception Record closed; Roadmap PR19 fully complete" (new
    entry, below) for the full review-round chronology. This closes the
    Exception Record below — see "Expiration / Follow-up", updated
    accordingly.

### Exception Record (per `docs/ENGINEERING_WORKFLOW.md` §22, Exception Policy)

- **Reason:** This repository's established precedent
  (Roadmap PR7/PR8/PR9/PR14/PR15/PR16/PR17/PR18) only splits a Roadmap item
  into lettered slices after an architecture-approved design document
  defines that split. No such design document exists for Roadmap PR19. This
  is therefore an explicit, Owner-approved exception to that normal sequence
  (`docs/PROJECT_PLAYBOOK.md` "Exception workflows"), made so PR19B could
  begin immediately as a hospital-facing workflow-review artifact without
  waiting for PR19A's backend contract to finalize. The conflict between
  this exception and the then-current Roadmap text (Roadmap PR19 as one
  unsplit item, with Equipment Master/Receive/Issue History categories
  belonging to the separate, dependent PR20/PR21) was identified and raised
  before any PR19B code was written — see Draft PR #80's own
  "Repository-Owner-confirmed scope decision" section — and the Repository
  Owner confirmed the split directly. This entry is the formal governance
  record required by that confirmation; it does not retroactively invent a
  design document neither slice actually had. The purpose of this exception
  is early hospital-user/UX review of a frontend workflow concept ahead of
  PR19A's backend contract — it exists solely to let that review happen
  sooner, not to authorize advancing PR20 or PR21 business implementation,
  and it must never be cited as permission to do so.
- **Scope:** This exception permits only: (1) implementing and reviewing
  PR19B as a **provisional, frontend-only mock skeleton** ahead of an
  approved PR19 design document and ahead of PR19A; and (2) recording
  PR19A/PR19B as the approved Roadmap PR19 slice names. It authorizes
  nothing beyond that. In particular, this exception does **not**
  authorize, and must never be read as authorizing:
  - PR20 (Equipment Master Import) business implementation;
  - PR21 (Legacy Receive and Issue History Import) business implementation;
  - any production legacy-import API implementation;
  - any database schema change;
  - any migration;
  - any backend business-rule change;
  - claiming that the Equipment Master, Receive, or Issue import workflows
    are implemented.

  PR19B's frontend skeleton may represent planned import categories and
  workflow concepts for UX review purposes only; it remains
  **non-authoritative** until reconciled with PR19A's merged, approved
  contract. It does not exempt either slice from ordinary independent
  review, exact-head CI, or Owner merge approval, and it does not
  pre-approve PR19A's eventual design or API contract.
- **Risks:**
  - **Contract divergence risk:** PR19B may be developed against
    provisional assumptions (`frontend/src/types/legacyImport.ts`,
    `legacyImportClient.ts`) that later differ from PR19A's authoritative
    API/domain contract once PR19A is designed.
  - **Branch divergence / integration risk:** because PR19B may progress in
    parallel with PR19A, its branch can diverge from the eventual PR19A
    baseline and require rebase, conflict resolution, or implementation
    changes before it can be considered aligned.
  - **Rework risk:** UI assumptions, mock data shapes, or workflow
    sequencing built into PR19B may need to be modified or discarded
    outright once PR19A's contracts become authoritative.
  - **Premature-completion risk:** the existence of PR19B's UI screens and
    preview category labels (Equipment Master / Receive History / Issue
    History) may be incorrectly interpreted as evidence that Roadmap PR19,
    PR20, PR21, or production legacy-import functionality is complete or
    implemented, when none of it is.
- **Mitigations:**
  - PR19B isolates every mock/provisional contract behind a single named
    seam (`LegacyImportClient`/`MockImportClient`, `types/legacyImport.ts`),
    never scattered inline.
  - PR19B disables real execution outright — no upload, parsing, validation,
    dry-run, or import-confirm action can run.
  - PR19B renders a persistent, visible skeleton banner
    ("ต้นแบบหน้าจอ — ยังไม่มีการนำเข้าข้อมูลจริง") on every screen.
  - PR19B must not claim, in code, tests, comments, or its own PR
    description, that PR20 is complete.
  - PR19B must not claim that PR21 is complete.
  - PR19B must not claim that production legacy-import functionality is
    complete.
  - Mock/provisional behavior must remain clearly and unambiguously
    identifiable as such everywhere it appears (banner, naming, seam
    isolation above) — never silently indistinguishable from real behavior.
  - No production API assumption introduced by PR19B becomes authoritative
    merely by existing in PR19B's code; only PR19A's merged contract is
    authoritative.
  - No backend business rule may be enforced solely by PR19B's frontend
    code — client-side checks in PR19B are UX affordances only, never a
    substitute for server-side enforcement.
  - Contract realignment between PR19B and PR19A's real API is mandatory
    once PR19A is approved, before PR19B (or any follow-up) can be
    considered aligned with production behavior; PR19B must be reconciled
    against the merged PR19A contract before it can be considered complete.
  - Contract/integration tests verifying frontend/backend agreement must be
    added and passing before any production implementation built on PR19B's
    UI is considered ready.
  - Rebase/integration of PR19B against the correct merged PR19A baseline is
    required before PR19B can be finally accepted.
  - Any provisional PR19B behavior found to conflict with PR19A's approved
    contract must be changed or removed in PR19B — PR19A must never be
    distorted or constrained to preserve an obsolete PR19B assumption.
  - An exact-head re-review is required after realignment, the same as any
    other post-fix incremental review.
- **Expiration / Follow-up:**

  This distinguishes two different things that this Exception Record
  governs — they end at different times, and conflating them previously
  made this section internally contradictory once PR19A's design merged
  (Codex finding GOV82-H1R2):

  > The provisional-development permission and the Exception Record have
  > different lifecycles. Provisional-development permission expired when
  > PR19A Design became authoritative. The Exception Record remains open
  > until the provisional PR19B work is reconciled, verified, independently
  > reviewed, and Owner-approved.

  - **Provisional Development Permission: EXPIRED**
  - **Exception Record: CLOSED (2026-08-11) — all seven closure steps
    below are satisfied and recorded.** *(Originally OPEN — pending PR19B
    reconciliation and verification; see Part B below for the closure
    evidence.)*

  ### A. Provisional Development Permission — EXPIRED

  The permission for PR19B to develop against provisional assumptions
  while PR19A had no approved contract to develop against **expired** when
  PR19A's architecture design — its API/session/document model contract —
  was approved and merged (GitHub PR #83, squash SHA
  `38a21e8c6094fcf8686b1ba5ae4807c0aa1bbbf7`, see the PR19A bullet above).
  PR19A is now the source of truth for reconciliation.

  From this point forward:
  - PR19B may no longer rely on the original provisional-development
    exception to introduce **new** behavior based on assumptions that
    conflict with the authoritative PR19A Design.
  - Existing PR19B work must now be evaluated against the authoritative
    PR19A Design, not against the provisional assumptions it was originally
    written against.

  ### B. Exception Record — CLOSED (2026-08-11)

  The Exception Record did **not** close merely because PR19A merged. It
  remained **OPEN**, for governance traceability, until the existing
  provisional PR19B work was reconciled and verified. It closes now that
  **all** of the following are satisfied and recorded:

  1. **PR19B rebased/integrated onto the post-PR19A baseline** — done: the
     reconciliation head `71dc97df583f60c3e9f8bccbbcb2e72b0b7307d5` aligned
     PR19B against the merged PR19A1/PR19A2/PR19A3 contracts.
  2. **Provisional frontend assumptions compared against the merged PR19A
     contracts** — done: `frontend/src/types/legacyImport.ts` and
     `legacyImportClient.ts` were reconciled against the real
     `ImportSessionOut` contract (including `failure_reason` and nullable
     `imported_rows`).
  3. **Conflicting provisional behavior modified or removed** — done: mock
     fixtures were rebuilt around `assertImportSessionInvariants()` /
     `buildDetail()` (`frontend/src/utils/legacyImportInvariants.ts`,
     `frontend/src/services/legacyImportFixtures.ts`) to obey the real
     backend's §5/§9/§12/§13/§16/§18 invariants; `LegacyImportResultSummary`
     was rewritten to render truthful, status-specific outcomes instead of
     a single hardcoded success card.
  4. **Required frontend/backend contract and integration tests added and
     passing** — done: `legacyImportFixtures.test.ts` (37 tests) and
     `LegacyImportResultSummary.test.tsx` (8 tests), plus corrected
     `LegacyImportSessionDetailPage.test.tsx` / `LegacyImportListPage.test.tsx`
     fixtures.
  5. **PR19B passes independent Codex exact-head review** — done: final
     reviewed head `5edf1bfd8de7013eb74f300193456c9e5c0f0332` received
     **APPROVE** after two REQUEST CHANGES rounds (PR80-H1/H2, then
     PR80-H1R) were resolved.
  6. **Required CI passes on that exact reviewed head** — done: CI green
     (6/6) on `5edf1bfd8de7013eb74f300193456c9e5c0f0332`.
  7. **Repository Owner approves PR19B for merge** — done: PR19B merged as
     GitHub PR **#80**, real squash-merge SHA
     `04f5bf5c76b51744981d1cc8072c074e604224e9`.

  **All seven steps above are done and recorded; this Exception Record is
  therefore CLOSED.** See "Roadmap PR19B merged: Exception Record closed;
  Roadmap PR19 fully complete" (new entry, below) for the full evidence
  and review chronology.

  If PR19A materially changes semantics that provisional PR19B work
  assumed, the affected PR19B implementation must be modified to match, or
  that provisional work discarded if reconciliation is not practical.
  **PR19B changes; PR19A does not** — PR19A must never be distorted or
  constrained merely to preserve an obsolete provisional PR19B assumption.

  Roadmap PR19 must not be declared complete until every slice (PR19A and
  its own PR19A1/PR19A2/PR19A3 implementation slices, PR19B, and the
  realignment/governance-sync work that follows) is merged — mirroring the
  PR18F-style final governance synchronization already used for Roadmap
  PR18.

- **PR19B scope statement (binding on PR19B and any later PR19B follow-up):**
  frontend-only; mock/skeleton UI; intended for hospital-user workflow
  review; no file upload to any backend; no Excel/CSV parsing; no
  validation execution; no dry-run execution; no import execution; no
  database or migration change. Its import-category labels (Equipment
  Master / Receive History / Issue History) are preview labels aligned to
  future Roadmap PR20/PR21 scope, pulled forward for workflow-review
  purposes only — they are not an implemented capability and must not be
  read as approving or finalizing PR20 or PR21's own design.
- **PR20/PR21/PR22/PR23/PR24 unchanged:** Verified against
  `docs/audits/04-consolidated-implementation-plan.md` Part D, Group 8, and
  this log's own 2026-07-28 entry above — their objectives, boundaries, and
  dependencies (PR20 depends on PR19; PR21 depends on PR19 and PR20; PR22
  depends on PR19–PR21; PR24 is blocked by PR19–PR23) already matched this
  decision and required no renumbering or reconciliation.
- **Source:** Draft PR #80 (`feature/pr19b-import-frontend-skeleton`,
  branched from `729d1aa2f40db60a6056ecbb5bc1ab8e64e92e52`), this governance
  PR (branch `docs/pr19-import-roadmap-split-governance`, also branched from
  `729d1aa...`), and GitHub PR #83 (`docs/pr19a-legacy-import-design`,
  likewise branched from `729d1aa...`, merged squash SHA
  `38a21e8c6094fcf8686b1ba5ae4807c0aa1bbbf7`) — three genuinely independent
  branches from the same then-latest baseline, confirming in practice that
  "independent-scope" never meant a shared frozen baseline: PR83 did not
  wait for this governance PR to merge, and neither did PR19B. The base
  branch's actual current tip is now `38a21e8...` (PR #83); this governance
  PR has not been rebased onto it (no conflict — PR83 touches only
  `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`, disjoint from this
  PR's files), and this governance PR's own resulting squash SHA becomes the
  next approved base-branch baseline once merged.
- **Status:** Approved governance decision, documentation-only. **Neither
  PR19A nor PR19B is complete or implemented by this entry.** Roadmap PR19
  remains not done; PR19B's own implementation review is tracked
  separately on Draft PR #80. **Update (2026-08-11, this same entry): both
  slices have since merged — PR19A (PR19A1/PR19A2/PR19A3, GitHub PR #84/#85/
  #86) and PR19B (GitHub PR #80, squash SHA
  `04f5bf5c76b51744981d1cc8072c074e604224e9`). Roadmap PR19 (Legacy Import
  Foundation, backend + frontend skeleton) is now fully complete, and the
  Exception Record above is CLOSED.** Concrete production legacy dataset
  import (Equipment Master, Receive History, Issue History) remains
  unimplemented and is future Roadmap PR20/PR21 scope.
- **Consequences:** `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `docs/audits/04-consolidated-implementation-plan.md` (Group 8),
  `knowledge/CHANGE_HISTORY.md`, `knowledge/CONTEXT.md`, and
  `knowledge/PROJECT_MEMORY.md` are updated alongside this entry to record
  the approved split without claiming either slice is complete. **Update
  (2026-08-11):** the same files are updated again, alongside the new
  "Roadmap PR19B merged" entry below, to record both slices' completion.

## Numbering note — read this first

**Roadmap PR number** and **GitHub PR number** are different sequences and must not be conflated:

- **Roadmap PR number** (PR1, PR2, PR3, ...) is the product-sequencing number from `docs/audits/04-consolidated-implementation-plan.md` Part D. It identifies *what* is being built.
- **GitHub PR number** (`#2`, `#14`, `#16`, ...) is simply this repository's sequential Pull Request counter. It identifies *which review thread* a change went through, and does not line up 1:1 with Roadmap PR numbers — governance/infrastructure PRs (Knowledge Layer v2, the CI/AI-review-workflow PR, this Knowledge & Governance Foundation PR) consume GitHub PR numbers without being numbered items in the original 15-PR Roadmap plan.

For example, **GitHub PR #14 implemented Roadmap PR5** (equipment identifiers). It is unrelated to "Roadmap PR14" (Reliability and Performance Hardening, implemented as GitHub PR #46 and #48 across its PR14A/PR14B slices) — see `docs/ROADMAP.md`.

## Roadmap PR5 — Equipment identifier model (BCM Code / Item No)

- **Decision:** Add `bcm_code` and `item_no` as distinct, canonicalized, unique equipment columns; BCM Code is the only manual-search identifier, Item No is QR-lookup-only and excluded from normal operator responses.
- **Reason:** Resolve the identifier model per `knowledge/adr/ADR-002` through `ADR-004`, retiring the earlier "ME Code" placeholder.
- **Source:** GitHub PR #14; squash commit `099f0b8`; migration `0004_equipment_item_no_bcm_code.py`, later hardened by `0005_identifier_hardening.py`.
- **Status:** Merged.
- **Consequences:** Manual search and QR resolution use distinct code paths; Item No is stripped from operator-facing API responses (`knowledge/architecture/api-information-boundaries.md`).

## Governance — Knowledge Layer v2: identifier/QR architecture and authority hierarchy

- **Decision:** Formally resolve the identifier/QR architecture (`knowledge/adr/ADR-001` through `ADR-004`) and establish the repository's Level 1-7 source-of-truth hierarchy in `docs/PROJECT_PLAYBOOK.md`, ahead of Roadmap PR5's implementation reconciling against it.
- **Reason:** An implementation attempt for Roadmap PR5 was opened before this architecture was resolved; the architecture needed to be settled first so the implementation could be reconciled against a stable target rather than a moving one.
- **Source:** GitHub PR #15; squash commit `89b1f1e`; follow-up fix commit `1433be4` (GOV-H1: full-plan "ME Code" sweep; GOV-H2: authority hierarchy correction; GOV-L1: malformed prose).
- **Status:** Merged.
- **Consequences:** `knowledge/` became the authoritative source for equipment scope, identifier model, BCM manual search, and hospital QR identification, per the Playbook's topic-ownership table.

## Roadmap PR6 — Four-state equipment model

- **Decision:** Collapse the equipment status model to exactly four states (`AVAILABLE_AT_POOL`, `ISSUED_TO_WARD`, `UNAVAILABLE_DEFECTIVE`, `DECOMMISSIONED`), adding a `legacy_status` column to preserve prior history.
- **Reason:** Confirmed target model per `docs/audits/04-consolidated-implementation-plan.md` Part A; a fifth "cleaning" state was explicitly rejected (see `docs/ARCHITECTURE_DECISIONS.md`, "No cleaning workflow").
- **Source:** GitHub PR #16; squash commit `9994c27`; migration `0006_equipment_state_model.py`.
- **Status:** Merged, including three review-fix rounds on the same PR before merge:
  - **H1:** Removed the `cleaning` field from the `ReturnRequest` OpenAPI contract — the contract must not expose a concept the system does not track.
  - **H2:** Split dispatch/receipt transitions from manual/administrative status-maintenance transitions into separate transition tables, so manual maintenance can never be used to simulate a dispatch or receipt.
  - **H3:** Closed a direct `AVAILABLE_AT_POOL -> DECOMMISSIONED` skip; decommissioning must pass through `UNAVAILABLE_DEFECTIVE`.
- **Consequences:** See `docs/BUSINESS_RULES.md` ("Four Equipment States", "Dispatch/Return owns transaction lifecycle", "Decommission requires AVAILABLE -> UNAVAILABLE_DEFECTIVE -> DECOMMISSIONED") — all three fix-round findings are now standing business rules, not just review comments.

## Infrastructure — GitHub Actions CI and AI review workflow

- **Decision:** Add required CI (backend dependency install, non-PostgreSQL and PostgreSQL-marked test suites, standalone Alembic upgrade validation, frontend build, whitespace check) and formally document the Claude -> Codex -> Owner review/merge sequence.
- **Reason:** `docs/TECH_DEBT.md` TD-003 ("No required PostgreSQL CI workflow") remained open; Roadmap PR7 was about to begin and needed a reliable, documented CI/review gate first.
- **Source:** GitHub PR #17; squash commit `3a1d30b`; `.github/workflows/ci.yml`; `docs/AI_REVIEW_WORKFLOW.md`.
- **Status:** Merged, including one review-fix round before merge:
  - The PostgreSQL CI job could report green via `pytest.skip()` when the database was unreachable or lacked scratch-database privilege, rather than failing. Fixed with `backend/scripts/postgres_ci_gate.py`, a fail-closed preflight (connect/authenticate/query/scratch-privilege) plus a post-run zero-skips assertion.
  - Added `permissions: contents: read` at the workflow level and `persist-credentials: false` on every checkout step (least privilege; no job needs write access).
- **Consequences:** TD-003 is partially resolved — the required CI workflow now exists and fails closed, but branch protection requiring it has not been enabled (a repository setting, not something a governance PR mutates — see `docs/REPOSITORY_STRATEGY.md`, "Branch protection and ruleset recommendation"). TD-003 should be re-assessed, not silently closed, by whoever next reviews `docs/TECH_DEBT.md`.
- **Limitation discovered during review:** the GitHub Connector used for review submission returned `403 Resource not accessible by integration` when attempting a native `APPROVE`/`REQUEST_CHANGES` review state. See `docs/KNOWN_LIMITATIONS.md` for the two-tier fallback policy this discovery led to (formal browser-submitted `COMMENTED` review preferred; PR Conversation comment as a last resort only). **GitHub-evidence-verified correction:** PR17's own review cycle used the formal fallback, not the last-resort one — both of its reviews (`#pullrequestreview-4731741895` and `#pullrequestreview-4732018565`) are Pull Request Review objects with `state: COMMENTED`, submitted through an authenticated browser session, each with a body stating the substantive decision ("REQUEST CHANGES" then "Substantive decision: APPROVE"). GitHub's PR-Conversation-comments API for PR17 returns zero results — no top-level Conversation comment was ever posted for that review flow. An earlier version of this entry incorrectly described PR17's workaround as a PR Conversation comment; that was wrong and is corrected here.

## Governance — Knowledge & Governance Foundation (this PR)

- **Decision:** Add a compact, current-state documentation/knowledge layer (`docs/PROJECT_WORKFLOW.md`, `BUSINESS_RULES.md`, `DECISION_LOG.md`, `ROADMAP.md`, `REVIEW_CHECKLIST.md`, `KNOWN_LIMITATIONS.md`; `knowledge/PROJECT_MEMORY.md`, `CONTEXT.md`, `CHANGE_HISTORY.md`) that summarizes and cross-references the existing Governance Pack v1.0, rather than replacing it.
- **Reason:** The existing hierarchy (`docs/PROJECT_PLAYBOOK.md` Levels 1-7) is detailed and authoritative but requires reading several documents to reconstruct current state; a single fast-onboarding layer reduces the risk of a future AI session acting on stale or incomplete context.
- **Source:** This PR; branch `docs/pr18-knowledge-governance-foundation`; baseline `3a1d30b4560f77867dfe36e925c1f3ef97d71596`.
- **Status:** Draft, pending review, after multiple Codex review-and-fix rounds. Each round's findings are summarized below in order; see the PR's own review history for exact per-round detail rather than relying on a count here, which is not kept current.
  - **Round 1:** `docs/BUSINESS_RULES.md` presented the approved target `OPEN`/`CLOSED` transaction model (Roadmap PR7) as already implemented. Fixed to separate current implementation (`borrowed`/`returned`/`overdue`, required `borrower_name`, nullable `due_at`/`ward_id`) from the approved target, with an explicit instruction not to implement PR7 ahead of its assigned order. Cleaning wording ("performed during receipt") overstated ordering; fixed to state cleaning may occur before or after the receipt record, is never a state, and needs no separate workflow. `docs/KNOWN_LIMITATIONS.md` used unsupported "silently downgrade" wording for the GitHub connector's review-submission behavior; fixed to describe the actual observed `403` failure. Wording implying GitHub enforces CI as a merge gate was clarified: CI is required by the documented process, not by branch protection, which is not yet enabled. Added the Knowledge Update Policy (this section's own list of files) to `docs/PROJECT_WORKFLOW.md` and `docs/REVIEW_CHECKLIST.md`.
  - **Round 2:** Round 1's own fallback description still conflated a formal browser-submitted `COMMENTED` review with a plain PR Conversation comment, and `knowledge/CONTEXT.md`/`knowledge/PROJECT_MEMORY.md` still contained the original "silently downgrade" wording untouched. Corrected to a two-tier policy across every affected file: a formal `COMMENTED` review submitted through an authenticated browser session is the preferred fallback and does satisfy independent-review evidence; a PR Conversation comment is a last-resort, incomplete status report used only when both connector and browser review submission are unavailable, and must never be treated as completed review evidence by itself.
  - **Round 3:** This entry's own PR17 history (above, "Infrastructure — GitHub Actions CI and AI review workflow") incorrectly described PR17's review workaround as a PR Conversation comment. GitHub evidence (the Reviews and Conversation-comments APIs) shows PR17 actually used two formal `COMMENTED` Pull Request Reviews and zero Conversation comments; corrected. The PR description was also updated to match the current verified wording and to record the CI result for the reviewed head.
- **Consequences:** Every new file is written as a summary that cites its authoritative source and defers to it on conflict — see each file's own "Authority" line. `docs/ARCHITECTURE_GUARDRAILS.md` gained two invariants (no new identifiers, no bypassing dispatch/receipt services) that were true in practice but not previously written down. `AGENTS.md` was trimmed to reference this layer instead of embedding long-form guardrail rationale.

## Roadmap PR7 — Transaction lifecycle model (OPEN/CLOSED)

- **Decision:** Rename `BorrowTransaction.status` from the three-value `borrowed`/`returned`/`overdue` field to an exactly-two-value `TransactionStatus` domain model, `OPEN`/`CLOSED` (persisted lowercase `"open"`/`"closed"`), mirroring `EquipmentStatus`'s `(str, enum.Enum)` shape from Roadmap PR6. `app.crud.transaction.create()` is the sole opener (relies on the column default); a new `app.crud.transaction.close()` is the sole closer; both are called only from `app.services.borrow_service`. A nullable `legacy_status` column preserves history: a row that genuinely had a pre-PR7 value (`borrowed`/`returned`/`overdue`) keeps that exact value; a row already `open`/`closed` before the migration ran (no real pre-PR7 value exists) instead gets a canonical downgrade-compatibility marker equal to its own status — see Round 2 below for why this distinction exists and how it's made unambiguous.
- **Reason:** `docs/HOSPITAL_DOMAIN_MODEL.md`'s confirmed workflow has never included an "overdue" *state*, only `OPEN`/`CLOSED`. This closes the current-vs-planned gap that `docs/BUSINESS_RULES.md` and `knowledge/PROJECT_MEMORY.md` explicitly flagged after Roadmap PR18.
- **Scope note:** This is a deliberate "7a"-style subset of `docs/audits/04-consolidated-implementation-plan.md` Part D's full Roadmap PR7 entry — that plan itself recommends splitting PR7 into a lifecycle-model slice and a `dispatch_type`/`routine_round`/ward-required/field-cleanup slice "if the reviewing team prefers smaller units." `dispatch_type`, `routine_round`, making `ward_id` required, and removing `borrower_name`/`due_at` from the write path remain unimplemented and open for a later PR. See `knowledge/adr/ADR-005-transaction-model.md`'s Context for the full reasoning.
- **Source:** Branch `feature/pr7-transaction-model`; baseline `f4146b380f2fe182516db386de328c2633f72a5f` (Roadmap PR18 squash merge); migration `0007_transaction_lifecycle.py`; `knowledge/adr/ADR-005-transaction-model.md`.
- **Status:** Merged (GitHub PR #19, squash SHA `4041cd2aec412c94f730285d7ba4635e00b095bd`), after two Codex REQUEST_CHANGES rounds (below).
- **Round 1 (Codex REQUEST_CHANGES):**
  - **BLOCKER — notification amplification:** the original implementation kept `app.worker.scheduler.check_overdue_returns`, an hourly job that re-selected every OPEN, `due_at`-passed transaction and created a fresh notification for it on every tick, with no de-duplication — a transaction open and overdue for a month would generate roughly 720 duplicate notifications. The approved MVP business model has no due-date/overdue workflow at all. Fixed by removing the job and its scheduler registration entirely (not by deduplicating a deprecated feature) — see `app/worker/scheduler.py` and `tests/test_borrow.py`'s `test_scheduler_never_registers_the_disabled_overdue_job` / `test_repeated_scheduler_restarts_create_zero_overdue_notifications`.
  - **API contract corrections:** `frontend/src/types/index.ts`'s `TransactionOut.status` still declared `"borrowed" | "returned" | "overdue"`; corrected to `"open" | "closed"`. `docs/03-api-specification.md` and `docs/02-database-schema.md` (both marked "Legacy design reference") still showed the old status literals in example payloads/DDL; corrected to `open`/`closed`. Genuinely historical audit reports (`docs/audits/01-*`, `02-*`, `03-*`) were left untouched — they are dated point-in-time findings about the pre-PR7 code, not live contracts.
  - **Migration 0007 schema convergence:** the pre-PR7 ORM model declared `status` as `String(20)`; because `0001_initial.py` builds its schema from *today's* `Base.metadata` (`docs/TECH_DEBT.md` TD-002), a database whose `0001` ran before this PR's model change got a physical `VARCHAR(20)` column that migration 0007's original version never narrowed — while a database whose `0001` ran after this PR's model change got `VARCHAR(10)` directly. Fixed: `0007`'s `upgrade()` now narrows `status` to `VARCHAR(10)` unconditionally after the remap is verified; `downgrade()` widens it back to `VARCHAR(20)`. New tests assert the resulting width on both a fresh-schema path and a simulated pre-PR7-width upgrade path, and after downgrade.
  - **Migration rollback documentation:** the docstring incorrectly claimed a row originally `overdue` would downgrade-restore to `borrowed`; the executable code has always restored the literal `legacy_status` value (`overdue` stays `overdue`). Docstring corrected to match the code — no behavior change.
  - **Future-OPEN collision preflight:** the pre-migration partial unique index only ever guarded `status = 'borrowed'` rows, never `overdue` ones, so a database could hold one `borrowed` row and one or more `overdue` rows for the same `equipment_id` — remapping both to `open` would collide on the new unique index. `0007`'s `upgrade()` now detects any `equipment_id` with more than one `borrowed`/`overdue` row before writing anything and aborts naming the affected equipment IDs; new PostgreSQL tests cover both the colliding and the ordinary single-row case.
- **Round 2 (Codex REQUEST_CHANGES):**
  - **MAJOR 1 — collision preflight incomplete:** Round 1's preflight only counted `borrowed`/`overdue` rows, but `0007` explicitly leaves a pre-existing `open` row untouched (target-domain passthrough, see preflight step 1) — a database with e.g. one legacy `borrowed` row *and* one already-`open` row for the same `equipment_id` would still collide on the new unique index, uncaught. Fixed: the preflight set (`FUTURE_OPEN_STATUSES`, was `OPEN_EQUIVALENT_LEGACY_STATUSES`) now includes `open` itself — every value that will read as `open` post-migration, not just the two legacy ones. New PostgreSQL tests cover `borrowed`+`open`, `overdue`+`open`, two pre-existing `open` rows for the same equipment (the source schema at revision 0006 permits creating this fixture directly, since the old index never constrained `open` at all), and the single-row success case.
  - **MAJOR 2 — upgrade/downgrade policy inconsistency:** a row already `open`/`closed` before `0007` ran got a NULL `legacy_status` (no entry in `LEGACY_STATUS_MAP`), which meant `upgrade()` could succeed for that database while `downgrade()` — which aborts on any NULL `legacy_status` — could never subsequently run, even with zero genuinely new writes since the upgrade. Resolved with one explicit, documented policy (see the Decision line above and this migration's docstring, "Target-state compatibility policy"): after the legacy remap, every row whose `legacy_status` is still NULL gets `legacy_status` set to its own current `status` — a canonical compatibility marker, never a value from `LEGACY_STATUS_MAP`'s keys (`borrowed`/`returned`/`overdue`), which is exactly what makes a marker distinguishable on read from a genuine preserved legacy value (`legacy_status IN ('open','closed')` = marker; `legacy_status IN ('borrowed','returned','overdue')` = real history). Downgrade code required no change — it already restores `status = legacy_status` verbatim, which now correctly reproduces every row's true pre-migration state, marker or not. The NULL-`legacy_status` abort still fires, unweakened, for a row genuinely created after `0007`'s upgrade (the OPEN/CLOSED-only application never writes `legacy_status`). New PostgreSQL tests cover a pre-existing `open` row and a pre-existing `closed` row each surviving a full upgrade→downgrade round trip with no fabricated history, a single migration run mixing a genuine-legacy row and a target-domain row, and confirmation that a genuinely-new post-upgrade row still fails downgrade as before.
- **Consequences:** See `docs/BUSINESS_RULES.md` ("Dispatch/Return owns transaction lifecycle") and `docs/DOMAIN_MODEL.md` ("Transaction") for the resulting standing rules. The partial unique index enforcing "at most one OPEN transaction per equipment" (`idx_tx_one_active_borrow`) was redefined in the same migration against the new `status = 'open'` predicate. Equipment State Model (`app/models/equipment.py`, Roadmap PR6) is unmodified by this decision. Concurrent-receipt protection (two simultaneous receipts racing on the same OPEN transaction) remains out of scope here and stays Roadmap PR8's explicit responsibility. The OPEN/CLOSED business rule itself (`docs/BUSINESS_RULES.md`) is unchanged by either review round — both rounds are migration-internal correctness fixes, not new business rules.

## Roadmap PR7 (7b slice) — dispatch type, routine round, and write-path cleanup

- **Decision:** Complete Roadmap PR7's remaining scope left out of the 7a lifecycle slice above. Add `DispatchType` (`routine_round`/`on_demand`) and `RoutineRound` (`06:00`/`11:00`/`15:00`/`21:00`) domain enums to `BorrowTransaction`, mirroring `TransactionStatus`/`EquipmentStatus`'s `(str, enum.Enum)` shape and `values_callable` persistence technique. `app.schemas.transaction.BorrowRequest` now requires `ward_id` and `dispatch_type` for every new dispatch, requires `routine_round` exactly when `dispatch_type == routine_round` (rejected via a `model_validator`), and no longer declares `borrower_name`, `due_at`, or `quantity` as accepted fields at all. `TransactionOut` drops `due_at` entirely and makes `borrower_name` nullable (still returned, as read-only history). Migration `0008_dispatch_fields.py` adds the two new nullable columns plus three CHECK constraints (`ck_borrow_transactions_dispatch_type`, `ck_borrow_transactions_routine_round`, `ck_borrow_transactions_routine_round_consistency`) and relaxes `borrower_name` to nullable at the database level.
- **Reason:** `docs/audits/04-consolidated-implementation-plan.md`'s confirmed-requirements table specifies exactly this two-value dispatch-type domain and four-value fixed routine-round schedule; the same acceptance criteria are repeated in `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §12. `ward_id`-required and the `borrower_name`/`due_at`/`quantity` write-path removal complete the confirmed target contract the 7a slice deliberately deferred (see that entry's "Scope note" above).
- **Enum value sourcing:** Both enums use only values confirmed in the source-of-truth audit documents — no value was invented from memory. The four routine-round values are the literal clock times themselves; no named label (e.g. "morning") is confirmed anywhere, so none was introduced. `docs/HOSPITAL_DOMAIN_MODEL.md` notes these fixed times are an explicit MVP simplification, to be replaced by a separately scoped, not-yet-scheduled future "Shift Sessions" change — this PR does not anticipate or partially implement that future model.
- **Historical-data compatibility strategy:** This migration is purely additive — `dispatch_type`/`routine_round` are brand-new nullable columns with no prior value domain to remap, so every existing row trivially satisfies every new CHECK constraint (`dispatch_type IS NULL AND routine_round IS NULL`) and there is no preflight-abort path on upgrade, unlike migration 0007's legacy-status remap. An existing row's `ward_id` is never auto-assigned; `borrower_name`/`due_at`/`quantity` existing values are preserved unmodified and remain readable (`borrower_name` via `TransactionOut`; `due_at`/`quantity` via `app.services.report_service`, which reads both directly from the ORM row). Downgrade mirrors migration 0007's `legacy_status` guard: restoring `borrower_name` to `NOT NULL` is preflighted and aborts, naming the affected row count, if any row has a NULL `borrower_name` (only possible for a dispatch created after this migration's upgrade, under a contract that no longer supplies one) — it never fabricates a value.
- **Source:** Branch `feature/pr20-transaction-fields`; baseline `4041cd2aec412c94f730285d7ba4635e00b095bd` (Roadmap PR7 7a slice squash merge, GitHub PR #19); migration `0008_dispatch_fields.py`; `knowledge/adr/ADR-005-transaction-model.md`.
- **Status:** Merged (GitHub PR #20, squash SHA `d0e888f3095c9a794928a9bd7d68b60907654522`), after one Codex REQUEST_CHANGES round (below).
- **Round 1 (Codex REQUEST_CHANGES):**
  - **MAJOR 1 — removed request fields were silently accepted:** `BorrowRequest` relied on Pydantic/FastAPI's default behavior of silently ignoring unrecognized fields, so a caller could still send `borrower_name`/`due_at`/`quantity` with no error at all — not the same as "removed from the contract." Fixed: `BorrowRequest` (only, not a global `BaseModel` change) now sets `model_config = {"extra": "forbid"}`, so all three are rejected with a 422, exactly like a missing required field. Verified with a parameterized API test asserting 422 plus zero side effects (no transaction, no equipment status change, no audit row) for each field.
  - **MAJOR 2 — migration tests did not reproduce the real pre-migration schema:** The original `test_migration_0008_*` historical-data tests inserted rows after upgrading only to `0007_transaction_lifecycle`, but `docs/TECH_DEBT.md` TD-002 means `0001_initial.py` builds from *today's* live `Base.metadata` — so that "0007" database already had `dispatch_type`/`routine_round` columns and a nullable `borrower_name` from `0001` onward, which real production history at revision 0007 never had. Fixed: the tests were rewritten into one comprehensive test that reconstructs the actual pre-0008 schema by running migration 0008's own real `downgrade()` DDL (upgrade to head, then downgrade to 0007 — raw `ALTER TABLE`, no ORM-metadata dependency), inserts historical rows against that reconstructed schema, upgrades, verifies `ADD COLUMN`/`DROP NOT NULL`/CHECK enforcement/historical preservation, downgrades, upgrades again, and compares the resulting schema against a genuinely fresh-head snapshot.
  - **MAJOR 3 — invalid ward reference misclassified as an equipment conflict:** `borrow_service.borrow()` caught every `IntegrityError` from `transaction_crud.create()`, including a bad `ward_id` foreign-key reference, and blanket-mapped it to 409 `EquipmentNotAvailableError` ("Equipment was just borrowed by someone else") — misleading for a request that never conflicted with anything. Fixed: `ward_id` is now proactively validated via the existing `ensure_referenced_row_exists` helper (the same mechanism `app.api.v1.equipment`/`master_data` already use for their own foreign-key fields), raising 400 `INVALID_INPUT` — the codebase's existing established "bad reference" style, not a new 404/422 convention. `app.core.db_errors._classify` was made public (`classify_integrity_error`) so the remaining `IntegrityError` handler only maps a genuine `idx_tx_one_active_borrow` unique-index collision to the equipment-conflict response; anything else raises `InvalidInputError`. Verified with a PostgreSQL-backed API test.
- **Consequences:** See `docs/BUSINESS_RULES.md` ("Dispatch/Return owns transaction lifecycle") and `docs/DOMAIN_MODEL.md` ("Transaction") for the resulting standing rules, and `docs/ROADMAP.md` for the updated PR7 status (now fully merged, both slices). `frontend/src/pages/BorrowPage.tsx` gained a required ward selector (previously optional) and dispatch-type/conditional routine-round selectors, and lost its borrower-name input — a minimum functional form change, not the full terminology/workflow redesign planned for Roadmap PR11. `frontend/src/pages/ReturnPage.tsx` received a one-line conditional-display fix for the now-nullable `borrower_name`, not a redesign. Concurrent-receipt protection (Roadmap PR8) remains unimplemented and is explicitly still required before pilot deployment — this PR does not touch it.

## Roadmap PR8 (PR8A slice) — Atomic receipt concurrency guard

- **Decision:** Close concurrent-receipt protection (two simultaneous receipts racing on the same OPEN transaction), left open by both slices of Roadmap PR7, at the database level only. `app.crud.transaction.close()` no longer performs an unconditional `UPDATE` guarded solely by a prior Python `status` read; it now performs a single conditional `UPDATE borrow_transactions SET status = 'closed', ... WHERE id = :id AND status = 'open'` and returns a `bool` decided by the statement's affected rowcount (`rowcount == 1` = winner) instead of the mutated ORM object. `app.services.borrow_service.return_equipment()` keeps its existing Python `status != OPEN` pre-check only as a fast-path for a genuine sequential repeat request (not the concurrency guard itself), then calls `close()`: on `False` (loser), the transaction is rolled back before any equipment-status change, status-history row, or audit row is written, and the existing `TransactionAlreadyReturnedError` (409 `TRANSACTION_ALREADY_RETURNED`) is raised — no new error code was introduced. On `True` (winner), the stale in-memory ORM object is explicitly `db.refresh()`d from the persisted row before the equipment transition and response are built, so the response always reflects committed state. The single-commit-after-both-writes pattern from the existing mandatory-audit-atomicity rule is unchanged.
- **Reason:** `docs/audits/04-consolidated-implementation-plan.md` Part D's full Roadmap PR8 entry ("Atomic Single-Operation Equipment Receipt with concurrency guard") requires exactly one winner among racing receipt requests, with zero business side effects for every loser. The pre-existing Python `status` pre-check alone cannot guarantee this under genuine concurrency (two requests can both observe `OPEN` before either writes); only a single conditional `UPDATE` decided by affected rowcount is atomic at the database level.
- **Scope note:** This is a deliberate "8A"-style subset of Part D's full Roadmap PR8 entry, split during implementation planning (`docs/design/PR8_IMPLEMENTATION_PLAN.md`, design-only, uncommitted) following the same PR7a/PR7b precedent ("if the reviewing team prefers smaller units"). PR8A is the database-level concurrency guard only. **PR8B — narrowing the `condition` field to the confirmed binary usable/defective outcome, and distinguishing a race-loss rejection from a genuine repeat-request rejection — is not part of this decision, remains deferred, and has not been started.** No API contract, schema, or frontend change is part of this decision.
- **Source:** Branch `feature/pr8a-atomic-receipt`; baseline `a3085150eabc135322d45c89c16318f0b839a6a3` (post-PR21-24 governance sync, GitHub PR #25); `docs/design/PR8_IMPLEMENTATION_PLAN.md`.
- **Status:** Merged (GitHub PR #26, squash SHA `4820dbaa683f4cb80732406892b7708d2e242d85`), after one Codex REQUEST_CHANGES round (below).
- **Round 1 (Codex REQUEST_CHANGES):** The production concurrency algorithm (a single conditional `UPDATE ... WHERE id = :id AND status = 'open'`, decided solely by affected rowcount) was already correct as submitted. Round 1's findings were about strengthening the deterministic *proof* of that correctness under PostgreSQL testing, not about correcting the concurrency algorithm itself:
  - **HIGH — concurrency matrix did not deterministically force contention:** The original concurrency test matrix issued concurrent requests via plain `asyncio.gather()`, which does not guarantee that multiple requests actually race inside the conditional `UPDATE`'s contested window — a scheduler could serialize them without ever exercising genuine contention, leaving the claim of "exactly one winner under real concurrency" unproven. Strengthened: added an `asyncio.Barrier`-based test-only synchronization wrapper around `transaction_crud.close()` that forces every request in a bounded group to independently observe `OPEN` before any of them proceeds to the real conditional `UPDATE`, so the test provably exercises the contested window rather than merely hoping for it.
  - **MEDIUM — identical request payloads could not prove winner identity or exclude loser overwrites:** Concurrent requests originally used identical or indistinguishable payloads, so a passing test could not actually identify which request won, nor rule out a loser's data silently overwriting the winner's persisted state. Strengthened: added zero-padded unique per-request markers (e.g. `race-marker-003`) plus verification of the persisted row after the race, confirming exactly one winner's marker is present and no loser-side value leaked through.
  - Matrix: the PostgreSQL matrix covers 1, 2, 5, 10, and 50 requests. The 1-request case verifies normal receipt behavior with no concurrency involved. The 2/5/10 cases synchronize the complete burst via the barrier, so every request in those bursts genuinely contends. The 50-request case synchronizes only a bounded subset (below the test engine's default connection-pool capacity) to prove genuine conditional-`UPDATE` contention without exhausting the connection pool; requests outside that synchronized subset may observe either `RECEIPT_RACE_LOST` or `TRANSACTION_ALREADY_RETURNED`, since the test still issues one HTTP burst.
- **Consequences:** Concurrent-receipt protection is no longer an outstanding pilot blocker. No API contract, schema, or frontend change resulted from this decision. `docs/ROADMAP.md` records PR8A as the Completed-table entry and PR8B as still Planned — **Roadmap PR8 as a whole is not complete until PR8B also merges.**

## Roadmap PR8 (PR8B slice) — Receipt outcome contract narrowing

- **Decision:** Replace the receipt endpoint's pre-PR8B four-value free-form `condition` string (`available`/`pm`/`calibration`/`repair`) with a single frozen business term, `receipt_outcome`, restricted to exactly two values: `usable` and `defective` (`ReceiptOutcome`, `app/models/transaction.py`) — the confirmed domain vocabulary `docs/HOSPITAL_DOMAIN_MODEL.md` already used ("receipt outcome: usable"/"receipt outcome: defective"). `ReturnRequest.condition` is removed entirely, not kept alongside a compatibility alias (`ReturnRequest` now also sets `extra: "forbid"`, so a caller still sending `condition` gets a hard 422, mirroring `BorrowRequest`'s Roadmap PR7b precedent). The backend alone maps `receipt_outcome` to an `EquipmentStatus` (`RECEIPT_OUTCOME_TO_STATUS`, `backend/app/services/borrow_service.py`: `usable -> AVAILABLE_AT_POOL`, `defective -> UNAVAILABLE_DEFECTIVE`) — the frontend must never submit a lifecycle state directly. No database migration: `BorrowTransaction.condition_on_return` (the underlying column) is unchanged and still holds genuine pre-PR8B historical values. The response splits into two mutually-exclusive, strictly-typed fields: `TransactionOut.receipt_outcome` (`ReceiptOutcome | None` — a real enum, emitted as an enum in the OpenAPI schema, never a legacy value) and `TransactionOut.legacy_condition_on_return` (`str | None` — the raw pre-PR8B value, when one exists, preserved verbatim and never translated into the new domain).
- **Reason:** `docs/audits/04-consolidated-implementation-plan.md` Part D's full Roadmap PR8 entry, and `docs/design/PR8_IMPLEMENTATION_PLAN.md`'s PR8A/PR8B split, both name "the receipt `condition` field is not the confirmed binary outcome" as an open contract-narrowing gap — the pre-PR8B contract accepted four equipment-status-shaped strings, collapsed to two statuses only inside an internal dict lookup, with nothing at the type level preventing a future caller/typo/new string from being silently misclassified. A binary, typed, business-named contract closes that gap and enforces the frontend/backend separation of concerns `docs/ARCHITECTURE_GUARDRAILS.md` already requires ("Do not bypass the dispatch/receipt services to change equipment status").
- **Scope note:** This decision implements the receipt **contract-narrowing** scope only. The distinguishable race-loss-vs-genuine-repeat error message/code is out of scope entirely and is now named its own separately-tracked slice, **Roadmap PR8 (PR8C slice)** (not started — see Round 1 below and `docs/ROADMAP.md`); both causes still share `409 TRANSACTION_ALREADY_RETURNED` until PR8C lands. This decision itself did not touch the frontend (`frontend/src/services/borrow.ts`/`types/index.ts`/`pages/ReturnPage.tsx`) or any authentication/authorization behavior — both were explicitly out of the assigned task's scope; a follow-up frontend change (GitHub PR #29, see Status below) adopted `receipt_outcome` and was deployed together with this backend (no compatibility layer was kept — see Round 1, finding 1). See `knowledge/adr/ADR-006-receipt-outcome-contract.md` ("Not decided here") for the full statement of what remains open (PR8C).
- **Source:** Baseline `4820dbaa683f4cb80732406892b7708d2e242d85` (Roadmap PR8A squash merge, GitHub PR #26); `docs/design/PR8_IMPLEMENTATION_PLAN.md`; `knowledge/adr/ADR-006-receipt-outcome-contract.md`.
- **Status:** Merged (backend: GitHub PR #28, squash SHA `da4d76a640548e5a1d38ff3d7690695f950c85fe`; frontend follow-up: GitHub PR #29, squash SHA `d3e027b5a4ee7d99b38dfd0d263dc460c74eb5c5`), after one Codex review round on each PR (backend round below; frontend review not itemized in this entry). Both were deployed together per the coordinated-release requirement in ADR-006 Decision 1. `docs/TECH_DEBT.md` TD-006, which tracked the frontend/backend gap, is now `Closed`.
- **Round 1 (Codex review):**
  - **Finding 1 — confirm no deployed client depends on `condition`; document the deployment consequence explicitly.** The original ADR asserted "no external client is known to depend on the old field name" without citing supporting evidence, and did not state the practical deployment consequence of breaking the contract with no compatibility layer. Addressed: `docs/ARCHITECTURE_DECISIONS.md`'s "Browser-first application" decision is now cited as the evidence (no native app shell, `frontend/` is the only client, no third-party/external integration documented anywhere in the repository); ADR-006 Decision 1 and `docs/api/receipt.md` now state explicitly that the backend and the follow-up frontend change **must be deployed together**, not independently, since the breaking change has exactly one known consumer and no compatibility layer exists to bridge a staggered rollout.
  - **Finding 2 — response contract was not semantically binary.** `TransactionOut.receipt_outcome` was typed `str | None` and could read back a genuine pre-PR8B legacy value (`available`/`pm`/`calibration`/`repair`) for an old transaction, contradicting the field's own binary contract — a client parsing it as strictly `usable`/`defective` could receive an unrecognized third shape. Fixed: `receipt_outcome` is now `ReceiptOutcome | None` (`None` for both "not yet received" and "received before this contract"), and a new, separate, mutually-exclusive field, `legacy_condition_on_return: str | None`, carries the raw pre-PR8B value when one exists — never translated or backfilled into the new domain, mirroring `BorrowTransaction.legacy_status`'s existing "distinct field, never fabricated" precedent. New serialization tests cover both a pre-PR8B legacy transaction and a post-PR8B transaction through `TransactionOut.model_validate`.
  - **Finding 3 — OpenAPI/TypeScript verification.** Fixed as a consequence of finding 2: `receipt_outcome`'s new `ReceiptOutcome | None` type is emitted as an enum reference in the generated OpenAPI schema, not an unconstrained string. This repository has no OpenAPI-to-TypeScript code generation pipeline (`frontend/` types are hand-authored) — there is no generated client to verify; `docs/TECH_DEBT.md` TD-006's resolution criteria was updated to require the follow-up frontend PR's hand-authored `receipt_outcome` type to be a `"usable" | "defective"` union, not a plain `string`.
  - **Finding 4 — ambiguous PR8 completion.** The original ADR left the race-vs-repeat gap as an unnamed "other half" of PR8B's description, risking Roadmap PR8 being read as complete once PR8B alone merged. Fixed: that gap is now explicitly named Roadmap PR8 (PR8C slice) in `docs/ROADMAP.md`'s Planned table and "PR8 note", `knowledge/CONTEXT.md`, and ADR-006 — Roadmap PR8 requires PR8A, PR8B, **and** PR8C, all three, to be considered complete.
- **Consequences:** `docs/api/receipt.md` and `docs/api/ERROR_CODES.md` are rewritten to document the frozen, current contract (no longer describing a "pre-PR8" contract), including the two-field `receipt_outcome`/`legacy_condition_on_return` response split. `docs/DOMAIN_MODEL.md` and `docs/BUSINESS_RULES.md` gain cross-references to `knowledge/adr/ADR-006-receipt-outcome-contract.md`. `docs/TECH_DEBT.md` gained TD-006, recording that between this PR's merge and the follow-up frontend PR's merge (#29, which adopted `receipt_outcome` as a `"usable" | "defective"` union), the *repository* temporarily contained a backend revision and a frontend revision that were contract-mismatched and could not be deployed independently — a known, deliberately accepted condition, not an oversight. The coordinated-release requirement meant the two were deployed together, so this repository-level mismatch never became a deployment-level one: coordinated deployment prevented a production outage. TD-006 is now `Closed`. `docs/ROADMAP.md` at the time tracked Roadmap PR8 as three required slices (PR8A/PR8B/PR8C — PR8C not yet started as of this decision; see the PR8C entry below for its completion). No equipment lifecycle state, identifier model, or business rule outside the receipt request/response contract itself changed.

## Roadmap PR8 (PR8C slice) — Race-loss-vs-genuine-repeat receipt rejection

- **Decision:** A losing receipt request (Roadmap PR8A's conditional-close guard) now surfaces one of two distinguishable, stable, machine-readable `code`s in its `409` response instead of always reusing `TRANSACTION_ALREADY_RETURNED`: the existing `TRANSACTION_ALREADY_RETURNED` (`backend/app/core/exceptions.py`) for a genuine sequential repeat — the transaction's `status` was already not `OPEN` when the request evaluated it — and a new `ReceiptRaceLostError` (code `RECEIPT_RACE_LOST`) for a request whose own read observed the transaction as `OPEN` but whose conditional-close UPDATE then lost the race to a concurrent request. Both share HTTP `409` (both are conflicts with current state); only `code`/`detail` differ. `app.services.borrow_service.return_equipment()`'s existing Case A (genuine repeat) and Case B (lost race) branches — already split by PR8A's own guard — now each raise a distinct exception class instead of sharing one. `frontend/src/services/api.ts` gains `apiErrorCode(error)`, and `ReturnPage.tsx` branches on that `code` (never on free-text `detail`) to show a duplicate-receipt message or a distinct race-condition message, falling back to the generic message for any other code.
- **Reason:** `docs/design/PR8_IMPLEMENTATION_PLAN.md` Part G.2 and `knowledge/adr/ADR-006-receipt-outcome-contract.md`'s "Not decided here" both named this as Roadmap PR8's remaining, explicitly deferred gap: a losing request's message conflated "you made a mistake" (a genuine repeat) with "you lost a timing race" (no fault of the requester), which is misleading and gives the operator the wrong recovery instruction (retry vs. refresh).
- **Scope note:** Contract-narrowing/error-distinguishing scope only — no lifecycle state, database schema, migration, or `receipt_outcome` request-contract change. This closes the last of Roadmap PR8's three slices; PR8A (concurrency guard) and PR8B (contract narrowing) were already merged. **Roadmap PR8, as a whole, is now complete.**
- **Codex review round 1 findings, addressed before merge:**
  - **Neutral wording.** The initial `RECEIPT_RACE_LOST` message/frontend copy read "someone else"/ผู้อื่น, which overclaims that another *person* caused the conflict — the backend has no evidence of that; the winning request could be the same user double-clicking, a browser/network retry, or a different staff member, and `received_by_user_id` is never compared between the two requests. Fixed: backend message is `"Another receipt request completed first. Refresh to see the current record."`; Thai frontend copy is `"มีคำขอรับเครื่องอื่นดำเนินการสำเร็จก่อน กรุณารีเฟรชเพื่อดูข้อมูลล่าสุด"`. Code and HTTP status unchanged.
  - **Concurrency test strength.** The 50-request PostgreSQL burst test (`test_concurrent_receipt_burst_produces_exactly_one_winner_on_postgres`) originally only asserted every loser's code was one of the two valid codes above the barrier-synchronization cap, which didn't prove the synchronized subset actually raced the real conditional UPDATE. Fixed: the barrier wrapper now records which specific requests (by unique marker) crossed the barrier, and the test asserts at least `barrier_size - 1` of that exact subset lost via `RECEIPT_RACE_LOST` — proving genuine contention was exercised, not merely that some 409 happened. At or under the barrier cap (concurrency 2/5/10), every loser is asserted to be `RECEIPT_RACE_LOST` exactly, since the entire burst is synchronized.
- **Source:** Branch `feature/pr8c-race-vs-repeat-error`; baseline `4af6a4c623f24718f37241105c90425276e5ce7a` (post-PR8B documentation sync, GitHub PR #30).
- **Status:** Merged (GitHub PR #31, squash SHA `f923f0aec8aa79fb4c33d2c1b0c05c08a057fe17`), after one Codex review round (the two findings above).
- **Consequences:** `docs/api/receipt.md` and `docs/api/ERROR_CODES.md` document `RECEIPT_RACE_LOST` alongside `TRANSACTION_ALREADY_RETURNED`. `knowledge/CHANGE_HISTORY.md` gains an entry recording the distinguishable-code change. Backend tests: a deterministic SQLite test proves the race-loss branch and zero side effects (transaction stays `OPEN`, equipment status unchanged, no audit row) without needing real concurrency; the real-PostgreSQL burst test proves the same property across the 1/2/5/10/50 matrix — the 1-request case verifies normal receipt behavior with no concurrency, the 2/5/10 cases synchronize the complete burst, and the 50-request case synchronizes a bounded subset to prove conditional-`UPDATE` contention without exhausting the connection pool — with zero silent skips (`scripts/postgres_ci_gate.py assert-no-skips`). `docs/ROADMAP.md` now records all three PR8 slices as merged and Roadmap PR8 as fully complete — this is the terminal entry for Roadmap PR8.

## Roadmap PR9 — Audited ward correction (PR9A/PR9B slices)

- **Decision:** Implement a dedicated, audited action to correct a transaction's recorded destination ward — never a generic transaction PATCH, never ward-transfer or current-location tracking — split into a backend slice (PR9A) and a frontend slice (PR9B), following the same lettered-slice precedent as PR7/PR8.
- **Context:** `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §7 ("Ward Recording Rules") identified an unimplemented gap: the system records only the first receiving ward for a dispatch, and that value is normally immutable, but an operator can enter it incorrectly and the mistake may only be discovered after the transaction is `open` or already `closed`. This is correction of historical operational data. It is explicitly not: ward-transfer tracking, current equipment location, a new dispatch, or a transaction/equipment lifecycle transition — no such concept was introduced anywhere in the system.
- **Backend decision (PR9A):** Add `POST /api/v1/transactions/{transaction_id}/correct-ward` (`app.services.borrow_service.correct_ward`) as a dedicated endpoint rather than a generic PATCH, so the request body can never carry an unrelated field (`WardCorrectionRequest {ward_id: UUID, reason: str(1-500, trimmed)}`, `extra: "forbid"`). Concurrency reuses PR8A's shape: a single conditional `UPDATE ... WHERE id = :id AND ward_id IS NOT DISTINCT FROM :expected_ward_id`, decided by affected-row count (`app.crud.transaction.correct_ward`) — a request whose expected `ward_id` is no longer current loses with `409 WARD_CORRECTION_CONFLICT`, a code distinct from Roadmap PR8C's receipt-flow codes. A same-ward submission is rejected as a no-op (`409 WARD_CORRECTION_NOOP`), and no audit entry is written for it. Every successful correction writes exactly one audit row via the canonical PR3 writer (`app.core.audit.record_audit_event`), in the same transaction/commit as the ward change, so a failure writing the audit rolls back the ward change too. The endpoint works identically whether the transaction is `open` or `closed` — there is no lifecycle-status precondition, since this corrects historical data rather than participating in an in-flight workflow step.
- **Authorization decision:** The confirmed 3-role permission matrix (`docs/audits/03-hospital-equipment-pool-workflow-audit.md` §10) grants this capability to Administrator **and** Equipment Pool Staff, but the current 5-role model has no confirmed, evidence-backed equivalent of Equipment Pool Staff — that same audit's §10 note states `biomedical_engineer`/`ward_nurse`/`transport_staff` "have no clear place in this workflow as described." Because ward correction modifies historical operational data, an inferred mapping was rejected as unacceptable; every role other than `admin` was denied with `403` (`app.api.v1.deps.WARD_CORRECTION_ROLES = (ROLE_ADMIN,)`) until Roadmap PR10's Role Model Consolidation landed the confirmed 3-role model and replaced this one constant (now merged — see the Roadmap PR10 entry below). This does not inherit permissions from, and is not derived from, whichever roles dispatch or receipt happen to trust.
- **Frontend decision (PR9B):** Provide two entry points rather than one, since the backend has no lifecycle-status precondition and a mis-recorded ward may only be discovered after receipt: `frontend/src/pages/ReturnPage.tsx` (the OPEN transaction currently being received) and `frontend/src/pages/EquipmentDetailPage.tsx`'s transaction-history section (every OPEN and CLOSED transaction for that equipment, sourced from the pre-existing `GET /transactions?equipment_id=` endpoint — never inferred from the equipment ID or from equipment status-history rows, which carry no transaction ID at all). Both entry points render one shared component pair, `frontend/src/components/WardCorrectionAction.tsx` (ward-list load/error/retry state and the trigger) and `WardCorrectionDialog.tsx` (form, confirmation, submission, and keyboard focus containment), so the mutation, validation, and error-mapping logic exist exactly once rather than once per screen. Visibility is gated by `frontend/src/hooks/useAuth.ts`'s `canCorrectTransactionWard(user)`, a frontend-only mirror of `WARD_CORRECTION_ROLES` — usability only, not a security boundary; every error path (starting with `403`) is still handled explicitly because the backend remains authoritative.
- **Review-driven decisions:** An initial frontend authorization draft inferred a `(admin, ward_nurse, transport_staff)` mapping from dispatch/receipt access; rejected as an unconfirmed inference and replaced with the fail-closed admin-only mapping above, matching the backend exactly. All five current roles (`admin`, `biomedical_engineer`, `ward_nurse`, `transport_staff`, `viewer`) are tested for correct trigger visibility. The mandatory reason's 500-character boundary is tested at exactly 500 (accepted) and 501 (rejected client-side before submission, no silent truncation) characters, trimmed before both validation and submission. Ward-list loading disables the trigger; a load failure shows an explicit error with a working retry, never a silently-unusable enabled button. The dialog's keyboard focus trap covers initial focus, ordinary and wrapped Tab/Shift+Tab, focus that escapes the tracked set, the zero-focusable pending-submission state, Escape (without submitting), and restoration to the exact triggering element on every close path. CLOSED-transaction access was added via `EquipmentDetailPage.tsx`'s cursor-paginated history (`useInfiniteQuery` over the endpoint's existing `next_cursor`), with its own loading/error/retry state distinct from a genuinely empty history. Every documented machine-readable error code (`FORBIDDEN`, `TRANSACTION_NOT_FOUND`, `INVALID_INPUT`, `VALIDATION_ERROR`, `WARD_CORRECTION_NOOP`, `WARD_CORRECTION_CONFLICT`, plus an unknown-code fallback) is covered by table-driven tests.
- **Source:** PR9A — branch `feature/pr9a-ward-correction` (backend); PR9B — branch `feature/pr9b-ward-correction-frontend`, baseline `9cef8411f067b14dd417d3dcd1335567cb669868` (PR9A squash merge). `docs/api/transactions.md`, `docs/api/ERROR_CODES.md`.
- **Status:** Merged. PR9A: GitHub PR #33, squash SHA `9cef8411f067b14dd417d3dcd1335567cb669868`. PR9B: GitHub PR #34, squash SHA `bfe8a42a55d738d3e591ce27145c7918186643ac`, after three review rounds addressing ward-list load state, dialog focus containment (including a pending-submission edge case), and CLOSED-transaction reachability with pagination.
- **Consequences:** Historical ward-recording mistakes can now be safely corrected, with every correction auditable and both OPEN and CLOSED transactions reachable; concurrent corrections are controlled by the same conditional-`UPDATE` pattern PR8A established. Non-admin Equipment Pool operators could not use the correction action until Roadmap PR10 established the confirmed 3-role model and updated both `WARD_CORRECTION_ROLES` and `canCorrectTransactionWard` — a deliberate, temporary trade-off, not an oversight, now resolved (see the Roadmap PR10 entry below). No equipment or transaction lifecycle state, database schema, migration, or dispatch/receipt contract changed in either slice. `docs/ROADMAP.md` now records both PR9 slices as merged and Roadmap PR9 as fully complete — this is the terminal entry for Roadmap PR9.

## Roadmap PR10 — Role Model Consolidation

- **Decision:** Replace the legacy 5-role model (`admin`, `biomedical_engineer`, `ward_nurse`, `transport_staff`, `viewer`) with the confirmed 3-role model — `administrator`, `equipment_pool_staff`, `read_only` — everywhere a role is persisted, checked, displayed, or seeded, closing the gap PR9A's temporary admin-only ward-correction rule was deliberately left open pending.
- **Context:** `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §10 ("Role and Permission Review") confirmed the 3-role model and its full capability matrix, but explicitly flagged that `biomedical_engineer`, `ward_nurse`, and `transport_staff` "have no clear place in this workflow as described" and that mapping any real account holding one of them is "a manual, per-person decision" requiring "a named decision-owner" (`docs/audits/04-consolidated-implementation-plan.md` §14 item 5) — this is why PR9A could not simply extend its role gate to a guessed Equipment Pool Staff equivalent, and why this migration cannot silently auto-map those three roles either.
- **Role representation decision:** One canonical backend representation — `backend/app/models/user.py`'s `ROLE_ADMINISTRATOR`/`ROLE_EQUIPMENT_POOL_STAFF`/`ROLE_READ_ONLY` string constants (the `roles` table itself remains a plain `name`/`permissions` table, not a native enum, unchanged from its pre-PR10 shape) — with Thai display labels kept frontend-only (`frontend/src/hooks/useAuth.ts`'s `ROLE_LABELS`). `app.schemas.master_data.RoleName` is a closed `Literal` of the 3 values, so an unrecognized `role_name` on `POST/PATCH /users` is now rejected at the schema layer (422 `VALIDATION_ERROR`) before the handler's runtime `get_role_by_name` lookup ever runs — a behavior change from the pre-PR10 400 `INVALID_INPUT` for this one case, covered by an updated test.
- **Capability-group decision:** `backend/app/api/v1/deps.py` centralizes four named role tuples — `EQUIPMENT_POOL_OPERATION_ROLES` (administrator + equipment_pool_staff: dispatch, receipt, ward correction, marking equipment defective), `ADMINISTRATOR_ONLY_ROLES` (reactivate, decommission, equipment master-data create/update/delete, master-data create, user/role management, audit-log reads), `VIEW_AND_REPORT_ROLES` (all 3 roles: reports export, preserving the existing pre-PR10 breadth rather than narrowing it), and `WARD_CORRECTION_ROLES = EQUIPMENT_POOL_OPERATION_ROLES` (replacing PR9A's temporary admin-only tuple). Every endpoint's role gate references one of these groups, never an inline ad hoc role list. The one endpoint that cannot be gated by a single static tuple — `POST /equipment/{id}/status`, which covers three distinct capabilities (mark-defective, reactivate, decommission) distinguished only by the request's target status — keeps a coarse `EQUIPMENT_POOL_OPERATION_ROLES` entry gate plus a second in-body check against a new `EQUIPMENT_STATUS_ADMINISTRATOR_ONLY_TARGETS` frozenset, before any database read or side effect.
- **Migration decision (`backend/alembic/versions/0009_role_consolidation.py`):** `admin`→`administrator` and `viewer`→`read_only` are remapped automatically — the only two legacy roles with a confirmed, evidence-backed equivalent. The other three are never auto-mapped; if any user holds one, `upgrade()` requires an explicit `MEP_PR10_ROLE_MAPPING` environment variable (a JSON array of `{employee_code, target_role}` objects, validated for coverage, valid target roles, no duplicates, and real employee_codes, all *before* any role is rewritten) and aborts with a `RuntimeError` naming the unresolved accounts otherwise — never emails, password hashes, or any other sensitive field. As of this revision, this repository's own seed/test fixtures hold zero users on any ambiguous legacy role, so the migration requires no manifest at all to run here; the manifest mechanism exists for a real deployment where such accounts might exist. Every user's pre-migration role name is captured into a new nullable `users.legacy_role_name` column (mirroring `BorrowTransaction.legacy_status`'s established PR7 pattern) before any rewrite, as human-readable provenance only — it is not the downgrade's source of truth (see the review-driven decisions bullet below for the durable snapshot/ownership tables that actually drive lossless restoration). Post-upgrade references do not cause downgrade failure solely because they are new. Downgrade fails closed when unrelated post-upgrade data depends on a confirmed-role row created by migration 0009, because that row cannot be safely removed while referenced — no legacy role is fabricated to make it disappear, and no partial downgrade occurs. References to a confirmed-role row that pre-existed migration 0009 do not by themselves block downgrade; those rows are never deleted and are preserved according to their `confirmed_role_ownership` provenance, subject to the remaining downgrade preflight checks (see the review-driven decisions bullet below for the exact mechanism). A `ck_roles_name_confirmed` CHECK constraint is added last, restricting `roles.name` to exactly the 3 confirmed values as defense in depth. The migration never calls `app.core.audit.record_audit_event` (it runs outside any authenticated request, so there is no real actor to attribute a role change to); every user-facing role change made through the API remains audited atomically with its `role_id` update, unchanged by this migration.
- **Stop-condition research:** Before implementing the migration, this repository's own database state (seed script and every test fixture) was inspected end-to-end and confirmed to hold zero real, non-seed, non-test user accounts, and critically zero users currently on any of the three ambiguous legacy roles anywhere — so the task's stop condition ("real ambiguous-role users exist with no authoritative mapping") did not apply, while the manifest mechanism itself was still built to be genuinely fail-closed for a hypothetical future deployment.
- **Endpoint-level decisions requiring judgment (no exact pre-PR10 precedent):** Equipment master-data create/update (`POST`/`PATCH /equipment`) narrowed from the pre-PR10 `admin`+`biomedical_engineer` gate to Administrator-only, since `biomedical_engineer` has no confirmed equivalent and the workflow audit's §10 matrix leans Admin-only for MVP master data. `GET /borrow/active` widened from a `BORROW_ROLES`+`biomedical_engineer`+`viewer` gate to no role restriction at all (any authenticated user), matching the pre-existing, already-unrestricted `GET /transactions` sibling endpoint — a view/list surface, not a write capability. `POST /return/{id}` (receipt) narrowed from also admitting `biomedical_engineer` to strictly `EQUIPMENT_POOL_OPERATION_ROLES`, since that role has no confirmed equivalent. `app.worker.scheduler._notify_engineers`'s PM/CAL due-date notification recipient list (previously `admin`+`biomedical_engineer`) was updated to `administrator`+`equipment_pool_staff` as a minimal required rename to keep an existing feature compiling and working, not a PM/CAL workflow redesign (out of scope for PR10).
- **Frontend decision:** `frontend/src/types/index.ts`'s `Role` type is now the closed 3-value union. `frontend/src/hooks/useAuth.ts` centralizes every capability check (`canCorrectTransactionWard`, `canMarkEquipmentDefective`, `canManageEquipmentMasterData`, `canReactivateEquipment`, `canDecommissionEquipment`, `canManageUsers`, `canDispatchOrReceiveEquipment`) mirroring the backend groups exactly — usability-only, never a security boundary, exactly like PR9B's `canCorrectTransactionWard` precedent. `AppShell.tsx`'s "จัดการระบบ" nav link now gates on `canManageEquipmentMasterData` (administrator-only, narrowed from the pre-PR10 admin-or-biomedical_engineer check); dispatch/receipt ("ยืม"/"คืน") nav entries are now hidden for Read Only, a new addition (no such gating existed pre-PR10, since Read Only did not exist as a distinct concept before). No new user-management or equipment-status-change UI was built — neither existed before PR10 (`AdminPage.tsx` has no user-management UI, and no screen calls the equipment-status-change endpoint), and building either is a feature addition beyond consolidating existing role checks, so both remain documented, pre-existing, out-of-scope gaps; the corresponding capability helper functions still exist for when that UI is eventually built.
- **Testing decision:** A complete table-driven RBAC matrix (`backend/tests/test_rbac_matrix.py`) exercises every capability group against all 3 roles, including explicit negative tests (unauthenticated caller rejected on every tier; both non-administrator roles denied identically on an administrator-only tier) — not just "some role is denied" smoke tests. `backend/tests/test_ward_correction.py`'s permission matrix was updated from the 5-role temporary table to the confirmed 3-role table (`administrator`→200, `equipment_pool_staff`→200, `read_only`→403), retaining every other existing test unchanged. Migration tests (`backend/tests/test_postgres_integration.py`) cover the safe auto-map, the ambiguous-role manifest's missing/invalid-target/nonexistent-employee_code/duplicate-employee_code abort paths, that no user row is ever deleted, the CHECK constraint, and a full downgrade round trip including the post-upgrade-user abort case — run for real via the `alembic` CLI against a scratch PostgreSQL database, the same pattern established for migrations 0002-0008. Frontend capability tests (`frontend/src/hooks/useAuth.test.ts`) cover every exported capability function across all 3 roles plus a null/undefined user.
- **Review-driven decisions (three iterative Codex review rounds on Draft PR #36, each completed on a new exact head before the next began, all before PR #36 was squash merged, and all against `backend/alembic/versions/0009_role_consolidation.py` only, no other file):** **Round 1** (review 4766143140) found three merge-blockers: no audit provenance for a migration-driven role change, the ambiguous-role manifest could override a non-ambiguous account, and downgrade could overwrite a legitimate post-upgrade role change without being lossless. Fixed by writing one `audit_logs` row per changed user (`user_id` always `NULL`, never a fabricated actor), validating every manifest entry against the named user's *current* role (never just existence), and adding a `user_role_migrations` table that preflights every currently-new-role user before any downgrade write. **Round 2** (review 4769035499) found downgrade's own role restorations were never audited (H1) and recreated a same-named legacy role with a freshly generated UUID and empty permissions instead of the exact original row (H3). Fixed by splitting the audit action into `role_migration_upgrade`/`role_migration_downgrade`, and adding a `role_migration_snapshots` table capturing each legacy role's exact `(id, name, permissions)` — its original primary key, metadata, and its one permission relationship in this schema — before upgrade touches `roles`, so downgrade recreates the exact original row and exact original user-to-role assignment rather than inferring either from a name. **Round 3** (review 4769328243) found downgrade could delete a confirmed-role row (`administrator`/`equipment_pool_staff`/`read_only`) that already existed before this migration's upgrade ever ran, since deletion was scoped by name alone. Fixed by a `confirmed_role_ownership` table recording, per confirmed role, whether it `existed_before_upgrade` or was `created_by_migration`; downgrade's preflight now aborts before any write if a confirmed role has no ownership record, if that record's role id doesn't match the role currently under that name, or if a migration-created role still has a reference from a user this migration did not itself migrate — and it deletes a role only when ownership provenance proves `created_by_migration = true`, matched by exact `role_id`, never a pre-existing row. All three rounds' fixes were pushed to new exact heads on the same Draft PR and re-reviewed before merge — none was discovered or fixed after PR #36 entered the baseline. All three rounds added dedicated PostgreSQL-backed migration tests: 53 total across `test_postgres_integration.py`'s `test_migration_0009_*` suite by the final round, verified against a real PostgreSQL database via the `alembic` CLI, never simulated.
- **Source:** Branch `feature/pr10-role-consolidation`, baseline `bfe8a42a55d738d3e591ce27145c7918186643ac` (Roadmap PR9B squash merge). `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §10; `docs/audits/04-consolidated-implementation-plan.md` Part D (PR10); `docs/BUSINESS_RULES.md` ("Roles and the confirmed 3-role permission matrix").
- **Status:** Merged. GitHub PR #36, squash SHA `53340f6d7d5c8cda685235411b60a57d2d033a7e`, after the three review rounds above.
- **Consequences:** Ward correction's temporary admin-only rule (Roadmap PR9A) is now superseded by the confirmed matrix — Equipment Pool Staff has ward-correction, dispatch, receipt, and mark-defective capability it did not have before. No equipment/transaction lifecycle state, dispatch/receipt/ward-correction request-response contract, database schema unrelated to roles, or CI/config change was part of this PR. Roadmap PR11 (Frontend Terminology and Workflow UI Pass) is now the next planned item. `docs/ROADMAP.md`'s baseline, and the temporary-rule language in the Roadmap PR9 entry above, were updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9.

## Roadmap PR11 — Frontend Terminology and Workflow UI Pass

- **Decision:** Retire "ยืม"/"คืน" (borrow/return) as user-facing UI terminology everywhere it appeared, and converge consistently on "เบิก"/"รับคืน" (issue/receive back) — the same words the workflow audit's confirmed terminology and this repository's own dispatch/receipt domain vocabulary (`app.services.borrow_service`'s "dispatch"/"receipt" framing, unchanged since Roadmap PR7) had already been converging toward in isolated spots (e.g. `BorrowPage.tsx`'s own dispatch-type label already said "ประเภทการเบิก" before this PR).
- **Context:** `docs/audits/04-consolidated-implementation-plan.md` Part D's PR11 entry required "the full user-facing terminology change and the new dispatch/receipt UI shape in one coordinated pass," with an explicit acceptance criterion: "No 'Borrow,' 'Borrower,' 'Due Date,' 'Overdue,' or 'Loan' terminology remains visible anywhere in the UI; the ward field carries the confirmed caption disclaiming real-time-location tracking." `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §7.1 ("Recommended UI labeling") supplied the exact ward-field label ("Receiving Ward (recorded at dispatch)") and detail-view caption text this PR translated into Thai.
- **Terminology-mapping decision:** "ยืม" (borrow) → "เบิก" (issue); "คืน" (return, as the primary verb) → "รับคืน" (receive back); the equipment noun stays "เครื่องมือ" (never "อุปกรณ์", which the codebase never used). Applied identically everywhere the action appears — navigation (`AppShell.tsx`'s `DISPATCH_NAV_ITEMS`), the dispatch form (`BorrowPage.tsx`: heading, success view, confirm button, error messages), the receipt form (`ReturnPage.tsx`: heading, success view, confirm button, error messages, the transaction-info block's "เบิกเมื่อ"/timestamp line), `EquipmentDetailPage.tsx`'s CTA buttons ("เบิกเครื่องนี้"/"รับคืนเครื่องนี้") and transaction-history heading/loading/error/empty states and per-transaction status/timestamp labels, and the dashboard/reports chart labels ("แนวโน้มการเบิก", "เครื่องที่ถูกเบิกบ่อยที่สุด", "ความถี่การเบิก"). Same action, same wording everywhere — never a second synonym introduced for the same concept.
- **Ward-field decision:** The dispatch form, receipt form, and equipment-detail transaction history all relabel the ward field "หอผู้ป่วยที่รับเครื่อง (บันทึก ณ วันที่เบิก)" ("Receiving ward (recorded at dispatch)") with an accompanying caption disclaiming real-time location tracking ("ระบบบันทึกเฉพาะหอผู้ป่วยที่ส่งเครื่องไปครั้งแรก ไม่ได้ติดตามการเคลื่อนย้ายเครื่องมือในภายหลัง" / on the dispatch form; "หอผู้ป่วยที่แสดงคือหอผู้ป่วยที่รับเครื่อง ณ วันที่เบิกเท่านั้น ระบบไม่ได้ติดตามการเคลื่อนย้ายเครื่องมือในภายหลัง" on equipment detail's transaction history), satisfying the Workflow Audit §7.1 acceptance criterion in full.
- **Deliberately not touched:** `WardCorrectionDialog.tsx`/`WardCorrectionAction.tsx` terminology (already aligned with the Workflow Audit's wording from the PR9 review rounds; high existing test coverage, no ambiguity to resolve, changing it would only add risk). Internal route paths (`/borrow`, `/return`) and function/service/query-key names (`createBorrow`, `listActiveBorrows`, `fetchBorrowTrend`, etc.) — `docs/audits/04-consolidated-implementation-plan.md`'s own numbering-note precedent (item 8) recommends leaving these unchanged for MVP to reduce blast radius; renaming them was never requested and this PR's scope is explicitly UI-presentation only, not an API/routing change.
- **Review-driven decisions (exactly three independent Codex reviews on Draft PR #38, each completed on a new exact head before the next began, all before PR #38 was squash merged):**
  1. **Review `4781057781`** (reviewed head `fc24cb9a60a1663cab37a8149829d38b70faf3c8`, finding **PR11-M1**) found PR11's explicitly mandatory test requirements were unimplemented — no `BorrowPage` component tests existed at all, and no test exercised the dispatch → receipt workflow end to end. Fixed by adding `frontend/src/pages/BorrowPage.test.tsx` (heading/action terminology, ward label/disclaimer, on-demand and routine_round payload shapes, the routine-round conditional field, validation gating, loading state, and both equipment-load and dispatch-submit API error states) and `frontend/src/pages/DispatchReceiptWorkflow.test.tsx`.
  2. **Review `4781138180`** (reviewed head `4a926e185b6d27b9bebdcc7cef118006a8d8cfd0`, findings **PR11-M1R** and **PR11-M2**) found that first workflow test manually swapped the mocked `getEquipment` resolved value between steps (available → issued → available) instead of deriving those states from the dispatch/receipt actions themselves, so the test could still pass even if `createBorrow`/`createReturn` stopped actually changing anything (PR11-M1R); and that the PR description itself had gone stale against the final diff — file count and test totals no longer matched (PR11-M2). Fixed by rewriting the workflow test around one shared, mutable mock store: `createBorrow` is the only thing that flips the store's equipment to `issued_to_ward` and creates the transaction; `createReturn` is the only thing that closes that exact transaction id and flips the store back to `available_at_pool` (and rejects an id it never created, the same way the backend would); every `getEquipment`/`listActiveBorrows`/`listTransactions` response is derived by reading the store; and by refreshing the PR description to the current file/test counts.
  3. **Review `4781151810`** (reviewed head `5d809357d974462e03055db540db030f10c081fc`) recorded **APPROVE**, with no remaining Critical/High/Medium/Low findings.

  All three reviews' fixes were pushed to new exact heads on the same Draft PR and re-reviewed before merge — none was discovered or fixed after PR #38 entered the baseline.
- **Source:** Branch `feature/pr11-frontend-terminology`, baseline `66bdd547937b7741d53b16a98fe74280dee18273` (Roadmap PR10 governance-sync squash merge, GitHub PR #37). `docs/audits/03-hospital-equipment-pool-workflow-audit.md` §3, §7.1; `docs/audits/04-consolidated-implementation-plan.md` Part D (PR11).
- **Status:** Merged. GitHub PR #38, squash SHA `7708190ebf08b7212b7a73ba831263b94434d1eb`, after reviews `4781057781`, `4781138180`, and `4781151810` (Approved) above.
- **Consequences:** No "Borrow," "Borrower," "Due Date," "Overdue," or "Loan" terminology remains visible anywhere in the UI (repository-wide `frontend/src` sweep confirmed at merge time — remaining matches are internal route/function/service identifiers, never rendered UI text). No equipment/transaction lifecycle state, API contract, database schema, migration, or RBAC change was part of this PR. Roadmap PR12 (Inventory Import) is now the next planned item. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9 and Roadmap PR10.

## Governance — GitHub PR #40 classification (Post-PR11 Dashboard UX follow-up)

- **Decision:** GitHub PR #40 ("Dashboard & Equipment Status," a frontend-only Dashboard/quick-actions redesign) is **not** Roadmap PR12. It is classified as an **unnumbered Post-PR11 Frontend Dashboard UX Follow-up**, the same category this file and `docs/ROADMAP.md` already use for infrastructure/governance/documentation work that was never assigned a Roadmap PR number (e.g. GitHub PR #17, #21, #22-#25, #30, #32, #35, #37). Roadmap PR12 remains **Inventory Import**, exactly as `docs/audits/04-consolidated-implementation-plan.md` Part D defines it — unchanged in scope, number, or ordering. Roadmap PR13 ("Search, History, and Reporting Adjustments") is likewise unchanged.
- **Context:** GitHub PR #40's originating task description labeled the work "PR12," which conflicted with this repository's authoritative Roadmap numbering. `AGENTS.md` requires that a real Roadmap-boundary conflict be resolved through a dedicated Governance PR reviewed and approved by the Repository Owner — task-specific instructions cannot silently override or renumber an active Roadmap item. Two independent Codex reviews on GitHub PR #40 (finding PR40-H1: review `4781262010` — initial review, identified PR40-H1; review `4781273707` — follow-up review, blocker remained) blocked that PR from merging under the "PR12" identity for exactly this reason. The Repository Owner then directed this classification: leave Roadmap PR12/PR13 untouched, and treat GitHub PR #40 as unnumbered.
- **Numbering-note precedent applied:** consistent with this file's "Numbering note" (Roadmap PR numbers and GitHub PR numbers are different sequences), an unnumbered GitHub PR is not required to carry a Roadmap PR number at all — the Completed table in `docs/ROADMAP.md` already carries eight such unnumbered rows for prior infrastructure/governance/documentation work. GitHub PR #40 joins that same pattern, under a new "— (frontend)" category tag, once it merges.
- **Scope of this governance decision:** documentation-only. No application code was touched by this Governance PR. GitHub PR #40 itself was not modified, retitled, or rebased by this decision — that is deferred to a follow-up step, to be done only after this Governance PR merges (see `docs/ROADMAP.md`'s "Non-Roadmap work in flight" section for the current interim state).
- **Source:** GitHub PR #40 review history (reviews `4781262010`, `4781273707`, both finding PR40-H1); `AGENTS.md` (Governance PR requirement for Roadmap-boundary conflicts); `docs/audits/04-consolidated-implementation-plan.md` Part D (PR12, PR13 authoritative scope, unchanged).
- **Status:** Merged. GitHub PR #41 (this Governance PR), squash SHA `9de050c04174f0d1be1e82f363db3224e5bfa371`. The follow-up rebase/reclassification step described above is complete: GitHub PR #40 was rebased onto this squash commit, and the obsolete references in its own title, description, code comments, and test descriptions that incorrectly classified the work as "Roadmap PR12" were corrected to reflect its unnumbered classification (legitimate historical references — the review IDs and PR40-H1 finding history documenting how this conflict was raised and resolved — were preserved, not rewritten). It merged as GitHub PR #40, squash SHA `93b6f948a7f6eb60f084fa61966191b5ba13c098`, recorded in `docs/ROADMAP.md`'s Completed table as an unnumbered "— (frontend)" row.
- **Consequences:** Roadmap PR12 (Inventory Import) and Roadmap PR13 (Search, History, and Reporting Adjustments) are unaffected — no scope, dependency, or ordering change to either. GitHub PR #40 has merged and is recorded in `docs/ROADMAP.md`'s Completed table as an unnumbered "— (frontend)" row, not as "PR12."

## Process exception — GitHub PR #40 merge (reviewed head vs. merged head)

- **What happened:** The independent Codex review that approved GitHub PR #40 for merge (Review `4781341003`) was performed against head `8d8b23e7e8a16e8bef14f01883dce475d4a83b7b`. Before the merge was executed, one additional, non-blocking commit was pushed — the PR40-L2 fix (renaming a stale test title from "history" to "report" in `DashboardPage.test.tsx`, suggested as safe-to-fix-opportunistically by that same review) — moving the head to `d173cf1703636fab6e22d848d0ac70c6c57a34a1`. When the PR was then marked Ready for Review (leaving Draft), GitHub re-ran its required status checks on the new head; the assistant's squash-merge attempt at `d173cf1...` was rejected by GitHub with "2 of 2 required status checks are in progress." The Repository Owner then merged GitHub PR #40 directly once those checks completed, producing squash merge commit `93b6f948a7f6eb60f084fa61966191b5ba13c098`.
- **Reviewed head vs. merged head:** Reviewed head `8d8b23e7e8a16e8bef14f01883dce475d4a83b7b` and merged head `d173cf1703636fab6e22d848d0ac70c6c57a34a1` differ by exactly one commit — the PR40-L2 test-title rename. No functional or application-code change was introduced between the reviewed head and the merged head.
- **Owner-approved process exception:** Proceeding to merge at `d173cf1...` rather than waiting for a fresh formal review cycle at that exact head was an explicit Repository Owner decision, made after the assistant flagged the head-SHA mismatch and asked how to proceed. This is recorded as a deliberate, owner-approved exception to the general "reviewed head must exactly match merged head" governance rule — not a silent deviation — so that future reviewers can see why the reviewed head and the final merged head differ for this PR.
- **Final squash merge commit:** `93b6f948a7f6eb60f084fa61966191b5ba13c098`, recorded in `docs/ROADMAP.md`'s Completed table as GitHub PR #40, an unnumbered "— (frontend)" row.

## Roadmap PR12 — Inventory Import (update-only)

- **Decision:** Build the confirmed Administrator-only inventory import workflow — upload a spreadsheet, preview per-row validation results with zero database writes, then commit only valid rows in one transaction — matching rows to existing equipment by canonical BCM Code. Import **updates existing equipment only**; it never creates new equipment and never generates, derives, or synthesizes an `asset_number`. A row whose BCM Code has no match fails validation, directing the operator to create that equipment through the standard Equipment Master workflow first, then re-import to update it.
- **Context:** `docs/audits/04-consolidated-implementation-plan.md` Part D/F's PR12 entry specified the workflow stages, header/row validation rules, the illustrative Asset Status mapping table, and an "update existing" toggle (off by default) alongside an implicit create path for unmatched BCM Codes. The migration (`asset_id`, `raw_source_status` additive columns) and `asset_number`-derivation-from-BCM-Code policy for new rows were both raised to the Repository Owner and approved before implementation began (see the PR body's "Governance-approved design decisions" for the full original approval).
- **Migration decision (`backend/alembic/versions/0010_inventory_import_columns.py`):** Purely additive — `equipment.asset_id` (nullable, plain non-unique index; hospital-wide uniqueness unconfirmed per §14 open question 2) and `equipment.raw_source_status` (nullable, verbatim source-cell text). No `NOT NULL`, no backfill, matching migrations 0002-0009's dialect-gated (`IF NOT EXISTS`), no-runtime-model-import convention.
- **Review-driven architectural reversal (four independent Codex reviews on Draft PR #43, each on a new exact head before the next began, all before PR #43 was squash merged):**
  1. **Review `4781906397`** (reviewed head `a2056806c`, findings **PR12-H1 through H4, PR12-M1**) found the originally-approved policy — setting a new row's `asset_number` to its own canonical BCM Code — violated ADR-002 ("Not merged with, or inferred from, BCM Code or Item No"); the PR body's owner approval could not override an Accepted ADR. Also found: unbounded synchronous upload/XLSX parsing on the async request path with O(rows) sequential per-row queries; update mode validated only Asset ID for cross-record conflicts, not Item No/Serial Number; only BCM Code/Item No were length-validated pre-write, so an overlength Asset ID/Serial Number/Equipment Name/Manufacturer/Model could preview as success then crash commit with a PostgreSQL `DataError`, rolling back the whole batch; and no PostgreSQL-backed test proved migration 0010's real upgrade/downgrade/re-upgrade behavior. Fixed: replaced the BCM-derived `asset_number` with a random `IMPORT-<hex>` placeholder token (still ADR-002-non-compliant, see round 2 below); bounded upload reading, moved XLSX parsing off the event loop via `asyncio.to_thread`, replaced per-row lookups with bulk `IN(...)` queries; added Item No/Serial Number cross-record validation to update mode; added preview-phase length validation for every bounded field; added an initial migration round-trip test.
  2. **Review `4781971425`** (reviewed head `c08eac6`, findings **PR12-H1R, PR12-H2R, PR12-M1R**) found the round-1 migration tests failed on exact-head PostgreSQL CI (`2 failed, 139 passed`) because migration `0001_initial.py` builds its schema from `Base.metadata.create_all()` against the *current* ORM model, so a fresh database upgraded only to `0009_role_consolidation` already had `asset_id`/`raw_source_status` — the tests never proved a genuine historical pre-0010 schema, and after a real downgrade, ORM-based queries raised `UndefinedColumnError`; compressed-XLSX decompression remained unbounded before `openpyxl` touched any content; and the random-placeholder `asset_number` was still fabricated inventory metadata, not an ADR-002-approved absence or assigned value. Resolving the `asset_number` finding required a fresh Repository Owner architectural decision (the original approval had already been superseded by round 1's ADR-002 finding, and the round-1 workaround was itself rejected): **Roadmap PR12 ships update-only** — no create path exists at all, and import never generates an Asset Number under any circumstance; create-from-import is deferred follow-up scope pending a future ADR-governed design for real hospital Asset Number assignment. Also fixed: rewrote the migration tests to deliberately strip the 0010 additions via raw DDL after reaching 0009 (simulating a genuine pre-PR12 deployment), seeding/querying via raw SQL throughout that window; added ZIP-archive-bounds checking (entry count, per-entry/aggregate uncompressed size, compression ratio, permitted entry paths, worksheet/column caps) before `openpyxl` decompresses any content.
  3. **Review `4782840059`** (reviewed head `7c7c2af`, findings **PR12-H1R-GOV/UI, PR12-H5**) found the update-only cutover was not yet coherent everywhere: the authoritative spec (`docs/audits/04-consolidated-implementation-plan.md`) still described a create/update path and an off-by-default update mode; the frontend still had an "update existing" checkbox capable of submitting `update_existing=false`, a value the backend accepted into a batch where nothing could ever succeed (no create path, and a database match would simply be skipped); and the `raw_source_status` audit column was silently whitespace-stripped by the shared cell-parsing helper before persistence, contrary to its verbatim-preservation contract. Fixed: `process_import` now rejects an explicit `update_existing=false` immediately with a clear `400` (the field stays in the request shape for compatibility; the router defaults it to `true`); removed the frontend checkbox and all state driving it, so the service always sends `true`; rewrote the Thai UI copy to state plainly that import only updates existing equipment and creates nothing; updated the authoritative spec's Part D entry and F.1/F.3/F.4/G.4 to state the update-only contract explicitly, including that unmatched BCM Codes are rejected during preview and that create-from-import is deferred scope, not a permanent prohibition; and added a dedicated verbatim-text conversion used only for the Asset Status source cell, with a separately normalized copy driving the status-mapping lookup without ever mutating the persisted value.
  4. **Review `4782986913`** (reviewed head `ee2f97f`) recorded **APPROVE WITH NON-BLOCKING COMMENTS** — two documentation/test-hardening follow-ups (see "Non-blocking follow-ups" below), no remaining merge blocker.

  All four rounds' fixes were pushed to new exact heads on the same Draft PR and re-reviewed before merge — none was discovered or fixed after PR #43 entered the baseline.
- **Non-blocking follow-ups (owner-approved as normal maintenance, not merge blockers):** (1) Part E's "Preserve raw source Asset Status" table row in `docs/audits/04-consolidated-implementation-plan.md` still describes the pre-update-only behavior (populated only for newly-imported rows, existing rows left `NULL`) — to be corrected in the next documentation/governance synchronization pass. (2) A test exercising the omitted `update_existing` multipart field (rather than an explicit `true`) to lock down the router's default-true compatibility behavior — to be added as a small test-only follow-up or bundled with the next related backend PR.
- **Testing decision:** `backend/tests/test_import.py` (53 tests at merge) seeds equipment directly via `app.crud.equipment` for every scenario needing a row to succeed (never through the import endpoints, which cannot create), and covers: header validation, per-row BCM/Item No/Asset ID/Serial Number/Asset Status validation, update-mode cross-record conflicts, upload/ZIP-archive bounds, preview-phase length validation, `raw_source_status` verbatim preservation (leading/trailing/internal whitespace, mixed casing), non-matching-BCM-Code rejection (with and without `update_existing=true`), and exactly-one-audit-entry-per-batch. `backend/tests/test_postgres_integration.py` proves migration 0010's fresh-schema convergence and a genuine historical-0009-schema upgrade/downgrade/re-upgrade round trip via the `alembic` CLI against a real PostgreSQL database.
- **Source:** Branch `feature/pr12-inventory-import`, baseline `0974735f25dc12b71595801a2a32cf97c8c18cb3` (GitHub PR #42 — a documentation-only governance sync recording GitHub PR #40's merge and the GitHub PR #39/#41 baseline chain, not itself the Roadmap PR11 governance sync; that was GitHub PR #39, squash-merged before Governance PR #41 classified GitHub PR #40 and PR #42 recorded both). `docs/audits/04-consolidated-implementation-plan.md` Part D (PR12), Part F (§10); `knowledge/adr/ADR-002-identifier-model.md`.
- **Status:** Merged. GitHub PR #43, squash SHA `94554a3a2ce6812f8fca6ab22455cd04384a29e6`, after reviews `4781906397`, `4781971425`, `4782840059`, and `4782986913` (Approve with non-blocking comments) above.
- **Consequences:** Inventory Import cannot create new equipment in its current form — every row must already exist (matched by BCM Code) before it can be imported/updated; this is documented directly in the authoritative spec, not only in the PR description. No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or existing API contracts (aside from `update_existing=false` now returning `400` instead of being silently accepted). Roadmap PR13 (Search, History, and Reporting Adjustments) is now the next planned item. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9, PR10, and PR11.

## Roadmap PR13 — Search, history, and reporting adjustments

- **Decision:** Finalize BCM-Code-first search/scan priority (`knowledge/adr/ADR-003-bcm-manual-search.md`), add dispatch-type/round-aware history filtering, and remove MVP-irrelevant dashboard elements (PM/CAL widgets) in favor of a read-only "days since dispatch" indicator, per `docs/audits/04-consolidated-implementation-plan.md` Part D's PR13 entry.
- **Context:** Before writing any new search code, `app/crud/equipment.py`'s existing `search_bcm` (shipped in Roadmap PR5) was checked against every ADR-003 requirement — partial/prefix-optional matching, exact-match-first ranking, bounded results, minimal-disclosure suggestions (internal ID + BCM Code only), empty/short-query handling — and found already fully compliant, with existing test coverage in `backend/tests/test_equipment.py`. No new search code was written; this PR's actual scope is the two items ADR-003 did not already cover: history filtering and the dashboard cleanup.
- **What was built:** `dispatch_type`/`routine_round`/`from_date`/`to_date` query-parameter filters on `GET /transactions` (`app/crud/transaction.py`'s `search()`, `app/api/v1/transactions.py`), combinable with the existing `ward_id`/`equipment_id`/`status` filters; removal of `pm_due_soon`/`cal_due_soon` from `DashboardSummary` (`app/schemas/dashboard.py`, `app/services/dashboard_service.py`) — `DashboardPage.tsx` has never rendered them since the unnumbered Post-PR11 Dashboard PR (GitHub PR #40); and, on `EquipmentDetailPage.tsx`'s existing per-equipment transaction history (the dashboard itself carries no per-transaction history surface after PR40), new filter controls plus dispatch-type/round distinguishability per row (satisfying Part H's "an on-demand dispatch must be distinguishable from a routine dispatch in history" acceptance criterion) and a read-only, client-computed "days since dispatch" indicator shown only for OPEN transactions.
- **Review-driven correctness fix (two independent Codex reviews on Draft PR #45, each on a new exact head before the next began, both before PR #45 was squash merged):**
  1. **Review `4783120601`** (reviewed head `7c1f2c86a15aebdc2404564d9ee7f4c4dacfb180`, finding **PR13-M1**) found `transaction_crud.search()`'s date-range upper bound — computed as `to_date + timedelta(days=1)` — could raise `OverflowError` for `to_date=9999-12-31` (Python's `date.max`), an ordinary, syntactically valid ISO date string a client can send; this would have surfaced as an unhandled `500`, not a clean validation response. The same review found a reversed range (`from_date` after `to_date`) was silently accepted and simply returned an empty page. Fixed: the upper bound is computed as `datetime.combine(to_date, time.max)` instead of incrementing the date — always representable for any valid `date`, never overflows; a reversed range is now rejected explicitly with a structured `400` (`INVALID_INPUT`) at the API boundary, before the request reaches `search()`. Regression tests added for `date.max`/`date.min` bounds, reversed ranges (including the extreme combination of both), equal start/end dates, and omitted-date behavior left unchanged.
  2. **Review `4783200709`** (reviewed head `07b8c6293ff6ba0b80d9decf579f68b9d1bdaa49`) confirmed PR13-M1 resolved and recorded **APPROVE WITH NON-BLOCKING COMMENTS** — one non-blocking item (stale PR description/evidence — test counts, CI-pending wording), addressed by refreshing the PR description before merge; no remaining merge blocker.

  Both rounds' fixes were pushed to new exact heads on the same Draft PR and re-reviewed before merge — none was discovered or fixed after PR #45 entered the baseline.
- **Testing decision:** `backend/tests/test_transaction_search.py` (new, 16 tests) covers dispatch-type/routine-round/date-range filtering individually and combined with existing filters, dispatch-type persistence through receipt/closing, and the date-range edge cases above (`date.max`/`date.min`, reversed ranges, equal dates, omitted dates). `backend/tests/test_equipment.py`'s dashboard-summary test was tightened to assert the exact response-key set (no `pm_due_soon`/`cal_due_soon`). Frontend: `EquipmentDetailPage.test.tsx` gained coverage for the new filter controls, dispatch-type distinguishability, and the days-since-dispatch indicator; `DashboardPage.test.tsx`'s fixtures and stale comment were updated to match the schema change.
- **Source:** Branch `feature/pr13-search-history-reporting`, baseline `94554a3a2ce6812f8fca6ab22455cd04384a29e6` (Roadmap PR12 merge, GitHub PR #43). `docs/audits/04-consolidated-implementation-plan.md` Part D (PR13), Part H (acceptance criteria); `knowledge/adr/ADR-003-bcm-manual-search.md`.
- **Status:** Merged. GitHub PR #45, squash SHA `8f7ef12e1660b35021df64fc9a529495cca77e49`, after reviews `4783120601` and `4783200709` (Approve with non-blocking comments) above.
- **Consequences:** `GET /transactions` gained four optional query-parameter filters (backward-compatible for any client that omits them); `DashboardSummary` intentionally no longer returns `pm_due_soon`/`cal_due_soon` (no active client consumed them). No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or the database schema — no migration. Roadmap PR14 (Reliability and Performance Hardening) is now the next planned item. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9, PR10, PR11, and PR12.

## Roadmap PR14 (PR14A slice) — Reliability Correctness

- **Decision:** Treat Roadmap PR14 ("Reliability and Performance Hardening") as an Epic implemented through multiple focused slices rather than one broad PR, following the same lettered-slice precedent as PR7/PR8/PR9. **PR14A** is scoped to exactly three reliability-correctness concerns identified by `docs/audits/02-backend-architecture-audit.md`: PATCH nullable-field correctness (Finding 4.1), the scheduler notification N+1 (Finding 16.1), and a transaction boundary audit (Findings 6.1/7.1). Operational Logging (part of PR14's original consolidated scope) is deferred to Roadmap PR15; Pagination Performance is deferred to a later PR14B, gated on EXPLAIN ANALYZE evidence of a real query-plan problem rather than a document-only finding. No workflow redesign, no ADR changes, no schema/migration change.
- **Context:** `docs/audits/04-consolidated-implementation-plan.md` Part D's PR14 entry originally bundled commit-boundary centralization, `COUNT(*)` removal, the scheduler N+1 fix, and the PATCH null-clearing fix into one batch. Before implementation, the Repository Owner narrowed this: `COUNT(*)` must remain unchanged (API compatibility — no pagination-performance change may ship without EXPLAIN ANALYZE evidence first), and no PR may contain more than one architectural concern.
- **What was built (`app/crud/equipment.py::update()`, `app/crud/user.py::update()`):** Both previously used a single-pass `if value is not None: setattr(equipment_or_user, key, value)` loop — which silently discarded *every* explicit-null PATCH request, on every field, not only the ones that should have rejected it. Rewritten as a two-pass validate-then-mutate: pass 1 rejects an explicit null on any field the domain model requires to be non-null (`equipment_name`; `full_name`, `is_active`, both `nullable=False` in the database) with `400 INVALID_INPUT`, before any mutation; `bcm_code`/`item_no` (`NON_CLEARABLE_IDENTITY_FIELDS`, ADR-002 canonical identity fields) are also explicitly rejected on null — previously a silent no-op that could leave a misleading audit record (payload shows the submitted null, persisted value unchanged) — this makes the existing non-clearable contract explicit without altering ADR-002; non-null updates to these fields are unaffected. Because the raise happens before any `setattr` and before the caller reaches `record_audit_event`, a rejected request produces zero audit events and zero mutation. Pass 2 then applies every remaining key/value pair unconditionally — this is the actual bug fix: `brand`, `model`, `pm_due_date`, `cal_due_date`, `category_id`, `department_owner_id`, `current_location_id`, `serial_number` (Equipment), and `phone` (User) can now genuinely be cleared via PATCH null. Blank/whitespace-only string validation for `equipment_name`/`full_name` is explicitly out of scope — deferred to a future focused PR.
- **What was built (`app/worker/scheduler.py::check_pm_cal_due()`):** Previously re-queried the notification-recipient list once per due equipment row (N+1). Now queries PM-due and CAL-due equipment first; if both sets are empty, exits immediately with zero recipient queries; otherwise loads the recipient list exactly once and reuses it for every notification. No change to notification content, recipient role/active-status filtering, or the commit boundary shape (still one commit per run).
- **What was built (transaction boundary audit, `docs/audits/05-pr14a-transaction-boundary-audit.md`):** Every `await db.commit()` call site across `app/api`, `app/services`, `app/worker`, and `app/scripts` (16 sites total, plus the shared best-effort-commit helper) was inspected and categorized into four buckets: ordinary request/business commits (15 sites — one commit per successful request, closing a business mutation and its audit row together); the scheduler commit (one per scheduled run, its own session); the authentication-specific best-effort commit (`app/core/audit.py::commit_best_effort`, 4 call sites in `app/services/auth_service.py` — a successful login's commit closes both the `last_login_at` update and the `login_success` audit row together, and deliberately swallows a commit-time failure so a transient audit-subsystem problem can never turn a legitimate authentication outcome into an unrelated 500); and the seed/script commit (`app/scripts/seed.py`, a one-shot operator-run script, not reachable from the running application). Conclusion: no atomicity drift was identified; PR14A intentionally leaves the existing caller-owned commit architecture unchanged; structural transaction-management changes remain deferred and would require a separate architecture review. `app/db/session.py::get_db()`'s docstring now states only its actual guarantee — closing an uncommitted session rolls back the transaction — without implying automatic commit, automatic recovery, or a substitute for explicit rollback after a caught database error.
- **Review-driven correctness fix (one Codex review round on Draft PR #46, before the PR was squash merged):**
  1. **Review at reviewed head `e099309`** — the substantive review decision was **REQUEST CHANGES** (surfaced by GitHub as `COMMENTED` only because the reviewing account owns the PR) with four findings: (a) the `User.phone`-clearing regression test asserted only HTTP 200, which the pre-PR14A silent-no-op implementation could also return, so it did not actually prove persisted state changed; (b) the transaction-boundary audit had swapped the login-success/login-failure line references for `commit_best_effort` and omitted that the success-path commit also closes the `last_login_at` update, not only the audit row; (c) the PR description claimed "no API or data impact," which is inaccurate — PATCH null semantics changed observably; (d) `IMMUTABLE_IDENTITY_FIELDS` was a misleading name, since non-null updates to `bcm_code`/`item_no` are unaffected — only null-clearing is rejected. All four were fixed on a new exact head: the phone test (and the equivalent equipment `brand`-clearing test) now assert a direct DB re-read of the persisted value plus the audit row's `after` payload, not HTTP 200 alone; the audit doc's line references were corrected and the `last_login_at` detail added; the PR description gained explicit "API behavior impact," "Data impact," and "Rollback limitation" sections (code rollback does not un-clear a value a client legitimately cleared while PR14A was deployed); the constant was renamed to `NON_CLEARABLE_IDENTITY_FIELDS`. CI (141 tests, zero skips, including PostgreSQL) was green on the reviewed head both before and after the fix.

  The fix was pushed to a new exact head on the same Draft PR before merge — not discovered or fixed after PR #46 entered the baseline.
- **Non-blocking follow-ups (recorded, not merge blockers — candidates for a future small test-only PR or bundling with PR14B):** (1) Explicit PATCH null-clearing regression coverage was added for one representative nullable field per model (`Equipment.brand`, `User.phone`); the remaining nullable fields sharing the same pass-2 code path (`Equipment.model`, `pm_due_date`, `cal_due_date`, `category_id`, `department_owner_id`, `current_location_id`, `serial_number`) are covered by the shared CRUD-level logic but do not each have a dedicated end-to-end regression test. (2) A regression test asserting the two-pass ordering itself — a single PATCH request mixing a valid clear on one field with a rejected null on another (e.g. `{"brand": null, "equipment_name": null}`) — to lock down that pass 1 validates the *entire* payload before pass 2 mutates *anything*, not just that each field independently behaves correctly in isolation. (3) The blank/whitespace-only string question for `equipment_name`/`full_name`, explicitly deferred above, needs its own decision and test suite whenever it is picked up.
- **Testing decision:** New/strengthened tests in `backend/tests/test_equipment.py` (nullable-field clearing verified via PATCH response, a fresh GET, a direct DB re-read, and `audit.after_data`; identity-field null rejection with zero mutation and zero audit event); new `backend/tests/test_users_crud.py` (same pattern for `User.phone`/`full_name`/`is_active`); new `backend/tests/test_scheduler.py` (zero due rows → zero recipient queries; any due rows → exactly one recipient query; notification count == due rows × active recipients; inactive users and unrelated roles excluded; PM/CAL content unchanged; equipment outside the due horizon produces nothing).
- **Source:** Branch `feature/pr14a-reliability-correctness`, baseline `8f7ef12e1660b35021df64fc9a529495cca77e49` (Roadmap PR13 merge, GitHub PR #45). `docs/audits/02-backend-architecture-audit.md` Findings 4.1, 6.1, 7.1, 16.1; `docs/audits/04-consolidated-implementation-plan.md` Part D (PR14).
- **Status:** Merged. GitHub PR #46, squash SHA `ddd17b180c06a4fd2421f4886c0568876498abb2`, after the REQUEST CHANGES review above was fully addressed.
- **Consequences:** `PATCH /equipment/{id}` and `PATCH /users/{id}` now treat an explicit null observably differently from an omitted field — an intentional, documented API behavior change (see the PR description's "API behavior impact"/"Data impact"/"Rollback limitation" sections); routes and response schemas are unchanged. No schema or migration change. No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or the database schema. Roadmap PR14B (Pagination Performance) is now the next planned item, gated on EXPLAIN ANALYZE evidence before any design work begins; Operational Logging remains deferred to Roadmap PR15. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9, PR10, PR11, and PR12.

## Roadmap PR14 (PR14B slice) — Pagination Performance

- **Decision:** Ship the pagination-performance slice deferred by PR14A, strictly evidence-gated: no index or pagination-logic design work was permitted to begin without `EXPLAIN (ANALYZE, BUFFERS)` evidence of a real query-plan problem gathered first (`docs/audits/06-pr14b-pagination-index-evidence.md`). Scope explicitly limited to database indexes, migration, PostgreSQL verification, and regression tests — no API behavior change, no pagination-algorithm redesign, no `COUNT(*)` optimization, no endpoint contract change (Repository Owner "Architecture Approval — PR14B").
- **Context:** `docs/audits/02-backend-architecture-audit.md` Finding 5.2 (unindexed first-page/cursor pagination queries) and Finding 5.2's `COUNT(*)` note motivated this slice, but the Repository Owner required the evidence to be gathered against the literal queries `app.crud.equipment.search()`/`app.crud.transaction.search()` issue, at a stress scale (200,000 `equipment`/1,000,000 `borrow_transactions` rows, realistic non-clustered `created_at` timestamps spread over ~2 years — a first pass using tightly-clustered batch-insert timestamps was discarded as misleadingly pathological for deep-cursor measurement) before any code was written, plus two additional binding conditions: (1) verify PostgreSQL actually chooses the new index for each representative query, not merely that the index exists; (2) avoid ORM/migration drift, since migration `0001_initial.py` reflects current SQLAlchemy model state at run time (TD-002) rather than a frozen historical snapshot; (3) make an explicit, documented deployment-safety choice between plain `CREATE INDEX` (maintenance window) and `CREATE INDEX CONCURRENTLY` (non-atomic, autocommit-block build) rather than leaving it implicit.
- **What was built (`backend/alembic/versions/0011_pagination_ordering_indexes.py`):** Two composite `(created_at DESC, id DESC)` btree indexes — `ix_equipment_created_at_id` on `equipment`, `ix_borrow_transactions_created_at_id` on `borrow_transactions` — matching the literal `ORDER BY` clause both search functions already issue for cursor pagination. `CREATE INDEX CONCURRENTLY` was chosen over plain `CREATE INDEX`: `equipment`/`borrow_transactions` are actively read/written during live hospital-equipment-pool operation, and a plain `CREATE INDEX`'s `SHARE` lock (blocks writes for the full build duration; does **not** block ordinary reads) was judged less acceptable than `CONCURRENTLY`'s non-atomic, longer build — both statements run inside `op.get_context().autocommit_block()`, since `CREATE INDEX CONCURRENTLY` cannot execute inside a transaction block. Deliberately not declared on the SQLAlchemy models (`app/models/equipment.py`, `app/models/transaction.py`) — an ORM `index=True` would make a fresh install's `0001_initial.py` create the index too, racing this migration's own `CREATE INDEX ... IF NOT EXISTS` for the same name (the same pattern already used for the migration-0004 GIN trigram indexes). Migration `0011` is therefore the sole source of truth for both indexes on every path (fresh install, historical upgrade, downgrade, re-upgrade), each verified locally against real PostgreSQL 16 before being captured as a regression test.
- **Evidence (`docs/audits/06-pr14b-pagination-index-evidence.md`):** First-page queries dropped from 45.5-205.5ms (sequential/parallel scan + sort) to under 1ms (index scan, no sort node) at the evidence scale. **Honestly-reported limitation, not hidden:** the cursor `WHERE` clause (`created_at < :cursor OR (created_at = :cursor AND id < :cursor_id)`) is a disjunctive condition PostgreSQL cannot translate into a single sargable index-range boundary against a plain composite index — only `created_at <=` is pushed into an `Index Cond`; the rest becomes a `Filter` walking every row in range. Measured crossover point ≈75,000-100,000 rows past page one, beyond which the index makes deep-cursor pagination *slower*, not faster (up to 2,621ms at 500,000 rows deep, versus a flat ~146ms baseline without the index). Accepted, not fixed, because this system's confirmed real-world scale ("low hundreds of devices, thousands of transactions per year") never puts a real user 75,000+ rows deep in a paginated list; fixing it would be a pagination-logic redesign, explicitly out of scope for this slice.
- **Review-driven correctness fix (two Codex review rounds on Draft PR #48, each on a new exact head, before the PR was squash merged):**
  1. **Round 1 (merge-blocking, "PR48 cannot be merged yet"):** three required findings. **PR14B-H1 (detect existing invalid indexes / fail closed):** the original migration used a bare `CREATE INDEX CONCURRENTLY IF NOT EXISTS`, which cannot distinguish a genuinely completed index from one left `INVALID` by an interrupted build (process killed, connection lost, deadlock, or a genuine build failure) — both satisfy `IF NOT EXISTS`, so a naive retry would silently skip forever and Alembic would record the migration as successful while the intended index stayed unusable. **PR14B-M1 (interrupted/retry regression test):** required real PostgreSQL coverage proving retry safety, not just presence. A related requirement, **planner assertion**, required verifying the PostgreSQL planner actually selects the index (not merely that it exists) independently for both tables. **PR14B-L1 (lock documentation):** the migration's docstring incorrectly described a plain `CREATE INDEX`'s lock as blocking "all reads and writes"; corrected to state a `SHARE` lock blocks writes only, ordinary reads remain available. The Repository Owner explicitly directed **fail-closed over auto-repair** for the invalid-index case: an automatic drop/rebuild could mask an underlying deployment problem the migration has no way to diagnose (deployment cancellation, I/O failure, or a concurrent operation), whereas failing loudly with a clear error lets an operator inspect and decide — prioritizing data correctness and auditability over automatic recovery. Fixed by adding `_ensure_index_concurrently()`: before treating any existing same-named index as "already done," it reads `pg_indexes.indexdef` and `pg_index.indisvalid`/`indisready` (via `to_regclass(:name)`, not a `::regclass` cast, which hit an asyncpg bind-parameter syntax error); if the index is invalid, not ready, or valid-but-differently-defined, the migration raises `RuntimeError` explaining the detected state and the exact recovery step (`DROP INDEX CONCURRENTLY IF EXISTS ...`, then re-run) — following the same `raise RuntimeError(f"Migration XXXX aborted: ...")` convention already used ~20 times in migration `0009_role_consolidation.py`. All four states (no existing index; existing valid+matching; existing invalid/not-ready; existing valid-but-mismatched) were manually exercised against a live PostgreSQL 16 instance before being captured as regression tests, including `test_migration_0011_interrupted_concurrent_build_fails_closed_not_silent_skip` (a real `CREATE INDEX CONCURRENTLY` build, manually invalidated to reproduce an interrupted-build catalog state, confirms the rerun fails loudly with no partial application, then confirms the documented drop-and-rerun recovery converges) and `test_migration_0011_mismatched_definition_fails_closed`, plus a new `test_migration_0011_planner_uses_the_new_index_for_first_page_transaction_query` paralleling the existing equipment planner assertion.
  2. **Round 2:** recorded APPROVE WITH NON-BLOCKING COMMENT — one finding, **PR14B-L2**, that the PR description still described the superseded Round 1 behavior (`IF NOT EXISTS` without invalid-index detection, six tests, a stale 614-test count). Fixed by rewriting the description's "Deployment safety" and "Test plan" sections to describe `_ensure_index_concurrently()`, the fail-closed invalid/not-ready/definition-mismatch handling, the drop-and-rerun recovery path, all nine PR14B migration tests, and the exact-head CI counts (617 total: 467 non-PostgreSQL + 150 PostgreSQL). No code change required for Round 2; the review confirmed Round 1's `PR14B-H1`/`PR14B-M1`/`PR14B-L1` findings fully resolved.
- **Testing decision:** Nine PostgreSQL-marked regression tests in `backend/tests/test_postgres_integration.py`: fresh-install convergence; historical-upgrade/downgrade/re-upgrade round trip; index column order/direction inspected directly via `pg_indexes.indexdef` (SQLAlchemy's generic reflection does not reliably report index column direction); planner assertions for both `equipment` and `borrow_transactions` first-page queries (`Index Scan` present, no `Sort` node); cursor-pagination result-set completeness (120 rows, full traversal, no duplicates/gaps, matches unpaginated order); explicit `COUNT(*)` non-regression check; the interrupted-build fail-closed-with-recovery test; and the mismatched-definition fail-closed test.
- **Source:** Branch `feature/pr14b-pagination-ordering-indexes`, baseline `4d891ac8f9f1cc1ada45347d384d06fde705a97a` (Roadmap PR14A governance sync merge, GitHub PR #47). `docs/audits/02-backend-architecture-audit.md` Finding 5.2; `docs/audits/04-consolidated-implementation-plan.md` Part D (PR14); `docs/audits/06-pr14b-pagination-index-evidence.md`.
- **Status:** Merged. GitHub PR #48, squash SHA `82e289d40811b413659e7303a1690b66275e9759`, after both review rounds above were fully addressed.
- **Consequences:** No API, pagination-logic, or `COUNT(*)` change — confirmed by the diff itself (migration + tests + evidence doc only). `equipment`/`borrow_transactions` first-page and representative-filtered queries now use the new indexes where the planner chooses them (verified structurally, not assumed); a documented, accepted deep-cursor-depth limitation exists beyond this system's confirmed real-world scale. **Roadmap PR14 (both PR14A and PR14B slices) is now fully complete.** Roadmap PR15 (Observability and Schema Hygiene, which also covers PR14's deferred Operational Logging scope item) is now the next planned item. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9, PR10, PR11, PR12, and PR14A.

## Roadmap PR15 (PR15A slice) — Observability

- **Decision:** Treat Roadmap PR15 ("Observability and Schema Hygiene," which also covers PR14's deferred Operational Logging scope item) as an Epic implemented through multiple focused slices, following the same lettered-slice precedent as PR7/PR8/PR9/PR14, per an architecture-approved design revision (`docs/design/PR15_OBSERVABILITY_SCHEMA_HYGIENE_PLAN.md`, Revision 2, uncommitted design doc per this repository's established convention). **PR15A** is scoped to observability only: structured logging, request/correlation IDs (reusing the existing request-context mechanism rather than introducing a parallel one), async-safe `ContextVar` propagation, exactly one bounded access-log event per request, background-job run IDs, and aggregate import-commit logging. Explicitly excludes schema migrations, timezone migrations, FK `ondelete` policy changes, CHECK constraints, index naming standardization (all deferred to PR15B), and application metrics, tracing, dashboards, log aggregation, and alerting (not scheduled to any PR15 slice; remain open Roadmap PR15 scope pending a future slice or an explicit governance decision to remove them — Roadmap PR15 as a whole is not complete once PR15A merges).
- **Context:** `docs/audits/04-consolidated-implementation-plan.md` Part D's PR15 entry, combined with a Repository Owner design-review round that produced a complete Roadmap PR15 disposition matrix (every listed topic — operational logging, structured logging, request correlation, metrics, tracing, alerting, log aggregation, operational dashboards, `ondelete` policies, users soft-delete, CHECK constraints, index naming, schema hygiene, timezone handling — assigned an explicit disposition: included in PR15A, included in PR15B, already completed by an earlier PR, or deferred with a governance justification) and a timezone policy required before any PR15B migration proposal. PR15A is the first implementation slice approved from that design; PR15B (schema hygiene) requires a separate architecture approval before implementation begins.
- **What was built (`app/core/log_context.py`, new):** `contextvars.ContextVar`-based `request_id`/`correlation_id`/`job_run_id`, propagated async-safely through a request's or job's whole call chain (not thread-local, which is unsafe under asyncio's cooperative concurrency), plus `RequestContextFilter`, a `logging.Filter` attached to the log handler that fills these onto every `LogRecord` unless a call site already supplied a value via `extra=`.
- **What was built (`app/core/logging.py`):** `JsonFormatter` — one JSON object per log line (timestamp, level, logger, message, correlation IDs, a small fixed allowlist of extra fields, exception traceback when present); the allowlist is deliberate, not a passthrough of `record.__dict__`, so a stray `extra={...}` field at some future call site can never silently reach output. `configure_logging()` explicitly clears the root logger's existing handlers before installing its own JSON handler, rather than relying on `logging.basicConfig()`'s default idempotency (a silent no-op once the root logger already has any handler) — deterministic regardless of whether Uvicorn, pytest, or this module happens to configure logging first, and idempotent on repeat calls. `safe_log()` — a fail-safe wrapper: runs a logging call and guarantees neither it nor its own best-effort fallback report can ever propagate an exception back to the caller.
- **What was built (`app/main.py`):** `request_context_middleware` sets/reuses `X-Request-ID`/`X-Correlation-ID` (an inbound header is validated against a conservative charset/length pattern before reuse, never trusted verbatim), emits exactly one access-log event per request (method, route *template* — not the raw URL, to keep log cardinality bounded; unmatched routes fall back to a fixed `"unmatched"` label) via `safe_log()` in a `finally` block, and unconditionally resets both ContextVars. All four exception handlers pass request/correlation IDs explicitly via `request.state` (not the ambient `ContextVar`), because Starlette's catch-all `Exception` handler runs inside `ServerErrorMiddleware`, which wraps *outside* this middleware — for a genuinely unhandled exception, the `ContextVar` is already reset by this middleware's `finally` block before that handler logs, but `request.state` survives regardless.
- **What was built (`app/worker/scheduler.py`):** `check_pm_cal_due()` wrapped with an independent `job_run_id` (deliberately not the HTTP request-ID mechanism — a background job is not a request) and run duration; both existing success-path log lines and the failure-path `logger.exception()` call now route through `safe_log()`.
- **What was built (`app/services/import_service.py`):** `_commit_rows()`'s post-commit success log and post-rollback failure log both route through `safe_log()`; the success log carries only aggregate row-count statistics, never the filename or any row/cell content.
- **Review-driven correctness fixes (three independent Codex reviews on Draft PR #50, each on a new exact head, before the PR was squash merged):**
  1. **Review 1 (review ID `4787144983`, reviewed head `746732dc2d758286d4340cf4628327e1206b8329`, CI run `30267254839`, 5/5 jobs green)** — the substantive review decision was **REQUEST CHANGES** (surfaced by GitHub as `COMMENTED` only because the reviewing account owns the PR), with two merge-blocking findings. **PR15A-H1:** `configure_logging()` relied on `logging.basicConfig()`'s default idempotency, which is a silent no-op once the root logger already has any handler — reproduced by installing a root `StreamHandler` before calling `configure_logging(False)` and confirming its formatter stayed unset. Since Uvicorn commonly configures logging before importing the application, the JSON formatter could silently never install, depending on import order. **PR15A-H2:** the new post-commit import-success log call in `_commit_rows()` ran after `await db.commit()` had already succeeded; a failure there could turn an already-committed, successful import into an HTTP 500. The access-log boundary was also incomplete: its fallback `logger.warning()` was itself unguarded.
  2. **Review 2 (review ID `4788591587`, reviewed head `c32270e01073fb486066d5f95548282056f3b930`, CI run `30277548822`, 5/5 jobs green)** — **REQUEST CHANGES.** `PR15A-H1` confirmed resolved: `configure_logging()` now explicitly clears the root logger's existing handlers before installing its own, deterministically, with a new test reproducing the original pre-existing-handler failure mode. `PR15A-H2R` (the unaddressed remainder of H2): the primary post-commit `logger.info()` call was now caught, but the fallback `logger.warning()` immediately following it was itself unguarded — if the same broken logging subsystem affected the fallback too, `_commit_rows()` would still propagate an exception after the database/audit commit had already succeeded. The identical gap existed in the access-log fallback (a doubly-broken logging path would mask the response/real exception and skip the ContextVar resets below it) and in scheduler completion logging (still inside the job's broad business `try`, so a completion-log failure was caught and reported as a job failure, followed by another unguarded exception log).
  3. **Review 3 (review ID `4789829543`, reviewed head `eeae67542d02e1dc266a15979c2b02857020f872`, CI run `30286421490`, 5/5 jobs — Backend tests non-PostgreSQL, Backend tests PostgreSQL, Alembic migration upgrade validation, Frontend build, `git diff --check` — all green)** recorded **APPROVE WITH NON-BLOCKING COMMENTS.** `PR15A-H2R` confirmed resolved: `safe_log()` — a small helper that runs a log call and guarantees neither it nor its own best-effort fallback report can ever propagate — now wraps the access-log emission, both scheduler success/failure log calls, and both import success/failure log calls, independently verified at this exact head by 24/24 passing tests in `backend/tests/test_observability_logging.py` (new regression tests covering the double-failure case — the primary log call *and* its own fallback both raising — for all three paths). **PR15A-M1** (non-blocking, explicitly accepted as a deferred follow-up, not a merge blocker): the four exception-handler log lines in `app/main.py` still log the raw request path (`request.url.path`) rather than the route template used by the access-log line.

  Each fix was pushed to a new exact head on the same Draft PR before merge — not discovered or fixed after PR #50 entered the baseline.
- **Testing decision:** `backend/tests/test_observability_logging.py` (new, 24 tests): concurrent-request `request_id` isolation; `ContextVar` reset in `finally` (including when the job/request raised); invalid/oversized/unsafe-character inbound request IDs rejected and never logged; exception-path logging for all four handler types (including the genuinely-unhandled-exception path, using the `ASGITransport(raise_app_exceptions=False)` pattern already established in `tests/test_exception_handling.py`); exactly one access-log event per request; route template (not raw URL) in the access log, with a fixed `"unmatched"` fallback; sensitive-data non-persistence (passwords, BCM codes, Item Numbers, filenames never appear in formatted log output, even via a stray `extra=`); the JSON formatter's fixed extra-field allowlist; `configure_logging()`'s idempotency when a handler already exists; and fail-safe coverage for every post-success logging path (access log, scheduler completion, import completion), including the double-failure case, for both `safe_log()` itself and each of its three call sites.
- **Source:** Branch `feature/pr15a-observability`, baseline `a43b680a5558aa322a613b3e3eba0eeb45858edf` — the documentation-only post-merge governance sync recording Roadmap PR14B's completion, GitHub PR #49 (not GitHub PR #48/`82e289d`, PR14B's own squash commit, which is one commit further back). `docs/audits/04-consolidated-implementation-plan.md` Part D (PR15); `docs/design/PR15_OBSERVABILITY_SCHEMA_HYGIENE_PLAN.md` (Revision 2, uncommitted).
- **Status:** Merged. GitHub PR #50, squash SHA `e250638db186f8e4dc3358bd475e9cf4eebc0bc8`, after all three review rounds above were fully addressed.
- **Consequences:** No schema or migration change. **No breaking API changes:** the implementation adds backward-compatible response headers only (`X-Request-ID`, `X-Correlation-ID`); existing clients continue to function without modification, and business semantics, response bodies, and status codes remain unchanged. No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or business workflow. **PR15A is now fully complete. Roadmap PR15 (the Epic) is NOT fully complete** — PR15B (Schema Hygiene) is the next planned item, and application metrics, tracing, dashboards, log aggregation, and alerting remain open Roadmap PR15 scope, not scheduled to any slice, pending a future slice or an explicit governance decision to remove them from scope; per binding governance direction, Roadmap PR15 may not be marked complete until every one of its topics has been implemented, completed by an earlier PR, or explicitly removed through a governance decision. `docs/ROADMAP.md`'s baseline was updated by the dedicated documentation-only post-merge governance sync that follows this entry — the same pattern used after Roadmap PR9, PR10, PR11, PR12, PR14A, and PR14B.

## Roadmap PR15 (PR15B slice) — Schema Hygiene

- **Decision:** Implement the architecture-approved PR15B design (`docs/design/PR15B_SCHEMA_HYGIENE_PLAN.md`, GitHub PR #52) as three independently-revertible migrations, per that design's approved three-migration split: `0012_timezone_conversion.py` (timezone), `0013_fk_ondelete_policy.py` (FK policy), `0014_index_naming_convergence.py` (index/constraint naming). No architecture, business-rule, or API contract change — this slice is schema hygiene only, exactly as scoped by the approved design.
- **Context:** The approved design established one binding invariant for every migration execution path: every rename, `ON DELETE` change, and type conversion must be decided only after full semantic catalog-state verification, applied identically to upgrade, downgrade, verify-and-no-op, legacy-name, and target-name paths — never a partial check, never assumed from a fixed before-state. An independent design-compliance review, conducted against this implementation before this branch's Pull Request was opened, verified that invariant end to end and raised three findings, all resolved before merge (see "What was fixed" below).
- **What was built (`0012_timezone_conversion.py`):** Converts `audit_logs.created_at`, `notifications.created_at`, `equipment_status_history.changed_at`, `borrow_transactions.borrowed_at`/`.returned_at` from naive `timestamp` to `timestamptz` via `AT TIME ZONE 'UTC'` — not a bare cast, since every existing value's write path traces to `datetime.utcnow()` (confirmed by grep), so the stored wall-clock numbers are already UTC by construction. `borrow_transactions.due_at` is deliberately excluded and remains naive: its historical values were client-supplied with no server-side timezone normalization, so there is no evidence to support reinterpreting them as UTC. Classifies each column's actual `information_schema.columns.data_type` into needs-transformation / already-`timestamptz` (no-op) / unexpected-type (fail closed) before ever running the conversion expression, so a fresh install that already produces `timestamptz` (via the paired ORM `UTCDateTime` change) is never re-converted — re-running the expression against an already-aware column would silently re-derive the value from the migration session's effective timezone, not a fixed shift.
- **What was built (`0013_fk_ondelete_policy.py`):** Makes `ON DELETE RESTRICT` explicit on all 25 foreign keys — zero observable behavior change, since the only `DELETE` endpoint in the running API (`DELETE /equipment/{id}`) is already a soft delete and no FK's `ondelete` behavior has ever been exercised by any code path. Paired with `ondelete="RESTRICT"` on all 25 ORM `ForeignKey()` declarations in the same commit, so `Base.metadata.create_all()` (and the SQLite test suite built from it) matches the post-migration PostgreSQL catalog. One shared helper, `_classify_fk()`, drives both upgrade and downgrade identically: it always runs the full semantic-definition comparison (referenced table/columns, `ON UPDATE`, deferrable/deferred state, validation state, `pg_get_constraintdef()`) before ever inspecting `confdeltype`, and only then decides needs-transformation / already-at-target (no-op) / fail-closed.
- **What was built (`0014_index_naming_convergence.py`):** Renames the 5 hand-named `idx_`-prefixed indexes (4 GIN trigram indexes, 1 partial unique safety index) and 7 PostgreSQL-auto-named `<table>_<column>_key` unique constraints onto the `ix_`/`uq_` convention already used by the other 29 indexes and 4 named constraints — 100% `ALTER INDEX`/`ALTER TABLE ... RENAME CONSTRAINT`, zero rebuild. Paired with explicit `UniqueConstraint(name="uq_...")` declarations replacing bare `unique=True` on the 7 affected columns, and the partial unique safety index (`idx_tx_one_active_borrow` → `ix_borrow_transactions_one_active_borrow`) declared under its target name directly in the ORM `Index(...)`. One shared classifier, `_classify_rename()`, drives every path (legacy-name, target-name, upgrade, downgrade) identically: full semantic-definition comparison (`pg_get_indexdef()`/`pg_get_constraintdef()`, access method, uniqueness, indexed columns/expressions/predicates, collation, included columns) plus health-state verification (`pg_index.indisvalid`/`indisready`) before any outcome is decided — an object matching every definitional check but unhealthy is never treated as a valid rename source or no-op target.
- **What was fixed (independent design-compliance review, before this branch's Pull Request was opened):**
  1. **H1** — migration `0014` originally verified only partial metadata (name plus a single field) before renaming or accepting an object as already-converged on some execution paths, rather than the full semantic-definition-plus-health check described above, applied uniformly. Fixed by introducing the single shared `_classify_rename()` helper, used unmodified by all four call sites (legacy-name/target-name × upgrade/downgrade).
  2. **H2** — migration `0013`'s downgrade path originally verified only `confdeltype` before reverting a foreign key to `NO ACTION`, rather than the same full-definition check its upgrade path used — a mismatched FK (e.g. pointing at the wrong referenced table, but coincidentally carrying the expected `confdeltype`) could have been silently reverted without the mismatch ever being detected. Fixed by introducing the single shared `_classify_fk()` helper described above, used identically by both directions.
  3. **H3** — migration `0014`'s `_ConstraintVerifier.fetch()` originally collapsed two distinct catalog states into `None`: a name that is truly absent (neither an index nor a unique constraint exists under it), and a name in a genuinely PARTIAL state (only one of the two exists) — silently treating the second as the first could let a leftover standalone index (or constraint) be renamed onto, or no-op'd past, without the inconsistency ever surfacing. Fixed by introducing an explicit `_CatalogState` (ABSENT/COMPLETE/PARTIAL) wrapper returned by both verifiers' `fetch()` methods; `_classify_rename()` now checks for PARTIAL on both the legacy and target name, in both directions, before any ABSENT/COMPLETE-based outcome is reached.
- **Testing decision:** `backend/tests/test_postgres_integration.py` — fresh-install, historical-upgrade (`0011 → head`), downgrade/re-upgrade, and second-run-is-noop coverage for all three migrations; explicit fail-closed regression tests for a mismatched FK/index/unique-constraint definition, both-names-present, an unhealthy index under both the legacy and target name (isolated `indisvalid`/`indisready` cases and the combined interrupted-concurrent-build case), a downgrade-direction FK mismatch (asserting zero mutation to any other FK), and all three PARTIAL-catalog-state combinations (valid target + legacy standalone index; valid legacy + target standalone index; a downgrade-direction partial state) — every fail-closed test asserts `RuntimeError`, zero schema mutation, and byte-for-byte unchanged definitions/health flags on every touched object afterward. A combined schema-convergence test compares full `pg_get_constraintdef()`/`pg_get_indexdef()` definitions and health flags (not just names) between the fresh-install and historical-upgrade paths for all three migrations together. `backend/tests/test_utc_datetime_invariant.py` (new) covers the SQLite-side write invariant below.
- **UTC write invariant (`app/models/mixins.py`):** `UTCDateTime.process_bind_param()` now fails closed (raises `ValueError`) on a non-UTC aware datetime rather than silently normalizing it to UTC, since this application has no legitimate call site that constructs one — every write already uses `datetime.now(timezone.utc)` (the three remaining `datetime.utcnow()` call sites, `auth_service.py::last_login_at`, `crud/transaction.py::returned_at`, `crud/equipment.py::soft_delete()::deleted_at`, were fixed in this same slice) — so a non-UTC value reaching this column indicates a real upstream bug, not a case to silently correct. A naive value is passed through unchanged (assumed UTC, this column's established convention).
- **Source:** Branch `feature/pr15b-schema-hygiene`, baseline `6a845140832b6269c8d7d0177c78fc00cb828f26` (a documentation audit and Roadmap consistency pass, GitHub PR #53). `docs/design/PR15B_SCHEMA_HYGIENE_PLAN.md` (GitHub PR #52, architecture-approved).
- **Status:** Merged. GitHub PR #54, squash SHA `6f66d76`, after the independent design-compliance review above (APPROVE WITH NON-BLOCKING COMMENTS) and one incremental re-review of the same head after a `knowledge/CONTEXT.md` merge-conflict rebase against the target branch's newer tip (no implementation file touched by the rebase; APPROVE WITH NON-BLOCKING COMMENTS). CI (5/5 jobs: Backend tests PostgreSQL, Backend tests non-PostgreSQL, Alembic migration upgrade validation, Frontend build, `git diff --check`) was green on the exact merged head.
- **Consequences:** **PR15B is now fully complete — both of Roadmap PR15's scheduled slices (PR15A Observability, PR15B Schema Hygiene) are complete.** Per the same binding governance direction recorded in the PR15A entry above, **Roadmap PR15 (the Epic) is still NOT fully complete** — application metrics, tracing, dashboards, log aggregation, and alerting remain open Roadmap PR15 scope, not scheduled to any slice, pending a future slice or an explicit governance decision to remove them. No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or business workflow. The next planned item is Roadmap PR16 (Reporting Foundation — distinguishing actual transaction timestamp, `business_date`, and `shift`).

## Roadmap PR16 — Owner Decision #1 (Shift Boundary Policy)

- **Decision:** The Repository Owner confirms the full Day/Night shift boundary policy required by the architecture-approved PR16 design (`docs/design/PR16_REPORTING_FOUNDATION_PLAN.md`, GitHub PR #56):
  - **Night→Day transition (Day shift start):** `08:00` `Asia/Bangkok`.
  - **Day→Night transition (Night shift start):** `20:00` `Asia/Bangkok`.
  - **`business_date_anchor`:** `shift_start_date` — every instant within a shift, including the post-midnight portion of an overnight Night shift, takes the calendar date the shift *started* on. A Night shift starting `2026-07-28 20:00` and running past midnight is entirely `business_date = 2026-07-28`, not split across two business dates.
  - **`on_demand` dispatch classification:** a `dispatch_type = on_demand` transaction (not tied to one of the four confirmed `RoutineRound` values) is classified purely by `borrowed_at`'s `Asia/Bangkok` clock time against the two transition times above — identically to a `RoutineRound`-tied dispatch, with no special-case rule.
- **Context:** The PR16 design (independently reviewed, GitHub PR #56, reviews `4799462477`/`4799626588`) explicitly declined to invent this policy, per `docs/GLOSSARY.md`'s instruction not to invent fixed Day/Night boundaries, and flagged it as a blocking "Open Owner Decision #1" — a placeholder `_ShiftBoundaryPolicy` shape (both transition times, plus an explicit `business_date_anchor` rule distinguishing `shift_start_date` from `instant_calendar_date`) was specified, but left uninstantiated, pending exactly this decision. This entry records the Repository Owner's answer to all four required inputs ((a)–(d) in the design's §18).
- **Source:** `docs/design/PR16_REPORTING_FOUNDATION_PLAN.md` §7 (`_ShiftBoundaryPolicy`) and §18 (Owner Decision #1), updated in place to record these confirmed values, on branch `docs/pr16-owner-decision-1`, baseline `3e8d015` (GitHub PR #56 squash merge).
- **Status:** Decided. Not yet implemented — no code, migration, or schema change exists yet for this policy; `backend/app/core/reporting_time.py` (PR16 Implementation Slice 1) is the first place these values will be instantiated.
- **Consequences:** Roadmap PR16 Implementation Slice 1 (`backend/app/core/reporting_time.py` — the `Shift` enum, `_ShiftBoundaryPolicy`, the pure-Python and SQL-expression derivation twins) is now unblocked and may begin. No other Roadmap PR's scope, business rule, lifecycle state, or workflow is affected by this decision — it resolves exactly one previously-open input to the already-approved PR16 design, nothing more.

## Roadmap PR16 — Reporting Foundation Complete

- **Decision:** Implement the architecture-approved PR16 design (`docs/design/PR16_REPORTING_FOUNDATION_PLAN.md`, GitHub PR #56) as four independently-shippable Implementation Slices, per the design's own §16 slice plan and Owner Decision #1 (shift boundary policy, recorded above) — no architecture, business-rule, or workflow change beyond what the design and that decision already establish.
- **What was built:**
  - **Slice 1** (`backend/app/core/reporting_time.py`, GitHub PR #58, squash SHA `e8ef4da`): the `Shift` enum, the confirmed `_ShiftBoundaryPolicy` (Owner Decision #1's values), `business_date_and_shift()` (pure-Python reference) and `business_date_and_shift_sql()` (SQLAlchemy-expression twin, dialect-compiled for PostgreSQL `AT TIME ZONE 'Asia/Bangkok'` and a SQLite `+7 hours` literal-shift test-suite fallback — Thailand has held a single DST-free UTC+7 offset since 1920, so the two are provably equivalent). Tested for parity against each other on every shift-boundary/midnight/rollover case (`backend/tests/test_reporting_time.py`).
  - **Slice 2** (`app/models/transaction.py`/`app/schemas/transaction.py`, GitHub PR #59, squash SHA `bd4a02b`): `dispatch_business_date`/`dispatch_shift`/`receipt_business_date`/`receipt_shift` computed `@property`s on `BorrowTransaction`, surfaced on `TransactionOut` via Pydantic v2's `from_attributes=True` — no service/API-layer code needed. `receipt_business_date`/`receipt_shift` are `None` until the transaction is received, mirroring the existing `receipt_outcome` contract.
  - **Slice 3** (`app/crud/transaction.py::search()`/`app/api/v1/transactions.py::list_transactions()`, GitHub PR #60, squash SHA `6a28d73`): `business_date_from`/`business_date_to`/`shift`/`event` (`Literal["dispatch", "receipt"] = "dispatch"`) query parameters on the existing `GET /transactions`, filtering against the *derived* `business_date`/`shift` expression (never `datetime.combine`-based bounding of the raw timestamp, which remains exclusive to the existing `from_date`/`to_date` filters) — a new, separate `business_date_from > business_date_to` → `400 INVALID_INPUT` check, distinct from the pre-existing `from_date`/`to_date` check. An open transaction under `event=receipt` is silently excluded from any non-null filter (`receipt_business_date`/`receipt_shift` are `NULL`), not treated as an error. An implementation-readiness review conducted before this slice's code was written surfaced a real defect in the already-merged Slice 1 module: `business_date_and_shift_sql()`'s `shift` `CASE` expression silently returned `'night'` for a NULL input column instead of `NULL`, since standard SQL `CASE WHEN <NULL comparison>` is never `TRUE` — fixed with an explicit `column.is_(None)` branch and regression tests on both SQLite and PostgreSQL, folded into this slice's own commit since the defect would otherwise have first become externally observable exactly here (an open transaction filtered by `event=receipt`).
  - **Slice 4** (`frontend/src/pages/EquipmentDetailPage.tsx`, GitHub PR #61, squash SHA `ac19505`): `business_date_from`/`business_date_to` date pickers, `shift` selector, and `event` selector, as an explicitly separate control group from the existing `from_date`/`to_date` pair — never merged with or substituted for it. Committed via an Apply/Clear pair (not live on every keystroke, unlike the existing `from_date`/`to_date`/`dispatch_type`/`routine_round` controls), backed by URL search params as the single source of truth for the *applied* filter values. Frontend-only: `business_date`/`shift` are never computed client-side, only selected and sent verbatim.
- **Review chronology:**
  - Slice 3 (GitHub PR #60): one independent Codex review (review ID `4803420465`, base `bd4a02b`, reviewed head `a5a7dfc020f0b94b0832148ff4dd362ab4aec951`, CI run `30415732999`, 5/5 jobs green) recorded **APPROVE**, no blocking or non-blocking findings — the diff was narrow and every one of 6 explicit readiness-check points (inclusive bounds, `shift` values/omitted behavior, `event` mapping, `business_date` as the primary filter, date-range validation, unchanged pagination/ordering) had a dedicated test.
  - Slice 4 (GitHub PR #61): two independent Codex review rounds, on two different heads, not one round. **Round 1** (review ID `4803665535`, base `6a28d733b48fdd404bd371355f5cbae0c427400`, reviewed head `1e344f8001c9fd2d5b7a2e70594bc204a9b25636`, CI run `30417953722`, 5/5 jobs green) recorded **REQUEST CHANGES** with one merge-blocking finding, **PR16-S4-H1** (referred to as **PR61-H1** elsewhere in this repository's task tracking): the `เหตุการณ์` (event) selector's "ทั้งหมด" (All) option serialized to `event: undefined`, and the backend's `event` parameter (`Literal["dispatch", "receipt"] = "dispatch"`) has no "all" value — an omitted `event` silently means "dispatch," not "all events," so selecting "All" together with a `shift`/`business_date` filter silently narrowed results to dispatch-basis only while the UI's own label promised "all events." Confirmed against both the design (§8/§9/§16, all of which define `event` as a strict `dispatch|receipt` two-value basis with no third value) and the merged backend code directly, before any fix was proposed; plus one non-blocking UX note (draft filter-control state can go stale across browser Back/Forward navigation without a full remount — deferred, not a merge blocker). Fixed without any backend change or client-side dispatch/receipt calculation: `business_date_from`/`business_date_to`/`shift` are only meaningful together with one concrete event basis, so they are now disabled until a concrete event is chosen, cleared on switching back to "All," and — as the single authoritative gate applied where the request is actually built, not just at Apply-click time — never sent whenever the *applied* `event` resolves to "All," including from a hand-edited or stale URL. Regression tests added for all three `event` states (All/Dispatch/Receipt) plus the disabled-control and stale-URL cases. **Round 2** (review ID `4803863196`, incremental range `1e344f8001c9fd2d5b7a2e70594bc204a9b25636..a89237d4d54b99d3d8dc4c81d08e0394d3506e6a`, fixed/re-reviewed head `a89237d4d54b99d3d8dc4c81d08e0394d3506e6a`, CI run `30420209015`, 5/5 jobs green) confirmed PR16-S4-H1 resolved and recorded **APPROVE WITH NON-BLOCKING COMMENTS** — the Round 1 Back/Forward draft-state UX note remains an explicitly tracked, non-blocking follow-up.
- **Testing decision:** `backend/tests/test_reporting_time.py`, `backend/tests/test_transaction_search.py`, `backend/tests/test_postgres_integration.py` (backend, all four slices); `frontend/src/pages/EquipmentDetailPage.test.tsx` (frontend, Slice 4 plus the PR61-H1 fix) — full suites green at every merge (backend: 521 non-PostgreSQL + 176 PostgreSQL after Slice 3; frontend: 151 after the PR61-H1 fix).
- **Source:** `docs/design/PR16_REPORTING_FOUNDATION_PLAN.md` (GitHub PR #56, architecture-approved); Owner Decision #1 (see the entry above, GitHub PR #57). Slices implemented sequentially, each branched from the previous slice's own squash-merge SHA, never from a sibling slice's branch: Slice 1 baseline `5ace425` (Owner Decision #1 sync); Slice 2 baseline `e8ef4da`; Slice 3 baseline `bd4a02b`, reviewed at head `a5a7dfc020f0b94b0832148ff4dd362ab4aec951` (squash-merged as `6a28d73`); Slice 4 baseline `6a28d73`, Round 1-reviewed at head `1e344f8001c9fd2d5b7a2e70594bc204a9b25636`, PR16-S4-H1 (PR61-H1) fixed and Round 2-reviewed at head `a89237d4d54b99d3d8dc4c81d08e0394d3506e6a` — a fixed/re-reviewed head, not a new baseline (same branch/PR as Slice 4, pushed before merge, not a separate PR).
- **Status:** Merged. GitHub PRs #58 (`e8ef4da`), #59 (`bd4a02b`), #60 (`6a28d73`), #61 (`ac19505`) — all four Implementation Slices are complete.
- **Consequences:** **Roadmap PR16 (Reporting Foundation) is now fully complete.** `GET /transactions` can be filtered by `business_date_from`/`business_date_to`/`shift`/`event` (backend, Slice 3) with matching frontend controls (Slice 4), without losing the actual event timestamp — PR16's own Roadmap acceptance criterion ("New reporting data can be filtered by `business_date` and `shift` without losing the actual event timestamp") is met end to end for both dispatch and receipt events. No new endpoint, no export, no dashboard, and no migration beyond what Slices 1-2 already established (none — `business_date`/`shift` are computed, never persisted). No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or business workflow. The next planned item is Roadmap PR17 (Date/shift-filtered Receive, Issue, and Equipment Verify Checklist reports).

## Roadmap PR17 — Owner Decision #1 (Equipment Verify Checklist Definition)

- **Decision:** The Repository Owner confirms **Option A — Equipment master-data/status-history checklist** (`docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md` §7.3(A)/§18) as the definition of "Equipment Verify Checklist" for Roadmap PR17. Concretely:
  - Equipment Verify Checklist is a **read-only, current-state snapshot** of the pool's own `Equipment` master records and their status — realtime, no caching, no materialized snapshot.
  - It supports exactly the approved filters the merged design defines for this report: equipment category, current equipment status, and department (`equipment_category_id`/`status`/`department_id`, §9/§10.3). It does **not** support a `ward_id` filter — `Equipment` has no direct Ward relationship.
  - It does **not** create a physical-verification workflow. It does **not** record verification time, verification result, verifying operator, condition assessed at verification, pass/fail state, verification notes, or any reconciliation outcome. There is no "verification" action to complete under this interpretation — the report is a listing, not a task list.
  - It introduces **no new equipment lifecycle state**. `EquipmentStatus`'s existing four values (`AVAILABLE_AT_POOL`/`ISSUED_TO_WARD`/`UNAVAILABLE_DEFECTIVE`/`DECOMMISSIONED`, Roadmap PR6) are displayed as-is, never extended or reinterpreted.
  - It requires **no database migration** — the report reads existing `Equipment` columns only.
  - **Option B** (a genuine physical-verification event workflow — an operator recording "verified equipment X at time Y, condition Z") is explicitly **not** chosen. Physical verification, if ever wanted, is **outside Roadmap PR17** and requires its own, separately-numbered future Roadmap item and its own design/data-model/migration decision, mirroring how Shift Sessions/Standby Snapshots are tracked today (`docs/ROADMAP.md` "Confirmed future work") — not something this decision authorizes or schedules.
- **Context:** The PR17 design (`docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md`, §2/§6.3/§7.3/§18) found no hospital business process behind "Equipment Verify Checklist" confirmed anywhere in this repository's authoritative documentation, and flagged it as a blocking Owner Decision #1 — the same "flag rather than guess" discipline PR16's Day/Night boundary decision (above) already established for this repository. Two full candidate interpretations were specified in the design so it stayed reviewable despite the open decision; this entry records the Repository Owner's answer, obtained directly before GitHub PR #68's implementation began.
- **Source:** `docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md` §18 (Owner Decision #1), updated in place to record this resolution — the original unresolved framing is preserved immediately below the resolution note, unaltered, as the historical record, mirroring how PR16's own Owner Decision #1 entry (above) was recorded. GitHub PR #68, branched from baseline `8a1a280` (PR17 Slice 3's squash-merge SHA, GitHub PR #67).
- **Status:** Decided and implemented. GitHub PR #68 (Roadmap PR17 Slice 4) implements this resolved decision: `GET /reports/equipment-verify-checklist` (`app/crud/equipment.py::list_for_verify_checklist`, `app/api/v1/reports.py`) and its frontend screen (`EquipmentVerifyChecklistPage.tsx`).
- **Consequences:** Roadmap PR17 Slice 4 (Equipment Verify Checklist, previously blocked per §17/§18) is unblocked and implemented. No other Roadmap PR's scope, business rule, lifecycle state, or workflow is affected — this resolves exactly one previously-open input to the already-approved PR17 design, nothing more. **Roadmap PR17 is not yet declared complete by this entry** — per the design's own §17 Final Slice rule, that governance-completion entry (recording all of Receive, Issue, and Equipment Verify Checklist resolved, and advancing the Roadmap's next planned item to PR18) is a separate, dedicated entry made only once GitHub PR #68 itself has merged.

## Roadmap PR17 — Operational Reports Complete

- **Decision:** Implement the architecture-approved PR17 design (`docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md`, GitHub PR #63) as four independently-shippable Implementation Slices plus this Final Slice, per the design's own §17 slice plan and Owner Decision #1 (Equipment Verify Checklist definition, recorded above) — no architecture, business-rule, or workflow change beyond what the design and that decision already establish.
- **What was built:**
  - **Design** (GitHub PR #63, squash SHA `b935ac2`): `docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md` — the architecture-approved plan for Receive, Issue, and Equipment Verify Checklist reports, including the originally-open Owner Decision #1 (Equipment Verify Checklist definition).
  - **Slice 1** (`app/crud/transaction.py::search()`, internal report query functions, GitHub PR #65, squash SHA `ddb9733`): the `equipment_category_id` join, `operator_id` filter, and `require_receipt` unconditional predicate enforcing the Receive Report's completed-receipt-only rule regardless of which other filters are present; the confirmed backend-only deterministic ordering for the Issue Report.
  - **Slice 2** (`app/schemas/transaction.py::ReportTransactionOut`, `app/api/v1/reports.py`, `app/crud/user.py::list_operators`, GitHub PR #66, squash SHA `aeafb81`): `GET /reports/receive`, `GET /reports/issue`, and `GET /report-options/operators` — `VIEW_AND_REPORT_ROLES`-gated, cursor-paginated, with a dedicated report-only `ReportTransactionOut` schema (operator display fields kept off the shared `TransactionOut` contract) and a bounded historical-operator lookup (never a general user directory).
  - **Slice 3** (`frontend/src/pages/ReceiveReportPage.tsx`/`IssueReportPage.tsx`, `OperatorAutocomplete.tsx`, `ReportFilters.tsx`, GitHub PR #67, squash SHA `8a1a280`): Thai-first `/reports/receive` and `/reports/issue` screens, URL-state-backed business-date/shift/ward/category/operator filters, loading/empty/error states, on-screen result rendering that strictly preserves backend order.
  - **Slice 4** (`app/crud/equipment.py::list_for_verify_checklist`, `app/api/v1/reports.py`, `EquipmentVerifyChecklistPage.tsx`, GitHub PR #68, squash SHA `d4aaf0f`): `GET /reports/equipment-verify-checklist` and its frontend screen, per Owner Decision #1's resolution to interpretation A (recorded above) — a read-only, current-state listing of `Equipment` master records, reusing `EquipmentOut` (which deliberately excludes `item_no`, per ADR-002/ADR-003) rather than inventing a new DTO. GitHub PR #68 also added structured malformed-cursor handling for this endpoint and hardened the shared cursor-decoding layer (`app/utils/pagination.py::decode_cursor`/`decode_alpha_cursor`) for invalid Base64, malformed JSON/payloads, invalid timestamps, and missing required fields — a malformed cursor of those kinds previously escaped as an uncaught exception (HTTP 500) and now returns the repository-standard structured `400 INVALID_INPUT` client error wherever those shared utilities are used. At the time of PR68/PR69, full cursor hygiene across every existing caller was not yet complete: `app/crud/user.py::list_operators` performed an unguarded `uuid.UUID(cursor_id)` after `decode_alpha_cursor()` returned, so a structurally well-formed alpha cursor carrying a non-UUID id could still reach an uncaught exception on that one caller-specific path. **This gap is now closed** — see the "Cursor-hygiene maintenance fix" note below.
- **Review chronology:** See the individual GitHub PRs and this file's prior entries for full per-slice review detail — Slice 2 (PR66-H1, `ge=1` on `limit` parameters), Slice 4 (this file's "Roadmap PR17 — Owner Decision #1" entry above, plus GitHub PR #68's incremental fix round: Owner Decision #1 documentation consistency and the malformed-cursor fix). No slice required a database migration.
- **Testing decision:** Backend and frontend regression suites green at every slice merge, PostgreSQL-backed cursor-pagination evidence for the Equipment Verify Checklist endpoint (`backend/tests/test_postgres_integration.py`), and dedicated malformed-cursor regression coverage (`backend/tests/test_pr17_cursor_validation.py`) proving the Equipment Verify Checklist endpoint, and every cursor-consuming endpoint (Receive, Issue, operator lookup, Equipment list), reject the malformed-Base64/malformed-JSON/missing-field cursor classes with `400 INVALID_INPUT` rather than an uncaught `500`. At the time of this entry, that coverage did not yet exercise the narrower well-formed-envelope-but-non-UUID-id case on `list_operators` — closed by the maintenance fix noted below.

- **Cursor-hygiene maintenance fix:** `app/crud/user.py::list_operators`'s caller-specific `uuid.UUID(cursor_id)` gap noted above is resolved: the function now validates the decoded cursor's UUID before any query executes, mirroring `equipment_crud.list_for_verify_checklist`'s established convention, and raises the existing `InvalidInputError` (`400 INVALID_INPUT`) for a non-UUID id, same as every other cursor-consuming endpoint. Covered by `backend/tests/test_operator_options_cursor_validation.py`. No other Roadmap PR17 scope, business rule, or contract changed. This is a narrowly scoped maintenance fix, not a new Roadmap item.
- **Source:** `docs/design/PR17_OPERATIONAL_REPORTS_PLAN.md` (GitHub PR #63, architecture-approved); Owner Decision #1 (see the entry above, GitHub PR #68). Slices implemented sequentially, each branched from the previous slice's own squash-merge SHA: Slice 1 baseline `b935ac2`; Slice 2 baseline `ddb9733`; Slice 3 baseline `aeafb81`; Slice 4 baseline `8a1a280`, incrementally fixed (Owner Decision #1 documentation consistency, cursor validation) and merged as squash SHA `d4aaf0f`.
- **Status:** Merged. GitHub PRs #63 (`b935ac2`), #65 (`ddb9733`), #66 (`aeafb81`), #67 (`8a1a280`), #68 (`d4aaf0f`) — all four Implementation Slices and the design are complete. This entry is the Final Slice per the design's own §17 rule: condition 1 (Owner Decision #1 resolved to interpretation A, and Slice 4 merged) is satisfied.
- **Consequences:** **Roadmap PR17 (Operational Reports) is now fully complete.** Receive, Issue, and Equipment Verify Checklist reports are all implemented, backend-owned for eligibility/semantics/ordering, cursor-paginated, and Thai-first on the frontend. No new equipment lifecycle state, no change to `TransactionOut`, no physical-verification workflow, and no database migration were introduced anywhere in Roadmap PR17. No changes to any other Roadmap PR's scope, dispatch/receipt/ward-correction/status-transition logic, or business workflow. The next planned item is Roadmap PR18 (PDF export, Excel export, and print-ready Hard Copy templates for the PR17 reports).

## Roadmap PR19A — Owner Decision #1 (Data Retention Policy)

- **Decision:** The Repository Owner approves the following Version 1 data retention policy for the Legacy Import Foundation (`docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md` §9, GitHub PR #83):
  - Active/current validation data is retained in full while an import session is non-terminal (`CREATED`/`VALIDATING`/`VALIDATED`/`VALIDATION_FAILED`/`DRY_RUN_RUNNING`/`DRY_RUN_COMPLETED`/`DRY_RUN_FAILED`/`EXECUTING` — the last two of which are explicitly *not* terminal, since re-validation/re-dry-run remain possible).
  - Validation-attempt history and row-level findings are retained for **180 days** after the import session enters a terminal state (`COMPLETED`/`FAILED`/`CANCELLED`).
  - After the retention period: persisted source bytes are deleted (moot in Version 1 — no raw bytes are ever stored, see below); row-level submitted values are deleted; finding details containing source values or PII are deleted or redacted.
  - Non-sensitive durable records are retained indefinitely and never purged: session identity, source checksum, dataset type, summary counters, attempt status/timestamps, final outcome, and all audit metadata.
  - The retention period is deployment-configurable (an environment/deployment setting), not an Administrator-editable database value in Version 1 — **no Administrator UI to change retention exists in V1.**
  - Retention cleanup must be auditable (one audit entry per session cleaned) and idempotent (safe to re-run, safe to interrupt and resume).
  - **No indefinite retention of source values or PII is authorized by this decision** — the 180-day clock applies without exception once a session is terminal.
- **Context:** The PR19A design (Rev 2, `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`, GitHub PR #83) established that `ValidationFinding.message`/`field` and `ImportSource.filename` may echo raw legacy source content — potentially including names or other identifying information carried over from AppSheet — but had not yet defined how long that content may be retained. Independent review (PR #83, round 2, finding H5) required this to be resolved as an explicit Owner Decision before implementation could proceed, per this repository's "flag rather than guess" discipline for exactly this class of open business/compliance decision (the same discipline PR16's Day/Night shift boundary and PR17's Equipment Verify Checklist definition, both recorded above, already established).
- **Source:** `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md` §9 (Data Retention), updated in Rev 3 to record and implement this decision architecturally — `terminal_at`/`retention_purged_at` schema columns (§4.1), the per-session redaction contract, and the ordering/idempotency rules for cleanup. GitHub PR #83 (`docs/pr19a-legacy-import-design` branch), baseline `729d1aa2f40db60a6056ecbb5bc1ab8e64e92e52`.
- **Status:** Decided. Not yet implemented at the time this entry was originally written — the `terminal_at`/`retention_purged_at` schema columns were assigned to Implementation Slice PR19A1; the actual retention-cleanup logic and its operational scheduling were, at that time, described as deferred to a later, unscheduled Retention Cleanup slice (design §9/§22), not bundled into PR19A1–A3. **Superseded by a later design revision, recorded here for historical-chronology accuracy:** the design doc's own §18/§21/§25 subsequently assigned retention-cleanup concurrency and its endpoint explicitly to PR19A3, not to a later unscheduled slice — see "Roadmap PR19A complete: PR19A1 + PR19A2 + PR19A3 merged" below. PR19A3 (GitHub PR #86) implements this policy at runtime: a `POST /import-sessions/retention/cleanup` endpoint, an atomic `SELECT ... FOR UPDATE SKIP LOCKED` claim so concurrent cleanup workers never process the same session, and fenced in-place redaction of source/row-error PII, enforced by the 180-day window this entry approved (deployment-configurable via `IMPORT_RETENTION_DAYS`, fail-fast validated at application startup). No background scheduler was added — the endpoint is a callable maintenance operation an operator or an external scheduler invokes; correctness does not depend on a specific invocation source, consistent with this entry's "operational scheduling" being out of scope for what got implemented.
- **Consequences:** Roadmap PR19A's design (§9) is now unblocked on this previously-open question, and (per the update above) the retention-cleanup mechanism this decision approved is now implemented and merged, not merely designed.

## 2026-08-10 — Roadmap PR19A complete: PR19A1 + PR19A2 + PR19A3 merged

- **Decision:** None — this is a documentation/governance synchronization
  entry, not a new Owner Decision. It records that all three implementation
  slices of Roadmap PR19A (Legacy Import Foundation, backend), decomposed
  by the architecture-approved design (`docs/design/
  PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`, GitHub PR #83, design §25), are
  now merged, independently Codex-reviewed, and CI-green on their exact
  reviewed heads.
- **What was built:**
  - **PR19A1 — Schema / Session / Source Foundation** (GitHub PR **#84**,
    branch `feature/pr19a1-legacy-import-schema`, squash SHA
    `7d58986095c4df6a425dc9cfd8298851eee86c17`, based on PR #83's squash
    SHA `38a21e8c6094fcf8686b1ba5ae4807c0aa1bbbf7`): the
    `import_sessions`/`import_sources`/`import_jobs`/`import_row_errors`
    tables (migration `0015_import_foundation`), CAS-guarded session
    lifecycle transitions, source registration/freeze, the composite
    ownership FK (`import_sessions` -> `import_jobs`), and cursor-paginated
    session listing. No parser, validation, execution, or frontend code
    shipped with this slice, per the design's slice-ownership table.
    - **Fail-closed migration convergence:** `_verify_schema_convergence()`
      re-reads the actual PostgreSQL catalog after every `CREATE`/`ALTER`
      statement and fails the migration outright on any mismatch, rather
      than trusting `CREATE ... IF NOT EXISTS`'s silent no-op as proof of
      compatibility with a pre-existing, same-named object (review finding
      **PR84-H1R**).
    - **Closed-world governed-schema verification:** the convergence check
      asserts exact equality between the migration's own governed set of
      columns/constraints/indexes and what the catalog actually contains —
      not merely that the expected set is a subset of what exists (review
      finding **PR84-H1R2**).
    - **Relation-scoped constraint verification:** constraint-name lookups
      are scoped to the owning relation (`conrelid`), so a same-named
      constraint belonging to an unrelated table can never satisfy this
      migration's own check (review finding **PR84-H1R3**).
    - **Rollback behavior:** `downgrade()` drops all four tables in
      FK-dependency order (row-errors and jobs before sessions/sources),
      guarded to run only on PostgreSQL and using `DROP TABLE IF EXISTS`
      throughout.
  - **PR19A2 — Validation Foundation** (GitHub PR **#85**, squash SHA
    `7e5e6f2d81057ca7d8c73bb32b6d8139b3807a4f`, based on PR19A1's squash
    SHA): the complete, generic lease-acquisition / heartbeat-renewal /
    completion-fencing / failure-fencing mechanism (design §9) for the
    first time, wired into `VALIDATING` — what made `validate` safe to
    merge and deploy on its own.
    - **Atomic source freeze:** `admit_validate_job` fuses the source
      freeze and the session's own CAS transition into one transaction
      with the job-lease INSERT, so admission and freeze can never observe
      a partial state.
    - **Parser adapter / off-thread contract:** `ImportAdapter.parse()`
      runs via `asyncio.to_thread`, never blocking the event loop; batch
      validation avoids N+1 queries via one `preload_business_context()`
      call per attempt.
    - **Validation attempts/snapshots:** each validate attempt is one
      `ImportJob` row; findings are persisted atomically with the
      attempt's own completion write, never as a separate, unguarded
      insert.
    - **Lease/heartbeat/fencing/recovery:** a periodic renewal loop (its
      own session, bounded transient-failure retry), completion fencing on
      both the success and failure paths (`fenced_success`/
      `fenced_failure`, CAS on `lease_owner`/`lease_generation`/session
      `version`), and a recovery endpoint that reclaims an expired-lease
      job atomically and abandons it — generic across `job_type` from the
      start (design §25), so PR19A3 could extend it unchanged.
    - **TX1/TX2 failure publication:** on any exception, TX1 rolls back in
      full and a clean TX2 attempts fenced failure publication; a TX2
      infrastructure failure leaves the attempt `running` for recovery to
      resolve, never an unfenced write.
    - **Primitive capture across the rollback boundary:** every value TX2
      needs (`job_id`, the admitted session version, lease owner/
      generation) is captured into a local variable immediately after
      admission, before any statement that could roll back or expire the
      ORM objects — avoiding `MissingGreenlet` from an implicit lazy-reload
      on an expired instance outside an awaited context.
  - **PR19A3 — Dry-run, Execution, Recovery, Retention** (GitHub PR **#86**,
    squash SHA `7f13a1e85e9b6a4828170c4b12bc2be27b15de39`, based on
    PR19A2's squash SHA): the remaining generic-mechanism-reusing endpoints
    design §25 assigned to this slice.
    - **Enforced PostgreSQL read-only dry-run:** `plan_dry_run()` runs
      inside a separate session with `SET TRANSACTION READ ONLY` issued
      first, so a write attempt is rejected by the database itself, not
      merely discarded after the fact — proven by dedicated PostgreSQL
      tests (a write-attempting adapter and a no-op adapter, both against
      genuine `SET TRANSACTION READ ONLY` enforcement).
    - **Execution CAS / single-winner behavior:** the same atomic
      conditional-`UPDATE` admission pattern validate established
      (`dry_run_completed -> executing`), proven under genuine
      two-connection PostgreSQL concurrency to admit exactly one winner.
    - **Idempotency:** execute idempotency is **state-based replay**, per
      design §17 ("a repeat call, not a request-payload comparison") —
      `COMPLETED` always returns the existing session, `EXECUTING` is a
      running-attempt conflict, any other state requires a fresh dry-run.
      This is a deliberate, explicitly flagged deviation from the original
      task brief's compound key+fingerprint contract, which design §17
      does not define for execute (that mechanism is scoped to source
      registration, §15, only) — resolved in favor of the merged design
      per this repository's guardrail that task instructions cannot
      silently override it.
    - **Shared lease/heartbeat/fencing primitives:** `validate`, `dry_run`,
      and `execute` all admit and fence through the same implementation —
      `app/crud/import_job.py`'s `_claim_session_and_insert_job`/
      `_fence_job_terminal`/`_fence_session_terminal`, and
      `app/services/import_lease.py`'s renewal-loop/bound-failure-message/
      fence-lost-audit helpers — not per-phase copies. This was itself a
      review-round-1 fix (finding H1): the initial submission had composed
      dry-run/execute onto a new shared module while leaving `validate`
      with its own private, structurally-identical copies; fixed by
      migrating `validate` onto the same shared primitives with zero
      change to its externally observable contract (proven by the full,
      unmodified PR19A2 regression suite passing after the migration).
    - **PR19A2 validation migrated to shared primitives without semantic
      drift:** a review-round-2 finding caught that the round-1 refactor
      had inverted the original observable chronology invariant
      (`job.finished_at <= session.validated_at == session.updated_at`) by
      capturing the session's completion timestamp before the job fence
      completed; fixed by having the shared fencing primitive establish
      its own `now` strictly after the job fence succeeds and handing it
      to callers via a `Callable[[datetime], dict]` callback, restoring the
      original chronology for `validate`, `dry_run`, and `execute` alike.
    - **TX1/TX2 execution failure behavior:** identical contract to
      validate's own — TX1 rolls back in full on any exception, a clean
      TX2 attempts fenced failure publication, and a TX2 infrastructure
      failure leaves the attempt `executing` for recovery, never an
      unfenced write.
    - **Recovery:** reused from PR19A2 unchanged — dry-run/execute leases
      recover through the same generic, already-merged mechanism, requiring
      no new recovery code (design §25's own explicit claim, verified by
      recovery regression tests exercising both new phases).
    - **Retention enforcement:** implements the approved Owner Decision
      (see "Roadmap PR19A — Owner Decision #1" above) at runtime — a
      `POST /import-sessions/retention/cleanup` endpoint, an atomic
      `SELECT ... FOR UPDATE SKIP LOCKED` claim (PostgreSQL) so concurrent
      cleanup workers never claim the same session, and fenced in-place
      redaction of source/row-error PII — not merely documented as a
      future intent.
    - **Configuration fail-fast behavior:** a review-round-1 finding (H2)
      — `IMPORT_RETENTION_DAYS`, `IMPORT_RETENTION_CLEANUP_CLAIM_TIMEOUT_
      SECONDS`, `IMPORT_JOB_LEASE_DURATION_SECONDS`, and `IMPORT_JOB_
      HEARTBEAT_INTERVAL_SECONDS` now must all be positive, and the
      heartbeat interval must be strictly less than the lease duration,
      enforced by pydantic validators at `Settings()` construction (process
      startup), never deferred to the first request that touches them.
    - **Pagination correction:** a review-round-1 finding (M1) — retention
      cleanup's `has_more` flag previously used `len(claimed) >= limit`,
      which wrongly reported `true` when exactly `limit` eligible sessions
      existed; fixed with limit-plus-one selection, matching this
      codebase's other cursor-pagination helpers.
    - **Final timestamp chronology preservation:** see "PR19A2 validation
      migrated to shared primitives without semantic drift" above — this
      is the review-round-2 fix that closed PR19A3 out.
- **Review chronology:** Each slice received independent Codex review on
  its own exact head before merge, with CI green on that exact SHA in
  every case. **PR19A1:** `_verify_schema_convergence()` findings PR84-H1R/
  H1R2/H1R3, resolved before merge. **PR19A2:** one blocking review round —
  initial reviewed head `f286f6e2dfa8489923367d62c867d9b9bcf01608` was
  **REQUEST CHANGES** on finding **PR85-H1** (failure publication accessed
  ORM attributes after rollback where instances could be expired, risking
  `MissingGreenlet` and preventing the clean TX2 `validation_failed`
  publication the design required); fixed by capturing the required
  primitive identifiers/version/fence values before any rollback-capable
  work and using those captured primitives in TX2 (commit
  `7283ed5834ee95ba5a7a40cdc22502d20b47895b`, "capture pre-rollback
  primitives to fix TX2 MissingGreenlet"); the final approved head,
  `7283ed5834ee95ba5a7a40cdc22502d20b47895b`, received **APPROVE**. The
  real squash merge SHA, `7e5e6f2d81057ca7d8c73bb32b6d8139b3807a4f`, is
  distinct from both the initial and final reviewed feature-branch heads
  above, per this repository's standard squash-merge SHA-retrieval
  practice — do not treat any reviewed feature head as the merged
  baseline. **PR19A3:** two review rounds — round 1 (H1 shared-primitive
  duplication, H2 configuration fail-fast, M1 pagination boundary) and
  round 2 (the validation-completion-timestamp-chronology regression
  introduced by round 1's own fix) — both resolved before the final
  APPROVE and squash merge.
- **Testing decision:** Full non-PostgreSQL and full PostgreSQL regression
  suites were run and green on the exact reviewed head before each of the
  three slices merged, including genuine two-connection PostgreSQL
  concurrency tests for admission/execution/retention-cleanup
  single-winner behavior and dedicated PostgreSQL tests proving the
  dry-run read-only enforcement. `alembic heads` remained
  `0015_import_foundation` throughout PR19A2 and PR19A3 — no new migration
  was required for either slice, since PR19A1's schema already carried
  every column both later slices needed.
- **Source:** `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`
  (GitHub PR #83, architecture-approved); GitHub PRs #84, #85, #86 and
  their linked review threads/CI runs.
- **Status:** Merged. GitHub PRs #84 (`7d589860`), #85 (`7e5e6f2d`), #86
  (`7f13a1e8`) — all three PR19A implementation slices are complete.
  **Roadmap PR19A (Legacy Import Foundation, backend) is now fully
  complete.** `7f13a1e85e9b6a4828170c4b12bc2be27b15de39` is the current
  authoritative base-branch tip.
- **Consequences:**
  - **PR19A is the backend import framework only.** No concrete legacy
    dataset import is implemented: Equipment Master, Receive History, and
    Issue History import business logic remain future Roadmap PR20/PR21
    scope, per the design's own §26 (Non-Goals) — nothing in PR19A1,
    PR19A2, or PR19A3 implements, approves, or finalizes PR20 or PR21's
    own design.
  - **Roadmap PR19 as a whole is not yet complete.** Per the "Roadmap PR19
    approved split" Exception Record above, Roadmap PR19 requires every
    slice — PR19A's own PR19A1/PR19A2/PR19A3 (now merged), PR19B, and the
    realignment/governance-sync work that follows — to be merged. PR19B
    (`feature/pr19b-import-frontend-skeleton`, Draft PR **#80**) remains
    open, not independently reviewed or merged, and its provisional
    frontend contracts (`frontend/src/types/legacyImport.ts`,
    `legacyImportClient.ts`) still require reconciliation against PR19A's
    now-fully-merged authoritative contract before its own Exception
    Record (Part B) can close — none of that reconciliation's seven
    required steps have happened as of this entry.
  - **GitHub PR #81** (`feature/pr19a-legacy-import-foundation`), an
    earlier, unsplit PR19A design-and-implementation candidate opened
    before the PR19A1/PR19A2/PR19A3 decomposition existed, was **closed
    without merging** on 2026-08-03, superseded by the slice sequence
    actually merged as PR #84/#85/#86. It introduced no runtime change to
    the repository.
  - **No change to any other Roadmap PR's scope**, business rule,
    lifecycle state, or workflow. This entry is documentation/governance
    synchronization only — no backend, frontend, migration, test, or CI
    file was modified to produce it.

## 2026-08-11 — Roadmap PR19B merged: Exception Record closed; Roadmap PR19 fully complete

- **Decision:** None — this is a documentation/governance synchronization
  entry, not a new Owner Decision. It records that Roadmap PR19B (Legacy
  Import Frontend Skeleton) has merged, that the Exception Record governing
  the Roadmap PR19 split ("Roadmap PR19 approved split: PR19A (backend) /
  PR19B (frontend skeleton)" above) is now CLOSED, and that Roadmap PR19
  (Legacy Import Foundation, backend + frontend skeleton) as a whole is now
  fully complete.
- **What was built:** PR19B is a **frontend-only, user-reviewable Legacy
  Import workflow skeleton**: navigation entry points (including mobile
  discoverability), Administrator-only visibility and route guarding,
  import-category selection (Equipment Master / Receive History / Issue
  History preview labels), `.xlsx` file-selection UX with category-change
  file reset, and mock-backed session list/detail/result presentation
  reconciled against PR19A's merged public contracts. It explicitly does
  **not** provide real file upload, real workbook parsing, real
  validation/dry-run/import execution, production legacy dataset adapters,
  or concrete Equipment Master/Receive History/Issue History import — those
  remain future Roadmap PR20/PR21 scope, not implemented by this merge.
  - **Reconciliation against merged PR19A contracts** (design
    `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`): frontend types
    (`frontend/src/types/legacyImport.ts`) and the mock client
    (`frontend/src/services/legacyImportClient.ts`) were aligned to the
    real `ImportSessionOut` contract, including nullable `imported_rows`
    and the `failure_reason` field.
  - **Invariant-enforced fixtures:** a new
    `frontend/src/utils/legacyImportInvariants.ts` module
    (`assertImportSessionInvariants()`) encodes the backend's real
    invariants — distinct-row counting (design §12: `invalid_rows`/
    `warning_rows` are independent, possibly-overlapping projections;
    `valid_rows = total_rows - invalid_rows` only, never also minus
    `warning_rows`), the state-machine reachability rules (design §5:
    dry-run only reachable from `VALIDATED`, implying zero invalid rows for
    every status reachable from there), and terminal-state rules (design
    §18: `terminal_at` set only for, and always for, `COMPLETED`/`FAILED`/
    `CANCELLED`). `frontend/src/services/legacyImportFixtures.ts` was
    rebuilt around a `buildDetail()` factory that derives every counter
    from a `findings` array and calls this guard before returning, so an
    impossible mock state cannot silently exist.
  - **Two legitimate flavors of `validation_failed` distinguished**
    (design §9.4.1 vs §9.4.2, §16): a structural/crash failure (TX1 rolls
    back entirely — null counters, empty findings, non-null
    `failureReason`) versus a clean completion that found blocking errors
    (TX1 commits — real counters/findings, null `failureReason`). Both are
    represented by distinct fixtures
    (`VALIDATION_FAILED_FIXTURE`/`VALIDATION_FAILED_WITH_FINDINGS_FIXTURE`).
  - **Truthful terminal-outcome presentation:** `LegacyImportResultSummary`
    renders a status-specific outcome — a green success card only for
    `completed` (with the real imported-row count, or an explicit
    "unavailable" message if `importedRows` is `null`, never a fabricated
    `0`), a red failure message for `failed`, and a neutral cancellation
    message for `cancelled` — never a single hardcoded success card
    regardless of outcome.
- **Review chronology (GitHub PR #80):** three independent-review rounds
  on exact heads, each with CI run on that same head.
  - **Round 1 — reconciliation head**
    `71dc97df583f60c3e9f8bccbbcb2e72b0b7307d5`: **REQUEST CHANGES.**
    **PR80-H1:** mock fixtures violated backend invariants (e.g. warning
    rows double-subtracted from valid rows, impossible dry-run-completed
    states with blocking ERROR findings). **PR80-H2:** failed/cancelled
    result presentation could falsely appear successful (a single
    hardcoded success card regardless of `status`).
  - **Round 2 — fix head** `6139bd4abd44c0a4ac07bf6ac63bf1b897dad653`:
    **REQUEST CHANGES.** PR80-H2 fully resolved; PR80-H1 mostly resolved,
    with one remaining finding, **PR80-H1R** — the structural
    `validation_failed` fixture claimed null counters *and* a persisted
    `ValidationFinding` simultaneously, a state the real backend (TX1
    rollback semantics, design §9.4.2) can never publish — plus a
    non-blocking observation that nullable `importedRows` must not be
    silently coerced to `0`.
  - **Round 3 — final fix head, the reviewed head that merged**
    `5edf1bfd8de7013eb74f300193456c9e5c0f0332`: **APPROVE**, CI green
    (6/6). Confirmed: the structural validation-failure fixture now aligns
    with TX1/TX2 semantics (null counters, empty findings, non-null
    `failureReason`); completed-with-errors validation findings/counters
    are coherent; impossible mock states are rejected by the invariant
    guard's own rejection tests; failed/cancelled presentation is truthful;
    `importedRows: null` is rendered distinctly from an actual `0`;
    frontend-only scope is preserved (no real import/API execution
    introduced); CI 6/6 green.
  - **Merge:** PR19B merged as GitHub PR **#80**. Its real squash-merge
    SHA, `04f5bf5c76b51744981d1cc8072c074e604224e9`, is distinct from the
    final reviewed feature-branch head above
    (`5edf1bfd8de7013eb74f300193456c9e5c0f0332`) — per this repository's
    standard squash-merge SHA-retrieval practice, the reviewed head is
    never treated as the merged baseline; `04f5bf5c...` (parent
    `bc4d490bd0e9b85eb6d630fc7aa013c801b333c9`, itself parented on
    `7f13a1e85e9b6a4828170c4b12bc2be27b15de39`, GitHub PR #86) is the
    actual commit landed on the base branch and is now the current
    authoritative baseline.
- **Testing decision:** Frontend test suites (`legacyImportFixtures.test.ts`,
  37 tests; `LegacyImportResultSummary.test.tsx`, 8 tests; plus corrected
  `LegacyImportSessionDetailPage.test.tsx` / `LegacyImportListPage.test.tsx`
  fixtures) were run and green on the exact reviewed head
  (`5edf1bfd8de7013eb74f300193456c9e5c0f0332`) before merge, alongside the
  full existing frontend suite. No backend, migration, or PostgreSQL test
  changed — PR19B introduces no backend, migration, or API change.
- **Source:** `docs/design/PR19A_LEGACY_IMPORT_FOUNDATION_PLAN.md`
  (GitHub PR #83, the authoritative backend contract PR19B was reconciled
  against); GitHub PR #80 (`feature/pr19b-import-frontend-skeleton`) and
  its linked review threads/CI runs.
- **Status:** Merged. GitHub PR #80, squash SHA
  `04f5bf5c76b51744981d1cc8072c074e604224e9`. **Roadmap PR19B (Legacy
  Import Frontend Skeleton) is now fully complete.** Combined with
  "Roadmap PR19A complete: PR19A1 + PR19A2 + PR19A3 merged" above,
  **Roadmap PR19 (Legacy Import Foundation, backend + frontend skeleton)
  as a whole is now fully complete.** The Exception Record governing the
  Roadmap PR19 split ("Roadmap PR19 approved split" above, Part B) is
  **CLOSED** — all seven required closure steps are satisfied and recorded
  there. `04f5bf5c76b51744981d1cc8072c074e604224e9` was the current
  authoritative base-branch tip as of this entry, superseding
  `7f13a1e85e9b6a4828170c4b12bc2be27b15de39` for current-state purposes at
  that time (the latter remains accurate as historical provenance for
  Roadmap PR19A). **Superseded by later entries in this log:**
  `04f5bf5c...` is itself now historical/intermediate — the current
  authoritative baseline is `2743af849702ef551927b9c362421df08c80b5d9`
  (PR20F), per "Roadmap PR20 complete: PR20A–PR20F merged" below.
- **Consequences:**
  - **Roadmap PR19 is complete, but concrete legacy dataset import is
    not.** PR19B remains a frontend-only workflow-review skeleton: no real
    file upload, workbook parsing, validation/dry-run/import execution, or
    production legacy dataset adapter exists. Concrete Equipment Master,
    Receive History, and Issue History import business logic remain future
    Roadmap PR20/PR21 scope — merging PR19A and PR19B does not, by itself,
    provide end-to-end production import of legacy hospital datasets.
  - **Backend remains the sole source of truth** for import lifecycle
    states, validation rules, state transitions, permissions, dry-run
    safety, execution idempotency, and retention. PR19B's frontend
    types/mock fixtures were reconciled against PR19A's merged contracts
    for presentation purposes only; nothing in PR19B redefines, overrides,
    or duplicates ownership of any backend business rule.
  - **GitHub PR #81** remains closed without merge, superseded by
    PR19A1/PR19A2/PR19A3 (see "Roadmap PR19A complete" above) — this entry
    does not reopen or otherwise change PR #81's status.
  - **PR20/PR21 sequencing is unchanged by this entry.** PR20 has only
    ever depended on PR19A, not PR19B
    (`docs/audits/04-consolidated-implementation-plan.md`: "Dependencies:
    PR19A ... PR19B is a frontend preview only and is not a dependency").
    Before PR19B merged, a separate question of *relative work sequencing*
    (never a hard dependency) between PR19B and PR20 had not been fixed by
    an Owner Decision, per `docs/ROADMAP_STATUS.md`. PR19B has since
    merged, which settles which of the two came first — without this entry
    creating a new Owner Decision to do so. **PR20 is the next planned,
    not-yet-started Roadmap item**, and is not qualified or blocked by that
    now-historical sequencing question.
  - **Owner Decision #2** (branding configuration ownership, recorded
    elsewhere in this log) is unaffected by this entry and remains open.
  - **No change to any other Roadmap PR's scope**, business rule,
    lifecycle state, API, or database schema. This entry, and the
    governance-sync PR that introduces it, are documentation/knowledge-only
    — no backend, frontend, migration, test, or CI file was modified to
    produce them. Roadmap PR20 has not been started by this entry.

## 2026-08-12 — Roadmap PR20 Owner Decisions OD-1, OD-2, OD-3 (Equipment Master source schema, create/update policy, identity-matching policy)

- **Decision:** All three Owner Decisions opened by
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §9 (architecture-approved
  via merged Design PR #89) are **RESOLVED**, ahead of PR20C — Equipment
  Master Parse + Normalize + Validate.
  - **OD-1 (real Equipment Master source schema): RESOLVED.** The Repository
    Owner supplied two actual legacy Equipment Master source files,
    `Data_Base(4).xlsx` and `export_template.xlsx`. **`export_template.xlsx`
    is the authoritative production legacy Equipment Master source layout**
    — it is the more complete of the two and is the only one that includes
    the Item Number column the existing QR workflow (ADR-004) depends on.
    `Data_Base(4).xlsx` is provenance/reference only. The authoritative
    schema is the 32-column list recorded in the design doc §9 OD-1 (in
    source order: `Item No.`, `ID CODE`, `Asset ID`, `ปีที่ซื้อ`,
    `วันที่ลงทะเบียน`, `วันที่รับ`, `วันเริ่มประกัน`, `วันหมดประกัน`,
    `ชื่อไทย`, `ชื่ออังกฤษ`, `Ownership`, `กลุ่มโรงพยาบาล`, `โรงพยาบาล`,
    `หน่วยงาน`, `อาคาร`, `ชั้น`, `ห้อง`, `ประเภทเครื่องมือ`,
    `ชนิดเครื่องมือ`, `ยี่ห้อ`, `รุ่น`, `S/N`, `ราคาซื้อ`, `ผู้ขาย`,
    `ชื่อผู้ติดต่อ`, `เบอร์โทรผู้ติดต่อ`, `สถานะเครื่องมือ`, `อยู่ในประกัน`,
    `Life Expect`, `ความเสี่ยง`, `Classification`, `TOR`) — a closed-world
    list; PR20C's parser must not invent, assume, or accept a column beyond
    this set.
  - **OD-2 (create-vs-update policy): RESOLVED.** PR20 supports both
    outcomes: a new BCM with no Item Number conflict is a CREATE candidate;
    an existing BCM with a consistent Item Number is an UPDATE candidate;
    any inconsistent BCM/Item Number identity is a blocking `ERROR`, never a
    silent merge or automatic choice between conflicting identifiers.
    **PR20C itself performs classification only — no Equipment mutation of
    any kind.** The actual CREATE/UPDATE action is materialized later, by
    the persisted `DryRunPlan`/execution slices (PR20D/PR20E), which alone
    are authorized to write to the `equipment` table.
  - **OD-3 (BCM/Item Number identity-conflict policy): RESOLVED.** UUID
    remains the technical primary identity (system-internal only, never
    derived from either identifier, never generated by PR20C). BCM (legacy
    column `ID CODE`) is the primary legacy matching key. Item Number
    (legacy column `Item No.`) is a secondary identity-integrity/QR-lookup
    check only — never a replacement for BCM matching, and the existing QR
    behavior (ADR-004) is not redesigned. A seven-case identity matrix
    governs every match/conflict outcome (new/new → CREATE; BCM+Item No both
    match the same record → UPDATE; BCM matches but Item No differs →
    `ERROR`; new BCM but Item No matches a different record → `ERROR`; BCM
    and Item No match two different existing records → `ERROR`; duplicate
    BCM within the workbook → blocking `ERROR`; duplicate Item Number within
    the workbook → blocking `ERROR`) — recorded in full in the design doc §9
    OD-3. This confirms, as the actual policy rather than a mere
    recommendation, the design's own prior default: identity conflicts are
    always a blocking `ERROR`, never a silent merge.
- **Narrower item still remaining (not an Owner Decision):** OD-1 resolves
  the *column schema*, not an exhaustive enumeration of every legacy value
  appearing in the `สถานะเครื่องมือ` (device status) column. The design's
  pre-existing §10 rule already governs this safely: any legacy status
  value PR20C's mapping cannot confidently place into one of the four
  approved `EquipmentStatus` values produces a blocking `ERROR` finding,
  never a fifth/placeholder state (`MISSING`, `UNKNOWN`, etc. remain
  disallowed). PR20C's own implementation PR must record which specific
  observed values it maps and which it treats as unmappable-by-design,
  verified against the actual source content — this is an
  implementation-time detail, not a further Owner Decision, since the
  fallback behavior is already fixed.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §7
  ("Accepted Owner Decisions MUST be recorded in `docs/DECISION_LOG.md`
  through an appropriate reviewed PR") and §6 (Design PR Policy — a
  business-semantics change requires independent review). Per
  `docs/ENGINEERING_WORKFLOW.md` §7 ("Implementation depending on an open
  Owner Decision MUST NOT begin"), this Owner Decision resolution is
  recorded in its own dedicated, documentation-only PR, branched from
  `bd47701917207479f3d91a349961f3d61ef707c2` (the real squash-merge SHA of
  GitHub PR #91 / Roadmap PR20B), mirroring the precedent already
  established for Roadmap PR16 Owner Decision #1 (a dedicated
  `docs/pr16-owner-decision-1` branch/PR, merged before that item's
  implementation slices proceeded). PR20C's own implementation PR must not
  begin until this documentation PR is merged.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §9/§10/§12/
  §13/§24 (updated in place to record these resolutions — the original OPEN
  framing is preserved as historical record in the document's own changelog
  header, not deleted).
- **Status:** Documentation-only. No backend, frontend, migration, test, or
  CI file was modified to produce this entry or the design-doc update. PR20C
  (Equipment Master Parse + Normalize + Validate) has not been started by
  this entry — it is the next planned implementation slice, now unblocked
  by Owner Decision but still subject to this repository's ordinary
  Design-PR-then-implementation-PR sequencing.

## 2026-08-12 — Roadmap PR20 Owner Decisions OD-1, OD-2, OD-3 — completion to implementation grade (GitHub PR #92)

- **Decision:** The framework-level resolution recorded in the preceding
  entry is completed to **implementation grade** — every remaining
  ambiguity the Repository Owner's evidence review (§7/§8/§9 of
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`) resolves is now
  recorded explicitly, so that a reader of the design document alone (no
  PR comments) can implement PR20C without further Owner input.
  - **Source workbook contract (§7), RESOLVED in full:** the authoritative
    source is `export_template.xlsx`; exactly one relevant worksheet,
    `Sheet1` (selected by name, never "the first sheet"; missing `Sheet1`
    is a structural failure; any other sheet present is ignored, not
    interpreted); header is exactly row 1; data begins row 2; 4,729 data
    rows; column order is **not** semantically authoritative — parsing is
    exact-header-name based; all 32 governed headers must be present
    exactly once (missing, duplicated, or unknown/extra → structural
    `ERROR`, fail-closed on schema drift). BCM (`ID CODE`) accepts a
    text cell only — a numeric-typed cell is a blocking `ERROR`. Item
    Number (`Item No.`) accepts a text cell (trimmed) or an integer
    numeric cell (converted losslessly to a canonical decimal string;
    fractional/NaN/infinite rejected). **Superseded below (PR92-H1R,
    2026-08-12 entry):** this entry originally stated that PR20C "must
    emit a blocking finding" for a numeric-typed cell on the theory that
    Excel "already destroyed" a textual leading zero. That overstated
    what is knowable — this system cannot determine whether the source
    ever had a leading zero — and the corrected rule does **not**
    auto-emit any such finding for an otherwise-valid numeric cell; see
    the later PR92-H1R entry below for the exact corrected rule.
  - **Field mapping (§8), RESOLVED in full:** a complete 32-row mapping
    table classifies every governed column as one of exactly four things
    — an actual existing `Equipment`/`master_data` destination field;
    validation/reference-only; intentionally ignored; or deferred
    (requires a future schema decision, and PR20C must not depend on a
    deferred field) — derived by inspecting the real
    `backend/app/models/equipment.py`/`master_data.py` models, not
    invented. No placeholder destination field is introduced. Notably:
    `ชื่อไทย` (Thai name) maps to `equipment_name` as the primary source
    (this system's established Thai-first convention, per Roadmap PR11);
    `ชื่ออังกฤษ` (English name) is validation/reference-only, not stored
    anywhere (storing it in `equipment_metadata` JSON was considered and
    rejected — it is not one of the four sanctioned classifications).
    Location/category-shaped columns (`หน่วยงาน`/`อาคาร`/`ชั้น`/`ห้อง`/
    `ประเภทเครื่องมือ`) are deferred as write destinations because
    `department_owner_id`/`current_location_id`/`category_id` are foreign
    keys with no Owner-approved legacy-name-to-UUID matching algorithm.
  - **OD-2 create/update field policy, RESOLVED in full:** fields import
    may **never** overwrite on UPDATE: `Equipment.id`, `bcm_code`,
    `item_no`, `version`, `created_at`/`updated_at`, current operational
    ward/location, and current lifecycle/status. Exact CREATE-writable
    fields: `item_no`, `bcm_code`, `asset_id`, `equipment_name`, `brand`,
    `model`, `serial_number`, `status` (via approved mapping only);
    `category_id`/`department_owner_id`/`current_location_id` are left
    `NULL` on CREATE. Exact UPDATE-writable fields: `asset_id`,
    `equipment_name`, `brand`, `model`, `serial_number` — corrected in
    a subsequent review round (PR92-H2R2): `equipment_name` is
    descriptive master data on the same footing as `brand`/`model`/
    `serial_number`, not live operational state, and is UPDATE-writable
    on the same basis, subject to the same same-value-update no-op rule.
    Same-value updates omit the field write and do not bump
    `Equipment.version` (reusing PR91-H1's server-owned `version`
    contract, not a second import-specific rule). Legacy lifecycle
    policy: CREATE may initialize status only via an approved
    one-to-one mapping to one of the four approved `EquipmentStatus`
    values, no fifth state; UPDATE never overwrites current live
    status, a mismatch produces a non-blocking `WARNING` only. Location
    policy: `หน่วยงาน`/`อาคาร`/`ชั้น`/`ห้อง` never overwrite live
    location on UPDATE and are not populated on CREATE either (no
    approved matching algorithm); `ISSUED_TO_WARD` is never fabricated
    from a legacy department/location cell.
  - **OD-3 identity policy, RESOLVED in full:** BCM and Item Number are
    **both required** for any row to become a CREATE or UPDATE
    candidate — the blank/null identifier requiredness matrix (both
    present → continue to matching; BCM blank → `ERROR`, no matching by
    Item Number alone; Item Number blank → `ERROR`; both blank → `ERROR`,
    no generated/fallback identifier of any kind) is a mandatory
    precondition evaluated **before** the seven-case identity matrix.
    The seven-case matrix (recorded in the preceding entry) is no longer
    described as exhaustive of blank/null validation — that framing is
    corrected in the design document.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §7, in the
  same documentation-only PR pattern as the preceding entry. PR20C's own
  implementation PR must not begin until this PR is independently
  reviewed and merged.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §7, §8,
  §9 (OD-1/OD-2/OD-3), §11, §12, §13, §24 — all updated in place; a
  full-document sweep (§1, §2, §4, §5, §6, §11, §12, §15, §16, §22, §23,
  §24) removed remaining stale "OD open"/"blocked on"/"conditional on"
  language; prior fix-round historical entries are preserved unedited.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry or the design-doc
  update. PR20C has not been started by this entry. PR20C may be marked
  READY on this basis (source workbook contract complete; all 32 columns
  mapped/classified; identifier blank policy complete; candidate
  matching policy complete; CREATE/UPDATE field policy complete;
  lifecycle mapping implementation-grade; no normative contradiction
  remains in the design document) once this PR itself merges.

## 2026-08-12 — Roadmap PR20 Owner Decision OD-4 (Equipment Master CREATE Asset Number policy) + corrective fixes (GitHub PR #92)

- **Decision — OD-4 (Equipment Master CREATE Asset Number policy):
  RESOLVED.** `Equipment.asset_number` is a distinct, `NOT NULL`,
  `UNIQUE` identifier (§4.1) governed by ADR-002, separate from BCM, Item
  Number, the legacy `asset_id` provenance field, and the internal UUID.
  The Repository Owner has approved:
  1. `asset_number` is **never fabricated**.
  2. `asset_number` is **never derived** from BCM, Item Number, `asset_id`,
     UUID, row number, or any other legacy identifier. (This closes the
     exact failure mode Roadmap PR12's own history already rejected
     twice — see the Roadmap PR12 entries above: round 1's
     BCM-derived `asset_number` was found to violate ADR-002; round 2's
     random `IMPORT-<hex>` placeholder token was rejected as fabricated
     metadata. PR20 repeats neither.)
  3. **CREATE requires an Asset Number from a separately identified,
     authoritative source.** The currently-approved 32-column
     `export_template.xlsx` contract (OD-1) does **not** establish such a
     source — no governed column maps to `asset_number`.
  4. A potential CREATE candidate (per OD-3's identity matrix, case 1)
     that lacks an authoritative `asset_number` receives a blocking
     `ASSET_NUMBER_REQUIRED_FOR_CREATE` finding, does not become
     executable CREATE work, never receives a generated/placeholder
     value, and never has `asset_id`/BCM/Item Number copied into it.
  5. UPDATE candidates are unaffected — an existing record's persisted
     `asset_number` is never touched by this import path.
  6. **PR20C (Parse + Normalize + Validate) readiness is distinct from
     CREATE-execution readiness.** PR20C's parser/validation contract can
     be complete and implementation-ready — including the deterministic
     `ASSET_NUMBER_REQUIRED_FOR_CREATE` blocking behavior — while actual
     CREATE *execution* (a later slice) remains blocked for any row
     lacking an authoritative Asset Number, until the Repository Owner
     supplies that source. General PR20 CREATE-execution readiness is
     **not** claimed merely because parser/validation is ready.
  7. This does not weaken the existing `NOT NULL`/`UNIQUE`
     `Equipment.asset_number` database invariant.
- **Corrective fix (PR92-H2R2) — `equipment_name` UPDATE-writable:** a
  prior round of this document excluded `equipment_name` from the
  UPDATE-writable field list, reasoning it was live operational data. The
  Repository Owner has corrected this: `equipment_name` is descriptive
  master data on the same footing as `brand`/`model`/`serial_number`,
  consistent with the existing `EquipmentUpdate` schema, and is
  UPDATE-writable on the same basis (subject to the same same-value-update
  no-op rule). The exact UPDATE-writable field list is now: `asset_id`,
  `equipment_name`, `brand`, `model`, `serial_number`. The immutable/
  never-overwrite-on-UPDATE list is unchanged and now explicitly names
  `asset_number` alongside `Equipment.id`, `bcm_code`, `item_no`,
  `version`, timestamps, current operational ward/location, and current
  lifecycle/status.
- **Corrective fix (PR92-H2R2) — header presence vs. row-value
  requiredness:** the design document's 32-column mapping table used a
  single "Required?" column and the word "optional," which read as if a
  governed column's *header* could be absent from the workbook. It
  cannot — all 32 headers are unconditionally required in the workbook
  schema (§7), independent of whether any given row's *cell* under that
  header may be blank. The table column is renamed "Row value required?"
  to state only per-row cell nullability, never header presence.
- **Corrective fix (PR92-H2R2) — blank CREATE-status:** a CREATE
  candidate with a blank/null `สถานะเครื่องมือ` cell now explicitly
  receives the same blocking `ERROR` treatment as an unmappable non-blank
  value — never a silent default to `AVAILABLE_AT_POOL`, and never
  inferred from an unrelated column such as a populated location cell.
- **Corrective fix (PR92-H1R) — Item Number numeric-cell semantics:** a
  prior revision asserted the parser could determine that a numeric-typed
  `Item No.` cell's original textual leading zeros "were already
  destroyed." That overstated what is knowable: once Excel represents a
  value numerically, this system cannot determine whether the source
  value ever had a leading zero. The corrected rule: the parser (a) never
  reconstructs or invents a leading zero; (b) never automatically emits a
  "lost leading zero" finding merely because a cell is numeric-typed and
  otherwise valid; (c) treats the observed, losslessly-converted value as
  the Item Number of record. A separate authoritative source later
  showing the observed value is wrong is a source-data reconciliation
  issue, not a parsing defect. Rejected numeric cases are unchanged:
  fractional, `NaN`, infinite, or out-of-domain values.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §7, in the
  same documentation-only PR pattern as the preceding entries. PR20C's
  own implementation PR must not begin until this PR is independently
  reviewed and merged.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` — new
  §9 OD-4 subsection; top-of-document Status section; §7 (Item Number
  cell-type rule); §8 (mapping table header rename, row 27 blank-CREATE
  wording); §9 OD-2 (CREATE/UPDATE-writable field lists, immutable-field
  list); §24 (readiness table, parse/validation vs. CREATE-execution
  distinction) — all updated in place.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry or the design-doc
  update. PR20C has not been started by this entry (see the entries
  below for its subsequent implementation and merge).

## 2026-08-12 — Roadmap PR20A: Source Artifact Infrastructure (GitHub PR #90)

- **Decision:** Implement the source-ingestion/verification/retention
  infrastructure slice only, per `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`
  §6.2, §6.4, §6.5, §18, §21 — no XLSX parser, field mapping, Equipment
  mutation, or `DryRunPlan` content, and no adapter registered for
  `equipment_master` (§24 PR20A scope boundary).
- **What was built:** `import_source_blobs` table (migration `0016`),
  colocated in PostgreSQL with `import_sources` so registration is a
  single physical transaction; `POST /import-sessions/{id}/source/upload`
  with server-authoritative checksum/byte-size, reusing PR12's
  upload-bounds/zip-bounds validation; the metadata-only
  `POST /{id}/source` now rejects `dataset_type=equipment_master`
  (`IMPORT_SOURCE_REGISTRATION_METHOD_NOT_ALLOWED`), every other
  `dataset_type` unaffected; `ImportSourceReader`/`VerifiedSourceContent`
  read-time checksum/length re-verification, wired into
  `run_validation`/`run_dry_run` via a blob-existence check (never a
  hardcoded `dataset_type` comparison); `AdapterInvocationContext`
  (contextvar-based session/source identity for `plan_dry_run`/`execute`);
  retention (`redact_session`) deletes the blob in the same transaction as
  the existing PR19A redaction.
- **Fixes folded into the same PR before merge:** **PR90-H1** —
  `register_or_correct_source_pending`'s duplicate-conflict path called
  `db.rollback()` on the caller's outer session, discarding whatever else
  the caller had already written in the same transaction; the
  conflict-prone INSERT is now isolated in its own `SAVEPOINT`
  (`db.begin_nested()`), verified on both SQLite and PostgreSQL to
  preserve the caller's other uncommitted work. **PR90-H2** — the upload
  endpoint's multipart `source_version`/`content_type` were not bounded to
  their model column widths at the API boundary; `source_version` is now
  bounded via FastAPI's `Form(max_length=100)`, `content_type` explicitly
  checked against 255 before any registration write.
- **Tests:** `backend/tests/test_pr20a_source_artifact_infrastructure.py`
  (registration, blob/DB failure atomicity, `VerifiedSourceContent`,
  adapter context wiring, security/resource bounds, retention, RBAC,
  regression), plus PostgreSQL-specific migration-convergence and
  real-transaction/concurrency tests in `test_postgres_integration.py`.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §6.2,
  §6.4, §6.5, §18, §21.
- **Status:** Merged as GitHub PR #90, real squash-merge SHA
  `1de3db1eaef81ead2e20cdbf4758aebfdf9f55a0`, on top of the PR20 design
  merge (`9c2342a1a9f2ec1143aa588a7c329dda3dcfbf08`, GitHub PR #89). No
  Equipment mutation anywhere in this slice.

## 2026-08-13 — Roadmap PR20B: `Equipment.version` Optimistic-Concurrency Column (GitHub PR #91)

- **Decision:** Add `Equipment.version`, an `INTEGER NOT NULL DEFAULT 1`
  counter incremented by exactly 1 at every mutation path (create defaults
  to 1; update, manual lifecycle/dispatch/receipt status transitions, and
  soft-delete each increment by 1), exposed read-only in `EquipmentOut`.
  Not gated by OD-1/OD-2/OD-3 — a general Equipment-domain improvement
  independent of Equipment Master's own field-mapping/policy questions,
  required as a prerequisite for PR20E's later CAS predicate.
- **What was built:** Migration `0017` adds the column via a single fast
  PostgreSQL 11+ `ADD COLUMN ... NOT NULL DEFAULT` statement, backfilling
  every pre-existing row to `version = 1` with no separate `UPDATE`. No
  Equipment Master parser, field mapping, or write path shipped with this
  slice.
- **Fix (PR91-H1) — closed before merge:** clients could bump `version`
  without a genuine mutation. Two-layer fix, per the explicit "no single
  layer of trust" instruction: `EquipmentUpdate` now rejects any
  undeclared field (`extra: "forbid"`, the same technique already
  established for `BorrowRequest`/`ReturnRequest`/`WardCorrectionRequest`)
  — `{"version": 999}` and `{"unknown": "x"}` now fail with the existing
  centralized 422 `VALIDATION_ERROR`, never silently accepted;
  `equipment_crud.update()` only increments `Equipment.version` when
  `data` is non-empty; `update_equipment()` skips the
  `AUDIT_ACTION_UPDATE` write for an empty `update_data`, since no genuine
  mutation occurred (a supported field supplied with its existing,
  unchanged value still counts as a genuine update, matching this
  codebase's existing PATCH semantics). No migration change — this was
  purely an API/CRUD-layer defect.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §24.
- **Status:** Merged as GitHub PR #91, real squash-merge SHA
  `bd47701917207479f3d91a349961f3d61ef707c2`.

## 2026-08-14 — Roadmap PR20C: Parse/Normalize/Validate Adapter (GitHub PR #93)

- **Decision:** Implement the read-only Equipment Master
  parse/normalize/validate slice against OD-1–OD-4's resolved contract
  (§9). No Equipment mutation, no migration.
- **What was built:** Sheet1 workbook contract and 32-column header
  mapping; BCM/Item No. normalization; the OD-3 identity matrix; the OD-4
  fail-closed CREATE Asset Number policy (a CREATE candidate lacking an
  authoritative `asset_number` receives a blocking
  `ASSET_NUMBER_REQUIRED_FOR_CREATE` finding, never a placeholder value);
  authoritative legacy status mapping (**PR93-H1R**); OOXML macro/VBA
  structural rejection (**PR93-H3R**); bounded batch Equipment lookup.
- **Files:** `backend/app/services/import_adapters/equipment_master.py`
  (951 lines) and its test suite,
  `backend/tests/test_import_adapter_equipment_master.py` (1,209 lines) —
  2,173 lines added, no other production file changed beyond
  `app/main.py` (adapter registration) and
  `app/services/import_adapters/__init__.py`.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` (OD-1–OD-4).
- **Status:** Merged as GitHub PR #93, real squash-merge SHA
  `1d04672ab6d767e35f5be63f765da0a94033b324`.

## 2026-08-15 — Roadmap PR20D: Persisted, Immutable Equipment Master DryRunPlan (GitHub PR #94)

- **Decision:** Implement `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`
  §14 — a persisted, immutable dry-run planning artifact bound to
  session/source/checksum/validation-snapshot/mapping-version identity
  (§14.1), so the plan an operator reviews and confirms is the exact
  artifact PR20E later executes, never a live recomputation.
- **What was built:** Migration `0018`
  (`equipment_master_dry_run_plans`/`equipment_master_dry_run_plan_rows`,
  full constraint set per §14.2: composite ownership FKs, a partial unique
  "one active plan per session" index, CHECK constraints for
  status/action/UPDATE-row shape); `EquipmentMasterAdapter.plan_dry_run`/
  `persist_dry_run_plan` (classifies each row CREATE/UPDATE/SKIP, captures
  `Equipment.version` into `expected_equipment_version` once at dry-run
  time per §15.1, never refreshed; OD-4 keeps every CREATE candidate
  non-executable); `GET /import-sessions/{id}/dry-run-plan` (paginated
  rows) and `POST .../dry-run-plan/{plan_id}/confirm` (§14.4a's
  idempotent, session-state-checked confirmation contract); retention
  redaction extended to the two new tables.
- **Review rounds, all resolved before merge:**
  - **Round 2 (H1/H2/M1/M2):** **H1** — `confirm_plan` now locks
    `ImportSession` (`SELECT ... FOR UPDATE`) before re-checking
    `dry_run_completed`, then locks the `DryRunPlan` row, instead of
    racing an unlocked `EXISTS` subquery against a concurrent
    cancel/new-dry-run `UPDATE`; `persist_dry_run_plan` takes the same
    Session-then-Plan lock order so the two transaction shapes can never
    deadlock against each other. **H2** — `confirm_plan` returns
    `ConfirmationResult(plan, newly_confirmed)` instead of
    `Optional[Plan]`, and raises the specific domain exceptions directly
    (matching `cancel_session`'s existing raise-from-CRUD convention); the
    `CONFIRMED` audit event is now written only when `newly_confirmed`, so
    a retry never produces a duplicate audit row or re-attributes the
    first confirmer. **M1** — `DryRunPlanConfirmOut` now includes the
    plan's own persisted summary, never recomputed. **M2** — catalogs
    `IMPORT_DRY_RUN_PLAN_NOT_FOUND`/`IMPORT_DRY_RUN_PLAN_STALE` in
    `docs/api/ERROR_CODES.md`, and splits a session that moved out of
    `dry_run_completed` into the existing `IMPORT_SESSION_INVALID_STATE`
    code, distinct from plan-staleness (later unified — see Round 4).
  - **Round 3:** fixed a lock-order regression Round 2's H1 fix
    introduced — `persist_dry_run_plan` locked `ImportSession` before
    `fenced_phase_success` locked `Job`, the opposite of stale-job
    recovery's Job-then-Session order. `run_dry_run` now calls
    `fenced_phase_success` (Job → Session) before `persist_dry_run_plan`
    (reuses the already-held Session lock, then locks Plan), establishing
    a consistent Job → Session → Plan order across completion, recovery,
    and confirmation.
  - **Round 4:** unified a session that moved out of `dry_run_completed`
    into the same `409 IMPORT_DRY_RUN_PLAN_STALE` contract as a
    superseded plan — the authoritative design (§14.4a) is explicit the
    confirm endpoint's stale-plan contract does not distinguish sub-cases
    by different codes; Round 2's split into two codes deviated from that.
    `IMPORT_SESSION_INVALID_STATE` remains unchanged for every endpoint
    whose operation is not "confirm this specific persisted plan" (e.g.
    `cancel_session`'s own CAS rejection).
  - **Round 5 (test-only):** added a `dry_run_failed` companion regression
    proving `confirm_plan` already routes that status through the unified
    `IMPORT_DRY_RUN_PLAN_STALE` contract, never
    `IMPORT_SESSION_INVALID_STATE` — no production code change needed.
  - **Round 6:** unified a missing or foreign (belonging to a different
    session) `plan_id` into the same `409 IMPORT_DRY_RUN_PLAN_STALE`
    bucket too, per §14.4a — `confirm_plan` previously raised
    `ImportDryRunPlanNotFoundError` (404) for this case, which also let a
    caller infer, via status code, whether a given `plan_id` exists under
    another session. `IMPORT_DRY_RUN_PLAN_NOT_FOUND`/404 remains unchanged
    for `GET .../dry-run-plan`'s own read-path lookup. A mandatory
    foreign-session-plan regression proves session isolation: confirming
    session A's real `plan_id` through session B's route returns the same
    stale response as a nonexistent id, never leaking that the plan
    exists.
- **Tests:** genuine two-PostgreSQL-connection concurrency tests (confirm
  vs cancel, confirm vs new-dry-run admission, confirm vs confirm, a
  lock-order/deadlock regression, completion-vs-recovery both orderings,
  persistence-failure rollback, and the foreign-session-plan isolation
  case), plus same-user-retry, second-user-retry, and
  persisted-summary-not-recomputed regressions.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §14,
  §14.2, §14.3, §14.4a, §15.1.
- **Status:** Merged as GitHub PR #94, real squash-merge SHA
  `c72baa19888edcfb2fa2fcb593c649ae2ac35bec`. No Equipment mutation
  anywhere in this slice — `execute()`/`precheck_execute` remain PR20E's
  own scope. Migration head remains `0018_dry_run_plans` throughout every
  review round (no schema change after the initial migration).

## 2026-08-16 — Roadmap PR20E: `execute()` — CREATE/UPDATE Mutation (GitHub PR #95)

- **Decision:** Execute exactly the persisted, confirmed `DryRunPlan` a
  session confirmed (PR20D) — never a live recomputation. Reuse PR19A3's
  execution claim, lease/fencing, TX1/TX2, recovery, and audit machinery
  unchanged; add only the Equipment-Master-specific mutation.
- **What was built:** The adapter's `execute()`/`precheck_execute`/
  `on_execution_failure`/`on_execution_recovery` hooks (design §14.4a/
  §14.4b/§14.4c), performing the exact CREATE/UPDATE each confirmed plan
  row specifies against `Equipment`, with `expected_equipment_version`
  (captured once at PR20D's own dry-run time) enforced as the optimistic-
  concurrency predicate at execute time.
- **Review rounds, both resolved before merge:**
  - **Round 1 (H1–H3):** **H1** — global lock ordering: execute-phase
    locking now follows a consistent Job → Session → adapter-owned
    resource order everywhere, closing a deadlock risk between execution
    and concurrent recovery/cancel paths (the same Job → Session → Plan
    pattern PR20D's own Round 3 fix established, extended to PR20E's
    adapter-owned Equipment resource). **H2** — `resolved_resource_id`
    (the target Equipment a CREATE resolved to) now survives a rollback:
    recorded via the execution context as the primary source, with the
    exception-carried `AdapterExecutionConflict.resolved_resource_id`
    field restored as an explicit, approved fallback consulted only when
    the context recorded nothing — the context-recorded value always
    takes precedence when both are present. **H3** — UPDATE execution now
    validates freshness (the plan's captured `expected_equipment_version`
    against the row's current, live `Equipment.version`) *before*
    accepting a same-value write as a no-op, closing a gap where a stale
    apparent no-op could bypass the CAS check entirely.
  - **Round 2 (H4–H5):** **H4** — confirmed the H2 fallback's exact
    precedence contract (context-recorded value always wins when both the
    context and the exception carry a value) with a dedicated regression.
    **H5** — a full-document consistency sweep of
    `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` for
    `mark_plan_consumed`, `on_execution_failure`, `on_execution_recovery`,
    `on_execution_success`, `AdapterExecutionConflict`,
    `resolved_resource_id`, `record_resolved_execution_resource`,
    `fenced_phase_success`, `fenced_phase_failure`, lock-order, and
    execute-ownership language — corrected the design document's §6.3
    adapter pseudocode, §14.4/§14.4b/§14.4c framing, and §15.1's
    freshness-before-no-op rule to match the actually-merged/pushed
    runtime, verified directly against
    `backend/app/services/import_adapter.py`,
    `import_adapter_context.py`, `import_adapters/equipment_master.py`,
    `import_execution_service.py`, and `app/crud/equipment.py` rather than
    assumed; prior fix-round historical entries in that document were
    preserved unedited, consistent with the document's own established
    practice.
- **Tests:** two genuine two-PostgreSQL-connection completion-vs-recovery
  race tests (both winner orders), a barrier-only uncertain-winner race,
  three post-resolution failure-injection regressions, an
  exception-only-transport regression, a context-precedence regression, a
  stale-apparent-no-op regression, and a valid-no-op regression — all
  passing alongside the full existing PostgreSQL and non-PostgreSQL
  suites.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` §6.3,
  §14.4, §14.4a, §14.4b, §14.4c, §15.1.
- **Status:** Merged as GitHub PR #95, real squash-merge SHA
  `698c34d9c280b2ca2ea4f299bd186517c9fb26a8`. Did not close/reopen
  OD-1/OD-2/OD-3/OD-4 (§9) — all four remain RESOLVED. Did not modify the
  frontend, did not add or change any Alembic migration (migration
  `0018_dry_run_plans` already supported every plan-status value this
  slice needed), and did not start PR21 or any Ward/BME-scoped work.

## 2026-08-16 — Roadmap PR20F: Frontend Real API Integration (GitHub PR #96)

- **Decision:** Replace the PR19B mock Equipment Master import workflow
  with real frontend calls against the now-merged backend (PR20A–E). The
  frontend is a pure display/orchestration layer — it never classifies
  rows, matches identity, decides validity, or computes a plan; it only
  calls the approved endpoints and renders exactly what the backend
  returns. Receive History and Issue History remain unimplemented,
  frontend-only mock placeholders (unchanged PR19B `MockImportClient`
  path), dispatched away from the real Equipment Master endpoints by a
  UUID-shaped-session-id check (`isBackendSessionId`) — every real backend
  `ImportSession.id` is a UUID; every mock/fixture id deliberately is not.
- **What was built:** backend-shaped DTOs (`types/legacyImportApi.ts`)
  mirroring the real Pydantic schemas field-for-field; a dedicated real
  API client (`services/equipmentMasterImportClient.ts`); an interactive
  workflow panel (`components/EquipmentMasterWorkflowPanel.tsx` +
  `EquipmentMasterDryRunPlanSummary`/`EquipmentMasterExecuteAction`/
  `EquipmentMasterPlanRowsTable`) driving create session → upload/register
  `.xlsx` source → validate → persisted `DryRunPlan` → confirm exact plan
  → execute → committed result; centralized error-code mapping with a
  unified stale-plan UX (`utils/legacyImportApiErrors.ts`); wiring into
  `LegacyImportCreatePage` (real session + upload for `equipment_master`
  only), `LegacyImportSessionDetailPage` (UUID-based dispatch to the real
  panel), and `LegacyImportListPage` (merges cursor-paginated real
  `equipment_master` sessions with filtered mock Receive/Issue sessions).
- **Review round 1 (REQUEST CHANGES, reviewed head
  `e4c258648951616c61b7c58910c6fe1823a41697`) — four findings, all
  resolved (fix head `c4cdc8eb34c1da16da584b153589d0f6fc1ec131`):**
  **P1** — the panel fetched and accumulated `plan.rows` but rendered only
  summary counters, defeating the purpose of persisted `DryRunPlan`
  confirmation; fixed by a new `EquipmentMasterPlanRowsTable` rendering
  every persisted row's action/BCM/Item No./target Equipment
  reference/normalized values/warnings, plus the plan ID and created
  timestamp on `EquipmentMasterDryRunPlanSummary` (never the session ID as
  a stand-in), and a pagination-visibility bug fix ("Load more" read a
  stale `rows_next_cursor` off the first fetched page instead of
  react-query's own `hasNextPage` for the current accumulated result).
  **P1** — a worker crash/tab close/refresh could land the operator
  directly on a running status (`validating`/`dry_run_running`/
  `executing`) with no local error to hang a recovery button off of;
  fixed by always offering a "ตรวจสอบ/กู้คืนงาน" recovery action during
  every running state, calling the real `/recover` endpoint (the backend
  remains the sole authority on eligibility; a lease-still-active
  rejection renders as a normal, non-fatal message). **P1** — the session
  list fetched a single unbounded `limit: 50` page of real
  `equipment_master` sessions, silently hiding history beyond the first
  page; fixed with `useInfiniteQuery` cursor pagination, mirroring the
  pattern already used for `DryRunPlan` rows and equipment transaction
  history. **P2** — a failed findings request rendered an empty findings
  table, indistinguishable from a genuine zero-findings result and
  potentially letting the operator proceed without ever seeing what the
  backend flagged; fixed with a distinct error state with retry, and
  dry-run disabled until a retry succeeds.
- **Review round 2 (incremental, reviewed head
  `38c6d33c15ed13929392d0736b9accda0886fa2e`) — one finding, resolved:**
  paginated `DryRunPlan` pages were merged by concatenating `rows` without
  verifying every fetched page still belonged to the same plan `id`; since
  the backend resolves a session's current active plan independently per
  page request, a later dry-run could supersede the plan between page
  fetches, risking a mixed-generation row set. Fixed: every fetched
  page's `id` is now checked against the first page's before merging; on
  any mismatch, the frontend fails closed (no rows rendered, confirm
  action unavailable) and offers an explicit reset that discards the
  stale pages and refetches from page one via `queryClient.resetQueries`.
  No blocking or non-blocking finding remained after this fix; neither
  review round produced a GitHub-native review object (review feedback
  was delivered as direct conversational review, not a GitHub PR review)
  — no GitHub APPROVE is claimed for either round, only that no finding
  remained outstanding and CI was green (6/6) on the final exact head.
- **Tests:** 22 targeted tests in `EquipmentMasterWorkflowPanel.test.tsx`
  (successful end-to-end flow, validation error, structural validation
  failure, `DryRunPlan` row/pagination rendering, cross-plan-pagination
  fail-closed guard, running-state recovery table-driven across all three
  statuses, backend recovery rejection as non-fatal, findings
  error/retry/genuine-empty/loading states) plus 10 in
  `LegacyImportListPage.test.tsx` (including real-session cursor
  pagination); full frontend regression suite 388/388 passed (28 files);
  TypeScript typecheck and production Vite build both clean;
  `git diff --check` clean on every pushed head.
- **Source:** frontend-only; consumes the existing, already-merged
  PR20A-E backend routes exactly as documented in
  `backend/app/api/v1/import_sessions.py` /
  `backend/app/schemas/import_session.py` / `docs/api/ERROR_CODES.md`. No
  backend, `alembic/`, database, or migration file was modified to
  produce this slice.
- **Status:** Merged as GitHub PR #96, real squash-merge SHA
  `2743af849702ef551927b9c362421df08c80b5d9`, on top of PR20E
  (`698c34d9c280b2ca2ea4f299bd186517c9fb26a8`) — CI green (6/6) on the
  final exact reviewed head `38c6d33...` before merge, independently
  verified (the squash commit's tree is byte-identical to that exact
  head; `git diff 38c6d33...2743af8 --stat` is empty). Did not implement
  Receive History or Issue History import, did not start PR21, MEMS, or
  Recall Monitor.

## 2026-08-16 — Roadmap PR20 complete: PR20A–PR20F merged

- **Decision/record:** With PR20F merged, all six implementation slices of
  Roadmap PR20 (Equipment Master Import) are now merged:
  - Design: GitHub PR #89, squash SHA `9c2342a1a9f2ec1143aa588a7c329dda3dcfbf08`.
  - PR20A (source artifact infrastructure): GitHub PR #90, squash SHA
    `1de3db1eaef81ead2e20cdbf4758aebfdf9f55a0`.
  - PR20B (`Equipment.version`): GitHub PR #91, squash SHA
    `bd47701917207479f3d91a349961f3d61ef707c2`.
  - Owner Decisions OD-1–OD-4 resolution: GitHub PR #92, squash SHA
    `120319afb44f12340790a74dfaf53fa5068591ee`.
  - PR20C (parse/normalize/validate): GitHub PR #93, squash SHA
    `1d04672ab6d767e35f5be63f765da0a94033b324`.
  - PR20D (persisted `DryRunPlan`): GitHub PR #94, squash SHA
    `c72baa19888edcfb2fa2fcb593c649ae2ac35bec`.
  - PR20E (`execute()`): GitHub PR #95, squash SHA
    `698c34d9c280b2ca2ea4f299bd186517c9fb26a8`.
  - PR20F (frontend real API integration): GitHub PR #96, squash SHA
    `2743af849702ef551927b9c362421df08c80b5d9` — the current authoritative
    baseline.
  - Interleaved documentation-only governance sync recording Roadmap
    PR19's completion: GitHub PR #88, squash SHA
    `e3156bfc231fcbc126251f41292bc397fdf8ad3f` (precedes PR20's own design
    merge; recorded in the prior governance sync, not repeated here).
- **What PR20 delivers, end-to-end:** source artifact registration/upload
  (PR20A); `Equipment.version` optimistic concurrency (PR20B); an
  authoritative 32-column Equipment Master XLSX parse/normalize/validate
  contract per Owner Decisions OD-1–OD-4, all RESOLVED (PR20C); persisted,
  immutable `DryRunPlan` generation and idempotent confirmation with a
  unified stale-plan contract (PR20D); confirmed-plan execution with
  CREATE/UPDATE mutation, full concurrency/fencing/recovery protection,
  and `resolved_resource_id` survival across rollback (PR20E); and real,
  operator-facing frontend integration replacing the PR19B mock workflow
  for this dataset type, including a fail-closed guard against combining
  rows from two different plan generations across pagination (PR20F).
- **What PR20 explicitly does not deliver:** Receive History import,
  Issue History import (both remain PR19B frontend-only mock placeholders
  and unimplemented backend scope — future Roadmap PR21), Roadmap PR21
  itself, MEMS integration, or Recall Monitor. `asset_number`-lacking
  CREATE candidates remain fail-closed (`ASSET_NUMBER_REQUIRED_FOR_CREATE`)
  pending a future authoritative Asset Number source, per OD-4 — this is
  an intentional, resolved business rule, not a PR20 implementation gap.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §7, as this
  repository's established post-merge documentation-only governance-sync
  pattern (mirroring the PR18F/PR19-completion syncs before it). Branch
  `docs/post-pr20-governance-sync`, based on `2743af849702ef551927b9c362421df08c80b5d9`.
- **Source:** `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` — status/
  current-state annotation updated in place, and the §24 slice/readiness
  table updated to mark every slice merged (with its own GitHub PR/squash
  SHA); the normative technical design (§1–§23, §25), every Owner
  Decision's resolution record (OD-1–OD-4, all remain RESOLVED, none
  reopened), and every historical fix-round entry are preserved unedited.
  No concurrency/lock-order contract (PR20D/PR20E's Job → Session →
  Plan/adapter-resource ordering, exact confirmed-`DryRunPlan` execution,
  persisted `expected_equipment_version`, freshness-before-no-op, TX1/TX2,
  `resolved_resource_id` precedence, lease/heartbeat/fencing/recovery) was
  changed. `docs/ROADMAP.md`; `docs/ROADMAP_STATUS.md`;
  `knowledge/CONTEXT.md`; `knowledge/PROJECT_MEMORY.md`;
  `knowledge/CHANGE_HISTORY.md`;
  `docs/audits/04-consolidated-implementation-plan.md` — all updated for
  current-state/baseline/status only, no normative technical content
  changed in any of them.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. **Roadmap PR21 (Legacy
  Receive and Issue History Import) is the next planned Roadmap item, not
  started by this entry** — its dependencies (PR19A, PR20) are both now
  satisfied.

## 2026-08-16 — Roadmap PR21: Legacy Receive and Issue History Import — Design started, not implemented (Draft GitHub PR pending)

- **Decision/record:** Design/contract-only work has started on Roadmap
  PR21 (Legacy Receive and Issue History Import), per
  `docs/audits/04-consolidated-implementation-plan.md`'s authoritative
  scope (import AppSheet Receive/Issue history; preserve legacy BME names
  for later user mapping; normalize/map Ward values; detect duplicate
  transaction rows; retain transaction source references — Equipment
  Verify Checklist history explicitly out of Version 1 scope). No runtime
  code, migration, test, or frontend file was created or modified. PR21 is
  **not implemented** by this entry.
- **Owner Decisions opened (none resolved):**
  - **OD-PR21-0 (blocking):** no real AppSheet Issue History or Receive
    History source artifact (workbook, CSV, or column-level schema
    description) exists anywhere in this repository as of this baseline —
    confirmed by repository-wide search. The only source-adjacent file,
    `frontend/src/services/legacyImportFixtures.ts`, is explicitly
    labeled by its own header comment as invented UI-mock data, not real
    hospital data, and is not used as evidence anywhere in the design.
    Field-level source mapping (the PR21 analogue of PR20's OD-1) cannot
    proceed until the Repository Owner supplies the real export(s),
    mirroring exactly how PR20's OD-1 was resolved only after a real
    `export_template.xlsx` was supplied.
  - **OD-PR21-1:** unmatched historical ISSUE-row policy (import as
    historical OPEN vs. block/reconcile) — not resolved; architectural
    recommendation is to block/reconcile by default, since an imported
    historical OPEN transaction would compete with live dispatch for the
    same equipment via the `idx_tx_one_active_borrow` partial unique
    index.
  - **OD-PR21-2:** unmatched historical RECEIVE-row policy — not
    resolved; recommendation is a reconciliation finding, never a
    fabricated paired issue.
  - **OD-PR21-3:** boundary of the later legacy-BME-name-to-User mapping
    procedure (this design preserves raw names safely but does not design
    that later procedure) — not resolved.
  - **OD-PR21-4:** ownership/curation of the proposed Ward alias-mapping
    table (no such table exists anywhere in the codebase today) — not
    resolved.
  - **OD-PR21-5:** historical `transaction_no` policy, since the column
    is NOT NULL/UNIQUE and normally sequence-generated — not resolved,
    contingent on OD-PR21-0.
  - **OD-PR21-6:** patient/clinical free-text handling — contingent
    entirely on OD-PR21-0; cannot be evaluated without the real source.
- **What this design addresses without a blocking Owner Decision:** a
  full `BorrowTransaction` schema compatibility analysis (no column
  requires fabricating a value — `borrower_user_id`/`received_by_user_id`
  are nullable, so no fake `User` rows are ever needed); the architectural
  separation between historical import and live dispatch/receipt
  (import never mutates `Equipment.status`, never calls the live
  dispatch/receipt service functions, never introduces a new
  `BorrowTransaction.status` value beyond the existing OPEN/CLOSED pair);
  reuse of PR19's dry-run/execute/claim/lease/heartbeat/fencing/recovery/
  audit/retention mechanisms unmodified, with a new PR21-owned persisted
  dry-run-plan schema proposed (not created) because the existing
  Equipment-Master dry-run-plan tables are upsert-oriented and do not fit
  an insert-oriented transaction import; and a proposed (not created)
  additive schema gap-analysis for legacy-actor-name provenance,
  source-traceability, and the Ward alias table.
- **What PR21 explicitly does not deliver:** any Receive/Issue parser,
  any validation rule implementation, any migration, any dry-run/execute
  runtime code, any frontend change. PR22 (cross-import validation,
  reconciliation, source-traceability verification, duplicate review,
  unified legacy/new history validation) is explicitly not absorbed into
  this design.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6 (Design
  PR Policy) and §7 (Owner Decision Policy). Following PR19A's and PR20's
  own design-PR precedent, this entry and the new design document are the
  full governance-update scope for a design-only PR — the broader
  `docs/ROADMAP.md`/`docs/ROADMAP_STATUS.md`/`knowledge/*` six-file sweep
  is intentionally deferred to the post-implementation governance sync
  (`docs/ENGINEERING_WORKFLOW.md` §14), exactly as it was for PR19A and
  PR20's own design PRs. Branch `design/pr21-legacy-transaction-history-import`,
  based on `4cab688708320f1e8523a906f5a5ce17ad1e5d9a` (GitHub PR #97).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (new document).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation has
  **not** started. GitHub PR #97's accepted non-blocking P2 follow-up
  (precise wording of the PR20 design-edit-scope description) is
  explicitly **not** touched or closed by this entry or by the new PR21
  design document — it remains open, tracked separately, for a future
  governance/editorial pass.

## 2026-08-16 — Roadmap PR21 design Fix Round 1: architecture corrections (H1–H4, M1, L1) — still not implemented

- **Decision/record:** Independent architecture review (REQUEST CHANGES)
  identified four merge-blocking findings (H1–H4) and two non-blocking
  findings (M1, L1) in the PR21 design document. This entry records the
  **architecture directions selected** in response — it does **not**
  resolve any of the seven Owner Decisions (OD-PR21-0 through
  OD-PR21-6) already open on Roadmap PR21; none of them were awaiting
  architecture-level analysis, and none is claimed resolved here. PR21
  implementation remains **not started**.
- **H1 (source/session topology) — remains a blocking Owner Decision,
  not resolved.** The design document previously assumed a single
  `import_source_id`/checksum/source-row was sufficient provenance for a
  historical transaction, which is incorrect given PR19's
  `ImportSession → exactly one ImportSource` topology and PR21's need to
  reason across two datasets (Issue History, Receive History). Three
  topology options were analyzed (one workbook/one session; one session
  with multiple sources, requiring a PR19 foundation extension; two
  sessions plus a staging/pairing layer). A conditional recommendation
  (one workbook, if the real export supports it) is recorded, but the
  actual decision remains blocked on the same missing source evidence as
  OD-PR21-0 — this fix round expands OD-PR21-0's scope to explicitly
  cover topology confirmation.
- **H2 (validation/dry-run alignment) — architecture selected: All-
  or-Nothing Validation Gate.** The design previously contradicted
  itself, classifying findings as blocking `ERROR` while also describing
  those rows as appearing inside a `DryRunPlan`. This is now corrected:
  per PR19's actual, unmodified runtime behavior, any blocking `ERROR`
  anywhere in a validation batch moves the whole session to
  `validation_failed`, and no `DryRunPlan` is created for that session.
  PR21 does not support partial import in V1. Every row-level condition
  in the design (unmapped Ward, unresolved equipment, ambiguous
  Issue/Receive pairing, duplicate source event, unmatched Issue/Receive)
  is now consistently classified as this all-or-nothing-blocking `ERROR`
  or non-blocking `WARNING`, with no third severity and no
  "blocking-but-still-a-candidate" contradiction remaining.
- **H3 (checksum/replay/event-identity) — corrected, and a new blocking
  gap identified.** The design previously implied
  `ImportSource.checksum` prevents replay across sessions. Verified
  against `backend/app/models/import_session.py:125-141`: the column
  carries a regular index (`ix_import_sources_checksum`), not a unique
  constraint — a new `ImportSession` can register the same checksum
  again. Checksum provides integrity/fingerprint evidence only, not
  database-enforced replay prevention. Separately, `ImportSource.id` +
  `row_number` was identified as unsafe as a stable historical-event
  identity, since a corrected re-export can shift row numbers or use a
  new `ImportSource` for the same underlying event. A database-enforced
  stable identity (a source-native row key, reference ID, or event UUID)
  is required; if the real source provides none, that is itself folded
  into OD-PR21-0 as a blocking question, not assumed away.
- **H4 (persisted-plan API) — architecture selected: generalize the
  existing generic transport, dispatch by `dataset_type` to
  adapter-owned plan providers, keep persistence adapter-specific.**
  Verified that the current `GET/POST .../dry-run-plan` endpoints
  (`backend/app/api/v1/import_sessions.py`) and
  `backend/app/crud/import_dry_run_plan.py` operate on
  `EquipmentMasterDryRunPlan`/`Row` by concrete type throughout — they
  are not a dataset-agnostic API today, contrary to what the prior design
  revision implied by proposing new PR21 plan tables without addressing
  how the existing endpoints would reach them. The selected direction
  mirrors the existing `register_adapter()`/`get_adapter()` pattern
  already used for parse/validate/execute. This requires real,
  independently-reviewable work on shared PR19/PR20 infrastructure,
  recorded as its own proposed implementation slice ("PR21-Foundation")
  rather than assumed to be free inside PR21A.
- **M1 (retention integration) — corrected wording, direction
  selected.** The design previously said retention is "unchanged."
  Verified that `backend/app/crud/import_retention.py`'s
  `redact_session()` explicitly imports and updates
  `EquipmentMasterDryRunPlanRow` by name (lines 9, 139–140) with no
  generic dispatch mechanism — PR21's new plan/provenance content would
  not be redacted without extension. Corrected wording: the 180-day
  retention **policy** is unchanged; the retention **implementation**
  requires additive PR21 integration (a generic adapter retention hook,
  selected for symmetry with the existing execution-hook pattern). The
  atomicity invariant (redaction + `ImportSession` retention-state
  advancement in one caller-owned transaction) is unchanged from PR19A's
  existing contract.
- **L1 (cross-reference consistency) — fixed.** The design document was
  renumbered from 40 to 50 sections to accommodate this round's new
  content (source/session topology, 1:N provenance contract, the
  generalized plan API and its shape/pagination/RBAC/audit/persistence
  sections, and the corrected retention section); every internal `§N`
  cross-reference was verified against the actual final section numbers
  (including the specific dangling `§41` references the review
  identified, which pointed past the document's own final section at the
  time).
- **What this fix round does not do:** it does not resolve OD-PR21-0
  through OD-PR21-6; it does not begin PR21A or any other implementation
  slice; it does not modify `backend/**`, `frontend/**`, `alembic/**`,
  `tests/**`, or `.github/**`; it does not touch GitHub PR #97's P2
  follow-up or any PR20-related content in this file or in
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7,
  same governance-update scope as the design-started entry above (this
  entry plus the revised design document only — no
  `ROADMAP.md`/`ROADMAP_STATUS.md`/`knowledge/*` change).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — see its own §7, §15, §24, §29, §36 for the H1–H4/M1
  corrections in full, and §50 for the current, unchanged set of
  Mandatory STOP conditions).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  remains **not started**. GitHub PR #97's P2 follow-up remains open and
  untouched.

## 2026-08-16 — Roadmap PR21 design Fix Round 2: dry-run/validation consistency, PR20 wire compatibility, Foundation-scope clarification, retention fail-closed (PR98-H2R, PR98-H4R, PR98-H5, M1) — still not implemented

- **Decision/record:** A second independent architecture review
  (REQUEST CHANGES) identified two merge-blocking findings (PR98-H2R,
  PR98-H4R), one merge-blocking gate contradiction (PR98-H5), and one
  non-blocking finding (M1, retention fail-closed semantics) in the
  Fix-Round-1 PR21 design document, on top of confirming H1's
  topology/1:N-provenance direction and H3's checksum/event-identity
  direction as improved. This entry records the **architecture
  corrections selected** in response. None of the seven Owner Decisions
  (OD-PR21-0 through OD-PR21-6) are resolved by this round. PR21
  implementation remains **not started**.
- **PR98-H2R (all-or-nothing validation fully consistent) —
  corrected.** The design had already selected the all-or-nothing
  validation gate (Fix Round 1), but its dry-run-contract section still
  listed `ERROR`-severity conditions (duplicate rows, unmapped Wards,
  unresolved equipment) as content a `DryRunPlan` shows — self-
  contradicting the gate it had just selected, since any of those
  conditions means the session never reaches `validation_failed`'s
  successor state at all. Corrected: a `DryRunPlan` is now stated,
  consistently everywhere it is discussed, to exist only for a session
  whose validation snapshot passed with zero blocking `ERROR` findings;
  the dry-run summary contract now explicitly excludes any "blocked
  ERROR rows" category, and the unmatched-Issue/unmatched-Receive
  sections now state explicitly that those rows are visible only as
  validation findings, never as dry-run plan rows.
- **PR98-H4R (PR20 wire compatibility) — corrected, with a fuller
  architecture.** The prior round's generic-API direction risked
  renaming PR20's live wire contract to generic names (`plan_id`,
  `session_id`, `state`). Verified the actual, currently-shipping field
  names (`backend/app/schemas/import_session.py:172-203`): `DryRunPlanOut`
  (`id`, `import_session_id`, `import_source_id`, `status`,
  `is_current`, `created_at`, `confirmed_at`, `confirmed_by_user_id`,
  `summary`, `rows`, `rows_next_cursor`, `rows_total`) and
  `DryRunPlanConfirmOut` (`id`, `import_session_id`, `status`,
  `confirmed_at`, `confirmed_by_user_id`, `summary`) are the
  authoritative PR20F frontend contract and are not renamed. Selected
  architecture: a generic transport dispatches by `dataset_type` to a
  per-dataset `DryRunPlanProvider`; Equipment Master's provider wraps
  the existing CRUD and returns its existing schemas byte/field
  unchanged; PR21's provider returns its own, separately-named schema
  (a discriminated response, not a shared generic envelope, since
  PR20's upsert-oriented row shape has no meaningful PR21 equivalent).
  Cursor binding, 404/foreign-plan/409-stale semantics, RBAC, and a
  single audit-write owner (the transport layer, matching where the
  audit write already happens today,
  `backend/app/api/v1/import_sessions.py:443-446`) are all specified to
  preserve PR20's existing, already-reviewed behavior exactly.
- **PR98-H5 (implementation gate contradiction) — resolved.** The prior
  round said "no slice below is ready today" while also describing
  PR21-Foundation as startable, and its readiness table referenced a
  "PR21-Foundation idempotency check" that duplicated ownership of
  stable event identity (a source-dependent concern). Corrected to one
  coherent model: PR21-Foundation is scoped to genuinely
  topology-independent generic plumbing only (the generic provider
  interface, transport dispatch, PR20 compatibility verification,
  generic pagination/error plumbing, and the retention-hook
  *abstraction*) and explicitly excludes any PR21 schema, provenance
  table, source-topology assumption, event-identity/idempotency
  constraint, parser, pairing logic, or the Ward-alias/BME-provenance
  tables — all of which remain blocked on OD-PR21-0. The corrected gate
  statement is "no **source-dependent** PR21 implementation slice may
  start," not "no implementation slice may start" — PR21-Foundation may
  begin once this Design PR merges.
- **M1 (retention fail-closed) — non-blocking, direction strengthened.**
  The previously-selected generic adapter retention hook now has an
  explicit fail-closed contract: if a dataset's provider is missing/
  unregistered, its redaction callback raises, or it cannot positively
  confirm its artifacts are redacted, the entire per-session redaction
  transaction rolls back — `retention_purged_at` is never set and
  session retention completion is never published for a partially-
  redacted session. An unknown/missing provider is treated as a
  retryable operational error, never a silent skip; a dataset with
  genuinely no provider-owned artifacts must declare that explicitly.
- **What this fix round does not do:** it does not resolve OD-PR21-0
  through OD-PR21-6; it does not begin PR21-Foundation or any other
  implementation slice; it does not modify `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or `.github/**`; it does not touch GitHub
  PR #97's P2 follow-up or any PR20-related content in this file or in
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7,
  same governance-update scope as the two entries above (this entry plus
  the revised design document only).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised, renumbered from 50 to 52 sections — see its own §15/§28 for
  the H2R correction, §29-§36 for the H4R architecture, §46/§47 for the
  H5 gate correction, and §38 for the M1 fail-closed contract).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  remains **not started**. GitHub PR #97's P2 follow-up remains open and
  untouched.

## 2026-08-16 — Roadmap PR21 design Fix Round 3: static FastAPI/OpenAPI route boundary, confirmation-audit semantics corrected (PR98-H4R2, PR98-H4R3) — still not implemented

- **Decision/record:** A third independent architecture review (REQUEST
  CHANGES) confirmed Fix Round 2's H2R (all-or-nothing validation/
  dry-run), H5 (Foundation gate/scope), and M1 (fail-closed retention)
  corrections as resolved, and confirmed H1's topology/1:N-provenance
  direction and H3's checksum/event-identity direction as improved and
  unchanged. It identified two further merge-blocking findings in the
  generic-plan-API architecture (PR98-H4R2, PR98-H4R3). This entry
  records the **architecture corrections selected** in response. None of
  the seven Owner Decisions (OD-PR21-0 through OD-PR21-6) are resolved
  by this round. PR21 implementation remains **not started**.
- **PR98-H4R2 (implementable FastAPI/OpenAPI response boundary) —
  corrected.** Fix Round 2's direction — a single existing route
  dispatching to one of two response schemas selected by
  `dataset_type` — is not expressible through FastAPI's static,
  decorator-declared `response_model` mechanism without either a
  `Union[DryRunPlanOut, LegacyHistoryDryRunPlanOut]` response model
  (which would change the generated OpenAPI schema for the
  already-shipping PR20 route) or an untyped `Any`/`dict`/
  `response_model=None` escape hatch (which would silently discard
  PR20's existing response-schema guarantee) — both explicitly rejected.
  Corrected architecture: **PR20's existing routes
  (`GET .../dry-run-plan` → `response_model=DryRunPlanOut`,
  `POST .../confirm` → `response_model=DryRunPlanConfirmOut`) are never
  touched — path, HTTP semantics, response field names/nullability,
  enum values, pagination semantics, and OpenAPI schema all unchanged.**
  PR21 will get its **own new, separate, statically-typed routes**
  later (illustrative paths under
  `/import-sessions/{session_id}/legacy-history/...`), added by a
  source-dependent implementation slice, never by PR21-Foundation. Only
  the **internal** provider/service layer behind these routes is
  generalized (a `DryRunPlanProvider` interface used by route handlers
  internally) — it never owns or dynamically selects a FastAPI
  `response_model`.
- **PR98-H4R3 (confirmation-audit semantics) — corrected.** The prior
  round's "the transport layer... invoked exactly once per confirm
  call" was wrong. Verified against the actual runtime
  (`backend/app/crud/import_dry_run_plan.py:252-259, 262-376` and
  `backend/app/api/v1/import_sessions.py:388-452`): confirmation already
  returns a `ConfirmationResult` (`plan`, `newly_confirmed: bool`), and
  the confirmation-audit event (`AUDIT_ACTION_IMPORT_DRY_RUN_PLAN_CONFIRMED`)
  is written **only when `result.newly_confirmed` is true** — a repeat
  confirm (retry, second actor, network-retry replay) returns the
  original persisted `confirmed_at`/`confirmed_by_user_id` unchanged and
  produces **no** additional audit row, and never re-attributes the
  persisted confirmer to a later caller. Corrected wording, and a
  generic `ConfirmPlanResult` contract specified for any future provider
  (Equipment Master's existing one and PR21's future one): audit is
  written exactly once **per first successful confirmation**, never once
  per HTTP call; a concurrent-confirmation race resolves to exactly one
  winner (`newly_confirmed=true`) and exactly one audit row, regardless
  of how many callers raced. Transaction atomicity (the plan's CAS state
  transition and the conditional audit write sharing one caller-owned,
  request-scoped transaction) is stated as an existing invariant to be
  preserved, not redesigned.
- **Foundation scope, re-confirmed and narrowed further.** PR21-Foundation's
  explicit exclusion list now also names "any PR21 public response
  schema or route" — PR21's own `LegacyHistoryDryRunPlanOut` and its
  routes belong to a later, source-dependent slice, never to Foundation.
  This is consistent with, not a reversal of, Fix Round 2's H5
  correction: Foundation remains startable once this Design PR merges,
  scoped strictly to internal provider plumbing, PR20 compatibility
  verification, and the retention-hook abstraction.
- **What this fix round does not do:** it does not resolve OD-PR21-0
  through OD-PR21-6; it does not begin PR21-Foundation or any other
  implementation slice; it does not modify `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or `.github/**`; it does not touch GitHub
  PR #97's P2 follow-up or any PR20-related content in this file or in
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7,
  same governance-update scope as the three entries above (this entry
  plus the revised design document only).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — section count unchanged at 52; see its own §29-§31 for the
  H4R2 static-route correction and §35 for the H4R3 confirmation-audit
  correction).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  remains **not started**. GitHub PR #97's P2 follow-up remains open and
  untouched.

## 2026-08-17 — Roadmap PR21 design Source Evidence Update: OD-PR21-0 topology RESOLVED against the real production workbook — still not implemented

- **Decision/record:** The Owner supplied the real production Equipment
  Pool AppSheet workbook (`บันทึกข้อมูล Equipment Pool.xlsx`, 28 sheets).
  This session inspected it **directly** with `openpyxl` — headers,
  sample rows, full row counts (verified via `iter_rows`), date ranges,
  and uniqueness/referential-integrity checks against the real data —
  not transcribed from a description. The workbook file itself is a
  session upload and is **not** committed to this repository (contains
  real staff names and ward assignments; this entry's scope is
  documentation only).
- **OD-PR21-0 — topology component RESOLVED: Option A.** The real
  workbook is confirmed to be exactly one `.xlsx` file containing both
  Issue and Receive sheets among its 28 tabs. PR21's `ImportSession` →
  exactly one `ImportSource`, matching PR19's existing, unmodified
  topology — zero PR19 foundation changes required. Options B (multiple
  sources per session) and C (two independent sessions plus a staging
  layer) are formally rejected — the evidence needed to choose between
  them never arises, since Option A is what the real deliverable
  actually is.
- **Canonical source correction (supersedes the source-evidence task's
  own suggested sheets).** Direct inspection identified the true
  canonical Issue/Receive sources as a two-level Order-header +
  line-item structure — `Orders ยืมเครื่อง` (Issue order header) +
  `ข้อมูลส่งเครื่องมือ` (Issue line items), `Orders คืนเครื่อง` (Receive
  order header) + `ข้อมูลรับเครื่องมือ` (Receive line items) — **not**
  the `BMEส่งเมื่อว่าน`/presentation sheets originally suggested. Those
  sheets' own header rows literally contain an AppSheet query string
  (`SELECT B,E,G,... WHERE B=DATE '2026-07-28'`), confirming they are
  rolling single-day derived views, not canonical historical data. The
  genuine canonical tables span the full available history
  (2026-01-01 through 2026-07-28), and their order-number fields
  (`เลขที่ใบยืม`/`เลขที่ใบคืน`) are verified 100% unique with 5,676/5,677
  line-item references resolving to a real header row (the one
  exception, `'Borrow1000000005'`, is an apparent truncated value — a
  concrete example of the orphan-reference `ERROR` finding the design
  already specifies, not a structural gap).
- **Field-level mapping — narrowed, not fully closed.** §9/§10 of the
  design document now carry real, verified column lists for all four
  canonical sheets (including confirmation that `ME.Code` is the
  governing equipment-identifying field). The field-contract gate
  remains open for two reasons: (a) `ข้อมูลการส่ง SDC`/
  `ข้อมูลการรับ SDC` are structurally near-identical to the canonical
  tables but diverge sharply in row count (28,078 vs. 19,912 Issue;
  51,444 vs. 19,768 Receive, 2.6× more) — "SDC" is undefined anywhere in
  this repository, and this is recorded as an open question requiring
  Owner clarification, not guessed; (b) implementation-grade validation
  rules and the frozen error-code list remain PR21B/C work per this
  Roadmap's own design/implementation split.
- **Stable event identity — strong candidates found, not fully
  confirmed.** Two verified candidates: the order number
  (`เลขที่ใบยืม`/`เลขที่ใบคืน`, 100% unique) at the order level, and the
  `ลำดับ` column on the line-item sheets (an 8-character hex-like
  AppSheet-generated row key, 100% unique among non-null values —
  19,871/19,871 Issue, 19,750/19,750 Receive — but blank on ~0.2% of
  rows). Re-export durability of the `ลำดับ` key cannot be confirmed
  from a single snapshot and is not claimed as resolved.
- **Issue↔Receive pairing — confirmed negative finding.** Direct
  inspection confirms **no explicit linking field** exists between an
  issue and its eventual return anywhere in the workbook. This
  Owner Decision (OD-PR21-1/OD-PR21-2's underlying pairing question)
  remains open, now backed by verified evidence rather than an
  inspection gap — nearest-timestamp/equipment-based heuristic matching
  is not adopted without explicit Owner approval.
- **Reference tables found:** `ชื่อ BME` (BME staff roster, exactly 8
  names) and `แผนก` (Ward reference list, 52 entries) — both narrow the
  practical scope of OD-PR21-3 and OD-PR21-4 without resolving their
  ownership/procedure questions.
- **What this update does not do:** it does not resolve OD-PR21-1
  through OD-PR21-6; it does not begin PR21-Foundation or any other
  implementation slice; it does not modify `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or `.github/**`; it does not commit the
  uploaded workbook to this repository; it does not touch GitHub PR
  #97's P2 follow-up, PR #98's P2-A/P2-B follow-ups, or any PR20-related
  content in this file or in
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7, same
  governance-update scope as the four PR21 design entries above (this
  entry plus the revised design document only — no
  `ROADMAP.md`/`ROADMAP_STATUS.md`/`knowledge/*` change).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — section count unchanged at 52; see its own §6, §6.1-§6.4,
  §7 for the topology resolution and full sheet classification, §9/§10
  for the real field lists, §11 for the pairing negative finding, §24
  for the event-identity candidates, and §45/§47/§52 for the updated
  Owner Decision/readiness/STOP-condition status).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  remains **not started**. GitHub PR #97's P2 follow-up and PR #98's
  P2-A/P2-B follow-ups remain open and untouched.

## 2026-08-17 — Roadmap PR21 design Source Evidence Fix Round: sanitized evidence manifest committed, OD-PR21-0 recorded PARTIALLY RESOLVED (PR99-H1, PR99-H2) — still not implemented

- **Decision/record:** An independent architecture review of the Source
  Evidence Update (REQUEST CHANGES) identified two merge-blocking
  findings — PR99-H1 (source conclusions not independently auditable)
  and PR99-H2 (stale governance text contradicting the partial OD-PR21-0
  resolution) — plus two non-blocking wording inconsistencies. This
  entry records the corrections. No Owner Decision beyond OD-PR21-0's
  topology sub-component is resolved by this round. PR21 implementation
  remains **not started**.
- **PR99-H1 — resolved: sanitized evidence manifest committed, bound to
  an immutable SHA-256.** The workbook actually inspected for this PR
  was re-opened and its SHA-256 computed fresh from its raw bytes (not
  reused from a prior transcription): **`8657cfc6c23036c64ea601dcc64c2b2e9d4fc5b51321534098d7a9ff1d84b00c`**,
  size **20,690,045 bytes**. A committed, sanitized evidence manifest —
  `docs/evidence/pr21/equipment-pool-workbook-manifest.json` (machine-
  readable) and `docs/evidence/pr21/equipment-pool-workbook-manifest.md`
  (human-readable) — now records, for all 28 sheets: visibility state,
  dimensions, non-empty row counts, detected header row and header
  names (column labels only, never row content), classification
  (`AUTHORITATIVE_INPUT_CANDIDATE`/`PRESENTATION_DERIVED`/
  `EQUIPMENT_MASTER_OUT_OF_SCOPE`/`VERIFY_CHECKLIST_OUT_OF_SCOPE`/
  `HELPER_OTHER`/`UNKNOWN_REQUIRES_REVIEW`), and — for the six
  candidate transaction-input sheets — duplicate-header/unnamed-column
  counts, blank-row-key counts, date/time parseability, and
  present/blank/distinct/duplicate-occurrence aggregate statistics for
  each candidate identifier field. **No row-level value, personnel
  name, patient identifier, or free-text note appears anywhere in
  either file** — verified by an explicit post-generation scan of the
  staged diff against every personnel name observed during inspection,
  in addition to the manifest's own structural-metadata-only design.
  One real defect was caught and fixed during manifest generation
  itself: an early script draft mistakenly captured `CODE QR`'s actual
  row-1 data (a real BCM code, QR URL, and numeric code — that sheet has
  no genuine header row) as if it were header vocabulary; corrected to
  an explicit `NO_HEADER_ROW_DETECTED` note before anything was
  committed.
  - **Re-measurement finding (new, from building the manifest):** the
    `ข้อมูลการส่ง SDC`/`ข้อมูลการรับ SDC` sheets' non-blank row counts and
    distinct order-reference/`ME.Code` counts are **identical** to the
    canonical sheets' own counts; their higher total row counts are
    fully attributable to large trailing blocks of blank rows (8,207
    and 31,694 respectively). This narrows, but does not fully close,
    the SDC open question — a full row-by-row diff was not performed,
    and Owner clarification is still required.
  - **What was honestly not measured:** merged-cell ranges, hidden-
    column counts, and formula-cell counts for the candidate sheets —
    a non-read-only full workbook load (required to expose this data)
    exceeded an 85-second timeout for this 20.7 MB, 28-sheet file in
    this environment. Recorded as `NOT_MEASURED_IMPRACTICAL_IN_ENVIRONMENT`
    in the manifest, not fabricated or estimated.
  - **FK-resolution scope, stated explicitly:** all identifier/Ward
    matching statistics are workbook-internal structural evidence only.
    This inspection environment had no authoritative current database
    snapshot (live `Ward`/`User` tables) to check against — no
    database-level FK-resolution claim is made anywhere.
  - The design document's every workbook-derived claim now cites this
    SHA-256 and manifest path explicitly (§6).
- **PR99-H2 — resolved: stale governance text corrected.** §50 of the
  design document previously stated this update "records H2R/H4R/H5/M1...
  resolves no Owner Decision" — true when written for those specific
  fix rounds, but left standing as current-normative text after the
  Source Evidence Update resolved OD-PR21-0's topology component,
  creating a direct contradiction. Corrected to state current PR #99
  truth precisely: this update records evidence bound to the SHA-256
  above, resolves the **topology component only** of OD-PR21-0, leaves
  the field-mapping/event-identity/pairing components (and OD-PR21-1
  through OD-PR21-6 in full) open, and does not start implementation.
  Historical fix-round prose is preserved where it describes what that
  specific round actually did at the time.
- **Non-blocking cleanup A:** "of 5,677 distinct Issue order references,
  5,676 resolve" corrected to "all but one resolve" — the measured count
  itself (5,677 distinct, 1 orphan) was not changed, only the prose.
- **Non-blocking cleanup B:** removed stale "remain provisional until
  topology is resolved" gate language for PR21B/PR21C in §46, now that
  topology is resolved — replaced with the real remaining blockers
  (SDC clarification, stable event identity, Issue↔Receive pairing,
  OD-PR21-3/4/5), stated explicitly so topology is never cited as a
  remaining blocker again.
- **OD-PR21-0 wording, made precise:** now stated everywhere as
  **"PARTIALLY RESOLVED: topology resolved; source-schema/event-
  identity/pairing components remain open"** rather than a bare
  "topology component RESOLVED" framing that risked being read as
  fuller resolution than warranted.
- **Foundation status:** unchanged — PR21-Foundation's approved
  architecture is not touched by this round; it remains source-
  independent generic internal plumbing, not started, and topology
  resolving does not make source-dependent PR21A ready.
- **What this fix round does not do:** it does not resolve OD-PR21-1
  through OD-PR21-6, or OD-PR21-0's non-topology components; it does not
  begin PR21-Foundation or any other implementation slice; it does not
  modify `backend/**`, `frontend/**`, `alembic/**`, `tests/**`, or
  `.github/**`; it does not commit the raw workbook; it does not touch
  GitHub PR #97's P2 follow-up or PR #98's P2-A/P2-B follow-ups, and
  does not rewrite any prior dated `DECISION_LOG.md` entry's own
  historical record.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7, same
  governance-update scope as the design entries above (this entry, the
  revised design document, and the new evidence-manifest files only).
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — section count unchanged at 52) and
  `docs/evidence/pr21/equipment-pool-workbook-manifest.{json,md}` (new).
  This committed manifest is the reviewable evidence artifact — this
  entry does not itself claim independent review of the workbook has
  occurred.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  remains **not started**. GitHub PR #97's P2 follow-up and PR #98's
  P2-A/P2-B follow-ups remain open and untouched.

## 2026-08-17 — Roadmap PR21-Foundation merged: internal dry-run-plan provider + fail-closed retention hook (GitHub PR #100)

- **Decision/record:** PR21-Foundation — the source-independent internal
  plumbing approved by the PR21 design document (§29-§38, §46) —
  implemented, independently reviewed (two fix rounds, PR100-H1
  provider-neutral DTOs and PR100-H2 plan/cursor ownership), and merged.
  **Squash SHA:** `7b99e5866df4b71ffa1aa09d265baa2bc7033c33`, on
  `claude/medical-equipment-pool-0c7fz0`. **Baseline before this merge:**
  `c2e125df93f77271bfb0f40b5ac04a5a3935b8fb` (GitHub PR #99).
- **Scope actually implemented:** an internal `DryRunPlanProvider`
  registry (`backend/app/services/import_plan_provider.py`), generic
  over provider-owned plan/row/confirmation types (never a shared,
  lossy DTO); Equipment Master's compatibility-wrapper provider
  (`backend/app/services/import_plan_providers/equipment_master.py`),
  delegating to the existing, unmodified `import_dry_run_plan` CRUD; a
  fail-closed provider-redaction hook inside
  `app.crud.import_retention.redact_session` — a session that completed
  a dry-run must resolve a registered provider for its `dataset_type` or
  the whole redaction transaction rolls back, never silently treating a
  missing provider as "nothing to redact"; module-level provider
  registration wired into `app/main.py`.
- **PR20 compatibility verified, not assumed:** `GET .../dry-run-plan`
  and `POST .../dry-run-plan/{id}/confirm` still call
  `import_dry_run_plan_crud` directly — paths, `response_model`s, field
  names, status codes, and error codes are byte-for-byte unchanged; no
  PR21 public route, schema, or database migration was added.
- **What this PR did not do, stated explicitly:** it did not implement
  Legacy Receive/Issue import, any PR21 public API, any PR21 database
  schema, or resolve any PR21 Owner Decision (OD-PR21-0 through
  OD-PR21-6 were untouched by this merge — see the entry below for
  their actual resolution).
- **Evidence:** full PostgreSQL backend suite (260 passed) and full
  non-PostgreSQL backend suite (1157 passed) green on the exact merged
  head; Alembic single head unchanged; frontend build unaffected (no
  frontend files touched); 6/6 GitHub Actions checks green on the
  reviewed head `2cf08ed9b8068cbcc58e00b1c6c75ab9e25ed12d`; tree-identity
  independently verified between that reviewed head and the real squash
  commit (`git diff` — zero lines).
- **Status:** Runtime code merged. PR21A through PR21F remain blocked on
  the Owner Decisions recorded in the entry below — PR21-Foundation
  completing does not itself unblock any source-dependent slice.

## 2026-08-17 — Roadmap PR21 Owner Decision Closure Round 1: OD-PR21-1/2/3/4/6 resolved, OD-PR21-5 partially resolved, OD-PR21-0's identity/pairing sub-components explicitly left open — still not implemented

- **Decision/record:** The Repository Owner reviewed this round's
  recommended policies (conservative defaults: block unmatched
  Issue/Receive; preserve raw BME text with optional later mapping;
  Administrator-owned explicit Ward alias mapping; never permanently
  import notes without a future privacy review; historical import must
  never affect live Equipment/`OPEN`-transaction state) and explicitly
  accepted them, with one explicit exception: the Owner declined to let
  this session decide whether `ลำดับ` (the Issue/Receive line-item row
  key) is AppSheet's genuinely re-export-stable identifier — that
  specific sub-question is recorded as still open, on purpose, per the
  Owner's own instruction. This entry records that acceptance and its
  precise scope. **No backend, frontend, migration, or test file was
  modified.** PR21 implementation (PR21A–F) remains **not started**.
- **OD-PR21-1 — RESOLVED.** Unmatched historical ISSUE row: `ERROR`-
  severity, whole-session `validation_failed`, no `DryRunPlan` created,
  no synthetic pairing ever fabricated (design doc §16). Direct
  consequence, newly stated: PR21 V1 can never import a historical
  `OPEN` `BorrowTransaction`, eliminating the `idx_tx_one_active_borrow`
  collision risk §44 previously flagged as unresolved.
- **OD-PR21-2 — RESOLVED.** Unmatched historical RECEIVE row: identical
  treatment and Owner acceptance (§17).
- **OD-PR21-3 — RESOLVED.** Legacy BME-name policy: preserve exact
  legacy text permanently as provenance; never auto-create `User`
  accounts; never auto-map by display-name similarity; an optional
  mapping to a current `User` is nullable, explicit, and
  Administrator-driven, added later; import never blocks on that
  mapping existing; the import actor and the historical BME actor
  remain structurally distinct (§13).
- **OD-PR21-4 — RESOLVED.** Ward alias-mapping table ownership:
  Administrator-owned; every mapping explicit, auditable, and persisted;
  exact canonical-string match auto-resolves; a known alias resolves via
  the explicit mapping table; unknown/ambiguous is a validation `ERROR`,
  never a silently-created `Ward` and never a fuzzy match; raw legacy
  text always preserved (§14).
- **OD-PR21-5 — PARTIALLY RESOLVED.** Historical `transaction_no`
  policy: the **direction** is resolved — never a contemporary-looking,
  live-format number; the legacy order reference is preserved separately
  regardless; the row's own UUID primary key suffices for database
  identity; `transaction_no` itself is populated only from a clearly
  segregated LEGACY namespace. The **exact namespace/prefix format**
  remains open — no such format-level approval was requested or given
  this round — and is deferred specifically to PR21D (execution), not
  PR21A (schema/provenance foundation), since `BorrowTransaction` writes
  do not occur until PR21D (§20).
- **OD-PR21-6 — RESOLVED.** Patient/clinical free-text (`หมายเหตุ`)
  handling: never imported into permanent `borrow_transactions.notes`
  by default; raw content survives only inside the temporary source
  artifact under PR19's existing 180-day redact-in-place retention;
  the field's actual content remains unreviewed for patient-identifying
  data — this resolution is a policy adopted *because* the content is
  unreviewed, not a claim that review found it safe; any future decision
  to import notes content requires its own explicit, separately-scoped
  privacy review (§42).
- **OD-PR21-0 — further narrowed, NOT fully resolved; two
  sub-components explicitly left open by design this round:**
  - **Field-level contract (canonical sheets) — RESOLVED this round.**
    Every real column on the four canonical sheets is now classified as
    imported business fact / provenance-only / validation-only /
    ignored / privacy-blocked (design doc §10.1). The
    `ข้อมูลการส่ง SDC`/`ข้อมูลการรับ SDC` sheet ambiguity remains
    separately open (§6.1) and is not covered by this classification.
  - **Stable event identity — deliberately left OPEN.** Per the Owner's
    own explicit instruction, this session does not decide whether
    `ลำดับ` is AppSheet's genuinely immutable, re-export-durable row key
    — uniqueness within one workbook snapshot (verified: 19,871/19,871
    Issue, 19,750/19,750 Receive non-null values, zero duplicate
    occurrences — matches the committed evidence manifest exactly) is
    evidence of uniqueness, not durability. An explicit interim
    evidentiary policy is adopted instead (design doc §24.1): `ลำดับ`
    may not be approved as a database-enforced durable identity until
    the Owner either confirms AppSheet's row-ID behavior across a
    re-export, or two exports taken at different times are directly
    compared and shown to retain the same values for the same events.
    This is a decision about the evidentiary bar, not a resolution of
    the underlying factual question.
  - **Issue↔Receive pairing — deliberately left OPEN, an architecture
    fork made explicit.** §11's confirmed negative finding (no explicit
    linking field exists between an Issue and its eventual Receive) is
    unchanged. This round additionally surfaces, without resolving, a
    previously-implicit choice (design doc §11.1): either the Owner
    approves a specific deterministic (non-fuzzy, non-"nearest-
    timestamp") pairing rule if one can still be identified, or the
    Owner approves adopting event-first staging — importing each
    historical source row as an independent event/provenance record
    first, with actual paired-`BorrowTransaction` construction deferred
    to a later, separately-scoped reconciliation step. The second option
    is an **architecture change** from the design's current
    recommendation and requires its own explicit sign-off; it is not
    adopted by this entry.
- **Readiness reassessment (design doc §53):** PR21A/B/C/D/E/F all
  remain blocked. PR21A's blocking remainder is narrowed to OD-PR21-0's
  stable-event-identity sub-component alone (OD-PR21-3/4, previously
  also blocking, are now resolved). PR21B's blocking remainder is the
  SDC-sheet ambiguity, the identifier case matrix, the frozen error-code
  list, and stable event identity. PR21C's blocking remainder is the
  SDC-sheet ambiguity and the pairing architecture fork (OD-PR21-1/2,
  previously also blocking, are now resolved). PR21D additionally
  depends on OD-PR21-5's remaining exact-format sub-decision.
  PR21-Foundation remains complete and unaffected (see the entry above).
- **What this round does not do:** it does not implement PR21A/B/C/D/E;
  it adds no migration; it does not modify `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or `.github/**`; it does not decide
  `ลำดับ`'s re-export durability or select an Issue↔Receive pairing
  rule — both are explicitly left to the Owner; it does not touch
  GitHub PR #97's P2 follow-up or PR #98's P2-A/P2-B follow-ups, which
  remain accepted/non-blocking/unresolved in their existing recorded
  wording; it does not rewrite any prior dated `DECISION_LOG.md`
  entry's own historical record.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7, same
  governance-update scope as every prior PR21 design entry — this
  entry and the revised design document only.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — new §10.1, §11.1, §24.1, §53; §7, §12, §13, §14, §16, §17,
  §20, §42, §45, §46, §47, §50, §51, §52 updated in place; section count
  now 53). `docs/evidence/pr21/equipment-pool-workbook-manifest.{json,md}`
  unchanged, still bound to SHA-256
  `8657cfc6c23036c64ea601dcc64c2b2e9d4fc5b51321534098d7a9ff1d84b00c`.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  (PR21A–F) remains **not started**. GitHub PR #97's P2 follow-up and
  PR #98's P2-A/P2-B follow-ups remain open and untouched.

## 2026-08-17 — Roadmap PR21 Owner Decision Closure Round 1 merged: wording-fix round included (GitHub PR #101)

- **Decision/record:** The entry above (Owner Decision Closure Round 1)
  and a subsequent targeted wording-fix round — locating and correcting
  two stale current-state statements in the design document left over
  from an earlier draft pass, without opening or closing any new Owner
  Decision — were reviewed and merged as GitHub PR #101. **Squash SHA:**
  `e22139346c7bdff1edf841022dd4b7dbebbb3573`, on
  `claude/medical-equipment-pool-0c7fz0`. **Baseline before this merge:**
  `7b99e5866df4b71ffa1aa09d265baa2bc7033c33` (GitHub PR #100,
  PR21-Foundation).
- **Scope actually merged:** the design-document edits described in the
  entry directly above this one (OD-PR21-1/2/3/4/6 resolved, OD-PR21-5
  partially resolved, OD-PR21-0's identity/pairing sub-components left
  explicitly open), plus a follow-up wording-fix pass correcting stale
  current-state phrasing so the document's own prose matched the
  decision state it already recorded — no additional Owner Decision was
  opened or closed by the wording-fix pass itself. **No backend,
  frontend, migration, or test file was included in this merge.**
- **What this PR did not do, stated explicitly:** it did not implement
  PR21A/B/C/D/E/F; it added no database migration; it did not resolve
  OD-PR21-0's stable-event-identity or Issue↔Receive-pairing
  sub-components — those remained explicitly open at this PR's merge,
  per the Owner's own instruction recorded in the entry above (their
  resolution is recorded separately, in the entry below, from Owner
  Decision Closure Round 2).
- **Evidence:** 6/6 GitHub Actions checks green on the reviewed head
  `68a113989ea65210d916a2864f2d307b2d7a4997`, no drift between that head
  and the merged squash commit's tree, and no blocking review comments
  outstanding at merge time; tree-identity independently verified
  between the reviewed head and the real squash commit (`git diff` —
  zero lines).
- **Status:** Documentation merged. PR21A through PR21F remain blocked
  at this point on OD-PR21-0's identity/pairing sub-components — see
  the entry below for their resolution (Owner Decision Closure Round 2).

## 2026-08-17 — Roadmap PR21 Owner Decision Closure Round 2: event-first architecture adopted, OD-PR21-0's identity and pairing sub-components RESOLVED — still not implemented

- **Decision/record:** The Repository Owner directed this session to
  close the two sub-components of OD-PR21-0 explicitly left open by
  Round 1 — stable historical event identity, and Issue↔Receive
  pairing — and to determine whether direct `BorrowTransaction`
  representation of unpaired legacy rows is semantically safe. This
  entry records the resulting architecture adoption and both
  resolutions. **No backend, frontend, migration, or test file was
  modified.** PR21 implementation (PR21A–F) remains **not started**.
- **`BorrowTransaction` compatibility finding (§12, revised):** direct
  representation of unpaired legacy rows as `BorrowTransaction` is not
  merely unsafe policy but **structurally impossible** for an unpaired
  historical RECEIVE event — `borrowed_at` is `NOT NULL` and no
  evidentiary value exists to populate it with when no matching ISSUE
  is known. An unpaired ISSUE event similarly cannot be given a
  provable `OPEN`/`CLOSED` `status`, and would collide with
  `idx_tx_one_active_borrow`'s live-uniqueness invariant if forced into
  `OPEN`. This finding is the direct justification for adopting a
  genuinely separate historical model rather than reusing
  `BorrowTransaction` for legacy rows.
- **Architecture adopted — event-first (§11's fork (ii), closing §11.1's
  previously-open fork; new §11.2):** legacy Issue and Receive source
  rows import as independent, immutable `LegacyEquipmentEvent` rows
  (`event_type` = `ISSUE`|`RECEIVE`, new §8.1), each carrying its own
  provenance. Pairing an Issue event to its eventual Receive event is
  **not required at import time** and is never attempted using any
  heuristic — nearest-timestamp, same-day, closest date/time, BCM
  alone, Ward alone, BME alone, order-number sequence, row-number
  proximity, heuristic scoring, or fuzzy matching are all explicitly
  named and forbidden. A pairing/link may be recorded later only where
  deterministic source evidence proves it, or through an explicit,
  separately-scoped, Owner-authorized reconciliation step — owned by
  PR22 or later, never by this or any PR21 slice. **OD-PR21-0's
  Issue↔Receive-pairing sub-component is RESOLVED** on these terms
  (§45).
- **Stable event identity — RESOLVED FOR PR21 V1 (frozen migration
  snapshot; §24.2), superseding §24.1's interim evidentiary bar for
  V1's own purposes without claiming that bar's underlying question was
  actually answered. Corrected in the PR #102 fix round** (independent
  review found the identity tuple below, as first drafted, omitted the
  scope that makes it safe — see the correction note at the end of this
  bullet):
  > Stable event identity for PR21 V1 is resolved by scoping the
  > migration to one immutable `LegacyMigrationAuthority` (a design
  > concept, not a table implemented by this round), bound to the
  > Owner-approved workbook snapshot's checksum (SHA-256
  > `8657cfc6c23036c64ea601dcc64c2b2e9d4fc5b51321534098d7a9ff1d84b00c`,
  > §6). Within that one authority, `(migration_authority_id,
  > dataset_type, source row key ลำดับ)` identifies an event. `ลำดับ` is
  > not, on its own, claimed unique or durable outside its owning
  > authority — cross-export durability of the source row key remains
  > unproven and is outside automatic PR21 V1 replay semantics.

  This is deliberately **not** the claim that `ลำดับ` is a proven,
  globally stable AppSheet key across arbitrary future exports — that
  claim remains unsupported and is not made. Two identity levels are
  kept strictly separate: Level 1, `(import_source_id, sheet_name,
  source_row_number)`, artifact-scoped and not durable across a
  re-upload; Level 2, `(migration_authority_id, dataset_type,
  legacy_source_row_key)`, database-enforced and scoped to the one
  Owner-approved migration authority only. `LegacyMigrationAuthority`
  is distinct from `ImportSource`: the former is the governance
  identity of one approved historical migration source (immutably bound
  to its approved checksum), the latter is a technical upload-artifact
  identity that a same-file retry creates fresh each time — substituting
  `ImportSource.id` for the authority would break same-file-retry
  idempotency. **OD-PR21-0's stable-event-identity sub-component is
  RESOLVED FOR PR21 V1** on these narrow terms (§45); the fix-round
  correction (adding `migration_authority_id` to the tuple) does not
  reopen that resolution — it corrects a gap in the tuple's first draft,
  where `(dataset_type, legacy_source_row_key)` alone said nothing about
  which approved snapshot it was scoped to and could be misread as a
  general-durability claim this document has never supported.
- **Corrected-export policy (fail-closed, §24.2):** after V1's migration
  executes under its approved `LegacyMigrationAuthority`, a workbook
  with a **different** SHA-256 is never automatically attached to that
  same authority; any correction requires an explicit
  correction/reconciliation workflow that mints a new or explicitly
  superseding migration authority (PR22-or-later); original imported
  provenance and events are never silently overwritten.
- **Same-file replay policy (idempotency, §24.2):** re-running the
  migration against the identical (same-checksum) workbook under the
  **same** `migration_authority_id` must be safe and must never create
  duplicate `LegacyEquipmentEvent` rows. Database uniqueness is expected
  to be scoped to `(migration_authority_id, dataset_type,
  legacy_source_row_key)` **without** including the source checksum or
  `ImportSource.id` directly, so a workbook that cannot be attached to
  the existing authority is rejected at the authority-assignment step
  rather than ever reaching this constraint as a same-authority "new"
  event under a different checksum.
- **Blank-`ลำดับ` row policy (§24.2):** a data-bearing source row
  missing its required `ลำดับ` key is an `ERROR`-severity finding
  (whole-session `validation_failed`); no identity is ever synthesized
  for it. A pure blank/formatting row with no business data is ignored
  structurally and never reaches the identity requirement.
- **OD-PR21-1/OD-PR21-2 — AMENDED, not reversed (§16.1/§17.1):** the
  Owner-accepted underlying principle from Round 1 (never fabricate a
  live-meaningful `OPEN` transaction from unresolved history) is
  unchanged and preserved verbatim in place. The specific "unmatched
  ISSUE/RECEIVE = whole-session `ERROR`" enforcement mechanism is
  withdrawn as inapplicable under the now-adopted event-first
  architecture: an Issue or Receive event with no identifiable
  counterpart now imports successfully as its own independent
  historical fact. Every other row-level validity condition (§15)
  continues to apply unchanged.
- **OD-PR21-5 — RESOLVED for PR21 V1's actual scope (§20.1),** narrowing
  Round 1's PARTIALLY RESOLVED status: `LegacyEquipmentEvent` has no
  `transaction_no` column at all, since V1 never writes
  `BorrowTransaction` rows. The exact LEGACY-namespace format question
  Round 1 left open is therefore moot for V1 — it only resurfaces if a
  future PR22-or-later reconciliation step ever materializes a real
  `BorrowTransaction` for a confirmed pair, which is out of this
  decision's scope.
- **Equipment/live-safety invariants reaffirmed, not merely mitigated
  (§44):** no `Equipment.status`/Ward/location/version mutation, no
  live dispatch/receipt, no `OPEN` `BorrowTransaction` ever created from
  history, no interference with `idx_tx_one_active_borrow`, no
  fabricated `User` rows. The historical-`OPEN`-import risk §44
  previously flagged is now RESOLVED (not merely mitigated), since
  event-first staging makes writing an `OPEN` `BorrowTransaction` from
  legacy data structurally impossible, not merely policy-forbidden.
- **Unified Transaction History read-model behavior documented, not
  designed (§27.1):** live `BorrowTransaction` rows and historical
  `LegacyEquipmentEvent` rows are intended to be merged only at read
  time into a single history view; `LegacyEquipmentEvent` rows are never
  written into `borrow_transactions`. No frontend design is included in
  this round.
- **OD-PR21-3/4/6 unaffected by this round** — Round 1's resolutions
  stand unchanged (now attached to `LegacyEquipmentEvent` provenance
  rather than `BorrowTransaction`, with no change to the policies
  themselves).
- **Net effect (§45):** OD-PR21-0's stable-event-identity and
  Issue↔Receive-pairing sub-components — the two the Owner explicitly
  instructed Round 1 not to guess at — are now RESOLVED, on the precise
  narrow terms stated above. OD-PR21-5 moves from PARTIALLY RESOLVED to
  RESOLVED for V1's actual scope. OD-PR21-1/2 remain RESOLVED, with a
  recorded, non-silent amendment. OD-PR21-3/4/6 are unaffected.
  **OD-PR21-0's field-level-contract sub-component (the
  `ข้อมูลการส่ง SDC`/`ข้อมูลการรับ SDC` sheet ambiguity, §6.1) remains
  the only open item across all seven decisions.**
- **Readiness reassessment (design doc §54, superseding §53's own
  reassessment which is preserved unchanged as historical record).
  Corrected in the PR #102 fix round:** the first draft of this
  reassessment declared PR21B/PR21C unconditionally "READY TO START for
  the four confirmed canonical sheets" in the same breath as leaving
  OD-PR21-0's SDC field-level-contract sub-component open — independent
  review flagged this as an internal contradiction (a declared blocker
  cannot coexist with an unconditional "ready" claim on the item it
  blocks). Corrected reading: PR21A (renamed Historical Event Schema /
  Provenance Foundation) is **READY TO START once this Design PR
  merges** — its schema does not depend on SDC — not yet implemented, a
  separate baseline-gated implementation task is required, and it must
  not include Issue/Receive parser field contracts or any SDC-specific
  field. PR21B/PR21C's **full scope is NOT FULLY READY** — the
  still-open SDC-sheet ambiguity (§6.1) is a genuine open Owner
  Decision, not a mere completeness caveat. An explicitly **bounded,
  canonical-sheet-only sub-slice** of each may start once PR21A's schema
  exists, but that is a narrower commitment than "PR21B/C are ready";
  full acceptance still requires the Owner to close the SDC question.
  PR21D (renamed Persisted Dry-run + Historical Event Execution) remains
  blocked, transitively on PR21A–C actually being implemented. PR21E/
  PR21F remain blocked, unchanged. PR21-Foundation (GitHub PR #100)
  remains complete and unaffected.
- **What this round does not do:** it does not implement
  PR21A/B/C/D/E/F; it adds no migration; it does not modify
  `backend/**`, `frontend/**`, `alembic/**`, `tests/**`, `.github/**`,
  or `Docker/**`; it does not merge without independent review; it does
  not start PR21A; it does not modify `docs/ROADMAP.md`/
  `docs/ROADMAP_STATUS.md` (still design/decision closure, not an
  implementation milestone); it does not touch GitHub PR #97's P2
  follow-up or PR #98's P2-A/P2-B follow-ups, which remain
  accepted/non-blocking/unresolved in their existing recorded wording;
  it does not rewrite any prior dated `DECISION_LOG.md` entry's own
  historical record, and it preserves — rather than silently replaces —
  every design-document section it amends (original text kept in place,
  amendment added as a new, explicitly labeled subsection immediately
  after).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7, same
  governance-update scope as every prior PR21 design entry — this entry
  and the revised design document only.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (revised — new §8.1, §11.2, §16.1, §17.1, §20.1, §24.2, §27.1, §54;
  §12, §15, §43, §44, §45, §46, §47, §52, §53 updated in place; 8
  pre-existing dangling "§54" cross-references from Round 1 corrected to
  "§53" before this round's genuinely new §54 was added; section count
  now 54). **PR #102 fix round (same PR, prior to merge; recorded here
  rather than as a separate entry per the fix round's own instruction):**
  §24.2, §8.1, §43, §45, §46, §47, §52, §54, and the header/status banner
  further revised in place to introduce the `LegacyMigrationAuthority`
  design concept and correct the identity tuple and PR21A/B/C readiness
  wording described above; section count unchanged at 54; no new
  section added; no prior dated entry rewritten.
  `docs/evidence/pr21/equipment-pool-workbook-manifest.{json,md}`
  unchanged, still bound to SHA-256
  `8657cfc6c23036c64ea601dcc64c2b2e9d4fc5b51321534098d7a9ff1d84b00c`.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR21 implementation
  (PR21A–F) remains **not started**. GitHub PR #97's P2 follow-up and
  PR #98's P2-A/P2-B follow-ups remain open and untouched.

## 2026-08-20 — Roadmap PR21 Owner Decision Closure Round 3: SDC V1 scope RESOLVED (EXCLUDED), combined adapter authorized, PR21-specific upload admission authorized — still not implemented

- **Context since the entry above.** Between that entry (2026-08-17, PR21
  design-only) and this one, real implementation shipped and merged:
  **PR21-Foundation** (GitHub PR #100, squash `7b99e5866df4b71ffa1aa09d265baa2bc7033c33`),
  **PR21A — Historical Event Schema / Provenance Foundation** (GitHub PR
  #103, squash `28f0f5eabb64cf4b27294fd3df251e90b167de0a`), **PR21B —
  Canonical Issue Parser + Validation**, the bounded canonical-sheet-only
  sub-slice (GitHub PR #104, squash `a8ae9fbfc571f74bad2100abf8f90bbd22a68e74`),
  and **PR21C — Canonical Receive Parser + Validation**, the bounded
  canonical-sheet-only sub-slice (GitHub PR #105, squash
  `651a3877c17d53c0163e34d9008ca744ac7f76ef`). This entry is the first
  Owner Decision Closure round in `docs/DECISION_LOG.md` to run after that
  implementation exists — no separate DECISION_LOG entry was recorded for
  PR21A/B/C individually; their own PR descriptions (GitHub PR #103, #104,
  #105) are the review-chronology record for each.
- **Decision — OD-PR21-0's field-level-contract sub-component (the SDC
  ambiguity) is RESOLVED: EXCLUDED FOR PR21 V1.** `ข้อมูลการส่ง SDC`/
  `ข้อมูลการรับ SDC` are excluded from PR21 V1's authoritative transaction
  history source by explicit Owner selection of the four already-confirmed
  canonical sheets (`Orders ยืมเครื่อง` + `ข้อมูลส่งเครื่องมือ` for Issue,
  `Orders คืนเครื่อง` + `ข้อมูลรับเครื่องมือ` for Receive) as the sole PR21
  V1 source contract. **This is explicitly not a claim that SDC has been
  proven row-level-equivalent to the canonical sheets** — the underlying
  evidence (non-blank/distinct counts match; large trailing blank-row
  blocks explain the raw total-row divergence; no row-by-row diff was
  performed) is unchanged from the prior round and remains stated with
  that precision. The exact governing wording is recorded in
  `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md` §6.5 and is
  not restated here. **All seven Owner Decisions (OD-PR21-0 through
  OD-PR21-6) are now RESOLVED** — no PR21 V1 Owner Decision remains open.
- **SDC future policy, recorded:** SDC may be reconsidered in PR22-or-later
  only through an explicit Owner Decision supported by new evidence (a real
  row-by-row diff, not aggregate counts); any future SDC import must
  preserve separate provenance, use an explicit, separately-versioned
  `LegacyMigrationAuthority`, never silently merge with PR21 V1 events, and
  never infer equivalence to an existing event by BCM/timestamp heuristics
  (design doc §6.5).
- **Decision — combined canonical adapter AUTHORIZED, not implemented.**
  With SDC excluded, implementation is authorized to compose the merged
  PR21B (`issue.py`) and PR21C (`receive.py`) parsers into the production
  `ImportAdapter` for `legacy_transaction_history`, under a mandatory
  atomicity rule: one workbook → one `ImportSession` → one `ImportSource`
  → all four canonical sheets → one aggregate all-or-nothing validation
  decision (any error in either side's validation → whole-session
  `validation_failed` → no `LegacyHistoryDryRunPlan` admitted; an
  Issue-only or Receive-only plan is explicitly forbidden). This
  authorization does **not** extend to Issue↔Receive pairing (still
  PR22-or-later's sole responsibility, per the already-adopted event-first
  architecture, unchanged) or to `LegacyEquipmentEvent` execution (still a
  separately gated slice, below).
- **Decision — PR21-specific upload admission policy AUTHORIZED, not
  implemented.** The approved workbook is 20,690,045 bytes (~19.7 MiB); the
  generic `import_service.MAX_UPLOAD_BYTES` is 10 MiB — a genuine
  production-wiring blocker for the combined adapter, unrelated to SDC,
  already flagged as an unresolved follow-up in both PR21B's and PR21C's
  own merged PR descriptions. Authorized policy: a PR21-specific bounded
  allowance (`PR21_MAX_UPLOAD_BYTES = 32 MiB`, or an equivalent
  dataset-specific mechanism at implementation time), leaving the generic
  10 MiB limit unchanged — the identical architectural principle already
  applied to `PR21_MAX_WORKSHEET_COUNT = 32` (PR21B fix round, GitHub PR
  #104) rather than raising the generic worksheet-count cap. All existing
  security bounds (zip archive bounds, decompression limits, macro-OOXML/
  macro-part rejection, worksheet-count cap, checksum/authority gate)
  remain required unconditionally — the checksum never exempts an artifact
  from structural security validation.
- **Next implementation slice authorized, PR21D split for reviewability:**
  **PR21D1 — Combined Canonical Adapter + Source Admission** (upload
  allowance, adapter composition/registration, aggregate all-or-nothing
  validation, `ImportSession` pipeline integration, `LegacyHistoryDryRunPlan`
  persistence per already-approved architecture) is AUTHORIZED, NOT YET
  IMPLEMENTED. **PR21D2 — Historical Event Execution** (`LegacyEquipmentEvent`
  INSERTs from an admitted plan; never `BorrowTransaction` replay, live
  dispatch/receipt, or `Equipment.status` mutation) remains STILL BLOCKED
  on PR21D1's implementation, independent review, and merge. PR21E/PR21F
  remain downstream, blocked, unaffected beyond this split.
- **What this round does not do:** it does not implement PR21D1 or PR21D2;
  it does not register `legacy_transaction_history` as a production
  `ImportAdapter`; it does not add or wire `PR21_MAX_UPLOAD_BYTES` or any
  equivalent constant; it does not modify `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or any CI workflow file; it does not add a
  migration; it does not merge without independent review; it does not
  perform the full PR21F Governance Sync (a separate, later task once
  PR21D1/D2 also merge); it does not touch GitHub PR #97's P2 follow-up or
  PR #98's P2-A/P2-B follow-ups, which remain accepted/non-blocking/
  unresolved in their existing recorded wording; it does not rewrite any
  prior dated `DECISION_LOG.md` entry's own historical record — the SDC
  question's chronology (OPEN → NARROWED → Owner scope decision → RESOLVED/
  EXCLUDED FOR V1) is preserved, not retold as though it had never been
  open.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7, same
  governance-update scope as every prior PR21 design entry.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  §6.5 (new), §45, §46, §47 (updated in place, original analysis text
  preserved, current-state status notes added), §55 (new — full Round 3
  authorization record); banner/status header revised in place. Baseline
  updated to `651a3877c17d53c0163e34d9008ca744ac7f76ef` (GitHub PR #105).
  `docs/evidence/pr21/equipment-pool-workbook-manifest.md` gained one
  closing note under "SDC sheets — narrowed, not resolved" pointing to this
  decision; its own measurements are unchanged and not re-run.
  `docs/evidence/pr21/equipment-pool-workbook-manifest.json` unchanged,
  still bound to SHA-256
  `8657cfc6c23036c64ea601dcc64c2b2e9d4fc5b51321534098d7a9ff1d84b00c`.
- **Status:** Documentation-only. No `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or CI workflow file was modified to produce
  this entry. No adapter registration, upload-limit implementation, parser
  change, or migration occurred. PR21D1/D2/E/F remain **not started**.
  GitHub PR #97's P2 follow-up and PR #98's P2-A/P2-B follow-ups remain
  open and untouched.

## 2026-08-21 — Roadmap PR21 complete: PR21D1–PR21F merged; Roadmap PR21 fully complete

- **Decision:** Roadmap PR21 (Legacy Receive and Issue History Import) is
  **fully complete.** The four remaining authorized-but-not-yet-implemented
  slices from Owner Decision Closure Round 3 (immediately above) have all
  merged, each independently reviewed with CI green on its own exact
  reviewed head, and this entry — Roadmap PR21's own governance-sync
  closure — is the fifth and final slice.
- **PR21D1 — Combined Canonical Adapter + Source Admission** (GitHub PR
  #107, squash SHA `50b9e77269b238d95fb34b28d0bc223a369951e2`). Composed
  the already-merged PR21B (`issue.py`) and PR21C (`receive.py`) canonical
  parsers into the production `legacy_transaction_history` `ImportAdapter`
  and registered it; added the authorized `PR21_MAX_UPLOAD_BYTES = 32 MiB`
  bounded upload allowance (the generic 10 MiB cap is unchanged for every
  other dataset); wired the mandatory all-or-nothing validation gate — one
  workbook → one `ImportSession` → one `ImportSource` → all four canonical
  sheets → one aggregate validation decision, so an Issue-only or
  Receive-only `LegacyHistoryDryRunPlan` is structurally unreachable. Still
  no Issue↔Receive pairing (unchanged PR22-or-later responsibility, §55.4
  of the design document), no SDC (§55.1, excluded), no Equipment mutation
  (§55.5, unchanged).
- **PR21D2 — Historical Event Execution** (GitHub PR #108, squash SHA
  `c4788de06bed9a13aa5ec981fb8e19c67bc5720b`). Executes the validated,
  immutable `LegacyEquipmentEvent` INSERTs (`event_type` = `ISSUE` |
  `RECEIVE` — event types, never `BorrowTransaction` rows, never Equipment
  lifecycle states) from an admitted, confirmed `LegacyHistoryDryRunPlan`.
  Never writes `BorrowTransaction`; never mutates `Equipment.status`,
  `Equipment.version`, current Ward/location, or any live dispatch/receipt
  state. Reuses PR19/PR20's existing lease/heartbeat/fencing/recovery/audit
  machinery unchanged, adding only the dataset-specific insert step;
  idempotent and scoped by `(migration_authority_id, event_type,
  legacy_source_row_key)` — the implemented form of OD-PR21-0's resolved
  identity tuple (design doc §24.2).
- **PR21E0 — Legacy Import Operator API Surface** (GitHub PR #109, squash
  SHA `78eeea7827c53443f34de9e516573c2ed7c59581`). Closed the two
  production-readiness gaps the design document itself had flagged as
  still-missing (§46, §47, prior entries above): (1) an Administrator-only
  `POST /legacy-migration-authorities` / `GET
  /legacy-migration-authorities?checksum=...` API — the sole production
  write path for `LegacyMigrationAuthority`, gated to the single allowed
  scope `pr21_legacy_transaction_history_v1`, idempotent on retry (200 for
  an existing exact-checksum row, 201 for a genuine first approval, 409 on
  a genuine scope conflict), with no automatic approval and no delete/
  revoke workflow added; and (2) a PR21-specific, statically typed `GET
  /import-sessions/{id}/legacy-history/dry-run-plan`, `GET
  .../dry-run-plan/{plan_id}/rows`, and `POST
  .../dry-run-plan/{plan_id}/confirm` route family — deliberately separate
  from PR20's own `.../dry-run-plan` routes, which this slice left
  byte/field/OpenAPI-unchanged (its own PR20-regression test suite
  confirms this).
- **PR21E — Legacy History Frontend Real Integration** (GitHub PR #110,
  squash SHA `d64d50d09cdf8ed7ddc1f5116b38805dfcbc7810`). Replaced the
  PR19B mock Receive/Issue History frontend workflow with a real, single
  combined `legacy_transaction_history` operator workflow against
  PR21D1/D2/E0: create session → upload workbook (backend-computed
  checksum only, never browser-computed, never operator-typed) → an
  explicit, never-auto-approved migration-authority approval step behind
  its own confirmation dialog → validate → dry-run → paginated ISSUE/
  RECEIVE row review (mobile-first, backend cursor pagination, never a
  full-dataset fetch) → confirm → execute, each mutating action gated by
  its own confirmation dialog. Session-detail routing now fetches the
  session's own real `dataset_type` once and dispatches on it, replacing
  the prior UUID-shape heuristic (`isBackendSessionId`) that would
  otherwise have silently routed every real PR21 session into the
  Equipment Master panel — a regression this slice's own tests explicitly
  guard against. `MockImportClient`, `legacyImportFixtures.ts`, the
  skeleton banner, and every mock-only type/mapper/invariant were removed
  entirely; no production PR21 path goes through mock data. Equipment
  Master's own 22 + 12 regression tests (`EquipmentMasterWorkflowPanel`,
  `equipmentMasterImportClient`) pass unchanged.
- **PR #110 finding-status correction (explicit, per Repository Owner
  instruction):** PR #110's Final Merge Gate recorded **zero review
  threads, zero comments, zero findings of any kind** — head
  `8c2b1dacac9996b7a4cab89ff70b6939471ef164`, CI green 6/6, reviewed head
  and the merged squash commit's tree verified byte-identical
  (`git diff`/tree-hash/sole-parent checks). This is a genuine **absence**
  of findings, not an accepted P2 — no prior entry, conversational
  statement, or later document in this repository should describe PR #110
  as having carried a P2 finding of any kind.
- **All Owner Decisions:** all seven PR21 V1 Owner Decisions (OD-PR21-0
  through OD-PR21-6) were already RESOLVED as of Owner Decision Closure
  Round 3 (immediately above); this closure entry resolves none, defers
  none, and introduces no new Owner Decision.
- **SDC status, unchanged:** still EXCLUDED FOR PR21 V1 (§55.1/§6.5 of the
  design document) — a source-authority decision, not a row-level-
  equivalence claim. May be reconsidered in PR22-or-later only through a
  new, evidence-backed Owner Decision, per the already-recorded future
  policy (Round 3, above).
- **Pairing status, unchanged:** Issue↔Receive pairing was never
  implemented by any PR21 slice and remains PR22-or-later's sole
  responsibility (event-first architecture, Owner Decision Closure Round
  2, unchanged by this entry).
- **Equipment live-state safety, unchanged:** no PR21 slice — PR21D2's
  execution included — ever mutates `Equipment.status`, `Equipment.
  version`, current Ward/location, or live dispatch/receipt state. This
  was true of every slice individually and remains true of the completed
  whole.
- **Historical accepted/non-blocking findings, preserved as-is:** GitHub
  PR #97's P2 follow-up and GitHub PR #98's P2-A/P2-B follow-ups remain
  **accepted / non-blocking / unresolved**, in their existing recorded
  wording — this entry does not touch, resolve, or restate a position on
  any of them; repository truth (their own PR review records) governs, not
  this entry's prose.
- **What this entry does not do:** it does not modify `backend/**`,
  `frontend/**`, `alembic/**`, `tests/**`, or any CI workflow file — this
  is the documentation-only PR21F Governance Sync itself
  (`docs/ENGINEERING_WORKFLOW.md` §14), synchronizing `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, this file, `knowledge/CHANGE_HISTORY.md`, the
  PR21 design document's own closure section, and
  `docs/audits/04-consolidated-implementation-plan.md` with the actual
  merged repository state; it does not begin PR22; it does not invent a
  new Owner Decision; it does not rewrite any prior dated entry in this
  file — every "not started"/"not yet implemented"/"blocked" statement
  above remains exactly as originally written, accurate as of its own
  date, now superseded by this entry for current-state purposes.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  the same governance-update scope as every prior PR21 entry, closing the
  Roadmap PR21 item per the same convention used for Roadmap PR18/PR19/
  PR20's own completion entries above.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  §56 (new — full Round 4/closure record); `docs/ROADMAP.md` (Current
  baseline updated to `d64d50d09cdf8ed7ddc1f5116b38805dfcbc7810`, PR21
  note added, Completed table and Approved forward sequence updated);
  `docs/ROADMAP_STATUS.md` (Current baseline updated, "Roadmap PR21
  complete" section added, PR21 row moved off the "Current and planned
  sequence" table); `knowledge/CHANGE_HISTORY.md` (closure entry added,
  reordered to the front of the file per its own newest-first convention
  — a prior entry, "Roadmap PR21 SDC scope decision," had been
  mis-appended at the file's oldest position by an earlier session; its
  content is unchanged, only its position corrected);
  `docs/audits/04-consolidated-implementation-plan.md` (PR21 current-state
  status synchronized, PR22 dependency note unchanged).
- **Status:** Documentation-only. No `backend/**`, `frontend/**`,
  `alembic/**`, `tests/**`, or CI workflow file was modified to produce
  this entry. **Roadmap PR21 (Legacy Receive and Issue History Import) is
  now fully complete.** The next planned Roadmap item is **PR22 — Legacy
  Data Validation and Reconciliation**, depending on PR20 and PR21, both
  now complete; PR22 is not started, designed, or scoped by this entry.

## 2026-08-21 — PR21F fix round: full-repository sweep evidence (P1 response), GitHub PR #111 description corrected

- **Decision:** None — this is a process/evidence entry, not a new
  decision. It responds to one independent-review [P1] finding on GitHub
  PR #111 (head `0c9758c2b7373f7c97c582fb7823bee9183184e7`): the entry
  immediately above's consistency sweep only inspected the 8 files this
  PR already touched, not every tracked file under `docs/**`/
  `knowledge/**`, so its completeness was asserted rather than evidenced.
- **What changed:** every tracked file under `docs/` and `knowledge/`
  (83 files) was swept for PR21/PR20/legacy-import terminology and
  staleness markers, each hit classified A (current-normative) / B
  (historical-dated, preserve) / C (historical-but-ambiguous, qualify) /
  D (stale-current, fix). See
  `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md` §56.7 for
  the full method and audit table. Result: zero Category C or D hits
  outside the 8 already-updated files — the wider sweep confirms the
  prior entry's content rather than changing it.
- **`docs/PROJECT_MEMORY.md` discrepancy resolved:** a SHA grep hit
  initially appeared to place the current baseline SHA in
  `docs/PROJECT_MEMORY.md` (distinct from `knowledge/PROJECT_MEMORY.md`,
  same name, different purpose — see that file's own header). Direct
  inspection confirmed this was a mis-attributed match against
  `knowledge/PROJECT_MEMORY.md` (identical line number, 95, in the file
  already correctly updated in the prior entry). `docs/PROJECT_MEMORY.md`
  itself is untouched: it is the dated chronological log ending at
  "Governance Pack v1.0," carries no baseline or PR21-related claim, and
  required no edit.
- **GitHub PR #111 description corrected:** its Evidence table claimed
  "Every match classified" for a sweep that had only covered 8 files —
  corrected to describe the actual (now 83-file) sweep and point to
  §56.7. Its Operations section stated "Known limitations: none
  identified," which was self-contradictory with the same description's
  own Scope section explicitly preserving GitHub PR #97's P2 and PR
  #98's P2-A/P2-B as accepted/non-blocking/unresolved — corrected to
  name that open governance-level status explicitly, while stating it is
  not a runtime blocker for this documentation-only PR.
- **What this entry does not do:** it does not modify `backend/**`,
  `frontend/**`, `alembic/**`, `tests/**`, or any CI workflow file; it
  does not rewrite the entry immediately above or any other prior dated
  entry; it does not resolve, reopen, or restate a position on GitHub PR
  #97's P2 or PR #98's P2-A/P2-B; it does not merge PR #111.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  §56.7; GitHub PR #111 description.
- **Status:** Documentation-only; no runtime behavior changed. PR #111
  remains Draft, unmerged, pending a fresh independent review of this
  exact new head.

## 2026-08-21 — PR21F fix round 2: stale PR20F "current baseline" self-references removed, GitHub PR #111 description corrected again

- **Decision:** None — another process/evidence entry, not a new
  decision. A second independent review of GitHub PR #111 (head
  `466d17369ff0d6bbec679ce2a29c54f9609a3955`) returned a further blocking
  [P1] finding: the entry immediately above's sweep confirmed no
  *missing* file needed an update, but did not catch that round 1's own
  edit — moving the top-level "current baseline" pointer from
  `2743af849702ef551927b9c362421df08c80b5d9` (PR20F) to
  `d64d50d09cdf8ed7ddc1f5116b38805dfcbc7810` (PR21E) — left several
  *nested* cross-reference labels inside `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, `docs/audits/04-consolidated-implementation-plan.md`,
  `knowledge/CHANGE_HISTORY.md`, and `knowledge/PROJECT_MEMORY.md` still
  naming `2743af8...`/PR20F as "the current baseline above/at the top of
  this section," plus one occurrence each in `docs/ROADMAP.md`'s
  Completed table and "PR20 note," and one in
  `docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md`'s own status header
  (that document calling PR20F's SHA the repository's current baseline,
  rather than PR20's own historical baseline).
- **What changed:** every occurrence of `2743af8...`/`2743af849702ef551927b9c362421df08c80b5d9`
  across `docs/**`/`knowledge/**` was individually re-read and classified
  HISTORICAL or STALE-CURRENT. Every STALE-CURRENT hit was fixed so the
  chain of supersession correctly ends at `d64d50d...` (PR21E); every
  HISTORICAL hit (including all four hits inside dated
  `docs/DECISION_LOG.md` entries above, and every "AUTHORIZED, NOT YET
  IMPLEMENTED"/"STILL BLOCKED" line inside this design document's own
  numbered, time-boxed Owner Decision Closure Round sections, §46-§55)
  was left untouched. `2743af8...` itself was never deleted from any
  file — it remains accurate historical provenance everywhere it
  appears; only unqualified "current" claims attached to it were fixed.
  See `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md` §56.8
  for the full method and per-occurrence audit table.
- **`docs/design/PR20_EQUIPMENT_MASTER_IMPORT_PLAN.md` and GitHub PR
  #97's P2:** the fix to that document's status header adds
  baseline-SHA context immediately before the sentence GitHub PR #97's
  accepted P2 concerns (precise wording of the PR20 design-edit-scope
  description) but does not edit that sentence itself. **P2 remains
  open, unresolved, exactly as before — this entry does not resolve or
  touch it.**
- **GitHub PR #111 description corrected again:** its Evidence table and
  Scope section are updated to describe this second sweep, its method,
  and its result, replacing the now-superseded round-1 wording that had
  (wrongly) implied the 8 already-touched files needed no further
  review.
- **What this entry does not do:** it does not modify `backend/**`,
  `frontend/**`, `alembic/**`, `tests/**`, or any CI workflow file; it
  does not rewrite this entry's own predecessor above, or any other
  prior dated entry; it does not resolve, reopen, or restate a position
  on GitHub PR #97's P2 or PR #98's P2-A/P2-B; it does not merge PR
  #111.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** `docs/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  §56.8; GitHub PR #111 description.
- **Status:** Documentation-only; no runtime behavior changed. PR #111
  remains Draft, unmerged, pending a fresh independent review of this
  exact new head.

## 2026-08-21 — Roadmap PR22 architecture design started (design only, no implementation)

- **Decision/record:** Architecture design work for Roadmap PR22 (Legacy
  Data Validation and Reconciliation) has started, branched from
  `e07a36aa8482b7b97368a6adb9cfcc81c93d0ee0` (GitHub PR #111's real
  squash-merge SHA — PR21F, Roadmap PR21's governance closure). New
  document: `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md` (36
  sections: workflow, semantics, finding taxonomy, pairing/duplicate/
  corrected-source policy, domain model, run/finding/sign-off lifecycle,
  authorization, concurrency, lock ordering, API, error contract,
  performance, audit, retention/privacy, frontend/reporting principles,
  implementation slices, and 6 minimized Owner Decisions).
- **Grounded in direct inspection of the merged runtime**, not
  conversational memory: `LegacyEquipmentEvent`/`LegacyMigrationAuthority`/
  `LegacyWardAlias` schema (`backend/app/models/legacy_history.py`,
  migration `0019_legacy_history_foundation.py`); the `ImportSession`/
  `ImportJob` CAS/lease/fencing/audit framework
  (`backend/app/models/import_session.py`, `backend/app/crud/import_job.py`,
  `backend/app/core/audit.py`); `Equipment.version`'s CAS pattern
  (`backend/app/crud/equipment.py`); the flat `DomainError` exception
  hierarchy and unified-stale-contract convention
  (`backend/app/core/exceptions.py`); the PR16-PR18 `ExportDocument`
  report/export architecture (`backend/app/schemas/report_export.py`,
  `backend/app/services/report_pdf_service.py`/`report_xlsx_service.py`);
  `Page[T]` cursor pagination (`backend/app/schemas/common.py`,
  `backend/app/utils/pagination.py`); the 3-role model
  (`backend/app/models/user.py`, `backend/app/api/v1/deps.py`); and
  `BorrowTransaction`/`Equipment`/`Ward` (`backend/app/models/transaction.py`,
  `equipment.py`, `master_data.py`). Full citations in the design
  document's own §4.
- **Status: DESIGN ONLY.** No `backend/**`, `frontend/**`, `alembic/**`,
  or `tests/**` file is created or modified. No implementation slice is
  authorized. **Roadmap PR22 remains not started** for implementation
  purposes — only its architecture design is in progress. Roadmap PR21
  remains fully complete, unaffected by this entry.
- **What this entry does not do:** it does not resolve any of the six
  Owner Decisions the design document records (OD-PR22-1 through
  OD-PR22-6); it does not begin PR23 or PR24; it does not redefine any
  PR21 schema, identity, or immutability guarantee (§4.9 of the design
  document quotes and preserves PR21's own binding constraints verbatim).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6 (Design
  PR Policy), following PR19A's/PR20's/PR21's own design-PR precedent —
  this entry and the new design document are the full governance-update
  scope for a design-only PR; the broader `docs/ROADMAP.md`/
  `docs/ROADMAP_STATUS.md`/`knowledge/*` sweep is intentionally deferred
  to the post-implementation governance sync, exactly as it was for
  PR19A, PR20, and PR21's own design PRs. Minimal "design in progress"
  notes were added to `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md` only.
- **Source:** `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md` (new
  document).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR22 implementation has
  **not** started.

## 2026-08-22 — Roadmap PR22 architecture design (PR22A) merged — design only, no implementation

- **Decision/record:** GitHub PR #112 (PR22A — Legacy Data Validation and
  Reconciliation Architecture) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `c924d8ba2c8c5d933ea36ea3d488e2550615df40`, sole parent
  `e07a36aa8482b7b97368a6adb9cfcc81c93d0ee0` (GitHub PR #111, PR21F).
  Independently verified before merge via the same Final Merge Gate
  procedure used for GitHub PR #111: exact reviewed feature-branch head
  `ac9842fbc8284700dcdcf67967ff9449bbf5fbda` recorded zero review
  threads, zero reviews, and zero comments, and CI green 6/6 on that
  exact head; after Draft→Ready, head and CI were re-verified unchanged
  before the squash merge was performed. Post-merge, the squash commit's
  tree (`53f40f9cd6ac17ab2b0523f1677448211f78957f`) was independently
  confirmed tree-identical to the reviewed feature-branch head, and the
  squash commit's sole parent was independently confirmed to be
  `e07a36a...`. `c924d8b...` is GitHub PR #112's own real squash-merge
  SHA and, until the post-PR22A governance synchronization below
  completes, the base new work branches from — **not** the repository's
  new authoritative baseline; see that entry for why.
- **What merged:** `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md`
  (36 sections), across three independent-review fix rounds folded into
  this one PR: (1) Owner Decision identifier numbering and ~50 stale
  internal `§N` cross-reference corrections; (2) new §9.J "Temporal
  coverage boundary (data cutoff)" and new OD-PR22-7, gating §9.D/§9.E/
  §13/§15/§17.2/§20/§34 dependent behavior on its resolution; (3) removal
  of a genuine ambiguity in §20's sign-off semantics — the design now
  states unambiguously that **all final reconciliation sign-off is
  blocked until OD-PR22-7 resolves**, with no separate interim/partial/
  provisional sign-off mode, an explicit 6-item sign-off preconditions
  list, and a two-state acceptance criterion.
- **Status: DESIGN MERGED, IMPLEMENTATION NOT STARTED.** The design
  document itself is now complete and merged into the base branch — this
  is a milestone for the *design*, not for Roadmap PR22 as a whole. No
  `backend/**`, `frontend/**`, `alembic/**`, or `tests/**` file was
  created or modified by this merge. No PR22 implementation slice
  (PR22B-G) is authorized. **All seven Owner Decisions (OD-PR22-1
  through OD-PR22-7) remain OPEN** — nothing in this entry or the merged
  design resolves any of them; each names and scopes a real open
  question and gates the behavior that depends on it, per the design
  document's own §36. Roadmap PR22 itself is not complete and is not
  claimed to be.
- **What this entry does not do:** it does not resolve OD-PR22-1 through
  OD-PR22-7; it does not authorize PR22B-G; it does not modify
  `backend/**`, `frontend/**`, `alembic/**`, `tests/**`, or any CI
  workflow file; it does not redefine any PR21 schema, identity, or
  immutability guarantee.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same design-PR-merge and Final Merge Gate precedent used
  for PR19A, PR20, and PR21's own design PRs and for GitHub PR #111.
  Minimal "design merged, implementation not started, Owner Decisions
  OPEN" updates were made to `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  and `knowledge/CONTEXT.md`. `c924d8b...` (GitHub PR #112's real squash
  SHA) is correctly described here as PR #112's own squash SHA and as
  the base the post-PR22A governance-synchronization PR (GitHub PR
  #113) branches from — it is **not** asserted to be the repository's
  new authoritative baseline. **GitHub PR #113 is that governance
  synchronization; after it merges, its own real squash-merge SHA
  becomes the authoritative baseline for subsequent PR22 work**, and
  `knowledge/CONTEXT.md`'s "Current baseline" section is updated to
  record that exact SHA at that time — not before, and not with
  `c924d8b...` in its place.
- **Source:** `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md`;
  GitHub PR #112 description and its three fix-round evidence tables.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry. PR22 implementation has
  **not** started.

## 2026-08-22 — GitHub PR #113 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #113 (the post-PR22A governance
  synchronization named by the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `c802d66c9d1e5395cd20591c451ebdc0cefbf7df`, sole parent
  `c924d8ba2c8c5d933ea36ea3d488e2550615df40` (GitHub PR #112, PR22A).
  Independently verified via the same Final Merge Gate procedure used
  for GitHub PR #111 and #112: exact reviewed feature-branch head
  `ec02ced43d649c8c813a458762f110b13eb5ab7d` recorded zero review
  threads, zero reviews, and zero comments, and CI green 6/6 on that
  exact head; after Draft→Ready, head and CI were re-verified unchanged
  before the squash merge was performed. Post-merge, the squash commit's
  tree (`2eee6af23ecf5091dbcb6b3f701db8d862758442`) was independently
  confirmed tree-identical to the reviewed feature-branch head, and the
  squash commit's sole parent was independently confirmed to be
  `c924d8b...`.
- **New authoritative baseline:** `c802d66...` is now the repository's
  single current authoritative baseline, recorded in `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, and `knowledge/CONTEXT.md`'s own "Current
  baseline" sections, superseding `d64d50d...` (PR21E) — itself already
  superseded once, by `e07a36a...` (PR21F), before this entry. This
  baseline advances even though PR #113 is documentation-only, matching
  this repository's squash-baseline discipline of tracking the exact
  commit landed on the base branch regardless of whether it touches
  runtime code. **Per corrected process guidance, this recording is
  made as part of the next governance PR to touch these files (the PR22
  Owner Decision Closure round below) rather than via a separate,
  self-referential baseline-adoption PR** — an earlier such PR (GitHub
  PR #114) was opened, found unnecessary, and closed without merging;
  see the entry below for detail.
- **Status:** Roadmap PR22's architecture design remains merged (GitHub
  PR #112, folded into this baseline); PR22 implementation is **not**
  started as of this entry.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR #111
  and #112.
- **Source:** GitHub PR #113 description and its fix-round-1 evidence
  table; GitHub PR #114 (closed without merge, see below).
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this entry.

## 2026-08-22 — GitHub PR #114 closed without merge (superseded baseline-adoption process)

- **Decision/record:** GitHub PR #114 (`docs/pr113-baseline-adopt`) was
  opened as a dedicated PR to record GitHub PR #113's squash SHA as the
  new authoritative baseline, following the same "record the new baseline
  in its own PR" pattern used after GitHub PR #112's own merge.
- **Why closed without merge:** the Repository Owner corrected this
  process: the real squash SHA produced by a Final Merge Gate becomes
  authoritative immediately upon that PR's merge — no additional,
  self-referential "baseline adoption" PR is required or should be
  created afterward. Future work branches directly from the verified
  squash SHA. GitHub PR #114 was accordingly closed without merging;
  its changes were not incorporated elsewhere, and the baseline-adoption
  facts it would have recorded are instead captured in the entry above
  and in this same round's governance updates.
- **Status:** Closed, unmerged. No runtime or documentation change from
  GitHub PR #114 landed anywhere.
- **Source:** GitHub PR #114 (closed) and its closing comment.

## 2026-08-22 — PR22 Owner Decision Closure: OD-PR22-1 through OD-PR22-7 RESOLVED / OWNER APPROVED

- **Decision/record:** The Repository Owner approved all seven PR22
  Owner Decisions recorded in `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md`
  §36 ("อนุมัติ OD-PR22-1 ถึง OD-PR22-7 ตาม Recommendation" — approving
  OD-PR22-1 through OD-PR22-7 per this design's own recommendation).
  Branched from the exact authoritative baseline `c802d66c9d1e5395cd20591c451ebdc0cefbf7df`
  (GitHub PR #113), independently re-verified as `origin/claude/medical-equipment-pool-0c7fz0`'s
  exact HEAD before branching.
- **What resolved (final approved answers, full detail in §36):**
  - **OD-PR22-1 (Pairing persistence model):** persisted reconciliation
    finding/artifact only (`PAIRING_CANDIDATE`), never a
    `LegacyEquipmentEvent` mutation or fabricated `BorrowTransaction`;
    deterministic rules only, human disposition required to confirm.
  - **OD-PR22-2 (Finding disposition vocabulary):** the proposed
    four-value set (`confirmed_valid`, `confirmed_duplicate`,
    `accepted_unresolved`, `requires_correction`) approved unchanged.
  - **OD-PR22-3 (Reopen/supersede after sign-off):** a signed run is
    never reopened; a new run is created and explicitly supersedes it,
    with full provenance.
  - **OD-PR22-4 (BME-name-to-User mapping):** display-only mapping
    approved via a new Administrator-managed alias table (mirroring
    `LegacyWardAlias`); raw historical text always preserved; never
    auto-creates a `User`.
  - **OD-PR22-5 (Disposition-setting authorization):** Administrator-only
    for V1, exactly as this design's own default; sign-off remains
    Administrator-only; no new role.
  - **OD-PR22-6 ("PR22 complete" / cutover threshold):** every finding
    dispositioned, `requires_correction` count zero, valid final
    sign-off against the exact immutable run/snapshot, approved rules,
    authorities, and temporal coverage; `accepted_unresolved` is a
    permitted terminal disposition.
  - **OD-PR22-7 (Temporal coverage/cutoff):** the two-boundary model
    adopted (`legacy_coverage_start`/`legacy_coverage_end`/
    `live_system_start`), sourced via an explicit Administrator/
    Owner-governed approval workflow bound to the migration authority —
    never from observed `MIN`/`MAX` event timestamps alone; post-cutoff
    activity resolved through the unified legacy/modern history
    projection (§15); corrected/re-exported authorities require their
    own explicitly approved coverage, never silently inherited.
- **What changed in the design document:** §36 rewritten so all seven
  decisions read RESOLVED / OWNER APPROVED with their final answers,
  retaining each decision's original framing as historical context.
  §1/header status updated from "design only, Owner Decisions pending"
  to "design merged, Owner Decisions resolved, implementation not
  started." §9.D, §9.E, §9.G, §9.J, §11, §13, §14, §15, §17.2, §18, §20,
  §21, §22, §25, §34, §35 updated so no sentence still reads as gating
  behavior on an OPEN Owner Decision — each now reads as authorized per
  the corresponding resolution, with prior gating language retained only
  as clearly marked historical framing where useful (e.g. §20's fix-round-3
  historical note). §36's own list of what did *not* need an Owner
  Decision, and the meaning of OD-PR22-1 through OD-PR22-7 themselves,
  is otherwise unchanged from the architecture and prior fix rounds.
- **What this entry does not do:** it does not modify `backend/**`,
  `frontend/**`, `alembic/**`, `tests/**`, or any CI workflow file; it
  does not begin PR22B or any other implementation slice; it does not
  add an eighth Owner Decision; it does not alter the persistence
  recommendation, finding taxonomy, authorization model, concurrency
  model, or any other architectural recommendation beyond resolving the
  seven named decisions; it does not touch PR21's own already-resolved
  scope (§4.9).
- **Implementation authorization:** PR22 implementation remains **not
  started** as of this entry. Every PR22B-G slice becomes eligible only
  after the governance PR recording this closure round itself merges
  (Final Merge Gate: independent exact-head review, CI, Draft→Ready,
  squash merge, tree-identity/parent verification). The next eligible
  slice is **PR22B** (reconciliation schema + `LegacyReconciliationRun`
  foundation, including the now-authorized temporal-coverage columns).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Owner Decision Closure precedent used for
  OD-PR21-0 through OD-PR21-6 (GitHub PR #101/#102/#106).
- **Source:** `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md` §36;
  the governance PR recording this closure round.
- **Status:** Documentation-only (design document + governance files).
  No `backend/**`, `frontend/**`, `alembic/**`, `tests/**`, or CI
  workflow file modified. PR22 implementation has **not** started.

## 2026-08-23 — GitHub PR #115 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #115 (the PR22 Owner Decision Closure
  round named by the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `f03af893d727b221bd941466d83e5eceb9eb596a`, sole parent
  `c802d66c9d1e5395cd20591c451ebdc0cefbf7df` (GitHub PR #113).
  Independently verified via the same Final Merge Gate procedure used
  for GitHub PR #111/#112/#113: the exact reviewed feature-branch head
  recorded zero review threads, zero reviews, and zero comments, and CI
  green 6/6 on that exact head; after Draft→Ready, head and CI were
  re-verified unchanged before the squash merge was performed.
  Post-merge, the squash commit's tree was independently confirmed
  tree-identical to the reviewed feature-branch head, and the squash
  commit's sole parent was independently confirmed to be `c802d66...`.
- **New authoritative baseline:** `f03af893...` is now the repository's
  single current authoritative baseline, recorded in `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, and `knowledge/CONTEXT.md`'s own "Current
  baseline" sections, superseding `c802d66...` (GitHub PR #113). **Per
  the explicit process correction issued for this closure round, no
  separate self-referential "baseline adoption" PR is created for this
  squash SHA** — it became authoritative immediately upon merge, and its
  recording is folded into the PR22B implementation PR itself (the next
  PR that legitimately touches these governance files), rather than into
  a dedicated baseline-adoption PR the way GitHub PR #114 attempted for
  GitHub PR #113's own squash SHA before being closed without merge.
- **Status:** Roadmap PR22's architecture design and all seven Owner
  Decisions (OD-PR22-1 through OD-PR22-7) remain RESOLVED / OWNER
  APPROVED (GitHub PR #112, #115, folded into this baseline). PR22
  implementation begins with PR22B, recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113.
- **Source:** GitHub PR #115 description and its fix-round-1 evidence
  table.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22B's own runtime-code PR alongside
  PR22B's schema changes, not a separate documentation-only PR).

## 2026-08-23 — PR22B (Reconciliation Schema + Run/Snapshot Foundation) implementation started — in progress, not merged

- **Decision/record:** First Roadmap PR22 implementation slice.
  Branched from the exact authoritative baseline
  `f03af893d727b221bd941466d83e5eceb9eb596a` (GitHub PR #115),
  independently re-verified as `origin/claude/medical-equipment-pool-0c7fz0`'s
  exact HEAD before branching. Implements the PR22B implementation
  task's own binding field contract (a refinement of
  `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md`'s §17.2
  recommendation). Adds the persistence/schema foundation only for
  PR22 — no analysis/detection engine (PR22C), no API, no frontend, no
  disposition-mutation service, and no sign-off logic (PR22E) are
  implemented in this slice.
- **What was added:** `backend/app/models/legacy_reconciliation.py`
  (six new SQLAlchemy models: `LegacyMigrationAuthorityCoverage`,
  `LegacyReconciliationRun`, `LegacyReconciliationFinding`,
  `LegacyReconciliationFindingEvent`, `LegacyReconciliationSignOff`,
  `LegacyBMEUserAlias`), registered in `backend/app/db/base.py`; one
  additive Alembic migration
  (`backend/alembic/versions/0020_reconciliation_foundation.py`,
  `down_revision = "0019_legacy_history_foundation"`, following the same
  fail-closed `_verify_schema_convergence()` catalog-classification
  pattern as migrations `0015`-`0019`, empirically verified against a
  real freshly migrated PostgreSQL 16 database); and
  `backend/tests/test_pr22b_reconciliation_schema.py` (63 tests) covering
  constraint/domain/coherence/supersession/FK-integrity/no-mutation
  behavior plus a real PostgreSQL-only migration upgrade/downgrade/
  re-upgrade round trip.
- **Key structural decisions:** OD-PR22-7's two-boundary temporal model
  implemented as an immutable, append-only `legacy_migration_authority_
  coverages` approval artifact bound to a closed `approval_basis` marker
  (`explicit_owner_approval`/`explicit_administrator_approval`, never
  arbitrary free text as the only provenance) — `legacy_coverage_end`/
  `live_system_start` gap, clean-handoff, and overlap are all valid,
  none is DB-rejected; the window's own `legacy_coverage_start <=
  legacy_coverage_end` uses `<=`, not strict `<`. `legacy_reconciliation_
  runs.status` is exactly `pending`/`running`/`completed`/`failed` — no
  `signed_off` value; OD-PR22-3's supersession is represented
  forward-only on the NEW run via `supersedes_run_id` (self-referencing
  FK, self-supersession rejected by CHECK) rather than by mutating a
  prior (possibly signed) run. `legacy_reconciliation_findings.code` is
  a bounded, DB-unconstrained `VARCHAR(50)` — deliberately not a
  CHECK-enforced enum, since PR22C owns the evolving taxonomy;
  `severity` (`high`/`medium`/`low`) is closed. OD-PR22-2's four-value
  disposition domain (`confirmed_valid`, `confirmed_duplicate`,
  `accepted_unresolved`, `requires_correction`) is enforced by an
  explicit `CheckConstraint`, with a regression test proving
  `confirmed_pair` is explicitly rejected (§34) alongside a two-CHECK
  paired-nullability pattern coupling `disposition`/`disposed_by_user_id`
  /`disposed_at`. Finding→event provenance uses a real junction table
  (`legacy_reconciliation_finding_events`), never a JSONB array of
  UUIDs. `legacy_reconciliation_signoffs` exists as a table shape only
  (`UNIQUE(run_id)`, `attestation_summary` JSONB NOT NULL,
  `run_version_at_signoff` for future staleness detection) — no
  sign-off precondition/audit logic exists anywhere in this slice,
  confirmed by a structural test that the model exposes no callable
  beyond plain ORM attribute access. `legacy_bme_user_aliases`
  (OD-PR22-4) mirrors `legacy_ward_aliases`'s exact shape — plain
  equality resolution only, no fuzzy matching, no `User` created as a
  side effect (confirmed by a regression test asserting the `users`
  table's row count is unchanged by an alias insert).
- **Status:** **Merged as GitHub PR #116** — see the entry below for the
  real squash-merge SHA and independent Final Merge Gate verification.
  This entry documents the implementation as it stood at the point PR22B
  reached its final, exact-binding-field-contract shape; the merge entry
  below is the authoritative merge record.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** `docs/design/PR22_LEGACY_DATA_RECONCILIATION_PLAN.md`
  §9.J/§11/§13-15/§17.2/§18/§20-22/§25/§34/§36; the PR22B implementation
  task's own binding field contract; the PR22B GitHub PR description.

## 2026-08-23 — GitHub PR #116 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #116 (PR22B — Reconciliation Schema +
  Run/Snapshot Foundation, the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `c5e750cecd7458e9570c6dc1679abeacde0da369`, sole parent
  `f03af893d727b221bd941466d83e5eceb9eb596a` (GitHub PR #115).
  Independently verified via this repository's standard Final Merge
  Gate procedure: the exact reviewed feature-branch head
  (`4f1f5d33eba3051c3d4580f5328b8efe48d8e161`) recorded zero review
  threads, zero reviews, and zero comments, and CI green 6/6 on that
  exact head; after Draft→Ready, head and CI were re-verified unchanged
  before the squash merge. The merge itself was performed directly by
  the repository Owner mid-gate; the resulting squash commit was
  independently verified afterward rather than trusted blindly — its
  tree confirmed byte-identical to the reviewed feature-branch head via
  an empty `git diff`, and its sole parent confirmed to be
  `f03af893...`.
- **New authoritative baseline:** `c5e750cecd7458e9570c6dc1679abeacde0da369`
  is now the repository's single current authoritative baseline,
  recorded in `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md`'s own "Current baseline" sections, superseding
  `f03af893...` (GitHub PR #115). **Per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created for this squash SHA** — it became authoritative immediately
  upon merge, and its recording is folded into PR22C (the next PR that
  legitimately touches these governance files).
- **Status:** Roadmap PR22B (Reconciliation Schema + Run/Snapshot
  Foundation) is now fully complete and merged. PR22 implementation
  continues with PR22C, recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115.
- **Source:** GitHub PR #116 description and its Final Merge Gate
  verification evidence.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22C's own runtime-code PR).

## 2026-08-23 — PR22C (Deterministic Reconciliation Analysis Engine) implementation started — in progress, not merged

- **Decision/record:** Second Roadmap PR22 implementation slice.
  Branched from the exact authoritative baseline
  `c5e750cecd7458e9570c6dc1679abeacde0da369` (GitHub PR #116),
  independently re-verified as `origin/claude/medical-equipment-pool-0c7fz0`'s
  exact HEAD before branching. Implements the deterministic analysis
  engine that executes a `LegacyReconciliationRun` against PR22B's
  schema as-is (no new migration) and persists immutable findings —
  this slice never redesigns PR22B's binding field contract. Explicitly
  out of scope: the review/disposition API (PR22D), the sign-off service
  (PR22E), and the frontend (PR22F/G); no public HTTP route and no
  BME/coverage-approval CRUD API are added.
- **What was added:** `backend/app/services/reconciliation/` — a fixed,
  named rule version (`rule_version.py`,
  `PR22_RECONCILIATION_RULE_VERSION = "pr22-v1"`); DTOs and snapshot
  types (`candidates.py`); a pure, in-memory unified legacy/modern
  projection (`projection.py`, `context.py`) that never physically
  merges `LegacyEquipmentEvent` and `BorrowTransaction`; nine
  deterministic rule modules under `rules/` (`equipment_identity`,
  `source_provenance`, `duplicates` [`DUPLICATE_EXACT` +
  `DUPLICATE_SUSPECTED`], `chronology`, `current_state`,
  `ward_traceability`, `bme_traceability`, `pairing`), each a pure
  function from an immutable context to `FindingCandidate` tuples with
  no DB mutation; centralized, all-or-nothing finding persistence
  (`persistence.py`); and the top-level orchestrator (`engine.py`,
  `execute_reconciliation_run`). Six new `DomainError` subclasses added
  to `backend/app/core/exceptions.py`
  (`ReconciliationRunNotFoundError`, `ReconciliationRunNotPendingError`,
  `ReconciliationRunVersionConflictError`,
  `UnsupportedReconciliationRuleVersionError`,
  `ReconciliationCoverageMismatchError`,
  `ReconciliationAnalysisFailedError`), following this repository's
  established `DomainError` (`code`/`status_code`) pattern. No new
  Alembic migration — PR22B's schema and indexes are used as-is, per
  EXPLAIN ANALYZE evidence showing the existing
  `uq_legacy_equipment_events_identity` index already serves the main
  query well at 20,000-row scale (24ms). `backend/tests/
  test_pr22c_reconciliation_rules.py` (26 pure-Python rule-level tests)
  and `backend/tests/test_pr22c_reconciliation_engine.py` (10
  PostgreSQL-only tests, including a genuine two-connection
  `REPEATABLE READ` snapshot-consistency proof and a genuine
  two-connection concurrent-CAS-claim single-winner proof).
- **Key structural decisions:** the CAS claim/fenced-completion/
  fenced-failure transaction design mirrors
  `app.services.import_execution_service.run_execute`'s established
  TX1/TX2/TX3 shape — TX1 (the caller's own session) validates and
  claims (`pending → running`, fenced on `version`); TX2 (a fresh
  session, real PostgreSQL `REPEATABLE READ`, opened from a session
  factory built on TX1's own `db.bind` — never the application's global
  default session factory) runs every rule against one consistent
  snapshot and persists findings + the fenced `running → completed`
  transition atomically; TX3 (only on TX2 failure, a second fresh
  session from the same factory) performs the fenced `running → failed`
  transition, a silent no-op if a different worker already legitimately
  advanced the run. `snapshot_as_of` remains evidence only — real
  PostgreSQL `REPEATABLE READ` is the actual consistency mechanism,
  proven with a genuine two-connection test (not emulated with
  timestamps). Findings are never disposed by this engine
  (`disposition`/`disposed_by_user_id`/`disposed_at` always NULL at
  persistence) — disposition is PR22D's job. `PAIRING_CANDIDATE`
  candidates require two independent non-trivial matching dimensions
  (`resolved_ward_id` AND `legacy_order_reference`, both non-null,
  equal, bidirectionally unique) — ward alone, order-reference alone,
  nearest-timestamp alone, or BCM/equipment alone are each insufficient;
  disposition is always NULL at creation, never `confirmed_pair`.
  `CHRONOLOGY_ANOMALY` is coverage-aware (`>= legacy_coverage_start`)
  and never claims "missing forever" — only "no later event within
  covered history." `CURRENT_STATE_MISMATCH` is conservative and skips
  `unavailable_defective`/`decommissioned` equipment entirely to avoid
  false positives. Before execution, the run's own copied coverage
  timestamps are verified to still exactly match the bound coverage
  artifact's current values — fail closed on mismatch, never repaired.
- **Status:** **Merged as GitHub PR #117**, after a Fix Round 1 that
  enforced OD-PR22-7's temporal coverage boundary in the projection
  layer (both `legacy_coverage_end` and `live_system_start` bounds,
  never a partial rule-local filter) — see the entry below for the real
  squash-merge SHA and independent Final Merge Gate verification. This
  entry documents the implementation's pre-fix-round shape; the merge
  entry below is the authoritative merge record.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR22C implementation task's own ~59-section binding
  specification; the PR22C GitHub PR description.

## 2026-08-23 — GitHub PR #117 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #117 (PR22C — Deterministic
  Reconciliation Analysis Engine, the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `b45cf7503a3ff941d4b65741c7ac14a0af6e7a25`, sole parent
  `c5e750cecd7458e9570c6dc1679abeacde0da369` (GitHub PR #116).
  Independently verified via this repository's standard Final Merge
  Gate procedure: the exact reviewed feature-branch head
  (`008f0f94fee4179746fea5b7a1917829811ade1f`, after a Fix Round 1
  addressing an independent-review finding that the projection loaded
  events outside the approved temporal coverage window) recorded zero
  review threads, zero reviews, and zero comments, and CI green 6/6 on
  that exact head; after Draft→Ready, head and CI were re-verified
  unchanged before the squash merge. Post-merge, the squash commit's
  tree was independently confirmed tree-identical to the reviewed
  feature-branch head via an empty `git diff`, and its sole parent was
  independently confirmed to be `c5e750c...`.
- **New authoritative baseline:** `b45cf7503a3ff941d4b65741c7ac14a0af6e7a25`
  is now the repository's single current authoritative baseline,
  recorded in `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md`'s own "Current baseline" sections, superseding
  `c5e750c...` (GitHub PR #116). **Per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created for this squash SHA** — it became authoritative immediately
  upon merge, and its recording is folded into PR22D (the next PR that
  legitimately touches these governance files).
- **Status:** Roadmap PR22C (Deterministic Reconciliation Analysis
  Engine) is now fully complete and merged. PR22 implementation
  continues with PR22D, recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116.
- **Source:** GitHub PR #117 description (including its Fix Round 1
  section) and its Final Merge Gate verification evidence.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22D's own runtime-code PR).

## 2026-08-23 — PR22D (Finding Review / Disposition API) implementation started — in progress, not merged

- **Decision/record:** Third Roadmap PR22 implementation slice.
  Branched from the exact authoritative baseline
  `b45cf7503a3ff941d4b65741c7ac14a0af6e7a25` (GitHub PR #117),
  independently re-verified as `origin/claude/medical-equipment-pool-0c7fz0`'s
  exact HEAD before branching. Implements read endpoints for
  reconciliation runs/findings plus a single Administrator-only
  disposition-mutation endpoint (OD-PR22-5), against PR22B's schema and
  PR22C's persisted findings as-is (no new migration, no analysis-rule
  changes). Explicitly out of scope: the sign-off service (PR22E), any
  correction workflow, and the frontend (PR22F/G).
- **What was added:** `backend/app/api/v1/legacy_reconciliation.py` —
  two routers (`/legacy-reconciliation-runs`, `/legacy-reconciliation-
  findings`) exposing `GET` run list/detail, `GET` nested finding list
  (filterable by `code`/`severity`/`disposition`/`equipment_id`, cursor-
  paginated), `GET` finding detail (structured evidence + linked
  `LegacyEquipmentEvent` refs + an `EquipmentSummary` DTO), and `PATCH
  .../disposition`. `backend/app/crud/legacy_reconciliation.py` — the
  query functions plus `update_finding_disposition`, the CAS/lock-order
  disposition mutation. `backend/app/schemas/legacy_reconciliation.py`
  — explicit Pydantic DTOs (never ORM models reused as API contracts).
  Two new `DomainError` subclasses beyond PR22C's existing
  `ReconciliationRunNotFoundError`/`ReconciliationRunVersionConflictError`-style
  set: `ReconciliationFindingNotFoundError`,
  `ReconciliationFindingVersionConflictError`,
  `ReconciliationFindingRunNotCompletedError`,
  `ReconciliationFindingSignedOffError`. One new audit constant pair
  (`AUDIT_ACTION_RECONCILIATION_FINDING_DISPOSED`,
  `AUDIT_ENTITY_RECONCILIATION_FINDING`). No new Alembic migration —
  EXPLAIN ANALYZE evidence against a 40,000-finding synthetic run showed
  every filtered/paginated query already served by PR22B's existing
  `ix_legacy_reconciliation_findings_run_disposition`/`run_code`
  indexes (sub-13ms). `backend/tests/test_pr22d_finding_review_api.py`
  (45 SQLite-based tests: reads, pagination, filters, authorization,
  the closed four-value disposition domain, CAS, signed-run
  immutability, run-status gating, audit before/after semantics, no-
  side-effect proofs) and `backend/tests/
  test_pr22d_finding_review_concurrency.py` (2 genuine two-connection
  PostgreSQL tests: exactly-one-CAS-writer-wins, and the TOCTOU
  lock-order proof against a simulated concurrent sign-off insertion).
- **Key structural decisions:** the disposition mutation's lock order —
  `LegacyReconciliationRun` row locked `FOR UPDATE` first, then
  `LegacyReconciliationFinding`, then the sign-off-existence check, all
  inside one transaction the run lock spans start to finish — mirrors
  `app.crud.import_dry_run_plan.confirm_plan`'s established ordered-
  lock discipline, generalized to a new parent/child pair. This is
  documented explicitly as a binding contract PR22E's own future
  sign-off-creation code must also follow (lock the run row first,
  before touching `legacy_reconciliation_signoffs` at all) — proven
  against a real two-connection PostgreSQL race in the concurrency test
  file, using a clearly-marked test-only simulation of that future
  contract, never real PR22E code. Disposition mutation is gated on the
  owning run's `status == 'completed'` (a `pending`/`running`/`failed`
  run has no stable finding set to review) and on no
  `LegacyReconciliationSignOff` existing for the run (permanent
  immutability once signed off) — both checked under the same run lock.
  The four-value disposition domain (OD-PR22-2) is enforced by a
  Pydantic `Literal` type alone (no custom validation code needed) —
  `confirmed_pair` and every other non-member value are rejected as a
  standard `422` before any application code runs. The mandatory audit
  write and the CAS `UPDATE` land in one transaction, committed once by
  the API layer (never inside the CRUD helper) — a rejected mutation
  (stale version, signed-off run, wrong role) writes zero audit rows.
- **Status:** Draft, **not merged, PR22D implementation in progress**.
  This entry documents work in progress, not completion — see the PR's
  own description for current CI/review state.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR22D implementation task's own binding specification;
  the PR22D GitHub PR description.

## 2026-08-23 — GitHub PR #118 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #118 (PR22D — Finding Review /
  Disposition API, the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `966d7a712681e40780f954c8744a592316af56ec`, sole parent
  `b45cf7503a3ff941d4b65741c7ac14a0af6e7a25` (GitHub PR #117). Included
  a Fix Round 1 addressing an independent-review finding: `docs/api/
  ERROR_CODES.md` was missing the five reconciliation `DomainError`
  codes that became genuinely HTTP-reachable once this PR added public
  routes (`RECONCILIATION_RUN_NOT_FOUND`, `RECONCILIATION_FINDING_NOT_
  FOUND`, `RECONCILIATION_FINDING_VERSION_CONFLICT`, `RECONCILIATION_
  FINDING_RUN_NOT_COMPLETED`, `RECONCILIATION_FINDING_SIGNED_OFF`) —
  docs-only, no runtime behavior changed. Independently verified via
  this repository's standard Final Merge Gate procedure: the exact
  reviewed feature-branch head (`dae831bf21bbab215bfdc6c00205375f9821b938`,
  after the Fix Round 1 above) recorded zero review threads, zero
  reviews, and zero comments, and CI green 6/6 on that exact head; after
  Draft→Ready, head and CI were re-verified unchanged before the squash
  merge. Post-merge, the squash commit's tree was independently
  confirmed tree-identical to the reviewed feature-branch head via an
  empty `git diff`, and its sole parent was independently confirmed to
  be `b45cf75...`.
- **New authoritative baseline:** `966d7a712681e40780f954c8744a592316af56ec`
  is now the repository's single current authoritative baseline,
  recorded in `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md`'s own "Current baseline" sections, superseding
  `b45cf75...` (GitHub PR #117). **Per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created for this squash SHA** — it became authoritative immediately
  upon merge, and its recording is folded into PR22E (the next PR that
  legitimately touches these governance files).
- **Status:** Roadmap PR22D (Finding Review / Disposition API) is now
  fully complete and merged. PR22 implementation continues with PR22E,
  recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117.
- **Source:** GitHub PR #118 description (including its Fix Round 1
  section) and its Final Merge Gate verification evidence.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22E's own runtime-code PR).

## 2026-08-23 — PR22E (Reconciliation Sign-off + Concurrency/Audit) implementation started — in progress, not merged

- **Decision/record:** Fourth Roadmap PR22 implementation slice.
  Branched from the exact authoritative baseline
  `966d7a712681e40780f954c8744a592316af56ec` (GitHub PR #118),
  independently re-verified as `origin/claude/medical-equipment-pool-0c7fz0`'s
  exact HEAD before branching. Implements the final reconciliation
  sign-off workflow (`POST`/`GET /legacy-reconciliation-runs/{run_id}/
  sign-off`), turning PR22B's already-existing `LegacyReconciliationSignOff`
  schema into the real, Administrator-only business workflow with all
  eight sign-off preconditions (§20 of the PR22 design), a server-
  generated attestation, mandatory audit, and a TOCTOU-safe lock order
  that composes with PR22D's own disposition-mutation lock order without
  re-architecting it. Explicitly out of scope: the frontend (PR22F),
  final governance close-out (PR22G), any correction workflow, reopening
  a signed run, or mutating/deleting a sign-off.
- **What was added:** `backend/app/services/reconciliation/coverage.py`
  — `verify_coverage_integrity`, extracted from what was inline logic in
  PR22C's `engine._validate_and_claim` so PR22E's own coverage
  precondition reuses the exact same fail-closed comparison rather than
  duplicating it (PR22C's `engine.py` now calls this same shared
  helper — a pure refactor, no behavior change). `backend/app/crud/
  legacy_reconciliation.py` — `create_signoff`/`get_signoff` added
  alongside PR22D's existing functions. `backend/app/api/v1/
  legacy_reconciliation.py` — `POST`/`GET .../sign-off` added to the
  existing `runs_router` (no new route family, per the design's own
  §7). `backend/app/schemas/legacy_reconciliation.py` — `SignOffRequest`
  (`expected_version` only — every attestation value is server-
  generated, never client-supplied) / `SignOffDetail`. Seven new
  `DomainError` subclasses: `ReconciliationSignOffNotFoundError`,
  `ReconciliationSignOffAlreadyExistsError`,
  `ReconciliationSignOffRunNotCompletedError`,
  `ReconciliationSignOffVersionConflictError`,
  `ReconciliationSignOffFindingsIncompleteError`,
  `ReconciliationSignOffRequiresCorrectionError`,
  `ReconciliationSignOffEvidenceInconsistentError` — plus PR22C's
  previously HTTP-unreachable `ReconciliationCoverageMismatchError`
  becoming genuinely reachable for the first time via this PR's sign-off
  route. One new audit constant pair
  (`AUDIT_ACTION_RECONCILIATION_SIGNOFF`,
  `AUDIT_ENTITY_RECONCILIATION_SIGNOFF`). `docs/api/ERROR_CODES.md`
  updated in the same PR (not deferred to a fix round) with all eight
  newly HTTP-reachable codes, following a full route→service→exception→
  handler→catalog sweep. No new Alembic migration — the existing
  `LegacyReconciliationSignOff` schema (PR22B) and the existing
  `(run_id, disposition)` finding index (PR22B) already serve every
  sign-off query. `backend/tests/test_pr22e_reconciliation_signoff_api.py`
  (28 SQLite-based tests: happy path, eligible-disposition mix, zero-
  finding run, requires_correction/unreviewed/both-blockers precedence,
  run-status gate, stale version, coverage mismatch, evidence
  inconsistency, duplicate sign-off, authorization, no-side-effect proof,
  audit-failure rollback) and `backend/tests/
  test_pr22e_reconciliation_signoff_concurrency.py` (2 genuine two-
  connection PostgreSQL tests: exactly-one-concurrent-sign-off-wins, and
  the real sign-off-vs-disposition TOCTOU race — this time using the
  actual `create_signoff` on both sides, a stronger proof than PR22D's
  own test could give since PR22E did not exist yet at that time).
- **Key structural decisions:** `create_signoff` locks
  `LegacyReconciliationRun` `FOR UPDATE` first — the exact same first
  step PR22D's `update_finding_disposition` already takes — before
  validating status/version/coverage, checking for an existing sign-off,
  or querying finding completeness, all inside one transaction the run
  lock spans start to finish. This is what makes disposition mutation
  and sign-off creation serialize completely without either transaction
  needing to know about the other's existence, closing the TOCTOU race
  PR22D's own docstring described only as a future contract — proven
  directly in this PR's own concurrency test, not merely documented.
  `Run.version` is never bumped by sign-off (matching the design's own
  §22 rationale: only run-lifecycle transitions bump it, never a
  finding-level disposition change) — `run_version_at_signoff` simply
  records the exact locked value. Findings-complete
  (`disposition IS NULL` count) and requires_correction count are
  evaluated together via one `GROUP BY` aggregate query (reusing PR22D's
  existing `finding_counts_by_disposition`, never a second duplicated
  query, never N+1) — incomplete-review takes precedence when a run has
  both problems (documented in `ERROR_CODES.md`). A fresh finding-count
  cross-check against `run.summary_total_findings` (evidence-
  consistency) fails closed rather than trusting either value alone. The
  attestation is built entirely from database truth read inside the same
  locked transaction — the request schema accepts only `expected_version`,
  nothing else. The mandatory audit write and the sign-off `INSERT` land
  in one transaction, committed once by the API layer (never inside the
  CRUD helper, mirroring PR22D's identical discipline) — a rejected
  sign-off attempt writes zero audit rows, and an audit-write failure
  rolls the sign-off `INSERT` back too (proven by a dedicated test).
- **Status:** Draft, **not merged, PR22E implementation in progress**.
  This entry documents work in progress, not completion — see the PR's
  own description for current CI/review state.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR22E implementation task's own binding specification;
  the PR22E GitHub PR description.

## 2026-08-24 — GitHub PR #119 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #119 (PR22E — Reconciliation Sign-off +
  Concurrency/Audit, the entry above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `896d92f8c00ee860c82892e4e4d466d5869dcf48`, sole parent
  `966d7a712681e40780f954c8744a592316af56ec` (GitHub PR #118). Included
  a Fix Round 1 addressing a non-blocking P2 finding from an independent
  review: the `SignOff` row `INSERT` was moved to execute fully inside
  the same `SAVEPOINT` used for the mandatory audit write, rather than
  after it, so that an audit-write failure reliably rolls back the
  sign-off row too under every backend. Diagnosing this required
  identifying a genuine pysqlite/aiosqlite driver limitation: under this
  repository's SQLite test engine, `db.begin_nested()` can leave a row
  written before a `RELEASE SAVEPOINT` immune to a later plain
  `ROLLBACK`, because pysqlite's legacy DML-detection heuristic does not
  recognize `RELEASE SAVEPOINT` as a statement requiring an implicit
  transaction. This behavior was verified absent under real PostgreSQL.
  Because the affected regression test
  (`test_signoff_audit_failure_rolls_back_signoff`) exercises a driver
  quirk rather than application behavior, it was relocated from the
  SQLite API test file to the PostgreSQL concurrency test file, where it
  now runs against a real database; a fix to the shared SQLite test
  engine configuration (`app/db/session.py`) that would let the test run
  under SQLite too was identified but deliberately deferred as
  out-of-scope for this fix round. Independently verified via this
  repository's standard Final Merge Gate procedure: the exact reviewed
  feature-branch head (`293c390988684f3cbdbde6317cf8ed5ca14a87d7`, after
  the Fix Round 1 above) recorded zero review threads, zero reviews, and
  zero comments, and CI green 6/6 on that exact head; after Draft→Ready,
  head and CI were re-verified unchanged before the squash merge.
  Post-merge, the squash commit's tree was independently confirmed
  tree-identical to the reviewed feature-branch head via an empty
  `git diff`, and its sole parent was independently confirmed to be
  `966d7a71...`.
- **New authoritative baseline:** `896d92f8c00ee860c82892e4e4d466d5869dcf48`
  is now the repository's single current authoritative baseline,
  recorded in `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md`'s own "Current baseline" sections, superseding
  `966d7a71...` (GitHub PR #118). **Per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created for this squash SHA** — it became authoritative immediately
  upon merge, and its recording is folded into PR22F (the next PR that
  legitimately touches these governance files).
- **Status:** Roadmap PR22E (Reconciliation Sign-off + Concurrency/Audit)
  is now fully complete and merged. PR22 backend implementation
  (PR22B–PR22E) is now complete; PR22 overall is **not** complete —
  PR22F (Reconciliation Frontend Integration) and PR22G (governance
  close-out) remain open, recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118.
- **Source:** GitHub PR #119 description (including its Fix Round 1
  section) and its Final Merge Gate verification evidence.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22F's own frontend-code PR).

## 2026-08-24 — PR22F (Reconciliation Frontend Integration) implementation started — in progress, not merged

- **Decision/record:** Implementation of Roadmap PR22F (Reconciliation
  Frontend Integration) started on branch
  `feature/pr22f-reconciliation-frontend`, based on baseline
  `896d92f8c00ee860c82892e4e4d466d5869dcf48` (GitHub PR #119, the entry
  above). Scope: the operator-facing frontend for the already-merged
  PR22B–PR22E reconciliation backend — a run list page, a run detail
  page with finding filters/list/detail, an Administrator disposition
  form, and Administrator sign-off, all built against the existing
  backend contract with zero new backend routes, schema, or business
  logic. Added `frontend/src/types/reconciliation.ts` (TS DTOs mirroring
  the backend Pydantic responses exactly, with finding code kept as an
  open string type for forward-compatibility with future codes),
  `frontend/src/services/reconciliation.ts` (typed HTTP calls plus a
  centralized `reconciliationKeys` object, no business logic),
  `frontend/src/utils/reconciliationLabels.ts` (Thai label/color maps
  for run status, disposition, severity, and finding code, all with
  safe fallback to the raw backend value for unrecognized inputs),
  `frontend/src/pages/ReconciliationListPage.tsx`,
  `frontend/src/pages/ReconciliationRunDetailPage.tsx`, and two
  accessible focus-trapped dialogs
  (`ReconciliationDispositionDialog.tsx`,
  `ReconciliationSignOffDialog.tsx`) mirroring the existing
  `WardCorrectionDialog.tsx` pattern. Extended
  `frontend/src/hooks/useAuth.ts` with three usability-only capability
  helpers (`canReviewReconciliation` — all three roles;
  `canSetReconciliationDisposition` and `canSignOffReconciliation` —
  Administrator only), mirroring the backend's `VIEW_AND_REPORT_ROLES`
  and `ADMINISTRATOR_ONLY_ROLES` groups exactly. Added routes
  `/reconciliation` and `/reconciliation/:runId` in `App.tsx` (lazy
  loaded); finding detail is presented as a panel/modal inside the run
  detail page rather than its own route, since a separate
  `/reconciliation/:runId/findings/:findingId` route did not materially
  improve mobile UX. 33 new frontend tests added across
  `reconciliation.test.ts`, `ReconciliationListPage.test.tsx`, and
  `ReconciliationRunDetailPage.test.tsx`, plus new capability-matrix
  cases in `useAuth.test.ts` and a navigation-entry case in
  `AppShell.test.tsx`.
- **Key structural decisions:** Per this PR's own binding instruction,
  the frontend never reimplements sign-off eligibility. There is no
  `isSignoffEligible(run, findings)` function or equivalent anywhere in
  this PR — the sign-off dialog may show informational aggregate text
  (e.g. unreviewed/requires-correction counts already returned by the
  backend) but every sign-off submission is sent to the backend
  unconditionally with only `expected_version` in the request body, and
  authorization is decided solely by the backend's response: a 2xx
  means signed, and each of the nine documented error codes
  (`RECONCILIATION_FINDING_VERSION_CONFLICT`,
  `RECONCILIATION_FINDING_SIGNED_OFF`,
  `RECONCILIATION_FINDING_RUN_NOT_COMPLETED`,
  `RECONCILIATION_SIGNOFF_ALREADY_EXISTS`,
  `RECONCILIATION_SIGNOFF_RUN_NOT_COMPLETED`,
  `RECONCILIATION_SIGNOFF_VERSION_CONFLICT`,
  `RECONCILIATION_SIGNOFF_FINDINGS_INCOMPLETE`,
  `RECONCILIATION_SIGNOFF_REQUIRES_CORRECTION`,
  `RECONCILIATION_SIGNOFF_EVIDENCE_INCONSISTENT`, and
  `RECONCILIATION_COVERAGE_MISMATCH`) maps to a specific Thai message
  with no client-side retry of a stale value — on a version conflict the
  UI refetches fresh data and surfaces it rather than silently resending
  the old `expected_version`. Service-layer tests assert this directly
  by inspecting the exact request body sent to the backend. Disposition
  mutation follows the identical discipline: the four backend-defined
  disposition values (`confirmed_valid`, `confirmed_duplicate`,
  `accepted_unresolved`, `requires_correction` — no `confirmed_pair`)
  are the only options offered, and every mutation is submitted with
  `expected_version` and reconciled against the backend's response, not
  a locally computed guess. Reconciliation navigation was deliberately
  kept out of the mobile bottom-nav `<nav>` array (unlike the existing
  `/imports` link, which does appear there) to avoid competing with the
  core Equipment Pool workflows (search, issue, receive, reports) the
  bottom nav is reserved for; it remains reachable on mobile via a
  header-row link (`md:hidden`) and via the desktop sidebar, both gated
  by `canReviewReconciliation`.
- **Status:** Draft, **not merged, PR22F implementation in progress**.
  This entry documents work in progress, not completion — see the PR's
  own description for current CI/review state. Roadmap PR22 overall
  remains open until PR22F and PR22G (governance close-out) both finish.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR22F implementation task's own binding specification;
  the PR22F GitHub PR description.

## 2026-08-24 — PR22F Fix Round 1: fail-closed sign-off gating + missing finding filters

- **Decision/record:** Independent review of PR #120's head
  (`c417cd251255cf419b84e3c37b24b6ca0a4fa618`) returned REQUEST CHANGES
  with two P1 findings. **P1 #1:** a signed-off run's disposition edit
  action was still exposed to an Administrator — the backend correctly
  rejected the write (`RECONCILIATION_FINDING_SIGNED_OFF`), but the
  frontend's own usability contract requires the edit action to
  disappear once a run's sign-off state is known. Fixed in
  `ReconciliationRunDetailPage.tsx` by computing `canEditDisposition =
  canSetReconciliationDisposition(user) && signoffQuery.isSuccess &&
  signoffQuery.data === null`, replacing the previous role-only
  `canDispose` gate passed into `FindingDetailContent`. This fails
  **closed**: while the sign-off query is loading, or has errored for
  any reason other than the normal 404-not-found case (already
  normalized to `null` data), the edit action stays hidden — "unknown"
  sign-off state is never treated as "unsigned". The backend's own
  `RECONCILIATION_FINDING_SIGNED_OFF` handling is unchanged and kept as
  defense-in-depth; this remains a usability gate only, never a
  substitute for backend authorization/version/state checks. **P1 #2:**
  the finding filters omitted `code` and `equipment_id`, even though
  `services/reconciliation.ts` already supported both server-side.
  Added a "ประเภทปัญหา" (finding code/category) filter populated from
  the existing finding-code label map (exported as
  `RECONCILIATION_FINDING_CODE_FILTER_OPTIONS`), and a new
  `frontend/src/components/EquipmentAutocomplete.tsx` — mirroring
  `OperatorAutocomplete.tsx`'s established search-as-you-type + cursor
  "load more" pattern exactly, but backed by the existing
  `services/equipment.ts` `searchEquipment` (no new backend endpoint) —
  so staff search equipment by name/asset number/BCM code instead of
  typing a raw UUID. Both filters flow into the same `findingsFilters`
  object already used for `severity`/`disposition`, which is also the
  `useInfiniteQuery` key's filter segment, so every filter change hits
  the backend (never a client-side `Array.filter`) and resets pagination
  to a null cursor for free. 10 new regression tests were added to
  `ReconciliationRunDetailPage.test.tsx` (34 total for that page). No
  backend files touched, no migration, no new business rules, no fifth
  disposition, no PR22G work.
- **Status:** Draft, **not merged, PR22F Fix Round 1 applied** at head
  `45c1205153b8061f82a61626c4ce04f14a30b11c`. This entry documents work
  in progress, not completion — see the entry below for the eventual
  merge record.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the independent review of GitHub PR #120's head
  `c417cd2...`; the PR22F Fix Round 1 task's own binding specification;
  the PR22F GitHub PR description's Fix Round 1 section.

## 2026-08-24 — GitHub PR #120 merged; new authoritative baseline adopted

- **Decision/record:** GitHub PR #120 (PR22F — Reconciliation Frontend
  Integration, the two entries above) merged via squash to
  `claude/medical-equipment-pool-0c7fz0`, real squash-merge SHA
  `76040d5e87223767c9dbe36eb67c6a156af12c0c`, sole parent
  `896d92f8c00ee860c82892e4e4d466d5869dcf48` (GitHub PR #119).
  Independently verified via this repository's standard Final Merge Gate
  procedure: the exact reviewed feature-branch head
  (`45c1205153b8061f82a61626c4ce04f14a30b11c`, after the Fix Round 1
  above) recorded zero review threads, zero reviews, and zero comments,
  and CI green 6/6 on that exact head. The squash commit's tree was
  independently confirmed tree-identical to the reviewed feature-branch
  head via an empty `git diff`, and its sole parent was independently
  confirmed to be `896d92f8...` via `git cat-file -p` (exactly one
  `parent` line).
- **New authoritative baseline:** `76040d5e87223767c9dbe36eb67c6a156af12c0c`
  is now the repository's single current authoritative baseline,
  recorded in `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, and
  `knowledge/CONTEXT.md`'s own "Current baseline" sections, superseding
  `896d92f8...` (GitHub PR #119). **Per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created for this squash SHA** — it became authoritative immediately
  upon merge, and its recording is folded into PR22G (the next PR that
  legitimately touches these governance files).
- **Status:** Roadmap PR22F (Reconciliation Frontend Integration) is now
  fully complete and merged. **PR22A through PR22F — design, all seven
  Owner Decisions, and every implementation slice (schema/run-snapshot
  foundation, analysis engine, finding review/disposition API,
  sign-off + concurrency/audit, frontend integration) — are now all
  merged. PR22 implementation is complete.** Roadmap PR22 overall is
  **not** complete until PR22G (governance close-out) itself merges,
  recorded in the entry below.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119.
- **Source:** GitHub PR #120 description (including its Fix Round 1
  section) and its Final Merge Gate verification evidence.
- **Status:** Documentation-only. No backend, frontend, migration, test,
  or CI file was modified to produce this baseline-recording entry
  itself (it is folded into PR22G's own governance-documentation PR).

## 2026-08-24 — PR22G (Roadmap PR22 Governance Close-out) implementation started — in progress, not merged

- **Decision/record:** Implementation of Roadmap PR22G (Governance
  Close-out) started on branch `feature/pr22g-governance-closeout`,
  based on baseline `76040d5e87223767c9dbe36eb67c6a156af12c0c` (GitHub
  PR #120, the entry above). Scope: documentation/governance only —
  `docs/DECISION_LOG.md`, `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  and `knowledge/CONTEXT.md` updated to record the current baseline,
  PR22F's merge (GitHub PR #120, real squash SHA, reviewed head, tree
  identity, sole parent), and PR22A-F implementation as complete;
  `knowledge/CHANGE_HISTORY.md` deliberately left unchanged — its
  documented scope is conceptual (mental-model) changes, not per-PR-
  slice merge tracking, no entry was ever added there for PR22B through
  PR22F individually, and adding a "Roadmap PR22 complete" entry now
  would be premature and self-referential, since PR22 does not actually
  close until this PR22G governance PR itself merges. Zero
  `backend/**`, `frontend/**`, Alembic migration, or test file touched.
  A targeted repository-wide sweep for stale normative PR22 status
  phrases (e.g. "PR22F in progress", "PR22G not started", the prior
  baseline SHA) classified every match as either current-and-updated or
  historical-and-preserved (append-only `docs/DECISION_LOG.md` entries,
  and one already-accurate code comment in
  `frontend/src/types/reconciliation.ts` naming the backend SHA that
  DTO module was written against — left untouched, both because it
  remains accurate and because `frontend/**` is outside this PR's own
  scope boundary).
- **Key structural decisions:** Per this repository's standing
  self-referential-governance discipline (reinforced explicitly for
  this PR), this entry and every governance file edited by this PR
  describe status as **"PR22A-F implementation complete; PR22G
  governance close-out in progress"** — never "PR22G complete" or
  "Roadmap PR22 fully complete" — while this PR remains open on its own
  branch. That claim is deferred to the next entry in this log, written
  only after PR22G's own real squash-merge SHA is known post-merge, per
  the same "no baseline recorded before it exists" discipline already
  applied to every prior PR22 slice. All seven approved PR22 Owner
  Decisions (OD-PR22-1 through OD-PR22-7) are left exactly as approved
  — none reopened, reinterpreted, or extended by this PR. The next
  Roadmap item after PR22 closes is PR23 — Cutover Readiness (rehearse
  migration, obtain reconciliation sign-off, close operational
  readiness gaps; depends on PR22), per
  `docs/audits/04-consolidated-implementation-plan.md` Part D — not
  started, not implied to start, by this PR.
- **Status:** Draft, **not merged, PR22G implementation in progress**.
  This entry documents work in progress, not completion — see the PR's
  own description for current CI/review state.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR22G implementation task's own binding specification;
  the PR22G GitHub PR description.

## 2026-08-24 — GitHub PR #121 merged; new authoritative baseline adopted; Roadmap PR22 fully complete

- **Decision/record:** GitHub PR #121 ("PR22G — Roadmap PR22 Governance
  Close-out") merged via squash merge. Real squash-merge SHA
  `527ffc48966d7e5cda16a869f0ae464de8b7512a`, sole parent
  `76040d5e87223767c9dbe36eb67c6a156af12c0c` (GitHub PR #120, PR22F, the
  prior baseline). Final Merge Gate verification performed before merge:
  exact reviewed head confirmed current, CI green 6/6 on that exact
  head, zero open review threads and zero unresolved comments, Draft
  promoted to Ready for review, re-checked immediately before merge.
  Post-merge, tree identity between the reviewed feature-branch head and
  the squash commit was independently verified (`git diff <reviewed-
  head> 527ffc4... --stat` empty), and sole-parentage was independently
  verified (`git cat-file -p 527ffc4...` shows exactly one `parent`
  line, `76040d5e...`). Per this repository's standing process, no
  separate "baseline adoption" PR is created — `527ffc4...` became
  authoritative immediately upon merge, folded into the next PR that
  legitimately touches these governance files (PR23A, recorded below).
- **Consequence:** With GitHub PR #121 merged, **Roadmap PR22 (Legacy
  Data Validation and Reconciliation) is now fully complete** —
  architecture design (GitHub PR #112), all seven Owner Decisions
  OD-PR22-1 through OD-PR22-7 (GitHub PR #115), every implementation
  slice PR22B–PR22F (GitHub PR #116/#117/#118/#119/#120), and governance
  close-out PR22G (GitHub PR #121) are all merged. The next Roadmap item
  is PR23 — Cutover Readiness, per
  `docs/audits/04-consolidated-implementation-plan.md` Part D.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120.
- **Source:** GitHub PR #121 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-24 — PR23A (Cutover Readiness Architecture & Operational Design) implementation started — in progress, not merged

- **Decision/record:** Implementation of Roadmap PR23's first slice,
  PR23A, started on branch `design/pr23-cutover-readiness`, based on
  baseline `527ffc48966d7e5cda16a869f0ae464de8b7512a` (GitHub PR #121,
  the entry above). Scope: design/governance only —
  `docs/design/PR23_CUTOVER_READINESS_PLAN.md` (new), plus minimal
  updates to `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `knowledge/CONTEXT.md`, and `knowledge/PROJECT_MEMORY.md` recording
  the new baseline and PR23A's start. Zero `backend/**`, `frontend/**`,
  `alembic/**`, or `tests/**` file touched; no runtime cutover logic
  implemented; no deployment performed; no production data migrated; no
  pilot started.
- **Key structural decisions:** The design document follows the
  required order Business/Operational Workflow → Cutover Rules → Data
  Readiness/Validation → API implications → Frontend implications →
  Deployment/Pilot/Production procedure, per the task's own explicit
  first-principle instruction. It preserves every existing business rule
  (exactly four equipment states, cleaning not a lifecycle state,
  existing receive/issue workflows, existing identifiers, no QR
  redesign, exactly three application roles) and treats PR20/PR21/PR22
  as inputs, not reimplementation — no second importer, no second
  reconciliation engine, no replay of `LegacyEquipmentEvent` into
  `BorrowTransaction`, no recomputation of historical truth by fuzzy
  matching. Per this repository's self-referential-governance
  discipline, the design document and every governance file this PR
  touches describe PR23A's own status as **"in progress, not yet
  merged"** — never "PR23A complete." **Legacy history replay is
  explicitly rejected as the mechanism for establishing current live
  equipment state or reconstructing open `BorrowTransaction` rows at
  cutover** — PR21's event-first architecture deliberately separates
  immutable historical evidence from current operational truth, and the
  design document preserves that separation rather than collapsing it
  for cutover convenience. Six Owner Decisions are identified
  (OD-PR23-1 through OD-PR23-6: source-of-truth transition strategy,
  current-state/open-transaction migration method, freeze-window
  policy, Go/No-Go and rollback authorization, rollback boundary, and
  persisted cutover-evidence model/pilot scope) and none is resolved
  unilaterally by this PR — each is escalated with Question/Options/
  Trade-offs/Recommendation/Consequence-if-unresolved, and no PR23B+
  implementation slice may begin against an unresolved Owner Decision
  that materially affects its own architecture. OD-PR22-6's completion
  threshold and OD-PR22-7's three-boundary temporal model are read as
  binding inputs, not reopened or loosened.
- **Status:** Draft, **not merged, PR23A implementation in progress**.
  This entry documents work in progress, not completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23A implementation task's own binding specification;
  the PR23A GitHub PR description.

## 2026-08-25 — PR23A Fix Round 1: correct the PR23B+ implementation authorization gate to fail-closed

- **Decision/record:** An independent review of GitHub PR #122 (head
  `9b55b03551697400eaa418f58bf7bd50d6f2bf19`) found that
  `docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27's opening sentence
  named only OD-PR23-1 and OD-PR23-2 as the Owner Decisions gating
  PR23B+, while the document's own §26 defines OD-PR23-3 (Go/No-Go and
  rollback authorization), OD-PR23-4 (rollback boundary), OD-PR23-5
  (pilot scope), and OD-PR23-6 (persisted evidence model) as additional
  implementation-shaping decisions each proposed PR23B–F slice actually
  depends on. This under-scoped §27's authorization gate relative to
  the stricter rule already stated correctly elsewhere in this PR's own
  governance updates (`knowledge/CONTEXT.md`: "identifies six Owner
  Decisions ... that must be resolved before any PR23B+ slice begins
  implementation").
- **Fix:** §27 now opens with an explicit fail-closed authorization
  gate: no PR23B+ implementation slice may begin until all six Owner
  Decisions (OD-PR23-1 through OD-PR23-6) are resolved, since under the
  current governance contract all six are unresolved
  implementation-shaping decisions. Each proposed slice (PR23B–F) now
  carries an explicit "*Depends on:*" line naming the specific Owner
  Decisions that shape its own scope, as explanatory rationale only —
  not as a claim that resolving a slice's named subset alone authorizes
  that slice to begin. §29's acceptance criteria gained one bullet
  restating the fail-closed rule explicitly. No Owner Decision's
  substance (question, options, trade-offs, recommendation) was
  reopened or changed — all six remain exactly as stated, unresolved,
  pending Owner approval.
- **Scope:** `docs/design/PR23_CUTOVER_READINESS_PLAN.md` only.
  `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, `knowledge/CONTEXT.md`,
  and `knowledge/PROJECT_MEMORY.md` were inspected and already state the
  strict "all six" gate correctly — left unchanged to avoid churn. Zero
  `backend/**`, `frontend/**`, `alembic/**`, or `tests/**` file touched;
  no PR23B+ implementation started.
- **Status:** Draft, **not merged, PR23A implementation in progress**
  (Fix Round 1).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the independent review finding on GitHub PR #122's head
  `9b55b03551697400eaa418f58bf7bd50d6f2bf19`; the PR23A Fix Round 1
  task's own binding specification.

## 2026-08-25 — GitHub PR #122 merged; new authoritative baseline adopted; PR23A fully complete

- **Decision/record:** GitHub PR #122 ("PR23A — Cutover Readiness
  Architecture & Operational Design") merged via squash merge. Real
  squash-merge SHA `7ca9c87b4c525a1835403dac5d08e6e1be79d33b`, sole
  parent `527ffc48966d7e5cda16a869f0ae464de8b7512a` (GitHub PR #121,
  PR22G, the prior baseline). Final Merge Gate verification performed
  before merge: exact reviewed head confirmed current
  (`01af390a44abb837d25011b330ae9d26a4d665cf`, after Fix Round 1's
  correction to the §27 implementation-authorization gate), CI green
  6/6 on that exact head, zero reviews and zero comments, Draft
  promoted to Ready for review, re-checked immediately before merge.
  Post-merge, tree identity between the reviewed feature-branch head
  and the squash commit was independently verified
  (`git diff 01af390a...7ca9c87b4c... --stat` empty), and sole
  parentage was independently verified
  (`git cat-file -p 7ca9c87b4c...` shows exactly one `parent` line,
  `527ffc48966d7e5cda16a869f0ae464de8b7512a`). Per this repository's
  standing process, no separate "baseline adoption" PR is created —
  `7ca9c87...` became authoritative immediately upon merge, folded into
  the next PR that legitimately touches these governance files (the
  PR23 Owner Decision Closure round, recorded below).
- **Consequence:** With GitHub PR #122 merged, **PR23A (Cutover
  Readiness Architecture & Operational Design) is fully complete**,
  producing `docs/design/PR23_CUTOVER_READINESS_PLAN.md` and six Owner
  Decisions (OD-PR23-1 through OD-PR23-6) requiring Owner approval
  before any PR23B+ implementation slice begins.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121.
- **Source:** GitHub PR #122 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-25 — PR23 Owner Decision Closure: OD-PR23-1 through OD-PR23-6 Owner-approved

- **Decision/record:** The Repository Owner approved all six PR23
  Owner Decisions raised by the merged PR23A design
  (`docs/design/PR23_CUTOVER_READINESS_PLAN.md` §26), per Recommendation
  in each case ("อนุมัติ OD-PR23-1 ถึง OD-PR23-6 ตาม Recommendation"),
  with an explicit Owner clarification for OD-PR23-5. This closure
  round is recorded on branch `docs/pr23-owner-decision-closure`,
  based on baseline `7ca9c87b4c525a1835403dac5d08e6e1be79d33b` (GitHub
  PR #122, the entry above). Scope: documentation/governance only —
  `docs/design/PR23_CUTOVER_READINESS_PLAN.md` (§26 status/approved-
  choice updates, §27 gate wording, header), `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, `knowledge/CONTEXT.md`,
  `knowledge/PROJECT_MEMORY.md`, `knowledge/CHANGE_HISTORY.md` (one
  appended dated update note), and this log. Zero `backend/**`,
  `frontend/**`, `alembic/**`, or `tests/**` file touched; no PR23B+
  implementation started; no pilot started; no cutover performed.
- **Approved choices:**
  - **OD-PR23-1** (source-of-truth transition): hard cutover (Option
    A) — legacy AppSheet becomes read-only for operational users after
    cutover, the new system becomes sole operational writer, a short
    controlled freeze window is used during final cutover validation
    (exact duration/date remain operational inputs), uncontrolled
    dual-write is not permitted.
  - **OD-PR23-2** (current-state/open-transaction handling): manual/
    physical verification of current equipment state (Gate E); no
    automated `LegacyEquipmentEvent` replay into live
    `BorrowTransaction`; confirmed outstanding equipment is represented
    via the approved manual cutover procedure, preserving provenance
    and avoiding duplicate OPEN transactions.
  - **OD-PR23-3** (Go/No-Go and rollback authorization): no fourth
    application role; the existing `administrator` role remains the
    application authorization mechanism; final Go/No-Go accountability
    is operational governance, recordable separately from application
    role semantics.
  - **OD-PR23-4** (rollback boundary): the before/after-first-accepted-
    real-production-transaction boundary — full rollback permitted
    before that point per the approved runbook, controlled forward-fix
    the default strategy after it; no silent movement of operational
    transactions between systems.
  - **OD-PR23-5** (pilot scope) — **Owner-clarified**: Pilot Ward is
    selected from existing Ward/department master data corresponding to
    the legacy `แผนกที่ยืม` value (used only as a resolution reference,
    never to auto-create a new Ward record); Pilot starts with one
    controlled Ward; Pilot duration is not a fixed number of calendar
    days (explicitly not "5 working days") — Pilot ends on operational
    acceptance criteria (successful login/authorized operation, BCM
    lookup, QR lookup, a successful Issue to the Pilot Ward, correct
    first-receiving-Ward recorded, correct Transaction History, at
    least one complete Issue→Receive cycle, usable Receive producing
    `AVAILABLE_AT_POOL`, defective Receive validated only on a genuine
    defective case — never manufactured to complete Pilot criteria — no
    unresolved Critical/Blocking defect, and operational Owner
    fit-for-replacement confirmation); Pilot does not require every
    issued device to be returned first; the system records only the
    first receiving Ward per transaction — later Equipment Pool → Ward
    A → Ward B → Equipment Pool movement is explicitly **not** a
    tracked V1 transfer workflow (no transfer endpoint, table, state,
    lifecycle state, or UI).
  - **OD-PR23-6** (persisted cutover evidence model): Option 2 — a
    backend-persisted immutable Cutover Readiness evidence model
    (persisted readiness snapshot/run, immutable Go/No-Go/sign-off
    record, freshness/concurrency protection, permanent audit/
    provenance references), reusing PR22's proven patterns where
    appropriate without tight coupling; the actual schema/migration/
    service/API implementation remains genuine PR23B+ scope, not
    implemented by this closure round.
- **Fail-closed gate while this PR is open:** `docs/design/
  PR23_CUTOVER_READINESS_PLAN.md` §27 now states: "OD-PR23-1 through
  OD-PR23-6 are Owner-approved in the proposed PR23 Owner Decision
  Closure (§26); PR23B remains blocked until that closure PR itself
  merges." This entry does **not** claim this closure PR itself is
  merged while it remains open on its own branch — the self-
  referential-governance discipline applied throughout PR22G and PR23A
  applies here too. Once this closure PR's own real squash SHA is
  known post-merge, PR23B becomes eligible to start from it, governed
  by §27 together with the approved choices recorded above. No Owner
  Decision's substance was reopened, reinterpreted, or extended beyond
  the approved choice recorded for it.
- **CHANGE_HISTORY.md:** one dated update note appended to the existing
  Roadmap-PR21-complete historical paragraph's own prior "Update
  (2026-08-24, ...)" note, correcting it to reflect PR22G's merge,
  PR23A's merge, and this closure round — consistent with this file's
  established append-only-dated-update convention; the original
  historical sentences were left untouched.
- **Status:** Draft, **not merged, PR23 Owner Decision Closure
  implementation in progress**. This entry documents work in progress
  (the closure PR itself), not the closure PR's own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23 Owner Decision Closure task's own binding
  specification, including the Repository Owner's explicit approval
  statement and OD-PR23-5 clarification; the PR23 Owner Decision
  Closure GitHub PR description.

## 2026-08-25 — GitHub PR #123 merged; new authoritative baseline adopted; PR23 Owner Decision Closure fully complete

- **Decision/record:** GitHub PR #123 ("PR23 Owner Decision Closure")
  merged via squash merge. Real squash-merge SHA
  `22ec7a25d686b0cd37d2a366172cb31a49eebff8`, sole parent
  `7ca9c87b4c525a1835403dac5d08e6e1be79d33b` (GitHub PR #122, PR23A, the
  prior baseline). Final Merge Gate verification performed before
  merge: exact reviewed head confirmed current
  (`59b072c029c1550bed6cfe98f1e0b98e832cbb61`), CI green 6/6 on that
  exact head, zero reviews and zero comments, Draft promoted to Ready
  for review, re-checked immediately before merge. Post-merge, tree
  identity between the reviewed feature-branch head and the squash
  commit was independently verified (`git diff
  59b072c0...22ec7a25d6... --stat` empty), and sole parentage was
  independently verified (`git cat-file -p 22ec7a25d6...` shows exactly
  one `parent` line, `7ca9c87b4c525a1835403dac5d08e6e1be79d33b`). Per
  this repository's standing process, no separate "baseline adoption"
  PR is created — `22ec7a25...` became authoritative immediately upon
  merge, folded into PR23B (the next PR that legitimately touches these
  governance files, recorded below).
- **Consequence:** With GitHub PR #123 merged, all six Owner Decisions
  OD-PR23-1 through OD-PR23-6 are RESOLVED / OWNER APPROVED, and the
  fail-closed PR23B+ implementation-authorization gate at
  `docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27 is released. PR23B
  (Cutover Readiness Evidence Foundation) is now eligible to begin from
  this baseline.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122.
- **Source:** GitHub PR #123 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-25 — PR23B (Cutover Readiness Evidence Foundation) implementation started — in progress, not merged

- **Decision/record:** PR23B implementation started from baseline
  `22ec7a25d686b0cd37d2a366172cb31a49eebff8` (GitHub PR #123), on branch
  `feature/pr23b-cutover-readiness-foundation`. PR23B implements the
  backend-persisted immutable Cutover Readiness evidence foundation
  approved by OD-PR23-6 (Option 2): a new `CutoverReadinessRun` model
  (`backend/app/models/cutover_readiness.py`), an additive Alembic
  migration (`0021_cutover_readiness`, empirically verified against a
  freshly-migrated PostgreSQL 16 database with a fail-closed catalog-
  convergence check, upgrade/downgrade round-trip confirmed), a CRUD
  module enforcing evidence-reference integrity and forward-only
  supersession, minimal Administrator-only API routes under
  `/api/v1/cutover-readiness-runs`, new exception classes and audit
  action constants, and two backend test suites (schema/constraint
  tests and API tests). Evidence references persisted: Equipment Master
  import source (PR20), legacy migration authority (PR21), governed
  temporal coverage (OD-PR22-7), legacy reconciliation run and sign-off
  (PR22), current-state verification metadata, and an optional Pilot
  Ward reference (FK-only, no raw `แผนกที่ยืม` text storage, no
  pilot-only Ward table, no Ward-to-Ward transfer tracking).
- **Explicit non-scope, per the PR23B task's own binding
  specification:** PR23B implements **no** readiness-gate evaluation
  (Gates A–G), **no** BLOCKER/WARNING/INFO classification, **no**
  Go/No-Go decision or sign-off logic, **no** frontend, and **no**
  mutation of `Equipment`/`BorrowTransaction`/`LegacyEquipmentEvent`.
  `CutoverReadinessRun.status = 'completed'` means only that an
  immutable evidence snapshot was successfully captured — never "ready
  for cutover," "Go approved," or "production ready." This distinction
  is documented directly in the model's own module docstring, the CRUD
  module's docstring, and the API endpoint's docstring.
- **Status:** Draft, **not merged, PR23B implementation in progress**.
  This entry documents work in progress; it does not describe PR23B's
  own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23B (Cutover Readiness Evidence Foundation) task's
  own binding specification, including the six approved Owner
  Decisions it conforms to and its PR scope guard.

## 2026-08-25 — PR23B Fix Round 1: server-derive migration head, bind evidence provenance chain

- **Decision/record:** Independent review of PR23B (GitHub PR #124) at
  head `6ccfd961f87e70e46e09da6b2d60bf8dbdb81d31` found two P1
  evidence-integrity findings, both fixed at head
  `4171de2650917e89d46e8a432bd2043f8c57c129`: (1) `database_migration_
  head` was accepted from `RunCreateRequest`'s own request body and
  persisted directly, letting a caller record an arbitrary string as
  trusted schema-state evidence -- fixed by removing the field from
  both request DTOs entirely (`model_config = {"extra": "forbid"}`)
  and always reading it server-side from `alembic_version` via a new
  `get_current_database_migration_head` helper, failing closed
  (`CUTOVER_READINESS_DATABASE_MIGRATION_HEAD_UNAVAILABLE`, 503) if
  the database's own current revision cannot be established as
  exactly one row; (2) completion validated that every evidence
  reference existed but never that the whole provenance chain
  (`MigrationAuthority -> Coverage -> ReconciliationRun -> SignOff`)
  was internally consistent, permitting an immutable snapshot to mix
  evidence from two unrelated chains while every individual id still
  resolved to a real row -- fixed by adding `coverage.migration_
  authority_id == legacy_migration_authority_id` and `reconciliation_
  run.coverage_id == legacy_coverage_id` checks alongside the
  pre-existing sign-off/run pairing check, all inside the same
  completion transaction. No migration was added. 5 new/rewritten
  tests added (client-supplied-migration-head rejection, migration-
  head-unavailable fail-closed with zero/multiple `alembic_version`
  rows, both provenance-chain mismatch cases with no-partial-
  completion verification).
- **Status:** Merged as part of GitHub PR #124 (see the entry below).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23B Fix Round 1 task's own binding specification
  (independent review findings) and its required 38-item final report.

## 2026-08-25 — GitHub PR #124 merged; new authoritative baseline adopted; PR23B fully complete

- **Decision/record:** GitHub PR #124 ("PR23B — Cutover Readiness
  Evidence Foundation") merged via squash merge. Real squash-merge SHA
  `833f6758a93a78398207d64fbefa65ff2802cf46`, sole parent
  `22ec7a25d686b0cd37d2a366172cb31a49eebff8` (GitHub PR #123, PR23
  Owner Decision Closure, the prior baseline). Final Merge Gate
  verification performed before merge: exact reviewed head confirmed
  current (`4171de2650917e89d46e8a432bd2043f8c57c129`, after Fix Round
  1's two P1 fixes above), CI green 6/6 on that exact head, zero
  reviews and zero comments, Draft promoted to Ready for review,
  re-checked immediately before merge. Post-merge, tree identity
  between the reviewed feature-branch head and the squash commit was
  independently verified (`git diff 4171de2...833f6758a9... --stat`
  empty), and sole parentage was independently verified (`git cat-file
  -p 833f6758a9...` shows exactly one `parent` line,
  `22ec7a25d686b0cd37d2a366172cb31a49eebff8`). Per this repository's
  standing process, no separate "baseline adoption" PR is created --
  `833f6758...` became authoritative immediately upon merge, folded
  into PR23C (the next PR that legitimately touches these governance
  files, recorded below).
- **Consequence:** With GitHub PR #124 merged, **PR23B (Cutover
  Readiness Evidence Foundation) is fully complete** -- the persisted,
  immutable `CutoverReadinessRun` evidence model OD-PR23-6 approved now
  exists, hardened against client-spoofed migration-head evidence and
  cross-wired evidence provenance chains. PR23C (Readiness Gate
  Evaluation) is now eligible to begin from this baseline.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123.
- **Source:** GitHub PR #124 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-25 — PR23C (Readiness Gate Evaluation) implementation started — in progress, not merged

- **Decision/record:** PR23C implementation started from baseline
  `833f6758a93a78398207d64fbefa65ff2802cf46` (GitHub PR #124), on
  branch `feature/pr23c-readiness-evaluation`. PR23C implements the
  read-only readiness-gate evaluation service the design document
  (§12/§13/§27) describes: `app.services.cutover_readiness_gates.
  evaluate_gates` evaluates Gates A-F against one already-`completed`
  `CutoverReadinessRun`'s persisted evidence (PR23B), returning
  BLOCKER/WARNING/INFO items, surfaced via a new read-only
  `GET /api/v1/cutover-readiness-runs/{run_id}/gate-evaluation`
  endpoint (`VIEW_AND_REPORT_ROLES`, mirroring PR22's own
  `.../sign-off` sibling-endpoint precedent). Gate A's own migration-
  head freshness sub-check and Gate D's own reconciliation-supersession/
  version-freshness sub-checks reuse PR23B's own evidence exactly
  (`get_current_database_migration_head`, `supersedes_run_id`,
  `run_version_at_signoff`) rather than re-deriving anything PR20/21/22
  already own. Sub-items with no corresponding persisted evidence
  anywhere in this schema (required PRs merged, CI status, production
  configuration, backup/restore procedure, staff training, manual
  QR-workflow verification, the issue/receive smoke test) are
  represented as explicit `manual_attestation_required` WARNING items,
  never a fabricated automated pass. No migration, no persisted gate/
  decision model (per design §13's own instruction), no Go/No-Go
  decision (Gate G remains PR23D's own scope), and no frontend.
- **Status:** Draft, **not merged, PR23C implementation in progress**.
  This entry documents work in progress; it does not describe PR23C's
  own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23C (Readiness Gate Evaluation) task's own binding
  specification, including the exact repository-defined PR23C scope
  (`docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27) it conforms to.

## 2026-08-25 — PR23C Fix Round 1: Gate B dataset-type check, both at the evaluator and the PR23B completion boundary

- **Decision/record:** An independent review of PR #125 found that
  Gate B's evaluator (`_evaluate_gate_b` in
  `app.services.cutover_readiness_gates`) checked only
  `ImportSession.status == "completed"` for the run's
  `equipment_master_import_source_id`, never verifying
  `ImportSession.dataset_type == "equipment_master"` -- so a
  cross-wired `legacy_transaction_history` import source could pass as
  Equipment Master evidence. Per explicit instruction, the fix was made
  at **both** layers, not evaluator-only: (1) Gate B's evaluator now
  raises a new BLOCKER code `GATE_B_WRONG_DATASET_TYPE` when the
  dataset type does not match; (2) `app.crud.cutover_readiness.
  _validate_evidence` (the PR23B completion-boundary function that
  validates evidence at `complete_readiness_run` time) was hardened
  with the identical dataset-type check, reusing
  `CutoverReadinessEvidenceInvalidError` rather than a new exception
  class -- so a `CutoverReadinessRun` can never even reach `completed`
  status with semantically-wrong evidence in the first place, closing
  the gap the reviewer identified: fixing only the evaluator would have
  left the system able to persist a `completed` run with wrong evidence
  and only discover the defect later at read/evaluate time, a weaker
  evidence foundation than intended. Two regression tests were added to
  `tests/test_pr23c_readiness_gate_evaluation.py`, both independently
  confirmed (via `git stash`) to fail against the pre-fix code and pass
  after the fix. A same-class review of every other typed evidence
  reference in `_validate_evidence` and the gate evaluators found no
  other instance of this bug class. Full backend suite: 1923 passed.
- **Consequence:** Gate B and the PR23B completion boundary now share
  one hardened dataset-type contract; a `CutoverReadinessRun` cannot be
  completed with a cross-wired import source, and Gate B's own
  evaluation cannot be fooled by one either, regardless of how it
  entered the row.
- **Status:** Fix Round 1 merged as part of GitHub PR #125 (see the
  merge entry below); this entry is historical from the moment it is
  written.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the independent-review finding on PR #125 and the
  reviewer's own explicit instruction to fix both the evaluator and the
  PR23B completion boundary, not evaluator-only.

## 2026-08-26 — GitHub PR #125 merged; new authoritative baseline adopted; PR23C fully complete

- **Decision/record:** GitHub PR #125, "PR23C — Readiness Gate
  Evaluation" (including Fix Round 1's Gate B dataset-type hardening),
  squash-merged into `claude/medical-equipment-pool-0c7fz0` on top of
  `833f6758a93a78398207d64fbefa65ff2802cf46` (GitHub PR #124, PR23B).
  Final Merge Gate: reviewed feature-branch head confirmed current
  (`7022f01a90f45c873995a4f57126224025e4e739`, after Fix Round 1's two
  fixes above), CI green 6/6 on that exact head, zero reviews and zero
  comments, Draft promoted to Ready for review, re-checked immediately
  before merge (`mergeable_state: clean`). Post-merge, tree identity
  between the reviewed feature-branch head and the squash commit was
  independently verified (`git diff 7022f01a9...c10f5082f... --stat`
  empty), and sole parentage was independently verified (`git cat-file
  -p c10f5082f...` shows exactly one `parent` line,
  `833f6758a93a78398207d64fbefa65ff2802cf46`). Per this repository's
  standing process, no separate "baseline adoption" PR is created --
  `c10f5082...` became authoritative immediately upon merge, folded
  into PR23D (the next PR that legitimately touches these governance
  files, recorded below).
- **Consequence:** With GitHub PR #125 merged, **PR23C (Readiness Gate
  Evaluation) is fully complete** -- the read-only Gates A-F
  BLOCKER/WARNING/INFO evaluation service and endpoint now exist,
  hardened against the Gate B cross-wired-evidence defect Fix Round 1
  corrected. PR23D (Go/No-Go Decision + Current-State Re-Issue Support)
  is now eligible to begin from this baseline.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123/#124.
- **Source:** GitHub PR #125 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-26 — PR23D (Go/No-Go Decision + Current-State Re-Issue Support) implementation started — in progress, not merged

- **Decision/record:** PR23D implementation started from baseline
  `c10f5082fdc5cb7fd66615fe25516a4982297026` (GitHub PR #125), on
  branch `feature/pr23d-go-no-go-decision`. PR23D implements Gate G
  (§12/§13 of the design document): an immutable
  `CutoverGoNoGoDecision` evidence record (mirroring PR22E's
  `LegacyReconciliationSignOff` model shape), backed by additive
  migration `0022_cutover_go_no_go_decision`
  (`UNIQUE(cutover_readiness_run_id)`, `CHECK (decision IN ('GO',
  'NO_GO'))`, `FK ... ON DELETE RESTRICT`), surfaced via
  `POST/GET /api/v1/cutover-readiness-runs/{run_id}/decision`
  (Administrator-only mutation, broad read access -- no new role).
  Recording a decision always performs a **fresh** re-evaluation of
  Gates A-F at decision time via `app.services.cutover_readiness_gates.
  evaluate_gates` (never a cached or client-supplied evaluation): `GO`
  is rejected with `CUTOVER_DECISION_BLOCKED_BY_READINESS` if any live
  BLOCKER exists, and with `CUTOVER_DECISION_WARNINGS_NOT_ACKNOWLEDGED`
  if any live WARNING code is not present in the caller's
  `acknowledged_warning_codes` (the backend stores its own
  canonical, sorted, live-warning-code set, never the raw client
  payload); `NO_GO` never requires readiness success or warning
  acknowledgement. `app.crud.cutover_readiness.create_go_no_go_decision`
  follows PR22E's own proven lock-order/transaction discipline: lock
  the run `FOR UPDATE` first, validate `status == "completed"`
  (`CUTOVER_DECISION_REQUIRES_COMPLETED_RUN`), validate the run has not
  itself been superseded (`CUTOVER_DECISION_RUN_SUPERSEDED` -- a new
  check distinct from Gate D's own `LegacyReconciliationRun`
  supersession check), validate `expected_version`
  (`CUTOVER_DECISION_STALE_VERSION`), re-evaluate gates, then insert the
  decision row inside a `db.begin_nested()` SAVEPOINT so a concurrent
  duplicate is rejected as a clean `CUTOVER_DECISION_ALREADY_EXISTS`
  (409) rather than a raw `IntegrityError`, proven by a genuine
  two-connection PostgreSQL concurrency test. The canonical audit write
  happens in the same transaction as the endpoint's single commit,
  mirroring PR22E's own shape exactly. No current-state re-issue write
  endpoint was added: inspection of the existing `POST /borrow` Issue
  workflow (`app.services.borrow_service`, `EquipmentNotAvailableError`
  duplicate-OPEN-transaction protection) confirmed it already satisfies
  every requirement the design document's re-issue scope describes --
  manual, per-equipment, staff-confirmed re-issue through the normal
  workflow, never a replay of `LegacyEquipmentEvent` history and never
  a bulk-created `BorrowTransaction`. Recording a `GO` decision performs
  no cutover action itself (no AppSheet disablement, no `Equipment`
  mutation, no migration execution, no Pilot start) -- evidence-
  recording only; actual cutover execution remains PR23F/operational-
  runbook scope. Gate A's migration-head check and Gate D's
  reconciliation-freshness check are reused verbatim from PR23C, never
  re-derived; PR23C Fix Round 1's Gate B dataset-type correction is
  preserved unchanged.
- **Status:** Draft, **not merged, PR23D implementation in progress**.
  This entry documents work in progress; it does not describe PR23D's
  own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23D (Go/No-Go Decision + Current-State Re-Issue
  Support) task's own binding specification, including the exact
  repository-defined PR23D scope
  (`docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27) it conforms to.

## 2026-08-26 — PR23D (Go/No-Go Decision + Current-State Re-Issue Support) merged — GitHub PR #126

- **Decision/record:** GitHub PR #126 ("PR23D — Go/No-Go Decision +
  Current-State Re-Issue Support") was taken through the Final Merge
  Gate and squash-merged. Fix Round 1 corrected a whole-schema
  RESTRICT-FK-count regression test
  (`test_migration_0013_fresh_database_all_foreign_keys_are_restrict`)
  that this PR's own migration `0022_cutover_go_no_go_decision`
  (two new `ON DELETE RESTRICT` foreign keys) had not yet been rolled
  into (`assert 80 == 78` on the CI run for commit `93315b5`; fixed by
  bumping the expected count to 80 and extending the test's own
  running per-migration commentary, committed as `1533b15`, verified
  green). Before merge: head was re-confirmed unchanged at
  `1533b15c106133a224c6aa646ac3661c5fbb6c88`, CI re-confirmed 6/6 green
  on that exact SHA, and reviews/comments/threads re-checked with no
  new findings. The PR was converted Draft → Ready; after Ready, head
  was re-confirmed unchanged, `mergeable_state: clean` was confirmed,
  and CI was re-confirmed 6/6 green. The PR was then squash-merged.
  The real squash-merge SHA is
  `2da80231d4f037136b291863e379e739aa2905dd`. Tree identity was
  independently verified (`git diff
  1533b15c106133a224c6aa646ac3661c5fbb6c88
  2da80231d4f037136b291863e379e739aa2905dd --stat` produced no
  output -- the squash commit's tree is byte-identical to the
  pre-merge branch head), and sole parentage was independently
  verified (the squash commit's sole parent is exactly
  `c10f5082fdc5cb7fd66615fe25516a4982297026`, GitHub PR #125, PR23C).
  Per this repository's standing process, no separate "baseline
  adoption" PR is created -- `2da80231...` became authoritative
  immediately upon merge, folded into PR23E (the next PR that
  legitimately touches these governance files, recorded below).
- **Consequence:** With GitHub PR #126 merged, **PR23D (Go/No-Go
  Decision + Current-State Re-Issue Support) is fully complete** --
  the immutable `CutoverGoNoGoDecision` evidence record (Gate G), its
  fresh Gates A-F re-evaluation at decision time, and confirmation
  that the existing `POST /borrow` Issue workflow already satisfies
  the design document's current-state re-issue requirements (no new
  write endpoint added) now all exist and are merged. PR23E (Frontend
  / Operator Workflow) is now eligible to begin from this baseline.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123/#124/#125.
- **Source:** GitHub PR #126 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-26 — PR23E (Frontend / Operator Workflow) implementation started — in progress, not merged

- **Decision/record:** PR23E implementation started from baseline
  `2da80231d4f037136b291863e379e739aa2905dd` (GitHub PR #126), on
  branch `feature/pr23e-cutover-readiness-frontend`. PR23E implements
  the Thai-first operator-facing frontend for the PR23B-D backend:
  a run list page and a run detail page presenting Gates A-F
  (BLOCKER/WARNING/INFO items, manual-attestation items) and the
  GO/NO_GO decision workflow, directly mirroring PR22F's own
  `ReconciliationListPage`/`ReconciliationRunDetailPage`/
  `ReconciliationSignOffDialog` patterns. The frontend never computes
  readiness, eligibility, or gate status itself -- it only reads and
  renders the backend's own `GET .../gate-evaluation` and
  `GET .../decision` responses verbatim, and the GO/NO_GO
  confirmation dialog submits exactly the four documented
  `DecisionCreateRequest` fields (`expected_version`, `decision`,
  `acknowledged_warning_codes`, `no_go_reason`) with no additional
  client-computed field. The decision action (both GO and NO_GO) is
  shown only under a fail-closed visibility rule requiring all of:
  Administrator role, a successfully loaded run, a successfully
  loaded gate evaluation, and a successfully loaded (and confirmed
  absent) existing decision -- mirroring PR22F Fix Round 1's own
  `canEditDisposition` fail-closed pattern. Only the exact
  `CUTOVER_DECISION_NOT_FOUND` error code is normalized to "no
  decision yet exists" inside the decision query; every other error
  (including `CUTOVER_READINESS_RUN_NOT_FOUND` or a network failure)
  surfaces as a genuine error state. Warning acknowledgement is
  presented as a checkbox list populated exclusively from the current
  gate-evaluation's live warning items -- there is no free-text input
  path for a warning code, so `acknowledged_warning_codes` can only
  ever contain codes the backend itself just reported as live. No
  run-creation or run-completion UI, and no new current-state
  re-issue write endpoint or page, were added -- the Gate E card links
  to the existing `/borrow` route only. No backend files, migrations,
  or error codes were changed; this PR is frontend-only plus this
  governance sync.
- **Status:** Draft, **not merged, PR23E implementation in progress**.
  This entry documents work in progress; it does not describe PR23E's
  own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23E (Frontend / Operator Workflow) task's own
  binding specification, including the exact repository-defined
  PR23E scope (`docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27) it
  conforms to.

## 2026-08-26 — PR23E (Frontend / Operator Workflow) merged — GitHub PR #127

- **Decision/record:** GitHub PR #127 ("PR23E — Cutover Readiness
  Frontend / Operator Workflow") was taken through the Final Merge
  Gate and squash-merged. Before merge: head was confirmed unchanged
  at `d2ebb8ed95807cdbd15fdfac3a50165179eb170d`, CI confirmed 6/6 green
  on that exact SHA, and reviews/comments/threads confirmed as
  zero -- no new findings. The PR was converted Draft -> Ready; after
  Ready, head was re-confirmed unchanged, `mergeable_state: clean` was
  confirmed, and CI was re-confirmed 6/6 green. The PR was then
  squash-merged. The real squash-merge SHA is
  `8644536403eeec269e6dadf835f1bda3844b6cce`. Tree identity was
  independently verified (`git diff
  d2ebb8ed95807cdbd15fdfac3a50165179eb170d
  8644536403eeec269e6dadf835f1bda3844b6cce --stat` produced no
  output -- the squash commit's tree is byte-identical to the
  pre-merge branch head), and sole parentage was independently
  verified (the squash commit's sole parent is exactly
  `2da80231d4f037136b291863e379e739aa2905dd`, GitHub PR #126, PR23D).
  Per this repository's standing process, no separate "baseline
  adoption" PR is created -- `8644536...` became authoritative
  immediately upon merge, folded into PR23F (the next PR that
  legitimately touches these governance files, recorded below).
- **Consequence:** With GitHub PR #127 merged, **PR23E (Frontend /
  Operator Workflow) is fully complete** -- the Thai-first operator UI
  (run list, run detail, Gates A-F presentation, GO/NO_GO decision
  workflow) over the already-merged PR23B-D backend now exists and is
  merged, completing every implementation slice of Roadmap PR23 except
  PR23F. PR23F (Cutover Runbook + Final Governance Close-out) is now
  eligible to begin from this baseline.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123/#124/#125/#126.
- **Source:** GitHub PR #127 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-26 — PR23F (Cutover Runbook + Final Governance Close-out) implementation started — in progress, not merged

- **Decision/record:** PR23F implementation started from baseline
  `8644536403eeec269e6dadf835f1bda3844b6cce` (GitHub PR #127), on
  branch `docs/pr23f-cutover-runbook-governance`. PR23F is
  **documentation-only**: it adds one authoritative operational runbook
  (`docs/runbooks/PR23_CUTOVER_RUNBOOK.md` -- Thai-first for
  operator-facing instructions, English for technical
  identifiers/error codes where precision matters) covering the
  contact/responsibility matrix, execution-time fields, freeze-window
  rules, the T0-T4 procedure, the Gates A-F review procedure, the Gate
  G / Go-No-Go procedure (GO checklist, NO-GO procedure), the
  pre-/post-first-production-transaction rollback boundary (OD-PR23-4),
  the first-production-transaction marker, the manual current-state
  re-issue procedure (OD-PR23-2), the Pilot procedure and exit criteria
  (OD-PR23-5), the Ward-transfer clarification, post-cutover
  validation, the Production Readiness distinction (explicitly
  **not** claiming backup/restore rehearsal or a selected production
  deployment target are resolved -- both remain genuinely open
  operational/infrastructure items per
  `docs/audits/04-consolidated-implementation-plan.md` §14 item 7 and
  `docs/ARCHITECTURE_DECISIONS.md` "Managed deployment preferred"),
  the communication plan, the cutover evidence record template, and
  security/PHI handling rules. It plus this governance sync -- marking
  PR23D "Implemented" (already recorded, PR23D merged) and PR23E
  "Implemented" in `docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27,
  and syncing the current baseline across `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, `knowledge/CONTEXT.md`, and
  `knowledge/PROJECT_MEMORY.md` -- is PR23F's **entire** file surface.
  **No backend, frontend, migration, or test file was touched.** No new
  Owner Decision was created; every operational blank in the runbook
  (date, contact, freeze duration, actual Pilot Ward) is an execution
  input, never a new architecture decision. This runbook explicitly
  does not, and cannot, claim that Pilot has been executed, that
  Production cutover has occurred, that AppSheet has actually been
  made read-only, that UAT/Pilot/Production sign-off has been
  obtained, that a production deployment target has been selected, or
  that backup/restore has been successfully rehearsed -- those remain
  real operational execution activities outside this PR's (and any
  documentation PR's) scope to fabricate.
- **Status:** Draft, **not merged, PR23F implementation in progress**.
  This entry documents work in progress; it does not describe PR23F's
  own completion, and it does not describe Roadmap PR23 as complete --
  Roadmap PR23 closes only when this PR merges.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR23F (Cutover Runbook + Final Governance
  Close-out) task's own binding specification, including the exact
  repository-defined PR23F scope
  (`docs/design/PR23_CUTOVER_READINESS_PLAN.md` §27) it conforms to.

## 2026-08-26 — PR23F (Cutover Runbook + Final Governance Close-out) merged — GitHub PR #128 — Roadmap PR23 fully implementation-complete

- **Decision/record:** GitHub PR #128 ("PR23F — Cutover Runbook +
  Final Governance Close-out") was taken through the Final Merge Gate
  and squash-merged. Before merge: head was confirmed unchanged at
  `dcaac117ca6a4bdbf94bdc1dd727f0e2b98594c4`, CI confirmed 6/6 green on
  that exact SHA, and reviews/comments/threads confirmed as zero -- no
  new findings. The PR was converted Draft -> Ready; after Ready, head
  was re-confirmed unchanged, `mergeable_state: clean` was confirmed,
  and CI was re-confirmed 6/6 green. The PR was then squash-merged. The
  real squash-merge SHA is `f35fe716d57c51042d86a661657f679799b6a9e3`.
  Tree identity was independently verified (`git diff
  dcaac117ca6a4bdbf94bdc1dd727f0e2b98594c4
  f35fe716d57c51042d86a661657f679799b6a9e3 --stat` produced no output
  -- the squash commit's tree is byte-identical to the pre-merge branch
  head), and sole parentage was independently verified (the squash
  commit's sole parent is exactly
  `8644536403eeec269e6dadf835f1bda3844b6cce`, GitHub PR #127, PR23E).
  Per this repository's standing process, no separate "baseline
  adoption" PR is created -- `f35fe716...` became authoritative
  immediately upon merge, folded into the Production Deployment &
  Go-Live Architecture Planning round (the next PR that legitimately
  touches these governance files, recorded below).
- **Consequence:** With GitHub PR #128 merged, **PR23F is fully
  complete** -- the authoritative operational cutover runbook
  (`docs/runbooks/PR23_CUTOVER_RUNBOOK.md`) now exists, and **Roadmap
  PR23 (Cutover Readiness) as a whole is now fully implementation-
  complete** — PR23A through PR23F are all merged. This is capability/
  documentation completion only: real Pilot execution, Production
  cutover, AppSheet's actual read-only transition, a selected
  production deployment target, and a rehearsed backup/restore
  procedure have **not** occurred and are not claimed to have occurred
  by this entry.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123/#124/#125/#126/#127.
- **Source:** GitHub PR #128 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git cat-file` output).

## 2026-08-26 — Production Deployment & Go-Live Architecture Planning round started — in progress, not merged

- **Decision/record:** This planning round started from baseline
  `f35fe716d57c51042d86a661657f679799b6a9e3` (GitHub PR #128), on
  branch `docs/production-deployment-go-live-architecture`. It is
  **design/architecture/Owner-Decision-raising only** -- no
  `backend/**`, `frontend/**`, `alembic/**`, or `tests/**` file was
  touched, and no production infrastructure, credential, DNS record,
  or cloud account was created or mutated. It adds
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`, the
  architecture design document for Roadmap PR24 ("Go-live /
  deployment" -- previously named only as a one-line placeholder in
  `docs/audits/04-consolidated-implementation-plan.md` Part D, with no
  prior architecture, scope, or acceptance criteria, exactly as "PR23
  -- Cutover Readiness" existed only as a placeholder before PR23A).
  The document: (1) inspects the current runtime deployment state
  (`docker-compose.yml`/`docker-compose.prod.yml`, both Dockerfiles,
  `backend/app/core/config.py`'s already-implemented fail-closed
  production-secret guard, the existing `GET /api/v1/health` endpoint,
  `.github/workflows/ci.yml`'s PR-validation-only scope) and records
  two concrete findings: MinIO/S3 object storage is declared in
  configuration but has zero actual runtime usage anywhere in
  `backend/app` (all persisted file content lives in PostgreSQL as
  `BYTEA` via `ImportSourceBlob`), and the in-process APScheduler
  (`app/worker/scheduler.py`) has no leader-election guard, so running
  multiple workers/replicas as currently configured would duplicate
  the daily PM/CAL notification job; (2) compares four deployment
  architecture classes (managed application platform + managed
  PostgreSQL; managed VPS/VM with Docker Compose; hospital-managed/
  on-prem, evaluated only as a constraint comparison per this
  repository's own "Managed deployment preferred" decision; and
  Kubernetes/serverless, both explicitly not recommended) and
  recommends the managed-platform class without naming a commercial
  provider; (3) designs the network/access model, domain/TLS
  requirements, PostgreSQL/backup-restore/object-storage/Redis
  disposition, frontend/backend hosting, secret management, a safe
  admin-bootstrap procedure (replacing the current
  `backend/app/scripts/seed.py` hardcoded-credential mechanism, which
  is confirmed unsafe for production), CI/CD staging, environment
  topology (Development/Staging-UAT/Production, with Pilot running
  inside Production per OD-PR23-5's own already-approved model, not a
  separate Pilot environment), Alembic deployment procedure,
  application-version rollback (explicitly separate from PR23's own
  operational cutover rollback), observability gaps, security
  requirements, and UAT/Pilot/Production mapping onto
  `docs/runbooks/PR23_CUTOVER_RUNBOOK.md`'s own unchanged T0-T4
  procedure; (4) raises six Owner Decisions (OD-PR24-1 through
  OD-PR24-6: hosting architecture/provider selection, access/network
  model, backup RPO/RTO/retention, staging/Pilot environment topology,
  production domain/DNS ownership, production support/incident
  ownership) that gate any PR24 implementation slice, mirroring PR23's
  own fail-closed all-Owner-Decisions-before-implementation gate; and
  (5) proposes, but does not commit to, a PR24B-G implementation
  sequence, explicitly marked as a proposal subject to Owner approval.
  Folds in the PR23F merge/baseline governance sync (recorded above)
  since this is the next PR that legitimately touches these governance
  files.
- **Status:** Draft, **not merged, this planning round in progress**.
  This entry documents work in progress; it does not describe this
  round's own completion, and it does not claim any PR24
  implementation has started -- none has, and none may until the
  Owner Decisions above are resolved.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the Production Deployment & Go-Live Architecture
  Planning task's own binding specification, cross-checked against
  `docs/audits/04-consolidated-implementation-plan.md` Part D's own
  PR24 placeholder and `docs/ARCHITECTURE_DECISIONS.md`'s existing
  "Managed deployment preferred" constraint.

## 2026-08-26 — GitHub PR #129 merged; new authoritative baseline adopted; PR24 architecture round complete (including Fix Round 1)

- **Decision/record:** GitHub PR #129 ("Production Deployment &
  Go-Live Architecture Planning") merged via squash merge. Real
  squash-merge SHA `599478992de363e1eda2fe8005ff79d565dee76d`, sole
  parent `f35fe716d57c51042d86a661657f679799b6a9e3` (GitHub PR #128,
  PR23F, the current baseline before this merge) -- confirmed via
  `git log -1 --format=%P`. The final reviewed feature-branch head
  `37553ba43f1350335b9354b2f4f1f2e066d490ec` was independently verified
  tree-identical to the merged squash commit
  (`git diff 37553ba... 599478992... --stat` produced no output) and
  carried **zero reviews** and **zero comments** at merge time, with CI
  green 6/6 on that exact head. Before the Final Merge Gate, this PR
  went through **Fix Round 1**: an independent review found the
  original design incorrectly treated `GET /api/v1/health` as a safe,
  status-code-only production readiness probe, when the route always
  returns HTTP 200 regardless of its own DB/Redis dependency-check
  results. The fix added a dedicated `## 15A. Liveness vs. Readiness --
  Production Probe Contract` section (letter-suffixed to avoid
  renumbering 123 existing cross-references) that: separates liveness
  from readiness as non-interchangeable concerns; states normatively
  that the current health endpoint must not be relied upon as a
  readiness probe as-is; requires a dedicated fail-closed
  `GET /api/v1/ready`-style endpoint (recommended) or an equivalent
  status-semantics change plus a separate liveness signal; documents a
  body-aware fallback as an explicit non-preferred trade-off; and
  defines the required-dependency policy from this codebase's own
  actual fail-open behavior (PostgreSQL required, Redis must not by
  itself block readiness, per `backend/app/core/redis.py`'s own
  fail-open `cache_get`/`cache_set`/`is_refresh_token_valid` logic). A
  follow-up commit corrected one remaining stale cross-reference
  (`§14.5` -> the actual `§15A`) found by a repository-wide grep sweep.
  Zero `backend/**`, `frontend/**`, `alembic/**`, or `tests/**` file was
  touched by either the original round or Fix Round 1.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111/#112/#113/#115/#116/#117/#118/#119/#120/#121/#122/#123/#124/#125/#126/#127/#128.
- **Source:** GitHub PR #129 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git log` output).

## 2026-08-26 — PR24 Owner Decision Closure: OD-PR24-1 through OD-PR24-6 Owner-approved

- **Decision/record:** The Repository Owner approved all six PR24
  Owner Decisions raised by the merged PR24 design
  (`docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §28), with
  explicit approved choices for each rather than a blanket "per
  Recommendation" (unlike PR23's closure, several PR24 decisions had no
  Recommendation to approve -- OD-PR24-3 and OD-PR24-6 in particular
  were genuine Owner inputs with no repository-derivable default).
  This closure round is recorded on branch
  `docs/pr24-owner-decision-closure`, based on baseline
  `599478992de363e1eda2fe8005ff79d565dee76d` (GitHub PR #129, the entry
  above). Scope: documentation/governance only --
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` (header,
  §5/§9 in-text updates, §28 status/approved-choice updates, §29
  sequence update, plus 8 corrected stale `§27`->`§28` self-references
  discovered during this round's own required reading -- a pre-existing
  numbering error unrelated to Fix Round 1's own §15A insertion),
  `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`, `knowledge/CONTEXT.md`,
  `knowledge/PROJECT_MEMORY.md`, and this log. Zero `backend/**`,
  `frontend/**`, `alembic/**`, or `tests/**` file touched; no PR24B
  implementation started; no infrastructure provisioned; no pilot or
  production execution performed.
- **Approved choices:**
  - **OD-PR24-1** (hosting architecture/provider selection): Option A
    -- Managed Application Platform + Managed PostgreSQL, per
    Recommendation. Approves the architecture *class*, not a specific
    commercial provider; provider selection remains PR24B's own scope,
    provided it stays within this approved class.
  - **OD-PR24-2** (access/network model): public HTTPS with the
    existing application authentication, per Recommendation, as the
    baseline production access model; IP allowlisting optional future
    hardening; no VPN/native-client/hospital-network-only requirement
    unless a future decision changes this.
  - **OD-PR24-3** (backup RPO/RTO/retention): RPO <=1 hour, RTO <=4
    hours, 30-day retention -- targets only, a genuine Owner input with
    no Recommendation to approve. Production GO remains blocked until a
    real backup/restore rehearsal (PR24C) demonstrates the restore
    procedure meets the RTO target; no rehearsal has occurred and no
    claim is made that current infrastructure already satisfies these
    targets.
  - **OD-PR24-4** (Staging/UAT environment topology): three
    environments (Development, Staging/UAT, Production), per
    Recommendation -- no dedicated fourth Pilot environment; Pilot runs
    inside Production per OD-PR23-5's own already-approved model.
  - **OD-PR24-5** (production domain/DNS ownership): **fully resolved
    by an explicit hostname-deferral policy** -- not partially open.
    The Owner currently has no custom production domain; the approved
    policy is that the provider-supplied HTTPS hostname (OD-PR24-1) is
    sufficient for Staging and for PR24B -- it does **not** block
    PR24B. The concrete future production hostname is a
    **Production-Go-Live execution/configuration input**, not an
    unresolved architecture or Owner Decision: it must be selected,
    DNS-delegated, and TLS-validated before Production Go-Live, but
    supplying that value later under this already-approved policy does
    not reopen OD-PR24-5 and requires no further Owner approval unless
    it changes the underlying approved architecture itself. No domain
    name is invented, purchased, or configured by this closure round.
  - **OD-PR24-6** (production support/incident ownership): the project
    Owner is the Primary Technical/Support/Incident Owner, recorded as
    an ongoing *operational* responsibility -- not a new application
    role, authorization role, or database user type. After-hours/deputy
    coverage is not yet defined and is not fabricated; it remains a
    future explicit decision if and when needed.
- **Fail-closed gate while this PR is open:** `docs/design/
  PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §28 now states: "OD-PR24-1
  through OD-PR24-6 are Owner-approved above; ... no PR24 implementation
  slice may begin until this PR24 Owner Decision Closure round itself
  merges." This entry does **not** claim this closure PR itself is
  merged while it remains open on its own branch -- the
  self-referential-governance discipline applied throughout PR22G,
  PR23A, and the PR23 Owner Decision Closure round applies here too.
  Once this closure PR's own real squash SHA is known post-merge, PR24B
  becomes eligible to start from it, governed by §28 together with the
  approved choices recorded above. No Owner Decision's substance was
  reopened, reinterpreted, or extended beyond the approved choice
  recorded for it; the readiness/liveness probe contract (§15A) from
  Fix Round 1 is unchanged and not reopened.
- **CHANGE_HISTORY.md:** left unchanged this round -- a conscious
  decision, not an oversight. Its documented scope is conceptual
  (mental-model) changes, not per-PR-slice merge tracking (the same
  rationale recorded for PR22G and every governance round since); no
  entry was added there for the individual PR23 or PR24 slices either,
  and this closure round raises no new conceptual/mental-model change
  that isn't already covered by the design document itself.
- **Status:** Draft, **not merged, PR24 Owner Decision Closure
  implementation in progress**. This entry documents work in progress
  (the closure PR itself), not the closure PR's own completion.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR24 Owner Decision Closure task's own binding
  specification, including the Repository Owner's explicit approval
  statement and exact approved choices for each of the six Owner
  Decisions; the PR24 Owner Decision Closure GitHub PR description.

## 2026-08-27 — GitHub PR #130 merged; new authoritative baseline adopted; all six PR24 Owner Decisions complete

- **Decision/record:** GitHub PR #130 ("PR24 — Owner Decision Closure")
  merged via squash merge. Real squash-merge SHA
  `f64f7d148ba956adef43c5d363ad52680398541c`, sole parent
  `599478992de363e1eda2fe8005ff79d565dee76d` (GitHub PR #129, the
  current baseline before this merge) -- confirmed via `git log -1
  --format=%P`. The final reviewed feature-branch head
  `d66fd59cd0d0b4755ed923c85dfc365fd03ab1c2` was independently verified
  tree-identical to the merged squash commit (`git diff d66fd59...
  f64f7d1... --stat` produced no output) and carried **zero reviews**
  and **zero comments** at merge time, with CI green 6/6 on that exact
  head. Before the Final Merge Gate, this PR went through **Fix Round
  1**: an independent review found OD-PR24-5 marked `RESOLVED / OWNER
  APPROVED` while its own text said the underlying hostname question
  "remains genuinely open" -- an internal contradiction undermining the
  PR's own fail-closed gate. Fixed by resolving OD-PR24-5 via an
  explicit hostname-deferral policy: the policy itself (provider
  hostname acceptable for Staging/PR24B, custom hostname required
  before Production Go-Live, TLS mandatory throughout) is the
  resolution; the concrete future hostname value was reclassified as a
  Production-Go-Live execution/configuration input, not an unresolved
  Owner Decision. No new Owner Decision (no OD-PR24-7) was created. Zero
  `backend/**`, `frontend/**`, `alembic/**`, or `tests/**` file was
  touched by either the original round or Fix Round 1.
- **Status:** Merged, closed. This entry is historical from the moment
  it is written; it does not describe work in progress.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14,
  following the same Final Merge Gate precedent used for GitHub PR
  #111 through #129.
- **Source:** GitHub PR #130 description and its Final Merge Gate
  verification evidence (exact head, CI status, tree-identity diff,
  sole-parent `git log` output).

## 2026-08-27 — PR24B (Deployment Foundation) started -- in progress, not merged

- **Decision/record:** PR24B started from baseline
  `f64f7d148ba956adef43c5d363ad52680398541c` (GitHub PR #130), on branch
  `feature/pr24b-deployment-foundation`. Implements the deployment
  foundation authorized by `docs/design/
  PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §15/§15A/§17/§28, now
  that all six PR24 Owner Decisions are Owner-approved:
  1. **Fail-closed readiness endpoint** -- `GET /api/v1/ready`
     (`backend/app/api/v1/health.py`, `backend/app/schemas/health.py`'s
     `ReadinessOut`), exactly per §15A's Option A recommendation: HTTP
     200/`status: "ready"` when PostgreSQL is reachable, HTTP
     503/`status: "not_ready"` otherwise; `redis: "ok"|"degraded"` is
     reported but never blocks readiness, per the codebase's own
     already-established Redis fail-open behavior
     (`backend/app/core/redis.py`). `GET /api/v1/health` is
     byte-for-byte unchanged.
  2. **Production-safe admin bootstrap** --
     `backend/app/scripts/bootstrap_admin.py`
     (`python -m app.scripts.bootstrap_admin`), replacing
     `backend/app/scripts/seed.py` for production use: creates exactly
     one administrator with a freshly generated random password
     (printed once, never logged/stored), no demo/sample data, refuses
     if an administrator already exists, serialized against concurrent
     invocations via a `SELECT ... FOR UPDATE` lock on the
     already-seeded `administrator` role row (the same
     PostgreSQL-conditional locking convention every other
     concurrency-sensitive CRUD module in this codebase already
     follows), and records an `AuditLog` entry with `user_id=None` (a
     deliberate, non-fabricated actor -- no authenticated User exists
     yet at bootstrap time).
  3. **Scheduler single-instance deployment invariant** --
     `backend/Dockerfile`'s CMD now runs `--workers 1` (was `2`), and
     `docker-compose.prod.yml`'s backend service now sets `replicas: 1`
     (was `3`), both commented as a hard invariant (not a tunable)
     until `app/worker/scheduler.py` gains leader election.
  4. **Two additional fail-closed production configuration checks** --
     `validate_production_secrets` (`backend/app/core/config.py`) now
     also refuses to boot in production with `DATABASE_URL` or
     `ALLOWED_ORIGINS` still equal to their shipped local-development
     defaults, mirroring the existing `JWT_SECRET_KEY` check.
  Explicitly out of scope: no cloud account, paid resource, domain, or
  DNS record is created; no commercial provider is selected
  (OD-PR24-1 remains a PR24B-or-later implementation choice); no
  backup rehearsal (PR24C); no CI/CD staging pipeline (PR24D); no UAT
  execution (PR24E); no Pilot or Production execution (PR24F/PR24G).
- **Tests:** `backend/tests/test_pr24b_readiness.py` (SQLite: DB
  healthy/unhealthy, Redis healthy/degraded/multiple failure forms,
  no-leak response, `/health` regression, no-auth-required),
  `backend/tests/test_pr24b_admin_bootstrap.py` (SQLite: creation, no
  demo data, password never persisted in plaintext, audit shape,
  refusal when an administrator exists, rollback on identifier
  collision), `backend/tests/test_pr24b_postgres.py` (PostgreSQL-marked:
  two concurrent bootstrap attempts produce exactly one administrator).
  `backend/tests/test_startup_security.py` extended with the two new
  production-config-default checks; every pre-existing
  `Settings(ENVIRONMENT="production", ...)` test in that file updated
  to also supply non-default `DATABASE_URL`/`ALLOWED_ORIGINS` so the
  new checks do not regress them.
- **Status:** Draft, **not merged, PR24B implementation in progress**.
  This entry documents work in progress; it does not describe PR24B's
  own completion, and it does not claim PR24C or later has started.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR24B — Deployment Foundation task's own binding
  specification, cross-checked against
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §15/§15A/§17
  and the six approved Owner Decisions in §28.

## 2026-08-27 — PR24B Fix Round 1 (independent review, P1): production config defaults compared against only one of several shipped literals -- fixed, not merged

- **Finding (independent review, P1, blocking):** `validate_production_
  secrets` (`backend/app/core/config.py`) rejected `ALLOWED_ORIGINS`
  only when it exactly equaled `"http://localhost:5173,http://localhost"`
  (config.py's own field default / `DEFAULT_ALLOWED_ORIGINS`). But
  `.env.example` and `docker-compose.yml` ship the reverse order,
  `"http://localhost,http://localhost:5173"` -- since
  `docker-compose.prod.yml` does not override `ALLOWED_ORIGINS`, a
  Production deployment that simply inherited the shipped Compose
  default (forgetting to set `ALLOWED_ORIGINS`) would boot successfully
  with localhost-only CORS origins.
- **Fix:** `ALLOWED_ORIGINS` production validation is now semantic
  instead of an exact string comparison: `settings.allowed_origins_list`
  (the codebase's own existing comma-split/trim/drop-empty parsing,
  reused rather than duplicated) is turned into a `frozenset` --
  order-, whitespace-, and duplicate-independent -- and Production is
  refused only when *every* resulting origin matches the shipped
  development pattern named by
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §9 itself
  ("never the development defaults (`http://localhost*`)"): scheme
  `http`, hostname exactly `localhost` (any port). A production origin
  set that mixes one real origin with a leftover `localhost` entry is
  accepted, per the same §9 "must not consist solely of
  localhost/development origins" reading; an empty/blank-only
  `ALLOWED_ORIGINS` is refused. `DEFAULT_ALLOWED_ORIGINS` is still
  defined (used as `Settings.ALLOWED_ORIGINS`'s own field default, and
  by existing/new dev-mode tests) but is no longer the sole literal
  checked against.
- **Same-class review (§17 of the fix-round task) found two more
  instances of the identical defect and fixed both:**
  - `JWT_SECRET_KEY`: `.env.example`'s own placeholder text
    (`"change-me-to-a-random-64-byte-value"`) is a different literal
    from `DEFAULT_JWT_SECRET_KEY`
    (`"change-me-in-production-use-a-random-64-byte-value"`, used by
    config.py's field default and docker-compose.yml's inline
    default) and is 35 characters -- above `JWT_SECRET_MIN_LENGTH`
    (32) -- so it previously passed both the exact-match and
    minimum-length checks unrejected. Now checked via membership in
    `KNOWN_INSECURE_JWT_SECRET_KEYS` (both literals).
  - `DATABASE_URL`: `docker-compose.yml`'s computed default when
    `.env.example` is copied verbatim
    (`"postgresql+asyncpg://mep_user:change-me@postgres:5432/mep_db"`,
    host `postgres`, password `change-me`) is a different literal from
    `DEFAULT_DATABASE_URL`
    (`"postgresql+asyncpg://mep_user:mep_password@localhost:5432/mep_db"`,
    host `localhost`, password `mep_password`, the non-Docker local-dev
    default) and was previously not rejected.
    `docker-compose.prod.yml` does not override either
    `POSTGRES_PASSWORD` or `DATABASE_URL`. Now checked via membership
    in `KNOWN_INSECURE_DATABASE_URLS` (both literals).
  - No other same-class exact-string-default mistake was found in
    `validate_production_secrets` (the `JWT_SECRET_KEY` minimum-length
    check and the `ENVIRONMENT` membership check are not comma-
    separated/multi-literal values, so this defect class does not
    apply to them).
- **Explicitly not added:** a per-origin HTTPS-scheme requirement on
  `ALLOWED_ORIGINS` values. `docs/design/
  PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §9's "HTTPS/TLS:
  mandatory" is an edge/TLS-termination requirement
  (`frontend/nginx.conf` / the platform edge), not a documented
  constraint on the literal `ALLOWED_ORIGINS` CORS string, and no
  existing code or test enforced it before this fix round; adding it
  now would be scope creep beyond the reported P1 finding, not a
  same-class fix of it.
- **Preserved unchanged:** the readiness endpoint contract, admin
  bootstrap mechanism, and scheduler single-instance deployment
  invariant recorded in the PR24B entry above -- this fix round touches
  only `backend/app/core/config.py` and
  `backend/tests/test_startup_security.py`.
- **Tests:** `backend/tests/test_startup_security.py` gains coverage
  for the shipped `.env.example`/`docker-compose.yml` origin order, the
  originally-covered reversed order, whitespace/duplicate variants,
  empty `ALLOWED_ORIGINS`, a valid single provider HTTPS origin,
  multiple valid HTTPS origins, one real origin mixed with a leftover
  `localhost` entry, the `.env.example` JWT placeholder, and the
  docker-compose-computed `DATABASE_URL` default. The shipped-order
  test was verified to fail against the pre-fix code (reviewed head
  `4d38f3f8876cf412d520ac2376b44dbcab24379e`) before the fix and pass
  after it.
- **Status:** Draft, **not merged, PR24B implementation in progress**.
  This is a fix round on the same in-progress PR24B, not a new PR and
  not the start of PR24C.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent review of GitHub PR #131 at reviewed head
  `4d38f3f8876cf412d520ac2376b44dbcab24379e`, and the PR24B — Fix Round
  1 task's own binding specification.


## 2026-08-27 — PR24B Fix Round 2 (independent re-review, P1): remaining docker-compose-native DATABASE_URL default -- fixed, not merged

- **Finding (independent re-review, P1, blocking):** at reviewed head
  `abc0fa068de5291e482bf2b5acbcf3c1da711ed8`, Fix Round 1's
  `KNOWN_INSECURE_DATABASE_URLS` covered two literals (the non-Docker
  local-dev default, host `localhost`, and `.env.example`'s copied
  default, host `postgres`/password `change-me`) but missed a third:
  `docker-compose.yml` computes `DATABASE_URL` from
  `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB`, each with its own
  `${VAR:-default}` fallback, so with **no** `.env` override at all the
  resolved value is
  `postgresql+asyncpg://mep_user:mep_password@postgres:5432/mep_db` --
  distinct from both known literals (host `postgres`, password
  `mep_password`, whereas the two known literals pair `localhost` with
  `mep_password` and `postgres` with `change-me`). This was previously
  accepted in production.
- **Fix:** replaced the closed two-literal `KNOWN_INSECURE_DATABASE_URLS`
  set with `_is_shipped_insecure_database_url` (`backend/app/core/
  config.py`), which parses `DATABASE_URL` and checks its four identity
  components independently: username `mep_user`
  (`INSECURE_DATABASE_USERNAME`), database name `mep_db`
  (`INSECURE_DATABASE_NAME`), host `localhost` or `postgres`
  (`INSECURE_DATABASE_HOSTS`), and password `mep_password` or
  `change-me` (`INSECURE_DATABASE_PASSWORDS`). This covers all three
  known shipped resolutions -- the config.py local-dev default, the
  docker-compose-native default (this fix round's finding), and the
  `.env.example`-copied default -- without needing a new literal added
  for a future host/password combination, as long as the username and
  database name stay their shipped values. Chosen over accumulating a
  fourth literal because the reviewer's own analysis showed the literal-
  set approach was the root cause: a closed set needs one entry per
  host x password combination, and the repository already ships two
  hosts x two passwords = up to four combinations from
  `docker-compose.yml`/`.env.example` alone.
- **Same-class sweep (this fix round's own §8):** searched
  `backend/app/core/config.py`, `.env.example`, `docker-compose.yml`,
  `docker-compose.prod.yml`, and `.github/workflows/ci.yml` for every
  shipped `DATABASE_URL`/`POSTGRES_*` default combination.
  `docker-compose.prod.yml` adds no `POSTGRES_*`/`DATABASE_URL`
  override (confirmed already in the PR24B baseline entry above). CI's
  own PostgreSQL-job credentials (`mep_test`/`mep_test_password`,
  `mep_smoke`/`mep_smoke_password`) use a different username than
  `mep_user`, so they are not -- and would not be, even if
  `ENVIRONMENT=production` were ever set for those jobs, which it is
  not -- misclassified by the new username-must-match check. No
  additional shipped-default DATABASE_URL resolution was found beyond
  the three already covered.
- **Security fix (independent reviewer's own flagged concern):** the
  Fix Round 1 error message included `f"({settings.DATABASE_URL!r})"`,
  echoing the full connection string -- including the username and
  password -- into the raised exception (and therefore into any
  process/log that surfaces it). Rewritten to a generic message that
  identifies the problem (shipped development identity match) and the
  remedy without including the connection string itself. A new
  regression test
  (`test_database_url_insecure_default_error_does_not_leak_credentials_or_uri`)
  asserts the raised message contains neither `mep_password` nor
  `change-me` nor the `postgresql+asyncpg://` scheme nor the exact
  `DATABASE_URL` value.
- **Preserved unchanged:** Fix Round 1's `ALLOWED_ORIGINS` semantic
  check (order/whitespace/duplicate-independent, shipped-localhost-only
  rejected, valid provider origins accepted) and the `JWT_SECRET_KEY`
  known-placeholder-set check are untouched by this fix round; so are
  the readiness endpoint, admin bootstrap, and scheduler single-instance
  invariant from the base PR24B commit.
- **Tests:** `backend/tests/test_startup_security.py` gains
  `test_rejects_production_with_docker_compose_native_database_url_default`
  (this fix round's exact finding; verified to fail against the
  pre-fix reviewed head `abc0fa068de5291e482bf2b5acbcf3c1da711ed8` via
  `git stash` reproduction before the fix, and to pass after it),
  `test_allows_production_with_legitimate_managed_postgresql_url`
  (a synthetic managed-provider URL sharing none of the four shipped
  identity components must not be over-blocked), and
  `test_database_url_insecure_default_error_does_not_leak_credentials_or_uri`.
  The two pre-existing DATABASE_URL-default tests (local-dev literal,
  `.env.example`-copied literal) are retained unchanged and still pass
  under the new semantic check.
- **Status:** Draft, **not merged, PR24B implementation in progress**.
  This is a second fix round on the same in-progress PR24B, not a new
  PR and not the start of PR24C.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent re-review of GitHub PR #131 at reviewed head
  `abc0fa068de5291e482bf2b5acbcf3c1da711ed8`, and the PR24B — Fix Round
  2 task's own binding specification.


## 2026-08-28 — GitHub PR #131 merged -- PR24B (Deployment Foundation) complete; PR24C (Backup & Restore) started, not merged

- **Decision/record:** GitHub PR #131 ("PR24B — Deployment Foundation")
  squash-merged into `claude/medical-equipment-pool-0c7fz0`. Real
  squash-merge SHA independently verified via `git fetch` + `git log`
  (not trusted from the merge API response alone):
  `d4a40349f62d76d129dcc6f1feea3e7e8fc8f28d`, sole parent
  `f64f7d148ba956adef43c5d363ad52680398541c` (GitHub PR #130) confirmed,
  tree independently verified byte-identical to the final reviewed
  feature-branch head
  (`a1185833bab730b1ce40d000dfa269c97d159c29`) via
  `git diff <head> <squash-sha> --stat` (empty output). That reviewed
  head carried zero reviews, zero comments, and 6/6 green CI, confirmed
  via a full 10-step Final Merge Gate (independent head verification,
  CI check, review/comment check, Draft->Ready, post-Ready re-check,
  squash merge, SHA verification, tree-identity verification, sole-
  parent verification, baseline adoption). **This is `d4a40349f62d76d129dcc6f1feea3e7e8fc8f28d`'s
  sole recording as the new authoritative baseline** — per this
  repository's standing process, no separate self-referential "baseline
  adoption" PR is created; recording is folded into PR24C (the next PR
  that legitimately touches these governance files), consistent with
  every prior squash-baseline adoption in this repository's history.
- **PR24B (Deployment Foundation) is now COMPLETE.** Delivered, across
  its base commit and two independent-review fix rounds: the
  fail-closed readiness endpoint (`GET /api/v1/ready`), the
  production-safe admin bootstrap script
  (`app.scripts.bootstrap_admin`), the scheduler single-instance
  deployment invariant, and fail-closed production configuration
  checks for `JWT_SECRET_KEY`/`DATABASE_URL`/`ALLOWED_ORIGINS`
  (`backend/app/core/config.py`) -- see the three PR24B entries above
  this one for full detail. No infrastructure was provisioned, no
  commercial provider was selected, no Pilot/Production traffic was
  served.
- **PR24C (Backup & Restore) started -- in progress, not merged**, from
  baseline `d4a40349f62d76d129dcc6f1feea3e7e8fc8f28d` (GitHub PR #131),
  on branch `feature/pr24c-backup-restore`. Implements the backup/
  restore/prune capability designed in
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §11, now
  that PR24B is complete:
  1. **`backend/scripts/backup_postgres.py`** -- a logical `pg_dump
     --format=custom` backup of the full application PostgreSQL
     database (the complete backup; no separate object-storage backup
     stream, per §12's own finding). Deterministic timestamped
     filename (`mep-postgres-<environment>-<UTCTIMESTAMP>.dump`) plus a
     JSON manifest sidecar recording created_at, environment, baseline
     SHA, the source database's Alembic revision at backup time, file
     size, SHA-256 checksum, and `pg_dump` tool/version. On failure:
     non-zero exit, no manifest written, any partial `.dump` removed,
     previous valid backups untouched.
  2. **`backend/scripts/restore_postgres.py`** -- verifies the backup's
     checksum against its manifest (hard fail on mismatch), then a
     restore-target guard
     (`backend/scripts/pg_backup_lib.py:guard_restore_target`) that
     refuses any target explicitly labeled `production` or physically
     identical to the source database, with no
     `--allow-production-restore` override flag anywhere in this
     tooling, then `pg_restore` into the (by default, required-empty)
     target, then verifies the restored `alembic_version` matches the
     manifest's recorded revision (proving restore fidelity before any
     question of an `alembic upgrade`, deliberately not run
     automatically) and representative-table row counts (`equipment`,
     `wards`, `users`, `borrow_transactions`, `audit_logs`), diffed
     against the source database when `--source-database-url` is
     given. Reports elapsed wall-clock time for RTO comparison.
  3. **`backend/scripts/prune_backups.py`** -- deletes backups older
     than the Owner-approved 30-day retention (OD-PR24-3), scoped only
     to files directly inside the configured backup directory matching
     the exact naming pattern (never a generic `rm -rf`), with
     `--dry-run` support, and never deletes the single newest backup
     even if it is itself past the cutoff.
  4. **`docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md`** -- operator
     procedure and the rehearsal evidence template (built on the
     evidence-slot fields `docs/runbooks/PR23_CUTOVER_RUNBOOK.md` §17
     already defined), explicit about the CI-proves-tooling vs.
     Staging-rehearsal-proves-operational-readiness distinction, and
     that Production GO remains blocked until a real rehearsal exists.
  Explicitly out of scope: PR24D's CI/CD staging pipeline and Staging
  environment (not created by PR24C -- a real Staging-class rehearsal
  is deferred until PR24D provisions one); PR24E UAT execution; PR24F
  Pilot execution; PR24G Production Go-Live; any cloud account, paid
  resource, domain, or DNS record; any provider selection.
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §29's own
  proposed-sequence sketch for PR24C previously said "rehearse... against
  Staging" -- corrected in this PR to match the task's own explicit
  PR24C/PR24D boundary (PR24C proves tooling via CI; PR24D provisions
  the Staging environment the real rehearsal needs), since that
  sentence was a non-binding proposal sketch, not an Owner Decision,
  and was never accurate against the actual PR24C/PR24D split.
- **Same-class DATABASE_URL/credential-handling review:** the restore/
  backup scripts never place `DATABASE_URL` or the database password on
  a subprocess command line (`ps`-visible) -- both are passed only via
  the `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`/`PGDATABASE` subprocess
  environment (`backend/scripts/pg_backup_lib.py:ConnectionParams.
  as_libpq_env`), mirroring PR24B Fix Round 2's own DATABASE_URL
  non-leak principle.
- **Tests:** `backend/tests/test_pr24c_backup_restore.py` (36 pure-logic
  unit tests: filename generation/parsing, SHA-256 checksum, retention
  cutoff including the never-delete-the-newest-backup invariant,
  DATABASE_URL parsing, the production-restore guard including source/
  target identity and case/whitespace-insensitive label matching,
  manifest JSON round-trip and no-secret-leakage). `backend/tests/
  test_pr24c_postgres.py` (`pytest.mark.postgres`: a real `pg_dump`/
  `pg_restore` round trip against ephemeral CI-provisioned PostgreSQL
  databases -- seed representative data, back up, restore into a
  disposable scratch database via the same `CREATE DATABASE`/`DROP
  DATABASE` scratch-database pattern `tests/test_postgres_integration.py`
  and `scripts/postgres_ci_gate.py` already establish, verify row
  counts match; plus a negative test proving the production-target
  guard refuses a restore attempt without touching the source
  database).
- **Status:** Draft, **not merged, PR24C implementation in progress**.
  This entry documents work in progress; it does not claim a real
  Staging-class rehearsal has occurred, and does not describe PR24D or
  later as started.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR24C — Backup & Restore task's own binding
  specification, cross-checked against
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §11/§24/§28
  OD-PR24-3, and `docs/runbooks/PR23_CUTOVER_RUNBOOK.md` §1/§17.


## 2026-08-28 — PR24C Fix Round 1 (independent review, P1): same-source restore guard was conditional on an optional CLI flag -- fixed, not merged

- **Finding (independent review, P1, blocking):** at reviewed head
  `a20bbd9182cfe2ab2c57bdc99f0b5c6f8381d455`, `restore_postgres.py`
  only refused a restore target identical to the backup's source
  database when the operator explicitly passed
  `--source-database-url`. Without that flag, `guard_restore_target()`
  received `source=None` and skipped the same-database comparison
  entirely -- so the normal restore command (no
  `--source-database-url`) would silently allow a restore directly
  over the exact database a backup was taken from, even though the
  backup manifest already recorded that database's host, port, and
  name. Empirically reproduced against the reviewed head: calling
  `guard_restore_target(target=<same host/port/db, different
  credentials>, target_environment="staging", source=None)` returned
  without raising.
- **Fix:** same-source restore protection is now derived from the
  backup manifest and enforced **unconditionally**, never gated on an
  optional CLI flag:
  - `backend/scripts/pg_backup_lib.py` gains `DatabaseIdentity`
    (host + port + database name only -- deliberately no
    username/password, since the same physical database can be
    reached with different credentials), with
    `DatabaseIdentity.from_manifest()` and
    `.from_connection_params()` constructors and a credential-blind
    `.matches()` comparison.
  - `guard_restore_target()`'s `source: ConnectionParams | None = None`
    parameter is replaced with a **required**
    `source_identity: DatabaseIdentity` parameter -- there is no code
    path that can construct a call without it, so the guard can no
    longer be silently skipped.
  - `restore_postgres.py` now always derives `source_identity =
    DatabaseIdentity.from_manifest(manifest)` before calling the
    guard, regardless of whether `--source-database-url` was given.
  - `--source-database-url` is repurposed as optional, live-source-only
    input (row-count comparison): if supplied, it is validated against
    the manifest's recorded source identity and the restore is
    refused **before any destructive action** if they disagree --
    the manifest remains the sole authority for source provenance;
    the CLI flag can never override it.
  - `--force-non-empty-target` continues to bypass only the
    target-emptiness check; it has no code path into the
    Production or same-source guards (verified by a dedicated
    regression and by `guard_restore_target()`'s signature itself,
    which has no `force`-shaped parameter at all).
  - No credentials were added to `BackupManifest` -- its existing
    `host`/`port`/`database_name` fields were already sufficient for
    identity comparison; `username`/`password` remain intentionally
    absent from the manifest schema.
  - Order of operations in `restore_postgres.py`'s `main()`: load
    manifest -> verify checksum -> parse target -> derive
    `source_identity` from the manifest -> enforce the
    Production/same-source guard -> validate an optional
    `--source-database-url` against the manifest (fail closed on
    mismatch) -> target-emptiness check -> `pg_restore`. The
    same-source refusal happens before any target-side database
    connection or destructive action.
  - Error messages name only host/port/database name (never
    username/password/DATABASE_URL), consistent with PR24B's
    non-leak principle.
- **Tests:** `backend/tests/test_pr24c_backup_restore.py` gains:
  `DatabaseIdentity` unit tests (manifest/`ConnectionParams`
  construction, case-insensitive host matching, credential-free
  `redacted()`); `guard_restore_target()` regressions proving the
  same-database refusal fires with no `ConnectionParams` "source" in
  the call at all, ignores credentials, is not bypassed by an omitted
  port (`parse_database_url()` already materializes the default
  5432), and correctly allows same-host/different-database and
  different-host/same-database targets; and CLI-level regressions
  that invoke `restore_postgres.main()` in-process (with
  `target_database_is_empty`/`subprocess.run` monkeypatched to raise
  if ever reached) proving: (a) a same-source target is refused with
  no `--source-database-url` at all; (b) a genuinely distinct target
  is *not* refused (control case); (c) a `--source-database-url` that
  disagrees with the manifest is refused before any live connection;
  (d) `--force-non-empty-target` bypasses neither the same-source nor
  the Production guard. Each guard-refusal assertion checks the
  specific refusal message (not just a non-zero exit code), since a
  generic connection-failure exception would also exit non-zero and
  could otherwise mask a guard that failed to fire for the right
  reason. The core defect-reproduction scenario was independently
  verified to fail (return without raising) when run against the
  reviewed head's pre-fix `guard_restore_target()` and to raise
  `ProductionRestoreRefused` after the fix.
- **Docs:** `backend/scripts/restore_postgres.py`'s module docstring,
  procedure list, and `--source-database-url` help text updated to
  describe the new unconditional semantics.
  `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md` §5's restore-target
  protection bullets and verification-order list corrected to match
  (previously implied the same-source guard was conditional on
  `--source-database-url` being given).
- **Preserved unchanged:** `pg_dump` backup mechanism, SHA-256
  checksum, manifest generation/schema (no fields added or removed),
  30-day retention/pruning logic, restore-into-disposable-target
  workflow, Alembic revision verification, representative row-count
  verification, RTO measurement, RPO evidence strategy, the
  Production-target guard (still independent and unconditional), and
  the "no `--allow-production-restore` flag" invariant. No PR24D+
  scope added. Real Staging-class rehearsal remains explicitly
  **PENDING** -- this fix round does not change that, and does not
  mark the Production GO backup gate as passed.
- **Status:** Draft, **not merged, PR24C implementation in progress**.
  This is a fix round on the same in-progress PR24C, not a new PR and
  not the start of PR24D.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent review of GitHub PR #132 at reviewed head
  `a20bbd9182cfe2ab2c57bdc99f0b5c6f8381d455`, and the PR24C — Fix
  Round 1 task's own binding specification.


## 2026-08-29 — GitHub PR #132 merged -- PR24C (Backup & Restore) complete; PR24D (CI/CD & Staging) started, not merged

- **Decision/record:** GitHub PR #132 ("PR24C — Backup & Restore")
  squash-merged into `claude/medical-equipment-pool-0c7fz0`. Real
  squash-merge SHA independently verified via `git fetch` +
  `git rev-parse` (not trusted from the merge API response alone):
  `cd9764ef5ba5e56062ee41266c8d96e50f1152c0`, sole parent
  `d4a40349f62d76d129dcc6f1feea3e7e8fc8f28d` (GitHub PR #131) confirmed,
  tree independently verified byte-identical to the final reviewed
  feature-branch head (`0754c8f3193de5db33645ff6af939d888f748901`) via
  `git diff <head> <squash-sha> --stat` (empty output). That reviewed
  head carried zero reviews, zero comments, and 6/6 green CI, confirmed
  via a full 10-step Final Merge Gate (independent head verification,
  CI check, review/comment check, Draft->Ready, post-Ready re-check,
  squash merge, SHA verification, tree-identity verification, sole-
  parent verification, baseline adoption). **This is
  `cd9764ef5ba5e56062ee41266c8d96e50f1152c0`'s sole recording as the
  new authoritative baseline** — per this repository's standing
  process, no separate self-referential "baseline adoption" PR is
  created; recording is folded into PR24D (the next PR that
  legitimately touches these governance files), consistent with every
  prior squash-baseline adoption in this repository's history.
- **PR24C (Backup & Restore) is now COMPLETE.** Delivered, across its
  base commit and Fix Round 1: `backend/scripts/backup_postgres.py`/
  `restore_postgres.py`/`prune_backups.py` (logical `pg_dump`/
  `pg_restore` backup, SHA-256 checksum verification, a hard restore-
  target guard refusing any Production-labeled or source-identical
  target -- made unconditional, manifest-derived rather than gated on
  an optional CLI flag by Fix Round 1 -- 30-day retention cleanup),
  proven via a real round trip against ephemeral CI-provisioned
  PostgreSQL, plus the operator runbook
  (`docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md`) -- see the PR24C
  entries above this one for full detail. No infrastructure was
  provisioned, no commercial provider was selected, no Pilot/
  Production traffic was served, and no real Staging-class rehearsal
  occurred.
- **PR24D (CI/CD & Staging) started -- in progress, not merged**, from
  baseline `cd9764ef5ba5e56062ee41266c8d96e50f1152c0` (GitHub PR #132),
  on branch `feature/pr24d-ci-cd-staging`. Implements the immutable-
  artifact CI/CD mechanism designed in
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §18, now
  that PR24C is complete:
  1. **`backend/scripts/cd_lib.py`** -- pure, testable helpers:
     `is_valid_commit_sha()` (rejects branch names, `latest`, short
     SHAs -- only a full 40-character lowercase hex commit SHA is
     accepted as a deployment target) and `image_tag()` (builds a
     `registry/repo-component:sha` reference, refusing to build one
     from a non-commit-SHA value).
  2. **`backend/scripts/deploy_migrate.py`** -- the explicit, separate
     migration deployment step (never run automatically on application
     boot): reads `DATABASE_URL` from the environment only (never a
     CLI argument, never echoed), records target environment, artifact
     SHA, Alembic revision before, `alembic upgrade head` result, and
     Alembic revision after; fails closed (non-zero exit) on an
     unreachable database, a non-zero `alembic upgrade` exit, or an
     unverifiable post-migration revision -- ambiguity is treated as
     failure, not assumed success.
  3. **`backend/scripts/staging_smoke_check.py`** -- the readiness-
     gated post-deploy verification: base-URL reachability, `GET
     /api/v1/health` (liveness), `GET /api/v1/ready` (fail-closed
     readiness -- the actual go/no-go signal), an optional frontend-
     serves check, and an optional Alembic-revision-matches check.
     Never performs a login, a write, or any other business-workflow
     transaction -- read-only GETs to fixed diagnostic endpoints only,
     stdlib `urllib.request` only (no extra runtime dependency).
  4. **`.github/workflows/cd-staging.yml`** (new workflow, `ci.yml`
     untouched) -- manual `workflow_dispatch` trigger only; a
     `resolve-ref` job validates the deployment ref is a full commit
     SHA reachable from the trusted branch (`git merge-base
     --is-ancestor`) before anything is built; `build-push-images`
     builds backend/frontend images once and pushes them, commit-SHA-
     tagged, to GHCR (build-once/promote model, §18/§19);
     `dependency-scan` (`pip-audit`/`npm audit`, informational --
     documented severity-policy rationale in the workflow's own
     comments and the new runbook) and `image-scan` (Trivy, blocking
     only on CRITICAL, `ignore-unfixed: true`) run in parallel;
     `migrate-and-verify` pulls the exact pushed image (no rebuild),
     runs `deploy_migrate.py` against an ephemeral CI-provisioned
     PostgreSQL service container, starts the container under
     `ENVIRONMENT=production` with a freshly generated per-run JWT
     secret, and runs `staging_smoke_check.py` against it.
  5. **`docs/runbooks/PR24_STAGING_DEPLOYMENT_RUNBOOK.md`** (new) --
     bilingual operator runbook: provider-selection candidates/trade-
     offs (mirroring design doc §6, no vendor recommended), the
     immutable-artifact model, the deployment trigger, the full
     sequence, the security-scanning policy, the migration step, the
     smoke check, the scheduler single-instance invariant (unchanged
     from PR24B), Staging database/Redis isolation, admin bootstrap,
     rollback, the real-rehearsal trigger point, and an evidence
     template (no field pre-filled with PASS).
  6. **Explicit, repeated distinction throughout (workflow comments,
     runbook §0, design doc §18/§29):** this PR proves the CD
     *mechanism* against an ephemeral, CI-provisioned target. **No
     hosting provider has been selected** (OD-PR24-1 approves only the
     architecture class, Managed Application Platform + Managed
     PostgreSQL, not a specific vendor), **no real, persistent Staging
     infrastructure is provisioned, and no paid or external resource is
     created** by this PR. GHCR (GitHub Container Registry) is used for
     image storage -- already part of this repository's own GitHub
     organization, not a new external account or paid resource. Per the
     task's own explicit instruction, this PR does not select or
     provision a provider; §2 of the new runbook records the candidate
     evaluation criteria for the Owner's future decision instead.
  7. **Preserved unchanged:** the scheduler single-instance deployment
     invariant, the fail-closed production configuration checks
     (`validate_production_secrets`), the readiness/liveness endpoint
     contract (§15A), the existing 6-check PR-validation CI
     (`ci.yml`), and every PR20-23 business rule/lifecycle/QR
     invariant. No PR24E+ work, no Pilot, no Production execution.
  8. **Tests:** `backend/tests/test_pr24d_deploy.py` (27 pure-logic/
     mocked-I/O unit tests -- `cd_lib` commit-SHA validation and image-
     tag construction; `deploy_migrate.py` fail-closed behavior,
     evidence recording, and no-credential-leak verification;
     `staging_smoke_check.py` pass/fail-closed behavior for each check,
     including proof it never requests a login/auth endpoint). None
     require a real PostgreSQL connection, container, or network
     access -- the workflow's own live behavior is a separate, provable
     mechanism, not claimed equivalent to a real Staging deployment.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR24D — CI/CD & Staging task's own binding
  specification, cross-checked against
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §14-§21/§28
  OD-PR24-1, and `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md`.


## 2026-08-29 — PR24D Fix Round 1 (independent review, two P1): image-scan did not block migration, and commit-SHA tags were treated as immutable artifact identity -- fixed, not merged

- **Finding A (independent review, P1, blocking):** at reviewed head
  `36465a22623ed3260dd46c82fa47647a76279a3c`,
  `.github/workflows/cd-staging.yml`'s `migrate-and-verify` job listed
  `needs: [resolve-ref, build-push-images]` -- it did **not** depend on
  `image-scan`. A CRITICAL Trivy finding failed the `image-scan` job,
  but nothing structurally prevented `migrate-and-verify` from running
  concurrently with, or even completing before, that blocking scan
  result. Empirically reproduced: `git show <reviewed-head>:.github/
  workflows/cd-staging.yml`, parsed with `yaml.safe_load`, confirms
  `jobs['migrate-and-verify']['needs']` omitted `'image-scan'`.
- **Finding B (independent review, P1, blocking):** the workflow's
  `build-push-images` job pushed images tagged only by commit SHA
  (`...-backend:<sha>`) and treated that tag as if it were the
  immutable artifact identity every downstream step consumed
  (`docker pull`/`docker run`/Trivy `image-ref` all referenced the bare
  tag output). A registry tag is a mutable pointer -- a workflow re-run
  for the same commit SHA, or a moved Dockerfile base-image tag
  (`python:3.12-slim`/`node:22-slim`/`nginx:1.27-alpine`, all
  tag-pinned, not digest-pinned), can make the same tag point at
  different bytes later. Empirically reproduced: the reviewed head's
  `build-push-images` job had no digest-capture step and no `*_ref`
  output at all -- every Trivy/pull/run step referenced
  `outputs.backend_image`/`outputs.frontend_image` (the tag) directly.
- **Fix A:** `migrate-and-verify` now lists `needs: [resolve-ref,
  build-push-images, image-scan]`. `image-scan`'s two blocking Trivy
  steps carry no `continue-on-error`/`if: always()` escape hatch, so a
  CRITICAL finding fails that job outright and GitHub Actions skips
  `migrate-and-verify` as a direct, structural consequence -- migration
  and application start can never run ahead of, or concurrently with, a
  blocking scan result.
- **Fix B:** `build-push-images`'s two `docker/build-push-action@v6`
  steps are given explicit ids (`build_backend`/`build_frontend`); a
  new `validate_digests` step reads each step's own `outputs.digest`,
  fails the job closed (non-zero exit) if either digest is missing or
  does not match `^sha256:[0-9a-f]{64}$`, and constructs digest-pinned
  references (`ghcr.io/<owner>/<repo>-backend@sha256:...`). The job now
  exports six outputs: `backend_image_tag`/`frontend_image_tag`
  (traceability aliases -- pushed for human/source lookup, never
  consumed downstream), `backend_image_digest`/`frontend_image_digest`,
  and `backend_image_ref`/`frontend_image_ref` (the digest-pinned
  references every later step must use). `image-scan`'s Trivy steps,
  `migrate-and-verify`'s `docker pull`/migration/application-start
  steps, and a new `Record release evidence` step all consume only the
  `*_image_ref` outputs -- never `*_image_tag` -- verified by a
  dedicated static test (below) that greps every `docker pull`/`docker
  run` line in `migrate-and-verify` for `_image_tag` and fails if found.
- **Identity contract established (not previously distinguished in this
  repository):** a Git commit SHA identifies **source provenance**
  ("which revision produced this build?"); a registry digest identifies
  the **immutable release artifact** ("which exact bytes were scanned,
  migrated, deployed, verified, promoted, or rolled back?"); the
  commit-SHA image tag is a traceability **alias** only -- a mutable
  registry pointer, useful for humans, never itself an artifact
  identity. A workflow re-run moving a SHA tag to different bytes is
  explicitly documented as safe *because* every operation inside a
  given run captures and uses that run's own digest, never re-resolving
  the tag later.
- **Promotion/rollback contract corrected:** Staging-to-Production
  promotion now means redeploying the exact digest-pinned references
  already scanned and verified, never re-pulling by the SHA tag or
  rebuilding from the same source SHA. Application rollback means
  redeploying the previously recorded backend/frontend image digests
  associated with a known-good release SHA, not "redeploy the prior SHA
  tag." Updated in `docs/runbooks/PR24_STAGING_DEPLOYMENT_RUNBOOK.md`
  §3 (new identity-contract table + promotion/rollback subsections) and
  §12 (rollback), and in `docs/design/
  PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §18 (PR24D mechanism
  summary) and §21 (Application Rollback).
- **Base-image mutability explicitly scoped out, not silently ignored:**
  `docs/runbooks/PR24_STAGING_DEPLOYMENT_RUNBOOK.md` §3 now documents
  that `backend/Dockerfile`/`frontend/Dockerfile`'s base images are
  tag-pinned, not digest-pinned, so byte-for-byte reproducibility across
  *separate* builds of the same source SHA is not guaranteed -- the
  digest-identity fix solves *release* correctness (the digest scanned
  within one workflow run is provably the digest deployed within that
  same run), not cross-run reproducibility. Digest-pinning Dockerfile
  base images was evaluated and deliberately not implemented: no
  existing PR24 design document requirement calls for it, and adding it
  now would be scope expansion beyond the two reported P1 findings, per
  the task's own explicit instruction.
- **Severity/threshold policy unchanged, not re-litigated:** Trivy
  remains CRITICAL-blocking with `ignore-unfixed: true`;
  `dependency-scan` (`pip-audit`/`npm audit`) remains informational and
  parallel, not added to `migrate-and-verify`'s `needs` -- both
  confirmed unchanged by a dedicated regression test.
- **`PyYAML` added as a test-only dependency:** `backend/tests/
  test_pr24d_workflow_static.py` parses the workflow YAML directly to
  assert this fix's structural guarantees; `PyYAML` was not previously
  declared anywhere in `backend/requirements.txt` (only present in this
  sandbox transitively via an unrelated tool) and would not have been
  installed by CI's own `pip install -r requirements.txt`. Added under
  requirements.txt's existing "testing" section and excluded from the
  production image via `backend/Dockerfile`'s existing test-dependency
  filter (same mechanism already used for `pytest`/`httpx`/`pdfplumber`
  etc.) -- never shipped at runtime.
- **Tests:** `backend/tests/test_pr24d_workflow_static.py` (new, 14
  tests) -- pure YAML-structure assertions, no live workflow execution
  required: `migrate-and-verify` depends on `image-scan`; neither Trivy
  step has a soft-failure escape hatch; both build steps carry explicit
  ids and `validate_digests` exists; all six digest/ref/tag outputs are
  exported; the digest-validation step fails closed on a missing/
  malformed digest; both Trivy steps scan `*_image_ref`, never
  `*_image_tag`; the Trivy severity/threshold policy is unchanged;
  every `docker pull`/`docker run` line in `migrate-and-verify`
  consumes `*_image_ref`, never `*_image_tag`; the release-evidence
  step records `source_sha` plus both components' digests/refs;
  `dependency-scan` remains informational and outside
  `migrate-and-verify`'s `needs`; workflow permissions remain
  least-privilege; the workflow remains `workflow_dispatch`-only (no
  `push`/`pull_request` trigger added). Both reported defects were
  independently reproduced against the reviewed head's actual workflow
  YAML (via `yaml.safe_load` on `git show <reviewed-head>:.github/
  workflows/cd-staging.yml`) before the fix, confirming
  `image-scan` was absent from `needs` and the Trivy/pull/run steps
  referenced the bare tag output with no digest output existing at all.
- **Preserved unchanged:** the trusted-ref validation
  (`git merge-base --is-ancestor`), the ephemeral CI-provisioned
  PostgreSQL verification target (still explicitly not real Staging),
  `deploy_migrate.py`/`staging_smoke_check.py`'s own internal logic
  (unchanged, only the image reference passed to them changed), the
  scheduler single-instance invariant, workflow permissions
  (`contents: read` default, `packages: write`/`read` scoped per job),
  and every PR20-23 business rule/lifecycle/QR invariant. No PR24E+
  scope added. No real Staging environment provisioned; no provider
  selected; real PR24C backup/restore rehearsal remains PENDING.
- **Status:** Draft, **not merged, PR24D implementation in progress**.
  This is a fix round on the same in-progress PR24D, not a new PR and
  not the start of PR24E.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent review of GitHub PR #133 at reviewed head
  `36465a22623ed3260dd46c82fa47647a76279a3c`, and the PR24D — Fix
  Round 1 task's own binding specification.


## 2026-08-30 — PR24D Fix Round 2 (independent review, P1): workflow_dispatch input shell injection before trusted-ref validation -- fixed, not merged

- **Finding (independent review, P1, blocking):** at reviewed head
  `9d0a170702ae13783a3cad989a2af00e957921c9`, `.github/workflows/
  cd-staging.yml`'s `resolve-ref` job's `Resolve and validate ref` step
  assigned the untrusted `workflow_dispatch` operator input directly
  via `INPUT_REF="${{ inputs.ref }}"` inside its `run:` shell body.
  GitHub substitutes `${{ }}` expressions into the script text *before*
  Bash executes it -- a crafted `ref` input containing shell
  metacharacters could terminate that assignment and inject arbitrary
  shell commands, including forging a fake `sha=<attacker-chosen-value>`
  line into `$GITHUB_OUTPUT`, **before** the intended regex/existence/
  ancestor validation later in the same script ever ran. Since
  `resolve-ref`'s output feeds `build-push-images` (a `packages: write`
  job), this could have fed an attacker-controlled value past the
  trusted-ref restriction entirely.
  **Empirically reproduced:** the reported payload
  (`"; echo "sha=deadbeef...deadbeef" >> "$GITHUB_OUTPUT"; exit 0; #`),
  substituted textually into the reviewed head's actual script (the
  same substitution GitHub itself performs) and executed, forged
  `sha=deadbeefdeadbeefdeadbeefdeadbeefdeadbeef` into `$GITHUB_OUTPUT`
  and exited 0 -- full exploitation confirmed before writing the fix.
- **Fix:** the step now declares `env: INPUT_REF: ${{ inputs.ref }}`
  and its shell body no longer contains `${{ inputs.ref }}` anywhere --
  GitHub supplies the value as environment data, which the script can
  only ever consume as the quoted string `"$INPUT_REF"`, never as
  executable shell syntax. The same malicious payload, delivered via
  `env` against the fixed script, was independently re-verified to
  produce exit code 1 and leave `$GITHUB_OUTPUT` empty -- the payload
  is printed only as an inert string inside the existing
  `::error::ref input must be a full 40-character...` diagnostic
  message, never executed. The pre-existing validation contract
  (empty input -> trusted branch tip; otherwise full 40-hex-char SHA
  format check -> commit-exists check -> `git merge-base
  --is-ancestor` reachability check -> only then write `sha=` to
  `$GITHUB_OUTPUT`) is unchanged -- only how the input reaches the
  shell changed, not what is validated or in what order.
- **Same-class sweep (item 7/8 of the fix-round task):** every step in
  every job of `cd-staging.yml` was checked for a `run:` body
  containing a raw `${{ inputs.` or `${{ github.event.` expression.
  Result: the one instance found and fixed above was the only
  instance in the file -- no other step referenced `inputs.*` or
  `github.event.*` directly in shell source anywhere in this workflow.
  `needs.resolve-ref.outputs.sha` and the `build-push-images` digest/
  ref outputs consumed elsewhere in the file are not raw external
  input -- they are values this workflow's own prior steps validated
  or derived (the SHA is guaranteed `^[0-9a-f]{40}$` and
  trusted-branch-reachable by `resolve-ref` itself; the digests
  originate from `docker/build-push-action@v6`'s own trusted step
  outputs plus a validated repository name) -- left unchanged.
- **Tests:** `backend/tests/test_pr24d_workflow_static.py` gains 6
  tests: a workflow-wide static sweep asserting no `run:` body in any
  job contains `${{ inputs.` or `${{ github.event.`; a check that the
  `resolve-ref` step's `env:` mapping carries `INPUT_REF: ${{ inputs.ref }}`
  and that its `run:` body no longer references the raw expression; a
  check that the regex/commit-exists/ancestor-reachability validation
  lines are all still present; a check that the `$GITHUB_OUTPUT` write
  textually follows the ancestor check in the script; a behavioral
  test that extracts the real script from the real workflow file and
  actually executes it (via `subprocess`, in this repository's own
  checkout) with the malicious payload delivered through the
  environment, asserting it exits non-zero and never writes the
  payload or a forged `sha=` line to `$GITHUB_OUTPUT`; and a
  self-contained reproduction of the vulnerability class itself
  (a hand-written naive-interpolation snippet, clearly distinguished
  from the real-script test, proving the exploit technique is real and
  the harness would have caught it).
- **Preserved unchanged, not re-litigated:** Fix Round 1's image-scan
  blocking gate (`migrate-and-verify` still `needs: image-scan`) and
  digest-pinned artifact identity (Trivy/migration/runtime still
  consume only `*_image_ref`, never `*_image_tag`); `PyYAML` remains
  test-only; workflow permissions unchanged (`contents: read` default,
  `packages: write`/`read` scoped per job -- this fix required zero
  permission expansion); the manual `workflow_dispatch`-only trigger;
  every PR20-23 business rule/lifecycle/QR invariant. No PR24E+ scope
  added. No real Staging environment provisioned; no provider
  selected; real PR24C backup/restore rehearsal remains PENDING.
- **Status:** Draft, **not merged, PR24D implementation in progress**.
  This is a fix round on the same in-progress PR24D, not a new PR and
  not the start of PR24E.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent review of GitHub PR #133 at reviewed head
  `9d0a170702ae13783a3cad989a2af00e957921c9`, and the PR24D — Fix
  Round 2 task's own binding specification.


## 2026-08-30 — GitHub PR #133 merged -- PR24D (CI/CD & Staging)
code/tooling complete; operational Staging evidence still pending

- **Merge recorded:** GitHub PR #133, "PR24D — CI/CD & Staging",
  squash-merged into `claude/medical-equipment-pool-0c7fz0` on top of
  `cd9764ef5ba5e56062ee41266c8d96e50f1152c0` (GitHub PR #132, PR24C).
  Real squash-merge SHA: `84144f096aacb9e2687422c7cd84cc1354346aa7`.
  Final reviewed feature-branch head:
  `c394c680ec54ad1a224dd11ab0f61cdd7dc723b3` — independent Final Merge
  Gate confirmed **zero reviews, zero comments, zero review threads**,
  CI green 6/6 on that exact head, the reviewed head's tree verified
  byte-identical to the merged squash commit's tree
  (`git diff c394c680... 84144f0... --stat` produced no output), and
  the squash commit's sole parent confirmed as
  `cd9764ef5ba5e56062ee41266c8d96e50f1152c0`. Per this repository's
  standing process, no separate self-referential "baseline adoption" PR
  was created for PR #133's squash SHA — it became authoritative
  immediately upon merge, recorded here by this governance close-out PR
  (`docs/pr24d-post-merge-governance-closeout`).
- **What PR #133 delivered:** the immutable-artifact
  build/scan/migrate/deploy/verify CD mechanism designed in
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §18
  (`.github/workflows/cd-staging.yml`,
  `backend/scripts/deploy_migrate.py`,
  `backend/scripts/staging_smoke_check.py`), across the base PR plus
  two independent-review fix rounds already recorded above: Fix Round 1
  (CRITICAL image scan hardened into a structural pre-migration gate;
  mutable commit-SHA image tags replaced by digest-pinned immutable
  artifact identity) and Fix Round 2 (a `workflow_dispatch` input
  shell-injection path in the `resolve-ref` job's trusted-ref
  validation closed via `env:` routing). Both fix rounds are preserved
  unchanged by this merge and by this governance close-out — neither is
  reopened here.
- **What PR #133 did NOT deliver — operational Staging evidence remains
  PENDING:** the manual `cd-staging.yml` `workflow_dispatch` has not
  been executed even once (GitHub requires a `workflow_dispatch`
  workflow to exist on the repository's default branch before it can be
  dispatched via API/UI, and this could not be obtained pre-merge — see
  PR #133's own Fix Round 2 final report); no hosting provider has been
  selected; no real, persistent Staging environment exists; no paid
  external resource has been created; and the real PR24C backup/restore
  rehearsal against a genuine Staging-class target has not been
  performed. **"CD mechanism merged" is explicitly not the same claim
  as "real Staging exists" or "a real deployment/rehearsal has
  occurred."**
- **Provider status:** OD-PR24-1 remains resolved at the
  architecture-class level (Managed Application Platform + Managed
  PostgreSQL) — this governance close-out does not reopen it. Selecting
  a specific vendor within that approved class is now an
  execution/configuration decision, not an unresolved Owner Decision;
  any paid resource provisioning still requires explicit Owner
  approval, per existing policy.
- **Hostname status:** OD-PR24-5's explicit hostname-deferral policy
  remains resolved and is not reopened — the provider-managed HTTPS
  hostname remains sufficient for Staging; the concrete Production
  custom hostname remains a later Production-Go-Live
  execution/configuration input.
- **PR24E/F/G status:** PR24E (UAT Readiness), PR24F (Pilot Execution),
  and PR24G (Production Go-Live Governance) all remain **NOT STARTED**.
  PR24E's start is gated on real Staging availability and sufficient
  operational deployment/backup evidence, not merely on PR24D's
  code/tooling being merged. Pilot and Production have not been
  executed. **PR24 overall remains in progress, not complete.**
- **Governance docs synced by this PR
  (`docs/pr24d-post-merge-governance-closeout`):** `docs/ROADMAP.md`,
  `docs/ROADMAP_STATUS.md`, `knowledge/CONTEXT.md`,
  `knowledge/PROJECT_MEMORY.md`, and
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` (header
  status line, §18 mechanism note, §29 PR24D bullet) — every
  "current baseline"/"PR24D in progress"/"PR24C ... current baseline"
  occurrence swept to the new baseline and the code/tooling-complete-
  but-operationally-pending distinction above, while every purely
  historical baseline-chain entry (PR24B's `d4a40349f...`, PR24C's
  `cd9764ef...`, and earlier) was left as historical record, not
  erased. `docs/runbooks/PR24_STAGING_DEPLOYMENT_RUNBOOK.md` and
  `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md` were inspected and
  found not stale — both already correctly describe the "CD mechanism
  proof" vs. "real Staging exists" and "CI proves tooling" vs. "Staging
  rehearsal proves operational readiness" distinctions in present tense
  that remains accurate after this merge, so neither was edited.
  `knowledge/CHANGE_HISTORY.md` was left unchanged, consistent with this
  repository's standing practice of not recording routine PR merges
  there (see prior governance close-out entries for the same rationale).
- **No new Owner Decisions created.** No `backend/**`, `frontend/**`,
  `.github/workflows/**`, `docker-compose*`, `Dockerfile*`,
  `alembic/**`, or `tests/**` file was touched by this governance
  close-out — docs/knowledge only.
- **Status:** This governance close-out PR itself is Draft, **not
  merged**.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** GitHub PR #133's own merge record and Final Merge Gate
  verification, and the "PR24D Post-Merge Governance Close-out" task's
  own binding specification.


## 2026-08-30 — PR #134 Fix Round 1 (independent review, P1): stale-state
sweep incomplete — four confirmed stale current/normative items
corrected, full six-file re-sweep performed, still not merged

- **Finding (independent review, P1, blocking):** at reviewed head
  `895e41e10181093c2194f110d0bdb04f5e93d1c5`, the base-round sweep
  fixed every occurrence tied to the *most recent* baseline transition
  (PR24C → PR24D) but missed four older, pre-existing stale items that
  predate this governance PR — each either directly labeled a
  long-superseded SHA as the "current baseline" or described an
  already-merged PR as still in progress:
  1. `docs/ROADMAP.md`: PR23C's paragraph (squash SHA `c10f5082...`)
     read "... current baseline — see the top of this document)"
     instead of "historical — see the top of this document)" — an
     isolated copy-paste inconsistency, since every sibling paragraph
     in the same list (PR23B, PR23D) correctly said "historical."
  2. `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §2: "
     **Current authoritative baseline:** `f35fe716...` (GitHub PR #128,
     PR23F)." — accurate when this planning round began, now stale;
     the baseline has since advanced four times (PR24 Owner Decision
     Closure, PR24B, PR24C, PR24D).
  3. `knowledge/PROJECT_MEMORY.md`: two separate instances —
     (a) "Current authoritative baseline: `599478992d...`" inside a
     long historical narrative paragraph describing the state right
     after GitHub PR #129 merged, never re-labeled as historical when
     later baselines superseded it; (b) "...itself since superseded by
     `d64d50d...`, PR21E, **the current baseline**; see 'Current
     baseline and Roadmap' above" — the appositive directly (if
     ambiguously) labeled the old PR21E SHA itself as the current
     baseline, rather than only pointing the reader to the current
     baseline section.
  4. `knowledge/CONTEXT.md`: "PR23F (Cutover Runbook + Final Governance
     Close-out) is now in progress, not yet merged." — PR23F merged as
     GitHub PR #128 long ago; this sentence was never updated after
     that merge.
- **Fix:** each item reclassified as historical/merged with an explicit
  qualifier and, where useful, a pointer to the true current baseline —
  never deleted, never silently replaced with the new SHA as if it had
  always been current. Specifically: (1) `c10f5082...` now reads
  "historical" matching its siblings; (2) the design doc's §2 baseline
  line now reads "Baseline at the time this PR24 planning round began
  (historical): `f35fe716...` ... The repository's current
  authoritative baseline is now `84144f096aacb9e2687422c7cd84cc1354346aa7`
  ... see `docs/ROADMAP.md`'s 'Current baseline' section"; (3a) the
  PROJECT_MEMORY.md `599478992d...` line now reads "**Historical —
  baseline at that point in this narrative (before PR24B/C/D merged;
  now historical/superseded — see 'Current baseline and Roadmap' at
  the top of this document for the live value,
  `84144f096aacb9e2687422c7cd84cc1354346aa7`):**"; (3b) the PR21E
  appositive now reads "...itself since superseded by `d64d50d...`,
  PR21E's own baseline at that time, itself since superseded multiple
  times over; see 'Current baseline and Roadmap' above for the live
  value" — no SHA is now described as *being* the current baseline
  except `84144f096aacb9e2687422c7cd84cc1354346aa7` itself; (4) the
  CONTEXT.md sentence now reads "PR23F ... has since also merged too
  (GitHub PR #128, historical) — **Roadmap PR23 overall is fully
  implementation-complete.** PR24's architecture/design, all six Owner
  Decisions, PR24B, PR24C, and PR24D's code/tooling have since also
  merged too — see 'Current baseline' above for the live baseline
  (`84144f096aacb9e2687422c7cd84cc1354346aa7`)."
- **Full six-file re-sweep performed** (not just the four reported
  items): grepped `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `knowledge/CONTEXT.md`, `knowledge/PROJECT_MEMORY.md`,
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`, and
  `docs/DECISION_LOG.md` for `current baseline`, `current authoritative
  baseline`, `authoritative baseline`, `repository baseline`, `baseline
  entering`, `baseline is`, `in progress`, `not yet merged`,
  `unmerged`, `pending merge`, and every older baseline SHA
  (`c10f5082...`, `d4a40349f...`, `cd9764ef...`, `599478992d...`,
  `f35fe716...`, `f64f7d1...`). Every hit was read in full surrounding
  context and classified: (A) current/normative stale — the four items
  above, all fixed; (B) historical and already clearly labeled ("
  Historical — superseded by...", "...historical)", a dated
  `## YYYY-MM-DD —` `DECISION_LOG.md` entry header) — left unchanged,
  no history erased; (C) ambiguous — none remained after the fix; every
  occurrence now unambiguously reads either as the one current
  baseline (`84144f096aacb9e2687422c7cd84cc1354346aa7`) or as
  explicitly historical. `docs/ROADMAP.md`'s many "...the current
  baseline above/at the top of this document/section" phrases are
  cross-reference pointers to the live "Current baseline" section, not
  appositives naming an old SHA as current, and were correctly left
  as-is. `docs/DECISION_LOG.md`'s own dozens of "new authoritative
  baseline" statements are inside dated, append-only historical log
  entries (this repository's standing convention: entries are never
  retroactively edited) and were correctly left as-is.
- **Single-current-baseline contract verified:** after the fix, every
  changed file's normative prose that answers "what is the repository's
  current authoritative baseline" gives exactly one value —
  `84144f096aacb9e2687422c7cd84cc1354346aa7` — with no competing
  answer remaining in current/normative text.
- **Preserved unchanged:** PR24D code/tooling-complete vs.
  operational-Staging-evidence-pending distinction (not collapsed into
  a bare "PR24D complete" anywhere); PR24E/F/G not-started status;
  OD-PR24-1/OD-PR24-5 not reopened; no new Owner Decision created; the
  "baseline entering this governance close-out" wording (never
  "baseline adoption"); no future squash SHA invented.
- **Status:** Draft, **not merged, still in progress**.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** independent review of GitHub PR #134 at reviewed head
  `895e41e10181093c2194f110d0bdb04f5e93d1c5`, and the "PR #134 — Fix
  Round 1" task's own binding specification.


## 2026-08-30 — GitHub PR #134 merged -- baseline folded in; PR24D-L1
(Local Docker Staging/UAT Foundation) started, not merged

- **Merge recorded:** GitHub PR #134, "PR24D — Post-Merge Governance
  Close-out", squash-merged into `claude/medical-equipment-pool-0c7fz0`
  on top of `84144f096aacb9e2687422c7cd84cc1354346aa7` (GitHub PR #133,
  PR24D). Real squash-merge SHA:
  `7e2bfb2001642ea9a9754310b85d1911b7b2be5c`. Final reviewed
  feature-branch head: `32998db1794e479a676f5d6cdaa7ac248f9a8b80` —
  independent Final Merge Gate confirmed **zero reviews, zero comments,
  zero review threads**, CI green 6/6 on that exact head, the reviewed
  head's tree verified byte-identical to the merged squash commit's
  tree (`git diff 32998db... 7e2bfb2... --stat` produced no output),
  and the squash commit's sole parent confirmed as
  `84144f096aacb9e2687422c7cd84cc1354346aa7`. Per this repository's
  standing process, no separate self-referential "baseline adoption" PR
  was created — it became authoritative immediately upon merge,
  recorded here by this PR (`feat/pr24d-local-staging-installer`, the
  next PR that legitimately touches these governance files).
- **Fold-in swept across:** `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `knowledge/CONTEXT.md`, `knowledge/PROJECT_MEMORY.md` — every
  "current baseline"/"current authoritative baseline" occurrence
  previously pointing at `84144f0...` (GitHub PR #133) reclassified as
  historical, pointing to `7e2bfb2...` (GitHub PR #134) as the sole
  current value; no historical entry erased.
- **Owner direction (2026-08-30): no current budget for paid cloud
  infrastructure.** The Owner explicitly approved proceeding with a
  zero-cost **local execution of the existing Staging/UAT environment
  class** using Docker on a Windows PC, reachable by other authorized
  devices on the same LAN over plain HTTP, plus building an
  installer/deployment mechanism for it — Setup.exe/GUI explicitly
  deferred until a script-based installer engine is proven. **This is
  explicitly NOT a fourth environment** — OD-PR24-4's taxonomy
  (Development, Staging/UAT, Production, §28 of
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`) is
  unchanged; local execution is a hosting/execution method for the
  existing Staging/UAT class only. This is treated as an
  execution/configuration decision under already-approved PR24
  architecture, not a new Owner Decision — no new OD ID was created.
- **PR24D-L1 (Local Docker Staging/UAT Foundation) started, not
  merged**, from baseline `7e2bfb2001642ea9a9754310b85d1911b7b2be5c`.
  Split proposed and Owner-confirmed per the task's own §43 (three
  slices, reviewability over convenience, matching this repository's
  usual one-concern-per-PR precedent): **PR24D-L1 (this round)** —
  `deployment/local-staging/compose.yml` + `.env.example`; **PR24D-L2
  (planned)** — the script-based installer engine; **PR24D-L3
  (planned)** — local backup/restore rehearsal wrappers + the full
  operator runbook + final governance sync.
- **Architecture finding surfaced during required reading, resolved by
  explicit Owner choice before implementation:** the refresh-token
  cookie's `Secure` attribute (`backend/app/api/v1/auth.py`) was
  unconditionally tied to `ENVIRONMENT == "production"`, and this
  repository's Staging/UAT proof mechanism (`cd-staging.yml`) has
  always run under `ENVIRONMENT=production` (to keep
  `validate_production_secrets()`'s hardened checks in effect). Local
  execution on a LAN host has no TLS certificate available without paid
  infrastructure or internal PKI — plain HTTP — and a browser silently
  drops a `Secure` cookie set over plain HTTP, breaking token refresh.
  Presented to the Owner as a three-way choice (decouple the cookie
  flag from `ENVIRONMENT` via a new explicit setting; run local
  execution under `ENVIRONMENT=development` instead, losing
  `validate_production_secrets()`'s hardened checks; or accept forced
  re-login roughly every 15 minutes as a documented limitation). Owner
  chose the first. **Fix:** a new `COOKIE_SECURE: bool | None = None`
  setting (`backend/app/core/config.py`) with a `cookie_secure`
  property defaulting to `ENVIRONMENT == "production"` (the exact
  previous behavior — real Production and every other existing
  deployment are unaffected unless they, too, explicitly override it,
  which they must never do) unless explicitly set, which always wins.
  `app.api.v1.auth._set_refresh_cookie` now reads `settings.cookie_secure`
  instead of `settings.ENVIRONMENT == "production"` directly. Only
  `deployment/local-staging/compose.yml` sets `COOKIE_SECURE=false`.
- **`deployment/local-staging/compose.yml`:** PostgreSQL, Redis,
  backend, frontend — reuses the existing `backend/Dockerfile`/
  `frontend/Dockerfile` unchanged, no separate local-only application
  build. PostgreSQL and Redis are never published to the host (LAN
  clients reach only `frontend`'s nginx reverse proxy, which already
  proxies `/api/` to `backend` over the internal Docker network per
  the existing `frontend/nginx.conf` — browser requests are same-origin,
  so LAN clients need no CORS configuration and hit no
  `localhost`-means-a-different-machine trap). Exactly one backend
  replica running exactly one Uvicorn worker (unchanged
  `backend/Dockerfile` `--workers 1` invariant; `deploy.replicas` is
  deliberately not set since it is Swarm-only and silently ignored by
  plain `docker compose up` — the real invariant is "never run
  `--scale backend=N`", documented in the file's own header and
  asserted by a static test). `ENVIRONMENT=production` fixed (not
  configurable) to keep `validate_production_secrets()` in effect;
  `COOKIE_SECURE=false` fixed for the reason above. Every secret-shaped
  variable (`POSTGRES_PASSWORD`, `JWT_SECRET_KEY`, `ALLOWED_ORIGINS`)
  uses Compose's required (`:?`) interpolation form, never a silent
  default (`:-`) — `docker compose config` fails closed if any is
  unset, empirically verified against both a fully-populated and a
  missing-secret `.env`. No MinIO/S3 service is included: confirmed via
  `grep -rln S3_ENDPOINT backend/app` that no application code actually
  consumes it (`import_source_blobs` content lives in PostgreSQL, per
  PR24C's own §5 finding) — matches the task's own required-services
  list (PostgreSQL, Redis, backend, frontend) and avoids exposing an
  unused attack surface. `deployment/local-staging/.env` is covered by
  the existing root `.gitignore`'s unqualified `.env` pattern (verified
  empirically: staging the directory with a populated `.env` present
  adds only `compose.yml`/`.env.example`).
- **Tests:** `backend/tests/test_environment_canonicalization.py`
  gains 5 tests for the `COOKIE_SECURE` override (default-derives-from-
  ENVIRONMENT in both directions; explicit `False` overrides
  `ENVIRONMENT=production`; explicit `True` overrides
  `ENVIRONMENT=development`; the actual `Set-Cookie` header reflects
  the override in both the overridden and un-overridden production
  case) — all existing cookie/environment tests in that file continue
  to pass unchanged. `backend/tests/test_pr24d_local_staging_compose.py`
  (new, 15 tests) — pure YAML-structure assertions against
  `deployment/local-staging/compose.yml`: no PostgreSQL/Redis/backend
  host-port exposure, only `frontend` publishes a port, PostgreSQL's
  persistent named volume, no `deploy.replicas` reliance, the backend
  healthcheck gates on `/api/v1/ready` (not `/health`), frontend waits
  on backend `service_healthy`, `ENVIRONMENT`/`COOKIE_SECURE` fixed
  values, no hardcoded secret literal or IP address anywhere in the
  file, every secret-shaped variable uses the required (not default)
  interpolation form, `.env.example` ships with every secret field
  left blank, and `.env` remains gitignored.
- **Design doc updated:** `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`
  gains §32 ("Local Staging/UAT Execution Mode (PR24D-L)") — full
  architecture diagram, the identity contract with §18's existing CD
  mechanism, the `COOKIE_SECURE` deviation and why, the binding **"LOCAL
  evidence, never real managed-Staging evidence"** classification
  (matching §18/§21's existing "CD mechanism proof" vs. "real Staging
  exists" distinction and `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md`'s
  "CI proves tooling" vs. "Staging rehearsal proves operational
  readiness" distinction), the planned PR24D-L2/L3 slice sequence, and
  the explicit out-of-scope list.
- **Preserved unchanged, not re-litigated:** every PR24B/C/D invariant
  (§9/§14/§15/§15A production configuration checks, the readiness
  contract, the scheduler single-instance invariant, the digest-pinned
  CD mechanism); OD-PR24-4's three-environment taxonomy (not a fourth
  environment); OD-PR24-1's architecture-class-only resolution (no
  provider selected, no paid resource provisioned); OD-PR24-5's
  hostname-deferral policy; no equipment lifecycle/business-rule
  change; no PWA/offline application mode. PR24E remains **NOT
  STARTED** and is not being started by this PR — local execution is
  preparatory operational infrastructure work only; whether to begin
  limited local UAT preparation or require further operational
  validation first is an Owner decision this PR does not make.
- **Status:** Draft, **not merged, PR24D-L1 in progress**. This is the
  first of three planned PR24D-L slices, not the start of PR24E.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the "PR24D-L — Local Staging Execution & Installer
  Foundation" task's own binding specification, and GitHub PR #134's
  own merge record and Final Merge Gate verification.

## 2026-08-31 — GitHub PR #135 Fix Round 1 (independent review, REQUEST
CHANGES): Redis startup gating, single-backend structural guard, stale
runbook references

- **Review scope:** PR #135 ("PR24D-L1 — Local Docker Staging/UAT
  Foundation"), reviewed exact head `08214ef0e75a246b58c62e13b7c3f8c9795ca766`
  against base `7e2bfb2001642ea9a9754310b85d1911b7b2be5c` (GitHub PR
  #134). Verdict: REQUEST CHANGES — two blocking findings (P1-A, P1-B),
  one non-blocking-but-fix-this-round finding (P2).
- **P1-A — Redis was accidentally a hard startup dependency:**
  `deployment/local-staging/compose.yml`'s `backend` service depended on
  `redis: condition: service_healthy`, contradicting the binding runtime
  contract (`GET /api/v1/ready`: PostgreSQL blocking, Redis degraded/
  non-blocking) — an unhealthy Redis would have prevented `backend`
  (and therefore `frontend`, which waits on `backend`) from starting at
  all. **Fix:** the `redis` health-gated dependency was removed from
  `backend`'s `depends_on` entirely (not downgraded to
  `service_started`) — verified via `backend/app/core/redis.py` that
  every Redis-touching function already wraps its call in try/except and
  fails open (cache misses become no-ops; refresh-token validation
  treats an unreachable Redis as valid rather than locking users out),
  so no ordering guarantee was being relied on in the first place.
  `postgres`'s `service_healthy` dependency is unchanged. New regression
  test: `test_redis_is_not_a_health_gated_startup_dependency_for_backend`.
- **P1-B — single-backend/single-scheduler invariant was documented but
  not structurally enforced:** a comment saying "never run `--scale
  backend=N`" does not stop anyone from running it. **Fix:** `backend`
  now sets a fixed `container_name: mep-local-staging-backend` —
  Compose refuses to create two containers sharing one name, so
  `docker compose up --scale backend=2` fails structurally, not just by
  convention. Rationale documented at the `container_name` line itself
  (not merely "do not scale"). New regression tests:
  `test_backend_has_fixed_container_name_to_structurally_block_scaling`
  and `test_backend_dockerfile_worker_count_is_one` (asserts
  `backend/Dockerfile`'s CMD specifies exactly `--workers 1` directly,
  since the container-count guard alone says nothing about worker count
  inside a single container). Actual `docker compose up --scale
  backend=2` failure was **not executed** — this sandbox has no Docker
  daemon (`docker info` fails to reach `/var/run/docker.sock`, consistent
  with every prior PR24 round); the guard is proven statically
  (`container_name` present in `docker compose config` output) and by
  the Compose semantics documented above, not by a live run.
- **P2 — stale forward-references to the not-yet-existing operator
  runbook:** `deployment/local-staging/compose.yml`'s header,
  `backend/app/core/config.py`'s `COOKIE_SECURE` comment, and
  `backend/tests/test_environment_canonicalization.py`'s test-section
  comment all pointed to `docs/runbooks/PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md`
  as if it already existed; it is planned for PR24D-L3 and does not
  exist yet. **Fix:** all three (plus
  `backend/tests/test_pr24d_local_staging_compose.py`'s module docstring,
  found during the same-class sweep) now point to
  `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md` §32 as
  current authority, with the runbook explicitly labeled "planned for
  PR24D-L3, does not exist yet." Swept the full PR #135 diff against
  base `7e2bfb2` for any other L2/L3-only path (`install.ps1`,
  `start.ps1`, `stop.ps1`, `status.ps1`, `update.ps1`, `backup.ps1`,
  `restore.ps1`, `uninstall.ps1`, `lib/Common.ps1`, `Setup.exe`)
  referenced as if it existed — none found. The two remaining mentions
  of the runbook filename (design doc §32's own "planned PR24D-L3"
  paragraph, and compose.yml's own corrected header) are both already
  explicitly labeled planned, not presented as a current navigation
  target.
- **Same-class sweep (review item 14):** confirmed no other optional
  service in the compose file is incorrectly health-gated as a hard
  dependency — only `postgres` (required infrastructure) and `backend`
  (via `frontend`'s dependency on it, itself required for the readiness
  contract) use `service_healthy`.
- **Preserved unchanged, per the review's own instructions:** the
  `/api/v1/health` (liveness) / `/api/v1/ready` (PostgreSQL-blocking,
  Redis degraded/non-blocking) readiness contract; the `COOKIE_SECURE`
  decoupling fix and its regression tests; all production-secret/DB/
  origin hardening; PostgreSQL/Redis LAN non-exposure; no scope
  expansion into PR24D-L2 (installer scripts), PR24D-L3 (backup/restore
  wrappers, runbook), Setup.exe, any cloud provider, or PR24E+.
- **Validation:** `python3 -c "import yaml; yaml.safe_load(...)"` on
  the edited compose file; `docker compose -f compose.yml --env-file
  <test-env> config` renders cleanly with `container_name` present and
  no `redis` key under `backend.depends_on`; the same command with
  `POSTGRES_PASSWORD` unset still fails closed with its original error
  message (no regression to the required-secret fail-closed behavior);
  `pytest backend/tests/test_pr24d_local_staging_compose.py
  backend/tests/test_environment_canonicalization.py
  backend/tests/test_startup_security.py
  backend/tests/test_pr24d_workflow_static.py` → 107 passed (104 prior
  + 3 new); `git diff --check` clean; changed-file scope confirmed as
  exactly `deployment/local-staging/compose.yml`,
  `backend/app/core/config.py`,
  `backend/tests/test_environment_canonicalization.py`,
  `backend/tests/test_pr24d_local_staging_compose.py` — no L2/L3 files
  added.
- **Status:** Draft, not merged. Fix Round 1 addressed; awaiting CI and
  independent re-review of the new exact head.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** PR #135's independent review (Fix Round 1, REQUEST
  CHANGES) and this repository's own `backend/app/core/redis.py`/
  `backend/Dockerfile`/`backend/app/worker/scheduler.py` as the
  evidentiary basis for both fixes.

## 2026-08-31 — GitHub PR #135 Fix Round 2 (incremental review, APPROVE
WITH NON-BLOCKING COMMENTS): final stale-runbook sentence, PR body CI
status accuracy

- **Review scope:** PR #135, reviewed exact head
  `5f77d313cafae3d982205205dd62a5936a0086ac` against base
  `7e2bfb2001642ea9a9754310b85d1911b7b2be5c`. Verdict: APPROVE WITH
  NON-BLOCKING COMMENTS — both Fix Round 1 P1 findings (Redis startup
  gating, single-backend structural guard) confirmed resolved and
  explicitly not reopened; two P2 documentation cleanups remained.
- **P2-1 — one stale future-runbook sentence survived Fix Round 1:**
  `deployment/local-staging/compose.yml`'s header still read "...not a
  substitute for a real managed Staging environment or a real
  managed-Staging backup/restore rehearsal -- see that runbook's own
  evidence-classification section for why," where "that runbook" meant
  the not-yet-existing `docs/runbooks/PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md`
  — a broken current navigation target, the same class of issue Fix
  Round 1 corrected elsewhere in the same file. **Fix:** reworded to
  point at `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`
  §32's own "Evidence classification" paragraph (verified to exist at
  that file's line 1959) instead. Re-swept the full diff for
  `PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md`: the only two remaining
  occurrences (compose.yml's own header naming it as "planned for
  PR24D-L3 and does not exist yet," and design doc §32's own "planned
  PR24D-L3" paragraph) are both already explicitly labeled planned, not
  a current navigation target; a third occurrence in this log's own Fix
  Round 1 entry is an accurate historical record of what was fixed then,
  left unchanged per this log's append-only convention.
- **P2-2 — PR body understated its own CI status:** the body still said
  "Was 6/6 green on `08214ef`; re-verify on new head after Fix Round 1
  push" and left the CI checklist item unchecked, even though GitHub
  had already reported 6/6 green on exact head `5f77d313...` before this
  round began. **Fix:** PR body's Evidence table and merge-readiness
  checklist updated to state CI verified 6/6 green on `5f77d313...`
  exactly, plus a new "Fix Round 2" section.
- **No runtime/architecture change in this round**, per the review's own
  instruction — the only diff is the one compose.yml comment sentence
  plus the PR body/DECISION_LOG documentation updates. Re-verified after
  editing: `backend.depends_on` is PostgreSQL-only (`service_healthy`),
  Redis remains absent from `backend.depends_on`, `container_name:
  mep-local-staging-backend` unchanged, `backend/Dockerfile` still
  specifies exactly one Uvicorn worker — all four P1 invariants intact.
- **Validation:** `python3 -c "import yaml; yaml.safe_load(...)"` on the
  edited compose file; `docker compose -f compose.yml --env-file
  <test-env> config` renders cleanly with `container_name` and the
  PostgreSQL-only `depends_on` both still present; `pytest
  backend/tests/test_pr24d_local_staging_compose.py
  backend/tests/test_environment_canonicalization.py
  backend/tests/test_startup_security.py
  backend/tests/test_pr24d_workflow_static.py` → 107 passed (no change
  in count, confirming no test-affecting regression); `git diff --check`
  clean; functional fix surface confirmed as exactly
  `deployment/local-staging/compose.yml` -- this DECISION_LOG file was
  also updated in the same commit, but append-only, to record this
  round's governance/review evidence, not as part of the functional fix
  surface itself.
- **Status:** Draft, not merged. Fix Round 2 addressed; awaiting CI and
  final independent re-review of the new exact head.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** PR #135's incremental review (Fix Round 2, APPROVE WITH
  NON-BLOCKING COMMENTS) and `docs/design/PR24_PRODUCTION_DEPLOYMENT_GO_LIVE_PLAN.md`
  §32 as the evidentiary basis for the corrected cross-reference.

## 2026-08-31 — PR #135 Fix Round 3 (final exact-head review, APPROVE
WITH ONE NON-BLOCKING DOCUMENTATION COMMENT): DECISION_LOG
functional-fix-surface wording clarified

- **Review scope:** PR #135, reviewed exact head
  `918edbc7bb1963e4e71b1fe9471f80772789daf0`. Verdict: APPROVE WITH ONE
  NON-BLOCKING DOCUMENTATION COMMENT — all previous functional and
  architectural findings (Fix Rounds 1 and 2) confirmed resolved; only
  one documentation/evidence wording issue remained.
- **Finding:** this log's own Fix Round 2 entry (immediately above)
  said the changed-file scope for that round "was exactly
  `deployment/local-staging/compose.yml`," but that round's commit also
  changed `docs/DECISION_LOG.md` itself (this file) to record the round.
  Technically inaccurate as written -- conflated the functional fix
  surface with this file's own governance/review-evidence append.
- **Fix:** the Fix Round 2 entry's validation bullet was edited in
  place (not superseded by a new entry, since the underlying fact
  pattern was already fully and correctly described elsewhere in that
  same entry) to read: "functional fix surface confirmed as exactly
  `deployment/local-staging/compose.yml` -- this DECISION_LOG file was
  also updated in the same commit, but append-only, to record this
  round's governance/review evidence, not as part of the functional fix
  surface itself."
- **No runtime, architectural, test, or Compose behavior change** — the
  only diff in this round was the one-sentence DECISION_LOG wording fix.
- **Validation:** `git diff --check` clean; diff confirmed docs-only
  (`docs/DECISION_LOG.md`); CI 6/6 green on new exact head
  `85c0d0075a141ae50cba4a63f96b8cc39896de0f`.
- **Status:** Draft, not merged at the time of this round; merged
  shortly after (see the next entry).
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** PR #135's final exact-head review (Fix Round 3, APPROVE
  WITH ONE NON-BLOCKING DOCUMENTATION COMMENT).

## 2026-09-01 — GitHub PR #135 merged -- PR24D-L1 (Local Docker
Staging/UAT Foundation); PR24D-L2 (Local Staging/UAT Installer &
Operations Engine) started, not merged

- **Merge recorded:** GitHub PR #135, "PR24D-L1 — Local Docker
  Staging/UAT Foundation", squash-merged into
  `claude/medical-equipment-pool-0c7fz0` on top of
  `7e2bfb2001642ea9a9754310b85d1911b7b2be5c` (GitHub PR #134, PR24D —
  Post-Merge Governance Close-out). Real squash-merge SHA:
  `73652b062fb2ad6fdab4f7bbc0b743ff5f548e86`. Final reviewed
  feature-branch head: `85c0d0075a141ae50cba4a63f96b8cc39896de0f` —
  independent Final Merge Gate confirmed **zero reviews, zero comments,
  zero review threads**, CI green 6/6 on that exact head (post Fix
  Rounds 1-3), the reviewed head's tree verified byte-identical to the
  merged squash commit's tree (`git diff 85c0d00... 73652b0... --stat`
  produced no output), and the squash commit's sole parent confirmed as
  `7e2bfb2001642ea9a9754310b85d1911b7b2be5c`. Per this repository's
  standing process, no separate self-referential "baseline adoption" PR
  was created — it became authoritative immediately upon merge,
  recorded here by this PR (`feat/pr24d-l2-local-installer-engine`, the
  next PR that legitimately touches these governance files).
- **Fold-in swept across:** `docs/ROADMAP.md`, `docs/ROADMAP_STATUS.md`,
  `knowledge/CONTEXT.md`, `knowledge/PROJECT_MEMORY.md` — every "current
  baseline"/"current authoritative baseline"/"live value" occurrence
  previously pointing at `7e2bfb2...` (GitHub PR #134) reclassified as
  historical, pointing to `73652b0...` (GitHub PR #135) as the sole
  current value; two additional genuinely-stale pre-existing
  `84144f0...`-as-current-baseline references found during this sweep
  (one in `docs/ROADMAP_STATUS.md`'s "Current and planned sequence"
  paragraph, one in `knowledge/PROJECT_MEMORY.md`'s "live value"
  pointer) were also corrected; no historical entry erased.
- **PR24D-L2 (Local Staging/UAT Installer & Operations Engine) started,
  not merged**, from baseline `73652b062fb2ad6fdab4f7bbc0b743ff5f548e86`,
  per the second of the three PR24D-L slices agreed for PR24D-L1
  (PR24D-L3 — local backup/restore rehearsal + operator runbook + final
  governance sync — remains planned, not started).
- **Scope:** the script-based installer/operations engine —
  `deployment/local-staging/install.ps1`/`start.ps1`/`stop.ps1`/
  `status.ps1`/`update.ps1`/`uninstall.ps1` + shared
  `deployment/local-staging/lib/Common.ps1` — plus `compose.yml`'s own
  `restart: unless-stopped` addition (L1 did not set a restart policy;
  the installer's "Windows boots -> Docker Desktop starts -> containers
  recover" operational assumption requires one). Explicitly not
  Setup.exe (deferred, per Owner direction, until this script engine is
  proven); explicitly not `backup.ps1`/`restore.ps1` (PR24D-L3).
- **Administrator bootstrap:** reuses `app.scripts.bootstrap_admin`
  (PR24B) completely unchanged, invoked via `docker compose exec`
  against the running `mep-local-staging-backend` container. That CLI
  takes no `--password` argument at all -- it generates its own
  one-time password internally and prints it to stdout once -- so
  `install.ps1` never accepts, transports, stores, or logs a password;
  the bootstrap subprocess's output streams directly to the console
  (never captured into a PowerShell variable this script could later
  write to its own log file). No architecture gap requiring a STOP was
  found here (repository §3's own contingency).
- **Migration:** reuses `backend/scripts/deploy_migrate.py` (PR24D)
  completely unchanged, invoked via `docker compose run --rm --name
  mep-local-staging-migrate --no-deps backend python
  scripts/deploy_migrate.py --target-environment local-staging
  --artifact-sha <git rev-parse HEAD>` -- the explicit `--name` avoids
  colliding with the `backend` service's own fixed `container_name`
  (`mep-local-staging-backend`) that PR24D-L1 relies on for its
  structural scale guard. `start.ps1` never runs a migration; only
  `install.ps1` and `update.ps1` do, and only before the application
  starts, never as part of its boot.
- **Readiness/health-wait design:** uses Compose v2's own `docker
  compose up -d --wait --wait-timeout <N>` (health-gated dependency
  wait) instead of a hand-rolled HTTP polling loop, called twice --
  once naming only `postgres` (before migration), once naming only
  `backend`/`frontend` (after) -- so `redis` is never named on either
  `--wait` invocation and can therefore never block installation,
  preserving PR24D-L1's Redis-non-blocking contract structurally, not
  just by convention. Verified by a new regression test
  (`test_compose_redis_never_a_wait_gated_dependency_in_scripts`).
- **Secret generation:** `New-UrlSafeSecret` in `lib/Common.ps1` uses
  `System.Security.Cryptography.RandomNumberGenerator` (never
  `Get-Random`), base64url-encoded (alphabet-safe for direct
  interpolation into compose.yml's `DATABASE_URL`), empirically
  verified via real PowerShell 7.4.6 execution in this sandbox
  (installed from the official Microsoft release tarball) to produce
  distinct, correctly-charset-restricted values. `.env` generation
  (`New-LocalStagingEnvFile`) refuses to run if `.env` already exists;
  `install.ps1` only calls it inside the `Test-EnvFileExists`-guarded
  fresh-install branch, never on reinstall/existing-state paths --
  covered by new regression tests.
- **Uninstall safety:** default path (`docker compose down`, no `-v`)
  preserves all data; `-RemoveData` requires typing an exact
  confirmation phrase (`DELETE LOCAL STAGING DATA`) before the guarded
  `--volumes` removal call executes. Verified by a new regression test
  asserting the `--volumes` call is textually gated behind the
  `-RemoveData` parameter reference.
- **Update safety foundation:** `update.ps1` rebuilds from the
  currently checked-out repository source only (`docker compose build`,
  no image `:latest` pull, no `git pull`/`git checkout` of any kind --
  source acquisition is explicitly out of scope for this slice) and
  refuses to proceed at all unless `-AcknowledgeUpdateRisk` is passed,
  since PR24D-L3's backup/restore safety net does not exist yet --
  documented in the script's own module docstring as a known,
  deliberate limitation rather than a false claim of production-grade
  update safety.
- **Restart policy:** `restart: unless-stopped` added to all four
  compose.yml services (postgres/redis/backend/frontend) -- L1 did not
  set one; no Windows service, Task Scheduler job, or registry Run
  entry created (repository §28's own preference for the Docker-native
  mechanism, confirmed sufficient by inspection).
- **Validation evidence, explicitly classified:** STATIC VERIFIED (all
  7 `.ps1` files parsed cleanly with the real PowerShell 7.4.6 language
  parser, installed and run directly in this sandbox -- not merely
  claimed; `docker compose config` renders cleanly with `restart:
  unless-stopped` present on all four services; 24 new
  `backend/tests/test_pr24d_l2_installer_scripts.py` structural
  assertions plus all 107 prior PR24D-L1 tests pass, 131 total). CI
  VERIFIED: a new "PowerShell script validation" CI job (7th check,
  using ubuntu-latest's preinstalled `pwsh`) parses the same 7 files
  independently in CI. DOCKER EXECUTED / WINDOWS EXECUTED: **not
  performed** -- this sandbox has no Docker daemon (consistent with
  every prior PR24 round) and is not Windows; actual `docker compose
  up`, a real clean install, reinstall, start/stop/status cycle, LAN
  reachability, and the `--scale backend=2` structural-failure guard
  remain unverified until run on real Windows/Docker Desktop hardware.
  This is stated explicitly, not implied as done.
- **Preserved unchanged, not re-litigated:** all PR24B/C/D/D-L1
  invariants (fixed backend `container_name`, one Uvicorn worker,
  PostgreSQL-blocking/Redis-non-blocking readiness, `COOKIE_SECURE`
  decoupling, no PostgreSQL/Redis LAN exposure, no committed secrets);
  OD-PR24-4 taxonomy (still exactly Development/Staging/UAT/
  Production, no fourth environment introduced); OD-PR24-1
  architecture-class-only; no lifecycle/business-rule change. **PR24E
  remains NOT STARTED and is not being started by this PR** — a working
  local installer is still preparatory operational infrastructure, not
  managed-Staging evidence; whether to begin PR24D-L3 or reconsider the
  local-vs-managed path further is an Owner/next-task decision this PR
  does not make.
- **Status:** Draft, not merged. PR24D-L2 in progress — this is the
  second of three planned PR24D-L slices, not the start of PR24E, and
  Setup.exe was explicitly not implemented in this PR.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the "PR24D-L2 — Local Staging/UAT Installer & Operations
  Engine" task's own binding specification, GitHub PR #135's own merge
  record and Final Merge Gate verification, and this repository's own
  `backend/app/scripts/bootstrap_admin.py`/
  `backend/scripts/deploy_migrate.py`/`backend/app/core/redis.py` as
  the evidentiary basis for every reuse decision above.

## 2026-09-03 — GitHub PR #136 Fix Round 1 (independent review, REQUEST CHANGES): four P1 installer-correctness defects + one P2 state-detection defect -- fixed, not merged

- **Context:** PR #136 (PR24D-L2, Local Staging/UAT Installer &
  Operations Engine) received an independent review returning REQUEST
  CHANGES with four P1 blockers and one P2. The review's finding was
  that the installer's *documented* guarantees were not *structurally*
  enforced: several failure paths continued past a failed mutating step,
  and the installation lock could not actually exclude a second process.
- **P1-A — build was implicit, so migration could run against a stale
  image.** `install.ps1`/`update.ps1` relied on `docker compose up`'s
  implicit build behavior, so a cached image could satisfy the run and
  the migration could execute code that was not the reviewed source.
  Fixed by an explicit `docker compose build backend frontend`
  (`Invoke-MepBuildImages`) that runs BEFORE migration in both install
  and update and fails closed on a non-zero exit; the migration then
  uses `docker compose run --rm --no-build ...`, so it can only use the
  image that was just built. No `:latest` semantics and no claim of
  immutable artifact promotion: this is local-source mode, and the
  recorded provenance is the git `rev-parse HEAD` of the working tree.
  **[CORRECTED by the 2026-09-04 Fix Round 2 entry below — the
  `--no-build` half of this sentence was WRONG and must not be read as
  valid behavior. `docker compose run` has no such flag; the real CLI
  rejects it with "unknown flag: --no-build", so the migration as shipped
  in Fix Round 1 could not have run at all. The build-before-migrate
  ordering and the fail-closed build described above are correct and
  remain in force; the guarantee comes from that explicit build step, not
  from any flag on `run`. Left in place rather than rewritten because
  this log is append-only evidence of what was decided at the time.]**
- **P1-B — a fresh installation could complete without a usable
  Administrator.** Bootstrap failure was previously non-fatal. It is now
  mandatory whenever the installation has never completed: blank or
  cancelled operator input, or any non-zero exit from
  `app.scripts.bootstrap_admin`, is a hard install failure, and success
  metadata is NOT written. The backend remains the source of truth for
  whether an administrator exists -- the installer runs the existing
  backend CLI and classifies its refusal message ("an administrator
  already exists" is a satisfied precondition, not a failure); admin
  existence is never inferred from local installer metadata alone. The
  CLI's one-time generated password is printed to the console only and
  never passed to `Write-InstallLog`, and no password ever appears on a
  process command line.
- **P1-C — update ignored a failed stop before migrating.** The stop
  step's exit code is now checked, AND the backend is separately
  verified to be not running via `Get-MepServiceStates` before the
  migration runs -- an exit code alone is not accepted as proof. A
  failed stop aborts the update before any schema change. Ordering was
  also corrected so a failed build never leaves the previously working
  application stopped: build first, stop second.
- **P1-D — the installation lock was non-atomic.** The previous
  `Test-Path`-then-`Set-Content` lock file was a TOCTOU race and left
  stale locks behind after a crash. Replaced with a single named mutex
  (`Enter-MepMutationLock`/`Exit-MepMutationLock`) in one shared
  namespace covering install, update, uninstall, start, and stop;
  release is exception-safe via `finally`, and the OS releases the mutex
  automatically if the process dies. Contention fails immediately with a
  clear operator message rather than waiting silently. `status.ps1`
  remains read-only: it probes the lock to report BUSY but never holds
  it.
- **P2 — state detection hid stopped containers.** `docker compose ps`
  was replaced by `docker compose ps --all` everywhere (plain `ps` omits
  exited containers, so a fully stopped installation looked like it had
  no containers at all). State classification now validates the expected
  service set (postgres/redis/backend/frontend) and returns
  FRESH/EXISTING_HEALTHY/EXISTING_STOPPED/PARTIAL/AMBIGUOUS; metadata
  alone never implies healthy.
- **Structural change that made the above testable:** all native command
  execution was centralized behind a single seam, `Invoke-MepCommand`
  (executable plus an argument array; never `Invoke-Expression`), and
  the orchestration was extracted from the entry scripts into
  `deployment/local-staging/lib/Operations.ps1`. The entry scripts are
  now thin lock-holding wrappers. `$LASTEXITCODE` is handled in exactly
  one place instead of being duplicated inconsistently per script.
- **Same-class sweep (beyond the five reported findings):** one
  additional defect of the P1-C class was found and fixed --
  `-RemoveData` uninstall deleted `.env` and the install metadata with
  `-ErrorAction SilentlyContinue` and then reported "Data removed" even
  if the files survived, which would tell an operator their generated
  secrets were gone while they were still on disk. Removal is now
  verified and fails closed. Also swept and found clean: every
  `-AllowNonZeroExit` call site inspects its exit code (the single
  warning-only path, Redis, is deliberate and contract-backed); no
  `2>$null` suppression; no `| Out-Null` discarding a native command
  result; success metadata is written last in both install and update;
  every mutating entry script acquires the lock and releases it in
  `finally`.
- **Test evidence, explicitly classified.** POWERSHELL UNIT/MOCK: 26
  behavior tests in
  `deployment/local-staging/tests/Invoke-InstallerTests.ps1` dot-source
  the REAL `Common.ps1`/`Operations.ps1` and mock only the
  `Invoke-MepCommand` seam, so they exercise the shipped orchestration
  rather than duplicated pseudo-code; they were proved non-vacuous by
  mutation testing (deleting the build-before-migrate step, the stop
  exit-code check, and the uninstall removal verification each produced
  the expected failures, and each file was then restored byte-identical).
  These tests execute NO Docker command and are NOT an end-to-end
  installation. STATIC VERIFIED: 37 assertions in
  `backend/tests/test_pr24d_l2_installer_scripts.py`, plus all 8 `.ps1`
  files parsed with the real PowerShell 7.4.6 language parser. CI
  VERIFIED: the "PowerShell script validation" job now both parses every
  script and runs the behavior tests. DOCKER EXECUTED / WINDOWS
  EXECUTED: **not performed** -- this sandbox has no Docker daemon and
  is not Windows, so a real build, install, update, LAN check, and the
  mutex's behavior under real Windows contention remain unverified on
  target hardware. Cross-process mutual exclusion WAS verified
  empirically, but on Linux `pwsh` in this sandbox only.
- **Preserved unchanged, not reopened:** every PR24D-L1 invariant (fixed
  backend `container_name`, one Uvicorn worker, PostgreSQL-blocking and
  Redis-non-blocking readiness, `COOKIE_SECURE` decoupling, no
  PostgreSQL/Redis LAN exposure, no committed secrets) and every L2
  security property (no default administrator credentials, no secret
  logging, no password in argv, no `Invoke-Expression`, no automatic
  firewall weakening, no `down -v` in the default uninstall path, no
  `git pull`, no `:latest`).
- **Status:** Draft, not merged. PR24D-L3 NOT started; PR24E NOT
  started; Setup.exe NOT implemented; no cloud resources provisioned.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** GitHub PR #136's own Fix Round 1 review text, and this
  repository's `backend/app/scripts/bootstrap_admin.py`,
  `backend/scripts/deploy_migrate.py`, and `backend/app/core/redis.py`
  as the evidentiary basis for the bootstrap, migration, and
  Redis-non-blocking decisions above.

## 2026-09-04 — GitHub PR #136 Fix Round 2 (independent review, REQUEST CHANGES): three P1 state-transition/CLI defects -- fixed, not merged

- **Context:** PR #136 received a second independent review at exact head
  `af2999e4bab135333967f827ff824fca1500d021` returning REQUEST CHANGES
  with three P1 blockers. Their common axis, as the reviewer put it: a
  state transition must prove its precondition every time. The legitimate
  chain is FRESH -> install -> Administrator satisfied -> COMPLETED ->
  update. The path PARTIAL -> update -> COMPLETED must not exist, and
  installer state discovery must never depend on a resource the installer
  itself has not created yet.
- **P1-A — `docker compose run --no-build` is not a real flag.** Fix
  Round 1 introduced it believing it pinned the just-built image. It does
  not exist: the actual CLI answers `unknown flag: --no-build`, which was
  reproduced here against Docker Compose v5.1.1. The migration as shipped
  in Fix Round 1 therefore could not have run on any machine. Removed.
  `--build` was deliberately NOT substituted -- it would add a second
  implicit build during migration and weaken the explicit build-once
  sequence. The correct statement of the guarantee, now used everywhere:
  the installer explicitly builds backend/frontend before migration, and
  `docker compose run` does not request a build, so it uses the service
  image that explicit build produced. This is local-source mode and is
  not immutable artifact identity.
- **P1-B — fresh installation was structurally impossible.** State
  inspection ran `docker compose ps`, and every Compose subcommand first
  interpolates compose.yml. On a fresh checkout that fails two distinct
  ways -- `couldn't find env file: .../.env` with `--env-file`, and
  `required variable POSTGRES_DB is missing a value` without it -- both
  reproduced against the real CLI. The failure classified the machine
  AMBIGUOUS, so install aborted before it could generate the `.env` that
  would have made Compose work: a genuine deadlock on any first install.
  Fixed by inspecting container state through `docker ps --all --filter
  label=com.docker.compose.project=mep-local-staging --format json`,
  which reads no compose file and needs no env file, while the project
  label keeps the query scoped to this installation and unable to see
  unrelated containers. Deliberately NOT "fixed" by writing placeholder
  secrets so interpolation would succeed. Conflicting signals are still
  refused: no `.env` but project containers present remains AMBIGUOUS.
- **P1-C — update could launder an incomplete installation.** update.ps1
  accepted PARTIAL state and then wrote completion metadata, so an
  install whose Administrator bootstrap had failed could be marked
  completed by running update -- defeating the Fix Round 1 P1-B
  invariant entirely. update is an UPDATE mechanism, not an installation
  recovery mechanism. It now captures the completion precondition BEFORE
  any mutation (`Test-MepInstallCompleted`) and additionally accepts only
  EXISTING_HEALTHY or EXISTING_STOPPED; PARTIAL, AMBIGUOUS and FRESH all
  fail closed with an operator message naming `install.ps1` as the
  recovery path. As a structural backstop, update's metadata write passes
  `-RequireExistingCompletion`, making the writer itself incapable of
  performing the absent/false -> true transition; that transition belongs
  exclusively to a successful install that satisfied the Administrator
  invariant. The backend remains the source of truth for whether an
  administrator exists -- no local "admin exists" metadata was added, and
  no Administrator query was duplicated in PowerShell.
- **Recovery path, now documented explicitly:** a first install that
  failed after containers started but before the Administrator was
  created is recovered by running `install.ps1` again, which preserves
  `.env`, its secrets, and the PostgreSQL data, converges the deployment,
  retries the bootstrap, and only then records completion.
- **Test-quality correction (§19).** The Fix Round 1 suite encoded the
  invalid behavior: one test asserted `--no-build` *must* be present. It
  was deleted rather than preserved for being green -- tests are
  subordinate to actual Docker Compose behavior. Its replacement asserts
  that neither `--no-build` nor `--build` appears.
- **Mock fidelity (§20).** The mock seam previously returned success for
  any command, which is precisely how both defects survived a round of
  review. It now reproduces the real CLI's preconditions: `--no-build` is
  rejected as an unknown flag, and any `docker compose` call made while
  `.env` is absent fails with the interpolation/env-file errors observed
  from the real CLI. `.env` existence is dynamic, since a real install
  creates it partway through. Under these rules the fresh-install tests
  pass only because state inspection genuinely avoids Compose.
- **New CLI-level evidence (§3/§21).** `deployment/local-staging/tests/
  check-compose-cli-contract.sh` asks the real Docker CLI whether the
  installer's migration flags exist, and runs in CI. It is DAEMON-FREE --
  flag parsing and `--help` only, starting no container and building no
  image -- so it is not evidence of a real migration or installation. It
  was proved non-vacuous: reintroducing `--no-build` makes it fail.
  Recorded CLI: Docker Compose v5.1.1 locally; CI records its own
  `docker compose version`. No implementation detail is bound to a
  specific Compose version; the target is generally supported v2 CLI
  semantics.
- **Evidence, explicitly classified.** POWERSHELL UNIT/MOCK: 33 behavior
  tests pass, and all three fixes were mutation-proved (restoring
  `--no-build` -> 9 failures; reverting state inspection to
  `docker compose ps` -> 13 failures; removing the update completion
  precondition -> 1 failure; every file restored byte-identical). Note
  the third mutation initially killed nothing, because state
  classification alone already caught it -- a test that pinned the
  precondition independently was added rather than accepting the weaker
  signal. STATIC: 41 assertions in
  `backend/tests/test_pr24d_l2_installer_scripts.py`; all 10 `.ps1` files
  parse under the real PowerShell 7.4.6 parser. CLI VERIFIED
  (daemon-free): the Compose contract check above. DOCKER EXECUTED /
  WINDOWS EXECUTED: **still not performed** -- no daemon in this sandbox,
  and it is not Windows.
- **Preserved unchanged:** every Fix Round 1 fix (named mutex across the
  five mutating scripts with exception-safe release; stop exit-code check
  plus verified-stopped backend; mandatory Administrator bootstrap;
  build-before-migrate with fail-closed build; success metadata written
  last; full stopped-state visibility) and every PR24D-L1 invariant
  (Redis non-blocking, PostgreSQL blocking, fixed backend
  `container_name`, one Uvicorn worker, no LAN exposure of
  PostgreSQL/Redis, `COOKIE_SECURE` decoupling).
- **Status:** Draft, not merged. PR24D-L3 NOT started; PR24E NOT started;
  Setup.exe NOT implemented; no cloud resources provisioned.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** GitHub PR #136's own Fix Round 2 review text, and the
  Docker Compose v5.1.1 CLI in this sandbox as the evidentiary basis for
  every claim about `docker compose run` and `docker compose ps` above.

## 2026-09-04 — GitHub PR #136 Fix Round 3 (independent review, REQUEST CHANGES): installer state model contradicted the Redis non-blocking contract -- fixed, not merged

- **Context:** the three Fix Round 2 P1 findings were confirmed resolved at
  head `e763919605cae92aad81ffa6683d8812f1d856c7`. One new P1 remained:
  the installation state model still treated Redis as a required member
  of the complete service set, contradicting the binding architecture
  contract in which Redis is non-blocking/degraded.
- **The defect:** `Get-InstallationState` compared the count of found
  services against the count of a single undifferentiated
  `ExpectedServices = @(postgres, redis, backend, frontend)` set. So a
  deployment with completed metadata, PostgreSQL/backend/frontend healthy,
  `/api/v1/ready` passing, and only Redis missing returned **PARTIAL** --
  which then blocked install convergence and made `update.ps1` refuse the
  deployment outright. A legitimate, contractually tolerated Redis outage
  could lock an operator out of updating. A second instance of the same
  confusion: "any service running" also counted Redis, so a leftover Redis
  container turned an intentionally stopped application into PARTIAL
  instead of EXISTING_STOPPED.
- **Root cause, stated precisely:** "expected to exist normally" is not
  the same as "required for operational health". One set was being used
  for both questions.
- **Fix -- explicit service model.** `RequiredServices =
  @(postgres, backend, frontend)`; `OptionalServices = @(redis)`;
  `KnownServices = RequiredServices + OptionalServices`. Each use site is
  now classified by intent rather than sharing one list:
  - **Discovery/safety scope** (FRESH vs AMBIGUOUS) uses `KnownServices`.
    An orphan Redis container still proves a machine is not clean, so
    `.env` absent + only a Redis container remains AMBIGUOUS.
  - **Operational completeness** uses explicit `RequiredServices`
    membership. The magic count comparison is gone.
  - **"Any running"** (stopped-state recognition) uses `RequiredServices`
    only, so an optional service can never dominate the primary
    application state.
  - **Destructive operations** are unchanged -- `docker compose down`
    targets every project service by definition.
  - **Status display** shows all four, with Redis rendered through a
    separate optional-service formatter.
- **No new lifecycle state was invented.** `EXISTING_DEGRADED` was
  deliberately NOT added, since no architecture authority defines it.
  Redis degradation is surfaced through existing status reporting
  instead: `status.ps1` now prints `Redis: Degraded (not created)` /
  `Degraded (stopped)` / `Degraded (unhealthy)` plus an explicit
  `(non-blocking)` marker. Non-blocking must not mean invisible -- Redis
  is operationally useful, just not a precondition for health.
- **Deliberately unchanged:** `/api/v1/ready` semantics; `Start-MepRedis`
  remains best-effort with a warning and no retry loop; Redis was NOT
  added back to `depends_on`; backend/frontend Compose startup still does
  not depend on Redis; and the readiness/health rules were not redesigned
  (this round corrects service-presence classification only). The
  completion/Administrator invariant is untouched and still outranks
  Redis: `.env` present with `InstallCompleted` absent/false remains
  PARTIAL no matter how healthy Redis is.
- **Evidence, explicitly classified.** POWERSHELL UNIT/MOCK: 46 behavior
  tests pass, including the full A-J state matrix the review specified
  (Redis running/absent/stopped/unhealthy all -> EXISTING_HEALTHY;
  backend or postgres absent -> PARTIAL; required-all-stopped with Redis
  absent *or* still running -> EXISTING_STOPPED; orphan Redis without
  `.env` -> AMBIGUOUS; incomplete metadata -> PARTIAL), plus an
  update-with-Redis-absent regression and an invariant test asserting
  `KnownServices == RequiredServices + OptionalServices` so a future edit
  cannot silently drop a service. Mutation-proved: restoring the
  full-set count check reproduced the reported defect (3 failures,
  including the reviewer's exact scenario); counting Redis in "any
  running" broke stopped-state recognition (1 failure); dropping Redis
  from discovery scope broke orphan detection (1 failure); the file was
  restored byte-identical. STATIC: 43 assertions. DOCKER EXECUTED /
  WINDOWS EXECUTED: **still not performed.**
- **Preserved unchanged:** every Fix Round 1 and Fix Round 2 fix
  (explicit build before migration; no `--no-build`/`--build` on
  migration; env-free label-scoped state inspection; update requires a
  completed install and cannot create completion; mandatory fail-closed
  Administrator bootstrap; atomic named mutex across all five mutating
  scripts; stop exit-code plus verified-stopped backend; success metadata
  written last) and every PR24D-L1 invariant (PostgreSQL blocking, Redis
  non-blocking, fixed backend `container_name`, one Uvicorn worker, no
  PostgreSQL/Redis LAN exposure, `COOKIE_SECURE` decoupling).
- **Status:** Draft, not merged. PR24D-L3 NOT started; PR24E NOT started;
  no cloud resources provisioned.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** GitHub PR #136's own Fix Round 3 review text, and this
  repository's `backend/app/core/redis.py` and `/api/v1/ready`
  implementation as the evidentiary basis for treating Redis as
  non-blocking.

## 2026-09-04 — GitHub PR #136 Fix Round 4 (independent review, REQUEST CHANGES): update accepted EXISTING_STOPPED but migrated against a stopped database -- fixed, not merged

- **Context:** the Fix Round 3 Redis required/optional separation was
  confirmed correct at head
  `ae0c604fc2545613852d82c96b30a7e78c4109fe`. One new P1 remained.
- **The defect:** `Invoke-MepUpdate` accepts `EXISTING_STOPPED`, but the
  update sequence assumed PostgreSQL was already running. The path was
  build -> `Stop-MepApplication` -> `Invoke-MepMigration`, and the
  migration container runs with `--no-deps` (deliberately, because it must
  run before the application starts), so Compose does not start the
  database for it. Updating a deployment that was stopped therefore ran a
  migration against a stopped PostgreSQL and could not connect. The
  advertised stopped-update path was non-functional on a real deployment.
  A second, related wrongness: the same path issued
  `docker compose stop backend frontend` against an already-stopped
  application, so a "failed to stop" error could be raised against a
  deployment that was intentionally down.
- **What was NOT done, deliberately:** the fix is emphatically *not* to
  restrict update to `EXISTING_HEALTHY`. `EXISTING_STOPPED` is a correct
  state in the operational model; the bug was that orchestration forgot to
  restore the PostgreSQL prerequisite before migrating. State
  classification was not touched at all -- orchestration was fixed, not
  the state model.
- **Fix:**
  - The initial state is captured **once**, before any mutation, and every
    branching decision uses that snapshot. Re-reading state after the
    build/stop would risk branching on a state this function had itself
    just changed.
  - `EXISTING_HEALTHY` -> build -> stop backend/frontend and verify they
    are actually stopped -> converge PostgreSQL to healthy -> migrate ->
    start -> ready -> metadata.
  - `EXISTING_STOPPED` -> build -> **no stop is issued** (logged plainly
    as "already stopped") -> **start PostgreSQL and wait for healthy** ->
    migrate -> start -> ready -> metadata.
  - Both paths call the SAME existing `Start-MepPostgres`
    (`up -d --wait ... postgres`) rather than duplicating database-start
    logic. One call is correct for both entry states: it converges and
    verifies health when PostgreSQL is already running, and starts it when
    it is not.
  - PostgreSQL is never stopped by an update -- `Stop-MepApplication`
    still targets only backend/frontend, so no unnecessary database
    restart occurs during a healthy update.
- **Post-update running-state contract, chosen and documented:** a
  successful update always ends with the application RUNNING and READY,
  whichever state it started from. Updating a stopped deployment therefore
  leaves it started. This was chosen because `update.ps1` already ended
  with start + readiness, and inventing a preserve-original-stopped-state
  feature here would broaden scope; it is stated explicitly in
  `update.ps1` so it is not surprising, and remains available as a
  separate Owner-requested change.
- **Redis:** untouched and still non-blocking. It is not required before
  migration, and its absence or degradation does not affect either update
  path (covered by regression tests for both).
- **Evidence, explicitly classified.** POWERSHELL UNIT/MOCK: 57 behavior
  tests pass, including the full Fix Round 4 matrix -- healthy-path
  ordering (build -> stop -> verify -> PostgreSQL -> migrate -> start ->
  metadata), stopped-path ordering (build -> no stop -> PostgreSQL ->
  migrate -> start -> metadata), PostgreSQL-start failure on the stopped
  path and PostgreSQL-health failure on the healthy path both blocking
  migration and metadata, stop-failure regression, and Redis-degraded
  regressions for both paths. Ordering is asserted on the recorded
  orchestration calls, not on source order. Mutation-proved: removing
  `Start-MepPostgres` from update reproduced the reported defect (6
  failures); moving it after the migration (6 failures); always issuing
  the stop (1 failure). The file was restored byte-identical.
  - The mock harness was also corrected: it previously returned a static
    container list, so it kept reporting the backend as running after a
    successful `stop` and the healthy path could not be exercised at all.
    Container state now reflects the stop/up commands already issued, and
    a stop that reports success while the service stays up is simulated
    explicitly rather than by accident -- that is the case the stop
    verification exists for.
  - STATIC: 46 assertions, including a structural backstop that every
    migration call site in both install and update is preceded by the
    PostgreSQL health gate, so no new migration path can be added without
    it. DOCKER EXECUTED / WINDOWS EXECUTED: **still not performed** -- no
    daemon in this sandbox and it is not Windows, so no real
    stopped-deployment update was run.
- **Preserved unchanged:** update eligibility (only completed
  installations, only EXISTING_HEALTHY/EXISTING_STOPPED; PARTIAL, FRESH
  and AMBIGUOUS still fail closed), the completion/Administrator
  invariant and `-RequireExistingCompletion`, metadata written last, the
  stop exit-code check plus verified-stopped backend, explicit build
  before migration, absence of `--no-build`/`--build`, env-free
  label-scoped state discovery, the Redis required/optional separation,
  the named mutex across all five mutating scripts, fixed backend
  `container_name`, one Uvicorn worker, no PostgreSQL/Redis LAN exposure,
  and the `COOKIE_SECURE` contract.
- **Status:** Draft, not merged. PR24D-L3 NOT started; PR24E NOT started;
  no cloud resources provisioned.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** GitHub PR #136's own Fix Round 4 review text, and this
  repository's `lib/Operations.ps1` migration invocation (`--no-deps`) as
  the evidentiary basis for treating database availability as an explicit
  precondition.

## 2026-09-04 — PR24D-L3 started: Local Backup/Restore Operations, Rehearsal & Operator Runbook (baseline 9928201 folded in)

- **Baseline entering this work:**
  `9928201334e52be7301f6e1f1095e8c356a5a80d` — the real squash SHA of
  GitHub PR #136 (PR24D-L2). Folded in here rather than via a separate
  baseline-adoption PR, per the standing convention.
- **Status:** PR24D-L1 COMPLETE/MERGED (#135,
  `73652b062fb2ad6fdab4f7bbc0b743ff5f548e86`); PR24D-L2 COMPLETE/MERGED
  (#136, `9928201334e52be7301f6e1f1095e8c356a5a80d`); PR24D-L3 IN
  PROGRESS until merged; PR24E/F/G NOT STARTED; no cloud provider
  selected and nothing provisioned.
- **PowerShell is orchestration only.** `backup.ps1`, `restore.ps1` and
  the new `lib/Backup.ps1` contain no backup engine: no `pg_dump`, no
  `pg_restore`, no manifest format, no checksum implementation, no
  retention logic. Every one of those decisions stays in PR24C's
  `backup_postgres.py` / `restore_postgres.py` / `prune_backups.py`,
  invoked unchanged. A static test asserts the absence of a duplicate
  implementation, because a second backup system is the failure mode this
  slice most needed to avoid.
- **Backup root:** `deployment/local-staging/backups/` on the host --
  gitignored, deliberately OUTSIDE the PostgreSQL Docker volume, so
  backups survive stop/start and the default uninstall and can be copied
  away with an ordinary file copy. Not mounted into the long-running
  services; the bind mount exists only on the one-off backup/restore
  containers.
- **Backup environment label:** backups are labelled `local-staging`, NOT
  the container's `ENVIRONMENT=production` (which exists solely to keep
  `validate_production_secrets()` active, per PR24D-L1). Labelling local
  backups "production" would have been misleading provenance in the
  manifest and the filename.
- **Credential transport.** No credential-bearing URL is placed on any
  command line. The backup runs inside the backend container, which
  already carries `DATABASE_URL`, so PR24C's `--database-url` default
  resolves in-container with nothing passed by us. The restore rehearsal
  target travels as `$RESTORE_TARGET_DATABASE_URL` via
  `docker compose run -e VAR` (name-only form, so the value is copied
  from the process environment rather than placed in argv) and is
  cleared immediately afterwards.
- **One PR24C change was required, and it weakens nothing.**
  `restore_postgres.py --target-database-url` was argparse-`required`,
  with no environment fallback -- so any orchestrator had to put a
  credential-bearing URL in argv. It now defaults to
  `$RESTORE_TARGET_DATABASE_URL`, mirroring exactly what
  `backup_postgres.py` already does for `--database-url`. The target
  remains MANDATORY (an explicit check fails closed when neither is
  supplied; there is still no default target), and every guard --
  checksum, manifest-derived source identity, production-target,
  same-source, empty-target, Alembic revision, row counts -- runs
  unchanged. All 50 existing PR24C tests still pass, and a new test pins
  that none of those guards disappeared.
- **Restore is rehearsal-only and safe by default.** `restore.ps1`
  restores into a fresh, timestamped, disposable database
  (`mep_local_restore_rehearsal_<UTC>`) on the same server, verifies it
  through PR24C, and drops it. There is NO live-overwrite mode and no
  flag that creates one -- a deliberate scope decision, recorded rather
  than silently assumed: a live-recovery path (stop app, back up current
  state, restore over it, typed confirmation) is a separate,
  Owner-approved change. Until then real recovery is an operator+Owner
  procedure, not a one-word command.
  - The same-source guard is honoured honestly rather than bypassed: the
    rehearsal target differs from the live database by NAME on the same
    host/port, so PR24C's host+port+dbname comparison sees a genuinely
    different database. Cleanup is `DROP DATABASE` scoped to exactly the
    database the rehearsal created -- never a volume, never
    `compose down -v`, never the live database, and an explicit check
    refuses to proceed if the generated name ever equalled the live one.
- **Update is now gated on a verified backup, and the risk
  acknowledgement was removed.** `-AcknowledgeUpdateRisk` existed only
  because no backup safety net had shipped. An operator's acknowledgement
  is not a substitute for a restorable backup, so the switch was deleted
  rather than left as a bypass permitting a schema-changing update with
  no backup. The contract is now **no backup, no update**.
  - Ordering: build -> **backup** -> stop (only if it was running) ->
    PostgreSQL health gate -> migrate -> start -> readiness -> metadata.
    The backup precedes the stop deliberately, so a backup failure leaves
    a healthy deployment untouched and still serving. PR24C's logical
    backup is transactionally consistent (`pg_dump --format=custom`), so
    the writers do not need quiescing first -- this follows repository
    truth rather than an invented consistency policy.
  - From EXISTING_STOPPED the backup still works: `Invoke-MepBackup`
    converges PostgreSQL itself and starts ONLY PostgreSQL -- the backend
    is never started merely to take a backup.
- **Lock re-entrancy avoided by design.** `Invoke-MepBackup` never
  acquires the mutation lock. Entry scripts own it: `backup.ps1` takes it
  then calls the shared function, and `update.ps1` already holds it and
  calls the same shared function. `update.ps1` deliberately does NOT
  shell out to `backup.ps1`, which would attempt to re-acquire a mutex
  whose re-entrancy has not been proven. Backup and restore join
  install/update/start/stop/uninstall in the one shared namespace;
  `status.ps1` stays read-only.
- **Retention** is PR24C's Owner-approved 30 days, applied by
  `prune_backups.py`. The wrapper deliberately does not pass
  `--retention-days`, so the local deployment cannot drift to a different
  policy.
- **Operator runbook** created at
  `docs/runbooks/PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md` (the
  previously deferred file). Thai-first for hospital operators with exact
  commands preserved verbatim; covers prerequisites, first install,
  daily operation, backup, restore rehearsal, update, uninstall, LAN and
  firewall, Administrator bootstrap and the one-time password,
  troubleshooting, data preservation, evidence classification, known
  limitations and the cloud-migration boundary. Contains no real secret,
  and states plainly that manual backup does not achieve RPO <= 1 hour.
- **Evidence, explicitly classified.** POWERSHELL UNIT/MOCK: 70 behavior
  tests pass, including a mock that writes a REAL archive + manifest so
  the wrapper's own discovery and checksum verification execute against
  real bytes. Mutation-proved: removing the mandatory pre-update backup
  (3 failures), downgrading the checksum mismatch to a warning (1), and
  bypassing the empty-target guard (1); files restored byte-identical.
  STATIC: 58 assertions. PR24C: all 50 existing tests pass unchanged.
  **DOCKER EXECUTED: NO** -- this sandbox has no Docker daemon, so **no
  real backup and no real restore rehearsal were performed**, and
  consequently **no evidence file was created**: fabricating a PASS
  record would be worse than having none. **WINDOWS EXECUTED: NO.**
- **Still PENDING and not claimed by this work:** real Windows/Docker
  Desktop execution; a real local backup/restore rehearsal;
  managed-Staging backup/restore rehearsal (which a local rehearsal would
  not satisfy even if it had been executed); RPO <= 1 hour, which a
  manual backup wrapper does not deliver; cloud provider selection.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the "Start PR24D-L3" task's own binding specification, and
  this repository's `backend/scripts/backup_postgres.py`,
  `restore_postgres.py`, `prune_backups.py` and `pg_backup_lib.py` as the
  evidentiary basis for every reuse decision above.

---

## 2026-09-04 — PR24D-L3 Fix Round 1 (PR #137): restore rehearses the artifact the operator actually selected

- **Context:** Independent review of PR #137 at head
  `35517d577e5723950ec0279137c8f6e183dd2303` returned REQUEST CHANGES with
  one P1 against `Invoke-MepRestoreRehearsal` in
  `deployment/local-staging/lib/Backup.ps1`.
- **The defect, confirmed in our own code.** `-Backup` accepted any host
  path and resolved it with `Get-Item -LiteralPath`, but the container
  invocation passed only the file's BASENAME:
  `'--backup-file', "/mep-backups/$($archive.Name)"`. Only the backup root
  is bind-mounted at `/mep-backups`. An archive supplied from anywhere
  else therefore did not resolve to the selected file at all: if a
  same-named archive happened to exist inside the backup root, PR24C
  rehearsed THAT one and the wrapper reported PASS — a rehearsal result
  attributed to an artifact that was never exercised. If no same-named
  file existed, the run failed with a confusing "not found" from inside
  the container. Both outcomes are wrong; the first is the dangerous one,
  because it is silent and it produces a false assurance.
- **Decision — bind the container path to the resolved artifact.** The
  reviewer offered two acceptable remedies (restrict the input to the
  backup root, or stage the artifact with its manifest under a
  collision-safe path). We took the second, because refusing external
  paths outright would remove a legitimate operator workflow: rehearsing
  an archive copied back from another machine is exactly the case a
  restore rehearsal exists to cover.
  - `Test-MepPathIsDirectlyInside` decides containment by comparing the
    archive's immediate parent with the backup root, both normalised
    through `[System.IO.Path]::GetFullPath`, with the string comparison
    chosen per platform. Immediate-parent equality, not prefix matching:
    a path that merely *starts with* the root string is not thereby a
    member of it.
  - In-root archives are addressed directly as before — no needless copy.
  - Any other archive is copied, together with its manifest, into
    `<backup root>/.restore-staging-<GUID>/`, and the path handed to
    `restore_postgres.py` names that copy. A GUID segment cannot collide
    with a concurrent rehearsal or with an existing backup.
  - The staging directory is removed in the existing `finally`, so it is
    cleaned up on failure as well as success. The removal is scoped to
    the per-run directory alone: never the backup root, never a volume.
- **Fail closed when identity cannot be established.** An archive with no
  `.manifest.json` beside it is now refused BEFORE any database work.
  PR24C derives both the expected checksum and the source identity that
  drives its same-source guard from that manifest, so an archive without
  one cannot be verified at all. This is stated as a refusal rather than
  left to surface as an incidental copy error.
- **No PR24C change in this round.** The engine is untouched; this is
  entirely an orchestration-layer fix, consistent with the standing
  constraint that PowerShell is orchestration only. The reviewer
  separately confirmed that L3's earlier `RESTORE_TARGET_DATABASE_URL`
  environment fallback remains fail-closed and weakens no
  checksum/production/same-source/empty-target guard.
- **Regression tests, as required by the review.** POWERSHELL UNIT/MOCK
  (74 pass): an external archive deliberately sharing a basename with an
  internal one must not be addressed as the internal one and must be
  staged under a path bound to that exact artifact; an in-root archive is
  used in place without staging; an archive with no manifest fails closed
  — asserted both for the external branch and for the in-root branch,
  because only the latter isolates the precondition from an incidental
  copy failure. STATIC (62 assertions): four new tests covering the
  artifact-bound container path, the manifest precondition and its
  ordering before any `CREATE DATABASE`, staging cleanup in `finally`,
  and the containment helper's normalisation.
- **Mutation-proved, files restored byte-identical afterwards.**
  Addressing every archive by basename → 1 failure. Removing the manifest
  precondition → 2 failures (and this is why the in-root case was added:
  before it, that mutation SURVIVED, because the external branch's
  `Copy-Item` failed for its own reasons and the test passed for the
  wrong reason). Dropping the staging cleanup → 1 failure. Reverting the
  container path in the static suite → 1 failure.
- **Evidence classification unchanged.** **DOCKER EXECUTED: NO.**
  **WINDOWS EXECUTED: NO.** No real backup and no real restore rehearsal
  were performed, and no evidence file was created.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR #137 Fix Round 1 review at head `35517d57`, and this
  repository's `backend/scripts/restore_postgres.py` and
  `pg_backup_lib.py` for the manifest-derived identity and checksum
  contract the fix relies on.

---

## 2026-09-04 — PR24D-L3 Fix Round 2 (PR #137): a backup is verified as the artifact it actually produced

- **Context:** Independent review of PR #137 at head
  `b3a0f28873d5876f61256a0ad5fd05dc0793c596` returned REQUEST CHANGES with
  one P1 against `Invoke-MepBackup` in
  `deployment/local-staging/lib/Backup.ps1`.
- **The defect, confirmed in our own code.** The flow was: PR24C creates an
  exact archive → the command exits 0 → the wrapper calls
  `Get-MepLatestBackup` → the wrapper verifies, reports and returns
  *whichever filename in the directory sorts newest*. The identity of the
  artifact this invocation produced was thrown away at the moment of
  success. A pre-existing archive with a later timestamp — a copy restored
  from another machine, a file left by clock skew, a deliberately
  future-dated name — would be checksum-verified and reported as though
  this run had created it. This is the same class of defect as Fix Round
  1's restore-side finding: **an operation that creates something, then
  re-discovers it by scanning.**
- **Decision — reuse PR24C's own reported path as the artifact identity.**
  `backup_postgres.py` already prints `[backup] OK: <final_path>`, and
  `final_path` is `<output-dir>/<filename>`. That line is authoritative and
  costs no engine change, so **no PR24C modification was required or
  made** — the fix is entirely orchestration, consistent with the standing
  constraint. The alternative (adding structured JSON output to PR24C) was
  considered and rejected as disproportionate: the existing line is exact,
  stable, and already part of the script's contract.
- **`Resolve-MepProducedBackup`** parses that line and fails closed on
  every ambiguity, never falling back to a directory scan:
  - no `[backup] OK:` line → the artifact cannot be identified;
  - more than one distinct reported path → ambiguous;
  - a path not directly inside the mounted `/mep-backups` → refused,
    including nested subdirectories and `..` traversal. Path handling here
    is deliberately literal string work rather than host path arithmetic:
    the string was produced by Linux inside the container while the host
    may be Windows;
  - a filename that is not PR24C's own form
    (`mep-postgres-<alphanumeric env>-<UTC>.dump`) → refused;
  - a mapped host file that is not present → refused, because the bind
    mount did not deliver what the container claims it wrote.
  Only the basename is mapped onto the host, and only after the container
  parent is confirmed to be exactly the mount root.
- **The invariant now holds:** produced == verified == reported ==
  returned, for every successful `Invoke-MepBackup`.
- **`Get-MepLatestBackup` was NOT removed, and is not wrong.** It answers
  "which existing backup is the newest?", which is exactly what
  `restore.ps1` needs when the operator did not name an archive. What was
  wrong was using it to answer a different question — "which archive did
  the command I just ran create?" The two semantics are now separated
  explicitly, in code and in the function's own documentation. Exactly one
  call site remains, in `Invoke-MepRestoreRehearsal`'s default-selection
  branch.
- **The pre-update gate inherits the binding.** `Invoke-MepUpdate` now
  captures the returned artifact and logs it by name, so the gate is
  satisfied by the archive that update run produced, verified against its
  own manifest and checksum. A pre-existing backup can never satisfy it.
  Ordering is unchanged: build → exact verified backup → stop if needed →
  PostgreSQL health → migrate → start/readiness → metadata.
- **Same-class sweep.** Every L3/L2 orchestration path was checked for
  "command creates artifact A, wrapper rescans the directory, wrapper
  selects artifact B". After this fix the pattern appears nowhere:
  retention (`prune_backups.py`) selects no artifact for us; restore was
  fixed in Round 1; no evidence file is produced at all. The single
  remaining directory scan is the default restore selection described
  above, which is that pattern's legitimate use.
- **Mock fidelity, corrected in the same round.** The test harness was
  writing `mep-postgres-local-staging-<ts>.dump` with a GUID-suffixed
  stamp. PR24C's `backup_filename` strips non-alphanumerics from the
  environment, so the real name is `mep-postgres-localstaging-<ts>.dump` —
  the mock had been emitting a filename the real generator never produces,
  and it printed no `[backup] OK:` line at all. Both are fixed, and a
  static test now pins the wrapper's accepted filename pattern against
  what `pg_backup_lib.backup_filename` actually generates so the two
  cannot drift apart silently.
- **Tests.** POWERSHELL UNIT/MOCK (83 pass, +9): a future-dated
  pre-existing archive cannot substitute for the one just created (the
  critical regression — the test also asserts the decoy genuinely *would*
  have won a "latest" contest, so it cannot pass vacuously); a
  deliberately poisoned `Get-MepLatestBackup` cannot steer the result at
  all; and fail-closed coverage for missing OK line, duplicate OK lines,
  outside-mount path, nested path, traversing path, missing host file,
  missing manifest, plus an update whose own backup cannot be identified
  never reaching migration. STATIC (67 assertions, +5).
- **Mutation-proved, files restored byte-identical.** Reverting the
  binding to `Get-MepLatestBackup` → 8 behavior failures and 1 static
  failure. Falling back to the directory scan when no OK line is present →
  1. Dropping the outside-mount check → 1. Dropping the host-file check →
  1. Loosening the filename pattern → 1 static. Removing the
  duplicate-path check → 1 static.
- **Evidence classification unchanged.** **DOCKER EXECUTED: NO.**
  **WINDOWS EXECUTED: NO.** No real backup and no real restore rehearsal
  were performed, and no evidence file was created.
- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the PR #137 Fix Round 2 review at head `b3a0f288`, and this
  repository's `backend/scripts/backup_postgres.py` and
  `pg_backup_lib.py` — specifically the `[backup] OK: {final_path}` print
  and `backup_filename()` — as the evidentiary basis for the identity
  protocol reused here.

---

## 2026-09-12 — PR24D Local Staging/UAT: array-unrolling defects found by real Windows execution

- **Context:** The first real execution of `install.ps1` on Windows 11 +
  Docker Desktop + PowerShell 7.6.6, at baseline
  `e819d7bc469cc881603c603c235b1b6de304db22`, failed within one second:

  ```
  [install] Detected installation state: FRESH
  [ERROR] [install] The property 'Count' cannot be found on this object.
  ERROR: Installation did NOT complete. No "installation completed" state was recorded.
  ```

- **Root cause — one defect class, three instances.** PowerShell unrolls a
  function's return value. An empty array reaches the caller as `$null`; a
  one-element array reaches it as a bare scalar. Under
  `Set-StrictMode -Version Latest`, `.Count` on either throws. Wrapping
  inside the function does not help — `return @($x)` still unrolls. Only
  wrapping at the CALL SITE works.

  1. **`lib/Operations.ps1`** — `$failures = Invoke-PrerequisiteChecks ...`
     then `$failures.Count`. `Invoke-PrerequisiteChecks` returns `@()` when
     every check passes, so **the installer crashed on exactly the machines
     where nothing was wrong.** The happy path had never worked.
  2. **`install.ps1` / `start.ps1` / `status.ps1`** —
     `$candidates = Get-LikelyLanIPv4Addresses` then `$candidates.Count`.
     A host with **one** LAN address — the normal hospital PC — would have
     crashed at the next step even after (1) was fixed. Found by the
     same-class sweep, not by execution, because the test machine happened
     to have more than one address.
  3. **`lib/Common.ps1`** — `Invoke-MepCommand` captured native output
     without `@()`, so a command printing exactly one line produced a
     `[string]`. `Get-CurrentSourceSha` then threw on `.Output.Count`
     inside a `try/catch` that swallowed it and returned
     `'unknown-local-source'`. Not a crash — **silent evidence
     corruption**: the real source SHA would never have been recorded in
     installation metadata on any real machine. `git rev-parse HEAD`
     always prints exactly one line.

- **Why 83 behavior tests, 67 static assertions and CI 7/7 all missed it.**
  This is the important part. **Every** behavior test passed
  `-SkipPrerequisites`, so `Operations.ps1`'s prerequisite branch had never
  been executed by any test — the harness even defined an
  `Invoke-PrerequisiteChecks` stub that nothing ever called. And the mock
  replaced `Get-CurrentSourceSha` wholesale, so the real one never ran. The
  suite had stubbed out precisely the two functions that contained the
  defects. A test suite that mocks a seam can only prove things about the
  code on its own side of that seam.

- **Decision — fix at the call sites, plus the seam.** Five call sites are
  now `@(...)`-wrapped, and `Invoke-MepCommand` guarantees `Output` is
  always a collection, which fixes instance (3) once for every present and
  future caller rather than asking each to remember.

- **Tests.** POWERSHELL UNIT/MOCK 87 (+4): the prerequisite gate is now
  driven with **0, 1 and 3** failures and **without** `-SkipPrerequisites`
  — the zero case is the one that crashed on real Windows. The harness stub
  now returns `$failures` the way the real function does, reproducing the
  unrolling rather than papering over it. A fourth test drives the **real**
  `Invoke-MepCommand` against a **real** `git rev-parse HEAD` — no mock,
  because the mock is exactly what hid the bug. STATIC 70 (+3), including
  one asserting that a behavior test actually exercises the prerequisite
  branch without the skip switch.

- **Mutation-proved, files restored byte-identical.** Unwrapping the
  prerequisite call site → the zero-failure test fails. Unwrapping
  `Invoke-MepCommand` → the single-line test fails. Unwrapping a LAN call
  site → the static test fails.

- **Scope.** Deliberately narrow, per the validation instruction. Not
  included: the separate `$IsWindows`-under-StrictMode incompatibility with
  Windows PowerShell 5.1 in `lib/Backup.ps1`, and the absence of any
  `#Requires -Version` declaration. Both are real and were found in the
  same session, but they are a different defect class and belong in their
  own PR.

- **Evidence classification.** Real Windows execution of `install.ps1`
  **was** performed and is what found defect (1); it failed, so **no
  installation was completed**, nothing was mutated (`.env` absent, zero
  containers, zero volumes), and **no evidence file was created**. Real
  local backup and real restore rehearsal remain **NOT EXECUTED**;
  managed-Staging rehearsal remains **PENDING**.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the real Windows console output at baseline `e819d7bc`, and
  this repository's `lib/Common.ps1`, `lib/Operations.ps1`, `install.ps1`,
  `start.ps1` and `status.ps1`.

---

## 2026-09-12 — PR24D: an HTTP health probe on `localhost` can never pass (IPv6), blocking every install

- **Context:** Second real Windows execution, at baseline
  `e3250091665a37299a540584a11268ea5d925fd6`. The array-unrolling fixes from
  PR #138 worked: prerequisites passed, configuration generated, images
  built, and **the migration succeeded** (`alembic upgrade head: OK`,
  `0022_cutover_go_no_go_decision`, `result=PASS`, and notably
  `artifact_sha=e3250091665a...` — a real SHA, proving that fix's third
  instance works on a real machine). The install then failed at
  `Start-MepApplication`.

- **The application was never broken.** Measured on the machine:
  PostgreSQL, Redis and **backend** all `healthy`; the backend answered
  `GET /api/v1/ready` with **200 on every single probe** for over four
  minutes; `status.ps1` reported `Readiness: Ready`; and from a browser on
  the LAN address, `http://<host>/login` rendered the full Thai SPA and
  `http://<host>/api/v1/ready` returned
  `{"status":"ready","database":"ok","redis":"ok"}` — proving the whole
  chain browser → nginx → `/api/` proxy → backend → PostgreSQL + Redis.

- **Root cause.** `frontend/Dockerfile`'s `HEALTHCHECK` ran
  `wget -qO- http://localhost/`. The container's `/etc/hosts` maps
  `localhost` to **both** `127.0.0.1` and `::1`. `frontend/nginx.conf`
  declares only `listen 80` (IPv4), and nginx's own
  `10-listen-on-ipv6-by-default.sh` entrypoint **deliberately skips** adding
  `listen [::]:80` when the config differs from the packaged default —
  which ours does, and the container log says so explicitly. BusyBox `wget`
  resolved `::1` first and does **not** fall back to IPv4, so the probe was
  refused every time. Measured `FailingStreak: 15`, with
  `wget: can't connect to remote host: Connection refused`, while
  `wget http://127.0.0.1/` returned the full `index.html` from the same
  container.

- **Why that stopped the install.** `Start-MepApplication` uses
  `docker compose up -d --wait backend frontend`. `--wait` fails when **any**
  named service's container health fails, so one unhealthy frontend aborted
  the run **before** the Administrator bootstrap — which is why no
  administrator account and no one-time password were ever created, and why
  the state stayed PARTIAL. That ordering is correct fail-closed behaviour
  and is not being changed.

- **Decision — fix the probe, not the server.** The probe now targets
  `127.0.0.1`, the address nginx actually binds. Adding `listen [::]:80` to
  `nginx.conf` was rejected: changing what the server binds in order to
  satisfy a probe is backwards, and it would add a listening socket to a
  deployment that deliberately controls its network exposure — a decision
  that deserves its own change, not a side effect of fixing a health check.

- **Same-class sweep, and one deliberate extra.** Three HTTP probes exist.
  `frontend/Dockerfile` was broken. `backend/Dockerfile` and
  `compose.yml`'s backend override were **not** broken — `curl` tries every
  resolved address and falls back to IPv4 on its own. That is curl being
  forgiving, not the address being right: swapping curl for wget would break
  them silently. Both were changed to `127.0.0.1` at the Owner's explicit
  instruction. `compose.yml`'s override in particular is the probe actually
  in effect for this deployment, so leaving it would have left the class
  open in the very place under validation. `pg_isready` and `redis-cli ping`
  name no address at all and are out of scope.

- **Secondary defect fixed: the error message pointed at the wrong thing.**
  `Start-MepApplication` reported *"The application did not become ready in
  time (GET /api/v1/ready)"*, but `/api/v1/ready` was returning 200
  throughout. It sent the operator to read backend logs that showed nothing
  wrong. It now names container **health**, states plainly that this is not
  the same as backend readiness, and tells the operator to run
  `docker compose ps --all` first to find which service is unhealthy.

- **Tests.** A new CI job, **Frontend image healthcheck (build + container
  health)**, builds the frontend image, runs it, and asserts the container
  reaches `healthy` — failing loudly with the probe's own output otherwise,
  plus an independent check that nginx really serves the SPA. This is the
  point: the existing `Frontend build` job compiles the SPA and never runs
  the image, so the container's `HEALTHCHECK` had **never been executed
  anywhere in CI**. That is the same lesson as PR #138 — a build-only or
  mock-only suite cannot see past its own boundary. Required CI checks go
  from **7 to 8**. STATIC 73 (+3): no HTTP probe may target `localhost`;
  CI must execute the frontend image's health status; the failure message
  must name container health.

- **Mutation-proved, files restored byte-identical.** Reverting each of the
  three probes to `localhost`, weakening the CI job to read `.State.Status`
  instead of `.State.Health.Status`, and restoring the old error message
  each fail their test — five mutations, five kills.

- **Evidence.** **WINDOWS EXECUTED: YES** for install through migration and
  application start; the SPA and the proxied readiness endpoint were opened
  from a browser. **Real local backup: NOT EXECUTED. Real restore rehearsal:
  NOT EXECUTED.** No evidence file created — the install did not complete.
  LAN reachability from a second device: **NOT YET TESTED**.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the real Windows console output, `docker inspect` health log
  and browser responses at baseline `e3250091`, plus this repository's
  `frontend/Dockerfile`, `frontend/nginx.conf`, `backend/Dockerfile`,
  `deployment/local-staging/compose.yml` and `lib/Operations.ps1`.

---

## 2026-09-12 — PR24D: the backend image had no `pg_dump`, so no backup — and therefore no update — was possible

- **Decision:** install `postgresql-client-16` in `backend/Dockerfile`, so
  the image can actually run the backup/restore engine PR24D-L3 chose to run
  inside it.

- **How it was found.** The first real `.\backup.ps1` on the validation
  machine, at baseline `e2cd4ebd800b303a23bad97b8f058bf16f6ed6d1`, failed
  2.4 seconds in with
  `FileNotFoundError: [Errno 2] No such file or directory: 'pg_dump'`.
  Install, LAN access, stop/start and persistence had all passed on that
  same baseline; this was the next step.

- **Root cause.** `backend/Dockerfile` installed `libpq-dev` — the client
  library's *headers*, needed to build psycopg. It ships no `pg_dump`
  binary. `backend/scripts/backup_postgres.py` shells out to `pg_dump` and
  `restore_postgres.py` to `pg_restore`, and
  `deployment/local-staging/lib/Backup.ps1` runs both inside the `backend`
  service (`compose run --rm --no-deps backend python scripts/...`).
  `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md` §2 already listed those
  binaries "on PATH, matching (or compatible with) the target PostgreSQL
  server's major version" as a **prerequisite** — PR24D-L3 simply never
  verified that the prerequisite held in the container it picked.

- **Blast radius: one root cause, three blocked operations.** `.\backup.ps1`
  failed outright; `.\restore.ps1` would have failed identically, since
  `pg_restore` ships in the same package; and `.\update.ps1` was
  **impossible** — PR #137's mandatory pre-update backup gate has no bypass,
  by design, so no working backup means no update at all.

- **The guards all behaved correctly, and this failure proves it.** The
  backup failed closed (`exit code 1`, *"Nothing downstream of this step has
  run"*), was never downgraded to a warning, left no `.partial` file and no
  manifest, did not touch the live database, and redacted the connection
  string to `mep_local_staging_user@postgres:5432/mep_local_staging_db` with
  no password. The operator-facing ACTION said plainly: do not proceed with
  an update until a backup succeeds.

- **Why CI never caught it — the same lesson a third time.**
  `backend-postgres-tests` *does* run a real `pg_dump`/`pg_restore`
  round-trip (`tests/test_pr24c_postgres.py`) and even refuses to let it skip
  (`scripts/postgres_ci_gate.py assert-no-skips`). But it runs on the
  **runner's** PATH, where GitHub's image already ships a PostgreSQL client.
  The scripts were covered; the **image** never was. PR #138 was a branch no
  test executed; PR #139 was a `HEALTHCHECK` CI never ran; this is a binary
  dependency CI only ever satisfied somewhere else.

- **Why `postgresql-client-16` and not `postgresql-client`.** Debian
  bookworm's unversioned metapackage is 15, and `pg_dump` 15 refuses a
  version 16 server outright ("aborting because of server version
  mismatch"). Every compose file here pins `postgres:16-alpine`, so the
  obvious one-word fix would have failed on the same machine for a second,
  more confusing reason. The package comes from PGDG because Debian ships no
  16 client for bookworm; the `.asc` key is used directly via `signed-by`,
  so no `gnupg` enters the image.

- **Why the production image, and not a separate backup image.** Owner
  decision. `deployment/local-staging/compose.yml` states as an architectural
  property that it "reuses the existing production application images
  ... unchanged", and the runbook's provider-neutral fallback path is these
  same scripts — so production needs `pg_dump` for the same reason local
  staging does. A purpose-built image would have kept the production image
  smaller at the cost of breaking that stated property and leaving production
  without the fallback tooling.

- **Same-class sweep.** Every other in-container invocation was checked.
  `deploy_migrate.py` runs `python -m alembic` (a module, already proven
  working twice on real hardware); `bootstrap_admin` likewise;
  `prune_backups.py` is pure Python; and `Invoke-MepPsql` runs `psql` via
  `exec -T postgres` — inside the PostgreSQL container, where it exists.
  That last one was already right, which is why nothing else broke. Exactly
  two call sites were affected, and one package fixes both.

- **Tests.** The executed proof was added to the EXISTING
  **Backend production Docker image (build + runtime smoke test)** job rather
  than as a new one: that job already builds this image, runs it against a
  real `postgres:16-alpine`, applies migrations and seeds data, so the new
  steps back up a genuinely migrated schema holding real rows instead of a
  fixture — and required CI checks stay at **8** rather than paying for a
  second build of the same image. The steps assert both binaries are on PATH
  inside the container and their major version, then run PR24C's engine there
  and verify the `[backup] OK:` line `Resolve-MepProducedBackup` parses,
  exactly one `.dump`, exactly one `.manifest.json`, no `.partial` left
  behind, and the manifest's recorded revision, tool, tool version and
  SHA-256. Writing to `/tmp` inside the container, with no bind mount, keeps
  the image running exactly as it ships as its own non-root user. STATIC 9
  new assertions in `backend/tests/test_pr24d_backup_client_tooling.py`,
  including one that fails if the pinned server major version ever diverges
  from the client's, and one that fails if the backup step is ever reordered
  before the migration/seed steps it depends on.

- **Mutation-proved, files restored byte-identical.** Removing the client
  package, swapping it for the unversioned metapackage, downgrading it to 15,
  moving its installation after `USER appuser`, deleting the CI job, and
  removing the real-backup step each fail their test — six mutations, six
  kills.

- **Evidence.** **WINDOWS EXECUTED: YES** for the failure itself (real
  console output at baseline `e2cd4eb`). The fix is **NOT YET EXECUTED on
  Windows** — it is proven by CI only, and re-validation on the real machine
  is required before §12/§13/§15 of the operational validation can be marked
  PASS. Real local backup, LOCAL restore rehearsal and update all remain
  **PENDING**. Managed-Staging rehearsal remains **PENDING**; RPO ≤ 1h is
  **NOT PROVEN**; Production GO is **NOT AUTHORIZED**.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the real Windows console output at baseline `e2cd4eb`, plus
  this repository's `backend/Dockerfile`, `backend/scripts/backup_postgres.py`,
  `backend/scripts/restore_postgres.py`,
  `deployment/local-staging/lib/Backup.ps1`, `docs/runbooks/PR24_BACKUP_RESTORE_RUNBOOK.md`
  and `.github/workflows/ci.yml`.

---

## 2026-09-13 — PR24D: the restore rehearsal created one database and then looked for another

- **Decision:** generate the disposable rehearsal database name in lower
  case, and refuse any name that would not survive PostgreSQL's identifier
  folding.

- **How it was found.** The first real `.\restore.ps1` on the validation
  machine, at baseline `b03c146c098f421cab37c05d80713b7897df9d5f`, failed
  after the archive's checksum had already verified:

  ```
  [restore] checksum OK
  [restore] FAIL: could not connect to target ..._20260913T000308Z:
            database "mep_local_restore_rehearsal_20260913T000308Z" does not exist
  ```

  The real backup taken minutes earlier (§12) had passed: 150,842 bytes,
  checksum PASS, `pg_dump (PostgreSQL) 16.15`.

- **Root cause.** `New-MepRehearsalDatabaseName` stamped the name with
  `yyyyMMddTHHmmssZ` — an uppercase `T` and `Z`. `Invoke-MepPsql` issues
  `CREATE DATABASE $rehearsalDb` as an **unquoted** identifier, and
  PostgreSQL folds unquoted identifiers to lower case, so the database that
  actually came into existence was `..._20260913t000308z`. The same name
  also travels to PR24C inside `RESTORE_TARGET_DATABASE_URL`, where
  libpq/asyncpg send the database name **verbatim, unfolded**. Two spellings,
  two different databases.

- **Why the CREATE looked successful.** It *was* successful.
  `Invoke-MepPsql` is called without `-AllowNonZeroExit`, so a failure would
  have thrown before the restore ran (`Common.ps1:180-184`); the restore did
  run, so `CREATE DATABASE` exited 0. The `DROP DATABASE IF EXISTS` in the
  `finally` block folded identically and therefore dropped the right
  database — confirmed on the machine, where `\l | Select-String rehearsal`
  found nothing afterwards. No orphan was left, and the live database was
  never touched.

- **Every guard behaved correctly.** The run announced `LOCAL REHEARSAL`
  evidence class and "The live local Staging/UAT database is NOT modified",
  verified the checksum before anything else, failed closed, cleaned up its
  disposable target, and told the operator to treat the backup as unusable
  until investigated. That last warning is stronger than the facts turned
  out to warrant — the archive was fine — but it is the correct fail-closed
  posture: an unproven backup must be treated as unproven.

- **Why no test caught it.** The PowerShell behavior suite mocks Docker
  entirely, so there is no PostgreSQL to fold anything; its assertions
  matched only the *prefix* (`CREATE DATABASE mep_local_restore_rehearsal_`)
  and passed happily while the name was broken. `test_pr24c_postgres.py`
  does run a real round-trip, but against `mep_test_pr24c_restore_target` —
  lower case, so folding is invisible there. And the restore target URL is
  passed to Compose by environment-variable NAME, so its value never
  appeared in the recorded argv the tests inspect: the one string that had
  to match was the one string no test could see.

- **Same-class sweep.** `Invoke-MepPsql` has exactly two call sites, the
  CREATE and the DROP of this database; both share the root cause and both
  are fixed by it. Everywhere else in the repository that builds a
  `CREATE DATABASE` / `DROP DATABASE` statement already quotes the
  identifier — `postgres_ci_gate.py:77-79`, `test_pr24c_postgres.py:58-59`,
  `test_postgres_integration.py:735-736`. The PowerShell path was the only
  unquoted one.

- **Fix.** `.ToLowerInvariant()` on the generated name, so the folded form
  and the connection-string form are the same string by construction; plus
  a case-sensitive `-cnotmatch '^[a-z0-9_]+$'` guard that runs **before**
  any database is created, so a future edit reintroducing an uppercase (or
  any other unsafe) character fails closed with an explanatory message
  instead of creating a database and then failing to find it. The character
  restriction also leaves nothing that could alter the shape of the
  statement. PR24C's guard ordering, `restore_postgres.py`, and the quoting
  style of `Invoke-MepPsql` are all unchanged.

- **Tests.** The behavior suite's recording seam now captures
  `RESTORE_TARGET_DATABASE_URL` as it stood at each call, which is what
  makes the decisive assertion possible at all: the name in
  `CREATE DATABASE`, **lower-cased the way a real server would store it**,
  must equal the name in the URL, compared case-sensitively. Comparing the
  two raw strings would have found them equal even for the broken input,
  since the mock folds nothing — so the test models the server's behavior
  rather than the mock's. A second test injects an uppercase name and
  asserts the rehearsal refuses it before creating anything. PowerShell
  behavior 89 (+2). STATIC 74 (+1) in
  `test_pr24d_l2_installer_scripts.py` -- one test function carrying four
  assertions, including one that fails if the guard is ever moved after the
  CREATE.

- **Mutation-proved, files restored byte-identical.** Reverting the
  lower-casing, deleting the guard, weakening `-cnotmatch` to a
  case-insensitive `-notmatch`, reproducing the exact pre-PR state, and
  moving the guard after `CREATE DATABASE` each fail their test — seven
  mutations, seven kills. The pre-PR-state mutation fails with the same
  mismatch the real machine reported.

- **Evidence.** **WINDOWS EXECUTED: YES** for the failure, at baseline
  `b03c146`. The fix is **NOT YET EXECUTED on Windows**. §12 real local
  backup is now **PASS** on real hardware; §13 LOCAL REHEARSAL remains
  **PENDING** until this is re-run there. §15 update and §16 Redis degraded
  remain **NOT EXECUTED**. Managed-Staging rehearsal remains **PENDING**;
  RPO ≤ 1h is **NOT PROVEN**; Production GO is **NOT AUTHORIZED**.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the real Windows console output at baseline `b03c146`, plus
  this repository's `deployment/local-staging/lib/Backup.ps1`,
  `lib/Common.ps1`, `tests/Invoke-InstallerTests.ps1` and
  `backend/scripts/restore_postgres.py`.

---

## 2026-09-13 — PR24D local Staging/UAT: real Windows operational validation completed, and recorded

- **Decision:** create
  `docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md` and fold the
  current authoritative baseline into `docs/ROADMAP.md`.

- **Why now.** The validation brief's §19 permits an evidence file **only if
  the real validation reaches meaningful successful execution**. It now has:
  install, Administrator bootstrap, host browser, LAN second device, network
  isolation, stop/start/persistence, a real backup, a real LOCAL restore
  rehearsal, an update whose mandatory pre-update backup gate was satisfied by
  an artifact that update itself produced, and a Redis-degraded test with
  recovery — all on Windows 11 with Docker Desktop, PowerShell 7.6.6, Docker
  Engine 29.6.1 and Compose v5.3.0.

- **What the evidence deliberately does NOT claim.** Managed-Staging rehearsal
  remains **PENDING** — no managed environment exists and `cd-staging.yml` has
  still never run. RPO ≤ 1h is **NOT PROVEN** — no scheduled backup cadence was
  configured or observed. The measured restore time (1.1 s) is recorded
  together with the fact that it came from an almost-empty database and is
  therefore **not representative** of a populated hospital dataset. Production
  GO is **NOT AUTHORIZED**. Load, concurrency and multi-user behaviour were
  **NOT TESTED**. `.\uninstall.ps1 -RemoveData` was **never run** and no volume
  was ever removed.

- **Sanitisation.** No password, secret, connection string, token or hospital
  data appears in the record. The database exercised held one Administrator
  account and that operator's own audit rows; no patient data was involved.
  Backup checksums and Alembic revisions are recorded because they are the
  verifiable identity of the artifacts, and they disclose nothing sensitive.

- **One artifact-identity fact worth keeping.** The pre-update backup and the
  previous day's backup are byte-for-byte the same SIZE (150,842) yet carry
  different SHA-256 values, because `pg_dump --format=custom` embeds its own
  creation timestamp. That is what makes PR #137's gate independently
  checkable from the console output alone: the recorded checksum is the new
  archive's, so an older archive demonstrably did not stand in for it.

- **Five findings, four merged fixes.** PRs #138–#141 each fixed a defect that
  CI could not see, and the evidence file states the shared reason plainly:
  in every case the thing that shipped had never been executed in the form it
  ships — a branch every test skipped, a HEALTHCHECK no job ran, a binary
  satisfied on the runner instead of in the image, and a name comparison whose
  one decisive string lived in an environment variable no test inspected. The
  fifth (running the scripts under Windows PowerShell 5.1, where a
  `docker compose` progress line on stderr becomes a terminating error) is
  recorded as **OPEN** and out of scope for this round per §18.

- **Governance.** The Owner's §20 direction was: do not create a
  governance-only PR for the stale ROADMAP baseline, but an evidence or fix PR
  **may** update it. This is that PR. `docs/ROADMAP.md` now names
  `692f718b6f35e8d4a2871aa4cfc52260833e2274` (PR #141) and records the full
  `#135 → #141` chain, replacing a declaration that had been five merges
  stale.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** the operator's real Windows console output across 2026-09-12 and
  2026-09-13 at baselines `e819d7bc`, `e3250091`, `e2cd4eb`, `b03c146` and
  `692f718`, plus this repository's merged history.

---

## 2026-09-13 — PR24D: an hourly backup schedule, and retention that survives one

- **Decision:** register `.\backup.ps1` with Windows Task Scheduler on an
  hourly cadence, and make PR24C's retention tiered so that cadence does not
  fill the disk.

- **Why.** `docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md` records
  **RPO ≤ 1h: NOT PROVEN** for a plain reason — nothing backed up on a
  schedule. Both backups taken during the real Windows validation were
  operator-initiated. An unattended hourly backup is the smallest change that
  makes an RPO claim *possible*; it does not by itself make one true.

- **Retention had to change with it.** A flat 30-day window keeps **720**
  archives at an hourly cadence: harmless at the 150,842 bytes the validation
  measured, roughly 36 GB once a real dataset reaches 50 MB. The new policy
  keeps every archive for 48 hours, then the newest archive of each UTC day up
  to 30 days — about **78** archives, while preserving hour-level granularity
  across the two days recovery almost always reaches back into. The newest of
  a day is kept rather than the oldest because that is the state a restore
  from that day would want. `select_prune_candidates` is untouched and still
  tested; `select_tiered_prune_candidates` is a new pure function beside it,
  and `--retention-days` remains accepted as the daily tier so the runbook's
  documented command keeps working.

- **What was deliberately NOT built.** No second backup implementation, no
  separate retention path, no way to bypass anything. `lib/Schedule.ps1`
  calls neither Docker nor `pg_dump`; it registers the existing entry script,
  and a scheduled run is indistinguishable from an operator typing
  `.\backup.ps1` — same mutation lock, same verified artifact, same prune.

- **Three operational choices worth recording.** The task runs **pwsh**, never
  `powershell.exe`: under Windows PowerShell 5.1 a `docker compose` progress
  line on stderr becomes a terminating error, which cost real operator time
  once already and would do so hourly, unattended. It runs as the **interactive
  logged-in user**, because Docker Desktop lives in that user's session and a
  SYSTEM task could not reach the daemon at all — the cost, stated in the
  runbook rather than discovered later, is that no backup runs while that user
  is logged out. And `-MultipleInstances IgnoreNew` means a slow backup can
  never have the next hour stack on top of it.

- **A registered schedule that fails is worse than none,** because it looks
  like coverage. `.\schedule-backup.ps1` with no arguments reports the last
  run and whether it succeeded, and says so in as many words when it did not.

- **Tests.** PowerShell behavior 98 (+9), asserting what the task is actually
  asked to run rather than that Windows accepted the registration: pwsh not
  powershell.exe, the real backup.ps1 at a path that exists, hidden and
  non-interactive, IgnoreNew, an interactive principal, out-of-range intervals
  refused before anything is registered, removal scoped to exactly this task,
  and a failing schedule reported as FAILED. STATIC 79 (+5). PR24C retention
  59 (+9) as pure-function cases. The behavior suite's `Test-Path` seam now
  delegates for real `.ps1` files under the deployment root, so the "refuse to
  schedule a script that does not exist" guard is exercised against the actual
  file rather than a stub that always says missing.

- **Mutation-proved, files restored byte-identical.** Seventeen mutations,
  seventeen kills: launching powershell.exe, dropping the hidden window,
  allowing parallel runs, a service-account principal, accepting any interval,
  unregistering unconditionally, reporting a failing schedule as success,
  dropping the RPO consequence from the message, never protecting the newest
  archive, keeping the oldest of each day instead of the newest, pruning
  inside the hourly window, no daily thinning, never deleting past the daily
  window, dropping window validation, a resolver that accepts powershell.exe,
  Schedule.ps1 shelling out to Docker itself, and prune reverting to the flat
  window.

- **Evidence.** **NOT YET EXECUTED on Windows.** CI cannot register a Windows
  scheduled task, so the executed proof here is the behavior suite plus the
  pure-function retention cases. RPO ≤ 1h remains **NOT PROVEN** until the
  schedule is installed on the validation machine and observed succeeding over
  time — registering it proves capability, not reliability. Managed-Staging
  rehearsal remains **PENDING**; Production GO remains **NOT AUTHORIZED**.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** `docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md`, plus
  this repository's `backend/scripts/pg_backup_lib.py`, `prune_backups.py`,
  `deployment/local-staging/lib/Backup.ps1` and the new
  `lib/Schedule.ps1` / `schedule-backup.ps1`.

## 2026-09-13 — Self-service password change, and a first-login password that is actually temporary

- **Decision:** add `POST /api/v1/auth/change-password`, a
  `users.must_change_password` flag, and a frontend screen the flag forces
  users onto.

- **What the gap was.** No user could change their own password at all. The
  only route was an Administrator calling `PATCH /users/{id}`, which asks for
  no current password and enforces no rules. The Administrator bootstrap's
  one-time password — printed to a console and, realistically, written down —
  could therefore stay in use indefinitely, known to whoever saw the screen.
  This was recorded as an open finding in
  `docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md` §5.

- **The flag means one thing:** this account's current password was set by
  somebody other than its owner. Two places set it — the bootstrap, and an
  Administrator setting a password through `PATCH /users/{id}` — and exactly
  one place clears it: `auth_service.change_password`, which first proves the
  caller knows the current password. A temporary credential therefore cannot
  stop being temporary by any other route, including a failed change attempt.

- **Existing rows migrate to False, deliberately.** Every account that exists
  when migration `0023` runs chose its own password under the previous rules.
  Defaulting them to True would lock every current user out of the
  application on deploy — an outage nobody asked for, experienced first by
  the local Staging/UAT operator.

- **Knowing the current password is required even though the caller already
  holds a valid access token.** A token left behind on an unattended ward
  workstation must not be enough to take an account over permanently.

- **Allowed characters: `[A-Za-z0-9]` only — an Owner decision.** English
  letters and digits; no symbols, no spaces, no Thai. Ward staff type these
  on shared workstations and phone keyboards, and symbols are where the
  support calls come from.

  **This restricts the allowed set; it does not require a mix.** "abcdef" is
  accepted. Requiring at least one of each kind is the composition rule NIST
  SP 800-63B advises against, and the Owner asked for "only these
  characters", not "must contain each of these". Tests assert both halves,
  because a reader could reasonably assume the other reading.

  **The cost, stated rather than buried.** Dropping symbols takes the
  alphabet from 94 printable ASCII characters to 62. With the 6-character
  minimum the search space is 62^6 (~5.7e10) — exhaustible offline by a
  modern attacker holding the hash store, with bcrypt's work factor the only
  thing standing in the way. The mitigation that costs the user nothing is
  length, and the form says so rather than merely permitting it.

  The other two rules are unchanged: the new password must differ from the
  current one (otherwise "change your password" is satisfied by retyping it)
  and must not be surrounded by whitespace. The whitespace rule is now
  strictly redundant — a space is not in the allowed set — but is checked
  first anyway, because "you have a space at the start" is actionable and
  "invalid character" sends the user hunting for something invisible.

- **Required: at least one digit, and at least one letter.** The digit is an
  Owner decision. The letter is its necessary pair and was added without
  being asked for: without it "123456" satisfies "contains a digit" while
  being the most common password in the world, caught only by the blocklist
  one rule deep instead of two. This is still not a full composition rule --
  no uppercase requirement, no symbol requirement, any arrangement.

- **Rules against trivially guessable passwords, designed rather than
  specified.** The Owner asked for rules preventing repetitive passwords and
  left the design open. Three were added, in
  `backend/app/services/password_policy.py`:

  | Rule | Refuses | Why this shape |
  |---|---|---|
  | At least 4 distinct characters | `111a11`, `a1a1a1` | The cheapest rule that removes them without touching anything a person would choose on purpose |
  | No run of more than 3 in order | `x1234y`, `7wxyz8` | Three is deliberately allowed: `abc` and `123` sit inside plenty of reasonable passwords, and refusing them costs more in false rejections than it buys |
  | Curated blocklist | `abc123`, `ward01`, `Passw0rd`, `1hospital` | Compared after normalising case, surrounding digits and letter/digit substitutions, against the **whole** password — never as a substring, so `ward7bed12` stays valid |
  | Must not contain the account's own identifiers | `BME001x7`, `somchai42` | See below |

  **The identifier rule is the one that matters here.** In a ward, the
  realistic attacker is a colleague who can read the employee code off a
  badge and knows the name — not someone holding the hash store. Employee
  code, email local part, and every name fragment of 3+ characters are
  refused as substrings, case-insensitively.

  The blocklist is deliberately **not a dictionary**. A dictionary would
  reject `harbour7` while an attacker has no particular reason to try it.
  What is listed is what people actually pick, plus the words this specific
  deployment puts on the screen the user is looking at while choosing
  (`ward`, `nurse`, `equipment`, `bangkok`).

  Each rule has its own error code — `PASSWORD_TOO_REPETITIVE`,
  `PASSWORD_TOO_COMMON`, `PASSWORD_CONTAINS_IDENTIFIER` — so the form can
  say which rule was broken in Thai instead of making the user guess.

- **Login lockout: 5 consecutive failures, 10 minutes, per account — Owner
  decision.** This was recorded as the outstanding gap in the entry above
  when the password rules were designed; it is now built
  (`auth_service.MAXIMUM_FAILED_LOGIN_ATTEMPTS`, `LOCKOUT_DURATION`).

  **Stored in PostgreSQL, not Redis.** Redis is optional in this deployment
  — `GET /api/v1/ready` reports `redis: degraded` and the application keeps
  serving — so a counter living only in the cache would silently stop
  existing whenever Redis was down, with nothing reporting that the control
  had gone. A security control that vanishes without a trace is worse than
  no control, because its absence is invisible. The columns sit on the row
  the login path already reads.

  **The cost this buys, stated rather than buried: anyone who knows an
  employee code can lock that person out for 10 minutes at will**, by
  failing five times deliberately. That is inherent to per-account lockout —
  the chosen shape, not a defect — and 10 minutes is short enough to be a
  nuisance rather than a denial of care. Per-source-address and exponential
  backoff were the alternatives not chosen.

  **Four properties worth knowing, each with its own test:**

  | Property | Why it matters |
  |---|---|
  | The lock is checked **before** the password | Attempts against a locked account do not extend the lock, so an attacker who keeps trying cannot hold the real user out indefinitely |
  | The lock expires by elapsed time | No job, no cron, no cleanup task — anything that has to *run* to release a lock can fail quietly and leave a nurse locked out through a shift |
  | The counter is incremented SQL-side | Two simultaneous wrong attempts would otherwise both read the same value and write the same result, letting an attacker stay under the threshold by firing in parallel |
  | `change-password` shares the counter | It verifies the same secret, so a stolen access token would otherwise be an unlimited oracle for the current password there while `/auth/login` was locked — real on one door, decorative on the other |

  **`ACCOUNT_LOCKED` (HTTP 423) confirms the account exists**, which the
  login path otherwise refuses to do: it returns the same
  `INVALID_CREDENTIALS` for an unknown identifier and a wrong password. That
  is an accepted trade. Employee codes are printed on badges, so "does
  BME001 exist" is not a secret this API is keeping; and the alternative is a
  ward nurse whose correct password stops working with no explanation,
  mid-shift, who keeps trying and extends the lock. Flipping it to a silent
  `INVALID_CREDENTIALS` is a one-line change in `authenticate`.

  Locking is audited as its own action, `AUDIT_ACTION_ACCOUNT_LOCKED`, not as
  another `login_failure` — "this account got locked" is what an
  administrator fielding the support call searches for, and burying it among
  the failures that caused it would make them reconstruct the event by
  counting rows.

- **`PATCH /users/{id}` stays free of the password policy — Owner
  decision.** An Administrator may set any password for another user: no
  minimum length, no character set, no blocklist, no identifier rule. The
  credential it produces is temporary by construction
  (`must_change_password = True`), so the owner must replace it with a
  policy-conforming one before they can use the application. A test asserts
  that `"ab"` — below the minimum, no digit, too few distinct characters —
  is accepted here and that the account is then required to change it.

  **One check still applies on that path, and it is not policy:**
  `bcrypt.hashpw` raises above 72 bytes, so without a guard an Administrator
  typing a long password got an unhandled HTTP 500. It is now refused as
  `INVALID_INPUT` with an explanation. This closes the gap the previous
  entry flagged, without imposing the policy the Owner excluded.

  Setting a password here also clears any lockout: the Administrator is
  already resetting the credential, and leaving the account locked for
  another ten minutes would just produce a second support call for the same
  incident.

- **The bootstrap one-time password now uses the same alphabet.** It came
  from `secrets.token_urlsafe`, whose base64url set includes `-` and `_` —
  so the first credential anyone types contained characters the application
  refuses in the replacement it immediately demands, on exactly the phone
  keyboard this restriction exists to spare. `generate_temporary_password()`
  now draws 32 characters from `[A-Za-z0-9]` via `secrets.choice`: ~190 bits
  against the previous ~192, for a credential used once and rotated.
  A test runs the real generator through the real validator so the two
  cannot drift apart.

- **Minimum length: 6 characters — an Owner decision, below the NIST
  recommendation.** This slice first shipped with a 12-character minimum.
  The Owner judged 12 too long for ward staff at the workstation and set it
  to 6. NIST SP 800-63B recommends a minimum of 8 for user-chosen secrets,
  so this is recorded as a knowing departure rather than dressed up as a
  standards-based number. The risk accepted is offline guessing should the
  password hash store ever leak, mitigated only by bcrypt's work factor
  (12 rounds). Raising it later costs nothing structural:
  `auth_service.MINIMUM_PASSWORD_LENGTH` is the single authority and the
  frontend mirrors it. The Owner also asked for no maximum; see the next
  entry for why one exists anyway.

- **Maximum length: 72 bytes — not a policy choice, a limit of the hashing
  algorithm.** `bcrypt.hashpw` *raises* `ValueError` above 72 bytes (verified
  against the pinned bcrypt 5.0.0). Before this was found, a long passphrase
  reached `app.core.security.hash_password` and surfaced as **HTTP 500**
  rather than a message the user could act on. `validate_new_password` now
  rejects it as `WEAK_PASSWORD` with an explanation.

  **Counted in bytes, and that distinction matters here specifically.** This
  application's UI is Thai, and a Thai character is 3 bytes in UTF-8 — so
  **24 Thai characters already reach the limit**. A character-based check
  would have let a perfectly ordinary Thai passphrase through to crash inside
  bcrypt. Regression tests cover both sides of the boundary in ASCII and the
  25-Thai-character case, on the backend and in the form.

  Removing the cap entirely means pre-hashing (SHA-256 then bcrypt), which
  changes the stored hash format and needs a migration path for existing
  hashes. That is a design decision for a later slice, not a detail, and was
  not taken here.

  **Known, not fixed here:** `PATCH /users/{id}` sets a password without
  calling `validate_new_password`, so an Administrator typing more than
  72 bytes there still gets a 500. Adding validation to that endpoint would
  also impose the 6-character minimum on Administrator-set passwords, which
  is a policy change the Owner has not asked for — flagged for a decision
  rather than changed unilaterally.

- **`change-password` takes no user id.** It can never be pointed at somebody
  else's account, whatever role the caller holds, and a test supplies a
  `user_id` in the body to prove a stray field is ignored rather than
  honoured. An Administrator resetting another user's password remains a
  separate operation with its own audit trail — and now marks the result
  temporary.

- **Audited under its own action.** `AUDIT_ACTION_PASSWORD_CHANGE`, not a
  generic update on the user entity: "somebody changed a password" is a
  security event an auditor looks for by name, and burying it among ordinary
  profile edits makes it findable only by whoever already knows to look. The
  old and new passwords are never recorded, in any form.

- **The commit is NOT best-effort.** Unlike `last_login_at`, a password change
  that is not durably persisted must not be reported as successful — the user
  would believe the new password works and discover otherwise at the next
  login, possibly after discarding the old one.

- **Deliberately NOT built: session revocation.** Changing a password does not
  invalidate other devices' refresh tokens. `app/core/redis.py` can revoke a
  token by `jti` but has no per-user token index, and inventing one is a
  design decision rather than a detail — recorded here as a known limitation
  instead of being half-built.

- **The frontend guard is usability, not security.** `ProtectedRoute`
  redirects a flagged user to the change screen and exempts that one path so
  it cannot redirect to itself; it waits for a profile it has actually seen,
  so a cold load does not bounce every user through the screen. The backend
  re-checks everything regardless of what renders.

- **Tests.** Backend `test_auth.py` 14 (+10): the new password logs in AND the
  old one stops working; a wrong current password changes nothing; short,
  whitespace-surrounded and reused passwords are refused with distinct codes;
  an Administrator reset sets the flag and only a real change clears it; and a
  failed change does not clear it. Frontend 467 (+10 in a new
  `ChangePasswordPage.test.tsx`), covering the forced banner, both client-side
  refusals without an API call, a successful submit, backend-error mapping,
  and all four guard states. Fifteen existing frontend fixtures gained the new
  required field rather than the type being loosened to optional — the
  backend always sends it.

- **One markup fix found by its own test.** The password hint initially sat
  inside the `<label>`, which made it part of the input's accessible name: a
  screen reader would have read the whole paragraph as the field's label on
  every focus. The test could not find the field by its label, which is
  exactly what a screen-reader user would have experienced.

- **Evidence.** **NOT YET EXECUTED on Windows.** Proven by the backend API
  tests and the frontend suite. The migration's PostgreSQL path is exercised
  by CI's migration job; SQLite tests reach the column through the ORM.

- **Mechanism:** Recorded per `docs/ENGINEERING_WORKFLOW.md` §6/§7/§14.
- **Source:** `docs/evidence/PR24D_LOCAL_STAGING_WINDOWS_VALIDATION.md` §5,
  plus this repository's `app/models/user.py`, `app/services/auth_service.py`,
  `app/api/v1/auth.py`, `app/crud/user.py`, `app/scripts/bootstrap_admin.py`
  and the frontend's `ProtectedRoute` / `ChangePasswordPage`.

## 2026-10-13 — Agent-team pipeline replaces Codex/ChatGPT review; CI runs in parallel shards

**Decision (Repository Owner).** Codex and ChatGPT are no longer part of
this project. A Claude orchestrator splits work across Sonnet implementer
agents (at most 3), one Opus reviewer agent, and Haiku helper agents (at
most 5, read-only or mechanical work). A PR merges when CI is fully green
on its exact head SHA and the reviewer approves that SHA; the orchestrator
merges and reports to the Owner. Process changes ride in the PR they serve
rather than a separate Governance PR. One problem gets at most 5 fix rounds
before the approach must change, and 5 more before it is escalated.

**Why.** The Owner had become the gateway for every step and wanted to set
direction rather than gate each PR.

**What was kept, and why.** CI stays a hard gate the reviewer cannot
override, because implementer and reviewer come from the same model family
and can share blind spots, while the test suite does not. Production
deployment stays the Owner's decision; merging is not deploying. The domain
guardrails are unchanged.

**CI.** Serial backend suites took 24-29 minutes (non-PostgreSQL) and 14-18
minutes (PostgreSQL) per push. They now run as 5 and 3 parallel shards
(`PYTEST_SHARD` in `backend/tests/conftest.py`). The original check names
are kept by gate jobs, which fail when any shard failed and verify that the
shards together ran every collected test exactly once
(`backend/scripts/ci_shard_gate.py`), so sharding cannot silently drop
tests.

**Measured cause of the slowness, not yet changed.** Most per-test time is
fixture setup, not the tests: `seeded_users` bcrypt-hashes a password for
every role on every test (about 1.2 s of setup per test in
`tests/test_auth.py`). A test-only lower bcrypt cost would cut the suite
sharply, but it changes how tests exercise password hashing and is left for
its own PR.

## 2026-10-13 -- Forced password change is now enforced by the backend

`users.must_change_password` was enforced only by the frontend route guard, so
the holder of an Administrator-set temporary password could call any API with a
valid token and never change it. The backend now refuses every authenticated
route with 403 `PASSWORD_CHANGE_REQUIRED` until the password is changed; only
`GET /auth/me` and `POST /auth/change-password` are exempt (a separate
dependency, not path matching). Why: reviewer finding on PR #144; the Owner
chose enforcement. Administrators with the flag are covered too, intentionally.

## 2026-10-13 — Local Production on the department host; staged scope

**Decisions (Repository Owner).**
1. **Hosting.** Production runs on a department PC (Windows 11 Pro, Docker)
   instead of a managed cloud platform. This revises OD-PR24-1.
2. **Backups.** Every hourly backup is copied off the host to the
   department's Google Drive. RPO <= 1h is kept.
3. **Outages.** No standby machine exists. Recovery is restore-from-Drive
   onto any Docker-capable PC, plus offline operation in the client
   (PR25D/E).
4. **N Smart.** N Smart is the hospital's MEMS and system of record. This
   system exposes a read-only export API; Nsmart Realtime reads it and keys
   into N Smart itself. HN stays out of this system and continues to be
   entered in N Smart.
5. **Access.** External access goes through Cloudflare Tunnel + Access in
   front of the existing login.
6. **Scope.** Stage 1 (above) first; Stage 2 (PM/CAL and Repair dashboards,
   read-only from N Smart) may follow under its own Governance PR; Stage 3
   (replacing N Smart) is out of scope.

**Risk acceptance (Owner).** The host is on a Wi-Fi network outside the
hospital network policy. The Owner judged this acceptable because the
system stores equipment data only (identified by ID codes) and no patient
data. The host is shared with Nsmart Realtime, NsmartPMCAL and
NsmartRepair.

**Why "No MEMS integration" still holds.** The guardrail now reads: this
system never writes to, calls, or depends on a MEMS. Publishing a read-only
API that an external tool consumes is not integration by this system.

**Why offline uses UUIDs.** The AppSheet process produced duplicate keys
because an unsynced client derived the next key from stale local data.
Here every operation carries a client-generated UUID that doubles as its
idempotency key, so offline clients cannot collide. A replayed duplicate
is a no-op, and a lifecycle conflict goes to human review rather than
being resolved by timestamp (client clocks differ).

## 2026-10-13 — Stage 1 decisions: PR25A, PR25B, PR25D

**PR25B (export API, #156).** The outbox `seq` is assigned in commit order,
so consumers page strictly by cursor. Consumers authenticate with an
`X-API-Key` machine credential, an approved exception to JWT-only. Payloads
use an allow-list. The Owner confirmed BCM Code suffices, so no Item No or
Asset Number is exported. Ward corrections emit no event (known limitation).

**PR25A (Drive backup, #155).** OAuth device flow with the `drive.file`
scope only. The scheduled task is registered with a password and runs at :15.
Restore-from-Drive goes only into a verification database; live promotion is
manual and Owner-supervised.

**PR25D (offline design, #154).** Owner decisions D1–D8: offline
identification is BCM search only, QR stays online (D1); ward/department
phone auto-fill (D2); Pool staff and Administrator resolve conflicts (D3);
another staff member may adopt a stranded user's pending ops (D4); limits of
500 ops, 7-day back-dating and a 48-hour journal (D5); OS screen lock is the
only at-rest control (D6); receipt by `transaction_id` with human-confirmed
sequencing (D7); no auto-sequencing in v1, re-decided after the pilot (D8).
Details: `docs/design/PR25D_OFFLINE_OPERATION_PLAN.md` section 18.

## 2026-10-21 — Governance: Asset Number optional; go-live pool import loads every Active item as AVAILABLE_AT_POOL

**Decision 1 — Asset Number is optional (Owner, recorded from the Owner's
chat answer "1.ก").** `equipment.asset_number` becomes nullable (migration
`0029_asset_number_optional`). The UNIQUE index stays, so a non-NULL value
is unique while any number of rows may have none. Equipment may be created
(API or Equipment Master import) without it. It is never fabricated or
derived, and never copied from Asset ID, which remains its own optional
`asset_id` column (Roadmap PR12 Part E). The four-identifier model and the
four equipment states are unchanged.

- **Reason:** The hospital pool list (464 items) has Item No and BCM Code for
  every item but Asset ID for only 85 and no Asset Number source at all. OD-4
  blocked CREATE for every row, so the list could not be loaded.
- **Supersedes:** Roadmap PR20 OD-4 (CREATE Asset Number gate) and the
  `ASSET_NUMBER_REQUIRED_FOR_CREATE` finding, now retired. The Equipment
  Master adapter creates the row with `asset_number = NULL`. The older
  update-only legacy inventory import (PR12) is unchanged.
- **Downgrade:** migration 0029 refuses to downgrade while any row has no
  Asset Number; it never invents values.
- **Source:** `docs/BUSINESS_RULES.md`, `knowledge/adr/ADR-002-identifier-model.md`.

**Decision 2 — go-live initial pool import, option "ข" (Owner).** The
initial import loads every Active item as `AVAILABLE_AT_POOL`, although about
312 of them are physically at wards. The Owner accepted the risk. No
opening-balance transactions are created.

- **Risk:** Pool staff may dispatch an item the system shows as available but
  that is actually out. A receipt for a pre-system dispatch cannot be recorded
  (there is no open transaction). No transaction is recorded; the item
  already shows as available, so staff simply return it to the shelf. A
  demo-only legacy sheet sync is planned and may correct statuses. No code
  change; recorded as a known limitation.
- **Source:** `docs/KNOWN_LIMITATIONS.md` ("Go-live initial pool import").

## 2026-10-21 — Governance: temporary demo-only legacy pool sheet shadow sync

- **Decision (Owner, 2026-10-21):** During the DEMO/trial period only, the
  system may continuously mirror dispatches and returns from the pool team's
  current Google Sheet (workbook "บันทึกข้อมูล Equipment Pool", tabs
  "ข้อมูลส่งเครื่องมือ" and "ข้อมูลรับเครื่องมือ") so the new system runs its
  normal flow on real traffic and defects surface before go-live. The feature
  is called "Legacy pool sheet shadow sync".
- **Boundaries (all binding):**
  1. Read-only: the Google service account is used with the
     `spreadsheets.readonly` scope only. The sync never writes to the sheet.
  2. Every row enters only through the existing dispatch/receipt services,
     via the offline sync ledger (`client_operations`, the same path as
     `POST /sync/operations`). It is therefore idempotent, and lifecycle
     conflicts land in the existing review page. No direct equipment or
     transaction state maintenance, and no new equipment state.
  3. Disabled by default. It runs only when explicitly enabled on a
     non-production (demo) host.
  4. It must be switched off before Production go-live. This is an Owner
     decision; the go-live checklist must verify it is disabled and the key
     file is removed from the host.
  5. No patient data. A cell that looks like a patient hospital number (HN)
     causes that row to be skipped and reported. Free-text notes (column
     "หมายเหตุ") are not imported; only a short summary of accessory
     check-mark failures (screen, charger cable, pole clamp) is kept.
  6. Ward-side person names (column "ชื่อ (User)") are never stored: ward
     staff are not application users (AGENTS.md). The pool staff first name
     ("ชื่อ BME") appears only inside the operation note; no users are
     created or mapped from it. Operations are recorded under one dedicated
     pool-staff user.
  7. The service-account key is never committed, logged or printed. The
     Owner places it on the host.
  8. Known data limits, accepted for the demo: every return is recorded
     as outcome `usable` (the Owner has not defined a defective mapping), and
     when a return has no matching sheet dispatch it falls back to the
     equipment's current open transaction, which may be one entered in the
     application rather than from the sheet.
  9. Identity: `LEGACY-SYNC` is a service identity (Equipment Pool Staff
     role) with no human login. It is created with a random password that is
     never recorded or shared, and nobody signs in as it.
  10. Go-live data: transactions, ledger rows and review items created by the
     sync stay in the database if the demo host becomes Production. Before
     go-live the Owner decides whether to reset or re-import the database.
     This decision, together with confirming the sync is disabled and the key
     removed, is an item on the go-live checklist.
- **Clarification of "No MEMS integration":** the source is the pool team's
  own legacy log sheet, not N Smart. The QR links in that sheet point to
  nsmart URLs, but the sync only reads the sheet; nothing calls, writes to or
  depends on N Smart. The guardrail is unchanged.
- **Reason:** The legacy process is being replaced; running the new flow on
  its live traffic is the cheapest way to find bugs before the pilot.
- **Expiry:** Removal of the feature is not scheduled; it is a demo aid, not
  a permanent integration. A later governance decision may delete it.
- **Source:** Owner instruction 2026-10-21; `docs/ROADMAP.md` (Demo aids).

## Owner decision 2026-11-01: per-account login lockout disabled by default

- **Decision:** The per-account login lockout (5 failed attempts, locked 10
  minutes; migration 0024, `auth_service`) is turned OFF by default. It is now
  configurable through `LOGIN_LOCKOUT_ENABLED` (default `false`),
  `LOGIN_LOCKOUT_MAX_ATTEMPTS` (default 5) and `LOGIN_LOCKOUT_MINUTES`
  (default 10), wired through `.env.example`, the local-staging installer's
  generated `.env` (fresh installs only; an existing `.env` is never
  overwritten, and an absent variable means `false`) and `compose.yml`.
- **Behaviour when disabled:** `locked_until` is never set and never enforced
  (an existing value is ignored, so a currently locked account is usable
  after deploy), on both `/auth/login` and `/auth/change-password`.
  `failed_login_attempts` is still counted, failed logins are still audited
  (brute force stays visible), and a successful login still resets the count.
  When enabled, behaviour is unchanged, using the configured numbers; the
  locked message now also states the unlock time (UTC).
- **Condition (must not be forgotten):** `LOGIN_LOCKOUT_ENABLED=true` MUST be
  set before any external/internet access, e.g. the Cloudflare Tunnel in
  Roadmap PR25C. This is a PR25C / go-live checklist item
  (`docs/ROADMAP.md`, `docs/KNOWN_LIMITATIONS.md`).
- **Reason:** On the single LAN host the lockout locked the shared host
  account with no benefit; the risk it mitigates is internet brute force.
- **Source:** Owner chat answer "ข้อ 2", 2026-11-01. Not a change to the
  business rules or guardrails.

## Owner decision 2026-11-24: demo external access via Tailscale Funnel; lockout stays off

- **Decision:** (1) For the demo period only, external access uses Tailscale
  Funnel (public HTTPS URL `<host>.<tailnet>.ts.net`, no domain needed) on the
  CES-BCM host instead of Cloudflare Tunnel + Access. Cloudflare (Roadmap
  PR25C) remains the target for production go-live; Funnel is temporary.
  Funnel has no identity gate in front of the app login, so the app's own
  password login is the only protection.
  (2) The Owner keeps login lockout OFF (`LOGIN_LOCKOUT_ENABLED=false`) even
  while exposed via Funnel ("password alone is enough"). Accepted risk:
  unlimited online password guessing; failed logins are still counted and
  audited. Mitigations: strong passwords (at least 12 characters) for admin
  accounts, and review of the audit log for failed logins.
  (3) Administrators cannot view user passwords (stored only as one-way
  hashes; kept by design). Instead an admin user-management UI will list
  accounts (employee code, name, role, active) and provide admin password
  reset that shows a one-time temporary password once, with
  `must_change_password`. Implementation is a separate future PR.
  (4) Production GO remains NOT authorized.
- **Supersedes (demo only):** the 2026-11-01 checklist line requiring lockout
  to be enabled before external exposure. That line still applies before
  production go-live via Cloudflare.
- **Source:** Owner instruction 2026-11-24. Docs-only; no change to business
  rules or guardrails. See `docs/ROADMAP.md` (PR25C, PR25C-demo) and
  `docs/KNOWN_LIMITATIONS.md`.

## Owner decision 2026-11-25: legacy history import validation is line-authoritative

- **Decision:** Roadmap PR21 legacy Receive/Issue history import validation
  is relaxed. (1) The line item is authoritative for `occurred_at` (its own
  date+time), equipment and ward. (2) A header-to-line timestamp difference
  of 24 hours or less is not a finding and the line time is used; more than
  24 hours remains an ERROR. (3) A line with no matching header (orphan
  order reference) becomes a WARNING, not an ERROR, and imports from line
  fields alone. (4) A header-to-line ward conflict remains an ERROR.
  (5) Unchanged: all-or-nothing gate on errors, provenance, history-only
  (never changes current equipment state), no patient identifiers, and an
  unresolved or ambiguous equipment identifier remains an ERROR.
- **Reason:** The real AppSheet data does not fit the original strict
  header-to-line contract (counts only): on the issue side header and line
  times differ by seconds to minutes for nearly all of about 17.7k lines; on
  the receive side most of about 17.5k lines have no header with the same
  document number because the "Orders คืนเครื่อง" sheet uses a different
  numbering series. A dry-run reported 35,318 of 45,927 records invalid.
  This supersedes the plan's earlier zero-orphan measurement: in the original
  Jan–Jul 2026 export 100% of receive line doc numbers matched "Orders
  คืนเครื่อง" headers in every month, but in the Owner's current (Nov 2026)
  export none of the 6,158 old header numbers exist any more (the sheet now
  carries a different series, mostly 12 digits after the prefix vs 13 on
  lines) and only 220 lines (Nov 2026) match a header. The source sheet's
  receive header numbering changed after the original measurement.
- **Supersedes:** the strict timestamp-conflict and orphan-reference ERROR
  rules in `docs/archive/design/PR21_LEGACY_TRANSACTION_HISTORY_IMPORT_PLAN.md`
  (amendment note added at section 15).
- **Source:** Owner approval in chat, 2026-11-25. Docs-only; no change to
  business rules or guardrails. Code changes follow in a separate PR.

## 2026-11-25 — Patient HN, shift-by-time dispatch, ward-first entry, accessory checks, daily shift report

- **Decision (Repository Owner, in chat, 2026-11-25):**
  - **D1 Patient HN** (narrowly amends the "No patient tracking" guardrail):
    Equipment Pool staff MAY record a patient HN on a dispatch. Mandatory
    safeguards: stored only in the database, encrypted at rest at the
    application level (key from host `.env`, never in repo/logs/clear-text
    backups); masked by default in every UI view, revealed only by an explicit
    "แสดง HN" click by an authenticated user; every reveal audited (who/when/
    which transaction, never the HN value); HN never appears in any printed
    report, PDF, Excel export, CSV, read-only export API, logs, notifications,
    or the legacy sheet sync/import (these keep dropping/skipping HN), and
    offline queue/client storage (HN there must be encrypted and cleared after
    sync, never logged); no
    patient name or other patient field; no search by HN unless separately
    approved; no patient-tracking workflow beyond this field. PDPA: the Owner
    accepts responsibility; hospital legal/IT review is recommended; the
    retention policy is TBD (future decision).
  - **D2 Dispatch type and routine round:** remove `dispatch_type` and
    `routine_round` from data entry (amends the Roadmap PR7 7b rule in
    `docs/BUSINESS_RULES.md`). New dispatches no longer carry them (nullable;
    historical values preserved read-only). Reporting groups by the existing
    PR16 `business_date`/`shift` (Day/Night) derived from the event time.
  - **D3 Entry flow:** select the ward first, then scan/enter one or more
    equipment for that ward in one submission; each equipment remains its own
    transaction and the dispatch/receipt services still own the lifecycle.
    Receipt follows the same ward-first multi-equipment flow and stays atomic
    usable/defective per equipment. The detailed entry process is pending
    Owner confirmation of three UX questions: HN per equipment vs per slip;
    receipt of equipment dispatched to a different ward (allow with warning
    vs block); accessory checks default checked vs unchecked.
  - **D4 Accessory/condition checks:** per equipment at dispatch and receipt,
    three yes/no checks: screen not cracked (ตัวเครื่องหน้าจอไม่แตกร้าว),
    charger cable OK (สายชาร์จไม่ขาด), pole clamp present/OK (Pole Clamp
    ไม่แตกหัก). Recorded as condition facts; not a cleaning state; no new
    equipment state. Default state of the checks (checked vs unchecked) is
    pending Owner confirmation (see D3).
  - **D5 Daily shift report:** add a daily report matching the pool team's
    current Excel summary (by ward group, equipment type, operator; night vs
    day shift; dispatch/receipt counts) and printable daily forms. HN never
    appears.
- **Reason:** Operational fit with the pool team's real daily process; HN
  needed by the team at dispatch time, handled with strict privacy safeguards.
- **Amends:** `AGENTS.md` (patient-tracking guardrail),
  `docs/ARCHITECTURE_GUARDRAILS.md` (patient tracking), `docs/BUSINESS_RULES.md`
  (Roadmap PR7 7b dispatch_type/routine_round rule).
- **Source:** Owner decisions in chat, 2026-11-25. Docs-only Governance PR; no
  code change. Implementation follows in Roadmap PR26-PR30 (`docs/ROADMAP.md`).
- **Status:** Approved; implementation not started.

## 2026-11-25 (second set) — UX answers, shift grace attribution, ward contact name, non-blocking dispatch, monitor page

- **Decision (Repository Owner, in chat, 2026-11-25):**
  - **UX answers (resolve the pending D3/D4 questions):** (1) HN is one optional
    field per equipment (mostly pneumatic pump, cryo cuff, mattress), not per
    slip. (2) Receiving equipment dispatched to a different ward is accepted
    with NO warning (equipment follows the patient); the system still records
    only the first receiving ward and adds no transfer tracking. (3) The three
    accessory checks default to checked/normal.
  - **D6 Shift attribution grace window (amends PR16 Owner Decision #1 for
    REPORTING ONLY):** a configurable +/-N minutes (default 60; 0 = strict
    clock cut) around 08:00 and 20:00. An event inside a window is attributed
    to the shift the operator (the Equipment Pool user who keyed it)
    predominantly worked that business day, i.e. the shift containing most of
    that operator's events outside the window. Ties, or an operator with no
    other events, fall back to the clock rule. Stored timestamps never change;
    the `business_date`/`shift` derivation used for list filters is unchanged.
    The daily shift report (PR30) uses the attributed shift. Attribution is
    computed at report time only (nothing stored); the business day for it is
    the PR16 `business_date` (shift-start anchored,
    `backend/app/core/reporting_time.py`).
  - **D7 Ward-side contact name:** at dispatch and receipt the operator may
    record a free-text name of the ward staff who received/sent the equipment
    (one value per submission, applied to each equipment's transaction). Ward
    staff remain non-users (no accounts, no login). Optional, never a patient
    name; may appear in reports and the monitor page. Amends the PR7 decision
    that removed `borrower_name` from entry. The sheet sync currently does not
    import ward-side person names (`backend/app/services/legacy_sheet_sync/runner.py`);
    PR27 will map the sheet's ward user column ("ผู้ส่งเครื่องยืม (User)"/
    "ชื่อ (User)") into the ward contact name; until then the sync keeps
    skipping it.
  - **D8 Dispatch not blocked by equipment status (amends the dispatch rule
    requiring `available_at_pool`):** the UI shows what is wrong; on
    confirmation: (a) equipment already dispatched (open transaction): the
    dispatch service atomically closes the previous open transaction with a
    flag/reason "closed by re-dispatch, receipt not recorded" (audited) and
    opens the new one; (b) `unavailable_defective`: dispatch allowed, the
    transaction records that it was dispatched while marked defective
    (audited); (c) `decommissioned`: still BLOCKED. Dispatch/receipt services
    still own the lifecycle; exactly four states; no cleaning state.
  - **D9 Monitor page:** list of dispatch and receipt submissions grouped by
    date (slip/submission, ward, ward contact name, operator, time, equipment
    count, drill-down), dispatch/receipt tabs, search, auto-refresh. Never
    shows HN unmasked.
- **Reason:** Fit the pool team's real practice (equipment follows patients,
  re-dispatch without a recorded receipt, shift hand-over around 08:00/20:00).
- **Amends:** `docs/BUSINESS_RULES.md` (dispatch availability, borrower/ward
  contact, shift attribution note); the PR7 7b `borrower_name` removal; PR16
  Owner Decision #1 (reporting attribution only); the D3/D4 "pending" notes of
  the first 2026-11-25 entry. `AGENTS.md` guardrail lines are unchanged.
- **Source:** Owner decisions in chat, 2026-11-25. Docs-only Governance PR; no
  code change. Implementation: Roadmap PR27 (D7), PR30 (D6), PR31 (D8), PR32
  (D9) in `docs/ROADMAP.md`.
- **Status:** Approved; implementation not started.

## 2026-11-25 (third set) — Cryo-Cuff checklist, cuff tracking, verbatim daily form, staff access

- **Decision (Repository Owner, in chat, 2026-11-25):**
  - **D10 Cryo-Cuff checklist (amends D4 for this one equipment type only):**
    Cryo-Cuff dispatch and receipt use a 6-item checklist exactly matching the
    paper form "แบบบันทึกการรับรับ-ส่ง Cryo-Cuff": 1 ตัวเครื่อง x1 (ไม่แตกหัก
    เสียหาย), 2 สายชาร์จ x1, 3 ฝาปิดตัวเครื่อง แบบมีสายชาร์จ x1, 4 ฝาปิดตัวเครื่อง
    แบบไม่มีสายชาร์จ x1, 5 สายท่อน้ำและ O-Ring x1 (O-Ring บริเวณปลาย Hose
    ทั้งสองข้าง), 6 Cuff (สภาพสมบูรณ์ ไม่มีฉีกขาด) with four types Back/Hip/Rib,
    Knee, Shoulder, Ankle, each with a count; each item normal/abnormal. All
    other equipment keeps the 3 checks. Reports map Cryo-Cuff items 1/2/3 into
    the same three report columns as other equipment (screen/body, charger,
    clamp); items 4-6 are stored but not in the daily report. The equipment
    category that identifies Cryo-Cuff is decided in implementation from
    existing master data. No Cryo-Cuff form printing from the system.
  - **D11 Cuff tracking:** cuffs are counted per type (no individual IDs). At
    receipt the operator may receive the device only (cuffs wet or not
    returned); outstanding cuffs (type, count, ward = the transaction's first
    ward) are tracked and shown on the Monitor page and in reports until
    received. A later "receive cuffs" step (scan the same device, tick returned
    cuffs) clears them. The device may be dispatched again while cuffs are
    outstanding; they remain attributed to the earlier ward/transaction. Cuffs
    are accessories, not equipment: no equipment state, not part of the four
    states, no cleaning state.
  - **D12 Printed daily form label:** the printed daily form must match the
    company's official form exactly, including the column header "ME.Code"
    (the column shows the BCM Code value). Narrow exception to the "ME Code is
    retired" guardrail: only as a verbatim printed-form column label. ME Code
    is NOT an identifier anywhere in the system, data model, API or other UI,
    which keep "BCM Code". Revisit when the company changes the form.
  - **D13 Access:** all Equipment Pool staff (normal operators) can use the
    Monitor page and the "แสดง HN" reveal; every reveal is audited (D1).
- **Reason:** Match the pool team's paper Cryo-Cuff form and the company's
  official daily form; cuffs are frequently returned late.
- **Amends:** `AGENTS.md` (ME Code guardrail line: pointer to the D12
  exception), `docs/BUSINESS_RULES.md` (D4 for Cryo-Cuff, cuff tracking,
  printed-form label exception), `docs/ROADMAP.md` (PR27/PR28/PR30/PR32 scope).
  `docs/ARCHITECTURE_GUARDRAILS.md` has no ME Code rule and is unchanged.
- **Source:** Owner decisions in chat, 2026-11-25. Docs-only Governance PR; no
  code change.
- **Status:** Approved; implementation not started.

## 2026-11-25 (implementation note) — Roadmap PR30 daily shift report and forms

- **Implemented (no governance change):** `GET /reports/daily-summary.xlsx`
  (sheets "รายงาน", "ชนิดเครื่อง", "ผู้คีย์", "รายการ") and
  `GET /reports/daily-forms.pdf` (dispatch/receipt/both), Equipment Pool staff
  and Administrator, reusing the PR18 PDF/Excel admission control and the PR18E
  formula-injection guard. Read-only; no HN or patient field is read.
  Report date `D` = Night shift started 20:00 on `D-1` + Day shift `D`.
- **D6 interpretation:** the grace window is `[B-N, B+N)` around 08:00/20:00
  (N = `grace_minutes`, default 60, 0 = strict, max 240). A window event is
  attributed to whichever of the two shift instances meeting at that boundary
  the keying operator has more events in, counting only that operator's events
  outside every window; ties or no other events use the clock rule. Computed at
  report time only; nothing stored.
- **Ward -> report row mapping:** new table `report_ward_rows` (migration
  0032, no seed rows): optional per-ward override of row label, treatment type,
  dispense mode and sort order. Default row = ward name, treatment type =
  department name. Admin API: `GET /reports/ward-rows`,
  `PUT|DELETE /reports/ward-rows/{ward_id}` (audited).
- **Known gap:** the "Stand By" column of sheet "รายงาน" is printed empty
  because the system has no standby data (Standby Snapshots remain future work).
- **D12:** printed form column header "ME.Code" shows the BCM Code; no other
  surface uses "ME Code".

## 2026-11-25 — Owner confirmations for PR30 (daily report)

- **D6 interpretation confirmed.** An event in the ±N-minute grace window around 08:00 or 20:00 is attributed to whichever of the two shifts meeting at that boundary the operator worked more events in (counting only that operator's events outside every grace window); ties or no other events fall back to the clock rule. Example confirmed by the Owner: an operator who keyed most events in the preceding Night shift and keys an event at 08:30 has that event counted as Night. This settles the interpretation recorded in the PR30 note above.
- **"Stand By" column stays blank by design.** The Owner fills the Stand By counts (equipment placed on standby per ward) by hand in the exported workbook. The system does not derive them: standby stock includes demo and loaned devices that have no BCM Code and are not tracked in this system. No Standby Snapshot feature is introduced (still separate future work per ROADMAP).


## 2026-11-26 — Demo/loan equipment, standby rule, standby summary

- **Decision:** Owner decisions confirmed in chat 2026-11-26 (D14-D16).
  - **D14 Demo and loaned equipment:** Administrators may register demo/loaned
    devices (same models/categories as pool devices) with `equipment_source`
    = `demo` | `loan` (pool devices = `pool`), owner company (vendor) name,
    optional due-back date, and per-device accessory presence (has charger,
    has clamp). Batch registration: shared fields plus one row per serial
    number (paste from Excel supported). **Narrow amendment to the
    four-identifier rule:** for demo/loan devices ONLY, the BCM Code field
    holds the manufacturer Serial Number. The identifier count is unchanged
    (still exactly four, one fixed role each); only the value semantics of the
    BCM Code field differ for `equipment_source` demo/loan. Pool devices keep
    real BCM Codes. Demo/loan devices use the normal dispatch/receipt flows and
    checklists (no special UI text). They are EXCLUDED from the read-only
    export API consumed by the external N Smart tool. Dashboard counts include
    them with a source filter (all/pool/demo/loan). Badges "DEMO"/"ยืม" are
    shown in scan rows, the Monitor page and reports. **Return to owner
    ("คืนผู้ให้ยืม")** is an administrator action in equipment management, not
    part of dispatch/receipt. Mapping decided here: a `returned_to_owner` flag
    (with timestamp, actor, audited) on the equipment record, settable only
    while the device is `AVAILABLE_AT_POOL`; a returned device leaves all
    active lists/counts/pickers and is blocked from dispatch (like
    `DECOMMISSIONED`), and its history is kept. No fifth equipment state is
    added: exactly four states remain. The DECOMMISSIONED path is not used,
    because it would require marking the device defective first.
    Return to owner has no reversal defined: it is irreversible unless
    separately approved. The dispatch block is enforced in the dispatch
    service. BCM Code uniqueness applies across pool and demo/loan devices
    alike, so a serial cannot collide with a real BCM Code.
  - **D15 Standby rule:** an open dispatch WITHOUT HN = Standby at that ward; an
    open dispatch WITH HN = in use for a patient. Pool staff may add an HN
    later to an existing open dispatch (audited; every D1 safeguard applies:
    encrypted at rest, masked, audited reveal, never in reports/exports/API/
    logs/sync), converting it from Standby to in use. Dispatch is never blocked
    for an incomplete set (device + charger + clamp): Owner choice "no action".
  - **D16 Standby summary page** (brings "Standby Snapshots" forward,
    narrowly): selectable cut-off, Night summary at 08:00 or Day summary at
    20:00. Only two equipment types are shown. Infusion pump section: Standby
    per ward (open dispatches without HN at the cut-off; ward short labels from
    the PR30 report-row mapping); BME stock: devices at pool, chargers at pool,
    clamps at pool (computed from dispatch/receipt accessory checks against an
    admin/staff-entered baseline); Ready (พร้อมใช้งาน) = min(devices, chargers,
    clamps), i.e. complete sets. Pneumatic pump section: in use = all devices
    currently out (open dispatches), returned today. Every number is editable
    by pool staff; the system value and the edited value are both stored and
    edits are audited. A "Copy text" output reproduces the Owner's LINE message
    pattern. The PR30 daily Excel "Stand By" column is filled from this
    summary. Charger/clamp stock counts are approximate (manual correction
    expected).
- **Reason:** Demo/loaned devices circulate through the pool and wards without
  BCM Codes; the Owner's daily LINE standby message needs system support.
- **Amends:** `AGENTS.md` (identifier line: pointer to the D14 exception; HN
  line: HN may be added later to an open dispatch under the same safeguards),
  `AGENTS.md` ("Confirmed Future Workflow Direction": D16 carve-out),
  `docs/HOSPITAL_DOMAIN_MODEL.md` ("Future Standby Snapshots": D16 pointer),
  `docs/BUSINESS_RULES.md`, `docs/GLOSSARY.md`, `docs/ROADMAP.md` (new PR33,
  PR34; Standby Snapshots partially brought forward), `knowledge/adr/ADR-002-identifier-model.md`
  (amendment), knowledge memory files. Supersedes the 2026-11-25 note that the
  "Stand By" column stays blank by design: once PR34 ships it is filled from
  the D16 summary (the earlier note's reason, that standby stock includes
  demo/loan devices without BCM Codes, is addressed by D14). Not changed: no
  MEMS integration (demo/loan are excluded from the export API), four states,
  no cleaning, HN safeguards. `docs/ARCHITECTURE_GUARDRAILS.md` is unchanged.
- **Source:** Owner decisions in chat, 2026-11-26. Docs-only Governance PR; no
  code change.
- **Status:** Approved; implementation not started (Roadmap PR33, PR34).

## 2026-11-26 (second set) — Printed verify checklist, per-ward report rows, sheet-sync duplicates, bulk dismiss

- **Decision (Owner, in chat, 2026-11-26):**
  - **D17 Printed Equipment Verify Checklist:** the daily printed forms
    (`/reports/daily-forms.pdf`) end with the pool team's paper form
    "Equipment Verify Checklist" (FI-CES-BCM-PO-001/2), reproduced verbatim in
    form and layout (Owner: "this form only, this format only"). It lists the
    devices received in that shift. All check cells, including the Cleaner
    column, are printed blank for hand completion. This is a printed paper form
    only: the system does not record, store or derive any cleaning or check
    result from it. "Cleaning is never tracked" and the four equipment states
    are unchanged; there is no cleaning state, field or workflow.
  - **D18 Daily report ward rows are per ward:** the daily Excel and the
    Standby summary list each ward as its own row (for example Ward 7A and
    Ward 7B are separate rows), grouped and ordered by the Owner's layout
    (รูปแบบการจ่ายเครื่อง / ประเภทการรักษา / แผนก). Wards are never merged into
    a combined row.
  - **D19 Sheet-sync duplicate receipts:** for the Legacy Sheet Sync path only,
    a receipt row whose target transaction is already closed by a receipt for
    the same equipment and the same ward, at a business time within a short
    window, is acknowledged as already received and skipped (counted in the
    run report, not filed as a sync conflict). Every other case still raises
    `TRANSACTION_ALREADY_RETURNED` as before (PR8A/PR8C unchanged for app
    clients).
  - **D20 Bulk dismiss of sheet-sync conflicts:** an administrator may dismiss,
    in one action, the open sync conflicts created by the Legacy Sheet Sync
    device. Each dismissal goes through the existing dismiss service and is
    audited individually. Nothing is applied or replayed by this action.
- **Reason:** match the pool team's existing paper process and reports, and
  clear duplicate conflicts caused by the legacy history import overlapping
  the live sheet sync.
- **Amends:** `docs/BUSINESS_RULES.md` (cleaning section: printed-form note;
  daily report: per-ward rows; sync review: D19/D20), `AGENTS.md` (cleaning
  guardrail line: pointer to D17). Not changed: four states, no cleaning
  state/field/workflow, HN safeguards (HN never on any printed form), no MEMS
  integration.
- **Source:** Owner decisions in chat, 2026-11-26. Docs-only Governance PR.
- **Status:** Approved; implementation follows in the report and sync PRs.

## 2026-11-26 (third set) — Sheet-sync ward contact name and BME keyer label on printed forms

- **Decision (Owner, in chat, 2026-11-26):**
  - **D21 Sheet-sync ward contact name:** the Legacy Sheet Sync maps the
    sheet's ward user column ("ชื่อ (User)") into the D7 optional ward contact
    name on synced dispatches/receipts, so printed forms show ผู้รับเครื่อง /
    ผู้ส่งเครื่อง (User) as on the paper form. New synced rows only; no
    backfill. Amends item 6 of "2026-10-21 — Governance: temporary demo-only legacy
    pool sheet shadow sync" (ward-side names were not stored) for this one column.
    Ward staff remain non-users; never a patient name; The value is free text
    and must never contain a patient name or HN; no new patient field.
  - **D22 BME keyer label:** a transaction may carry an optional display-only
    free-text "keyer label" (the BME staff name written in the sheet) for rows
    created by the Legacy Sheet Sync, printed in the form's ผู้ส่งเครื่อง/
    ผู้รับเครื่อง (BME) column instead of the sync service user's name. It is
    not a user, grants nothing, and does not change attribution in audit logs
    (the actor stays the sync service user). One nullable column (migration).
- **Reason:** make printed daily forms match the pool team's paper forms for
  rows that still arrive from the Google Sheet.
- **Amends:** "2026-10-21 — Governance: temporary demo-only legacy pool sheet shadow sync" item 6 (both parts: ward-side names are no longer "never stored" for the "ชื่อ (User)" column per D21, and "ชื่อ BME" is no longer "only inside the operation note" per D22; still no users are created or mapped from either name), `docs/BUSINESS_RULES.md`
  (D7 line). Not changed: ward staff are not application users; four states;
  HN safeguards; no MEMS integration.
- **Source:** Owner decisions in chat, 2026-11-26. Docs-only Governance PR.
- **Status:** Approved; implementation in the report visual-match PR.

## 2026-11-27 — Printed Equipment Verify Checklist: pre-printed tick marks (amends D17)

- **Decision (Owner, in chat, 2026-11-27):**
  - **D23:** on the printed "Equipment Verify Checklist" (D17), each received
    device's row is pre-printed with ✓ in Cleaner, Function Test, Run Test,
    Battery Check and Pass (Fail blank), matching the pool team's legacy
    form. For a device whose receipt outcome was defective, the row prints ✓
    in Fail instead of Pass (the other columns as above). The ticks are a
    printed template derived only from the existing receipt outcome; nothing
    is recorded from the form, and the system still stores no cleaning or test
    result. Staff correct the paper by hand when the actual check differs.
- **Amends:** D17 ("all check cells printed blank"). Not changed: cleaning is
  never tracked; no cleaning state, field or workflow; four states; HN never
  printed.
- **Source:** Owner decision in chat, 2026-11-27 (choices 1ก, 2ข). Docs-only
  Governance PR.
- **Status:** Approved; implementation follows.
- **Correction (2026-11-30, factual, within D32; no new decision number):** the
  original facts and rule said `https` only. All 4 decoded stickers actually
  use the `http` scheme, so every scan still failed. D32 now accepts scheme
  `http` or `https` (the printed stickers use http; the URL is never fetched,
  only the digits are used for the exact Item No match). Every other check is
  unchanged. Not a new Owner decision: the Owner's decision is to accept the
  sticker form.

## 2026-11-27 (second set) — Daily report rows use the legacy row labels (refines D18)

- **Decision (Owner, in chat, 2026-11-27):**
  - **D24:** the daily Excel ward table and the Standby summary reproduce the
    pool team's legacy sheet exactly: rows carry the legacy layout labels
    (Ward 5 … Ward 11, W4B, W5B, W6B, ICU3, ICU4, RR, OR, ICU1, ICU2 CCU, ER,
    Pediatrics Clinic … ARI) in legacy order with the legacy grey rows. Hospital
    ward names are mapped to those rows by an Owner-confirmed alias list (for
    example Ward 7A → Ward 7, Recovery Room → RR, Emergency/Trauma Center → ER,
    Orthopedic Unit → Surgery +Ortho, Gastroenterology and Gastroenterology
    Clinic → Gastroenterology Clinic). Names the Owner confirms are the same
    place are counted in one row. D18 still applies to different places: they
    are never merged (a ward that is not confirmed as an alias of a row keeps
    its own row, or goes to "อื่น ๆ"). Owner aliases take precedence over admin
    short labels for row placement.
- **Amends:** D18 (refines "never merged" to "different places are never
  merged; Owner-confirmed same-place aliases share one row").
- **Source:** Owner decisions in chat, 2026-11-27. Docs-only Governance PR.
- **Status:** Approved; implementation follows.

## 2026-11-27 (third set) — Standby edits apply to the LINE text only; optional respirator pool row

- **Decision (Owner, in chat, 2026-11-27):**
  - **D25 LINE text and Excel are separate:** numbers edited on the Standby
    summary page (D16 overrides) change only the "Copy text" LINE message. The
    daily Excel "Stand By" column and the shift summary always use the
    system-computed values. Edits stay stored and audited as before.
  - **D26 Respirator pool row:** in the daily Excel pool usage table, the
    "RESPIRATORS, AIR-PURIFYING, PARTICULATE" row is shown only on days with
    dispatches or receipts of that category; otherwise the table keeps the
    legacy 7 rows.
- **Amends:** D16 ("the PR30 daily Excel Stand By column is filled from this
  summary" now means the system values, not the edited values).
- **Source:** Owner decisions in chat, 2026-11-27 (choices 1ข, 2ข). Docs-only
  Governance PR.
- **Status:** Approved; implementation follows.

## 2026-11-27 (fourth set) — Loaned devices keep the lending hospital's asset code

- **Decision (Owner, in chat, 2026-11-27):**
  - **D27 Lending-hospital asset code:** a `loan` device borrowed from another
    hospital that labels it with its own asset code (for example the Khon Kaen
    "BKN…" codes) is registered with that code in the BCM Code field, exactly as
    staff scan or type it in the legacy sheet. The manufacturer serial, when
    known, goes in the Serial Number field. This lets the legacy sheet sync
    match these rows without changing how staff work.
- **Amends:** D14 (the BCM Code field of a demo/loan device holds the
  manufacturer Serial Number, or for a device loaned from another hospital, that
  hospital's asset code). Not changed: exactly four identifiers with fixed roles;
  BCM Code uniqueness across all sources; demo/loan devices stay excluded from
  the read-only export API; no MEMS integration.
- **Source:** Owner decision in chat, 2026-11-27 (choice ก). Docs-only
  Governance PR.
- **Status:** Approved; registration of the two devices follows (no code change
  expected if the demo/loan form accepts any code).

## 2026-11-27 (fifth set) — Entry-error prevention, undo, and audited corrections

- **Decision (Owner, in chat, 2026-11-27):** **D28**, three layers to handle
  keying errors (wrong device, wrong ward, wrong action).
  - **Layer 1, prevention:** a one-tap switch between dispatch and receipt
    when the scanned device's state contradicts the page, plus a duplicate-scan
    warning. No warning for a different returning ward.
  - **Layer 2, undo:** by the operator who saved, within 2 minutes for a
    dispatch and 30 seconds for a receipt (revised from 5 minutes, choice 1,
    to match the external N Smart tool's send delays). The export API withholds
    each event until its undo window has passed, so undone entries are never
    exposed and an undo emits no export event.
  - **After the undo window (Owner):** the external tool re-keys the correction
    in N Smart. The export API emits compensating events: a voided dispatch
    yields a correction receipt first, and a voided receipt yields a correction
    dispatch. The corrected event follows as a normal event.
  - **Layer 3, corrections:** void, change device, switch action
    (dispatch↔receipt; Owner addition), and the existing ward correction. Each
    needs a mandatory reason and is audited. Only the device's latest
    transaction can be corrected. Staff may correct their own entries within
    the same shift; after that, only an administrator may (choice 3ก).
- **Implementation constraints (orchestrator, within the Owner's intent):**
  restore comes from fields stored at dispatch; a state guard refuses a
  correction if the device changed state afterwards; change device is atomic;
  switch-action details; undo ignores the shift limit; the export API exposes
  `voided`; the HN moves server-side on change device. All are specified in
  BUSINESS_RULES "Entry-error prevention and correction".
- **Amends:** the two-state transaction lifecycle (ADR-005 / BUSINESS_RULES
  "Dispatch/Return owns transaction lifecycle"): adds a third transaction
  status `voided`. Voided transactions are kept in history and excluded from
  reports, Standby, the daily Excel and every export except the read-only
  export API, which carries them with status `voided`.
- **Not changed:** exactly four equipment states, with no cleaning state; only
  the dispatch/receipt services change lifecycle; no ward-to-ward transfer
  tracking; every HN safeguard; no MEMS integration.
- **Source:** Owner decisions in chat, 2026-11-27 (1: all three layers, 2ข,
  3ก, plus switch action; ward-mismatch warning dropped). Docs-only Governance
  PR.
## 2026-11-27 (sixth set) — App-keyed entries to N Smart; HN to the keying tool

- **Decision (Owner, in chat, 2026-11-27):**
  - **Transition (choice ก, with the sheet kept):** the existing N Smart
    keying tool (NsmartReserve, external, not in this repo) also reads this
    system's read-only export API and keys **app-originated** entries into N
    Smart. It keeps reading the legacy Google Sheet. Export events therefore
    carry `origin` (`app` | `legacy_sheet`), the BME keyer label and the
    ward contact name, so sheet rows are never keyed twice.
  - **D29 HN to the keying tool (choice ค, "needed in future"):** a narrow
    exception lets the export API include the HN of a dispatch, only for a key
    with the explicit `hn` scope (created or revoked by an administrator only,
    audited), only on a dedicated listener never mapped by the Funnel (checked
    at startup), only to allowlisted socket-peer addresses with
    forwarding/Funnel headers refused, over TLS or the same host, with one count-only audit
    entry per response containing HN, and never logged or cached by this system.
  - Details: HN added later (D15) is emitted as `hn_update` to `hn`-scoped
    keys only; D28 void/correction events never carry HN; legacy-sheet rows
    stay in the export labelled `origin = legacy_sheet`; the ward contact name
    is exported (PDPA scope accepted).
- **Amends:** the HN safeguards (2026-11-25), which said "HN never appears in
  the read-only export API", now carry this single exception. Not changed:
  HN stays out of every report, print, Excel/CSV, log, notification and the
  legacy sheet sync; HN is masked and its reveal audited in the UI; no HN
  search; no MEMS integration (this system never calls N Smart; the external
  tool does); demo/loan devices stay excluded from the export API.
- **Risk accepted by the Owner:** HN leaves this system's database to the
  keying tool's host, so PDPA responsibility extends to that tool's storage
  and logs. Hospital legal/IT review is recommended.
- **Source:** Owner decisions in chat, 2026-11-27. Docs-only Governance PR.
- **Status:** Approved; implementation follows.

## 2026-11-28 — Long-outstanding dispatch report

- **Decision (Owner, in chat, 2026-11-28):** **D30**, a read-only report of
  open dispatches older than a threshold. The threshold defaults to 7 days and
  can be changed on the page. Rows are grouped by ward. The page offers a
  LINE copy text and a print view. HN is never shown; only "has HN: yes/no"
  is shown. Voided transactions and demo/loan devices returned to owner are
  excluded.
- **Not changed:** there is still no due date, no overdue status or flag, and
  no automatic notification, reminder or escalation. The transaction
  lifecycle is unchanged, and the "no due-date/overdue workflow" rule
  otherwise stands.
- **Amends:** BUSINESS_RULES "Dispatch/Return owns transaction lifecycle"
  (overdue sentence) gains a pointer to this narrow exception.
- **Source:** Owner choice in chat, 2026-11-28 (suggestion list items ข and
  ง). Docs-only Governance PR.
- **Status:** Approved; implementation follows.

## 2026-11-28 (second set) — HN retention 2 years; monthly backups 12 months

- **Decision (Owner, in chat, 2026-11-28):**
  - **D31 HN retention:** an HN is kept for 2 years from its dispatch's
    `borrowed_at`. A scheduled job then erases it, including on a dispatch that
    is still open: the encrypted value is cleared, and a `hn_recorded` boolean
    is kept. Standby, D30 and every has-HN check use `hn_recorded`, not the
    ciphertext. Each run writes one audit entry that holds only a count, and
    emits no export or `hn_update` event. Transaction history is unaffected.
  - **Backup retention:** add a monthly backup tier, kept for 12 months, on
    top of the existing tiers (hourly for 48 h, daily for 30 days), both
    locally and on Google Drive.
- **Consequence:** because backups contain HN, an erased HN can persist in a
  backup for at most 12 more months.
- **Amends:** the HN safeguards (2026-11-25), which deferred the retention
  policy to a future decision.
- **Source:** Owner decision in chat, 2026-11-28. Docs-only Governance PR.
- **Status:** Approved; implementation follows.

## 2026-11-29 — Simpler password policy (Owner option ข)

- **Decision (Owner, in chat, 2026-11-29):** the password rules were too hard;
  users forgot passwords and wrote them down. The policy for setting a
  password is now: minimum 6 characters; maximum 72 bytes (bcrypt limit,
  unchanged); any characters, including Thai and spaces; no character-class
  rules (the "must contain a digit" and "must contain a letter" rules are
  removed). Rejected are only: an exact case-insensitive match on a small list
  of the most common passwords (`123456`, `password`, `qwerty`, `abc123`,
  `admin`, ...); one repeated character; a simple ascending or descending
  digit run; and a password equal to the employee code or the user's name.
- **Removed:** the fuzzy "slight variation / leetspeak / guessable" matching,
  the 4-distinct-characters rule, the sequential-run rule for letters, the
  English-letters-and-digits restriction, and the whitespace restriction.
- **Unchanged:** error codes; existing passwords keep working and nobody is
  forced to change (the policy runs only when a password is set); Administrator
  create/PATCH stays free of the policy; generated temporary passwords still
  pass it.
- **Accepted risk:** shorter, simpler passwords are easier to guess; the
  Owner accepts this in exchange for passwords people can remember.
- **Supersedes:** the password rules recorded in the 2026-11 entries above.
- **Source:** Owner decision in chat, 2026-11-29.
- **Status:** Approved; implemented.

## 2026-11-30 — Item No QR also accepts the hospital asset-page URL (D32)

- **Facts (verified against real hospital asset stickers; Owner confirmed
  2026-11-30):** the hospital asset QR stickers do not encode a bare Item No.
  Each encodes one fixed URL form, `http(s)://<host>/<fixed path>/<page>.php?code=<number>` (see the 2026-11-30 correction below),
  and that number IS the device's Item No. All sampled stickers share the same
  scheme, host and path, with exactly one query key, `code`. (A browser opening
  the page adds `login=1`; that is not in the QR but is tolerated.) Until now
  every scan failed because a payload containing "://" was rejected.
- **Decision (Owner, in chat, 2026-11-30):** **D32**, Item No QR lookup accepts
  either a bare Item No or the hospital N Smart asset-page URL (host and path
  configured per deployment). Extraction is strict:
  - http or https (the printed stickers use http; the URL is never fetched); the exact configured host (no userinfo, no port); the exact
    configured path; no fragment;
  - query keys may only be `code`, optionally plus `login`; exactly one `code`;
  - `code` must be exactly 1 to N ASCII digits (N = 20);
  - the extracted number is then matched exactly against `item_no`.
  - No fuzzy matching and nothing partial. Any other URL is still rejected, as
    is the retired `MEP:` format. With no host/path configured, the URL form is
    disabled and only a bare Item No is accepted.
- **Safeguards:** the URL is never stored, logged, cached or fetched; only the
  extracted number is used. This system never calls N Smart, so "No MEMS
  integration" is unchanged.
- **Amends:** "Item No is internal QR lookup only" (`docs/BUSINESS_RULES.md`)
  and ADR-004 (hospital QR label content). Not changed: Item No stays
  QR-lookup-only, not manually searchable, and absent from operator-facing
  responses; identifier count and roles unchanged; no ward/patient tracking.
- **Source:** Owner decision in chat, 2026-11-30. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-02 — Ward correction is sent to the export API consumer (D33)

- **Facts:** the read-only export API emits events when a dispatch/receipt is
  recorded; `ward` is read when the page is served. Until now a later ward
  correction (PR9A) emitted nothing, so a consumer that had already processed
  the dispatch (the external N Smart keying tool) kept the old ward.
- **Decision (Owner, in chat, 2026-12-02: "ทำให้แก้ Ward ส่งไป NsmartReserve
  ด้วยครับ"):** **D33**, a ward correction on a dispatch is visible to the
  export API consumer:
  - If the transaction's latest live dispatch event is already visible to
    consumers (past its D28 hold-back), the correction emits (a) one
    compensating correction event for that dispatch (same shape as a D28 void
    compensation: `correction = true`, `corrects_event_id` = the original, no
    HN) and (b) one new non-correction `dispatch` event for the same
    transaction with the corrected ward and the original `borrowed_at` as
    `event_time`. The new event carries no HN in the base payload; `hn`-scoped
    keys on the dedicated listener get the HN under the existing D29 rules, as
    for any dispatch event. A second ward change compensates the latest
    non-corrected dispatch event, so the chain stays correct.
  - If the transaction is closed, (c) one further new non-correction `receipt`
    event is ALWAYS emitted after the new dispatch (`event_time` = the original
    `returned_at`, same fields as a normal receipt, no HN), so the consumer ends
    in the closed state. This holds even when the old receipt is still inside its
    hold-back window: the reader serves strictly by `seq`, so the old receipt
    would otherwise be served before the correction and the new dispatch. The old
    receipt is not compensated.
  - The new dispatch (and receipt) event is subject to the normal hold-back, so
    for a short window the consumer sees the compensating correction before the
    replacement dispatch.
  - If the original dispatch event is still inside its hold-back window, nothing
    is emitted (the ward is read at serve time).
  - Unchanged: corrections of a receipt-only field; a ward correction after the
    transaction is voided (D28); demo/loan exclusion (D14); legacy-sheet labels.
- **Safeguards:** no HN in logs, audit, compensation events or any other
  surface; the audit entry for the ward correction is unchanged.
- **Amends:** D28 ("Ward: the existing audited ward correction is unchanged")
  and `docs/api/export.md` ("A later ward correction does not emit a new
  event"). Not changed: ward correction stays audited, is not a transfer, and
  records only the corrected first ward; no patient tracking; this system still
  never calls N Smart.
- **Source:** Owner decision in chat, 2026-12-02. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-02 — Keying status is reported back by the external tool and shown in the app (D34)

- **Facts:** the external keying tool (NsmartReserve) reads the read-only export
  API and keys entries into N Smart. Pool staff could not see from this system
  which dispatches/receipts had been keyed.
- **Decision (Owner, in chat, 2026-12-02):** **D34**, the tool must report back
  which entries it has keyed, and the app shows that status:
  - New export-key scope `keying_report`, created by an administrator only and
    audited like the `hn` scope (D29). Keys without it get `403`.
  - `POST /api/v1/export/keying-status` with that key accepts a batch (at most
    500) of `{event_id, status: keyed|failed|manual|skipped, nsmart_ref
    (optional, at most 64 chars, the N Smart document/order number, no patient
    data), keyed_at (UTC ISO), message (optional, at most 200 chars)}`. The
    latest report per `event_id` is kept (idempotent upsert). Unknown
    `event_id`s are reported back as rejected, not as an error.
  - HN is never accepted or stored; unknown fields are rejected.
  - The app shows, per transaction (dispatch and receipt separately), a
    read-only badge: "คีย์ N Smart แล้ว" (+ref), "รอคีย์", "ต้องคีย์เอง" /
    failed with the message, in the Monitor rows and the transaction history. A
    compensated or withdrawn event that was keyed shows "ถูกยกเลิก – ตรวจ N Smart".
  - No effect on the lifecycle, reports or exports.
- **Safeguards:** this system never writes to, calls, or depends on N Smart; the
  status is informational data supplied by the tool. No patient data in any
  field; `nsmart_ref` and `message` are free text capped in length.
- **Amends:** "No MEMS integration" boundary text (AGENTS.md,
  `docs/BUSINESS_RULES.md`, `docs/ARCHITECTURE_GUARDRAILS.md`) and
  `docs/api/export.md` (the API was read-only apart from this endpoint). Not
  changed: no MEMS integration in the sense that this system never calls N Smart;
  no patient tracking; HN rules (D29).
- **Source:** Owner decision in chat, 2026-12-02. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-02 — N Smart per-type loan counts reported back and used by the Standby summary (D35)

- **Facts:** the Standby summary's pneumatic "เครื่องที่ใช้งานอยู่" (and the
  bed-alarm ("ALARMS, OCCUPANCY, BED", one N Smart type) loan count the Owner also reports in LINE) are counted
  from this system's own dispatches, which differ from what N Smart shows. The
  external keying tool (NsmartReserve) can read N Smart's "แสดงรายการข้อมูลเครื่องมือที่เปิดให้ยืม"
  page (columns ชนิดเครื่องมือ, รวม, ว่าง, ถูกยืม).
- **Decision (Owner, in chat, 2026-12-02):** **D35**, using the same `keying_report`
  channel as D34:
  - `POST /api/v1/export/type-counts` with a `keying_report`-scoped key accepts
    `{"counts": [{"type", "total", "available", "lent"}, ...] (at most 100), "reported_at": ISO}`
    and **replaces** the stored snapshot (one row per equipment type, with
    `reported_at`). Unknown fields are rejected.
  - The Standby summary uses N Smart's "ถูกยืม" as the in-use number for
    PNEUMATIC PUMP and for ALARMS, OCCUPANCY, BED ("ยึดถือตามข้อมูลในหน้านี้"),
    in both the LINE text and the Excel, and shows the snapshot time. Type names
    match case- and space-insensitively. Staff edits still win over it.
  - If there is no snapshot newer than 1 hour, the system's own count is used
    and the page/text say so.
  - The snapshot is used only if it is at most 1 hour old AND the cut-off is no
    more than 12 hours before the snapshot time (a past date is never filled
    from today's counts).
  - LINE text: a ward with a Stand By count or a stored edit at either cut-off
    of the date is listed at both cut-offs, with "-" for zero, so Night and Day
    texts have the same lines. The text gains `Bed Alarms ⏩ : n` and a source
    line, "ตัวเลขจาก N Smart เวลา HH:MM" or, in the fallback, "ตัวเลขจากระบบเอง
    (ไม่มีข้อมูล N Smart ที่ใหม่กว่า 1 ชม.)".
- **Safeguards:** this system never writes to, calls, or depends on N Smart; the
  counts are informational data supplied by the tool. No patient data, no HN.
  No effect on the lifecycle or equipment states.
- **Amends:** "No MEMS integration" boundary text (AGENTS.md,
  `docs/BUSINESS_RULES.md`, `docs/ARCHITECTURE_GUARDRAILS.md`),
  `docs/api/export.md`, and **D25** (same day, Owner): the Excel "Stand By"
  column now follows the edited values (LINE text and Excel agree), with the
  computed value kept in a separate "ค่าระบบ" column and the LINE message in a
  sheet "ข้อความ LINE". Not changed: no MEMS integration in the sense that this
  system never calls N Smart; no patient tracking; HN rules (D29).
- **Source:** Owner decision in chat, 2026-12-02. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-02 (second set) — Night and Day LINE messages have different, fixed lines (D36)

- **Facts:** PR #326 (D35, same day) made the Night and Day LINE texts carry
  identical lines, and D35 added `Bed Alarms ⏩ : n` and an N Smart source line
  to the LINE text. The Owner then showed the real messages the staff post: the
  two cut-offs are different messages.
- **Decision (Owner, in chat, 2026-12-02):** **D36**, the "Copy text" LINE
  message (and, because the Excel sheet "ข้อความ LINE" is that text, that
  sheet) is one of two fixed templates chosen by the cut-off. LINE text only:
  the Excel, the page and every number are unchanged.
  - **Day (สรุปกะ Day 20:00):** line 1 `Infusion pump standby`, a blank line, the
    date as `dd/mm/yyyy` (zero-padded), a blank line, then `<label> = <n> เครื่อง`
    for, in this order, W5A, W6A, W7A, W8A, W9A, W10A, W11A, W4B, W5B, W6B,
    ICU3, RR, ER; then
    `BME = เครื่องใหม่ <n> เครื่อง`, `🟢พร้อมใช้งาน <n> เครื่อง`,
    `สายชาร์จ = <n>  Clamp = <n>`, `🟡 Pneumatic PUMP🟡`,
    `เครื่องที่ใช้งานอยู่ ⏩ : <n>`, `รับคืนเครื่องวันนี้ ⏩ : <n>`.
  - **Night (สรุปกะ Night 08:00):** the same first four lines but the date as
    `d/m/yyyy` (not padded), then the ward lines in this order: W11, W10, W9,
    W8, W7, W6, W5, RR, `ICU 3`, GI, HEMO, MED, ONCO, PED, ER, `W6 B`, `W5 B`,
    `W4 B`; then a blank line; then the same BME / พร้อมใช้งาน / สายชาร์จ-Clamp /
    Pneumatic block as Day (revised by the Owner the same day: Night also has
    the พร้อมใช้งาน line and the Pneumatic block).
  - Printed label to Standby row (the layout slot label used by the page table
    and the daily Excel): W5A/W5 = Ward 5 (IPD ตึก A), likewise W6..W11 = Ward 6..11;
    W4B/W4 B, W5B/W5 B, W6B/W6 B = W4B, W5B, W6B; ICU3/ICU 3 = ICU3; RR =
    Recovery Room; ER = Emergency/Trauma Center; GI = Gastroenterology Clinic;
    HEMO = Hemodialysis Clinic; MED = Internal Medicine Clinic; ONCO = Oncology
    Clinic; PED = Pediatrics Clinic.
  - The line lists are fixed per cut-off. A ward that exists in the system but
    is not in a cut-off's template is not shown in that cut-off's text (it
    still appears in the page table and the Excel). On ward lines a template
    row with no system row, or a zero value, prints `-` (for example
    `W9A = - เครื่อง`). The BME, 🟢พร้อมใช้งาน, สายชาร์จ/Clamp and Pneumatic
    lines print the literal number, including 0 (for example
    `🟢พร้อมใช้งาน 0 เครื่อง`, `สายชาร์จ = 0  Clamp = 7`), as in the Owner's
    example; `-` appears there only when the value is unknown (no
    charger/clamp baseline yet). The existing admin LINE ward checkboxes still
    apply (an excluded ward's line is left out). Values are the effective
    (edited) values, as before.
  - The pneumatic "เครื่องที่ใช้งานอยู่" is N Smart's "ถูกยืม" while the D35
    snapshot is fresh (unchanged).
  - The `Bed Alarms ⏩ : n` line and the N Smart source line are **not** in the
    LINE text. The Bed Alarms number and the source/time stay where D35 /
    PR #328 put them (Excel and page); nothing is added there.
- **Amends:** D35 (and PR #326): "Night and Day texts have the same lines" and
  "the LINE text gains Bed Alarms and a source line" are replaced by the two
  templates above; D35's Excel and page behaviour stands. D16/D25 LINE-text
  wording (one message layout) is replaced by the per-cut-off templates.
- **Source:** Owner decision in chat, 2026-12-02, with the real Day and Night
  messages as examples. Docs-only Governance PR; the implementation PR follows
  (stacked on #328).
- **Status:** Approved; implementation follows.

## 2026-12-06 — The returning ward is recorded at receipt and used for the export receipt event (D37)

- **Facts (Owner bug report, 2026-12-03/06):** at receipt the staff choose the
  returning ward ("หอผู้ป่วยที่ส่งคืน") on the Return page, but that choice was
  discarded and the export receipt event carried the original dispatch ward.
  The external keying tool therefore keyed the return against the wrong ward in
  N Smart (e.g. dispatched to ER, returned from Ward 4B).
- **Decision (Owner, 2026-12-03/06):** **D37**, the ward selected at return is
  stored on the transaction as `receipt_ward_id` (nullable; the returning
  ward / contact point). It is used for the export `receipt` event (`ward` =
  receipt ward if present, else the dispatch ward) and shown in the UI
  ("คืนจาก: <ward>" when it differs from the dispatch ward). Unknown ward ids are
  rejected. It applies to single, batch and offline-synced receipts.
- **What it is not:** it records where the device came back from at return time
  only. It is NOT ward-to-ward transfer tracking: no intermediate moves, no
  current-location tracking, the dispatch ward is unchanged, and the "first
  receiving ward" rule is otherwise unchanged (the ward correction of PR9A still
  corrects only the dispatch ward). Corrections and D33 compensation events are
  unchanged.
- **Amends:** the first-ward rule in `AGENTS.md`, `docs/BUSINESS_RULES.md`
  ("Receipt from a different ward"), `docs/ARCHITECTURE_GUARDRAILS.md` and
  `docs/api/export.md` (receipt `ward`). Not changed: four identifiers, four
  states, no cleaning, no patient tracking, no HN exposure, no N Smart calls.
- **Source:** Owner bug report in chat, 2026-12-03/06. Docs-only Governance PR;
  the implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-06 — Running the external keying tool as an optional co-located container (D38)

- **Facts:** the external keying tool (NsmartReserve, Owner's program, not in
  this repository) reads the read-only export API and keys entries into N Smart
  (D34, D35, D37). Until now it ran as a separate Windows program next to the
  Docker stack on the department host. Version 3.0.0 of the tool no longer uses
  any Google Sheet (its only data source is this system's export API) and has a
  headless mode, so it can run in a container.
- **Decision (Owner, 2026-12-06):** **D38**, running that tool as an OPTIONAL
  container in the local-staging compose project is allowed and does not change
  the no-MEMS / no-N Smart boundary:
  - The service (`nsmart-keyer`) is behind the `nsmart` compose profile: off by
    default, never started or built by `docker compose up`, the installer or
    the update scripts. The Owner starts it deliberately.
  - It is a separate container built from a folder the Owner provides
    (`NSMART_DIR`); the tool's source is not added to this repository. Only a
    Dockerfile template (`deployment/nsmart/`) lives here.
  - It talks to this system ONLY through the export API (`http://backend:8000`
    on a private `nsmart_export` network shared with the backend alone; no
    access to PostgreSQL, Redis or the frontend), using its OWN export key
    (scopes decided by an administrator; `keying_report` yes, `hn` no, per D29
    and D34). No ports are published.
  - Secrets (its export key, the N Smart BME account) are supplied only through
    `.env` variables whose names are documented in `.env.example`; no value is
    committed. `restart: unless-stopped`.
- **Safeguards / what does not change:** this system's backend (and every other
  container of this project) never calls, writes to, or depends on N Smart or
  MEMS; the container, not the backend, owns all N Smart integration, exactly as
  when the tool ran on the host. No backend code, API, schema or business rule
  changes in this decision. HN handling is unchanged: no HN reaches the tool
  except through the D29 dedicated listener and an `hn`-scoped key, which this
  deployment does not configure. Running both the Windows copy and the container
  copy against the same N Smart account would key everything twice, so the
  runbook requires stopping the host copy first and never running both.
- **Amends:** nothing in `AGENTS.md`, `docs/BUSINESS_RULES.md` or
  `docs/ARCHITECTURE_GUARDRAILS.md`; clarifies the "No MEMS integration" boundary
  (Governance 2026-10-13) for the co-located case. Operator steps:
  `docs/runbooks/CES_BCM_INSTALL_TH.md` section 14.
- **Source:** Owner direction, 2026-12-06. Docs and deployment configuration
  only (compose profile, Dockerfile template, runbook); no backend code.
- **Status:** Approved; implemented as deployment configuration only.
## 2026-12-06 — An administrator may switch a device between pool and demo/loan (D39)

- **Facts (Owner request, 2026-12-06):** a device is registered as `pool` or
  `demo`/`loan` (D14/D27) and the source could not be corrected afterwards, for
  example a demo device the hospital later bought, or a pool device that was in
  fact a loan.
- **Decision (Owner, 2026-12-06):** **D39**, an administrator can switch a
  device's `equipment_source` between `pool` and `demo`/`loan`, in both
  directions, in any equipment state, including while dispatched. Open
  transactions are not changed or rewritten. The change goes through the
  existing administrator equipment update (`PATCH /equipment/{id}`) and is
  audited by the existing equipment update audit event (old and new values).
- **What changes:** only the classification (the `equipment_source` value and,
  for demo/loan, the owner company / due-back date fields that classification
  carries). The four identifiers and their roles are unchanged (D14/D27): for
  demo/loan the BCM Code field holds the serial / lending-hospital asset code,
  for pool it holds a real BCM Code. Switching does NOT rewrite the BCM Code
  field; the administrator corrects it separately (existing edit) when needed.
- **Export effects while dispatched (Owner chose "any state"):** the export API
  filters by the current source and nothing is back-filled or compensated.
  Pool to demo/loan with an open dispatch: the export stops serving that device,
  so the keying tool never gets the receipt, and staff fix N Smart by hand.
  Demo/loan to pool with an open dispatch: no dispatch event exists for it, so
  the later receipt reaches the tool unmatched; demo/loan devices are not in
  N Smart, so there is nothing to fix there. The Owner chose no warning or
  confirmation in the UI in either direction.
- **What it is not:** no new equipment state (still exactly four, no cleaning
  state), no transaction or history rewrite, no change to dispatch/receipt
  ownership. Reports, counts and the export API filter by the current source, so
  they follow the new classification from then on (a device switched to
  demo/loan leaves the export API, a device switched to pool enters it).
  A device already returned to its owner (D14) stays non-editable.
- **Amends:** `docs/BUSINESS_RULES.md` (Demo/loan equipment). Not changed: four
  identifiers, four states, no cleaning, no patient tracking, no HN exposure,
  no N Smart calls.
- **Source:** Owner request in chat, 2026-12-06. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-06 (second set) — LINE ward selection is kept separately for Day and Night (D40)

- **Facts (Owner request, 2026-12-06):** on the Standby summary page the "LINE"
  checkbox column (which ward rows appear in the LINE text) saved ONE shared list
  (`app_settings` key `standby_line_excluded_ward_ids`, PR #315: pool staff and
  administrators may write it). Ticking a ward while looking at Night also changed
  Day, although D36 made Day and Night two different messages with their own ward
  lists. The edited per-ward counts, by contrast, were already stored per summary
  date AND per cut-off (`standby_summary_overrides`, unique on
  `(summary_date, cutoff, field_key)`), so Day and Night values were already
  independent. The "ระบบ: N" hint and "คืนค่าระบบ" button also sat beside the count
  input, pushing the inputs out of line.
- **Decision (Owner, 2026-12-06):** **D40**, LINE ward selection and standby count
  overrides are kept separately for Day and Night.
  - **LINE ward selection:** two independent selections, one for Night (08:00) and
    one for Day (20:00). The page shows the selection of the cut-off currently
    chosen; the checkbox column's "เลือกทั้งหมด" / "ล้าง" act on that cut-off only.
    The selection is a standing setting per cut-off (not per date), as before.
    The Night LINE text uses only the Night selection and the Day LINE text (and
    the Excel sheet "ข้อความ LINE" of that cut-off) only the Day selection.
  - **Existing data:** on migration the current shared selection is copied into
    both the Night and the Day selection, so nothing changes for staff until they
    edit one of them.
  - **Edited counts:** unchanged in storage (already per date and per cut-off);
    Day edits never touch Night edits and vice versa. No migration for counts.
  - **Layout (UI only):** the "ระบบ: N" hint and the "คืนค่าระบบ" button move to
    a new column after the LINE checkbox column so the count inputs line up in one
    column; on mobile they wrap under the input without covering other controls.
- **What it is not:** no new equipment state, no new identifier, no patient data,
  no HN, no per-date selection, no change to the D36 templates, the numbers, the
  Excel values or who may edit (pool staff and administrators, audited).
- **Amends:** D36 and D16 wording "the admin LINE ward checkboxes still apply"
  (the selection is now per cut-off); `docs/BUSINESS_RULES.md` (Standby summary).
  Not changed: four identifiers, four states, no cleaning, no patient tracking, no
  HN exposure, no N Smart calls.
- **Source:** Owner request in chat, 2026-12-06. Docs-only Governance PR; the
  implementation PR follows (migration 0048).
- **Status:** Approved; implementation follows.

## 2026-12-06 (third set) — Defective reason, mark-defective button, pool staff may mark a device usable again (D41)

- **Facts (Owner request, 2026-12-06):** the เครื่องชำรุด page (`/reports/defective`)
  lists every device in `unavailable_defective` but not why. A device marked
  defective without a receipt showed "-" in every receipt column, and nobody could
  tell who marked it or when. Returning a defective device to `available_at_pool`
  already exists (`POST /equipment/{id}/status`, audited, status history) but is
  Administrator-only (PR10); no screen calls it, and no screen marks a device
  defective manually either. Pool staff need to close a defective job themselves.
- **Decision (Owner, 2026-12-06):** **D41**.
  - **Reason for defective (required):** whenever a device becomes defective
    through the application, a reason (เหตุผลที่เสีย) is required: at receipt with
    outcome `defective` (single, batch, Return page, Monitor/correction dialogs) and
    in any manual mark-defective action (new "แจ้งเสีย" button on the equipment
    detail page, shown for `available_at_pool`; the existing status endpoint with
    target `unavailable_defective`). Free text, trimmed, at most 500 characters,
    entered as quick-pick chips (จอแตก/หน้าจอเสีย, สายชาร์จขาด/เสีย, Pole Clamp หัก,
    เปิดไม่ติด/แบตเสีย, Alarm/Error, อื่นๆ) plus optional free text, stored as one
    string. The UI says "ห้ามใส่ HN/ชื่อผู้ป่วย"; no HN, no patient name, no other
    patient field is collected or recognised.
  - **Receipt stays one atomic usable/defective operation:** the reason is an
    attribute of that same receipt (`borrow_transactions.defect_reason`), written in
    the same transaction as the close and the status change. It adds no state, no
    second step and no cleaning step. A manual mark stores its reason in the
    equipment status history (and the audit event), with time and operator.
  - **Offline:** new offline receipts carry the reason. A queued receipt created
    before this change (no reason) still replays and is stored with no reason; the
    live API requires it, the replay/sync-review path does not reject for it.
  - **Mark usable again ("ใช้งานได้แล้ว"):** Equipment Pool staff AND administrators
    may move a device `unavailable_defective` -> `available_at_pool` with an
    audited action and an optional note (at most 500 characters), from the
    เครื่องชำรุด page and the equipment detail page. This reuses the existing
    status endpoint and audit/status-history; it is a status correction, not a
    repair/PM workflow: no repair tracking, no work order, no technician, no
    cost, no parts. Decommissioning remains Administrator-only.
  - **Reporting:** the เครื่องชำรุด page gets a "เหตุผล" column. Each row shows the
    later of the latest defective receipt and the latest manual mark
    (`available_at_pool` -> `unavailable_defective`) with time, who and reason;
    soft-deleted equipment is excluded; a voided receipt is never the source.
    Equipment history shows the reason on defective receipts and on status-change
    entries.
- **What it is not:** no new equipment state (still four), no cleaning state, no
  new identifier, no patient data, no HN, no repair/PM/calibration/recall
  workflow, no change to D8 (dispatching a defective device still needs the
  warning and acknowledgement), no ward-to-ward tracking, no MEMS call.
- **Amends:** `docs/BUSINESS_RULES.md` (role matrix: pool staff may reactivate;
  Equipment receipt reason), PR10 capability-group note ("reactivate" moves out of
  `ADMINISTRATOR_ONLY_ROLES`: the in-body check
  `EQUIPMENT_STATUS_ADMINISTRATOR_ONLY_TARGETS` keeps only `decommissioned`).
- **Source:** Owner request in chat, 2026-12-06. Docs-only Governance PR; the
  implementation PR follows (migration 0049).

## 2026-12-06 (third set) — The keying tool may report N Smart vs MEP mismatches; shown as a display-only list (D42)

- **Facts:** the external keying tool (NsmartReserve) can read N Smart's loan list
  and compare it with this system's export. Devices that N Smart shows as lent
  but this system shows as returned, devices out in this system but not lent in
  N Smart, and devices on a different ward are found only by hand today.
- **Decision (Owner, 2026-12-06):** **D42**, using the same `keying_report`
  channel as D34/D35:
  - `POST /api/v1/export/nsmart-mismatches` with a `keying_report`-scoped key (else
    `403`): `{"snapshot_at": aware ISO, "items": [{"bcm_code", "kind":
    "nsmart_lent_mep_returned" | "mep_out_nsmart_not_lent" | "ward_differs",
    "nsmart_dept"?, "nsmart_order"?, "nsmart_borrowed_at"?}, ...] (at most 2000)}`.
    Unknown fields (so also any HN field) are rejected (`422`). Each report
    **replaces** the stored snapshot entirely (latest snapshot wins). Codes not
    found in this system are kept and shown as unknown.
  - The app shows the latest snapshot as a read-only list "ไม่ตรงกับ N Smart"
    (Reports), grouped by kind, with a link to the equipment detail, the N Smart
    department/order, this system's current state and open-dispatch ward, and the
    snapshot time. A snapshot older than 1 hour shows a stale banner. An item that
    this system now already matches is marked "อาจแก้แล้ว".
  - Staff resolve a mismatch only through the existing audited actions (receipt,
    ward correction, etc.) on the equipment page.
- **Safeguards:** this system never changes any state from this data, never calls
  or depends on N Smart, and works the same if no report ever arrives. No patient
  data, no HN. No effect on lifecycle, equipment states (still exactly four), reports
  or exports. Display only; no new workflow, no cleaning state.
- **Amends:** "No MEMS integration" boundary text (`docs/BUSINESS_RULES.md`,
  `docs/api/export.md`, `knowledge/PROJECT_MEMORY.md`); AGENTS.md compact line is
  unchanged in meaning (the `keying_report` scope already covers tool-supplied
  display data). Not changed: no MEMS integration in the sense that this system
  never calls N Smart; no patient tracking; HN rules (D29).
- **Source:** Owner decision in chat, 2026-12-06. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-07 — Demo/loan devices are left off the printed forms; Standby count edits are saved per user and per shift (D43)

- **Facts (Owner request, 2026-12-07):** (1) the printed Equipment Verify Checklist
  (D17/D23) and the printed/exported daily form "แบบบันทึกการเบิก-จ่าย Equipment
  Pool" (D12) list every dispatched/received device, including `demo`/`loan`
  devices (D14/D27). The company form is for the hospital's own pool equipment, and
  demo/loan devices are not on it. (2) The Standby summary per-ward count edits were
  stored per summary date and cut-off (`standby_summary_overrides`, unique on
  `(summary_date, cutoff, field_key)`, D16/D40), shared by all staff, so they
  vanished each new date and one person's edit changed everyone's LINE text.
- **Decision (Owner, 2026-12-07):** **D43**.
  - **(1) Forms exclude demo/loan:** devices whose `equipment_source` is `demo` or
    `loan` are excluded from (a) the printed Equipment Verify Checklist and (b) the
    printed/exported daily form "แบบบันทึกการเบิก-จ่าย Equipment Pool", for both
    the dispatch and the receipt side (print view, PDF and Excel form output).
    There is no separate demo print. They stay visible everywhere else in the
    app (Monitor, history, equipment pages, the demo/loan pages) and keep all
    their audit/history. Pool devices are unchanged.
  - **(2) Standby count edits per user and per shift:** an edited per-ward count
    (and the other editable summary numbers) is saved **per user and per shift**
    (Night / Day), keyed `(user, cutoff, field_key)`, and **persists across dates**
    with no daily reset, until that user edits it again or presses "คืนค่าระบบ"
    (which removes that user's saved value for that shift). Each user sees only
    their own saved values; the system-derived value is still shown as the "ระบบ: N"
    hint. The LINE "Copy text" and the Excel (Stand By column, "ข้อความ LINE"
    sheet) for the Standby summary use the **viewing/exporting user's** saved
    values for that shift. One user's edits never change another user's view or
    output. Edits remain audited.
  - **Existing data (migration, chosen by the implementer within the Owner's
    "simplest" guidance):** old overrides were per date and shared. On migration, for
    each `(cutoff, field_key)` the most recently edited override whose summary
    date is yesterday or later (the current business day; older date-specific
    numbers are dropped so no stale count becomes permanent) is copied to every
    active Equipment Pool staff and administrator user. The old per-date table is
    then dropped. Staff who disagree press "คืนค่าระบบ" or edit.
- **What it is not:** no new equipment state, no new identifier, no cleaning state,
  no patient data, no HN. The LINE ward selection (D40) is unchanged (still a
  standing per-cut-off setting). No change to who may edit (pool staff and
  administrators). The checklist rule in D17/D23 (pre-printed ticks, nothing
  recorded) is unchanged for the devices that remain on it.
- **Amends:** D12/D17/D23 (which devices the printed forms list); D16/D40 storage
  semantics of Standby overrides (per date and shared, to per user and per shift,
  persistent); `docs/BUSINESS_RULES.md` and `knowledge/PROJECT_MEMORY.md`. Not
  changed: four identifiers, four states, no cleaning, no patient tracking, no HN
  exposure, no N Smart calls.
- **Source:** Owner decision in chat, 2026-12-07. Docs-only Governance PR; the
  implementation PR follows.
- **Status:** Approved; implementation follows.

## 2026-12-08 — The Night shift of a selected date starts 20:00 on that date on the printed forms (D44)

- **Facts (Owner report, 2026-12-08):** on the Reports page, date 7 Dec and
  "สรุปกะกลางคืน" (or shift "กะกลางคืน") printed the night 20:00 6 Dec → 08:00
  7 Dec, because the forms reused the PR30 report-date window (Night D-1 + Day D).
  The page's default date and PR16 `business_date` treat the Night of D as
  starting 20:00 on D. (The Standby summary differs on purpose: its Night cut-off
  for D is the 08:00 handover on D, i.e. the night ending on D; D44 does not change it.)
- **Decision (Owner, 2026-12-08):** **D44.** On the printed/PDF daily forms and
  their Verify Checklist, the Night shift of selected date D is 20:00 D → 08:00 D+1
  (form pages dated D and D+1); "ทั้งสองกะ" prints Day D, then that Night. The
  Day shift is unchanged. The 2-shift Excel summary ("สรุปรวมยอด") keeps its
  PR30 window (Night D-1 + Day D), which its column headers state with times.

## 2026-12-08 — Admin "อัพเดทระบบ" button; a host-side agent runs the update (D45)

- **Facts (Owner request, 2026-12-08):** every update needs someone to type the
  PowerShell update command on the department host. The Owner wants to start
  an update from the app.
- **Decision (Owner, 2026-12-08):** **D45.**
  - Settings gains an admin-only "อัพเดทระบบ" card. It shows the running
    version, the newest available version, and the state and log tail of the
    last update. Pressing "อัพเดท" (with a confirm step) is the Owner's
    authorization to deploy that version (Production GO stays the Owner's/admin's
    decision; non-admin roles cannot see or call it). Every request is audited.
  - The app never runs host commands and never calls GitHub. It only writes an
    update request file into a dedicated folder shared with the host, and reads
    the status files there.
  - A host-side agent (Windows Task Scheduler, every minute, installed once by
    the Owner) finds the newest version: the head of the base branch whose
    required checks are all green. It writes that to the shared folder, and runs the
    existing `update-online.ps1` for a requested version only when that version
    equals the published available one. One update at a time. It records
    state and a log tail with no secrets. A failed update leaves the running app as
    today's update script does.
  - **Deployment authority (amends AGENTS.md / PROJECT_WORKFLOW.md):** the Owner
    delegates the Production GO for a version to admin accounts through this
    button only; pressing it is that GO. Merging still never deploys by itself.
    After each merge the orchestrator (Claude) tells the Owner in chat that the
    new version is ready to update and what it contains; the available version is
    always a base head the orchestrator merged with green CI and reviewer approval.
  - **Trust boundary of the shared folder:** the agent treats `request.json` as
    untrusted input: it accepts only a full 40-hex SHA equal to the
    `available.json` version it published itself, and ignores and logs anything
    else; it never takes paths, commands or arguments from the file. The backend
    may write only the request file; `available.json`, the status file and the log
    are written only by the agent, and the folder permissions enforce that where
    the host allows. The agent runs `update-online.ps1` with fixed parameters only,
    as the host account the Owner set up.
  - The confirm step warns against updating around the 08:00/20:00 shift change,
    and the card shows when an update is already queued or running.
  - Out of scope: automatic (unrequested) updates, rollback buttons, updating
    the host agent itself from the app.

## 2026-12-14 — Stay signed in for 30 days; admin can sign a user out on every device (D46)

- **Facts (Owner, 2026-12-13/14):** staff must type their password again after
  every logout, and the refresh session lasts 7 days (`JWT_REFRESH_EXPIRE_DAYS`).
  The login page remembers only the username, never the password.
- **Decision (Owner, 2026-12-14):** **D46.**
  - A sign-in stays valid for **30 days** on that device (refresh session 30
    days; access tokens stay short-lived). Pressing "ออกจากระบบ" still ends it
    at once on that device.
  - An **administrator** can press "ออกจากระบบทุกเครื่อง" for any user (and a
    user for themself). Every existing session of that user is revoked
    immediately; the next refresh on any device fails and shows the login page.
    The action is audited (actor, target user, time; no token values).
  - Changing or resetting a password and deactivating a user also revoke all
    of that user's sessions.
  - The password is never stored by the app; browsers' own password managers
    are unaffected.

## 2026-12-14 — Audited "edit checks" correction for recorded accessory ticks (D47)

- **Facts (Owner, 2026-12-08/14):** a wrong accessory tick (✓/✗ or Cuff count)
  on a recorded dispatch or receipt can today only be fixed by voiding or
  changing the whole entry (D28).
- **Decision (Owner, 2026-12-14):** **D47**, extending D28. A new audited
  correction, "edit checks", replaces the checklist ticks (and Cryo-Cuff
  counts) of one recorded dispatch or receipt. It runs only through the
  dispatch/receipt correction service, with the same permission rules as the
  other D28 corrections, requires a reason, and writes one audit row with the
  before and after ticks. It never changes equipment status, wards, times, HN
  or the transaction lifecycle. Cuff outstanding counts follow the edit; an
  edit that would make issued Cuffs fewer than already returned is refused.
  Like the other D28 corrections it applies only to the latest event (dispatch
  or receipt) of the latest transaction. Staff open it from a job-picker
  window on the Monitor (history) page that lists every device of the job.

## 2026-12-14 — Sign in with a passkey (face or fingerprint) (D48)

- **Facts (Owner, 2026-12-14):** staff use their own phones and always open the
  app at its single `https://…ts.net` address. Typing the password is slow.
- **Decision (Owner, 2026-12-14):** **D48.**
  - Besides the password, a user may sign in with a **passkey** (WebAuthn): the
    phone's own face or fingerprint check unlocks a key that never leaves the
    device. The app never receives or stores any face or fingerprint data, only
    the public key, its credential id, a label and last-used time.
  - **Users register their own passkeys** from Settings
    ("เปิดใช้สแกนหน้า/ลายนิ้วมือบนเครื่องนี้"), and registration first asks for
    the password again (a fresh re-check, not just an active session); several
    devices per user are allowed; a user can list and delete their own
    passkeys. An administrator sees only how many passkeys a user has and
    removes them through "ออกจากระบบทุกเครื่อง"; there is no per-key admin view.
  - **Security rules (server-enforced):** user verification is required
    (`userVerification: "required"`; an assertion without the UV flag is
    rejected, so a presence-only tap never signs in); the RP ID is pinned to
    the configured public hostname and the server checks `origin` and
    `rpIdHash` exactly on registration and sign-in; challenges are single-use
    and expire after 5 minutes; the signature counter is checked to reject
    replays.
  - On any other address (LAN IP, plain http) the passkey button is also
    hidden in the UI and the password still works; the feature is off until
    the public origin is configured.
  - A passkey sign-in starts the same 30-day session as a password (D46) and
    obeys the same deactivation and audit rules. Login lockout is currently off
    by Owner decision, so failed passkey attempts are limited by the same
    request rate limit as password attempts; if lockout is turned on later,
    failed passkey attempts count toward the same counter. Registration,
    deletion and sign-in are audited (no key material).
  - **"ออกจากระบบทุกเครื่อง" (D46), a password reset, and deactivating a user
    also delete all of that user's passkeys.** The user signs in with the
    password and registers again.
  - The password is not removed; it stays the fallback and the only way to
    register the first passkey.

## 2026-12-14 — Expansion: PM/CAL, Repair and Recall modules; N Smart connector (D49–D60)

- **Facts (Owner, 2026-12-14):** the Pool MVP is stable. The Owner runs three
  standalone tools on the CES-BCM host (Python service + Google Apps Script
  web app): NsmartPMCAL (most complete), NsmartRepair, NsmartRecall (has
  problems: ECRI session loss, openFDA lag, matching errors). N Smart can no
  longer be developed; re-entering ~5,000 devices and their attachments into
  N Smart Plus is impractical. Wards report repairs in N Smart; technicians
  accept them there; the team also opens its own repair jobs. Closing jobs in
  N Smart is one-by-one and slow. Planning record: `docs/expansion/`.
- **Decision (Owner, 2026-12-14):**
  - **D49 — Repository.** Extend this repository as a modular system: Pool,
    PM/CAL, Repair, Recall. No separate repository.
  - **D50 — Scope.** PM/calibration, repair and recall workflows are in scope
    as modules. Lifts "no PM/calibration/recall workflow"; ADR-001 is amended.
  - **D51 — System of record.** N Smart stays the system of record for the
    equipment register, repair/PM/CAL work orders and attachments. This
    system reads it on a schedule and shows, tracks and acts on it. Stage 3
    (replacing N Smart) stays out of scope.
  - **D52 — Connector.** This system may read from and write to N Smart only
    through a connector worker: a separate process, never on a web request
    path. The core app never calls N Smart or any outside site. Writes (open
    job, close job, bulk close ≤ 60, attach file) go through an audited
    command queue (`pending → running → done | failed | uncertain |
    cancelled`; `uncertain` never auto-retried) with an administrator switch
    `shadow` (prepare, do not send) / `live`. Supersedes the 2026-10-13
    "never writes to, calls, or depends on N Smart" and Stage 2's "read only".
  - **D53 — Account.** The connector uses one central N Smart account; the
    technician is chosen in the N Smart form; the signed-in user who queued
    the command is recorded in this system's audit. Credentials live only in
    host secrets, never in the repository or logs.
  - **D54 — Attachments.** Attachments stay in N Smart; this system shows
    links only. A file uploaded for "attach to N Smart" is held in temporary
    storage (≤ 15 MB per file) only until the command is done or cancelled,
    then deleted; its name is kept.
  - **D55 — Register.** The equipment register covers every hospital device,
    synced from N Smart and keyed by BCM Code. Demo/loan devices (D14/D27)
    exist in the Pool only and are never matched to N Smart. The identifier
    model (four identifiers) is unchanged.
  - **D56 — States.** The four equipment states are unchanged and apply to
    Pool devices only. Repair/PM/CAL status is separate data. At Pool
    dispatch, a device with an open repair or overdue PM/CAL shows a warning
    only; dispatch is not blocked (consistent with D8).
  - **D57 — Users.** Pool staff, technicians, BME engineers and heads use the
    same accounts. No new role: `administrator` and `equipment_pool_staff`
    may use and edit every module, including queuing live N Smart writes;
    `read_only` stays read-only; the shadow/live switch is
    administrator-only. Ward staff remain non-users.
  - **D58 — Recall worker.** The Recall worker runs on Windows (ECRI through
    an Edge login, openFDA, Microsoft Word) and produces editable `.docx`
    reports. It talks to the core app through the API like the connector.
    Recall is redesigned, not ported.
  - **D59 — Rollout.** Module order PM/CAL → Repair → Recall; each legacy
    tool keeps running until its module replaces it, then its queue writes
    stop so only one writer exists. No fixed deadline. Until the Repair
    module exists, NsmartRepair uploads its battery due-date file to this
    system's API with a scoped key.
  - **D60 — E-Cert deferred.** E-Cert needs outside connections and is not in
    use; not built in the PM/CAL phase.
- **Unchanged:** HN rules (D1, D15, D29, D31) — HN never enters any module or
  the connector; no cleaning state; receipt atomic; first-ward rule (D37);
  Pool flows and the read-only export API.
- **Amends:** `AGENTS.md` (MEMS/PM line), `docs/ARCHITECTURE_GUARDRAILS.md`
  (MEMS bullet), `docs/BUSINESS_RULES.md` (rules at a glance; roles),
  `knowledge/adr/ADR-001-equipment-pool-scope.md`, `docs/ROADMAP.md`
  (Stage 2), `knowledge/PROJECT_MEMORY.md`.
- **Source:** Owner planning discussion, 2026-12-14. **Status:** Approved by
  the Owner; merged as GitHub PR #399.

## 2026-12-15 — N Smart loan status of every Pool device, reported by the keying tool (D61)

- **Facts (Owner, 2026-12-15):** staff want to see, for every Pool device,
  whether N Smart currently shows it as borrowed (and on which slip/ward) or
  returned. The keying tool (NsmartReserve) already reads N Smart's
  equipment-usage page on every reconcile run, but reports only mismatches
  (D42).
- **Decision (Owner, 2026-12-15):** **D61**, extending D42.
  - On each reconcile run the keying tool may also report, through the
    existing `keying_report`-scoped export key, a snapshot of N Smart's loan
    state for every Pool device it read: BCM Code, `borrowed` / `returned`,
    the open slip number and N Smart department name when borrowed, and the
    time it was read. No HN, no patient data.
  - This system only **stores and shows** the latest snapshot per device; it
    never calls N Smart for it and never changes equipment state from it.
    A device not in the latest snapshot shows "ไม่ทราบ" with the last-seen time.
  - Shown on the equipment list / search as an "N Smart" status badge
    (ยืมค้าง · ใบ … · แผนก … / คืนแล้ว), with the read time, and a filter
    "ไม่ตรงกับระบบ" (system state vs N Smart state).
  - Demo/loan devices are excluded, as in D42.
  - **Relation to D42:** the "ไม่ตรงกับระบบ" filter on the equipment list
    is derived locally by comparing each device's state in this system with
    its latest snapshot. It sits beside the D42 mismatch list, which stays the
    keying tool's own report of what it would fix; the two can briefly differ
    between runs, and both show their read time.
  - **Relation to D49–D60:** this data comes from the external keying tool
    because that tool already reads N Smart's equipment-usage page on every
    reconcile run; the D52 connector does not read loan state today. This
    system still never calls N Smart for it. Moving the reading to the
    connector later would need its own Governance entry.
- **Source:** Owner answers in chat, 2026-12-15 (source: keying tool; shown on
  the equipment list/search; updated every reconcile run). **Status:** Approved
  by the Owner; merged as GitHub PR #401; built in #402.

## 2026-12-15 — Each user can customize the Standby LINE text (D62)

- **Facts (Owner, 2026-12-15):** the Standby "Copy text" for LINE is one of two
  fixed templates (D36, Day and Night). Staff want to reorder lines, hide or
  add lines (e.g. Bed Alarms), rename labels and add free text.
- **Decision (Owner, 2026-12-15):** **D62**, amending D36.
  - **Per user, per cut-off (Day / Night):** each user may save their own
    LINE layout, like D43's per-user Standby numbers. A user without a saved
    layout gets the D36 template, which stays the default and the
    "คืนค่าเริ่มต้น" target.
  - **Editable:** line order (↑/↓), show/hide each line, the label of each
    line, free-text lines (including blank lines), and **count lines for any
    device type (category)** in the system, choosing what the line counts:
    available at the Pool, or out at wards (system values; D43 edits apply
    where the line already exists in the Standby table).
  - Ward lines keep the D36 rule (zero/missing prints `-`). The shared D40
    ward selection still applies on top of a user's layout: a ward excluded by
    D40 never prints; a user's show/hide can only hide further.
  - **Device-type count lines** count Pool devices only (demo/loan excluded,
    as on the forms, D43) at the summary's cut-off (08:00 Night / 20:00 Day,
    D16), using the same rules as the D36 lines: "available at the Pool" =
    `available_at_pool`, the same definition as the D36 "พร้อมใช้งาน" line but
    for the chosen type; "out at wards" = open non-voided dispatches of that
    type, with or without HN (not only Standby).
  - **References that change:** lines point to a ward or device type by id.
    A rename shows the new name unless the user set their own label; a
    deactivated or deleted ward/type prints `-` and is flagged in the editor.
  - Only the LINE text changes. The Excel "ข้อความ LINE" sheet (D35) shows the
    exporting user's layout, the same text they would copy; the Excel count
    columns and the Standby page table are unchanged. No HN or patient data can be placed in the text. Saving and
    resetting a layout is audited (user, cut-off, time).
- **Source:** Owner answers in chat, 2026-12-15. **Status:** Approved by the
  Owner; merged as GitHub PR #404; built in #405.

## 2026-12-22 — Sessions renew while in use; an expired session can keep working offline (D63)

- **Facts (Owner, 2026-12-22):** at the start of a shift one phone's session had
  ended and the app went to the login page. The server could not be reached at
  that moment, so nobody could sign in and no entry could be keyed, although
  offline entry exists for a signed-in user.
- **Decision (Owner, 2026-12-22):** **D63**, amending D46.
  - **Renewal:** the 30 days count from the last use, not from the sign-in. Using
    the app renews the session on that device. A device unused for 30 days must
    sign in again. A renewal is not a password login: actions that need a recent
    password (adopting another user's entries) still ask for it.
  - **Expired session:** when a session has only **expired or is missing on the
    device**, the app keeps the user on that device and lets them keep keying
    dispatches and receipts in the existing offline mode, with a clear notice to
    sign in. Nothing is sent and no server data is read until the **same user**
    signs in again; the entries are then sent as that user through the ordinary
    offline sync and its conflict review.
  - **Limit:** this lasts at most **24 hours** after the session ended. Then the
    login page is shown. Queued entries are never deleted by it.
  - **Not included:** a session that was **revoked** (sign-out on every device,
    password change or reset, deactivated user) or ended by "ออกจากระบบ" ends at
    once, as today. A saved HN cannot be revealed while the session is expired.
- **Source:** Owner answers in chat, 2026-12-22 ("ทำ" to both proposals). The
  24-hour limit is the orchestrator's safeguard; the Owner may change it.
  **Status:** Approved by the Owner.

## 2026-12-22 — E-mail alert when the whole system is unreachable (D64)

- **Facts:** alerts inside the app cannot be seen when the host, its network or
  Tailscale is down, and a program on that host cannot report its own outage.
- **Decision (Owner, 2026-12-22):** **D64.** The Owner is alerted by **e-mail**
  from an uptime service **outside** the hospital, on an account the Owner
  holds. It only requests the public readiness address
  (`/api/v1/ready`: no login, no equipment, user or patient data) and checks for
  a normal answer. The app sends no e-mail and stores no address; the address and
  the account are never recorded in this repository.
- **Source:** Owner answer in chat, 2026-12-22. **Status:** Approved by the Owner.

## 2026-12-22 — A receipt needs the returning ward and the sender's name (D65)

- **Facts:** a test of the entry screens saved receipts with no ward and no name
  of the person who handed the equipment back, without any warning. Dispatch
  already requires a ward.
- **Decision (Owner, 2026-12-22):** **D65**, amending D7 and D37 for receipts.
  - The app's receipt forms, online and offline, are saved only when **both** the
    returning ward and the ward contact name (ชื่อผู้ส่งคืน) are filled in.
  - The rule is applied by the forms. The server still accepts a receipt without
    them, so entries already queued on a device, the sheet sync and D28
    corrections of older records keep working. Existing records are unchanged.
  - Changing the ward on an entry form does **not** clear the contact name: a
    ward is usually changed because the wrong one was picked, and the operator
    clears the name when it is wrong.
  - The contact name at dispatch stays optional.
- **Source:** Owner answers in chat, 2026-12-22. **Status:** Approved by the Owner.

## 2026-12-22 — Ward short names on the printed forms (D66)

- **Decision (Owner, 2026-12-22):** **D66.** An administrator may set an optional
  short name per ward (จัดการระบบ → ชื่อย่อหอผู้ป่วยในฟอร์ม).
  - It is printed only on the dispatch/receipt forms (PDF and print), and only
    when the full ward name does not fit the Ward column at full size.
  - Without a short name the full name prints a little smaller (8 pt at least),
    and is cut at the end with "…" only when that is still too long.
  - Excel, screens, LINE text and the export API keep the full name. It is a print
    label, not a ward identifier. Changes are audited.
- **Source:** Owner answers in chat, 2026-12-22. **Status:** Approved by the Owner.

## 2026-12-22 — Automatic restart of a hung Docker Desktop (D67)

- **Facts (2026-12-22):** Docker Desktop on the department host stopped answering at
  about 14:50; the site was unusable from about 14:59 until the Owner restarted Docker at
  about 15:09. Windows had not restarted. The root cause is not confirmed.
- **Decision (Owner, 2026-12-22):** **D67.** The host agent may restart Docker Desktop by
  itself when Docker is silent **and** the site does not answer for 5 minutes, at most
  twice in 24 hours, and never while an install, update, backup or stop is running.
  - It is off until an administrator runs `install-docker-restart.ps1 -Install` on the host.
  - A Docker that was closed, or is starting, is left alone. No volume, image, `.env` or
    backup is touched. Each restart is logged and shown to administrators in the app.
  - It shortens an outage; it does not cure the cause.
  - **Amended the same day (Owner):** 10 minutes instead of 5. At 15:40 Docker was silent
    for about 5 minutes and came back by itself; a restart then would have lengthened it.
- **Source:** Owner answers in chat, 2026-12-22. **Status:** Approved by the Owner.
