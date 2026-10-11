# Needs register inputs — Phase C, updated 6 Oct 2026

This file separates client evidence still needed from owner decisions already made. Run-01 evidence remains historical. Implemented decisions are on issues/pf-integration at b3abd7b1; the live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending.

## Client inputs still needed

| Need | Why it matters | Owner | Run state / follow-up |
|---|---|---|---|
| Real daily rates for يوميات: E05, E12, E16, E27, E37, E40. | The workbook salary field is monthly; the run temporarily derived a daily rate. | Client payroll / HR | Run-01 entered monthly salary as daily rate. PD-692–694 now permit an audited same-start correction while open; use the client’s real rates in future runs. |
| Actual hire dates for E18, E20, E25, E39 and the C17 SS cohort. | SS eligibility depends on actual employment dates; the workbook contains no hire dates. | Client HR | Four dates were moved to 30 Jun as a labelled workaround. Treat the C17 SS result as provisional until dates are confirmed. |
| Confirm E18’s badge/device assignments for the quarantined OUT events on 2, 12, and 29 Jul. | Site-wide mapping is the default and a device exception is supported, but the client must identify the real badge assignment. | Client timekeeping / HR | PD-686–688 settle mapping scope and precedence. The cross-reader implementation retest remains pending. |
| Confirm the source approval for E40 manual attendance at 8 h per July day before final client approval. | C22 has no fingerprint source; final client approval now makes attendance immutable. | Client supervisor / HR | Run-01 C22 basic difference was 1,131.0000 JOD. Do not enter a correction after final approval. |
| Provide source evidence or explanations for the remaining F-11 typed-vs-punch dates. | The cause may be source evidence or an attendance discrepancy; the current comparison does not prove a product defect. | Client timekeeping / payroll | F-11 remains open. Do not classify these amounts as product impact without evidence. |
| Confirm whether E20’s BM 102 JOD is a payslip deduction or a P-7 settlement component. | The owner decision has not selected the business treatment, and carry-over into a later version remains unverified. | Client payroll | C16 was NOT_EXERCISED; the run lacked an A-6 settlement category. Keep OD-8 open. |
| Confirm C24’s written-rule outcome with the business owner. | The product followed PD-673: no SS deduction when there are no qualifying days; workbook net is −59.625 JOD while system net is 0. | Client payroll / product owner | Case status is COVERED. The confirmation remains open as OD-7. |
| Resolve the E18 rest-day expected amount with its source owner. | The workbook figure is 181.1129 JOD and written-rule calculation is 220.1764 JOD. | Client payroll / product owner | Keep both figures open; do not choose one in this evidence reconciliation. |

## Owner decisions recorded 6 Oct 2026

| Finding / need | Final decision | Implementation status |
|---|---|---|
| F-02 | Client-final approval is immutable; unresolved attendance is blocked by the T-2 department/day readiness gate before signing (PD-681–685, PD-701–705). No post-final correction or return. | Implemented; live UI retest pending. |
| F-03 | Returned internal T-2 cells use the same edit-right rule as paste (PD-684). | Confirmed bug fixed; live UI retest pending. |
| F-04 | Site-wide mapping default; explicit device override; device wins over site; same-tier collision requires human resolution (PD-686–688). | Implemented; live UI retest pending. |
| F-05 | Approved leave cannot be cancelled. Empty A-7 schedules are refused and block P-5 approval; explicit 0% is valid unpaid leave (PD-698). | Setup guard implemented; existing approved snapshots are not rewritten. |
| F-07 | Final payment run → P-2 Freeze → P-12 Settlement → P-10 Disbursement → P-11 Close; freeze is not month close (PD-689–691). | Implemented; live UI retest pending. |
| F-10 / N-6 | Same-start-date audited rate correction while open; proposed/closed periods use the differences workflow (PD-692–694). | Implemented; live UI retest pending. |
| F-01 | Missing MIG-OPENING-POST outside P-8-seeded installations caused raw Error / 500. Posting is fixed, atomic and idempotent (PD-695–696). | Implemented; live UI retest pending. |
| OD-6 | Exact punch-derived seconds by default; rounding only under an explicit configuration (PD-697). This supersedes the 5 Oct ruling. | Implemented; exact-duration UI retest pending. |

## Historical environment and tooling notes

- Run-01 P0 had no data_scope rows; A-13 granted minimum PHOSPHATE access through the UI.
- The first payroll halted on missing SS wage bounds; bounds were added through P-8.
- The original run used a static app build and incurred harness retries. Those are historical run facts, not evidence about the 6 Oct UI retest.
- Retain server traces for future 5xx failures. Run-01 F-06 had no retained server trace; F-01’s root cause is now documented under PD-695–696.
