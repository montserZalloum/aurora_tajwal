# Progress Log

Read this first in every new session. It says what is done, what is not, and exactly where to continue. **The latest session block is at the bottom (Session 2, 2026-09-20 — Phase 2 done; resume with its «Recommended next phase»).** Earlier blocks are history; where they conflict, the later block wins.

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

---

## Session 2 — 2026-09-20 — Phase 2: People

### Completed in this session

- **Phase 1 brought back in line with the product** after commit `205082a` (same day): price-list creation/activation and the invitation link are now on screen and taught (lessons 03, 08, 10, phase-01 index); the stale "copy the site identifier from A-2's drawer" hint removed. Q-04, Q-05 resolved. Details in `CHANGELOG.md`.
- **Phase 2 fully researched and documented** (`phases/phase-02/`, 8 lessons + index + NOTES.md): how a person enters the system (E-1/E-2 have no create action — only E-7 and E-8), field onboarding E-7, employee register E-1 + employee file E-2 (+ field visibility), employment contracts E-3 (create / primary / amend-as-successor / close / concurrent contracts / moves), devices A-15 + badge mapping E-4 (+ the resolution chain), bulk mobilisation E-8 (preview outcomes, commit effects), duplicate merge E-5, financial account E-6 (read-only) and the people checklist.
- Research: four Codex read-only lanes (gpt-5.6-luna) → evidence-pointed reports; orchestrator spot-checks (listed in `phases/phase-02/NOTES.md` §Method); writers: three Codex lanes; review: orchestrator + mechanical label check of every quoted UI string against the source.
- `SYSTEM_MAP.md`, `GLOSSARY.md` (+24 terms), `OPEN_QUESTIONS.md` (Q-15…Q-27), `INDEX.md`, `README.html`, `CHANGELOG.md` updated; Phase 1 → Phase 2 navigation wired (lesson 10 «next», phase-01 index, README).

### Partially covered

- E-6 financial account: taught only as "what a new hire shows" (zeros; written by payroll) inside lesson 08 — the full lesson belongs to the payroll phase.
- E-4's «بطاقات غير محلولة» actions are taught on pre-loaded rows; the runtime feed of unknown badges is the attendance review queue (Phase 4/5) — cross-link when that phase is written.
- Tags on contracts (A-16) mentioned only as read-only badges on E-1/E-2; the tag screen belongs to the rules-engine phase.
- Screenshots: still placeholders in every lesson; no browser walk was performed (Phase 2 = Documented, not Verified).

### Not yet covered

Phases 3–11 in `INDEX.md`: rosters (R-1…R-11, A-8 roster side), attendance (A-15's health side T-12, A-17, A-20, T-1…T-14), review queues/adjustments, approval chains & portals (A-14, A-19, C-1, C-2, S-1, N-1), payroll (A-7, P-1…P-13, E-10), close/reopen, shutdown cycles, employee portal/delegations, rules engine (A-9…A-12, A-16). Billing and reporting are not built.

### Recommended next phase

**Phase 3 — Rosters and required hours: from a contracted worker to a month with المطلوب.** Start from the state below (Mahmoud on a contract at NUR-OPS; the crew on E-8 contracts at NUR). Scope: R-1 shift types, R-2 cycles, R-3 patterns (and the yearly plan if it is a separate screen), R-4/R-5 assignment segments per employee (create, split, open-ended, the department-must-match-contract rule — important because E-8 contracts carry no department, Q-20), the flip when a plan changes and what it reopens, المطلوب (derived required hours; PH days excluded — verify against A-8 holidays taught in Phase 1), special months, the client roster declaration vs the employee roster and the variance report (R-9…R-11), transition days. Readers to dispatch: (1) R-1/R-2/R-3 + shift/cycle/pattern schemas + seed patterns, (2) assignment segments R-4/R-5 + `assignment.service.ts` + gate specs p2/assignment-*, (3) المطلوب / special months / flip + gate specs p2/roster-variance-hours, transition-rules, (4) client declaration + variance + who may do what (matrix rows `rostering.*`). Verify first: which roles create patterns and assign people (site manager?); whether an assignment refuses a person whose contract is not live on the segment date (Q-23); how a crew contract without a department is handled by segments.

### Do not repeat

- Do not re-read E-1…E-8, A-15 or the identity/onboarding/merge services for labels and rules — `phases/phase-02/NOTES.md` and the lessons hold them with pointers (the raw R1–R4 reports lived in the session scratchpad and are not in the repo).
- Do not re-investigate Q-15…Q-27 unless `git log -- app/src/pages/employee app/src/pages/admin/A15Devices.tsx api/src/kernel/identity` shows changes after 2026-09-20 13:45.
- Do not re-derive the lifecycle or built/not-built boundary — `SYSTEM_MAP.md`.

### Important discoveries (people rules)

1. A person enters only through E-7 (single, tablet flow) or E-8 (bulk sheet); direct HR creation is server-only. Job numbers are assigned by the system at approval/commit and never typed, edited or reused.
2. Every new hire is «تحت التجربة»; nothing on screen moves a person to «نشط», suspends or archives them, and «موقوف» blocks nothing downstream (Q-16). A draft person (E-7 before approval) cannot hold a contract or a badge — the DB refuses.
3. E-7 has no queue/resume: HR must approve in the same session; a refresh strands the draft; rejection has no resubmit. OCR is a stub returning fixed sample values.
4. E-8 preview matches by national ID or passport only (never name); commit creates person + one contract per committable row, no badge, and — in this version — no department and no grade on the contract.
5. Employment contracts: [from, to) half-open; amend = close + successor (reason ≥ 3 chars); close date = first day not worked (reason code from the list); same site+department+title overlap = refusal, wider overlap = warning; moves = close + new; exactly one active primary (HR only); create/amend/close = مدير المشروع or الموارد البشرية only — مدير النظام reads.
6. E-3 asks for internal identifiers of site/department/title (no pickers) and has no grade/contract-type/work-package field; A-5 default rates do not prefill (Q-17).
7. Badge resolution: value × device (or site) scope × date → resolved / unknown / ambiguous; no name matching, no scope fallback; unknown/ambiguous punches quarantine into the attendance review queue; re-attribution needs a batch rerun. A never-seen badge cannot be mapped from any screen (Q-18).
8. Merge candidates come from national ID / passport / birth date + phone / shared badge — never name alone; execute needs a fresh preview (hash), a reason code and a note; survivor keeps its job number; irreversible; contract conflicts are refused with a message.
9. Field visibility on people data: national ID/passport/birth date full for super_admin/HR/data_entry, masked for managers/supervisors/payroll/auditor, hidden for client roles; pay rate masked for site managers and hidden for supervisors/department heads/data entry; billing rate hidden for site managers; IBAN full for payroll only.
10. Every opening of an employee file or register page is written to the audit trail (except by super_admin).

### Uncertainties

Q-15…Q-27 in `OPEN_QUESTIONS.md`. Most consequential for operations: badge pre-assignment (Q-18), E-3 identifiers (Q-17), E-7 approval-in-session (Q-19), E-8 department on contracts (Q-20 — will surface in Phase 3 rosters), person status transitions (Q-16).

### Continuity context

- Client CL-08 شركة النور, contract CNT-2026-052, site NUR, departments NUR-OPS / NUR-MNT / NUR-CLN, price list PL-CL-08 now created and activated on screen; users U-181 سارة أحمد (site manager), HR officer نادية حسن, project manager فراس عودة, representative خالد منصور.
- محمود صالح العبادي: job number 90017, «تحت التجربة», file completed (SS enrolled, bank channel pending Q-21), primary contract at NUR / NUR-OPS / JT-16, monthly 650.0000 from 2026-10-05, badge 1181 on NUR-DEV-01 (mapped from the queue in the example; pre-assignment is a hand-off).
- Device NUR-DEV-01 registered (فراس); a 12-person NUR-CLN cleaning crew committed via E-8 from 2026-11-01 (JT-17, daily 18.0000) with contracts lacking the department; أحمد خالد الزعبي's two records merged (older survives).
- Phase 3 resumes here: Mahmoud and the crew need shift patterns and assignment segments for October/November 2026.
