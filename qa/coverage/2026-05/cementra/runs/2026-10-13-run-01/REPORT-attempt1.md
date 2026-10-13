# Cementra May 2026 — delta 2 QA report

## Result

Completed one import-and-payroll pass through a single P-2 audit run. The full workbook import created 2,114 new attendance events; the earlier 2-person import already contained the other 94 rows. The single P-2 completed with 60 payslips and zero halts. No close or payment action was run. The stack was stopped after snapshot _snap_computed.

The comparison reports 22 reference cases: 3 COV, 6 PART, 4 GAP, and 9 N-E. Counts were recounted against [coverage-matrix-attempt1.csv](coverage-matrix-attempt1.csv). N-E cases are workbook-only quirks or behaviors for which this input provides no system case. Money and attendance detail is in [compare-attempt1/comparison.md](compare-attempt1/comparison.md); unresolved and applied inputs are in [needs-register-attempt1.md](needs-register-attempt1.md).

## Case verdicts

| Case | K-id | Verdict | Class | Evidence |
|---|---|---|---|---|
| Monthly salary, M roster and historical Eid lump | K-020 | GAP | product | [comparison](compare-attempt1/comparison.md), [payslip lines](sql/1791913850173-stage2-cem05-payslip-lines-readback.txt) |
| Daily wage on K pattern | K-021 | PART | input | [payslips](system/payslips.json), [money inputs](data/stage2-cem05-money-inputs.csv) |
| Overtime and long day | K-006 | PART | input / uncertain (synthetic) | [2-person import](data/stage2-import-2p-cem05.json), [span details](data/stage2-cem05-long-span-details.json), [OT approvals](data/stage2-cem05-ot-authorizations.json) |
| Concurrent second contract / true double shift | K-007 | N-E | expected (no evidence) | [reference cases](../../reference/cases.md), [world](system/world.json) |
| M rest-day Friday work | K-008 / K-030 | PART | product | [post-decision queues](data/stage2-cem05-postdecision-queues.json), [payslips](system/payslips.json) |
| May public-holiday work | K-201 | PART | input | [attendance](system/attendance.json), [queue classifications](data/stage2-cem05-queue-classifications.csv) |
| Weekly rest qualification | K-055 (proposed) | GAP | product (G-55) | [comparison](compare-attempt1/comparison.md), [SQL line readback](sql/1791913850173-stage2-cem05-payslip-lines-readback.txt) |
| Eid allowance cutoff and stacking | K-056 (proposed) | GAP | product / OR-11 | [comparison](compare-attempt1/comparison.md), [expected oracle](calc/expected.json) |
| Allowance proration and manual exceptions | K-048 / K-013 | GAP | product / OR-10 | [comparison](compare-attempt1/comparison.md), [money inputs](data/stage2-cem05-money-inputs.csv) |
| SS type, threshold and formula omissions | K-017 / K-049 / K-061 | COV | input (SS-LIST-MAY applied) | [payslips](system/payslips.json), [world](system/world.json), [P-8 bound](data/stage1-p8-cem05-ss-wage-bound.json) |
| Sick and annual leave | K-012 / K-010 | PART | input (OR-06; no dates) | [leave readback](system/world.json), [adjustments and leave note](data/stage2-cem05-adjustments.json) |
| Current and old advances | K-014 / K-015 | COV | input (ADV convention) | [payslip schedule](system/payslips.json), [money inputs](data/stage2-cem05-money-inputs.csv) |
| Signed salary differences / فروقات | K-057 (proposed) | PART | input (deferred; P-7 needs compiled slip) | [P-7 attempt](data/stage2-cem05-adjustments.json), [net comparison](compare-attempt1/net-without-deferred-BE.csv) |
| Contract start and hire dates | K-032 / K-033 | COV | input (EMPLOYMENT-DATES) | [world](system/world.json), [money inputs](data/stage2-cem05-money-inputs.csv) |
| Repeated name M20/M61 | K-058 (proposed) | N-E | owner_ruling_needed (OR-01) | [reference cases](../../reference/cases.md), [world](system/world.json) |
| Payment-channel summary | K-059 (proposed) | N-E | source_inconsistency (workbook-only) | [reference cases](../../reference/cases.md), [self-check](../../reference/self-check.md) |
| Sick-pay denominator 240 | K-060 (proposed) | N-E | source_inconsistency (workbook-only) | [reference cases](../../reference/cases.md), [self-check](../../reference/self-check.md) |
| Deleted SS formula cells | K-061 (proposed) | N-E | source_inconsistency (workbook-only) | [reference cases](../../reference/cases.md), [self-check](../../reference/self-check.md) |
| Abandoned Sheet1 copy | K-062 (proposed) | N-E | source_inconsistency (workbook-only) | [reference cases](../../reference/cases.md), [self-check](../../reference/self-check.md) |
| Row-90 audit controls | K-063 (proposed) | N-E | source_inconsistency (workbook-only) | [reference cases](../../reference/cases.md), [self-check](../../reference/self-check.md) |
| Site allowance | K-202 | N-E | expected (payroll-only) | [world](system/world.json), [reference cases](../../reference/cases.md) |
| Synthetic device cases | K-101–K-106 | N-E | uncertain (synthetic; no requested device anomaly) | [punch inputs](../../punches/README.md), [manifest](../../punches/manifest.json) |

The row-level case and evidence register is also available as [coverage-matrix-attempt1.csv](coverage-matrix-attempt1.csv).

## Import, queues and sheets

- The two-person file was imported first: M04 monthly and M01 daily. The 94-row batch has 47 punch pairs, no quarantines. M04 on 2026-05-04 is one 16-hour record dated 2026-05-04 from 08:00 to 00:00 next day. M01 on 2026-05-11 is one 24-hour record dated 2026-05-11 from 08:00 to 08:00 next day. No midnight split or segment_conflict was read back. Any 24-hour clock-policy conclusion is uncertain (synthetic times).
- The full file then reported 2,208 rows, 2,114 inserted, 94 overlap with the already-imported two-person rows, and 0 quarantines. Evidence: [2-person](data/stage2-import-2p-cem05.json) and [full import](data/stage2-import-full-cem05.json).
- Initial queues contained 636 site items and 19 global over-16-hour items. Exactly the workbook positive overtime was authorized: 530 person-days / 4,335 hours, comprising 515 queue rows / 4,183 hours plus 15 K PH-date rows / 152 hours that were not OT queue items. Those K PH-date rows were authorized only for their workbook.overtime excess; they remain public-holiday work for classification and were not dismissed or relabelled as OT. U-121 requested, U-112 authorized, and A-21 supplied the reason. U-121 accepted exactly eight M rest-day cells / 104 hours.
- Post-decision queues had 652 site items plus 19 global items. All 671 items are classified by alias/date/kind in [stage2-cem05-queue-classifications.csv](data/stage2-cem05-queue-classifications.csv): 515 exact OT authorizations; 41 attendance facts with no leave invented; 60 open-ended placeholders with no end date invented; 32 uncertain synthetic-time rows; 18 G-23 stale roster_mismatch rows; and 5 input long-day rows where workbook hours are one continuous pair and OT is authorized. Eighteen over-20-hour items and nineteen global over-16-hour items remain open. The PH work on May 25/26/30 was left open and not dismissed.
- U-121 prepared 31 daily sheets: 19 ready and 12 blocked, with no UI action failures. Those 19 completed the chain U-121 site supervisor → U-112 department head → U-133 HR → qa-cem05-clientrep, for 76 approval actions. The 12 blocked dates and reasons are in [sheet approvals](data/stage2-cem05-sheet-approvals.json).

## P-7 signed BE and M33 sick leave

A-6 contains positive and negative Cementra May categories created by U-152. P-7 was attempted by U-104. The May target could be selected, but the screen said there was no compiled payslip for the period; the save returned HTTP 422 because payslip_id must be a non-empty string. No category/amount was saved. The ten amounts remain deferred for a later attempt; no second P-2 was run. Exact inputs and failure are in [adjustments.json](data/stage2-cem05-adjustments.json).

M33's 72 workbook sick hours have no dates in the REF employee evidence. No leave was entered. Its BF/BG difference is input (no dates — OR-06).

## Roles and created records

Delta 2 used U-140 (project manager / T-5 owner) for import; U-121 (site supervisor) requested OT and prepared sheets; U-112 (department head) authorized OT and approved the department step; U-133 (HR) handled the HR approval step; qa-cem05-clientrep completed the representative step; U-152 created the two A-6 settlement categories; U-104 (payroll accountant) attempted P-7 and ran the one P-2. The chain existed before the first sheet.

No reusable action was added or changed in delta 2. Existing shared actions used were a14.openClientChain, a15.readDevices, a6.createLookup and a6.readLookup; their shared files were not modified. No action smoke was needed because no action changed. Run-local comparator adapters and classifiers are not shared actions.

## Money, comparison, findings and environment

Per-person money inputs (contract rates, D/BB/BC/BE, advances, SS, starts and hire dates) are in [stage2-cem05-money-inputs.csv](data/stage2-cem05-money-inputs.csv). Payroll and hours deltas with classes are in [comparison.md](compare-attempt1/comparison.md); existing and proposed gaps are in [findings-attempt1.md](findings-attempt1.md). The owner rulings and unresolved client inputs are in [needs-register-attempt1.md](needs-register-attempt1.md).

The 22-case lane-metrics result is in [stage2-lane-metrics.json](data/stage2-lane-metrics.json). It counted 341 shell commands, 46 failed commands, 22 script reruns, 29 created/11 edited run scripts, no shared action files touched, 4 shared action names used, 28 screenshots, 37 data files, and 22 business cases. Model/wall time are unavailable in the supplied lane event data.

Stack facts, start/stop commands, snapshots and database inventory are in [scope-and-environment.md](scope-and-environment.md). The final point is _snap_computed; stack stopped; no payroll close/payment; no commit.
