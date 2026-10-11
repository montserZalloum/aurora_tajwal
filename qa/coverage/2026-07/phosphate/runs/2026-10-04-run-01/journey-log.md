# Journey log — Tajwal UI QA

This log records the original 4–5 Oct Run-01 UI evidence only. The 6 Oct implementation is on issues/pf-integration at b3abd7b1; the separate live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending.

| Time (Asia/Amman) | Actor | Screen | Action | Expected | Observed | Evidence | Verdict |
|---|---|---|---|---|---|---|---|
| 2026-10-04T16:51:56+03:00 – 2026-10-04T16:51:57+03:00 | U-152 | A-1 | createClient | createClient completed on A-1 | Action completed. | before: not captured<br>after: screenshots/phos-a1-client.png<br>trace: not captured | PASS |
| 2026-10-04T16:51:57+03:00 – 2026-10-04T16:51:58+03:00 | U-152 | A-1 | createCommercialContract | createCommercialContract completed on A-1 | Action completed. | before: not captured<br>after: screenshots/phos-a1-commercial-contract.png<br>trace: not captured | PASS |
| 2026-10-04T16:51:58+03:00 – 2026-10-04T16:51:59+03:00 | U-152 | A-2 | createSite | createSite completed on A-2 | Action completed. | before: not captured<br>after: screenshots/phos-a2-site.png<br>trace: not captured | PASS |
| 2026-10-04T16:51:59+03:00 – 2026-10-04T16:52:00+03:00 | U-152 | A-2 | createDepartment | createDepartment completed on A-2 | Action completed. | before: not captured<br>after: screenshots/phos-a2-department.png<br>trace: not captured | PASS |
| 2026-10-04T17:01:28+03:00 – 2026-10-04T17:01:44+03:00 | U-152 | A-6 | createLookup | createLookup completed on A-6 | Harness failure (TIMEOUT). | before: screenshots/phos-debug-a6-bank-before.png<br>after: screenshots/phos-debug-a6-bank-after.png<br>trace: traces/phos-debug-a6-bank.zip | HARNESS-RETRY |
| 2026-10-04T17:01:44+03:00 – 2026-10-04T17:02:00+03:00 | U-140 | R-2 | createCycle | createCycle completed on R-2 | Harness failure (TIMEOUT). | before: screenshots/phos-debug-r2-cycle-before.png<br>after: screenshots/phos-debug-r2-cycle-after.png<br>trace: traces/phos-debug-r2-cycle.zip | HARNESS-RETRY |
| 2026-10-04T17:31:25+03:00 – 2026-10-04T17:31:27+03:00 | U-152 | A-14 | createChainVersion | createChainVersion completed on A-14 | Action completed. | before: not captured<br>after: screenshots/phos-a14-chain.png<br>trace: not captured | PASS |
| 2026-10-04T18:54:45+03:00 – 2026-10-04T18:55:01+03:00 | U-133 | E-9 | createPlan | createPlan completed on E-9 | Harness failure (TIMEOUT). | screenshots and trace removed after privacy scan; see data/opening-balance-finalization.json for final readback | HARNESS-RETRY |
| 2026-10-04T19:01:23+03:00 – 2026-10-04T19:01:25+03:00 | U-133 | E-9 | createPlan | createPlan completed on E-9 | Action completed. | screenshots and trace removed after privacy scan; see data/opening-balance-finalization.json for final readback | PASS |
| 2026-10-05T09:34:17+03:00 – 2026-10-05T09:34:18+03:00 | qa-phos-client-rep | C-1 | rejectSheet | rejectSheet completed on C-1 | Product response or visible error (UI_FEEDBACK_MISMATCH). | before: not captured<br>after: screenshots/phosphate-c1-completed-return.png<br>trace: not captured | FAIL |
| 2026-10-05T10:31:39+03:00 – 2026-10-05T10:31:40+03:00 | U-133 | A-7 | saveTypeTiers | saveTypeTiers completed on A-7 | Action completed. | before: not captured<br>after: screenshots/phosphate-a7-annual-tiers.png<br>trace: not captured | PASS |
| 2026-10-05T10:31:40+03:00 – 2026-10-05T10:31:41+03:00 | U-133 | A-7 | saveTypeTiers | saveTypeTiers completed on A-7 | Action completed. | before: not captured<br>after: screenshots/phosphate-a7-sick-tiers.png<br>trace: not captured | PASS |
| 2026-10-05T13:31:45+03:00 – 2026-10-05T13:31:46+03:00 | U-133 | A-7 | saveTypeTiers | saveTypeTiers completed on A-7 | Action completed. | before: not captured<br>after: screenshots/phosphate-a7-annual-tiers.png<br>trace: not captured | PASS |
| 2026-10-05T13:31:46+03:00 – 2026-10-05T13:31:47+03:00 | U-133 | A-7 | saveTypeTiers | saveTypeTiers completed on A-7 | Action completed. | before: not captured<br>after: screenshots/phosphate-a7-sick-tiers.png<br>trace: not captured | PASS |
| 2026-10-05T15:16:40+03:00 – 2026-10-05T15:16:43+03:00 | U-140 | P-2 | startPayment | startPayment completed on P-2 | Harness failure (SELECTOR_NOT_FOUND). | before: screenshots/phosphate-p2-classification-override-before.png<br>after: screenshots/phosphate-p2-classification-override-after.png<br>trace: traces/phosphate-p2-classification-override.zip | HARNESS-RETRY |
| 2026-10-05T15:19:23+03:00 – 2026-10-05T15:19:27+03:00 | U-140 | P-2 | startPayment | startPayment completed on P-2 | Action completed. | before: screenshots/phosphate-p2-classification-override-before.png<br>after: screenshots/phosphate-p2-classification-override-after.png<br>trace: traces/phosphate-p2-classification-override.zip | PASS |
| 2026-10-05T18:35:36+03:00 – 2026-10-05T18:35:37+03:00 | U-140 | P-2 | startPayment | startPayment completed on P-2 | Action completed. | before: not captured<br>after: data/payroll-rerun-attempt.json; data/p3-payment-version-diff.json<br>trace: not captured | PASS |
| 2026-10-05T18:44:35+03:00 – 2026-10-05T18:44:39+03:00 | U-140 | P-2 | startPayment | startPayment completed on P-2 | Action completed. | before: not captured<br>after: data/payroll-rerun-attempt.json; data/p3-payment-version-diff.json<br>trace: not captured | PASS |
| 2026-10-05T19:18:02+03:00 – 2026-10-05T19:18:06+03:00 | U-140 | P-2 | startPayment | startPayment completed on P-2 | Action completed. | before: not captured<br>after: data/payroll-rerun-attempt.json; data/p3-payment-version-diff.json<br>trace: not captured | PASS |


## Case outcomes — 2026-10-05 (Phase C)

One summary row per case; Phase D owns the final workbook/system-rule comparison.

| Case | Status | Alias(es) | Outcome / open decision | Finding(s) | Evidence |
|---|---|---|---|---|---|
| C01 | done | E18, E20 | Fixed day-crew patterns and July payroll read back. | — | system/attendance.json; system/payslips.json |
| C02 | done | E39 | Fixed night crew and cross-midnight attendance exercised through payroll. | — | system/attendance.json; system/payslips.json |
| C03 | done | E25 | Rotating crew pattern and payroll exercised. | — | system/attendance.json; system/payslips.json |
| C04 | done | E20 (A), E18 (B) | Both required-hour crew variants represented and paid. | — | system/attendance.json; system/payslips.json |
| C05 | done | E18, E20, E25 | Handover half-shifts represented in the July attendance/payslip readback. | — | system/attendance.json; system/payslips.json |
| C06 | partial | E18 | Phase D found E18 paid 14.25 of 21 h; the three F-04 days affect this case. | F-04, F-11 | data/overtime-ceiling-corrections.json; system/payslips.json; compare/comparison.md |
| C07 | partial | E18 | Double-shift dates reached payroll; July 16 and 26 remain source-hour differences; cleared T-7 decision labels are not fully retained. | F-04, F-11, F-12 | data/e18-pending-diagnostic.json; data/attendance-pair-outlier-review.json; system/attendance.json |
| C08 | blocked | E04, E12, E18 | Twelve cohort rest-day rows were identified but unresolved before final sign. Client-final approval is immutable; PD-681–685 add the pre-sign readiness gate. July 30's returned internal cell was the separate F-03 defect. | F-02, F-03 | data/rest-day-cohort-results.json; data/rest-day-return-path.json; data/rest-day-jul30-surface-readback.json |
| C09 | done | E20 | Shortfall cases entered and represented in attendance/payroll. | — | system/attendance.json; system/payslips.json |
| C10 | partial | E20 | Empty A-7 schedule produced an approved 0.00% snapshot; PD-698 now rejects empty schedules and approved leave remains final. | F-05 | data/p5-approved-leave-cancel-path.json; screenshots/p5-approved-action-C10.png; system/payslips.json |
| C11 | partial | E25 | Empty A-7 schedule produced an approved 0.00% snapshot; cap was not observable. PD-698 now guards the setup. | F-05 | data/p5-approved-leave-cancel-path.json; screenshots/p5-approved-action-C11.png; system/payslips.json |
| C12 | partial | E39 | Empty A-7 schedule produced an approved 0.00% snapshot; PD-698 now guards the setup. | F-05 | data/p5-approved-leave-cancel-path.json; screenshots/p5-approved-action-C12.png; system/payslips.json |
| C13 | done | E25 | Personal allowance line appears in the P-4 readback. | — | system/payslips.json |
| C14 | done | E25 | 1000.0000 JOD advance and three-installment schedule verified; July recovery line is 333.3333. | — | data/advances.json; data/advance-ui-readback.json; system/payslips.json |
| C15 | blocked | E40 | E-9 plan verified/reconciled, but posting failed HTTP 500 twice in Run-01. The cause/fix is recorded under PD-695–696; retest pending. | F-01 | data/opening-balance-finalization.json; data/opening-balance-post-probe.json |
| C16 | NOT_EXERCISED | E20 | Missing A-6 settlement category meant the designed category + P-7 path was not exercised. OD-8 remains open for BM treatment and carry-over. | F-09 | data/p7-deduction-readback.json; system/payslips.json |
| C17 | done | E18, E20, E25, E39 | SS lines appear after the labelled June 30 hire-date workaround; confirm real hire dates before treating the comparison as final. | — | data/ss-enrolment-readback.json; data/p8-ss-traces.json; system/payslips.json |
| C18 | partial | E25 | Cash-pay slip was read, but the old build could not create a P-12 settlement/payment instruction. PD-689–691 decide the new order; retest pending. | F-07 | data/p12-settlements.json; system/payslips.json |
| C19 | done | E25 | July 15 sheet-hours/no-punch mismatch was completed through the T-6 reviewer path and reached payroll. | — | data/t6-source-backed-completions.json; data/t6-completion-readback.json; system/attendance.json |
| C20 | partial | E04 | Monthly pay was computed after source-backed pair corrections; residual daily attendance and OT comparison remains, and rest-day decisions belong before final sign. | F-11, F-02 | data/e04-pair-corrections.json; data/e04-pair-sql-readback.json; system/attendance.json |
| C21 | partial | E05, E12, E37 | Six daily rates were converted through E-3; July 1 retains the predecessor rate. | F-10 | data/daily-rate-corrections.json; system/payslips.json |
| C22 | blocked | E40 | The 8 h × 31 manual-attendance case was not entered before final sign in Run-01. Confirm source attendance before a future final sign; client-final attendance is immutable. | F-02 | data/rest-day-return-path.json; screenshots/phosphate-c1-completed-return.png |
| C23 | done | E16 | Blank zero-hours case reached P-4 with zero gross, deductions, and net. | — | system/payslips.json; system/attendance.json |
| C24 | COVERED | E27 | Product followed written rule PD-673: no SS without qualifying days. The business confirmation remains open as OD-7. | — | system/payslips.json; calc/expected.json (read only) |
| C25 | blocked | E12 | Rest-day acceptance was not completed before final sign in Run-01. The written daily-wage rule is ×1.0; no post-final edit is allowed. | F-02 | data/rest-day-cohort-results.json; data/rest-day-jul30-surface-readback.json |
| C26 | partial | E39 | Conflicting sick/annual source records remain approved with 0.00% snapshots from the empty schedule; PD-698 now guards empty configuration. | F-05 | data/p5-approved-leave-cancel-path.json; screenshots/p5-approved-action-C26.png; system/payslips.json |

The minimal cohort selection and workbook-row mapping are in calc/ui-cohort.json and docs/self-learning/cohorts/phosphate-2026-07/CASES.md. C27/C28 were not in the 26-case UI cohort.

## T-7 queue decisions — owning reviewer U-140

One row per queue kind/decision group; the data files retain alias-level groups, not every queue item in this summary.

| Queue kind | Cohort / case | Decision | Readback / status | Evidence |
|---|---|---|---|---|
| unauthorised_overtime | E04/C20, E05/C21, E12/C21/C25, E20/C01/C04-A/C05/C09/C10/C16, E25/C03/C11/C13/C14/C18/C19, E37/C21, E39/C02/C12/C26 | 108 required/no_authorisation items were accepted_unauthorised. Queue acknowledgement did not authorize or pay OT. Later A-17 ceilings were set from the reference for E04 (67 h) and E18 (21 h); يوميات reference OT remained 0. | No open cohort unauthorised_overtime rows in the final worklist. | data/t7-resolution-summary.json, data/overtime-ceiling-corrections.json, data/t7-cohort-worklist.json |
| over_20h_span | E04/C20 | Ten holds were acknowledged only after T-6 replaced the reversed machine pairs with source-backed hours. | No open cohort over_20h_span rows in the final worklist. | data/over20h-hold-decisions.json, data/e04-pair-sql-readback.json, data/t7-cohort-worklist.json |
| roster_mismatch | July rows for E04, E18, E20, E25, E39 | Five July completed-period rows were acknowledged against T-4 attendance totals; non-July/future rows were left open by scope. | The final worklist still showed 22 cohort rows in other periods. | data/t7-july-roster-review.json, data/t7-cohort-worklist.json |
| unpaired_punch | E04, E05, E20; E18/C07/C08/C17 | Five reviewed rows for E04/E05/E20 were discarded through T-7 after the reviewer readback. E18 July 2, 12, and 29 stayed open: T-7 routed to T-6, which had no owner-linked pair. | Three E18 rows remain open and were handled by the PD-542 override for payroll. | data/t7-punch-hold-decisions.json, data/t7-remaining-duplicate-decisions.json, data/t7-pending-holds.json, data/e18-pending-diagnostic.json |
| orphan_out | E04, E37, E39 | Four rows were discarded through T-7 after review where no usable paired counterpart remained. | No open cohort orphan_out rows in the final worklist. | data/t7-punch-hold-decisions.json, data/t7-remaining-duplicate-decisions.json, data/t7-cohort-worklist.json |
| unknown_badge | Two unassigned queue rows; E18 OUT events | The two unassigned rows had no cohort candidate and were left open. E18's quarantined OUT events have no T-6 contract-linked repair row. | Not treated as a T-7 PASS or as an E18 discard. | data/unknown-badge-t7-details.json, data/e18-pending-diagnostic.json |
| over_16h_person_day | E18/C07 | Final listQueueByKind read showed 0 open cohort rows. The retained artifacts do not preserve the exact resolution label/reason for cleared rows. | Decision detail uncertain; see F-12. | data/t7-cohort-worklist.json |
| over_24h_person_day | E04/C20 | Final listQueueByKind read showed 0 open cohort rows. The retained artifacts do not preserve the exact resolution label/reason for cleared rows. | Decision detail uncertain; see F-12. | data/t7-cohort-worklist.json |
| classification_missing / segment_conflict | selected cohort | Final T-7 readback showed 0 open rows for both kinds. | No open queue blocker remained; item-level resolution receipts were not part of the retained summary. | data/t7-cohort-worklist.json, data/p2-blocker-inventory.json |

The run did not discard E18's three unmatched days. The T-7 paired choice was unavailable and T-6 had no matching repair row; the day classes were therefore resolved only through P-2's documented PD-542 override.
