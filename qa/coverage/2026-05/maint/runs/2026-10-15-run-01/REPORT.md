# MAINT05 UI — delta 2 verdict report

Sequence 2 (`01M4ZD8TC1A5PYBNQEJZRPZ2VY`) is the verdict basis. It completed for 42/42 payslips with no halted slips. The run covers **28** rows/cases in `reference/cases.md` after expanding K-101…K-106: **8 COV, 5 PART, 0 GAP, 15 N-E** (orchestrator review: K-017 moved from GAP/product to PART/input — see [findings](findings.md#social-security-pot--orchestrator-reclassification-not-g-48); K-057 moved from COV to PART because G-79 under-withholds tax on the positive فروقات, as in Golden). The count was rechecked against the case map and the 28-row [coverage matrix](coverage-matrix.csv).

## Case verdicts

| Case | K-id | Verdict | Class | Evidence |
|---|---|---|---|---|
| Monthly salary; monthly rest; folded Basic | K-020 | PART | product | [rest completion read-back](data/stage2-maint05-rest-completion-readback.json), [comparison](compare/comparison.md), [findings](findings.md#existing-g-55-reproduced) |
| Rostered-day overtime; 24-hour totals | K-006 | COV | uncertain (synthetic) | [full import](data/stage2-maint05-import-full.json), [OT authorization read-back](data/stage2-maint05-overtime-authorizations.json) |
| Off-pattern and rest-day work | K-008 | COV | input | [acceptances](data/stage2-maint05-rest-ph-acceptances.json), [attendance](system/attendance.json) |
| Uncovered rostered shortfall | K-009 | COV | input | [queue classifications](data/stage2-maint05-queue-classifications.csv), [sick approvals](data/stage2-sick-approvals.json) |
| Annual leave within balance | K-010 | N-E | input | [oracle](calc/expected.json): no positive May Annual leave dates |
| Sick leave | K-012 | PART | owner_ruling_needed | [approvals and balances](data/stage2-sick-approvals.json), [sequence-2 slips](system/payslips.json), [needs register](needs-register.md) |
| Personal allowance and per-grant bonuses | K-013 | COV | input | [corrected world](system/world2.json), [sequence-2 slips](system/payslips.json) |
| Current advance installment recovery | K-014 | COV | input | [G-49 person read-back](data/stage2-maint05-g49-seq2-by-person.csv) |
| Older advance recovery | K-015 | COV | input | [G-49 person read-back](data/stage2-maint05-g49-seq2-by-person.csv) |
| One-off deductions | K-016 | PART | owner_ruling_needed | [P-7 read-back](data/stage2-maint05-p7-lines.json), [needs register](needs-register.md) |
| Employee Social Security 7.5% | K-017 | PART | input | [SS trace read-back](sql/stage2-maint05-tax-ss-readback.json), [findings](findings.md#social-security-pot--orchestrator-reclassification-not-g-48) |
| Department whitespace / company-field naming | K-035 | N-E | source_inconsistency | [case map](../../reference/cases.md), [REF self-check](../../reference/self-check.md) |
| SALARY pattern vs manpower plan | K-037 | N-E | source_inconsistency | [case map](../../reference/cases.md), [REF self-check](../../reference/self-check.md) |
| Unnumbered vouchers outside the salary cohort | K-051 | N-E | input | [case map](../../reference/cases.md), [setup inputs](../../reference/setup-inputs.md) |
| Signed salary differences | K-057 | PART | product (G-79) | [P-7 read-back](data/stage2-maint05-p7-lines.json), [sequence-2 slips](system/payslips.json), [tax trace](sql/stage2-maint05-tax-ss-readback.json) |
| Duplicate / suffixed identity rows | K-058 | N-E | uncertain (synthetic) | [registered people](data/registered-people.json), [case map](../../reference/cases.md) |
| Deleted/manual SS formula cells | K-061 | N-E | source_inconsistency | [case map](../../reference/cases.md), [REF self-check](../../reference/self-check.md) |
| Abandoned Sheet1 payroll scratch copy | K-062 | N-E | source_inconsistency | [case map](../../reference/cases.md), [REF self-check](../../reference/self-check.md) |
| May 25–30 PH overlay on monthly patterns | K-068 | COV | input | [acceptances](data/stage2-maint05-rest-ph-acceptances.json), [hour comparison](compare/hours/comparison.json) |
| Friday duplicate daily-grid disagreement | K-069 | N-E | source_inconsistency | [case map](../../reference/cases.md), [REF self-check](../../reference/self-check.md) |
| Missing clock | K-101 | N-E | uncertain (synthetic) | [punch manifest](../../punches/manifest.json) |
| Reversed clock | K-102 | N-E | uncertain (synthetic) | [punch manifest](../../punches/manifest.json) |
| Unknown badge | K-103 | N-E | uncertain (synthetic) | [punch manifest](../../punches/manifest.json) |
| Duplicate clock | K-104 | N-E | uncertain (synthetic) | [punch manifest](../../punches/manifest.json) |
| Over-20-hour clock span | K-105 | N-E | uncertain (synthetic) | [full import](data/stage2-maint05-import-full.json), [punch manifest](../../punches/manifest.json) |
| Sub-quarter clock | K-106 | N-E | uncertain (synthetic) | [punch manifest](../../punches/manifest.json) |
| Work on a public holiday | K-201 | COV | input | [acceptances](data/stage2-maint05-rest-ph-acceptances.json), [attendance](system/attendance.json), [payslips](system/payslips.json) |
| Site allowance from an allowance sheet | K-202 | N-E | input | [case map](../../reference/cases.md), [setup inputs](../../reference/setup-inputs.md) |

N-E rows are intentionally excluded from exercised-pass totals. K-101…K-106 remain N-E because the run used synthetic clocks and no real BioTime export; the two 24-hour spans were preserved as source pairs, not device evidence. Workbook-only K-035/K-037/K-051/K-061/K-062/K-069 and K-202 remain N-E as mapped in REF.

## Execution and pay outcomes

- The two-person N01/R-3 + N25/R-2 file imported 94 events as 47 pairs with no quarantine. N25's May 1–2 rest-work pairs and N01's May 25 PH pair were read back. The full file then imported 1,904 source rows; 1,810 were new, all 1,904 resolved, zero quarantined, and 952 active pairs remained. N13's May 2 08:00 → May 3 08:00 pair kept BR-5 entry date May 2.
- One T-7 overview and one read-back per open kind returned 496 open rows. The attached [CSV](data/stage2-maint05-queue-classifications.csv) classifies every row: 431 exact REF overtime rows (1,267 h), 22 expected monthly shortfall aggregates, 41 future `roster_mismatch` rows under open-ended contracts (lesson 24), and 2 synthetic `over_20h_span` rows (N37 May 1 and N13 May 2). All remain classified as our input; no item was bulk-acknowledged. The queue read found no product-classified row. The 18 sick request dates had no absence-like queue items after approval.
- U-140's entity-scoped project-manager account authorized exactly 494 A-17 rows / 1,444 h. The authorization reason was «تشغيل/صيانة طارئة». Of that total, 1,267 h entered ordinary overtime and 177 h were separately classified as public-holiday work. T-2 accepted 24 rest-work dates / 242 h and 133 PH-work dates / 1,215.5 h; all 157 read back successfully.
- Daily-sheet creation produced 31 sheets; 29 completed the supervisor → department head → HR → client chain, and 2 stayed open for the source 24-hour spans on May 1 (N37) and May 2 (N13). The final readiness read found 0 read failures and P-2 enabled. A T-2 action assertion mismatch on May 1 was classified as harness: subsequent readiness and database read-back found the sheet, and the 29 completed approvals were persisted.
- P-2 sequence 1 completed 42 slips / 0 halts. After five P-7 lines were made and checker-approved, P-2 sequence 2 completed 42 slips / 0 halts. G-49 re-check shows all 41 advance installments / 4,950 JOD posted against sequence-2 lines. The [per-person CSV](data/stage2-maint05-g49-seq2-by-person.csv) has 42 rows, including zero-installment people.
- Sequence-2 aggregates: gross 34,666.1205 JOD; deductions 7,395.2707 JOD; net 27,270.8498 JOD. Bridge to the written-rule oracle (27,215.00): +46.50 SS (full_salary pot vs the oracle's BK amounts; input), +6.95 Basic N12/N18 (G-55), −0.23 tax N18 (G-55 knock-on), +2.63 tax N13/N37 (G-79) = +55.85. Bridge to the workbook (27,433.17) additionally carries the tax workaround (−476.77, G-28) and the sick ⅓ vs 100 % difference (+219.35, OR-MAINT-04). All 42 payslips satisfy INV-12 (`gross − deductions = net`); see [per-person read-back](data/stage2-maint05-inv12-person-readback.json).

## Comparison and findings

The full analysis, line-level classifications, and row evidence are in [comparison.md](compare/comparison.md) and [payslip-adjudication.csv](compare/payslip-adjudication.csv). The comparators processed 714 payslip rows and 5,208 person-day/hour-class rows. Payslip comparator status: 402 match, 270 differ, 42 not comparable; every non-match/not-comparable row is adjudicated in the CSV. The product reproductions are existing G-55 (monthly BR-6a numerator) and G-79 (positive P-7 omitted from tax base). **Orchestrator review:** the lane's G-48 claim is withdrawn — the resolved `ss_policy` is the seeded «Site profile — MAINT» rule (`pot_source = full_salary`, `> 15` days), which is the workbook's own BK formula; the three hand-typed BK cells (N11, N29, N31) needed a per-person SS override that was not entered (input). New gaps from this run: **G-82** (E-3 allowance cannot be voided from its start), **G-83** (E-9 refuses every opening entry after the entity batch posts), **G-84** (statutory leave entitlement is never credited to `leave_balance`); client inputs are **G-85**.

Written-rule checks passed for daily basic/overtime/rest/PH classification on all 1,302 person-days per class. Workbook-only PH/rest differences are 14 cells across seven source dates and are source inconsistencies, not product claims. D/general allowance is 2,938.2843 JOD after the rule's proration from 3,300 JOD input; N15 personal is 100 JOD and the 13 unprorated `purpose` bonus lines total 800 JOD. Sick system pay is 100% under the written first tier; OR-MAINT-04 remains open against the workbook's one-third formula.

## Shared actions and stage-2 metrics

Delta 2 reused the existing `t5`, `a17`, `t2`, `t6`, `p2`, `p7`, `a6`, and `p5` actions; no library action changed during the world2-to-sequence-2 execution. The lane-wide shared-action changes were `a7.setCarryOverForOpeningBalance` (added), `a8.confirmHoliday` (updated exact-row/block confirmation), and `a11.applyProfileToSite` (updated to wait for the first profile card), with corresponding catalogue/smoke-dispatcher updates. Focused A-8 and A-11 smokes passed 1/1 on the disposable p0 clone. The A-7 smoke helper is present, but no run-local result artifact is available; it was not run during this continuation because the carry-over workaround was not needed.

The requested stage-2 metrics are saved in [stage2-lane-metrics.json](data/stage2-lane-metrics.json): 28 cases, 117 shell commands, 18 failed commands, 6 reruns, 3 run scripts created, 30 run scripts present, 2 edited after creation, 3 shared action files touched across the lane, 27 shared action names observed, and 60 evidence files (27 screenshots, 33 data files). The final stop/listener check is [stage2-final-port-check.txt](sql/stage2-final-port-check.txt); ports 3640 and 4813 were clear.

## Evidence index

- Import, queue, acceptance, sheet, P-2, P-7, and G-49: `data/stage2-maint05-*.json` and [system read-backs](system/).
- Corrected world and final calculations: [world2](system/world2.json), [sequence-2 payslips](system/payslips.json), [attendance](system/attendance.json).
- Tax/SS traces: [tax and SS read-back](sql/stage2-maint05-tax-ss-readback.json).
- Snapshot chain: [snapshots](snapshots/). Final database snapshot is `tajwal_qa_maint05_202605_snap_computed_r2`.
