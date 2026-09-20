# Progress Log

Read this first in every new session. It says what is done, what is not, and exactly where to continue.

> **Language rule (set by the owner on 2026-09-19): every HTML training page is written in Arabic (`<html lang="ar" dir="rtl">`).** The trainees are Arabic speakers. UI labels are quoted verbatim; Latin codes, identifiers and ISO dates are wrapped in `<code>` or `<bdi class="n">` so they render left-to-right inside Arabic text. The agent-facing Markdown files (this file, INDEX, SYSTEM_MAP, GLOSSARY, OPEN_QUESTIONS, NOTES, CHANGELOG) stay in English.

---

## Session 1 — 2026-09-19 — Discovery + Phase 1

### Completed in this session

- Broad inspection of the repository (docs/requirements.md, docs/PRD.md §6 via docs/screens.md, docs/phases/STATUS.md, the 82-screen navigation registry `app/src/nav/screens.ts`, the seed data, the authorisation matrix, phase gate walks).
- Business lifecycle derived and recorded in `SYSTEM_MAP.md` (19 stages; built vs not built; dependency table; roles).
- Documentation workspace created: `README.html`, `INDEX.md`, `PROGRESS.md`, `SYSTEM_MAP.md`, `GLOSSARY.md`, `OPEN_QUESTIONS.md`, `CHANGELOG.md`, `assets/guide.css`, `assets/guide.js`, `phases/phase-01/`.
- **Phase 1 fully researched and documented** (10 lessons + index + NOTES.md): orientation (business, lifecycle, six rules, build status), login and shell, roles/scope/field visibility and user accounts (A-13, A-18 overview), clients and commercial contracts (A-1), sites and departments (A-2), job titles/grades/default rates (A-5), reference lists (A-6), work packages and price lists (A-3, A-4), holiday calendar and per-client recognition (A-8), and the consolidated onboarding checklist with hand-offs and morning checks.
- All UI labels quoted from page source; the highest-impact claims spot-checked against controllers, schemas and gate specs by the orchestrator (list in `phases/phase-01/NOTES.md`).
- All 12 HTML pages rewritten in Arabic (RTL) after the owner's instruction; stylesheet and navigation script adapted (logical properties, «السابق» on the right, TOC heading «في هذه الصفحة»); ISO dates isolated LTR; render-checked headlessly.
- Running fictional example established and used throughout: client CL-08 Al-Nour Chemical Industries, contract CNT-2026-052, site NUR, departments NUR-OPS/NUR-MNT/NUR-CLN, title JT-16, user U-181 Sara Ahmad, representative Khalid Mansour.

### Partially covered

- A-18 external users and delegations: lifecycle and labels documented as an overview inside Lesson 3; a full lesson (delegation creation, ending early, the client account-admin role, what the representative sees) belongs with the approval-workflow phase.
- A-11 site profiles: business meaning of the four shipped profiles given in Lesson 5's concepts; the screen itself (clone/apply, both currently non-functional in the UI) deferred to the rules-engine phase.
- N-1 notification centre: bell behaviour and the notification kinds relevant to Phase 1 are in Lesson 2/10; the full list of 14 kinds is in the R4 reader's findings (summarised in SYSTEM_MAP) and should be documented with the workflow phase.
- Screenshots: none generated; every lesson carries `[SCREENSHOT: …]` placeholders. A browser walk is feasible in ~10 minutes (see the project memory note on browser-walk mechanics) and would also upgrade Phase 1 from Documented to Verified.

### Not yet covered

Phases 2–11 in `INDEX.md`: employees & contracts (E-1…E-8, E-10), rosters (A-8's roster side, R-1…R-11), attendance (A-15, A-17, A-20, T-1…T-14), review queues and adjustments, approval chains and portals (A-14, A-19, C-1, C-2, S-1, N-1), payroll (A-7, P-1…P-13), close/reopen, shutdown cycles, the rules engine (A-9…A-12, A-16). Billing (B-1…B-6) and reporting (RP-1…RP-4, E-9) are not built in the system and must not be documented as usable.

### Recommended next phase

**Phase 2 — People: from a signed hire to a worker who can be rostered.** Scope: E-1 employee list (F3 search), E-2 employee file (identity, national ID, nationality, hire date, disbursement data, insurance wage, fingerprint-exempt flag, tags, documents), E-3 contract linking (concurrent contracts, effective ranges, pay/billing rates, attendance type, OT eligibility, overlap warnings), E-4 ID/badge mapping (badge × device/site → job number; unresolved badges) — which needs A-15 devices as a prerequisite, so include a short "register a device" section, E-5 duplicate merge (never name-only; reason), E-6 financial account (read-only view at this stage), E-7 field onboarding (tablet: document photos → temporary file → OCR → approval), E-8 bulk mobilisation (كشف المباشرات). Continue the Al-Nour example: hire "Mahmoud Saleh" as a chemical unit operator grade C at NUR-OPS from 2026-10-05, map his badge on the NUR device, then mobilise a 12-person cleaning crew via E-8 for NUR-CLN. Readers to dispatch: (1) E-1/E-2/E-6 + identity contracts + seed persons, (2) E-3 + attendance-type semantics + overlap rules, (3) E-4/E-5 + A-15 + ID-resolution chain (FR-EMP-15), (4) E-7/E-8 + onboarding contracts + the p1 gate walk. Verify: person status chain draft → probation → active → suspended → archived; contract statuses active/ended/suspended; what E-2 fields are masked per role.

### Do not repeat

- Do not re-read A-1, A-2, A-3, A-4, A-5, A-6, A-8, A-13, Login/Home/shell, or `api/test/authz/matrix.ts` for their labels and rules — Phase 1 and NOTES.md already hold them with pointers. Re-open only to answer a specific new question.
- Do not re-derive the lifecycle or the built/not-built boundary — `SYSTEM_MAP.md`.
- Do not re-investigate the remaining UI gaps (Q-03…Q-05; Q-01 first-contract creation was resolved on 2026-09-19 by «إنشاء عقد» on A-1 and is now taught in lesson 04; Q-02 site creation was resolved on 2026-09-20 by «موقع جديد» on A-2 and is now taught in lesson 05 — site *editing* is the only part of Q-02 still open) unless the codebase has changed (check `git log -- app/src/pages/admin/A01Clients.tsx A02Sites.tsx A03WorkPackages.tsx A04PriceLists.tsx A13Users.tsx`).

### Important discoveries (cross-workflow rules)

1. Nothing is deleted anywhere: archive (clients, users, lookups, titles, holidays) or close (departments). Every historical reference keeps resolving.
2. Dated entities are succeeded, not edited: started commercial contracts, active price lists, default title rates, closed departments. All ranges are half-open [from, to).
3. Every sensitive action requires a reason of ≥ 3 characters and is written to the audit trail (department close, user deactivate, role/scope grant, field-visibility change, representative offboarding, delegation end).
4. Permissions: the sidebar hides what you may not open, but the server is the boundary; a denied screen shows «مقفل». Data scope fails closed. Field visibility: stricter role wins; hidden fields are absent, masked ones show •••.
5. Only super_admin grants roles/scopes/field visibility; only super_admin and project_manager activate rule sets; HR and payroll_accountant author rules but cannot activate them.
6. Commercial-contract expiry (or an edit that makes the contract no longer live) suspends the client's representatives in the same transaction.
7. Price lists: no bulk change without a preview; an active list refuses even a preview; removed cells are billing gaps, not zeros; comparisons are exact-decimal.
8. Money is stored as exact decimal strings; never rounded in the UI.
9. Payroll never waits for client approval (only the invoice does); rejection steps a record back exactly one station with a reason; period close is propose → approve by a different actor (segregation survives delegation).
10. In-system notifications are the only channel; the status-bar bell is live, the top-bar bell badge is static.

### Uncertainties

See `OPEN_QUESTIONS.md` Q-02 … Q-14 (Q-01, first-contract creation, is resolved: A-1 offers «إنشاء عقد» when the chain is empty; Q-02, site creation, is resolved 2026-09-20: A-2 offers «موقع جديد», site editing remains off-screen; Q-14, per-site timezone, is resolved 2026-09-20: one business timezone, Asia/Amman, all sites are in Jordan). The three most consequential for training: work-package creation (Q-03), price-list creation/activation (Q-04), invitation delivery/acceptance (Q-05). Until answered, the lessons instruct trainees to hand these steps to the system team.

---
