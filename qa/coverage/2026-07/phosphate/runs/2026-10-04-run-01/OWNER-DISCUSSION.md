# Owner discussion — Phosphate July 2026 coverage run 01

Prepared 6 Oct 2026 from the completed Run-01 evidence (4–5 Oct; build 314f2517; final payroll v4 01M46DQA3TNC2326GW1HYCKAND; July closed). The run evidence below remains historical. The owner decisions are implemented on branch issues/pf-integration at b3abd7b1. The live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending; this document records no retest results.

Sources: REPORT.md, findings.md, needs-register.md, needs-register-inputs.md, coverage-matrix.csv, journey-log.md, scope-and-environment.md, compare/comparison.md, compare/attendance-days.md, calc/owner-rulings-2026-10-05.md, and the 6 Oct decision handoffs.

Money is JOD, system minus client workbook unless a component impact is stated as a positive amount.

## Decisions recorded 6 Oct 2026

- **F-02 — Client approval is final.** Do not add attendance edits, rest-day acceptance, manual attendance, or a return route after the client’s final approval. The replacement is the T-2 department/day readiness gate before signing (PD-681–685), together with client-final immutability across human writes and recomputations (PD-701–705). The gate is implemented on issues/pf-integration; UI retest pending.
- **F-03 — Confirmed defect, fixed.** The T-2 grid now honors the internal returned-state edit right (PD-684). UI retest pending.
- **F-04 — Badge scope is decided.** Site-wide mapping is the default; an operator may explicitly choose a device-specific override; device scope takes precedence over site scope; same-tier collisions remain unresolved for a human (PD-686–688). UI retest pending.
- **F-05 — Approved leave is final and cannot be cancelled.** Remove N-4. An empty A-7 tier schedule is incomplete configuration, refused at A-7 and blocks P-5 approval; an explicit 0% tier remains valid unpaid leave (PD-698). Existing approved requests and snapshots are not rewritten. UI retest pending.
- **F-07 — Order decided.** Final payroll run → Freeze in P-2 → Settlement in P-12 → Disbursement in P-10 → Close in P-11. Freeze is separate from month close (PD-689–691). UI retest pending.
- **F-10 / N-6 — Rate correction decided.** An audited correction may use the original start date while the affected period is open; a proposed or closed period uses the differences workflow (PD-692–694). UI retest pending.
- **F-01 — Root cause known and fixed.** Installations not seeded by the P-8 loader lacked system reason code MIG-OPENING-POST; that produced a raw Error and HTTP 500. Posting is now atomic and idempotent, so the reconciled batch can be retried safely (PD-695–696). UI retest pending.
- **OD-6 — No rounding by default.** Attendance calculations use exact punch-derived duration in integer seconds. Rounding applies only when explicitly configured; PD-249 half-up behavior applies only to an explicitly selected rounding policy (PD-697). This supersedes the 5 Oct ruling in calc/owner-rulings-2026-10-05.md. Rounding-only differences in the old comparison are not current ruled divergences and should disappear on a rerun.

## Run-01 result

**Historical case result:** 12 covered, 9 partial, 4 gaps (C08, C15, C22, C25), and 1 not exercised (C16). C24 is COVERED: the product followed written rule PD-673; its business confirmation is still open as OD-7. 99 of 143 payslip lines matched the workbook exactly.

These are the 4–5 Oct run’s observed results, not a verdict on the new implementation. The 6 Oct fixes have not yet been verified in the live UI retest.

## Finding disposition

| Finding | Run-01 evidence | Current decision / implementation status |
|---|---|---|
| F-01 | E-9 opening-balance post returned 500 twice; C15 did not recover 400 JOD. | Root cause is MIG-OPENING-POST missing outside P-8-seeded installations. Fixed with atomic, idempotent retry (PD-695–696); UI retest pending. |
| F-02 | Sheets were signed before unresolved attendance was completed. | The no-return-after-final behavior is intentional. The missing control was readiness before signing; PD-681–685 and PD-701–705 implement the gate and final immutability. |
| F-03 | A returned internal T-2 cell stayed locked on 30 Jul. | Confirmed grid defect fixed under PD-684; UI retest pending. |
| F-04 | E18 lost 30 basic hours across 2, 12, and 29 Jul because cross-reader badge resolution failed. | Site default and device override precedence are implemented under PD-686–688; UI retest pending. |
| F-05 | Empty A-7 tiers created approved 0% snapshots; the run exposed no cancel/reapproval path. | Setup/configuration gap, not a cancellation need. PD-698 guards empty schedules; explicit 0% remains valid and approved requests remain final. |
| F-07 | P-12 could not settle before P-11 closed July; no P-2 freeze action was available in the run. | Order and separate P-2 freeze are decided under PD-689–691; UI retest pending. |
| F-10 / N-6 | QA entered monthly salary as a daily rate; 1 Jul retained the wrong predecessor rate. | The historical money is input error. The audited same-start correction path and closed-period differences workflow are decided under PD-692–694; UI retest pending. |
| F-11 | Several typed-hours and punch-hours differences remain unexplained. | Open. Do not classify these rows as product impact without source evidence. |
| F-06 | One P-2 deadlock was followed by a successful retry; no server trace was retained. | Uncertain; retain logs if it recurs. |
| C16 / F-09 | The 102 JOD BM deduction was not entered because the test world lacked an A-6 settlement category. | Not exercised / input. Keep OD-8 open for payslip-versus-P-7 treatment and later-version carry-over. |

## Reconciled money evidence

The 2,724.4141 JOD shown for the old “product” class is an absolute-difference sum over 11 rows. It is **unreconciled and overstated** as a product-impact total: it includes setup error, an SS knock-on, F-11 hours, unresolved expected values, and an accepted rest-day rule difference. It also omits an F-04 overtime loss because that loss was netted into an owner-ruling row.

The comparison data support a **937.6030 JOD historical, attributable subtotal** for the components that can be separated without resolving the open items:

- F-01 opening-balance recovery: 400.0000.
- F-04 missing E18 basic pay: 30 h × (945.60 ÷ 204) = 139.0588.
- F-04 missing authorized overtime: 6.75 h × ((945.60 ÷ 204) × 1.25) = 39.1103.
- Missing pre-sign rest-day pay under the applicable rules: E04 311.4339 plus E12 48.0000 (E12’s 72.0000 workbook amount uses ×1.5; the decided ×1.0 amount is 48.0000, so 24.0000 is a ruled difference).
- Arithmetic: 400.0000 + 139.0588 + 39.1103 + 311.4339 + 48.0000 = **937.6030 JOD**.

This subtotal does not include the open E18 rest-day comparison (181.1129 against the workbook versus 220.1764 under the written-rule calculation), or E40 C22 basic pay of 1,131.0000 because the client’s source approval for 8 h × 31 days still needs confirmation. E40 SS of 84.8250 is a consequence of zero qualifying attendance under PD-673, not a separate defect. F-03 is included in the overlapping rest-day evidence and is not added again.

The other supported pieces are:

- **F-11 / unexplained:** E04 38.0847 + E05 62.8627 + E12 28.0700 + E18 residual (272.3236 − 139.0588) 133.2648 = **262.2822 JOD**. Keep these unexplained pending source evidence.
- **Input / setup:** daily-rate entry error 1,108.9300 + 1,269.0911 = 2,378.0211; empty A-7 leave tiers 58.5075 + 63.6912 + 99.6800 + 49.8400 = 271.7187; missing A-6 settlement category for C16 = 102.0000. Total identified input/setup amount = **2,751.7398 JOD**. The C16 treatment remains OD-8.
- **Overtime decomposition:** E18’s old −17.5226 row combines a 6.75 h F-04 shortfall (−39.1103 at the system rule rate) and the rate divergence on 21 h (+21.5877 under PD-383/429); −39.1103 + 21.5877 = −17.5226, subject to displayed rounding.
- **Other non-rounding rule comparisons:** E12’s ×1.5 workbook versus ×1.0 rule is 24.0000 JOD; E18’s OT rate difference under PD-383/429 is +21.5877 JOD for the 21 h reference ceiling. These two absolute effects total 45.5877 JOD. C24’s −59.6250 JOD comparison follows PD-673, but OD-7 business confirmation remains open.
- **Rounding:** the old Phase D rounding comparisons belong to the superseded 5 Oct default. Do not carry the old 111.27 JOD owner-ruling absolute sum forward as a current accepted divergence. Exact-second results have not been observed; rounding-only differences should disappear on a rerun. The separate C24 PD-673 comparison remains −59.6250 JOD with business confirmation open under OD-7.

The separated items do not support a complete current-period total: the live retest and an exact-second rerun are pending, and the E18 rest-day expectation and client inputs remain open.

## Still open

- **OD-7 / C24:** product followed PD-673 and is COVERED; business confirmation of the zero-SS / zero-net result remains open.
- **OD-8 / C16:** confirm whether BM 102 is a payslip deduction or P-7 settlement component; P-7 carry-over to a later payroll version remains unverified.
- **E18 rest day:** keep both 181.1129 workbook and 220.1764 written-rule expectations visible; do not choose between them here.
- **Client data:** real hire dates and the resulting C17 SS comparison remain provisional; confirm E40’s manual-attendance source before a future client-final sign-off; obtain real daily rates and E18 badge/device source data.
- **F-11:** confirm the unexplained typed-vs-punch dates listed in findings.md and compare/attendance-days.md.
- **F-12:** the old T-7 final state showed no open 16 h / 24 h holds, but per-item decision receipts were not retained. This remains an evidence limitation for Run-01.
- **F-06:** the one-off 40P01 deadlock has no retained server trace and remains uncertain.

## 11. Contradictions and uncertain statuses

Each item from the previous Section 11 is marked as resolved, decided, or remaining:

1. **RESOLVED — F-04 class.** The final class is product for the historical defect; findings.md now records the site/device decision and branch fix under PD-686–688.
2. **RESOLVED — C16 / F-09 status.** C16 is NOT_EXERCISED and input/setup, not blocked by a missing product feature. OD-8 remains open for the business treatment and carry-over caveat.
3. **RESOLVED — F-10 / N-6.** The 2,378.0211 JOD historical overpayment is input error; the audited same-start correction decision is implemented under PD-692–694.
4. **RESOLVED — C24 status.** All run summaries use COVERED because the product followed PD-673. OD-7 remains open for business confirmation.
5. **RESOLVED — C06/C07 citations.** The coverage matrix and journey log both cite F-04/F-11 for C06 and F-04/F-11/F-12 for C07.
6. **REMAINS OPEN — E18 rest-day expected amount.** Keep 181.1129 against the workbook and 220.1764 under the written rule visible without choosing one.
7. **RESOLVED — misleading product total.** 2,724.4141 is labelled unreconciled and overstated. The evidence supports the 937.6030 separable historical subtotal plus the explicit open, input, and F-11 amounts above; no complete current total is claimed.
8. **RESOLVED — C25 / daily-wage rest multiplier.** The system rule remains ×1.0; the client workbook’s ×1.5 is a ruled difference. Run-01 did not exercise accepted C25 rest-day attendance. No post-final correction is introduced.
9. **RESOLVED — input-error count language.** The old “five of seven caught” wording is removed. QI-1 was partially corrected (1 Jul residue remained); QI-2/3 were corrected; QI-4’s empty tiers left immutable snapshots; QI-5 exposed missing pre-sign readiness; QI-6 remains pending real dates; QI-7 left C16 unexercised. The former QI-8 settlement attempt is explained by the missing UI freeze in the old build and is superseded by PD-689–691.
10. **RESOLVED — F-07 lane attribution.** The old UI had no separate freeze; the approved order is PD-689–691. The attempt before freeze is not presented as a user error.
11. **REMAINS OPEN — C17 input.** Four hire dates were moved to 30 Jun as a labelled workaround; actual dates must be confirmed before the SS result is final.
12. **RESOLVED / REMAINS UNCERTAIN — F-01 / F-06.** F-01’s root cause and fix are recorded under PD-695–696. F-06’s deadlock root cause remains unknown.
13. **RESOLVED — stale “no fixes” statement.** The implementation is on issues/pf-integration at b3abd7b1; live UI retest is pending in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/.
14. **REMAINS OPEN — F-12 evidence.** The final T-7 queue state is recorded, but individual decision receipts were not retained.
