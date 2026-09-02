# Phase 1 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 175–231 | §2.3 module map | `org` and `identity` are kernel modules; every other module's foreign keys point at them |
| 297–320 | §3.2.1 org & commercial | `client` `commercial_contract` `site` `department` `work_package` `price_list` `price_list_item` with the PRD's comments (dated departments, packages as the billing key) |
| 320–353 | §3.2.2 identity | `person` `person_identifier` `employment_contract` `job_title` `grade` `person_merge` — the columns, the `UNIQUE(kind, value, scope, period)` rule, "rates live HERE" |
| 870–920 | §3.2.9 IAM | `delegation` and `external_user_link` (this phase); the realm and scope rules the kernel already enforces |
| 920–955 | §3.3 invariants | `INV-8` (no name joins, no free-text verdicts), `INV-17` (asserted in phase 5, PD-14), `INV-10` applies to every new table |
| 955–969 | §3.4 temporal model | validity ranges on contracts, departments, price lists, identifiers |
| 969–995 | §3.5 identity resolution | the `resolve()` algorithm verbatim; validity on `entry_date`; badge uniqueness only within `(kind, scope, period)`; foreign candidates are evidence, not verdicts |
| 1221–1261 | §5.1 identity & contracts | multi-contract as the normal case; the attribution chain (phase 3 runs it, this phase stores `device_work_code`); merge semantics; lookups; field onboarding; structured dates; no trainee entity; fingerprint-exempt as a rule |
| 1963–1994 | §5.8 users, permissions, audit | eight roles; sensitive operations; the external lifecycle (provisioning, re-verification, offboarding, cascade, delegation as dated cover); the error-handling table |
| 2073–2098 | §6.1 admin screens | rows A-1…A-6, A-13, A-18 |
| 2098–2113 | §6.2 employee screens | rows E-1…E-8 (E-9, E-10 are phases 8 and 5) |
| 2282–2293 | §7.3 security and permissions | realms; field visibility per role; scopes as a mandatory predicate; audited reads; the matrix suite "ships with P1" |
| 2436–2452 | §8.5 layer 5 | the authorisation matrix generated from the role/scope/field matrix, gate P1 |
| 2452–2528 | §9 delivery plan | the P1 row (line 2498) and gate |
| 2613–2627 | §12.1 identity, org & access endpoints | the nouns: persons, contracts, identifiers, merge, clients/sites/departments/work-packages, users invite/deactivate/reverify, delegations |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 65–73 | §3.1 entity model | the client → contract → site → department chain; contract as the pay-bearing unit; the ID mapping table; "rates live on the contract" |
| 103–124 | §4.1 employee master & contracts | `FR-EMP-1`…`FR-EMP-16` with evidence and confidence; `FR-EMP-9` disbursement fields; `FR-EMP-13` structured dates; `FR-EMP-14` no trainee entity |
| 263–267 | §4.9 users, permissions, audit | roles, scopes, field visibility, sensitive operations |
| 462–477 | §10 Group A cases A1–A10 | the acceptance tests of this phase, with their corpus sources |
| 654–667 | §13 inferred requirements (IR-1) | one SS subscription per person — why `person.ss_registered_wage` and `ss_enrolled` live on the person, not the contract |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 41–46, 53, 58 | A-1…A-6, A-13, A-18 rows |
| `docs/screens.md` lines 66–73 | E-1…E-8 rows; E-7/E-8 are **Touch** (≥44 px, `text-sm`, one primary action) |
| `docs/screens.md` lines 14–20 | device classes and the cross-cutting constraints |
| `design-guidelines.md` DS-54, DS-55, DS-59 | touch targets, F3/keyboard hints, locked-record treatment |
| `app/AGENTS.md` (rewritten in phase 0) | what a wiring task may touch |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | What | Where it lands |
|---|---|---|---|
| 103–118 | §2.4 companies | one system, the company dimension reserved | `legal_entity_id` on every new table |
| 164–169 | §4.4 quotations | quotation → contract → billing rate chain | `commercial_contract.quotation_id NULL` reserved; entity in phase 7 |
| 220–227 | §5.4 tags | tags on the **contract**; attendance type is a mandatory contract field, never a tag | `employment_contract.tags`, `tag_membership(subject_kind = contract)` |

## Prototype code to wire

| Path | Notes |
|---|---|
| `app/src/pages/admin/A01Clients.tsx` (367 lines) | page-local `CONTRACT_VERSIONS` becomes the successor chain from the API; special-period face and holiday recognition read-only until phases 2/7 |
| `app/src/pages/admin/A02Sites.tsx` (315) | page-local `Department` type maps 1:1 onto `department`; close drawer → `closed_on` |
| `app/src/pages/admin/A03WorkPackages.tsx` (235) | KPI budget/consumed stay zero until phase 7 |
| `app/src/pages/admin/A04PriceLists.tsx` (288) | matrix view over `price_list_item` |
| `app/src/pages/admin/A05JobTitles.tsx` (248) | `GRADE_MULT` projection replaced by `job_title_grade_rate` rows |
| `app/src/pages/admin/A06Lookups.tsx` (293) | `SideTabs` per lookup domain → one hook per lookup |
| `app/src/pages/admin/A13Users.tsx` (333) | `DEFAULT_MATRIX` replaced by `role_permission` + `field_visibility` from the API |
| `app/src/pages/admin/A18ExternalUsers.tsx` (378) | reps tab wired; delegations tab keeps a phase-6 hint |
| `app/src/pages/employee/E01EmployeeList.tsx` (256) | F3 handler stays; `EMPLOYEES` → `usePersons()` |
| `app/src/pages/employee/E02EmployeeFile.tsx` (523) | `SideTabs`: identity · identifiers · disbursement · documents · tags |
| `app/src/pages/employee/E03ContractLinking.tsx` (562) | the reference implementation for concurrent contracts |
| `app/src/pages/employee/E04IdMapping.tsx` (310) | `UNRESOLVED_BADGES` → `unresolved_badge_sighting` |
| `app/src/pages/employee/E05DuplicateMerge.tsx` (289) | `DUPLICATE_CANDIDATES` → `/persons/merge-candidates` |
| `app/src/pages/employee/E06FinancialAccount.tsx` (266) | wired to the empty-but-real endpoint |
| `app/src/pages/employee/E07FieldOnboarding.tsx` (311), `E08Mobilization.tsx` (303) | touch screens; the four-step onboarding and the batch grid |
| `app/src/data/core.ts` (`SITES` `CLIENTS` `JOB_TITLES` `GRADES` `NATIONALITIES` `BANKS` `DISBURSEMENT_CHANNELS` `EXCHANGE_HOUSES` `ALLOWANCE_TYPES` `USERS` `ROLES` `TAGS`) | seed sources (now in `packages/seed-data`) |
| `app/src/data/employees.ts` (`EMPLOYEES` 240 rows, `DUPLICATE_CANDIDATES`, `UNRESOLVED_BADGES`, `FEATURED`) | seed sources for persons, contracts, identifiers, duplicates, sightings |
| `app/src/data/billing.ts` (`PRICE_LISTS`, `PRICE_ROWS`, `WORK_PACKAGES`, `NON_LABOR`) | seed sources for price lists and work packages; non-labor kinds only (items are phase 7) |

## Analysis and corpus (evidence for the group A fixtures)

| Path | Use |
|---|---|
| `analysis/excel-05-analysis.md` | Cementra 5 (A3, A5, A7), Cementra Other 5 (A2), Shutdown (A6, A8, A9) — the rows the witness fixtures reproduce |
| `analysis/excel-07-analysis.md` | Cementra Other 7 (A2 rate swap, A4), Tadamon SITE (A10), FILO/BioTime ID spaces (A1) |
| `analysis/verification-analysis.md` | the override ledger; A9's −313.33 |
| `docs/files-sent-from-them/` | the original workbooks, opened only through the venv (`verification-scripts-need-venv` memory) |
