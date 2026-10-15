# Maint May 2026 — findings and candidates

Existing G-ids are cited in the shared gap register. Orchestrator assigned: E-3 allowance void = **G-82**; E-9 second opening entry = **G-83**; leave entitlement never credited = **G-84**; client inputs = **G-85**. No shared GAPS/COVERAGE file was edited.

## Candidate — E-3 cannot void or correct a mis-keyed allowance from its start date

**Observed.** N16 had one personal allowance row for 100 JOD from 2026-05-01. The scoped HR E-3 end action was submitted with `effective_to=2026-05-01`; the API refused it with HTTP 422 `ValidationFailed`, field code `before_allowance_start`, message `an allowance may not end before it started`, and detail `effective_to must be after the allowance's valid_from (2026-05-01)`.

**Code fact.** `app/src/pages/employee/E03ContractLinking.tsx` renders dated amend and dated end actions for an allowance row; it has no void action. `api/src/kernel/identity/contract.service.ts` (`endAllowance`) requires `effective_to > valid_from`. **G-82**: a mis-keyed allowance cannot be voided or corrected from its start.

**Disposition.** The orchestrator approved **WORKAROUND ALLOW-VOID**. A guard confirmed `current_database()='tajwal_qa_maint05_202605'`; one transaction then deleted only N16's row ID `01M4Z554MCDCBR7DDCEGP3J5WZ`, conditioned on N16's contract, `scope='personal'`, `amount=100`, `valid_from='2026-05-01'`, and `valid_to IS NULL`. No other row was deleted. N15's 100 JOD personal row remains. N15 and N16 each still have one contract version.

**Evidence.** [Correction action](data/stage2-personal-allowance-correction.json); [before/after row read-back](data/stage2-allow-void-readback.json); [both final contracts](data/stage2-allow-void-contract-readback.json); [guarded SQL output](sql/stage2-allow-void-output.txt); E-3 refusal and N15 allowance screenshots under `screenshots/stage2-e3-…`.

## Leave opening order lesson and candidate gap

**Input-order error.** The 14-day sick opening amounts belonged in the same entity E-9 batch as the advance plans, before posting. The run posted the advance batch first with no sick balances. Once posted, E-9 auto-selected that batch and could not open a second one. Record the lesson: prepare all leave/advance opening plans before posting the entity batch.

**Observed refusal.** The E-9 page with no `batch` query selected `MAINT05-MAY26-OPENING-ADV` (posted, 77 plans); the open-batch form was absent. The same batch endpoint used by the form, called as scoped HR `QA-MAINT05-HR`, returned HTTP 409 `OpeningBatchPosted`:

- Arabic: `رُحّلت دفعة الأرصدة الافتتاحية — استخدم مسار الفروقات للقيود اللاحقة`
- English: `an opening balance batch has posted; use the adjustment path for later entries`

The named `POST /api/leave-balances/opening` path was tried once as scoped HR for N01's 14-day request and returned the same 409 before writing a balance. **G-83**: E-9 cannot accept any opening entry after the entity batch posts; the 409 names an «adjustment path» that does not exist for leave balances.

**Code facts for the broader entitlement gap.** `requests.service.ts` `currentAvailable` sums `leave_balance` rows. `balances.service.ts` writes such rows through E-9 `opening()` and `direct_grant` types; `annual_grant` in `list()` is only a projection and does not persist an entitlement. The leave-opening controller refuses `opening()` with `OpeningBatchPosted` after the entity's batch posts. **G-84**: statutory sick/annual entitlement is never credited to `leave_balance` (orchestrator check: the only writers are `insertBalanceOpening` via E-9 `opening()`, request movements, and the `direct_grant` adjustment in `requests.service.ts`; no accrual writer exists), so a contract added after the entity E-9 batch posts can never get a balance. The blocked path is reproducible; a later-added contract was not created for this run.

**Disposition — WORKAROUND LEAVE-SQL.** Approved guarded SQL in the working Maint database verified the current database name and inserted one sick `leave_balance` row for each of N01/N07/N16/N23. The shape matches `opening()`'s fields: `id, legal_entity_id, person_id, leave_type_id, as_of, opening_days, accrued, taken, adjusted, available, contract_year_anchor, source, reason_code_id`. Each row uses the default Tajwal entity, `as_of=2026-01-01`, `opening_days=14`, `available=14`, `source='opening'`. The schema offers no free-form QA label column; the SQL/evidence and scope file carry the workaround label. The script captured the target DB and all target rows before and after; it refuses if the DB is not exactly `tajwal_qa_maint05_202605`.

After the insert, owning HR approved the 14 pending P-5 requests. All 18 requests are approved; none remain pending. Aggregating the 14-day opening with the approved request rows leaves N01 8, N07 11, N16 8, and N23 11 days available. N07 used REF's three whole-day fallback requests because P-5 has no partial-hour field. Sick-date queue read-back found no absence-like item. The A-7 carry-over workaround was not needed for this SQL opening.

**Evidence.** [E-9 workbench/API response](data/stage2-e9-second-batch-api.json); [locked adjustment-path response](data/stage2-e9-leave-opening-adjustment-path.json); [guarded before/after SQL](sql/stage2-leave-sql-workaround.sql) and `sql/stage2-leave-sql-workaround-output.txt`; [approval and final request/balance read-back](data/stage2-sick-approvals.json); [corrected world](system/world2.json); [world2 snapshot](snapshots/tajwal_qa_maint05_202605_snap_world2.json).

## Existing G-55 reproduced

N12 worked 9 h on scheduled-rest date May 12 and N18 worked 11 h on May 8. The independent written-rule oracle counts 11/22 and 19/21 days; persisted monthly completion corresponds to 12/22 and 20/21. The calculator's `isWorked()` counts a record on a rest-kind day in the numerator, while monthly `isAvailable()` includes only scheduled work days (`api/src/money/payroll/templates/rest-proration.ts`). N12's folded Basic is 2.3460411 JOD above the written rule and N18's is 4.6082949 JOD above it; N18's tax is 0.2303951 JOD higher downstream. See [rest quantities, dates, and line ids](data/stage2-maint05-rest-completion-readback.json) and [comparison](compare/comparison.md#existing-g-55-monthly-br-6a-counts-off-pattern-rest-work). This is the existing monthly behavior in G-55, so no new id is proposed.

## Social Security pot — orchestrator reclassification (not G-48)

The lane read this as existing G-48 («pot = earned pay»). Orchestrator read-back on `tajwal_qa_maint05_202605_snap_computed_r2` disproves the product claim:

- 36 of 39 enrolees have `pot = person.ss_registered_wage`; only N11 (600 → pot 1,000), N29 (300 → 1,280) and N31 (4,000 → 2,000) differ, and no `override_id` is set on any row.
- Every trace cites `ss_policy` rule `01M4Z67P0J93G58S0XATWJQFQ3` (scope level 3, site-targeted), materialised from the seeded rule set «Site profile — MAINT» (`ec2e75169f212117d9a8ef5686`) by A-11 apply-profile. Its parameters are `pot_source = full_salary`, `day_threshold = 15`, `threshold_operator = gt`. `assessment.service.ts` (§2.9 POT) then takes the primary contract's `pay_rate`, as written.
- That profile is exactly the workbook's BK formula (`C × 7.5 %` when the day count is > 15). The three BK cells are raw typed values (N11 45, N29 22.5, N31 300), i.e. per-person exceptions. The product path for such an exception is a per-person SS override (`override.pot`), which this run did not enter. **Class: input.** The P-8 ceiling (3,733) would cap N31's 4,000 at 280.
- Unlike Tadamon's G-48 read-back, each differing row records `pot_warning` (`pot_below_actual` / `pot_above_actual`), so the warning half of G-48 does not reproduce on this build.
- Same root cause for Tadamon: on `tajwal_qa_tadamon_202607_r2_snap_final` all 9 covered assessments resolve to a scope-3 `full_salary` rule. G-48's register entry is updated accordingly.

System SS total 1,758.00 vs BK 1,804.50 (−46.50 = N11 +30, N29 +73.50, N31 −150).

## Existing G-79 reproduced

Approved positive P-7 lines are absent from the sequence-2 taxable base even though the active definition lists `settlement_component`. N13 +18.75 is excluded (base 918.0442; tax 8.4022 vs 9.3397 including it). N37 +33.8542 is excluded (base 1,080.2944; tax 16.5147 vs 18.2074 including it). N32 +12.50 is also excluded but produces no current tax due to the exemption. Negative N35 −200 and N38 −12.9032 are included. The [five tax/P-7 trace pairs](sql/stage2-maint05-tax-ss-readback.json) and [comparison](compare/comparison.md#existing-g-79--positive-p-7-settlement-omitted-from-taxable-base) reproduce existing G-79. No new id.

## Harness/input limitations, not new product findings

- The shared P-7 action accepts/persists at four decimal places. N37 is +33.8542 against source +33.85416666666663; N38 is −12.9032 against source −12.903225806451612. Amounts display identically to cents. The residual is source precision vs supported storage scale.
- The first P-7 verifier expected a pending request's amount on the settlement line; pending proposals store the requested amount on `adjustment_request.amount` and have a zero payable line until approval. The run-local verifier was corrected, resumed the same five proposal IDs, and no duplicate proposals were created. All five were checker-approved before sequence 2.
- One T-2 sheet-materialization action returned `UI_FEEDBACK_MISMATCH`; its later readiness/database read-back found the sheet. The mismatch was harness; no sheet data was lost.
- No shared action was added or changed in this delta; existing actions and run-local adapters were used. No product/API/contracts code was changed.
