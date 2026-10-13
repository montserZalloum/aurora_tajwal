# JPMC & Shadeeh — final sequence-2 comparison

Period `2026-07`; database `tajwal_qa_jpmc_202607`; 27 aliases; JOD unless marked hours. Both runs are the latest audit sequence, completed with no halted slips:

| Cell | Run | Aliases / slips |
|---|---|---|
| «الأبيض / Belt JPMC» | `01M4RHTHMDW8NSHKK3185TERZN`, sequence 2 | J01,J03,J04,J06,J10,J11,J12,J14,J15,J16,J17,J18,J19,J21,J25,J27 / 16 |
| «الشيدية / Belt JPMC» | `01M4RHTRRCYS004561S7YN8P4Y`, sequence 2 | J02,J05,J07,J08,J09,J13,J20,J22,J23,J24,J26 / 11 |

Sequence 1 is preserved at [`../system/payslips-attempt1.json`](../system/payslips-attempt1.json) and [`comparison-attempt1.md`](comparison-attempt1.md); latest slips are [`../system/payslips.json`](../system/payslips.json). No close or payment was run.

## Hours and attendance

`compare_hours.py` compared all 837 person-days × four classes (3,348 cells). All 3,348 payroll hour cells match both workbook and written-rule classifications. Payslip hours match for all 27 aliases.

The 837 expected person-days (27×31) contain 731 positive-hour days and 106 blank/zero days. The read-only DB has 731 attendance/classification rows; all 731 positive days match. The 106 blank/zero cells have no punch or row and the workbook gives no reason. They are zero/absent input days with unknown status, not missing positive work. See [`hours/comparison.json`](hours/comparison.json) and [`../system/attendance.json`](../system/attendance.json).

## Payslip money

`compare_payslips.py` compared 432 rows: 295 exact workbook matches, 110 differences, and 27 `other_deductions` rows without a system-line mapping. For JPMC the run-scoped map [`../data/stage3-jpmc-payslip-line-map.json`](../data/stage3-jpmc-payslip-line-map.json) maps the expected allowance category to `allowance_general`, `allowance_personal`, `allowance_purpose`, and `bonus`; the shared comparator was not changed for this run. Full output: [`payslips/comparison.json`](payslips/comparison.json). Every difference and every non-comparable row is classified in [`payslips/adjudicated.csv`](payslips/adjudicated.csv). Class tags overlap when a total has multiple causes.

| Category | Match | Differs | Not comparable |
|---|---:|---:|---:|
| advance_recovery | 18 | 9 | 0 |
| allowances | 21 | 6 | 0 |
| annual_leave_pay | 26 | 1 | 0 |
| bank_net | 10 | 17 | 0 |
| basic | 17 | 10 | 0 |
| gross | 15 | 12 | 0 |
| holiday | 27 | 0 | 0 |
| income_tax | 22 | 5 | 0 |
| net | 10 | 17 | 0 |
| other_deductions | 0 | 0 | 27 |
| overtime | 17 | 10 | 0 |
| rest_day_friday | 18 | 9 | 0 |
| salary_difference | 27 | 0 | 0 |
| sick_leave_pay | 27 | 0 | 0 |
| social_security | 26 | 1 | 0 |
| total_deductions | 14 | 13 | 0 |

The overlapping classifications on 110 differing rows are product 52, source_inconsistency 38, harness 37, environment 20, owner_ruling_needed 8; input 0 and uncertain 0. The 27 non-comparable `other_deductions` rows are harness limitations.

| Alias | Line / amount | Class and cause |
|---|---|---|
| J09, J17 | `advance_recovery`: expected 200 JOD each; latest system amount 0 | `product`, existing G-49 completed-run variant. The latest slips omit these two of nine sequence-1-bound recoveries. All nine omitted recoveries total 995 JOD. |
| J07 | `rest_day_friday`: workbook 214.5145; written-rule 217.7419; system worked-rest 159.6774 JOD | `product`, G-55. Combined basic+rest differs from the BR-6a candidate by 10.7526 JOD. |
| J10 | `rest_day_friday`: workbook 107.6603; written-rule 110.3006; system worked-rest 39.9193 JOD | `product`, G-55. Combined basic+rest differs from the candidate by 1.5642 JOD. |
| J21 | `rest_day_friday`: workbook 180.6450; written-rule 256.3416; system worked-rest 97.9838 JOD | `product`, G-55. Combined basic+rest differs from the candidate by 15.8357 JOD. |
| J27 | `rest_day_friday`: workbook 32.2580; written-rule 41.9355; no separate system worked-rest line | `product`, G-55. Paid rest is folded into basic; the combined amount differs by 1.7921 JOD. |
| J21 | `overtime`: workbook 81.6532 vs written/system 18.1451 JOD | `source_inconsistency`, SI-013/SI-015. System follows the written OT rule. |
| J02 | `overtime`: workbook 0 vs system 235.8870 JOD | `source_inconsistency`, SI-007. Monthly SALARY AN is blank while `الدوام` reports paid OT. Same source class applies to SI-008…014; system follows the written rule. |
| J04 | `basic`: workbook 627.2727 vs written/system 434 JOD | `owner_ruling_needed`, PAY-J04. The SALARY!AV31 override has no independent instruction. |
| J05 | `annual_leave_pay`: workbook 29 / BR-10b candidate 126 vs system 0 JOD | `owner_ruling_needed`, LEAVE-J05. The 72 hours were deliberately not entered. |
| J08 | `income_tax`: workbook 0 vs system 51.4487 JOD | `environment`, labelled unconfirmed G-28 Jordan-2026 workaround. J09=41.3743, J02=19.2741, J21=17.9618, J07=6.0558 are in the same class. |
| J27 | `social_security`: workbook 45 vs system 0 JOD | `source_inconsistency`: manual SALARY!BK54=45 with 14 qualifying days under the configured `>16` threshold. |
| J21 | `allowances`: expected 431.8182 vs displayed 431.8181 JOD | `harness`: general and personal lines are present; exact amount readback reconciles, but the payslip `amount` is stored at four decimals. Five other prorated allowances have the same sub-0.0001 display residue. |
| J02 | `basic` 503.2258 + `rest_day_friday` 296.3710 vs system basic 600.0000 + worked-rest 199.5967 JOD | `harness`: monthly paid rest is folded into basic; the combined amount matches within storage precision. |
| J20 | gross written-rule 318.804985 vs stored gross 318.8048 JOD | `harness`: line amounts persist at four decimals; exact amount readback reconciles. |

No allowance input difference remains. The ten E-3 rows (nine general D amounts and J21 personal BB=250) are verified in [`../data/stage2-allowances-readback.json`](../data/stage2-allowances-readback.json); latest general/personal lines are in [`../system/payslips.json`](../system/payslips.json). The six apparent allowance deltas are four-decimal display persistence, not omitted inputs.

## Advance binding after sequence 2 — G-49 variant

Read-only `advance_installment.posted_payslip_line_id` and line joins show nine instalments still bound to sequence 1: J02=50, J03=50, J05=175, J06=100, J09=200, J11=100, J15=70, J17=200, J26=50 JOD. The latest sequence-2 slips for these aliases carry no `advance_repayment` line. J14's 200 JOD installment, deferred on attempt 1, is now posted to Albayda sequence 2 after the allowance correction increased its pre-installment net above the installment amount.

There are ten posting lines across the two sequences (nine on sequence 1, one on sequence 2) and no duplicated installment pointer. The latest sequence nevertheless omits 995 JOD. Verified cause: the nine `posted_payslip_line_id` values still point at old sequence-1 lines while the current slips are sequence 2; see [`../data/stage3-p2-advance-binding.json`](../data/stage3-p2-advance-binding.json). This is the completed-run recompute variant of existing G-49; no new G-ID is proposed. G-48 remains not reproduced in the accepted registered-wage assessment readback [`../data/stage1-p2-money-audit-readback.json`](../data/stage1-p2-money-audit-readback.json).

## BR-6a weekly paid rest

The rule text says Saturday–Thursday worked ÷ available roster days. The REF calculator follows that wording; it was not changed. The system reads accepted off-pattern rest work into `worked` without adding those dates to `available`. J21 weeks 3 and 4 each read **6/5**; July 11/18/25 accepted rest work contributes to the numerator. J07/J10/J27 also include rostered Fridays in system availability. Whether rostered Friday counts in Sat–Thu availability needs owner confirmation; keep that note in proposed G-55.

| Alias | Roster hours | System worked / available | System paid rest | REF worked / available | REF paid rest | Accepted off-pattern rest dates | Class |
|---|---:|---:|---:|---:|---:|---|---|
| J07 | 216 | 24 / 27 | 28.4442h | 18 / 24 | 24.0000h | Jul 10, 11, 24, 25 | product |
| J10 | 216 | 24 / 27 | 28.4442h | 20 / 22 | 29.0909h | Jul 20 | product |
| J21 | 176 | 23 / 22; w3–4 6 / 5 each | 72.0000h | 20 / 22 | 65.4545h | Jul 11, 18, 25 | product |
| J27 | 216 | 14 / 27 | 16.5925h | 13 / 24 | 17.3333h | none | product; Friday scope owner confirmation |
| J14 | 176 | 10 / 22 | 32.7272h | 10 / 22 | 32.7273h | none | match |
| J20 | 176 | 18 / 22 | 58.9089h | 18 / 22 | 58.9091h | none | match |

Full dates and raw parameters: [`../data/stage2-br6a-readback-adjudication.json`](../data/stage2-br6a-readback-adjudication.json). G-23 remains the closest existing family for the 51 stale `roster_mismatch` queue rows (24 July + 27 September); no new queue gap is proposed. Existing G-28 is the labelled tax environment, G-38 is related daily-rest behavior, and G-50 bounds were set before P-2. Keep proposed G-54 for the missing flat daily rest-rate control and proposed G-55 for BR-6a; do not edit `qa/coverage/GAPS.md`.
