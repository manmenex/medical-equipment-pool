# Bug Lessons (fix and prevention log)

Purpose: a durable record of bugs and near-misses already met in this
project, what fixed them, and the check that prevents a repeat. Read the
section for the area you touch before designing, implementing or reviewing.
Add an entry in the same PR that fixes a new bug (process change rides in
the PR it serves). Facts only; no hospital or patient data, no secrets.

Format per entry: **Symptom** → **Cause** → **Fix** (PR) → **Prevent**.

## Backend: time and data

1. **500 on export / reports with `+07:00` timestamps**
   - Cause: `UTCDateTime` rejects aware datetimes that are not UTC.
   - Fix: normalise with `.astimezone(timezone.utc)` before storing or comparing (#312, #314).
   - Prevent: every new aware-datetime input is normalised to UTC at the schema or service boundary. Add a test with a `+07:00` value and a Postgres test where behaviour differs from SQLite.

2. **Receipt exported with the dispatch ward, not the ward chosen at return (MAJOR)**
   - Cause: there was no receipt-ward field, so export fell back to the dispatch ward.
   - Fix: D37 added `receipt_ward_id` on every receipt path (#335, #337).
   - Prevent: a new attribute on a receipt must be carried through single, batch, offline replay, sync-review, change-device, switch-action and undo. The reviewer caught the change-device path dropping it, so grep for every `return_equipment(` caller.

3. **D33 ward-correction event order on closed transactions**
   - Cause: the receipt was not re-emitted after the compensating dispatch.
   - Fix: always re-emit the receipt (#308/#309).
   - Prevent: for export-event changes, write a test of the full event sequence a consumer sees.

4. **Report showed soft-deleted equipment**
   - Cause: `Equipment` has `deleted_at` (via `SoftDeleteMixin`), and a new query forgot it. An agent wrongly assumed the column did not exist.
   - Fix: add `Equipment.deleted_at.is_(None)` (#348, #353).
   - Prevent: every new equipment query filters `deleted_at`. Check the model rather than assume.

5. **Defective history showed duplicate and phantom episodes**
   - Cause: status-history rows were matched to receipts by a 5-minute time window. Back-dated offline or legacy receipts and undone receipts broke the matching.
   - Fix: derive episodes from source records. Receipt episodes come only from CLOSED non-voided receipts; history rows the receipt service writes ("Returned as …") never start an episode (#357).
   - Prevent: never correlate records by wall-clock proximity. Use foreign keys or the record that is the source of truth. Test with back-dated, undone and repeated cases.

6. **A Day/Night setting was shared by both shifts**
   - Cause: one global `app_settings` key.
   - Fix: per-shift keys, plus migration 0048 copying the old value into both (#345, #346).
   - Prevent: ask whether a setting is per-shift or per-date before storing it globally.

- **Night forms printed the wrong night (2026-12-08)**
  - Symptom: Reports page, date 7 Dec, "สรุปกะกลางคืน" printed the night of 6→7 Dec (forms dated 06 and 07).
  - Cause: two meanings of "date D". The daily report (PR30) defines D as Night(D-1 20:00) + Day(D), while the page default date, PR16 `business_date`, Standby and staff all mean "the Night of D starts 20:00 on D". The forms endpoint used the report's Night instance directly.
  - Fix (D44): the forms PDF builds report D+1 for the Night part, so Night of D = 20:00 D → 08:00 D+1; "ทั้งสองกะ" = Day D then that Night. Regression test `test_night_forms_for_date_d_are_the_night_starting_on_d`.
  - Prevent: any date+shift selector must state which 12 hours it means and be tested with events just before and after 20:00 on D-1 and D. Never reuse a "report date" window for a "shift date" selector.

- **A new model was missing from `create_all` (2026-12-14, #394)**
  - Symptom: the Playwright drills' backend failed with `no such table: user_passkeys`.
  - Cause: `app/db/base.py` imports every model module explicitly, and the new `user_passkey` module was not added. pytest passed because the tests imported the model themselves.
  - Fix: add the module to the `base.py` import list.
  - Prevent: every new model file must be added to `app/db/base.py` in the same PR.
  - Also: new tables must not add FKs unless the FK-count test is updated deliberately (policy since 0050); use a plain UUID column.

## Backend: tests and CI

7. **CI failed after a rule change**
   - Cause: old tests encoded the previous rule (for example "receipt rejects `ward_id`", or Monitor `ALLOWED_KEYS`).
   - Fix: rewrite those tests to the new rule (#337).
   - Prevent: when a governance decision changes behaviour, grep tests for the old behaviour before pushing. Run the full non-Postgres suite, not just new files.

8. **Flaky HN test (open)**
   - Cause: `test_pr29_hn.py::test_batch_dispatch_items_carry_hn_per_equipment` asserts the HN fragment `9988` is not in the response, and a random UUID sometimes contains `9988`.
   - Workaround: re-run the failed job.
   - Prevent: assert on the full HN string or on parsed fields, never on short digit fragments. Fix pending.

9. **Two Alembic heads from parallel PRs**
   - Cause: two PRs each added a migration after the same parent (0049 and 0050).
   - Fix: after the first merges, set the second's `down_revision` to it (#353).
   - Prevent: the orchestrator assigns migration numbers up front. The second PR rebases before its final review.

10. **Docs PR CI never ran**
    - Cause: `mergeable_state = dirty` (a conflict in `DECISION_LOG.md` / `PROJECT_MEMORY.md` after another decision merged), so no checks were created.
    - Fix: merge the base, keep entries in D-number order (#351).
    - Prevent: if check-runs stay empty, look at `mergeable_state` first.

11. **`git diff --check` failure**
    - Cause: a blank line at the end of a file (#351).
    - Prevent: run `git diff --check` before pushing.

12. **Unneeded migration**
    - Cause: a per-user font preference was given a migration.
    - Fix: removed (#307).
    - Prevent: check whether existing storage already fits before adding schema (D39 and D41 reused existing columns and endpoints).

12a. **Monitor receipt tab slow on a wide date range; "total" recounted on every page**
   - Cause: `borrow_transactions.returned_at` had no index (only `borrowed_at` did), so a 30-day receipt window scanned and sorted the table (~2.3 s on 60k rows). The count also repeated the full joined query on every "load more", the other tab's badge loaded 100-row-style data, and keying badges were fetched for every loaded row although they only show in expanded rows.
   - Fix: migration 0051 (index on `returned_at`), count only on the first page and only with the joins its filters need, `count_only` for the other tab's badge, cursor compare as a row value, keying lookup only for expanded submissions, keep previous data while refetching, no polling in a hidden tab.
   - Prevent: any list that filters or orders on a column needs that column indexed; check with a 50k+ row Postgres dataset, not SQLite. `backend/tests/test_perf_monitor.py` pins the query count independent of row count.

## Frontend

13. **Error box or overlay covered the confirm button**
    - Fix: rule in `docs/UI_RULES.md` and guard test `frontend/src/test/noCoveringOverlays.test.ts` (#318). All modals go through `ModalBackdrop` (#324, #344).
    - Prevent: no hand-written `fixed inset-0`; the guard test fails on it. Tap targets are at least 44px (`min-h-11`).

14. **Nested modals unlocked page scroll**
    - Fix: ref-counted scroll lock in `ModalBackdrop` (#324).

15. **Frontend test hit the network**
    - Cause: `KeyingBadge` fetched in a page test.
    - Fix: mock `@/services/keyingStatus` (#314).
    - Prevent: mock every service a new component calls.

16. **Force update left the app blank when offline**
    - Cause: the force update cleared the service worker and cache without checking that the server was reachable. The first reachability check fetched `/index.html`, which the precache answers even offline.
    - Fix: check `/api/v1/health` before anything is unregistered or deleted (#321).
    - Prevent: a reachability check uses a URL the service worker never serves (an `/api/` route) and runs before any destructive step. Test the update paths both online and offline.

17. **"แก้ Ward" on the Return-page undo bar changed the dispatch ward**
    - Cause: one shared undo bar with no context.
    - Fix: a `kind: "dispatch" | "receipt"` prop, later made required (#338, #344).
    - Prevent: shared action components take an explicit, required context prop instead of a default.

18. **Receipt-cancelled keying warning vanished**
    - Cause: a regroup moved the receipt badge inside a block shown only for closed transactions.
    - Fix: render it whenever it exists (#356).
    - Prevent: when moving UI, list the states each element appears in (open, closed, voided, undone) and keep all of them.

19. **Swipe-back went back twice in a normal browser tab**
    - Cause: the browser already uses the left-edge swipe for back.
    - Fix: enable only in the installed PWA (`display-mode: standalone`) (#358).

20. **Printed checklist footer overlapped the table**
    - Fix: reserve footer space (`CHECK_FOOTER_RESERVE`) (#325).

21. **One equipment type was split into three**
    - Cause: "ALARMS, OCCUPANCY, BED" contains commas and was split on them.
    - Fix: treat it as one name (#327/#328).
    - Prevent: never split type names on commas.

22. **iOS date inputs not tappable or overflowing**
    - Fix: CSS in `index.css` (#332), moved into `@layer base` (#344).

- **`replaceAll` broke the frontend build (2026-12-14, #378)**
  - Cause: the frontend `lib` target is older than ES2021, and the local `tsc` check was skipped because of unrelated missing-module noise (`pngjs`, `zxing-wasm`).
  - Fix: use `split().join()`.
  - Prevent: run `npx tsc --noEmit -p .` and filter only the known `barcodeCore` lines, never skip it. `safe-merge.sh` blocked the merge as designed.

- **The scanner accepted the wrong device (2026-12-14)**
  - Symptom: a sticker reading BCM03206 was accepted as BCM03203, which was out at Ward 7A. A rescan gave 3206.
  - Cause: the camera loop accepted the first decode from a single frame, including the preprocessed (min/max-filtered) fallback pass and 1D formats, which can misdecode.
  - Fix: a code is emitted only when two consecutive decoded frames agree (`acceptConfirmed` in `QRScanner.tsx`).
  - Prevent: never act on one sensor frame for an identifier. Require agreement or a checksum.

## Deployment / operations

23. **Red "database" light in the morning**
    - Cause: an update ran around 08:00 and stopped the app; Postgres itself was clean.
    - Advice: run updates outside shift change. Disable Docker Resource Saver, start Docker at login, set Windows sleep to Never.

24. **A failing optional backup must not block the main backup**
    - Fix: the nsmart volume backup runs after retention in try/catch (warn only); no fixed container `--name` (#343).
    - Prevent: optional add-ons are never a single point of failure for the DB backup, Drive upload or update gate.

25. **Update log showed the wrong version / env var lingered**
    - Fix: real SHA in the log (#319); `MEP_APP_VERSION` cleared in `finally` (#343).

26a. **Prebuilt update aborted by a from-scratch legacy-sync image build**
    - Cause: legacy-sheet-sync had its own `build:` of the backend context. After pulling the prebuilt backend image there was no layer cache, so `compose build legacy-sheet-sync` rebuilt everything (~7 min), failed, and aborted the update (app still on the old version).
    - Fix: the service reuses `mep-local-staging-backend:local` with `pull_policy: never` and no `build`; Invoke-MepBuildImages never builds it.
    - Prevent: services sharing a build context share one image name; never add a second build for the same source.

- **The in-app update failed with exit code 1 on its first use (2026-12-08)**
  - Cause: the host agent ran `update-online.ps1 -Force` under `-NonInteractive`. `-Force` does not skip the "Proceed?" confirmation; only `-Yes` does. The prompt failed, so the run exited 1. The log stopped early because `2>&1` does not capture `Write-Host`.
  - Fix: the agent passes `-Force -Yes` and redirects all streams (`*>&1`), and a test pins that call.
  - Prevent: any script started by a scheduler must be run once, end to end, non-interactively before it ships. A unit test of the pure functions is not enough.

## Process

26. **Unrelated changes leaked into a PR**
    - Cause: agents shared one checkout.
    - Fix: every implementer runs with worktree isolation.

27. **Auto-merge re-added removed lines**
    - Cause: a manual conflict resolution (#330 re-added Bed Alarms lines).
    - Prevent: after resolving conflicts, diff the result against the intended file.

28. **Rate limits stopped agents mid-task**
    - Fix: resume the same agent with SendMessage after the reset; work in its worktree is kept.

## External keying tool (NsmartReserve, kept outside this repo)

29. **Sheet rows deleted by their owner broke the tool**
    - Fix: Google Sheet removed entirely; the MEP export API is the only source (3.0.0).

30. **Re-keying jobs that staff had already keyed by hand**
    - Fix: `assume_keyed_before` is applied by the planner before planning (not only reported), plus a `reserve_hn.php` precheck before creating a slip (3.0.0).

31. **"ไม่พบตาราง Equipment usage" — every job stuck in RETRY**
    - Causes, in order found:
      1. A year page with no open loans renders no table.
      2. A URL without the year shows only the search form.
      3. The page needs the full browser parameter list.
      4. The page is very long and the HTML parser truncates it before the result table.
    - Fix: per-year fetch, browser-identical URL first, pagination, and a raw-HTML `RowAsset` row reader as fallback that skips the HN and patient columns (3.0.1–3.1.3).
    - Prevent: compare against the page source the browser receives, not a guessed URL. Log page size and row counts, never row data.

- **Ward chips vanished after a non-numbered ward (2026-12-21).** `suggest_wards` used "frequent" only when no ward was used yet this shift, so a latest ward like "Wellness Center" with no transitions and no number returned nothing. Lesson: every ranked list that has fallbacks must fill leftover slots from the next tier, and needs a test for the case where the top tier is empty.

- **Login page hid a connection failure and could stay on an old version (2026-12-22).** The login shell comes from the PWA cache, so it appeared while the server was unreachable and showed a message that read like a wrong password. Auto-update ran only inside `AppShell`, after sign-in. Lesson: say "cannot reach the server" separately from an authentication verdict, and mount app-wide behaviour (updates) on pages outside the shell too.

- **A stalled connection never became "offline" (2026-12-22).** The API client had no time limit, so a hung request spun forever and the offline mode, which starts only on a failed request, never started. Signing out without a connection also locked the user out. Lesson: every network call needs a time limit, and an action that needs the server to undo must warn when the server is unreachable.

- **A save with a lost answer could not be repeated safely (2026-12-22).** Online batch saves had no identity, so confirming again after a timeout gave a conflict, or with an acknowledged warning re-dispatched the device over its own first save. Lesson: every write a person may repeat needs a client-made id that stays the same across retries, online and queued.

- **A leak test failed by chance (2026-12-22).** The "no HN in clear" test searched for four digits, which a random UUID can contain. Lesson: when searching stored data for a secret, search for text that random ids and timestamps cannot contain; and read the match before re-running a failed leak test.

- **An expired session locked staff out while the server was unreachable (2026-12-22).** Every refused refresh was treated alike and led to the login page, which needs the server. Lesson: tell "ran out" from "revoked" in the answer, keep the first able to work offline, and renew a session while it is in use instead of letting it end mid-shift.

- **A renewed token in one tab failed a save in another (found in review, 2026-12-22, #423).** A tab whose access token changed while its own refresh was under way treated the change as "another session" and refused the request, although another tab had only renewed the same user's session. Fix: same signed-in user → go on with the current token; signed out or another user → refuse. Lesson: compare who the session belongs to, not the token text, and test two tabs refreshing at once with both a successful and a refused own answer.

- **An open form could continue under the next user (found in review, 2026-12-22, #423).** A tab that slept through a sign-out woke up with another user's stored session, and the form left open (items, typed HN) would have been saved under that user. Fix: the page reloads when the stored user changes to a different one. Follow-up: the user is also read from the stored token, which is saved before the profile, and a token of another user over a live session clears the previous profile first. A profile answer that arrives after a sign-out or user change is dropped (#424). Lesson: a user change must discard all in-memory state, not only cached server data.

- **Session handling must survive a Redis fault and concurrent requests (found in review, 2026-12-22, #423).** A short Redis failure during renewal, or a refresh answer arriving after sign-out or a new sign-in, could end or overwrite a valid session. Lesson: for every session change, test the store being unavailable and each pair of refresh, sign-out and sign-in overlapping.

- **"Received, but the app says it is still out" after losing the network (2026-12-22).** The offline copy was refreshed only every 15 minutes and never by the device's own saves, so a device received (or dispatched) online and then keyed offline showed its earlier state. Fix: an accepted dispatch/receipt is written to the offline copy at once, followed by a refresh; also refresh every 5 minutes and when the page is shown again. Lesson: every save path, online or synced, must update every local copy of the same state; test "save, then lose the network at once".

- **"Already received" although the device is out (2026-12-22).** The receipt screen used a list of open transactions up to 30 seconds old, so after a receipt and a new dispatch on another phone it submitted the old transaction, and every retry failed the same way. A device once shown as "อยู่ในคลัง" could not be scanned again either. Fix: each scan reads the device's present open transaction; a refused receipt is looked up again and either removed with an explanation or confirmed anew. Lesson: never address a write by an id from a cached list without checking it is still current, and after a conflict show the present state, not the same failing entry.

- **Undo/void of a receipt racing a new dispatch answered 500 (2026-12-22).** The one-open-transaction index refused the reopen, which nothing translated. No data was wrong. Fix: 409 `CORRECTION_STATE_CHANGED`. Lesson: every UPDATE that can hit a partial unique index needs its conflict answer; a random concurrent test against PostgreSQL finds these.

- **Scanned receipts lost without a word (2026-12-22, found by a tester who did not know the system).** Leaving the receipt page through the menu before confirming dropped the scanned list silently, and one missing "เสีย" reason stopped the whole batch with a message out of view; the user believed the devices were received. Fix: a question before a link leaves unconfirmed devices, and the reason for not saving directly above the confirm button. Lesson: when nothing was saved, say so next to the button that was pressed; let someone who has never seen the screens test them.

- **A device scanned while the previous save was running vanished (2026-12-22, found in review).** The answer replaced the whole list with one built when confirm was pressed. Fix: it replaces only the items that were submitted. Lesson: after an await, update a list from its present value, never from a copy taken before.

- **A refused request could be repeated under the next user (found by a randomized session test, 2026-12-27; older than the session changes).** When user 1's request got a late 401 after user 2 had signed in on the same device, the app renewed user 2's session and sent user 1's save again under user 2. A wrong password on the sign-in page also triggered a renewal, which could bring back the previous user's session. Fix: a session is renewed, and a request repeated, only while the device still has the user the request was sent with. A wrong password while signed in was also sent twice, so the account locked after half the allowed attempts; that answer no longer triggers a renewal. Lesson: a retry belongs to the identity it was first sent with; test random orders of sign-in, sign-out and late answers.

- **A change made to a device while it was being saved was lost without a word (found 2026-12-27; older than #428).** After confirm, the panel still accepted "เสีย", an HN or a removal, but the save had already left with the old values, and the device then disappeared as saved. Fix: the panel of a device that is being saved, and the note, are locked until the answer; devices scanned later stay editable. Lesson: anything on screen that a running save already contains must not look editable.

- **"Check the internet" shown for every failed sign-in request (2026-12-22).** A PC loaded the newest page from the server but could not sign in; the message was the same for a server fault, a timeout, a blocked request and no network, so the cause had to be guessed. Fix: separate texts with a short code (NETWORK, TIMEOUT, HTML-…, 5xx). The cause of that day's failure was not confirmed. Lesson: an error message names what is known and carries a code that can be read out over the phone.

- **The host watch reported "Docker down" while the containers kept running (2026-12-22).** `docker info` gave no answer within 20 s on a busy host, and every failure was logged as `down` with all containers `missing`; a container running since before showed that Docker had not stopped. Fix: `noanswer` for silence, `down` only for a refusal, `unknown` for containers that could not be asked about. Lesson: a monitor must say "no answer" when that is all it knows; check a container's start time before believing an outage.

- **The deployment lock does not reach across Windows sessions (noticed 2026-12-22, open).** `MEP-LocalStaging-Deployment-Mutation` has no `Global\` prefix, so a scheduled job in the background session and a script on the signed-in desktop do not exclude each other. The Docker restart (D67) therefore looks at it from both sides. Lesson: a named mutex shared between a scheduled task and a desktop script needs the `Global\` prefix, tested with elevated and ordinary accounts.
- **Docker outage of 2026-12-22, 14:57 to 15:10 (probable cause: the disk).** The logs show normal light traffic until 14:57:18, then nothing from any container. PostgreSQL, Redis and the sheet sync started again at 15:02:43 and PostgreSQL recovered from an unclean stop; everything was then stopped in order at 15:08:46 and started at 15:09:47. Resource Saver was already off and there is no `.wslconfig`; the app used about 400 MB of 3.7 GB, measured after the restart. Lesson: compare the last line of every container's log and look for "not properly shut down" to tell a frozen engine from a stopped app.
  - Both later starts were the Owner's restarts. The first had worked: the host watch saw every container healthy at 15:03:56.
  - Later that afternoon the host's only disk, a hard disk, measured 0% idle with 15 to 19 waiting requests at 3 MB/s, about two thirds of it memory paging (7.8 GB RAM, 1.2 GB free). Docker was silent from 15:40 to 15:45, a phone got TIMEOUT, and no sign-in request reached nginx. Not measured during the 14:57 freeze itself. Remedy: SSD first, then 16 GB RAM.
  - Lesson: when Docker is silent, measure disk idle time, queue and paging before suspecting the app; a restart threshold must be longer than the stalls that end by themselves.
- **A task registered from an elevated window may not be startable by the ordinary agent (review of D67).** `install-docker-restart.ps1` refuses an elevated window, sets priority 5 (tasks default to below normal and Docker Desktop would inherit it), and the agent logs the real error. Lesson: after installing an on-demand task, start it once from the account that will use it.
- **Downloading new versions ahead of time slowed the host during working hours (2026-12-22).** The agent pulled every merged version at once onto the host's only hard disk. Docker went silent at 13:23 and 15:40, about 7 and 6 minutes after new images were published at 13:16 and 15:34; the silences at 14:31, 14:50, 14:57 and 16:29 have no such match, so this is one likely cause and not the only one. Fix: download ahead only from 00:00 to 02:59; an update pressed by day downloads by itself before the site is stopped. Lesson: background work on a slow host belongs at night, and several merges a day should be released as one version.
  - Follow-up 2026-12-24: silences continued with night-only downloads, so this was not the main cause.
- **Docker silences on the department host (open, measured with the improvement cycle).** On 2026-12-23 the disk was 0% idle from 16:13:59 to 16:16:19 while no program read or wrote much and Windows paged 700 to 2,500 pages a second: memory is short, and the hard disk cannot keep up. The host watch never logged that the site did not answer.
  - Baseline 2026-12-24: 28 silences, 175 minutes, longest 64 minutes (17:29 to 18:33). From 09:00 to 19:00: 21 silences, 152 minutes.
  - Change 1, 2026-12-25 about 09:00: Claude Desktop uninstalled from the host. It used about 913 MB and was running again from 03:10 after it had been closed. Result: 09:00 to 19:00 fell to 13 silences and 77 minutes (longest 21), but the whole day was unchanged (26 silences, 174 minutes; 52 minutes after 19:00 against 9). Criterion not met; keep it uninstalled.
  - Stop criterion (proposed): at most 5 silences a day, none longer than 5 minutes.
  - Finding: over both days 23 of 54 silences began 1 to 2 minutes after a quarter hour (about 7 expected by chance), so something runs every 15 minutes. The hourly backup at :15 explains only part. The job is not identified yet.
  - Lesson: a first comparison was worthless because the program thought to be closed was running; verify the change before measuring, and count minutes, not only cases.

- **A repeated receipt void could void the dispatch below it (found in review, 2026-12-27; possible since D28).** A receipt and its dispatch share one transaction id, and the server chose the event from the current state. If the answer to the first void was lost, pressing again voided the dispatch. Fix: the app says which event it means (`event`) and the server refuses any other (409); the edit window also waits for a fresh list before a retry. Lesson: a correction must name what the operator saw, not only the id.
