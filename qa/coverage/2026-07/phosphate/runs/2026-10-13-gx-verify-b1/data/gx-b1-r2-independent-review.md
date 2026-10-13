# GX-B1 R2 independent oracle and role review

Read-only review of the integrated G63/G58/G59 source and the existing QB1 run inputs. Read-only SQL was run against the immutable QB1 pre-P2 and post-P2 snapshots to confirm source allowances and the stored rest-proration detail. No UI write, source edit, process start, or test mutation was performed for this review. This note supplements the original independent oracle; it does not replace the recorded pre-merge refusal.

## G63 expected result

The recorded pre-merge QB1 readback has 160 attendance rows, all 160 classified and client-final, each stored at system ruleset version 1 while the effective version is 2. The classifier version is 2 on both sides. The old P-2 refusal (`missing=0, stale=160`) is the expected defect repro for the pre-1282 build.

Migration 1282 implements the PD-702 preservation rule in `client_final_attendance_day()` and `classification_coverage_facts()`. The SQL day predicate matches `kernel/approval/client-final-attendance.ts`: it requires the completed latest approval instance, a final `client_rep` station, and no newer non-superseded approval attempt. Final classified rows do not become stale from system-rule/classifier version drift, changed payable seconds, or an outstanding projection refresh; a missing classification remains a gap. The materialized day-key CTE evaluates the shared final-approval predicate once per distinct department/date rather than once per attendance row.

Therefore, **after the integrated 1282 migration is applied**, the existing QB1 snapshot should report `missing=0, stale=0, halted=0, client_final_preserved=160` for this 160-row cohort and permit the first July audit run. The preserved count is specifically the rows with classifier/ruleset version drift; it does not count final rows preserved only for seconds/refresh drift. This is a source-and-regression-test expectation, not a post-merge QB1 result. Do not alter the final classification rows to get there. The G63 regression asserts payroll starts and retains the stored classifications, and the close-blocker read no longer includes `classification_missing`.

Stage-A/readback counts are 31 distinct completed July daily sheets. Do not equate the 160 attendance-row joins with 160 approval instances.

## R2 first-audit pricing adjudication

The R2 first audit completed as audit v1/sequence 1, with 11 of 11 slips and no halt reasons (`r2/data/gx-b1-r2-first-p2.json`; line-level SQL readback is `r2/sql/1791909015428-gx-b1-first-p2-all-cohort-slips-and-lines.txt`). The expected amounts are now rebuilt by the standalone calculator at `r2/scripts/gx-b1-r2-independent-calculator.py`, using only the raw pre-P2 source readback at `r2/data/gx-b1-r2-independent-source.json`; its output is `r2/data/gx-b1-r2-independent-expected.json`. No payslip/run/settlement values are calculator inputs. These are written-rule comparisons, not Excel verdicts for excluded/open-owner aliases.

The final QB1 snapshot has the written Phosphate rest matrix active: monthly `1.5000`, shifts `1.2500`, daily `1.0000`, targeted by site and attendance type; the owner-ruling tax disable is also active. No additional convention write is needed after that snapshot. All amounts below are JOD. OT is `0.0000` because the classified overtime lacks required authorization; no leave request overlaps July in the audited inputs. Social-security lines are person-level employee deductions, and employer display lines do not reduce net.

| Alias | Basic | OT | Rest | Leave | Allowance | Employee SS | Advance | Net | Adjudication |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| E04 | 958.2580 | 0.0000 | 420.6353 | 0.0000 | 0.0000 | 74.2650 | 0.0000 | 1304.6283 | Written rule matches after correcting old oracle proration; fixture-excluded from Excel equality. |
| E05 | 1107.5649 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 87.7500 | 0.0000 | 1019.8149 | Fixture-excluded from Excel equality. |
| E12 | 729.9240 | 0.0000 | 122.5118 | 0.0000 | 0.0000 | 56.8500 | 0.0000 | 795.5858 | Open owner question; observe only, no workbook verdict. |
| E16 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | Written-rule match. |
| E18 | 938.8788 | 0.0000 | 221.4318 | 0.0000 | 0.0000 | 70.9200 | 0.0000 | 1089.3906 | Open owner question; observe only, no workbook verdict. |
| E20 | 656.6615 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 58.5075 | 0.0000 | 598.1540 | C16; fixture-excluded from Excel equality. |
| E25 | 550.5053 | 0.0000 | 0.0000 | 0.0000 | 50.0000 | 71.6625 | 0.0000 | 528.8428 | Personal allowance is present in the source snapshot; fixture-excluded from Excel equality. |
| E27 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | C24; open owner question, observe only, no workbook verdict. |
| E37 | 832.6758 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 65.4375 | 0.0000 | 767.2383 | Fixture-excluded from Excel equality. |
| E39 | 745.4011 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 74.7600 | 0.0000 | 670.6411 | No July leave request in audited input; fixture-excluded from Excel equality. |
| E40 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 485.0000 | 0.0000 | 400.0000 | 85.0000 | Existing person-scope allowance and due instalment; attendance remains zero. |

For overtime, each source day's `actualSeconds - basicSeconds - restDaySeconds - holidaySeconds` equals its `unauthorisedOvertimeSeconds`; the independently derived authorized residual is zero for all 11 aliases. The active authorization policy requires authorization, so the written-rule OT line is zero. The source contains no July leave requests and no July holiday seconds, so leave and holiday-allowance lines are zero.

Three corrections explain the old expected/actual deltas:

1. **E04 proration:** the old oracle used `25/26` and excluded worked rest days from the numerator. The standalone calculator reconstructs the Saturday-start weekly buckets directly from the pre-P2 daily classifications and dated roster: `3/2, 7/6, 7/6, 7/6, 5/6`; `Σworked=29`, `Σavailable=26`, so the written weighted weekly ratio clamps to `1.0`. This is BR-6a/FR-FRI-6: recorded work on rest days adds to worked days but never availability. The independently derived roster gap is 144,000 seconds; basic is 958.2580. The separate stored R2 entitlement record agrees as corroboration only. The 70.2333 rest-work hours price at the written monthly multiplier 1.5 to exact 420.6353629… and truncate to 420.6353.
2. **Line truncation:** the old oracle used half-up rounding for several 4-dp values. PRD-INV-6 requires truncation toward zero at the payslip line, then `TRUNC(net, 2)` only at settlement. The actual 4-dp values for E04 rest, E12 rest, E18 basic/rest, E20 basic, E25 basic, E37 basic, and E39 basic are therefore the written-rule results; the prior `+0.0001` candidates are not product discrepancies.
3. **Personal allowance input extraction:** the source snapshot `tajwal_qa_gx_b1_snap_final` contains active July `contract_allowance` rows with `scope=personal`: E25 `50.0000`, E40 `485.0000`. The earlier input-audit query joined `allowance_type` with an inner join; both rows have a null `allowance_type_id`, so that query dropped them and incorrectly reported empty allowance arrays. The allowance calculator consumes the row's scope/amount directly. Treat the omission as an incomplete input-audit extraction, not a product defect. These are flat personal allowances, not G58 general allowance windows; no split general allowance was configured for this cohort.

G19/G20 per-version oracle, using the corrected first-audit baseline:

| Alias | Baseline net | Pending request | Approved effect | Edited after approval | After renewed approval | After cancel |
|---|---:|---:|---:|---:|---:|---:|
| E20 (C16, source SALARY row 46) | 598.1540 | −102 leaves net 598.1540 | net 496.1540 | prior approved −102 remains effective until reapproval | baseline plus the newly approved signed amount | baseline 598.1540 |
| E25 (second person for the DERIVED positive item) | 528.8428 | +X leaves net 528.8428 | net 528.8428 + X | prior approved +X remains effective until reapproval | baseline plus the newly approved signed amount | baseline 528.8428 |

Use the amount actually chosen for `X` in the run evidence. For every subsequently offered kind (`audit`, `post_audit`, `payment`) and one recompute of the same kind, the latest slip's net is its written-rule baseline plus each active approved signed adjustment exactly once. A pending edit still contributes the last approved amount; an approved edit replaces that amount; cancellation contributes zero on the new/latest slip. Previous versions remain readable with their own line and P-3 shows no duplicate adjustment delta. The adjustment carry rule selects the latest preceding computed same-person/contract/period slip, skips failed versions and empty halted shells, and stops at frozen PAYMENT. If a halted version arises naturally, use that same rule; do not fabricate one.

G59 has a real July recovery to follow without synthetic income. The input snapshot shows **E40 has a JOD 400 instalment due, `posted=false`, `recoveryStatus=none`**. The first audit posts one `advance_repayment` line for `400.0000`. The person has zero classified July attendance but a source-backed personal allowance of `485.0000`, so expected capped recovery is `min(400, 485)=400`, producing net `85.0000`. Verify exactly one recovery on the latest slip after every recompute and retain each previous version; do not add any derived earnings or alter the source inputs.

## Owning personas (never super-admin)

- P-7 maker: `QA-GX-QB1-PAYROLL` (`payroll_accountant`). Use `QA-GX-QB1-HR` (`hr`) as the different checker. Both roles have `payroll.settlement_component.write`; `hr` has `payroll.override.approve`, while `payroll_accountant` is denied it. The component service also rejects the same actor with `SameActor`.
- P-11 close: default seeded `close_policy` explicitly names `payroll_accountant` as proposer and `hr` as approver, matching the disjoint permission matrix. Use the QA payroll persona to propose and QA HR to approve.
- Authorized reopen: `payroll.period.reopen` is granted to `project_manager` (and super-admin); HR and payroll accountant are denied. Never use super-admin. U-140 is the owning `project_manager` with legal-entity/site grant and the reopen permission. The controller/service scopes the reopen check by legal entity; there is no client-scope requirement, so the absence of a matching client grant does not block this route. QB1 §7 requires both the August target-period correction and the authorized July reopen subcase; they are not alternatives.

## Source basis

## Calculator graph boundary

No product function was changed. The new QA calculator target was absent from GitNexus (`risk=UNKNOWN`, target not found); a text search found no pre-existing caller/reference, so the calculator remains a standalone run artifact. The existing production `createRestEntitlementCalculator` has an exact upstream impact result of `HIGH` (five affected symbols: one direct, two at depth 2, two at depth 3; Payroll, Run, and Allowances modules; no execution process reported). The index was 62 commits behind, so the empty process list is only a graph result and not evidence that a production change would be isolated. The production calculator was not edited.

- Integrated `issues/gx-integration`: migration `1282_client_final_classification_coverage.sql`, `kernel/approval/client-final-attendance.ts`, `operations/classification/coverage.ts`, and regression `client-final-payroll-freshness.spec.ts`.
- `api/db/seed/qa/users.ts`, `api/db/seed/p6/close-policies.ts`, `api/test/authz/matrix.ts`, `api/src/money/payroll/payroll-period.controller.ts`, `api/db/seed/accounts.ts`, and `api/db/seed/p1/users.ts` for actor/role/scope mapping.
- `lanes-gx/adj/REPORT.md` for G19/G20/G49 behavior; `lanes-gx/intfix/REPORT.md` for G49 recovery ownership across interrupted and cross-kind versions.
- Existing QB1 data: `gx-b1-independent-inputs.json`, `gx-b1-independent-oracle.json`, `gx-b1-classification-alias-root-cause.json`, `gx-b1-convention-activation.json`, and the read-only `tajwal_qa_gx_b1_snap_final.json` manifest.
