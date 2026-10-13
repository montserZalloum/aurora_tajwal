# Findings — Cementra Other July 2026

## F-01 — Concurrent segments do not split across same-day contracts

**Class:** product · **Case:** K-007 · **Proposed:** G-57 (new behavior; do not edit `GAPS.md`).

The two-person import exposed C07's two contracts: P at 2.25 JOD/h and S at 1.25 JOD/h. On 2026-07-03 the source had 08:00–16:00 P and 16:00–00:00 S. The inspected item text says `إسناد العقد ينشئ الحضور` and instructs the reviewer to choose one active contract “for this day”. The attempted T-7 `إسناد وإنشاء الحضور` route returned HTTP 201 but persisted both pairs to P; this was not a refusal, and no alternate split path was named. The read-back reports the evening pair as P/2.25, expected S/1.25; the attendance record contains 16 device hours, is out of roster and has zero payable seconds. There is no second-contract segment on that date. The route offers one contract for the person-day and no segment split control; no alternate path was named. The full import read-back has 62 C07 segments: 53 correct, 1 misattributed and 8 unattributed across four other multi-contract Fridays. Ten attribution items remain open across C01/C06/C07 to avoid assigning the wrong contract. Evidence: [gate](data/stage2-c07-attribution-gate.json), [full import segments](data/stage2-c07-full-import-segments.json), [queue dispositions](data/stage2-queue-dispositions.csv), [computed attendance](system/attendance.json), [T-7 detail](data/stage2-t7-cemo-item-details.json).

## F-02 — Stale queue evidence after second import

**Class:** product · **Existing:** G-23.

Twelve July `roster_mismatch` items were created with `actual_seconds=0` during the first 2-person import at 08:47. The complete file import at 09:02 added attendance on those contracts, but the open item evidence stayed at zero. Their stale counter did not feed payroll; no queue acknowledgement was issued for these items. C02 is excluded from the stale group because its 152 h versus 208 h monthly roster is still a genuine input difference with no absence reasons. C12's item was separately acknowledged with the accepted one-contract input cause. Nineteen September roster-only items are outside the covered month and remain open as setup input artifacts. Evidence: [pre-decision queue read-back](data/stage2-cemo-queue-details.json), [post-import event/contract totals](system/attendance.json), [all queue dispositions](data/stage2-queue-dispositions.csv).

## F-03 — Computed C06 primary slip has negative net

**Class:** product · **Proposed:** G-58 (new behavior; do not edit `GAPS.md`).

The single P-2 run completed with 19 computed slips and no halts. C06:P has gross 137.25 JOD, deductions 171.75 JOD (21.75 SS + 150 advance repayment), and net −34.50 JOD with `status=computed` and `halt_reason=null`. The run is sequence 1, completed, with an empty halt list. The P-2 preflight text says BR-9e/INV-12 withholds negative-net slips and never computes them below zero. The per-contract DB read-back confirms the persisted line amounts and totals. Evidence: [P-2 preflight](data/stage2-cemo-p2-preflight.json), [single run](data/stage2-cemo-p2-run.json), [payslips and SQL evidence](system/payslips.json).

## F-04 — C12 duplicate non-overlapping SALARY row

**Class:** source_inconsistency (workbook), per delta-1 ruling.

C12 rows 42/47 share title «الشافطه» and rate 1.125 but cover Jul 23 (4 h) and Jul 27 (8 h), so they are not concurrent contracts. E-3 returned `يوجد عقد آخر لنفس الشخص على نفس الموقع والقسم والمسمى في نفس الفترة` (“a contract for the same person, site, department and job title already covers part of this period”) and named no alternate path. Given the identical title/rate and non-overlap, the refusal was reasonable; classify the workbook duplicate as source_inconsistency. C12 has one P contract. Its Jul 27 evening 16:00–00:00 segment stayed on P and the T-7 monthly mismatch was individually acknowledged with cause “C12 single contract (input)”; T-7 has no resolution-note field, so the run record preserves the cause. P-2 produced 12 h × 1.125 = 13.50 JOD basic; allowance is 25×2/26=1.9230 JOD (1.92 at 2 dp). Evidence: [probe](data/c12-same-post-probe.json), [resolution record](data/stage2-cemo-c12-mismatch-resolution.json), [computed attendance](system/attendance.json), [computed payslips](system/payslips.json).

## F-05 — No SS-pot or advance-recompute reproduction

**Class:** existing behavior check.

SS ran once per person on registered wage 290 JOD, with five `pot_below_actual` warnings and 21.75 JOD employee share each. This does not reproduce G-48. July instalments are on sequence-1 primary-contract slip lines; P-2 ran only once, so G-49's recompute path remains untested here. Evidence: [payslips](system/payslips.json), [P-2 run](data/stage2-cemo-p2-run.json).

## F-06 — Workbook category and precision differences

**Class:** source_inconsistency / owner_ruling_needed; no additional gap proposed.

The system's basic, OT and accepted Friday classification follows the written rule; several workbook SALARY totals place the same hours in different columns (C02, C04, C05, C11 examples in [comparison](compare/comparison-attempt1.md)). Exact proration amounts are stored at 4 dp; displayed fractional `quantity` values truncate (e.g. 3/26 displays 0.11, while amount uses 3/26). The 2 dp allowance cash amounts agree. Confirm only whether the fractional quantity should be displayed rounded or truncated.

## Gap references

- Existing: G-23 stale queue evidence; G-48 not reproduced; G-49 not retested; G-54 not implicated.
- Proposed from the allowed sequence: **G-57** person-day assignment cannot split same-day contract segments; **G-58** P-2 persists a negative-net contract slip despite the withholding policy.
- No other new G-id proposed.
