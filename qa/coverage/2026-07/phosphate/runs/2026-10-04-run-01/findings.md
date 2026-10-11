# Findings — Phosphate July 2026 Phase C

These findings describe the 4–5 Oct 2026 run on build 314f2517. The owner decisions and fixes below were implemented afterward on issues/pf-integration at b3abd7b1. The live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending; no retest results are asserted here.

## Owner decision reconciliation — 6 Oct 2026

| Finding | Final decision / classification | Current status |
|---|---|---|
| F-01 | Cause was missing system reason code MIG-OPENING-POST on installations not seeded by the P-8 loader; raw Error produced HTTP 500. Posting is atomic and retry is idempotent (PD-695–696). | Fixed in branch; UI retest pending. |
| F-02 | The client’s final approval is immutable. Replace the former post-final correction/return request with the T-2 department/day readiness gate before signing (PD-681–685) and client-final immutability for human writers and recomputations (PD-701–705). | Implemented in branch; UI retest pending. No post-final correction route. |
| F-03 | Confirmed T-2 returned-internal grid-lock defect; shared returned-state edit rule fixed under PD-684. | Fixed in branch; UI retest pending. |
| F-04 | Confirmed product defect. Site-wide badge mapping is the default; device-specific mapping is an explicit override; device wins over site; same-tier collisions remain for a human (PD-686–688). | Implemented in branch; UI retest pending. |
| F-05 | Setup/configuration gap, not a need to cancel approved leave. Empty A-7 schedule is refused and blocks P-5 approval; explicit 0% remains valid unpaid leave; approved leave is final (PD-698). | Guard implemented; existing approved snapshots are not rewritten. |
| F-07 | Order decided: final payroll run → P-2 Freeze → P-12 Settlement → P-10 Disbursement → P-11 Close. Freeze is separate from month close (PD-689–691). | Implemented in branch; UI retest pending. |
| F-10 / N-6 | Same-start-date audited rate correction while the affected period is open; proposed/closed periods use the differences workflow (PD-692–694). The old overpayment remains a QA input error. | Implemented in branch; UI retest pending. |
| OD-6 | Exact punch-derived duration is the default; rounding requires an explicit configuration (PD-697). This supersedes the 5 Oct R-ROUNDING ruling. | Implemented in branch; exact-duration UI retest pending. |

## F-01 — E-9 opening-balance batch did not post

- **Run-01 class / severity:** product / blocks C15.
- **Run evidence:** HR U-133 created and verified the E40 opening advance in E-9, supplied all 12 control rows, and reconciled the batch. Posting returned HTTP 500 twice; no posted balance appeared.
- **Root cause and disposition:** MIG-OPENING-POST was missing on installations not seeded by the P-8 loader, causing a raw Error / 500. PD-695–696 make posting atomic and idempotent. Retry is safe and does not create a second plan or audit.
- **Money:** 400.0000 JOD was not recovered in Run-01.
- **Evidence:** data/opening-balance-finalization.json, data/opening-balance-post-probe.json, data/advances.json.

## F-02 — Run-01 signed sheets before attendance decisions were complete

- **Run-01 class / severity:** missing pre-sign readiness; the old build allowed unresolved attendance to reach final C-1 approval.
- **Run evidence:** The sheets were signed before out-of-roster work and manual attendance were resolved (QI-5). The completed C-1 sheet had no return action. That absence is now the intended final-approval rule, not a request for a post-final edit.
- **Decision and disposition:** T-2 department/day readiness must block unresolved attendance before approval advances (PD-681–685). Client-final attendance and recomputations remain immutable (PD-701–705). The implementation is in branch; live UI retest pending.
- **Cases / employees:** C08 rest-day work (E04, E12, E18), C22 manual attendance (E40), C25 daily-wage rest day, and related E04 Friday rows in C20.
- **Money:** compare/comparison.md reports E04 rest-day −311.4339, E12 rest-day −72.0000, E18 rest-day −181.1129 against the workbook or −220.1764 under the written-rule calculation, and E40 basic −1,131.0000. The reconciled subtotal treats E04 as 311.4339 and E12 at the written ×1.0 amount of 48.0000; E18 remains open and E40 requires client source confirmation. E40 SS −84.8250 is a PD-673 consequence of zero qualifying days, not a second defect.
- **Evidence:** screenshots/phosphate-c1-completed-return.png, data/rest-day-return-path.json, data/rest-day-approver-return-check.json, data/rest-day-cohort-results.json.

## F-03 — July 30 returned sheet locked its out-of-roster cell

- **Run-01 class / severity:** confirmed product defect / one C08 row.
- **Run evidence:** A-17 same-day overtime authorization changed the July 30 sheet fingerprint after C-1 cycle 1. The old approval cycle was superseded and returned to the preparer. On T-2 the E12 cell existed and was out of roster but still reported locked=true.
- **Disposition:** The shared active returned-internal edit rule now controls the T-2 grid (PD-684). Confirmed defect, fixed in branch; live UI retest pending.
- **Money:** included in the overlapping rest-day evidence; do not add a second amount.
- **Evidence:** data/jul30-approval-audit.json, data/rest-day-jul30-surface-readback.json, screenshots/phosphate-t2-returned-rest-day-accept-disabled.png.

## F-04 — E18's three cross-reader days had no repairable T-6 pair

- **Run-01 class / severity:** confirmed product defect / blocks direct payroll classification for three days; the P-2 override allowed the original run.
- **Run evidence:** E18's OUT events on the Karaj reader remained unknown_badge while known IN events were linked to E18. E-4 mapped only a device-scoped badge and its overlap check refused the second-reader row.
- **Decision and disposition:** Site-wide default mapping, explicit device override, device-over-site precedence, and human resolution for same-tier collisions are implemented under PD-686–688. Live UI retest pending.
- **Cases / impact:** E18 on 2, 12, and 29 Jul (30 basic hours); affects C06 and C07. Basic impact 30 × (945.60 ÷ 204) = 139.0588 JOD. The 6.75 authorized overtime hours not reached contribute 6.75 × ((945.60 ÷ 204) × 1.25) = 39.1103 JOD before the separate OT-rate comparison.
- **Evidence:** data/e18-pending-diagnostic.json, data/t6-paired-route-inspection.json, data/p2-blocker-inventory.json, data/payroll-rerun-attempt.json.

## F-05 — Run-01 approved leave captured an empty A-7 schedule

- **Run-01 classification:** setup/configuration gap, not a product need to cancel approved leave.
- **Run evidence:** Empty leave-tier schedules produced 0% snapshots on C10, C11, C12, and C26. Correcting A-7 afterward did not rewrite the approved snapshots.
- **Decision and disposition:** Approved leave is final and cannot be cancelled. A-7 refuses an empty schedule and P-5 blocks approval for a legacy empty schedule; explicit 0.00% remains a valid unpaid policy (PD-698). Existing approvals and tier_applied snapshots are not migrated.
- **Money in the original run:** E20 −58.5075, E25 −63.6912, E39 −99.6800 sick and −49.8400 annual; total 271.7187 JOD attributable to the empty setup.
- **Evidence:** data/p5-approved-leave-cancel-path.json, screenshots/p5-approved-action-C10.png, screenshots/p5-approved-action-C11.png, screenshots/p5-approved-action-C12.png, screenshots/p5-approved-action-C26.png, data/leave-tier-config.json.

## F-06 — First P-2 attempt returned a transient 500 / 40P01

- **Class / severity:** uncertain / nonblocking after successful retry.
- **Run evidence:** First attempt was reported as HTTP 500 with PostgreSQL SQLSTATE 40P01; a later attempt completed with the PD-542 override. The original server trace was not retained, so this remains unassigned to a product root cause.
- **Follow-up:** retain server traces if it recurs.
- **Evidence:** data/payroll-attempt.json and data/payroll-rerun-attempt.json; first-error detail came from the Delta 6 orchestrator review.

## F-07 — Run-01 could not reach settlement before close

- **Run-01 class / severity:** product workflow gap / blocked settlement and payment instructions in the old build.
- **Run evidence:** All 11 P-12 settle attempts returned HTTP 409; no settlement or instruction rows were created. P-2 had no separate freeze action in that build; P-11 closed the month.
- **Decision and disposition:** final payroll run → P-2 Freeze → P-12 Settlement → P-10 Disbursement → P-11 Close. Freeze is separate from month close (PD-689–691). Implemented in branch; live UI retest pending.
- **Evidence:** data/p12-settlements.json, data/p11-readiness-before-close.json, data/p11-close.json.

## F-08 — Income-tax bracket seed is absent

- **Class / severity:** environment / nonblocking under R-INCOME-TAX.
- **Run evidence:** P-2 reported tax_brackets_missing; the owner ruling ignored income tax, so payroll completed without tax lines.
- **Evidence:** data/review-queue-inventory.json, data/payroll-rerun-attempt.json, calc/owner-rulings-2026-10-05.md.

## F-09 — C16's one-off 102 JOD deduction was not exercised

- **Final class / severity:** input/setup; NOT_EXERCISED, not a product gap.
- **Run evidence:** The QA world had no A-6 settlement category, so the designed negative-category plus P-7 settlement-component path was not exercised.
- **Open:** OD-8 asks whether BM 102 is a payslip deduction or settlement component; P-7 carry-over into a later payroll version remains unverified.
- **Evidence:** data/p7-deduction-readback.json, system/payslips.json.

## F-10 — July 1 daily-wage rate remained the predecessor rate

- **Run-01 class / severity:** input error with a missing correction capability exposed.
- **Run evidence:** QA entered monthly salary as a daily rate. E-3 rejected a successor starting 1 Jul, so amendments began 2 Jul. E12 +1,108.9300 and E37 +1,269.0911 JOD remained wrong on 1 Jul.
- **Decision and disposition:** reason-required audited same-start correction is allowed while the affected period is open; proposed/closed periods use the differences workflow (PD-692–694). The historical money remains an input error.
- **Evidence:** data/daily-rate-corrections.json, system/payslips.json.

## F-11 — Other attendance-hour differences need adjudication

- **Class / severity:** uncertain / possible wrong-money differences.
- **Unexplained days:** E04 27 Jul; E05 22 Jul; E12 3 Jul; E18 1 and 3 Jul, 26 Jul, and 16 Jul; E18 5 Jul is also inconsistent with the typed reference. Keep source evidence open.
- **Money components:** E04 basic −38.0847, E05 basic −62.8627, E12 3 Jul −28.0700, and an unexplained remainder of E18 basic −133.2648 after separating 30 F-04 hours (139.0588 from the −272.3236 row).
- **Evidence:** data/attendance-pair-outlier-review.json, data/e04-pair-sql-readback.json, system/attendance.json, calc/expected.json, compare/attendance-days.md.

## F-12 — Run-01 lacks item-level receipts for cleared T-7 holds

- **Class / severity:** harness/evidence limitation; nonblocking.
- **Run evidence:** Final cohort readback showed zero open over_16h_person_day and over_24h_person_day rows, but per-kind resolution labels and reasons were not retained.
- **Evidence:** data/t7-cohort-worklist.json, data/review-queue-inventory.json.

## Historical input/setup errors

Run-01 recorded these seven items; the old statement that five were caught before close did not identify them and is withdrawn:

1. Monthly salary entered as daily rate; corrected from 2 Jul only, leaving the 1 Jul input residue (F-10).
2. Unauthorised overtime initially acknowledged as unauthorised; A-17 authorizations were later added.
3. E04 reversed IN/OUT spans accepted at T-7 before they were replaced on T-6.
4. Empty A-7 leave tiers created 0% approved snapshots (F-05).
5. Sheets signed before rest-day/manual-attendance decisions (F-02 exposure).
6. Hire dates set to 1 Jul by convention; actual client dates remain open.
7. No A-6 category created, leaving C16 unexercised (F-09).

The old P-12-before-freeze attempt is a separate workflow note: that build had no UI freeze action. It is superseded by the PD-689–691 order and is not recorded as a user error.
