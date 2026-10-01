# Progress Log

Read this first in every new session. It says what is done, what is not, and exactly where to continue. **The latest session block is at the bottom (Session 6, 2026-10-01 — Phase 6 documentation done; the next handoff is at the end).** Earlier blocks are history; where they conflict, the later block wins.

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

---

## Session 3 — 2026-09-21 — Phase 3: Rosters and required hours (+ Phase 1/2 brought back in line)

### Completed in this session

- **Staleness audit first** (`git log --since="2026-09-20 13:45"`): the product moved again — archive/unarchive lifecycle + on-screen work-package creation (8d51f16), human-readable names instead of raw ids (ef8cc66), shared pagination (7be09d1/2b61f3e/20e06c3), block-level holiday confirmation with impact dialog and paid-payroll lock (2cfda06…0275923). A Codex audit lane (R5) listed every stale lesson statement; a correction lane (C1) fixed Phase 1 lessons 01–08, 10 + index and Phase 2 lessons 03, 04, 08 + NOTES; a dedicated lane (H) rewrote Phase 1 lesson 09 (holidays). Q-03 and Q-07 resolved, Q-17 narrowed. Details in `CHANGELOG.md`.
- **Phase 3 fully researched and documented** (`phases/phase-03/`, 9 lessons + index + NOTES.md): the roster chain and who does what (01), shift types R-1 (02), cycles + generation R-2 / registry R-3 / yearly plan R-4 (03), assignment segments R-5 (04), flip R-6 + transition days R-11 (05), المطلوب R-7 + the roster side of holidays A-8 (06), special periods R-8 (07), client declaration R-9 + variance R-10 (08), checklist and hand-over (09).
- Research: four Codex read-only lanes (R1–R4) → evidence-pointed reports (in the session scratchpad, not the repo); orchestrator spot-checks listed in `phases/phase-03/NOTES.md` §Method; writers: four Codex lanes + one NOTES lane; review: mechanical label check (every «label» / `.ui` span in the new and corrected pages searched verbatim in the source — only example data and runtime templates unmatched), link and nav-chain check, headless render of every page.
- `SYSTEM_MAP.md`, `GLOSSARY.md` (+24 terms, 7 corrected), `OPEN_QUESTIONS.md` (Q-28…Q-42), `INDEX.md`, `README.html`, `CHANGELOG.md` updated; Phase 2 → Phase 3 navigation wired (phase-02 index and lesson 08 already pointed forward; phase-03 index points back).

### Partially covered

- A-8 is taught in two places: Phase 1 lesson 09 (calendar, blocks, confirmation, archive, recognition) and Phase 3 lesson 06 (what a holiday does to المطلوب). Block *confirmation* currently bypasses the impact dialog (only unconfirm/archive/unarchive open it) — recorded in Q-37/Q-35, taught as observed.
- The transition-day rule kind of the rules engine (A-10 authoring of a site-scoped `transition_day` rule that outranks the cycle default) is mentioned in lesson 05 only as "the rule you choose on R-6 wins"; authoring it belongs to the rules-engine phase.
- Screenshots: still placeholders in every lesson; no browser walk was performed (Phase 3 = Documented, not Verified).

### Not yet covered

Phases 4–11 in `INDEX.md`: attendance capture (A-15's health side T-12, A-17, A-20, T-1…T-14, incl. T-13 roster/attendance mismatch which consumes this phase's data), review queues/adjustments, approval chains & portals (A-14, A-19, C-1, C-2, S-1, N-1), payroll (A-7, P-1…P-13, E-10), close/reopen, shutdown cycles, employee portal/delegations, rules engine (A-9…A-12, A-16). Billing and reporting are not built.

### Recommended next phase

**Phase 4 — Attendance capture: from the roster's suggested fill to a signed daily sheet.** Start from the state below (Mahmoud on `NUR-OPS-A`, flipped to `NUR-OPS-D8` on 2026-11-15; the crew on `NUR-CLN-D8`; device NUR-DEV-01 with Mahmoud's badge 1181). Scope: T-1 monthly attendance grid (المطلوب column from R-7, المقترح suggested fill from the roster), T-2/T-3 daily and weekly sheets (edit exceptions only, sign = submission), T-4 per-employee month, T-5 import console (Excel/device pulls; rerun after badge mapping — the E-4 hand-over), T-6 punch inspector (entry day for midnight-crossing shifts — the NUR-N12 case), T-9 signed sheet, T-10/T-11 offline capture and sync status, T-12 device health (the A-15 loose end Q-26), T-13 roster/attendance mismatch (the three-way comparison with R-9's declaration), A-20 travel matrix if it gates the >16 h / geographic-impossibility alerts. Stop before the review queues (T-7/T-8 and adjustments — Phase 5) except to show where a quarantined punch goes. Readers to dispatch: (1) T-1/T-2/T-3/T-4/T-9 + `api/src/operations/attendance/` sheet/grid services + gate specs p3/*sheet*, (2) T-5/T-6 + `ingestion/import.service.ts` + identity resolution rerun + gate specs p3/ingestion-*, import-rerun, (3) T-10/T-11/T-12/A-20 + offline/sync + device health, (4) T-13 + classification's use of `pattern_day` / `transition_day_override` (the 18 h double-shift alert of FR-ATT-9) + matrix rows `attendance.*`. Verify first: whether a signed sheet is refused without a roster segment; which role signs (site supervisor?); how a day before the contract start / on a PH day is pre-filled; whether the flip's transition day (6 + 6) appears as one 12-hour suggestion.

### Why this comes next

The roster is the input of every attendance screen: the suggested fill, the المطلوب column, the >16 h alert on a double-shift transition day and T-13's three-way comparison all read what Phase 3 built. Review queues, approvals and payroll (Phases 5–7) consume captured attendance, so capture must be taught first.

### Do not repeat

- Do not re-read R-1…R-11 or `api/src/operations/rostering/` for labels and rules — `phases/phase-03/NOTES.md` holds them with pointers.
- Do not re-investigate Q-28…Q-42 unless `git log -- app/src/pages/roster api/src/operations/rostering packages/contracts/src/rostering` shows changes after 2026-09-21 19:30.
- Do not re-audit Phases 1–2 unless `git log --since="2026-09-21 19:30" -- app/src/pages/admin app/src/pages/employee` shows changes; the A-8 lesson (Phase 1 lesson 09) is the most exposed — another session was editing `A08Holidays.tsx` during this one (the block-level confirmation series is committed; check for further commits).
- Do not re-derive the lifecycle or built/not-built boundary — `SYSTEM_MAP.md`.

### Important discoveries (roster rules)

1. المطلوب is derived day by day from the segment's pattern days inside the contract's dates, transition-day overrides read first, public-holiday days excluded; ساعات الروستر is the same walk including PH days; both refresh in the same transaction as every assignment / flip / holiday / special-period / regeneration write — there is no refresh button. R-7 shows 2026 only.
2. A segment belongs to a CONTRACT, not a person; its department must equal the contract's exactly (empty for empty — the E-8 crew takes department-less segments; NUR-CLN is refused with «قسم المقطع لا يطابق قسم العقد …»); two segments of one contract never overlap (the refusal names the standing segment; a split on the segment's first day is an overlap); the contract's dates/status are NOT checked (Q-23) — the projection simply clamps.
3. **Three roster operations have no screen in this version**: a multi-piece cycle sequence / department scope / crew B (R-2 creates one piece; Q-28 — since 2026-09-23 the sequence and the scope («النطاق», PD-503) are authored on R-2 and taught in lessons 01/03/09/index; only crew B / non-zero offsets remain a hand-off), a worker's first segment (R-5 only splits and closes; Q-29), a client's declaration rows (R-9 only re-imports what is stored; Q-30 — since 2026-09-23 entered on R-9 «إدخال إعلان العميل», Q-30 resolved). The lessons hand these to the system team and teach everything around them.
4. A flip is preview → confirm: the preview belongs to its maker, lives 30 minutes, and is refused as stale when anything it depends on changed; forward-only = effective date ≥ today (Asia/Amman); it closes the covering segments, opens new ones and writes the transition day (6 + 6 for a 06:00–18:00 shift handed over at 12:00; 18 h for double shift with a non-blocking >16 h alert; 0 h for enforced rest); the rule chosen on R-6 wins over the engine and the cycle default; only super_admin / project_manager confirm (configured authority); a flip cannot be edited — only a later forward-only flip corrects it; a scope with no covering segment gives an empty preview.
5. Holidays: saving a holiday row turns live patterns' work days into PH immediately (unconfirmed or not); confirmation is block-level governance and never paid-locked; unconfirm / archive / unarchive / create are refused for months already in paid payroll; recognition per commercial contract («تحتسب كيوم عمل» / «تحتسب كعطلة» / «لا تفوتر») is the billing answer only and changes neither المطلوب nor R-7's faces; a holiday on a rest day changes nothing.
6. Special periods are half-open dated windows for a site (the screen always writes site scope) and optionally one pattern; ratio (0.75 = 12 → 9; > 1 accepted; 0 refused) or explicit hours; payroll face on the row, billing face follows the contract unless overridden; overlapping windows of the same scope/pattern are refused; no archive on screen.
7. Cycles: length + anchor (the phase) + pieces that add up to the length; boundary day must match the anchor's weekday; "alternating" is a doubled sequence; the cycle's transition rule is NOT used by generation, only by the flip as a default; generation is idempotent («لم يتغيّر شيء — الخطة موجودة مسبقاً بهذه المعطيات»); patterns are identified by code + scope + period and later screens look up the year's January identity — generate a «خطة سنوية», not a date range.
8. Duplicate marks compare date + kind + seconds cell by cell, move nothing and cannot be undone from the screen; generated pattern days are read-only.
9. Declaration: one row per contract × department × month × code (D/N/OFF), duty string «12*2» = 12 hours × two shifts (the first number is the hours), heads; re-import is idempotent by code («دون تغيير»); mapping is a human decision; HR cannot read R-9/R-10. Variance = declared − employed (heads = distinct contracts); department-less segments are not counted; the priced column stays «—».
10. Roles: site manager and site supervisor split/close segments and preview flips; site manager also writes shift types, cycles, generation, special periods, declaration import + mapping; project manager (and super admin) confirm flips and set recognition; HR shares holiday writing; payroll and auditor read.
11. UI buttons in the whole module are not permission-gated — the server refuses with «ليست لديك صلاحية لهذا الإجراء»; no screen shows a success toast — the refreshed row/bar/number is the evidence.
12. Cross-phase: archive is reversible now (A-1 no reason; A-5/A-6 optional reason; A-8 impact-based) so "every sensitive action needs a reason" is narrowed; pickers are name-first with a code hint but truncate at 500 rows; A-3 creates work packages on screen.

### Uncertainties

Q-28…Q-42 in `OPEN_QUESTIONS.md`. Most consequential for operations: the three missing screens (Q-28, Q-29, Q-30), the crew's department (Q-20), confirmation semantics vs the paid lock (Q-37), the empty flip (Q-34), R-7's fixed year (Q-36).

### Training example state

- Client CL-08 شركة النور, contract CNT-2026-052 (2026-10-01 → 2027-09-30), site NUR, departments NUR-OPS / NUR-MNT / NUR-CLN, price list PL-CL-08 active, work package PO-2026-2201 «أعمال تشغيل وصيانة» now created on A-3 (Phase 1 lesson 08), holiday calendars 2026 and 2027 with CNT-2026-052 recognising every holiday except «عيد الميلاد المجيد»; users U-181 سارة أحمد (site manager), HR نادية حسن, project manager فراس عودة, representative خالد منصور.
- Shift types (R-1, by سارة): `NUR-D12` «صباحي 12 ساعة» 06:00–18:00 handover 12:00; `NUR-N12` «ليلي 12 ساعة» 18:00–06:00 handover 18:00; `NUR-D8` «نهاري 8 ساعات» 07:00–15:00 handover 07:00.
- Cycles (R-2): `NUR-OPS-28` «دورة النور — قلب صباحي/ليلي» (28 days, anchor Sunday 2026-10-04, D12 × 7 / rest × 7 / N12 × 7 / rest × 7 — first piece on screen, sequence completed by the system team, Q-28); `NUR-CLN-7` «دورة التنظيف — ستة وواحد» (7 days, anchor 2026-11-01, D8 × 6 / rest × 1 — same hand-off); `NUR-OPS-D8` «دورة التوقف — نهاري متواصل» (7 days, D8 × 7, anchor 2026-11-15 — fully on screen).
- Patterns (generated, «خطة سنوية» 2026): `NUR-OPS-A` (crew A; crew B is a hand-off), `NUR-CLN-D8`, `NUR-OPS-D8`; all «مولَّد» on R-3.
- محمود صالح العبادي (90017): segment on `NUR-OPS-A` at NUR-OPS from 2026-10-05 open-ended (first segment placed by the system team, Q-29 — since 2026-09-23 created on R-5 «إسناد جديد», Q-29 resolved); flipped on 2026-11-15 («شخص واحد», rule «تقسيم عند لحظة التسليم», reason «توقف صيانة مخطط — انتقال الوحدة إلى الدوام النهاري», previewed and confirmed by فراس) to `NUR-OPS-D8` → old segment [2026-10-05, 2026-11-15), new segment [2026-11-15, ∞), one transition row on R-11 for 2026-11; R-7 shows his October from 2026-10-05, November with the transition day, December with 2026-12-25 as PH.
- The 12-person NUR-CLN crew: contracts from 2026-11-01 without department; segments on `NUR-CLN-D8` from 2026-11-01 with an EMPTY department (placed by the system team); they do not appear on R-10's employed side; the department decision is Q-20.
- Special period «رمضان 2027» 2027-02-08 → 2027-03-09 (inclusive last day on the form), site NUR, pattern `NUR-OPS-A`, payroll ratio 0.75, billing per contract.
- CL-08's declaration for NUR-OPS / 2026-11 (D / N / OFF, «12*2», heads) loaded by the system team (Q-30 — since 2026-09-23 entered on R-9 «إدخال إعلان العميل», Q-30 resolved), re-import confirmed and D mapped to `NUR-OPS-A`; R-10 shows NUR-OPS.
- Phase 4 resumes here: the first attendance days of October 2026 at NUR — Mahmoud's punches on NUR-DEV-01 (badge 1181), the daily sheet pre-filled from `NUR-OPS-A`, the crew's first day 2026-11-01 without badges (manual sheet), the transition day 2026-11-15.

---

## Session 4 — 2026-09-22 — Phase 4: Attendance capture (+ Phases 1–3 brought back in line)

# Current State

Phases 1–4 are **Documented** (none Verified — no browser walk yet). Latest completed phase: **Phase 4 — «التقاط الحضور: من البصمة والتعبئة المقترحة إلى الكشف اليومي الموقَّع»** (`phases/phase-04/`, index + 10 lessons + NOTES.md). Next: **Phase 5 — review queues, adjustments and overtime authorisation** (brief below).

### Completed in this session

- **Staleness audit** of Phases 1–3 against the product commits since 2026-09-21 19:30 (763c17f E-7 HR queue + super-admin drafting; 9499a6d E-1 paging; e40db95 seventh A-6 list «شركات الصرافة» + E-2 bank/exchange-house pickers with derived SWIFT; 907a96a نوع الدوام decides the pay unit, document title/type/expiry, «عقد متداخل» badge, E-8 refuses شهري/شفتات sheets). Correction lane applied every HTML/NOTES row; the orchestrator updated OPEN_QUESTIONS / GLOSSARY / SYSTEM_MAP / INDEX. Uncommitted A-15/E-4 work in the tree (enrolled-badge panel, live site list, E-4 name search) was deliberately NOT taught — re-audit Phase 2 lesson 05 when it lands.
- **Phase 3 arithmetic corrected:** Mahmoud's transition day 2026-11-15 is 0 + 12 (cut-over 18:00), not 6 + 6 — that date is the first N12 night of NUR-OPS-A (index 14 of the 28-day cycle anchored 2026-10-04).
- **Phase 4 researched and written.** Research: four read-only lanes (R1 T-1/T-2/T-3/T-4/T-9; R2 T-5/T-6; R3 T-10/T-11/T-12/A-20; R4 T-13/T-14/alerts/role matrix) — every report spot-checked (5/5 pointers each, list in `phases/phase-04/NOTES.md`). Writers: four lanes + a NOTES lane, then orchestrator review and fixes. Lessons: 01 attendance map · 02 importing punch files (T-5) · 03 punch inspector (T-6) · 04 daily sheet, suggested fill, out-of-roster, signing (T-2) · 05 weekly sheet (T-3) + monthly grid (T-1: legend, totals, F2, Ctrl+D, paste) · 06 employee month (T-4) + signed sheet (T-9) · 07 offline capture + sync (T-10/T-11) · 08 device health (T-12) + travel matrix (A-20) + A-15 health KPIs · 09 T-13/T-14 + alerts raised at capture · 10 checklist and daily routine.
- Tracking files: OPEN_QUESTIONS (Q-19/Q-21 narrowed, Q-20 widened, Q-26 note, new Q-44…Q-52), GLOSSARY (+27 Phase 4 terms, +5 Phase 2 terms, 5 corrected), SYSTEM_MAP (attendance stage rewritten, «CLEANING & REVIEW» split out, 5 dependency rows), INDEX, README, CHANGELOG; Phase 3 → 4 navigation wired.

### Previously completed

Phase 1 (19 Sep): orientation, login/shell, roles & users, client + commercial contract, sites/departments, titles/grades, reference lists, work packages/price lists, holiday calendar, onboarding checklist. Phase 2 (20 Sep): how a person enters (E-7/E-8 only), field onboarding, employee file, employment contracts, devices & badges, bulk mobilisation, merge, people checklist. Phase 3 (21 Sep): shift types, cycles/patterns/yearly plan, assignments, flip + transition days, المطلوب + holidays, special periods, client declaration + variance, roster checklist. Details: CHANGELOG.md and each phase's NOTES.md.

### Partially covered

- T-7 review queues, T-8 adjustments, A-17 overtime authorisations: Phase 4 only names what lands there (kinds, blocking flags) and hands over. The adjustment modal/F2 fields are described in lessons 04/05, the decision workflow is Phase 5.
- Classification buckets (أساسي / إض. مفوَّض / إض. غ.مفوَّض / راحة / عطلة) appear on T-1/T-4/T-9 but are explained only as «computed centrally, — until classified»; classification belongs to Phase 7 (payroll) or a dedicated section.
- Screenshots: placeholders only; no browser walk (Phase 4 = Documented, not Verified).

### Not yet covered

Phases 5–11 in `INDEX.md`: review queues/adjustments/OT authorisation (T-7, T-8, A-17), approval chains & portals (A-14, A-19, C-1, C-2, S-1, N-1), payroll (A-7, P-1…P-13, E-10), close/reopen, shutdown cycles, employee portal/delegations, rules engine (A-9…A-12, A-16). Billing and reporting are not built.

### Recommended next phase

**Phase 5 — Resolving what capture raised: the review queues (T-7), adjustments to existing records (T-8) and overtime authorisations (A-17).** Start from the Phase 4 end state below. Scope: T-7 «إجراءات تحت التحقق» — every queue kind a Phase-4 admin saw arrive (unknown_badge / ambiguous_badge / foreign_candidate / department_string_mismatch from import; unpaired_punch / orphan_out / over_20h_span from pairing; over_16h / over_24h person-day; attribution_ambiguous; geographic_implausibility; sync_conflict and stale_reference_disagreement from the tablet; cross_statement_duplicate; roster_mismatch; unauthorised_overtime), their resolution kinds (`RESOLUTION_KINDS_BY_QUEUE_KIND` in `packages/contracts/src/attendance/enums.ts:373-405`), SLA/due/escalation (queue_sla), which kinds block the month close (only unauthorised_overtime and negative_rest_gap), who may act (`attendance.queue.manage`); T-8 «إدخال التعديلات والتجاوزات» — from → to, adjustment kinds «تصحيح» / «تقدير (BR-16)» / «إصلاح» (and the system-only «سماح»), reason codes RC-01…RC-06 with requires_note/requires_doc, the discretion ceiling from grace_policy, correcting a sent day: the actual one-step return with reason and temporary edit for an internal holder; no separate recall operation, who may (not مشرف الموقع); A-17 «تفويضات العمل الإضافي» — scope, period, hour cap, document, reason, requester ≠ authoriser, the «غير المفوَّض» list, how an authorisation closes an unauthorised_overtime item. Continue the example: resolve visitor badge 1190 (acknowledge as foreign/visitor — never map), close Mahmoud's 2026-10-21 unpaired entry (the missing exit — T-6 could not), decide the 2026-10-11 extra 2 hours (overtime authorisation vs correction), سارة's adjustment of 2026-10-09 (the late bus, 11 h → 12 h?) with a reason code, and the T-11 conflict path if one arises. Stop before approval chains / client portal (Phase 6). Readers to dispatch: (1) T-7 + `api/src/operations/attendance/queues/**` + queue gates (queue-actions, queue-sla-*, review-queue-reads, queue-uniqueness-per-entity); (2) T-8 + `grid/manual-entry.service.ts` adjustments + t08-falsifiers + grace-vs-discretion + the reason catalogue; (3) A-17 + `authorisation/**` + overtime-routes + authorisation-document-required + classification's unauthorised_overtime item; (4) staleness audit of Phases 1–4 vs commits since 2026-09-22 21:00 (and whether the uncommitted A-15/E-4 work landed).

### Why this comes next

Phase 4 ends with real open items (a quarantined visitor badge, an entry without an exit, extra hours on a short Sunday, an existing record that needs raising) which capture screens deliberately cannot resolve; approval chains (Phase 6) and payroll (Phase 7) consume records only after these are cleared, and unauthorised overtime blocks the month close.

### Do not repeat

- Do not re-read T-1…T-6, T-9…T-14, A-20 or `api/src/operations/attendance/{grid,ingestion,cleaning,offline,devices}` / `api/src/surfaces/sync/` for labels and rules — `phases/phase-04/NOTES.md` holds them with pointers.
- Do not re-investigate Q-44…Q-51 unless `git log --since="2026-09-22 21:00" -- app/src/pages/attendance app/src/pwa api/src/operations/attendance api/src/surfaces/sync app/src/pages/admin/A20TravelMatrix.tsx` shows changes.
- Do not re-audit Phases 1–3 beyond a `git log --since="2026-09-22 21:00" -- app/src/pages api/src packages/contracts` check (commit 2024b26 of 22 Sep, payroll close + reason codes, was not guide-relevant).
- Do not re-derive the lifecycle or built/not-built boundary — `SYSTEM_MAP.md`.

### Important discoveries (attendance rules)

1. Punches enter ONLY by importing a file on T-5 (BioTime export text/xlsx, FILO xls, CSV) — device pull is a stub, no schedule (Q-45). The whole pipeline runs at upload: cleaning (same-direction duplicate ≤ 3 min folded, IN/OUT noise ≤ 5 min set aside, nothing deleted) → badge identification (unknown/ambiguous → quarantined + review item; imports do not feed E-4, Q-18) → pairing (oldest plausible IN within 20 h; > 20 h flagged, never auto-closed) → one record per contract × ENTRY day (the IN punch's Amman day; nights once, with a crescent) → payable hours. Same file twice = «الملف مكرّر», no new batch; unknown device serial = whole batch «فشلت» (English message). Rerun re-processes the batch's stored punches with a reason — the tool after a badge identifier is added.
2. A record's source: «آلي» device / «يدوي» typed / «مقترح» confirmed suggestion / «مرحّل» (legend only; nothing produces it). Blank ≠ zero; an existing record cannot be blanked.
3. The suggestion = the roster hours of a WORK day (transition override first); rest days and public holidays suggest nothing; it is pre-loaded into EMPTY cells of T-2/T-10 only (T-3 tooltip, T-1 Ctrl+D) and writes nothing until confirmed; a device record always wins.
4. Everything is per DEPARTMENT: T-1/T-2/T-3/T-9 and the offline slice select the contract's department, so department-less contracts (the E-8 crew) cannot be captured anywhere (Q-20); they are visible read-only on T-4 and T-13.
5. Capture (empty cell, accept suggestion, accept out-of-roster, sign) = مدير النظام/مدير المشروع/مدير الموقع/مشرف الموقع/رئيس القسم. Changing an EXISTING record = adjustment (kind + reason + note) = the same minus مشرف الموقع. Import = مدير النظام/مدير المشروع/مدير الموقع. T-6 = those + مشرف الموقع (not رئيس القسم). A-20 = مدير النظام/مدير المشروع. HR/payroll/auditor read. Buttons are not hidden; the server refuses with «ليست لديك صلاحية لهذا الإجراء».
6. Out-of-roster day: flagged violet, pays nothing until «قبول خارج الروستر»; acceptance is irreversible and never clears the flag.
7. Signing T-2 starts approval routing when the daily sheet is sent: the supervisor signature is attached to the action, cells lock, and a workflow instance is created from the effective client chain in the same transaction. A duplicate send is refused. Internal approval and client portal approval are separate; the portal records the client station decision, not a client edit or paper signature. Older signed sheets without an instance are not backfilled when a chain is later configured (PD-660; Q-67). Open attendance review items do not block sending (Q-49).
8. Offline: prepare the reference slice on T-11 while online (fresh 7 days, warning from day 5; stale ⇒ greyed suggestion, empty field, record «يدوي», re-check on sync); T-10 signs locally into the outbox; ONLY «مزامنة الآن» on T-11 sends (Q-44); resend is idempotent; a central record for the same day ⇒ conflict, nothing overwritten, resolved on T-11 («اعتماد المحلي» / «اعتماد الخادم», needs the queue permission); rejected receipts are final; never clear the tablet's browser data; the recorded signer is the account that syncs.
9. T-12 readings: «سليم» / «تحذير» / «صامت» (> 6 h strictly) / «بانتظار بيانات الدخول» (every device now) / «لم يُسحب بعد»; «إعلام الآن», alert-rule saving and silence alerts do not work (Q-45). A-20: symmetric minutes per site pair, blank «غير مقيَّم» ≠ 0, preview then save; its grid lists demo sites only — NUR missing (Q-50).
10. T-13: per contract-month, roster (pattern) vs declared vs actual payable; two findings (actual − roster, actual − declared), tolerance default 4 h strictly, per view only; the pattern-vs-declared gap is the margin; «لم يُصرَّح» ≠ 0; its queue items are not generated (Q-46). T-14: day by day, days left-to-right, roster seconds vs payable, blank = no record, red ring > 4 h.
11. Capture-time alerts go to the review queue and never block, except unauthorised overtime (raised by classification) and a negative rest gap, which block the month close. T-1's over-hours counter is always zero (Q-51); T-4 shows the >16 h / >24 h alerts.
12. Every attendance screen opens on the demo period (August 2026 / 2026-08-18); the trainee must move the picker.
13. D12 (handover 12:00) blocks carry 6-hour halves on the Sunday a block starts (12:00–18:00) and on the Sunday after it ends (06:00–12:00); N12 (handover 18:00 = start) and D8 (07:00 = start) have no halves.

### Uncertainties

Q-44…Q-52 (new) plus Q-18, Q-20 in `OPEN_QUESTIONS.md`. Most consequential for operations: the crew cannot be captured (Q-20), sync is manual (Q-44), no device pull (Q-45), client signature not recorded (Q-48), signing not blocked by open items (Q-49).

### Training example state

- Everything from Session 3's state still holds (client CL-08, CNT-2026-052, site NUR, departments, price list, work package, holidays, shift types, cycles, patterns, flip, special period «رمضان 2027», CL-08 declaration for NUR-OPS / 2026-11), with the correction: Mahmoud's R-11 row for 2026-11-15 reads 0 + 12, cut-over 18:00.
- **New user:** عمر الخطيب — مشرف الموقع at NUR (created on A-13 by the super admin, data scope NUR).
- **Mahmoud's roster calendar (NUR-OPS-A, anchor 2026-10-04):** 10-05…10-10 D12 12 h; 10-11 (Sun) 6 h leaving half; 10-12…10-17 rest; 10-18…10-24 N12 12 h (counted on the start day); 10-25…10-31 rest; 11-01 (Sun) 6 h arriving half; 11-02…11-07 12 h; 11-08 (Sun) 6 h; 11-09…11-14 rest; 11-15 transition 12 h (0 + 12); 11-16 → D8 8 h daily; 2026-12-25 PH (nothing suggested).
- **Attendance captured (NUR-OPS, October–November 2026):** batch «NUR-DEV-01_2026-10-05.txt» imported by سارة on 2026-10-06 08:30 («مكتملة»; Mahmoud IN 05:55 / OUT 18:04 → record آلي ≈ 12 h; visitor badge **1190** at 09:12 quarantined «محجوز» → open review item, NOT mapped); 10-06 no punches → suggestion 12 accepted by عمر (مقترح); 10-07 device unplugged → عمر typed 12 on T-1 (يدوي); 10-09 record ≈ 11 h (late bus) — عمر's adjustment attempt refused; the adjustment decision is waiting for سارة (Phase 5); 10-11 device IN 05:58 / OUT 14:02 → ≈ 8 h on a 6-hour roster day, extra hours undecided (Phase 5); 10-13 rest day called in 07:00–15:05 → out-of-roster **accepted** by عمر; 10-18 first night IN 17:58 → OUT 10-19 06:02, one record on 10-18 with a crescent; **10-21 IN 17:55 with no OUT → unpaired, open review item** (T-6 cannot close it); 10-22 double IN 17:50/17:52 → later one «مطوية كتكرار»; NUR-OPS daily sheets signed by عمر («موقَّع من المشرف»), printed on T-9 and signed on paper by خالد منصور (system client block «بانتظار التوقيع»).
- **Offline:** tablet prepared on T-11 on 2026-11-01 (site NUR); 2026-11-02 captured on T-10 without signal (NUR-DEV-01 down after a gatehouse power cut), Mahmoud 12 h (مقترح), signed locally, sent with «مزامنة الآن» at 16:00 — outbox 0, sheet signed.
- **Devices:** NUR-DEV-01 reads «بانتظار بيانات الدخول» on T-12 (no pull credentials); A-20 cannot hold NUR pairs (Q-50, hand-off).
- **Comparisons:** T-13 2026-11 shows Mahmoud's row and 12 crew rows «تعارض» (department «—», «لم يُصرَّح», no actual); T-14 employee level shows 11-15 roster 12.
- **Crew:** still no attendance captured in the system (Q-20); visible read-only on T-4/T-13.
- **Phase 5 resumes here:** open items = visitor badge 1190 (quarantine), Mahmoud's 10-21 unpaired entry, 10-11's extra ~2 h beyond the roster, 10-09's pending adjustment by سارة, and the crew decision (Q-20, owner).

---

## Session 5 — 2026-09-23 — Phase 5: Resolving what capture raised (+ Phases 1, 2, 4 brought back in line)

# Session 5 snapshot (historical as of 2026-09-23)

Phases 1–5 are **Documented** (none Verified — no browser walk yet). Latest completed phase: **Phase 5 — «معالجة ما رصده الالتقاط: طوابير المراجعة والتعديلات وتفويض العمل الإضافي»** (`phases/phase-05/`, index + 6 lessons + NOTES.md). Next: **Phase 6 — approval chains and the client portal** (brief below).

### Completed in this session

- **Staleness audit** (commits since 2026-09-22 21:00: cc58638 A-15/E-4, the P7 billing series, 2024b26/b75b638 reason codes and P-11 wording). A correction lane fixed Phase 1 (billing = demonstration screens; queue-kind count; five close blockers), Phase 2 lesson 05 + NOTES (A-15 panel live, retired devices kept, E-4 name search, imports never feed E-4), Phase 3 lesson 08 (billing wording only — Phase 3 lessons 01/03/04/09/index were being edited by another session for the new R-5 «إسناد جديد», Q-29 resolved, and were left to it), Phase 4 lessons + NOTES (T-11 conflict decisions do not rewrite values; five blockers; forward links to Phase 5).
- **Phase 5 researched and written.** Research: R1 T-7, R2 T-8, R3 A-17 + classification + close blockers, R4 staleness. Orchestrator refuted/confirmed every load-bearing claim against source before briefing writers (list in `phases/phase-05/NOTES.md` §Method). Lessons: 01 what needs a decision after capture and where (review item vs adjustment vs authorisation; order of work; five close blockers; roles) · 02 the T-7 screen (rail, KPIs, filters, due/overdue, assign, defer, escalate, statuses) · 03 resolving attendance-side items kind by kind · 04 adjusting an existing record (T-1/T-2 F2 before signing, T-8 after; kinds, reasons, note, 1-hour ceiling from device hours) · 05 overtime: buckets, the unauthorised item, A-17 · 06 review checklist and daily routine.
- Tracking files: OPEN_QUESTIONS (new Q-53…Q-64; Q-18/Q-26/Q-47/Q-49 annotated), GLOSSARY (+16 Phase 5 terms, 4 updated), SYSTEM_MAP (review stage rewritten, billing status, dependency rows), INDEX, README, CHANGELOG; Phase 4 → 5 navigation wired.

### Previously completed

Phase 1 (19 Sep): orientation, login, roles & users, client + commercial contract, sites/departments, titles/grades, reference lists, work packages/price lists, holidays, onboarding checklist. Phase 2 (20 Sep): how a person enters, field onboarding, employee file, contracts, devices & badges, bulk mobilisation, merge, people checklist. Phase 3 (21 Sep): shift types, cycles/patterns, assignments, flip, المطلوب + holidays, special periods, client declaration + variance. Phase 4 (22 Sep): punch import, punch inspector, daily sheet + signing, weekly/monthly grid, employee month + signed sheet, offline + sync, device health + travel matrix, roster vs actual, attendance checklist.

### Partially covered

- Payroll-side queue kinds («فجوة راحة سالبة», «صافي سالب», «شرائح الضريبة مفقودة», «الروستر يتجاوز اليوم الاسمي», «حضور خارج نافذة الدورة», advances, SS pot) and the two billing kinds are only named (greyed on T-7 as «لم يُشحن الكاشف بعد»); they belong to Phases 7–8.
- P-11's close-blocker list («حل في T-7», «تجاوز») is mentioned, not taught — Phase 8.
- A-19 (queue SLAs: due hours, escalation role, blocks-close per kind) is described only through what T-7 shows — Phase 6.
- Screenshots: placeholders only; no browser walk (Phase 5 = Documented, not Verified).

### Not yet covered

Phases 6–11 in `INDEX.md`: approval chains & portals (A-14, A-18 delegations in depth, A-19, C-1, C-2, N-1), payroll (A-7, P-1…P-13, E-10), close/reopen (P-11), shutdown cycles, employee portal (S-1), rules engine (A-9…A-12, A-16). Billing is demonstration-only (Q-64); reporting not built.

### Phase 6 documentation result and next handoff

Phase 6 is documented in `phases/phase-06/`: the daily sheet is the approval subject; A-14 configures a dated client chain; T-2 sends to the selected next station; T-16 handles internal approvals, returns and batch actions; C-1/C-2 expose per-sheet client decisions without editing; and payroll/billing gates require the exact source-record conditions in PD-656/PD-657. The guide explains the built workflow screens and the payroll/billing gates from plan §10/§11. The end-user training lessons 23–24 now use the same model.

**Next documentation handoff:** Phase 7 payroll and billing operational procedures, using the current approved-routing dependency and the payroll/billing screens as built in their branch. Preserve the exact blockers from the phase 6 lesson and do not infer a payroll or invoice release from a supervisor signature alone.

### Important discoveries (review rules)

1. **A T-7 resolution closes the ticket only**; the data is changed on its own screen (T-6 pairing, T-1/T-2/T-8 records, E-4 mapping, A-17). Exceptions: «اختيار منتصف الليل / العطلة» applies its calculation; an A-17 authorisation closes its overtime item by re-classification («أُغلق البند بأثر رجعي — اعتماد الساعات الإضافية أزال الاستثناء»). T-11's «اعتماد المحلي» / «اعتماد الخادم» also only close the ticket (Q-62). Resolved items never reopen; a recurrence opens a new item. Generic resolutions carry no reason/note.
2. **Five kinds block the month close by default**: «عمل إضافي غير مفوَّض», «فجوة راحة سالبة», «صافي سالب», «شرائح الضريبة مفقودة», «الروستر يتجاوز اليوم الاسمي» (site rule may change it); only the first is raised by attendance today, the payroll kinds are greyed on T-7. Signing is never blocked.
3. **Order of work: review → adjust → send to the chain.** Sending locks T-2 cells and starts the client chain. A reasoned rejection returns exactly one station to its actual previous holder; an internal holder can temporarily edit and resubmit. A change while waiting stays at its current station and shows a change marker; a change after completion restarts review from the preparer. There is no general recall operation (Q-55).
4. **Adjustment kinds**: «تصحيح» (capture error), «تقدير (BR-16)» (human grant, note mandatory, ceiling 1 h measured from DEVICE hours; above = refused, no approval route on screen), «إصلاح» (pairing repair), «سماح» automatic. Immediate, append-only, re-classifies; cannot create a record; not refused on a closed month (Q-56); no document field; no transport reason (Q-57).
5. **Hour buckets**: work day → basic up to the roster hours, the rest overtime (authorised or not); rest day → «راحة»; PH → «عطلة»; policy default «required»; rest-day/PH work never needs authorisation (Q-58).
6. **A-17**: scopes «شخص-يوم»/«شخص-فترة»/«عقد»/«قسم»/«حزمة عمل», department always required, optional cap (empty = open, 0 refused), reason, note (not editable later), mandatory document; authoriser = signed-in account ≠ requester; retroactive allowed; overlaps not refused; revoke keeps the row «ملغى» and un-covers the hours; «منتهٍ» never produced; consumption not persisted (Q-59). In this version the dialog's lists are demo data and the unauthorised list is always zero (Q-54) — NUR authorisations go to the system team.
7. **T-7 screen**: not tied to a period; due default 48 h → رئيس القسم (automatic escalation may not run, Q-60); defer keeps the original due time and does not save its note; assignment saves but displays «غير مكلَّف» (Q-61); no bulk actions, no history panel.
8. **Badges**: imports never create E-4 rows; a never-seen badge is only a T-7 «بطاقة مجهولة» («ربط بطاقة» / «استبعاد»); a visitor → «استبعاد»; E-4 «بطاقة شركة أخرى» works only on rows E-4 already has.
9. **Missing exit**: no screen can close it (T-6 pairs existing punches and does not resolve the T-7 item; T-7 «اقتران» needs a technical reference) — assign, defer, hand-off, then resolve; never «استبعاد» a real punch.
10. **Roles**: T-7 = مدير النظام/مدير المشروع/مدير الموقع/مشرف الموقع/رئيس القسم; adjustments and A-17 = the same minus مشرف الموقع; E-4 mapping = الموارد البشرية/مدخل بيانات; HR/payroll/auditor cannot open T-7.
11. **Billing** screens B-1…B-6 are in the menu but demonstration-only (Q-64).

### Uncertainties

Q-53…Q-64 (new) plus Q-18, Q-20, Q-47, Q-49 in `OPEN_QUESTIONS.md`. Most consequential for operations: T-8 fixed to آب 2026 (Q-53), A-17 cannot register NUR authorisations (Q-54), no recall of a signed day (Q-55), resolutions are ticket-only (Q-62), the crew cannot be captured (Q-20).

### Training example state

- Everything from Session 4's state still holds (client CL-08, CNT-2026-052, site NUR, departments, price list, work package, holidays, shift types, cycles, patterns, flip, special period, declaration; users سارة أحمد مدير الموقع, عمر الخطيب مشرف الموقع, فراس عودة مدير المشروع, نادية حسن الموارد البشرية, representative خالد منصور; Mahmoud 90017 on NUR-OPS-A then NUR-OPS-D8 from 2026-11-15; NUR-OPS October days signed by عمر; 2026-11-02 captured offline and synced).
- **Review sweep on 2026-10-24 (T-7, site NUR):**
  - (a) «بطاقة مجهولة» visitor badge `1190` (NUR-DEV-01, 2026-10-05 09:12) → resolved by عمر with «استبعاد»; the punch stays set aside as evidence; nobody mapped; no E-4 row exists.
  - (b) «بصمات غير مقترنة» Mahmoud 2026-10-21 IN 17:55, no exit (he left ≈ 06:05 on 10-22 per the paper log) → assigned by عمر to سارة (the list still shows «غير مكلَّف», Q-61), **deferred by سارة with a reason until the system team enters the night 17:55 → 06:05 as one record on 10-21**; then to be resolved with «اقتران» using the reference the system team provides. **OPEN at the end of Phase 5.**
  - (c) «عمل إضافي غير مفوَّض» Mahmoud 2026-10-11 (roster 6 h, device 05:58–14:02 ≈ 8 h 04 min → «أساسي» 6 + «إض. غ.مفوَّض» ≈ 2 h 04 min, blocking) → سارة requested, فراس authorised (paper form «OT-NUR-2026-10-11.pdf»): «شخص-يوم», NUR / NUR-OPS, محمود, 2026-10-11, «سقف الساعات» 2.5, note «عطل مضخة التغذية — بقي حتى الثانية لتغطية الوردية»; registered by the system team in فراس's name (A-17's lists are demo data, Q-54) → row «نشط», ≈ 2 h 04 min now «إض. مفوَّض», the T-7 item closed itself.
  - (d) 2026-10-13 rest-day call-in 07:00–15:05 (accepted out-of-roster in Phase 4) → «راحة» ≈ 8 h 05 min; no item, no authorisation (Q-58).
  - (e) 2026-10-09 ≈ 11 h (company bus 60 min late) → «تقدير (BR-16)» 11 → 12, reason «موافقة شفوية من مهندس القسم», note «تأخر باص الشركة 60 دقيقة — كان على البوابة 05:55 حسب سجل الحراسة — موافقة م. رامي هاتفياً», device 11 h 00 → exactly at the 1-hour ceiling → accepted; applied by the system team (the day was signed; T-8 reaches only آب 2026) — the lesson: سارة should have done it on T-1 F2 before عمر signed. Day now 12 h, no overtime.
  - (f) 2026-10-22 double IN folded as duplicate → no item.
  - (g) The 12-person NUR-CLN crew: still no attendance (Q-20).
- **End state:** NUR's October attendance side has one open review item (b, deferred, waiting for the system team); nothing attendance-side blocks the October close; payroll kinds may be raised later (Phase 7).
- **Phase 6 handoff (documented 2026-10-01):** keep the October NUR-OPS signed sheets as the inherited example state. Configure the CL-08 chain on A-14, but do not assume those pre-existing sheets acquire workflow instances retroactively. خالد منصور approves the first eligible sheet that is sent after the chain is effective. Recovery or migration for the already signed October sheets remains open as Q-67.

## Session 6 — 2026-10-01 — Phase 6 approval routing guide and training

### Completed

- Added the six lessons and `NOTES.md` under `phases/phase-06/`, covering chain concepts, A-14 setup, T-2 signing and routing, T-16 review, the C-1/C-2 client portal, and payroll/billing gates.
- Updated operations-guide entry points, glossary, system map, open questions and changelog; corrected the old approval model in Phases 1, 3, 4 and 5. Phase 3 now flags stale R-6 reopen-source help and Q-68 records the preview/workflow split.
- Updated generic end-user lessons 02, 22, 24 and 28, plus named-journey lessons 03, 07, 23, 24 and 28 and both `gaps.html` files. The A-1 client-approval field remains visible but is legacy metadata, so the related field gap stays open. The nested journey's missing-chain gap is closed; the generic journey's G-17 and G-18 are closed because A-14 creates chains, T-2 refuses an uncovered send, and T-16 handles internal approvals.
- Continued the NUR/CL-08 example with the chain `P(R) → Sup(o) → SE(o) → CE(R, external)`. Khaled's portal approval applies to the first eligible sheet sent after the chain takes effect. The October sheets were signed before the chain and have no workflow instances; no automatic backfill exists (PD-660). Their recovery path is Q-67.
- Used `P(R) → Sup(o) → SE(o) → CE(R, external)` for the one-step return example: a rejection at CE returns to SE, the actual previous holder.
- Recorded unresolved product questions Q-66 (rotating assignment), Q-67 (historical signed sheets without workflow instances), and Q-68 (R-6 preview does not include workflow reopen sources). Q-55 now records the one-step return behavior and separately notes stale T-2 copy.

### Sources and constraints

- Plan: `plans/attendance-approval-routing-gap-analysis.md` rev 4, especially §8 and §10/§11; decisions PD-650…PD-660.
- Labels: built React sources listed in `phases/phase-06/NOTES.md`; no browser walk or screenshots were used.
- Docs only. No tests run and no commit created.

### Next

Phase 7 payroll and billing operational procedures. Preserve the gates «N كشف يومي لم يكتمل اعتماده» and «اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية» and do not treat a supervisor signature as final approval.
