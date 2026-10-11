# Needs register — Phosphate July 2026 coverage run 01

Updated 6 Oct 2026 against the owner’s final decisions and the implemented handoffs. Run-01 evidence remains historical. Implementation is on issues/pf-integration at b3abd7b1; the live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending.

## Decisions recorded 6 Oct 2026

- **F-02:** Client-final approval is immutable. Unresolved attendance must be cleared by the T-2 department/day readiness gate before signing (PD-681–685); client-final attendance and relevant recomputations are protected (PD-701–705). No post-final correction or return path.
- **F-03:** Confirmed T-2 returned-state grid defect fixed under PD-684.
- **F-04:** Site-wide badge mapping is the default; a device-specific mapping is an explicit override; device wins over site; same-tier collisions require a human decision (PD-686–688).
- **F-05:** Approved leave cannot be cancelled. Empty A-7 schedules are rejected and block P-5 approval; explicit 0% is valid unpaid leave (PD-698). Remove N-4.
- **F-07:** Final payment run → P-2 Freeze → P-12 Settlement → P-10 Disbursement → P-11 Close; freeze is separate from close (PD-689–691).
- **F-10 / N-6:** Audited correction from the original contract start date is allowed while the period is open; proposed or closed periods use the differences workflow (PD-692–694).
- **F-01:** Missing MIG-OPENING-POST on installations not seeded by P-8 caused the raw Error / 500. The post is fixed and retry is atomic and idempotent (PD-695–696).
- **OD-6:** Exact punch-derived duration is the default; rounding is an explicit configuration (PD-697). This supersedes the 5 Oct ruling; rounding-only differences from the old run should disappear on a rerun.

## Run findings and current disposition

| Ref | Run-01 result / original need | Current disposition |
|---|---|---|
| F-02 / former N-1 | Attendance was unresolved when the sheets were signed; the old report asked for a return after final approval. | That request is removed. The approved path is the pre-sign T-2 readiness gate plus client-final immutability (PD-681–685, PD-701–705). Implemented; live retest pending. |
| F-03 / former N-2 | Returned internal T-2 cell showed locked on 30 Jul. | Confirmed bug fixed under PD-684; live retest pending. |
| F-04 / former N-3 | E18’s three cross-reader days had no repairable pair. | Site default / device override behavior decided and implemented under PD-686–688; live retest pending. Actual badge assignments remain client data. |
| F-05 / former N-4 | Empty A-7 tiers created 0% snapshots on approved leave. | Setup/configuration gap now guarded under PD-698. No cancellation need; existing approved snapshots are not rewritten. |
| F-07 / former N-5 | Run-01 could not freeze and settle through the UI before close. | Order decided and implemented under PD-689–691; live retest pending. |
| F-10 / former N-6 | QA entered monthly salary as daily rate; 1 Jul was priced incorrectly. | Historical variance is input error. Same-start audited correction and closed-period differences workflow are implemented under PD-692–694; live retest pending. |
| F-01 / former N-7 | E-9 post failed twice, leaving 400 JOD unrecovered. | Root cause fixed and retry is idempotent under PD-695–696; live retest pending. |
| F-06 / former N-8 | One 40P01 deadlock was followed by a successful retry; no trace remains. | Uncertain, nonblocking. Keep server logs if it recurs; no confirmed product need. |

## Open owner decisions and evidence

| Item | What remains open |
|---|---|
| OD-7 / C24 | C24 is COVERED: product followed PD-673 and produced no SS deduction for zero qualifying attendance. Business confirmation of the −59.625 JOD workbook difference remains open. |
| OD-8 / C16 | Confirm whether BM 102 is a payslip deduction or a P-7 settlement component. Carry-over of P-7 components into a later payroll version remains unverified. C16 was NOT_EXERCISED because the run had no A-6 category. |
| E18 rest day | Keep the workbook comparison of 181.1129 JOD and written-rule expectation of 220.1764 JOD open. |
| Client data | Confirm real daily rates, real hire dates (including the C17 SS cohort), actual badge assignments for E18’s cross-reader events, and source approval for E40’s 8 h × 31 manual-attendance row before a future client-final sign-off. |
| F-11 | Explain the remaining typed-vs-punch day differences listed in findings.md and compare/attendance-days.md. |
| F-12 | Run-01 retained the final T-7 queue state but not per-item decision receipts for the cleared 16 h / 24 h holds. |

## Financial reconciliation

The raw 2,724.4141 JOD sum of absolute differences across the 11 rows tagged “product” in compare/comparison.json is **unreconciled and overstated**, not a confirmed product-impact total. The detailed split and arithmetic are in OWNER-DISCUSSION.md under “Reconciled money evidence.”

Separated historical components supported by the data:

- Product-attributable subtotal: **937.6030 JOD**, excluding the open E18 rest-day expectation and E40 manual-attendance source confirmation.
- F-11 / unexplained: **262.2822 JOD**.
- Input/setup: daily-rate entry **2,378.0211 JOD**, empty leave tiers **271.7187 JOD**, and missing C16 category **102.0000 JOD**.
- Rounding-only differences from the old run are superseded by PD-697 and should disappear on an exact-duration rerun. Do not carry the old 111.27 JOD R-ROUNDING absolute sum forward as an accepted current divergence.

## Other rulings retained

- يوميات rest-day pay remains ×1.0 under the written rule; E12’s 72.0000 JOD workbook amount is ×1.5 and differs by 24.0000 JOD from the 48.0000 JOD ×1.0 expectation.
- OT rate remains salary ÷ required hours × 1.25 under PD-383/429.
- Known non-rounding comparisons include E12’s 24.0000 JOD ×1.5-vs-×1.0 difference and the E18 OT rate effect of 21.5877 JOD under PD-383/429; C24’s 59.6250 JOD follows PD-673, with confirmation open as OD-7.
- Income tax remains out of scope under R-INCOME-TAX.

## Owner rulings, 8 Oct 2026

| Item | Ruling |
|---|---|
| OD-7 / C24 | Closed — PD-715: zero qualifying attendance → no SS deduction, net 0. The workbook's −59.625 JOD is not expected. |
| OD-8 / C16 | Closed — PD-716: BM 102 is a payslip deduction via an A-6 settlement category, not a P-7 component. |
| E18 rest day | Closed — PD-717: 220.1764 JOD (÷204, PD-429), not 181.1129. |
| C17 hire dates | Still open — owner obtains the four real hire dates from the client; the 30 Jun workaround stays until then. |
| F-11 | Still open — kept as client-input / source-evidence items, not product defects. |
| 3b unstaffed client station | Ruled option D (warn on T-2/T-16 + A-14 advisory, never block) — PD-714, lane oc-3b. |
