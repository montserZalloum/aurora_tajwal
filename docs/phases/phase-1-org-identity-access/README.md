# Phase 1 — Org, identity and access

## 1. Objective

At the end of this phase the system knows **who works for whom, where, under which contract, and who may see what**. Clients, commercial contracts, sites, dated departments, work packages, price lists and every lookup exist as real tables; a person has one master job number, four parallel ID chains, and as many concurrent contracts as the corpus needs (عتويل's two, زيد's mixed types); duplicates merge without losing history; field onboarding and bulk mobilization create draft persons that HR promotes; client representatives live in their own realm with a re-verification clock; and the authorisation matrix is a green test suite, not a description. Phase 0's seed-backed cohort source is replaced by the real one over `employment_contract`, so the completeness check now looks at the actual population.

## 2. PRD mapping

PRD phase **P1** (`docs/PRD.md` §9, line 2498). Modules (§2.3): kernel `org` in full, kernel `identity` in full (person · contract · ID mapping · merge; tags already exist from phase 0), kernel `iam` completed (`delegation` table, `external_user_link`, user administration, the matrix extension). Screens §6.1 rows A-1…A-6, A-13, A-18 (invitations half) and §6.2 rows E-1…E-8.

## 3. Prerequisites

- Phase 0 gate green (re-run it first — `ORCHESTRATION.md` §6). This phase builds on: the migration runner, the repository base with audit, `ScopeContext`/`scoped()`, `project()` field visibility, the authorisation-matrix generator, the `CohortSource` interface, `tag` + `tag_membership`, `ObjectStore`, the API platform, `packages/seed-data`, the `app/src/api/*` hooks pattern.
- Decisions consumed (`DECISIONS.md`): **PD-10** tags attach to contracts, attendance type is a mandatory contract column and never a tag; **PD-14** `INV-17` is asserted in phase 5 (the PRD gates it here against a table phase 5 creates — this phase records the deviation in `gate.md`); **DD-9** shipped default *effective day at the old rate* (case A8 asserts it); the phase-7 reserve `commercial_contract.quotation_id NULL` (third meeting §4.4). No DD blocks this phase.
- Customer deliverables: none. (BioTime credentials and the Cementra device decision are phase 3.)

## 4. Scope

**In**

- Org: `legal_entity` already exists; `client`, `commercial_contract` (dated, renewals as successor rows), `site`, **dated** `department`, `work_package`, `price_list` + `price_list_item` (effective-dated).
- Lookups managed from their own screens (`FR-EMP-6`): job titles + grades (with effective-dated **default** rates), nationalities, contract types, banks (**lookup, never free text**, §7-7), allowance types, settlement categories, non-labor kinds; reason codes are phase 0's.
- Identity: `person` (master job number, `hire_date NOT NULL`, statuses incl. `draft`), `person_identifier` (four chains, scoped, dated), `employment_contract` (many concurrent per person, rates **on the contract**, `attendance_type` mandatory, `overtime_eligible`, `tags[]`, effective-dated), `person_merge` with a redirect that resolves forever, disbursement profile (`FR-EMP-9`), documents (`FR-EMP-8`).
- Identity resolution `resolve(device_serial, raw_badge, punched_at)` exactly as PRD §3.5, validity evaluated on **entry_date** — built and unit-tested here, exercised by phase 3's importer.
- `ContractCohortSource` replacing phase 0's seed source; tag membership on contracts; `fingerprint_exempt` as a targeting attribute.
- Field onboarding (draft person ← photographed documents ← OCR assist interface) and bulk mobilization (كشف المباشرات) with a **preview diff before commit** and duplicate detection by national ID/passport, never by name.
- IAM completion: user administration (invite, roles dated, scopes, field visibility) for A-13; **external-user lifecycle** (invite into the `external` realm, re-verification default 90 days per contract, lapse to `suspended`, offboarding by either side, commercial-contract expiry cascade); `delegation` table (behaviour in phase 6); the authorisation matrix extended to every entity of this phase and green.
- Audited reads of person-identifying data (`§7.3`), scope predicate now resolving `client → site → department`.
- Screens wired: A-1 A-2 A-3 A-4 A-5 A-6 A-13 A-18 (reps half) E-1 E-2 E-3 E-4 E-5 E-6 E-7 E-8.

**Out** (owned elsewhere)

- Punch → contract attribution (`FR-EMP-15`), simultaneous-attendance rejection, unresolved-badge *detection* → phase 3 (this phase provides the resolver, the `device_work_code` column and the sightings table phase 3 writes into).
- Per-person-day classification (`FR-EMP-16`) → phase 4. Rest/leave/advances/SS/EOS behind E-6 and E-10 → phase 5 (E-6 is wired to a real but empty endpoint, see `spec.md` §8).
- Delegations *behaviour*, approval stations, the delegations tab of A-18 → phase 6. Quotations → phase 7 (only the FK is reserved). Opening balances (E-9), migration validators → phase 8.
- `site_profile.apply(site)` lands **here** (phase 0 deferred it because `site` did not exist).

## 5. Deliverables (checklist)

From PRD §9's P1 row, expanded, plus the README matrix's third-meeting items:

- [ ] Clients, commercial contracts (dated, successor rows), sites, **dated departments**, work packages, price lists — CRUD with validity ranges and audit
- [ ] Titles/grades with effective-dated default rates; all A-6 lookups; banks as a lookup
- [ ] Persons, four ID chains, `hire_date NOT NULL`, disbursement profile, documents, statuses incl. `draft`
- [ ] Employment contracts: concurrent, rates on the contract, `attendance_type` mandatory, `overtime_eligible`, **tags on the contract** (PD-10), `device_work_code`, no-overlap exclusion per (person, site, department, title), overlap warnings across sites
- [ ] Identity resolution (§3.5) with validity on `entry_date`; `resolution_status` outcomes resolved / unknown / ambiguous
- [ ] Merge: candidates never name-matched alone, preview of what moves, execute with reason, redirect row, mover registry for later phases
- [ ] Field onboarding (`FR-EMP-8`) and bulk mobilization with preview diff and per-row readiness
- [ ] External-user lifecycle (§3.2.9, §5.8): invite · re-verify · lapse · offboard · contract-expiry cascade; `delegation` table only
- [ ] User administration (A-13): dated role grants, data scopes, per-role field visibility
- [ ] `ContractCohortSource`; `site_profile.apply(site)`; `commercial_contract.quotation_id NULL` reserved
- [ ] `legal_entity_id` on every new scoped table (third meeting §2.4)
- [ ] Authorisation matrix rows for every entity and sensitive field of this phase; suite green
- [ ] Seeds from `packages/seed-data` (org, titles, price lists, 240 synthetic persons + contracts + identifiers, the **corpus witness persons** for group A, duplicate candidates, unresolved-badge sightings, users mapped to the eight roles)
- [ ] Screens A-1…A-6, A-13, A-18 (reps), E-1…E-8 on real data

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| A-1 Clients & commercial contracts | Desktop | clients list; contract versions per client (dated, successor chain); edit creates a successor when the change is effective-dated; holiday-recognition and special-period faces are read-only until phases 2/7 fill them | `app/src/pages/admin/A01Clients.tsx` |
| A-2 Sites & departments | Desktop | sites with profile, geo, headcount (count of live contracts); departments dated (open/close), `outside_base_contract`, `price_list_override_id`; close = set `closed_on`, never delete | `app/src/pages/admin/A02Sites.tsx` |
| A-3 Work packages / POs | Desktop | packages per client/contract with `po_number`, `valid_range`; budget/consumed columns stay read-only zeros until phase 7 | `app/src/pages/admin/A03WorkPackages.tsx` |
| A-4 Price lists | Desktop | lists per commercial contract, `valid_from`; items matrix billing title × grade × hour class → rate; clone-with-new-effective-date | `app/src/pages/admin/A04PriceLists.tsx` |
| A-5 Job titles & grades | Desktop | titles, grades, `is_billing_title`, effective-dated default rates; headcount per title from live contracts | `app/src/pages/admin/A05JobTitles.tsx` |
| A-6 Lookups | Desktop | one endpoint family per lookup; archive not delete; usage counts | `app/src/pages/admin/A06Lookups.tsx` |
| A-13 Users, roles, scopes, field visibility | Desktop | users per realm; dated role grants; scopes; the field-visibility matrix per role; every change sensitive + audited | `app/src/pages/admin/A13Users.tsx` |
| A-18 External users (reps tab) | Desktop | invitations, `reverify_due_at`, sponsor, offboard; the delegations tab shows a phase-6 hint | `app/src/pages/admin/A18ExternalUsers.tsx` |
| E-1 Employee list | Desktop | paginated persons with sites (from contracts), type(s), status; **F3 = search by job number** (`DS-55`); `total_row_count` | `app/src/pages/employee/E01EmployeeList.tsx` |
| E-2 Employee file | Desktop | person, identifiers, disbursement profile, documents, tags (contract-level, shown per contract), `ss_registered_wage` and national ID **masked by role**; every read audited | `app/src/pages/employee/E02EmployeeFile.tsx` |
| E-3 Contract linking | Desktop | all contracts of a person side by side, `as_of` filter; add/close/amend (successor row); overlap warnings; primary contract toggle | `app/src/pages/employee/E03ContractLinking.tsx` |
| E-4 ID mapping | Desktop | identifiers per person with scope and validity; unresolved-badge sightings (seeded here, written by phase 3) → map to a person or mark foreign candidate | `app/src/pages/employee/E04IdMapping.tsx` |
| E-5 Duplicate merge | Desktop | candidate pairs with `matched_on` (never name alone); preview of what moves; execute with reason code | `app/src/pages/employee/E05DuplicateMerge.tsx` |
| E-6 Financial account | Desktop | the person's ledger sections — **empty until phase 5** (real endpoint, honest empty states, `total_row_count = 0`) | `app/src/pages/employee/E06FinancialAccount.tsx` |
| E-7 Field onboarding | **Touch** | draft person creation from photographed documents (`ObjectStore`), OCR assist stub, submit for HR approval; ≥44 px targets, `text-sm` base, offline state shown (queueing is phase 3) | `app/src/pages/employee/E07FieldOnboarding.tsx` |
| E-8 Bulk mobilization | **Touch** | batch rows → **preview diff** (new persons, matches by national ID/passport, conflicts) → commit creates persons + contracts + work-package link | `app/src/pages/employee/E08Mobilization.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Case group **A** green; `INV-8`, `INV-17` green; a person with 2 concurrent contracts is representable and queryable; **the authorisation matrix suite is green** (§8.5)

`INV-17` is asserted in phase 5 per PD-14; this phase's `gate.md` says so explicitly. Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 2

Phase 2 inherits: `site`, `department` (dated) and `employment_contract` as the keys of `pattern_assignment` (department-level, per third meeting §3.1); `commercial_contract` for `client_holiday_recognition` and `client_roster_declaration`; `legal_entity` for `holiday_calendar`; `ContractCohortSource` (targeting now includes real sites/departments); `site_profile.apply(site)`; the `as_of` query helpers used by E-3, which R-5 reuses; the corpus witness persons (ناجح at Phosphate is needed by case B). Phase 3 inherits `resolve()`, `device_work_code`, `person_identifier` scopes by device serial, and `unresolved_badge_sighting`.

## 9. Risks

- **A name-keyed join sneaks in** (`INV-8`, case A5 — a live row outside totals because the join key was a string). The static query check runs in the gate; the merge scorer and the resolver have no code path that reads a name.
- **The draft person leaks into payroll.** `FR-EMP-8`: drafts cannot hold contracts or receive payments — enforced by a trigger on `employment_contract` insert, tested in A7/onboarding tests, not by the UI.
- **External identities never expire** (§5.8 — an ex-employee of Phosphate keeps approving). Lapse is a scheduled job with a test that advances the clock; contract expiry cascades in the same transaction as the status change.
- **Rates drift back onto the title.** Titles carry *default* rates for prefill only; the contract's rate is authoritative and the API never reads a title rate at pay time (a test asserts no payroll-facing endpoint returns `job_title_grade_rate`).
