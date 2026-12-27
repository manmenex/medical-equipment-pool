# UI Rules

**Purpose:** Standing Owner rules for the web client's layout.
**Authority:** Owner decisions in chat; enforced by tests where noted.
**Update trigger:** The Owner adds or changes a UI rule.
**Maintainer:** Repository Owner

1. **Nothing may cover a button** (Owner, 2026-12-02). Toasts, banners, undo
   bars and other notices sit in the page flow, never floating over content.
   `position: fixed` is allowed only for a full-screen modal backdrop
   (`fixed inset-0`, which blocks the page on purpose until closed) and the
   phone bottom menu (the main area reserves `pb-20` for it). Every modal renders
   that backdrop through the shared `ModalBackdrop` component (body portal,
   `z-[60]`, ref-counted scroll lock); a hand-rolled `fixed inset-0` elsewhere
   fails the test. Enforced by `frontend/src/test/noCoveringOverlays.test.ts`.
2. **Buttons do not stretch** (Owner, 2026-11-30, PR #305). Buttons size to
   their label (`self-start` / no `w-full` in forms) unless they are the only
   control in a full-width action row.
