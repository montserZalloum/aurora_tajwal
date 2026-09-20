# Changelog

## 2026-09-20 — A-2: «موقع جديد» on screen

- Lesson 05 (sites and departments) rewritten around the new on-screen site-creation flow: roles callout split (site creation → project_manager/super_admin only; departments → site_manager/project_manager/super_admin), the old "site creation needs the system team" warning replaced with the honest remaining limitation (site *editing* still off-screen), a new «خطوة بخطوة: إنشاء موقع» section added before the department walk-through, and the common-errors / exceptions tables updated with the new refusals (duplicate code, missing permission, single coordinate, invalid code characters).
- `OPEN_QUESTIONS.md` Q-02 marked Resolved (site creation is built; site editing is what remains); two new questions opened: Q-13 (`site.profile_id` semantics on create) and Q-14 (per-site timezone) — Q-14 closed the same day by the owner: all sites operate inside Jordan, one business timezone `Asia/Amman`, no per-site timezone.
- Cross-references updated for consistency: lesson 10's checklist (site creation is now an on-screen step, not a system-team hand-off; "four hand-offs" → "three"), phase-01 `index.html`'s lesson-5/lesson-10 blurbs, `INDEX.md` (site creation row + new site-edit row), `PROGRESS.md` (Q-02 resolved, consequential-questions list).
- Lesson 04's «next» callout checked — it does not claim the site is created by the system team, so it was left unchanged.

## 2026-09-19 — Phase 1: Getting started and onboarding a client commercially

- Created the documentation workspace (`docs/operations-guide/`) with shared assets (`assets/guide.css`, `assets/guide.js`) and the persistent files `README.html`, `INDEX.md`, `PROGRESS.md`, `SYSTEM_MAP.md`, `GLOSSARY.md`, `OPEN_QUESTIONS.md`, `CHANGELOG.md`.
- Derived the business lifecycle (19 stages, built vs not built) and the recommended 11-phase training order.
- Wrote Phase 1: 10 lessons + phase index + NOTES.md covering the login and shell, roles/scope/field visibility and user accounts, clients and commercial contracts, sites and departments, job titles/grades/default rates, reference lists, work packages and price lists, the holiday calendar, and the end-to-end onboarding checklist.
- Recorded 12 open questions (five of them UI gaps that require system-team hand-offs) and 16 defects/inconsistencies noticed (not fixed).
- Glossary: 70+ terms.
- Same day, later: all HTML pages converted to Arabic (RTL) per the owner's instruction; CSS/JS adapted for RTL; ISO dates isolated as LTR runs. Markdown tracking files remain in English.
