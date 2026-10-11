# Code-field refactor («الرمز» removal) — final report

Owner order: 10 Oct 2026. Integration branch `issues/code-refactor` (worktree `lanes-codes/wt-int`), NOT on main.
Rulings: `docs/plans/code-field-refactor/RULINGS.md`. Decisions: PD-724…PD-733 (PD-121, PD-500, PD-578 marked amended).
Implementation: Codex gpt-6-luna/high lanes L0–L8. Real-UI QA: luna/max lane L9. Main sync: luna/high lane SYNC.
Orchestration, review, gates and merges: Claude.

## 1. Removed fields

| Entity | What replaced the code | Lane, migrations |
|---|---|---|
| leave_type | `kind` enum (annual, sick, bereavement, unpaid, other). Sick tiers, SS eligibility and rest week read `kind` (PD-725). | L1 · 1200, 1201 |
| reason_code (user code) | Reserved reasons get a hidden `system_key`. Ordinary reasons are named only. The negative-net decision is stored explicitly (PD-726, PD-727). Timesheet imports match by Arabic name (PD-728). | L2 · 1210, 1211 |
| tag | Rules target tag ids. Readiness is marked by `system_kind` on A-16, so tag create works again (PD-733). | L3 · 1220 |
| job_title, contract_type, bank, allowance_type, settlement_category, non_labor_kind, exchange_house, shift_type | Names, with live-name guards. Shift name guard: a site name may not duplicate a catalogue name. | L4 · 1230, 1231 |
| price_list | `series_id` lineage (PD-730). | L5 · 1240, 1249 |
| commercial_contract.code | `series_id` plus the optional, editable «رقم العقد» (`contract_number`) (PD-729). | L5 · 1240 |
| invoice_template, non_labor_item | `series_id`. The contract-pointer path no longer falls back silently to the empty layout (PD-731). | L6 · 1250, 1259 |
| department | `series_id` plus an explicit «إعادة فتح القسم» (PD-732). | L7 · 1260, 1269 |
| client, site, site_profile | Names, unique per scope. The tablet must choose its site (PD-733). | L8 · 1279 |
| — | `search_path` pinned on the three new trigger functions (RE-014). | 1280 |

Each dropped UNIQUE code became `UNIQUE (<scope>, lower(btrim(name_ar))) WHERE <live>`. Every collision is a handled 409 that names the name in Arabic. Seed ids are unchanged.

## 2. Retained identifiers and why

| Identifier | Why it stays |
|---|---|
| `roster_pattern.code`, `cycle_definition.code` | Client vocabulary (A1, MHD1, KK…). PD-628 regeneration identity. |
| `grade.code` | The letter is the grade's label. |
| `nationality.code` | ISO-3166 alpha-3 standard. |
| `client_roster_declaration.declared_shift_code` | The client's own vocabulary and the import's natural key. |
| legal_entity, role, permission, rule_template codes | System constants with no user form. |
| Commercial contract «رقم العقد» | Owner Q1: an optional label with no linking role. |
| Device work codes, document/PO/voucher numbers, enums, error codes, `bank.swift` | External or system identifiers. |

## 3. Migrations 1200–1280

1200 leave kind · 1201 drop leave code · 1210 reason system keys + decisions + suspense FK · 1211 ambiguous-reason refusal ·
1220 tag ids + readiness · 1230 drop lookup/shift codes + name guards · 1231 lookup usage indexes · 1240 contract and
price-list series · 1249 drop price-list code · 1250 template/non-labour series · 1259 drop billing-catalogue codes ·
1260 department series · 1269 drop department code · 1279 drop client/site/profile codes · 1280 pin trigger search_path.
Every data-rewriting migration RAISEs on rows it cannot map. On 10 Oct, read-only checks against tajwal_dev and tajwal_fresh found no rows that would make any migration raise.
Main's 1191 and 1192 sort before them and touch no code column.

## 4. Tests run

- Per-lane gates (L1–L8): contracts build, api/app/root typecheck, contracts tests, e2e typecheck, lint vs baseline, and grep-built api spec lists (L8: 505 files) plus app specs. Every merge was re-gated on the merged tree.
  - L8 merged tree: 548/549 api spec files and 36/36 app spec files. The one failure was inv-06, pre-existing.
- Full suites on wt-int @ 61415ca9:
  - api: 774 of 778 files passed (1 skipped), 8,787 tests passed.
  - app: 155 files, 2,339 tests, all passed.
  - contracts: 15 files, 354 tests, all passed.
  - Failures: inv-06 and dev-seed-historical-witnesses, both pre-existing on main. The third failure, pg-restore-search-path, was a refactor regression, fixed in 1280 and green afterwards.
- runtime-subject flake: settled as a pre-existing PD-148 leak on main.
  - `run-appends-leave-and-allowance-lines` leaves `legal_entity.ot_authorization_gate_from = 2027-01-01` without restoring it. When it runs earlier on the same worker DB, the reader returns `rule_id: null`.
  - Reproduced on base and on integration.
  - Test-only fix: 61415ca9.
- Final full suites on wt-int @ 37c70d17, after the main sync (fresh DB `tajwal_test_codes_int2`):
  - api: 781 of 784 files passed (1 skipped), 8,836 tests passed. Contracts: all green.
  - api failures, both on main as well:
    - inv-06.
    - `test/fixtures/p6/fixtures.spec.ts` "signs and completes the sheet…" (ApprovalChainMissing, invalid department chain). It fails identically on plain main 120d54be, from main's own approval-chain work.
  - app: 1 render-smoke failure, from an L9 required-testid entry for A-6 controls that only exist inside a dialog. Fixed in the next commit; render.test 88/88 afterwards.
- Real-UI QA (L9): see §6.

## 5. Before/after comparison

- Paired captures used the seeded @1190 template (`tajwal_eq_base_tpl`).
  - Base: wt-L0, the unmodified code plus the harness.
  - After: wt-int @ ff08fc64.
- Coverage: payroll runs for every department and month, billing, leave balances (three as-of dates), price lists, contracts, departments and non-labour items.
- Results:
  - b13 vs b14 (base vs base): **0 differences**.
  - b13 vs a6 and b13 vs a7 (base vs after): **0 differences**.
- One discarded base capture, b12, ran while a sibling base build was rewriting wt-L0's `dist`. It showed a `ClassificationIncomplete` refusal and 28 fewer leave-balance rows. That is a base-side environment artefact; the after captures never showed it.
- **Re-check after the main sync** (§7), same template:
  - Base: main @ 120d54be (worktree `wt-main`).
  - After: wt-int @ 37c70d17.
  - m1 vs m2 (base vs base): **0**. m1 vs a8 (main vs refactor): **0**.

## 6. Real-UI verification (L9)

- **Scope:** 19 cases on an isolated stack (`tajwal_qa_codes`, API 3430 / app 5430) at 257a397a, run under the owning roles (U-152, U-133, U-104, U-140).
- **Result:** **16 PASS, 2 product findings, 1 environment block.**
- **What passed:**
  - Client, site, department, price-list, lookup, leave-kind, tag and reason create flows, with no code field anywhere.
  - Every duplicate-name refusal, and archive-then-reuse.
  - Contract number: optional, inherited by the successor, used in labels.
  - Rule-editor pickers: tag condition stores the id; grade shown as «المسمى · الحرف»; SLA role is a picker.
  - Shift name and window; B-3 in-force rate; B-2 picks the contract's template by default; E-1 tag filter.
  - T-5 import accepts the Arabic reason name and refuses `RC-03`.
  - P-4 negative-net dialog opens with no decision selected.
  - T-10/T-11 tablet waits for its site; client names show in every cross-client site picker; A-11 clone names.
- **Product findings:**
  1. The A-2 same-name department refusal did not name the department. This was ours (L7). **Fixed** in c3a740dc with a red→green spec.
  2. A-4 «نسخ إلى قائمة جديدة» on a list with an all-grades row returns 500. **Not ours: pre-existing on main** since 86175349 (23 Sep, P7-T08).
     - Cause: the copied item id is `md5(… || grade_id || …)`, and NULL `grade_id` makes the id NULL.
     - The same derivation exists in the quotation path and the per-item insert.
     - Proposed fix: `COALESCE(grade_id, '')`, with a regression spec. Needs a separate go.
- **Environment:** the full action smoke needs a C1 attendance alias, and the admin-roster smoke requires a `tajwal_qa_*att*` database name. Neither exists on this clone. Targeted smokes for the touched actions passed.
- **Actions and testids:** new shared actions a16, b3, b4, e1, t10, t11, plus probes on 17 screens. The app changes are testids only, confirmed by a testid-stripped diff. Merged as 90212542. Metrics row added to `qa/QA-PERFORMANCE-BENCHMARK.md`.

## 7. Main sync

Main moved from 5faacc3e to 120d54be (27 commits: PD-720…723, migrations 1191 and 1192) while the refactor ran.

- **SYNC lane** (luna/high, branch `issues/code-sync`, e29e0bca) merged main into the refactor.
  - Resolved conflicts: A-6 page and action, A-7 action, ACTIONS.md. I resolved DECISIONS.md myself: main's PD-720…723 first, then ours renumbered PD-724…733.
  - Ported main's new code to the refactored schema: the scope read-model spec's site/department inserts, and the smoke reads for category, leave type and T-7 site.
  - Lane gates: 145 api spec files and 9 app spec files green.
  - I reverted the lane's unrequested rename `LookupCodeExists` → `LookupNameExists`/`NationalityCodeExists` (an API contract change). The new nationality-duplicate regression stays, asserting the existing code.
- **Merged into wt-int as 37c70d17**, after resolving the L9-vs-main overlaps:
  - A-6 testids unified on main's strings through `TESTIDS.a6`.
  - A-7 tier-table fix: main's version.
  - L9's A-7 inspection now awaits main's async helper.
- **Main is now an ancestor of the integration branch.** Landing is a fast-forward while main stays at 120d54be.

## 8. Risks and residue

- GitNexus detect-changes against main 120d54be (synced tree): **critical**. 433 files, 1,914 symbols and 418 affected flows, which is the breadth of the refactor (before the sync: 417 files, 1,660 symbols). The paired capture and the full suites are the mitigation.
- Every existing billing run's snapshot hash changes once (series_id replaces code). The first re-run of an unchanged month creates one new run version; history and invoiced lines are untouched (PD-730).
- Out of scope, reported:
  - The bank payment file prints `bank_id` and omits SWIFT; it needs the customer's bank format.
  - legal_entity code→id resolver plumbing (about 108 reads; 29 of 58 active rules target `legal_entity='TAJWAL'`).
  - `queue_sla.by_kind.*.notify_role` is still free text.
  - The tag_membership department/record subjects are not projected.
- Pre-existing on main:
  - The A-4 all-grades clone 500 (§6).
  - The p6 fixture approval-chain failure (new on main since PD-720…723).
  - The payroll-start race: 500 duplicate key `day_classification_record_unique` on GAS التشغيل.
  - INV-6: `toFixed` in negative-rest-gap.ts.
  - The dev-seed-historical-witnesses failure.
  - The PD-148 gate leak in run-appends-leave-and-allowance-lines. Its victim is fixed; the leaker still leaks.
- Docs: docs/ops-guide and training lessons still mention codes in places.
- Landing needs the owner's go:
  - merge to main;
  - migrate tajwal_dev to 1280 and reseed (permissions are unaffected);
  - push.
