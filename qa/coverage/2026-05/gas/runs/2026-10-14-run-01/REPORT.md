# GAS May 2026 — import, approval and one payroll compute

Run 2026-10-14-run-01. This attempt is the verdict basis. P-2 ran once for May in the single cell العطارات — مشروع الغاز / GAS CYLINDER. It completed with 17 payslips and no halted slips. No close or payment action ran. Snapshot tajwal_qa_gas05_202605_snap_computed was captured and the stack stopped.

## Orchestrator review (14 Oct 2026)

Verdicts after review: **8 COV / 3 PART / 0 GAP / 12 N-E** (23 units; re-counted against the table below and `coverage-matrix.csv`).

1. **K-012 PART → N-E.** G14's 48 sick hours have no dates, so nothing was entered and nothing was exercised; client input (G-78).
2. **The May 29 GAS2 boundary is not «uncertain (synthetic)» — it is an owner ruling, G-77.** Read-back of the three `midnight_ph_choice` items
   ([details](data/stage2-gas05-midnight-item-details.json)): first pass 43,200 s holiday; both candidates basic 28,800 / holiday 14,400 (G04). The system
   applied PD-349 («post-midnight non-PH seconds» classified against the entry PH day's carried roster seconds) because 30 May is a GAS2 rest day, not a
   recognised PH day for that pattern, although it is inside the Eid calendar block that BR-5a's «calendar-wise inside the PH» refers to. The workbook
   pays all 12 h as PH. 19.43 h, −19.57 JOD over G04/G08/G15. The synthetic clock times decide how many hours cross midnight; the rule question stands
   regardless.
3. **G-64 now has a cash effect** (+29.61 JOD: K OT on 25–30 May paid as PH-classified basic at 1.75 JOD/h instead of flat 1 JOD/h OT). Cementra May
   had none. GAPS.md G-64 updated.
4. Hours, shift basic, rest ×1.25 and PH ×1.5 on C÷required, allowances, SS 217.50, advances 570 and tax 0 match the written rule; the 12 premium lines
   that differ from the workbook (C÷248) are decided by PD-383. No new product defect.

## Verdict recount

The REF case table has 18 rows. The synthetic-cleanliness row expands into K-101 through K-106, so the matrix contains 23 verdict units including the workbook-only group without a K-id.

| Verdict | Cases |
|---|---:|
| COV | 8 |
| PART | 3 |
| GAP | 0 |
| N-E | 12 |
| **Total** | **23** |

Recounted from [coverage-matrix.csv](coverage-matrix.csv). No coverage register, GAPS.md, or CASE-CATALOGUE.md was edited.

| Case | Verdict | Class / result | Evidence |
|---|---|---|---|
| K-004 — opposed 4-on/4-off Shifts crews | COV | input | [world.json](system/world.json), [attendance.json](system/attendance.json), [README.md](../../punches/README.md) |
| K-002 — fixed night crew crossing midnight | COV | input | [stage2-gas05-import-2p.json](data/stage2-gas05-import-2p.json), [stage2-gas05-import-full.json](data/stage2-gas05-import-full.json) |
| K-045 — daily-wage fixed-site rate and flat OT/rest | PART | product (G-54, G-63) | [world.json](system/world.json), [comparison.md](compare/comparison.md), [findings.md](findings.md) |
| K-006 — overtime on a rostered day | PART | product (G-64) | [stage2-gas05-overtime-authorizations.json](data/stage2-gas05-overtime-authorizations.json), [stage2-gas05-rest-ph-acceptances.json](data/stage2-gas05-rest-ph-acceptances.json), [comparison.md](compare/comparison.md) |
| K-008 — work on a pattern rest day | COV | source_inconsistency (decided, PD-383) | [stage2-gas05-rest-ph-acceptances.json](data/stage2-gas05-rest-ph-acceptances.json), [attendance.json](system/attendance.json), [comparison.md](compare/comparison.md) |
| K-009 — rostered hours with no attendance reason | COV | input | [stage2-gas05-queue-classifications.csv](data/stage2-gas05-queue-classifications.csv), [attendance.json](system/attendance.json) |
| K-012 — sick leave with a manual zero override | N-E | client-input (G-78; orchestrator review: nothing entered, not exercised) | [setup-inputs.md](../../reference/setup-inputs.md), [needs-register.md](needs-register.md) |
| K-014 — current advance/grant and payroll recovery | COV | input (CONVENTION ADV-BL) | [payslips.json](system/payslips.json), [stage2-gas05-p2-preflight.json](data/stage2-gas05-p2-preflight.json) |
| K-051 — advance without employee/voucher key | N-E | workbook-only / input | [setup-inputs.md](../../reference/setup-inputs.md), [needs-register.md](needs-register.md) |
| K-017 — SS at workbook threshold / manual cells | COV | input (CONVENTION SS-BK) | [payslips.json](system/payslips.json), [stage2-gas05-p2-preflight.json](data/stage2-gas05-p2-preflight.json) |
| K-049 — stale manual SS roster vs active pattern cohort | COV | input (CONVENTION SS-BK) | [world.json](system/world.json), [payslips.json](system/payslips.json) |
| K-201 — work on public-holiday-coded dates | PART | owner_ruling_needed (G-77, orchestrator review) / source_inconsistency (PD-383) / product (G-64 on K) | [stage2-gas05-rest-ph-acceptances.json](data/stage2-gas05-rest-ph-acceptances.json), [attendance.json](system/attendance.json), [comparison.md](compare/comparison.md) |
| K-032 — partial appearance is not a hire/end date | COV | input (CONVENTION EMPLOYMENT-DATES) | [world.json](system/world.json), [stage2-gas05-p2-preflight.json](data/stage2-gas05-p2-preflight.json) |
| K-062 — abandoned parallel payroll copy | N-E | workbook-only | [cases.md](../../reference/cases.md), [self-check.md](../../reference/self-check.md) |
| K-059 — payment-channel summary / IF criterion defects | N-E | workbook-only | [cases.md](../../reference/cases.md), [self-check.md](../../reference/self-check.md) |
| K-060 — unused 240 h sick/annual templates | N-E | workbook-only | [cases.md](../../reference/cases.md), [self-check.md](../../reference/self-check.md) |
| Other workbook-only findings (SI-001–004, SI-005–010, SI-013, SI-016–021) | N-E | workbook-only | [cases.md](../../reference/cases.md), [self-check.md](../../reference/self-check.md) |
| Synthetic device-cleanliness: missing/reversed punches | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |
| Synthetic device-cleanliness: unknown badge | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |
| Synthetic device-cleanliness: duplicate event | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |
| Synthetic device-cleanliness: clock jitter | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |
| Synthetic device-cleanliness: over-20-hour segment | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |
| Synthetic device-cleanliness: quarter-hour edge variation | N-E | uncertain (synthetic input lacks case) | [README.md](../../punches/README.md), [manifest.json](../../punches/manifest.json) |

## Import, queues and decisions

- The 2-person file imported first: 48 events resolved into 24 pairs, 0 held, 0 quarantined. G04 GAS2 night pair 2026-05-26 20:00 → 2026-05-27 08:00 retained entry_date 2026-05-26 and day class public_holiday. The boundary pair 2026-05-29 20:00 → 2026-05-30 08:00 retained entry date May 29 and was read back as PH before classification. Neither pair was held. Read-back: [two-person import](data/stage2-gas05-import-2p.json), [SQL](sql/1791991652068-stage2-gas05-t5-two-person-segment-readback.txt).
- Full T-5 import: 276 source rows, 228 new events after the 2-person file, 0 quarantine, 138 active pairs. Read-back: [full import](data/stage2-gas05-import-full.json).
- One T-7 overview/read checkpoint found 37 rows: 34 roster_mismatch (17 May, 17 September) and 3 unauthorised_overtime. All 37 have item detail, class, and item text; unclassified count 0. May rows represent 234 sidecar shortfall/absence person-dates, by person: G01 7, G02 25, G03 6, G04 3, G05 31, G06 27, G07 6, G08 9, G09 10, G10 9, G11 12, G12 28, G13 30, G14 12, G15 4, G16 9, G17 6. The source supplies no reason for those missing hours, so they remain unacknowledged input. The 17 September rows are post-May summaries from open-ended contracts (lesson 24), retained without acknowledgement. The three OT rows (G12 May 16 3.82 h; G02 May 18 2.82 h; G12 May 18 4 h) were handled through A-17. Every row is enumerated in [queue classifications](data/stage2-gas05-queue-classifications.csv) and [queue read-back](data/stage2-gas05-queue-read.json).
- OT authorisation read-back: 13 A-17 person-date rows, exactly 50.12 h. U-140 entity-scoped project manager authorized; QA-GAS05-SUPERVISOR is requester. The reason code was تفويض OT-AUTH — GAS05 May 2026 QA / GAS05 May 2026 synthetic OT authorization. All 13 rows read back as authorized. This used the existing G-75 workaround; no department-head attempt was made.
- Attendance acceptance read-back: 7 rest-day dates / 83.45 h (G07, G14, G17); 20 shift PH person-dates / 223.65 h; and 12 K PH person-dates / 131.48 h under existing G-64, each individually accepted. K dates and per-item rule text are in [acceptance read-back](data/stage2-gas05-rest-ph-acceptances.json). The G-64 K PH cash is detailed in [comparison](compare/comparison.md).
- T-2 readiness surfaced three May 29 midnight-choice items for G04/G08/G15. Each item was read and resolved using overtime_first; both candidates produced the same buckets and zero weighted-hours delta. Final per-item buckets: G04 8 basic / 4 PH h; G08 4 basic / 4 PH h; G15 7.43 basic / 4 PH h. Read-back: [item details](data/stage2-gas05-midnight-item-details.json), [decisions](data/stage2-gas05-midnight-decisions.json).
- 31 daily sheets were created and completed through the scoped supervisor → department head → HR → client chain (124 station actions; 0 readiness blockers, 0 mismatches). [Preparation](data/stage2-gas05-daily-sheet-preparation.json), [final readiness](data/stage2-gas05-daily-sheet-readiness-final.json), [approvals](data/stage2-gas05-sheet-approvals.json).

## P-2, read-back and comparison

One P-2 readiness read showed all 31 May sheets completed, six tax brackets, the P-8 SS bound, the required hire placeholders and seven opening-balance plans with May recovery 570 JOD. The action ran exactly once in audit mode: run 01M4XHXKPECH4FE36TB0QWQNG0, sequence 1, completed, 17 slips, 0 halts. No close/payment action ran. See [preflight](data/stage2-gas05-p2-preflight.json), [run](data/stage2-gas05-p2-run.json), [payslip read-back](system/payslips.json), and [attendance read-back](system/attendance.json).

The comparison has 2,108 person-day class cells, with 40 nonzero deltas: 34 from the known G-64 K calendar overlay and six uncertain synthetic GAS2 May 29 boundary cells. Hours totals reconcile to 1,586.35 actual h. Attendance classification totals are 1,156.56 basic, 10.64 OT, 83.45 rest-day, and 335.70 PH h; the written-rule source totals are 1,229.13 basic, 50.12 OT, 83.45 rest-day, and 223.65 PH h. The 12 Shifts C÷248 premium lines are classified source_inconsistency (decided, PD-383) in the money comparator. All 66 payslip comparator differences have row-level classes: 28 source-inconsistency rows, 12 known G-64 product rows, 9 uncertain synthetic boundary rows, and 17 precision/harness rows. No new product defect is confirmed. See [comparison](compare/comparison.md), [payslip difference classes](compare/payslips/classifications.csv), [hours difference classes](compare/hours-person/classifications.csv).

## Actions and state

Across the accepted stages, reusable action changes were: A-8 multi-day holiday-block creation now waits for each date POST and form completion, with exact-row confirm/archive; its block/recognition/archive smoke passed 1/1 on the disposable p0 clone. A-11 applyProfileToSite accepts profileId and checks the identified card label; [profile-ID smoke](data/action-smoke-a11-profile-id.json) passed 1/1. T-7 openDeepLinkedItem now waits for the midnight PH decision control; [midnight-detail smoke](data/action-smoke-t7-midnight-detail.json) passed. Delta 2 required no additional action change. No product source code was changed.

Final exact database list: tajwal_qa_gas05_202605, tajwal_qa_gas05_202605_snap_p0, tajwal_qa_gas05_202605_snap_world, tajwal_qa_gas05_202605_snap_imported, tajwal_qa_gas05_202605_snap_sheets_approved, and tajwal_qa_gas05_202605_snap_computed. The disposable tajwal_qa_gas05_202605_snap_smoke_actions clone was created from _snap_p0 for the stage-0 action smoke and dropped by exact name. No other database was created or dropped. Final inventory: [database inventory](sql/stage2-database-inventory-after-computed.txt). Listener check is [here](sql/stage2-listeners-final.txt); lane metrics are [here](data/stage2-lane-metrics.json).
