# Cementra May 2026 — delta 3, attempt 2

## Result

Attempt 2 restored the working database from _snap_imported, accepted all 72 public-holiday attendance records, completed 21 daily sheets through the client representative, saved all ten signed BE adjustments through P-7, and computed May twice. Both P-2 runs completed 60 slips with zero halts. The second run is the comparison basis. Ten daily sheets were not chain-approved because they still failed T-2 readiness; P-2 nevertheless enabled and computed the one requested department cell. No payroll close or payment was run. The final snapshot is _snap_computed_r2_seq2; the stack is stopped.

The R2 oracle marker is present and records the folded monthly-basic correction and the earlier-client comparator regression. See [the R2 comparison](compare/comparison.md), [coverage matrix](coverage-matrix.csv), and [attempt 1 report](REPORT-attempt1.md).

## Case verdicts

Counts were recounted from all 22 rows in coverage-matrix.csv: **4 COV, 8 PART, 1 GAP, 9 N-E**.

| Case | K-id | Verdict | Class / decision | Evidence |
|---|---|---|---|---|
| Monthly salary with M roster, Friday ratio and historical Eid lump | K-020 | PART | Product candidate G-55 on rest quantities; OR-11 owner ruling for allowance interpretation | [R2 comparison](compare/comparison.md), [rest readback](compare/rest-entitlement-by-person.csv), [payslips](system/payslips-r2-seq2.json) |
| Daily wage on fixed non-crew K pattern | K-021 | PART | G-64 candidate: PH calendar overlay; rate resolved at 9 JOD/day | [R2 comparison](compare/comparison.md), [attendance](system/attendance-r2-seq2.json) |
| Rostered overtime / long day | K-006 | PART | Input OT-AUTH; G-64 candidate classification; 24-hour clock spans uncertain (synthetic) | [OT approvals](data/stage3-cem05-ot-authorizations.json), [queue classifications](data/stage3-cem05-queue-classifications.csv) |
| Concurrent second contract / true double shift | K-007 | N-E | Expected: no second-contract evidence | [reference case](../../reference/cases.md), [world](system/world.json) |
| Work on an M rest day / Friday work | K-008 / K-030 | COV | Eight instructed cells / 104 h accepted; rest-day premium lines read back | [acceptances](data/stage3-cem05-rest-day-acceptances.json), [payslips](system/payslips-r2-seq2.json) |
| May public-holiday work | K-201 | PART | All PH records accepted; M ×1.5 paid; K overlay finding G-64 | [PH acceptance](data/stage3-cem05-ph-acceptances.json), [attendance](system/attendance-r2-seq2.json) |
| Weekly rest qualification, minimum 3 qualifying days | K-055 | PART | Nine persisted BR-6a quantity differences; G-55 rechecked; M19/M36 remain OR-02 | [comparison](compare/comparison.md), [per-person rest](compare/rest-entitlement-by-person.csv) |
| Eid holiday-allowance eligibility, continuity, and work stacking | K-056 | PART | OR-11: system, R2 whole-May candidate, PH-block-only ruling, and workbook are compared | [comparison](compare/comparison.md), [oracle](calc/expected.json) |
| General allowance proration and manual exceptions | K-048 / K-013 | PART | OR-10 inputs applied; G-64 fixed-day-denominator limitation; M resolves 21 | [money inputs](data/stage3-cem05-money-inputs.csv), [comparison](compare/comparison.md) |
| Social-security type/threshold and workbook formula omissions | K-017 / K-049 / K-061 | COV | 34 instructed enrolments at 290; G-48 not reproduced | [payslips](system/payslips-r2-seq2.json), [world](system/world.json) |
| Sick leave and annual leave | K-012 / K-010 | PART | M33 BF/BG input difference, no dated evidence (OR-06); annual leave N-E | [world](system/world.json), [comparison](compare/comparison.md) |
| Current-month and old advance recovery | K-014 / K-015 | GAP | G-49 reproduced: all 29 May instalments stay posted to sequence 1 | [advance binding](data/stage3-cem05-advance-binding.json), [sequence-2 payslips](system/payslips-r2-seq2.json) |
| Signed salary differences / فروقات | K-057 | COV | All ten P-7 values appear as sequence-2 lines | [P-7 adjustments](data/stage3-cem05-adjustments.json), [sequence 2](data/stage3-cem05-p2-sequence2.json) |
| First/last appearance is mid-month; no employment dates | K-032 / K-033 | COV | EMPLOYMENT-DATES and E-2 hire dates applied; no end dates inferred | [money inputs](data/stage3-cem05-money-inputs.csv), [world](system/world.json) |
| Repeated name, distinct row/employee number, outside totals | K-058 | N-E | OR-01: M61 not created | [world](system/world.json), [reference case](../../reference/cases.md) |
| Payment-channel summary defects | K-059 | N-E | Workbook-only source inconsistency | [self-check](../../reference/self-check.md) |
| Sick-pay denominator hard-coded to 240 | K-060 | N-E | Workbook-only; no dated M33 sick leave was entered | [self-check](../../reference/self-check.md) |
| Deleted social-security formula cells | K-061 | N-E | Workbook-only source inconsistency | [self-check](../../reference/self-check.md) |
| Abandoned Sheet1 payroll copy | K-062 | N-E | Workbook-only source inconsistency | [self-check](../../reference/self-check.md) |
| Row-90 audit and hour controls | K-063 | N-E | Workbook-only source inconsistency | [self-check](../../reference/self-check.md) |
| Site allowance | K-202 | N-E | Payroll-only; no sale rate or invoice evidence | [world](system/world.json), [reference case](../../reference/cases.md) |
| Synthetic device behaviours | K-101–K-106 | N-E | No device anomaly requested; synthetic clock conclusions remain uncertain | [punch inputs](../../punches/README.md), [manifest](../../punches/manifest.json) |

## Attempt 1 sheets and attempt 2 chain

Attempt 1's 12 blocked sheets all stopped at T-2's site sign/send readiness for department الراجحي, before an approval station was issued. The nine non-PH dates were 10 May (2 over_20h_span items), 11 May (3), 12 May (2), 16 May (1), 18 May (2), 19 May (1), 20 May (1), 21 May (1), and 31 May (1). The three PH dates were 25 May (15 out_of_roster_not_accepted records), 26 May (10), and 30 May (47 PH out-of-roster plus 4 over_20h_span).

In attempt 2, U-121 used T-2's accept-out-of-roster path on all 72 PH-date work records. Readback shows 38 M records / 472 h and 34 K records / 424 h accepted, with no PH-date attendance row left at zero payable seconds. The K records remain K ordinary wage hours; the global holiday calendar overlays K's every-day pattern for 392 hours, while 32 hours classify basic. There is no K PH premium line. The acceptance paths and per-date counts are in [PH acceptance evidence](data/stage3-cem05-ph-acceptances.json) and the read-only [attendance readback](system/attendance-r2-seq2.json).

All 31 sheets were materialized again. Twenty-one completed U-121 → U-112 → U-133 → qa-cem05-clientrep (84 approval actions). Ten remain blocked before approval: 10, 11, 12, 16, 18, 19, 20, 21, 30, and 31 May. The nine non-PH dates still have over_20h_span readiness items. On 30 May, the remaining blockers are 30 midnight_ph_choice and 4 over_20h_span items. No bypass or bulk acknowledgement was used. [Approval readback](data/stage3-cem05-sheet-approvals.json) includes the per-date text. The sheets were not chain-approved where T-2 refused send.

## Import, queues, BE and payroll

The 2-person import and full import remain the accepted attempt-1 import evidence: M04/M01 first (one 16-hour record and one synthetic 24-hour record on the entry date), then 2,208 rows with 2,114 inserted, 94 overlapping the first import, and zero quarantines. Attempt 2 restored from _snap_imported; it did not import punches again.

The one queue read is classified row by row in [stage3 queue classifications](data/stage3-cem05-queue-classifications.csv): 727 queue items total — 515 exact OT authorizations (4,183 queued hours), 5 workbook long-day rows, 72 PH acceptance rows, 41 attendance facts, 60 open-ended placeholder mismatches, 32 uncertain synthetic-time rows, and 2 stale G-23 roster-evidence rows. Separately, eight M rest-day cells / 104 h were accepted. Including the 15 K PH-date OT excess records that were not separate queue entries, OT-AUTH covered 530 person-days / 4,335 h. Absences remain attendance facts; no leave or end dates were invented. The 2 G-23 candidates are M35 and M33: T-7 says actual_seconds=0 while the R2 attendance readback totals 252 h and 200 h respectively; this is queue evidence, not a P-2 money change.

U-104 entered all ten BE adjustments through P-7 after the first compute; A-6 positive/negative categories already existed. Sequence 2 contains the ten exact settlement components: M24 +24.17, M30 +21.75, M32 +12.08, M39 +9.00, M44 +24.17, M46 +21.75, M51 +11.27, M52 +12.08, M55 +12.08, and M57 −40.00 JOD. Persisted total is +108.35 JOD. M57 reduces net by 40 but appears as +40 gross / +40 deductions versus the oracle convention; classify presentation as OR-05, not a net defect. Six small BE comparison deltas are directed two-decimal input values versus full-precision workbook formulas.

P-2 readiness showed six Jordan-2026 workaround brackets, the P-8 SS bound, 34 SS enrolments, and 28 E-9 hire dates. U-104 made exactly one P-2 call for May / سمنترا — الراجحي / الراجحي at each sequence:

| Sequence | Run id | Result |
|---|---|---|
| 1 | 01M4V9CAB1JD07V5GZ1J4Y2ZSR | Completed; 60 slips; 0 halts |
| 2 | 01M4V9HDWR7FY2PVKN9HFSVG5G | Completed; 60 slips; 0 halts |

All 29 advance plans have 2,895 JOD principal and May due amounts totaling 2,670 JOD. Sequence-1 readback has all 29 instalments posted. Sequence 2 has zero advance_repayment lines, and all 29 posted_payslip_line_id values still point at sequence-1 lines: G-49 reproduced. No close or payment followed. P-2 and P-7 evidence: [preflight](data/stage3-cem05-p2-preflight.json), [sequence 1](data/stage3-cem05-p2-run.json), [BE/P-2 sequence 2](data/stage3-cem05-p2-sequence2.json), [advance binding readback](data/stage3-cem05-advance-binding.json).

## Comparison highlights

R2 adjudicated 379 money/component rows: 145 product, 125 owner_ruling_needed, 68 harness precision, and 41 input. The hour comparison has 110 mismatching rows: 71 product-classified K calendar-overlay rows, 8 uncertain synthetic-span rows, and 31 M61 OR-01 rows. Payslip-hour differences are 28 K overlay and 3 M61. The full alias/line/person-day table is in [compare/comparison.md](compare/comparison.md), [money rows](compare/adjudicated-money.csv), [hour rows](compare/adjudicated-hours.csv), and [payslip-hour rows](compare/adjudicated-payslip-hours.csv).

Largest sequence-2 net deltas versus the R2 written-rule oracle are M12 +258.9076 JOD (250 missing advance + 8.91 rest), M16 +199.9999 (200 advance), M04 +199.9999 (200 advance), M35 +163.3639 (150 advance + 13.36 rest), M50 +150.0000, and M60 +149.9999. G-49 is the dominant net cause. Full comparison and assigned classes are in [R2 comparison](compare/comparison.md).

## Explicit checks

- **Monthly 290/248:** effective rate is 1.1693548387 JOD/h. PD-364 / PRD §5.5.1 intentionally price one basic money line from basic + entitled rest + holiday-allowance hours divided by 8 × calendar days; the two separate hour lines have zero money. M04: 152 basic + 32.380833 rest + 40 allowance hours produce 262.3809 JOD. The 190 apparent G-65 rows in attempt 1 were a line-map/oracle error; G-65 is withdrawn.
- **Mid-month M06:** contract starts 18 May; 55 basic hours use the same 290/248 rate. The folded basic amount is 121.7799 JOD, not employed-days month proration.
- **Weekly rest / BR-6a:** system persisted quantities differ from the R2 BR-6a oracle by more than 0.01 h for nine aliases: M12 +7.61885, M13 +1.90456, M20 +7.61881, M23 +1.90456, M28 +6.85714, M33 +3.80948, M35 +11.42837, M38 +7.61905, M42 −1.71440 h. M19 and M36 return zero against the oracle's 8.00 and 9.14286 h, respectively; those mid-month partial-week values stay owner_ruling_needed OR-02. The database readback records the active weekly / nominal-8 / min-3 / weighted parameters and the persisted quantities; see [rest readback](compare/rest-entitlement-by-person.csv) and [R2 payslips](system/payslips-r2-seq2.json).
- **Holiday allowance / OR-11:** R2 retains both candidate windows because workbook history and the written rule's cutoff wording differ. The system emits 40 h for 34 M people and zero for M16/M19/M33/M36. This matches the R2 whole-May attendance-window candidate with continuity; the original PH-block-only convention qualifies M12/M20/M28/M35/M38, while the workbook has 48 h for 36 rows. This remains OR-11, not a product finding.
- **M PH ×1.5:** accepted M PH work is 472 h, paid as holiday_work for 827.9019 JOD at 1.5 × 290/248.
- **K PH dates / G-64:** accepted K PH-date attendance is 424 h; 392 h classify holiday_seconds and 32 h basic_seconds. K has no holiday_work line or PH multiplier; K basic plus overtime stays at the same 1.125 JOD/h, so 152 h move from OT to basic with no total K cash change (7,119 JOD). This is the calendar overlay, not a K premium claim.
- **Daily OT ×1.0:** effective K rule is same_rate, multiplier 1.0000; M01's 148 h at 1.125 JOD/h is 166.50 JOD.
- **Allowances:** M denominator resolves to 21 pattern days; D=25 was entered only for M12/M20/M25/M33/M34. Stored values are 21.4285, 22.6190, 25.0000, 17.8571, and 22.6190. Personal allowances are M03=60, M47=40, M56=32. M17/M59 were left out per OR-10. The editor offers worked_days / pattern_days, not a fixed 31-day K denominator; K resolved to 25 through the holiday overlay, and no K D allowance was due in May.
- **SS:** 34 people enrolled at 290, matching BK=21.75; 24 M plus 10 K satisfy the configured coverage rules and 26 are not enrolled. G-48 was not reproduced. The P-8 bound preceded both computations.
- **Advances:** 29 plans, 2,895 JOD principal, 2,670 JOD due in May; all 29 line bindings stayed on sequence 1 after sequence 2 (G-49).
- **BE:** ten P-7 lines land on sequence 2, +108.35 JOD total, with M57's signed presentation noted under OR-05.

## Findings, actions, and run evidence

Existing IDs rechecked: G-23 stale roster metadata (2 rows); G-48 not reproduced; G-49 reproduced; G-55 rest calculation readback. Proposed local candidates G-63 (A-9 daily_wage dry-run pricing) and G-64 (K PH calendar overlay / fixed allowance denominator) remain described in [findings.md](findings.md); neither is yet in the central GAPS register. G-65 is withdrawn by PD-364. No new ID beyond the proposed G-63/G-64 pair is filed.

Attempt 2 added or changed no shared actions. It reused T-2 accept, T-7 queue read, A-17 OT authorization, A-21 reason code, P-7 adjustment, P-2 compute, and the daily-sheet chain actions. In the cumulative lane, A-8 added createHolidayCalendar and its A-8 smoke passed 1/1 on the disposable smoke clone; A-10's nullable-parameter fill was changed and exercised while setting the daily OT base_override to null. The original Stage 0 t10 smoke passed 1/1. No new delta-3 smoke was needed because no action changed in this attempt.

Per-person setup and money inputs are in [stage3 money inputs](data/stage3-cem05-money-inputs.csv). The final system files are [sequence-2 payslips](system/payslips-r2-seq2.json) and [sequence-2 attendance](system/attendance-r2-seq2.json). Full decision rows are in [journey-log.md](journey-log.md); stack, snapshot, port, and DB inventory are in [scope-and-environment.md](scope-and-environment.md). Stage3 lane metrics are in [stage3-lane-metrics.json](data/stage3-lane-metrics.json).
