# Findings — Cementra May 2026, delta 3 attempt 2

## Existing gap IDs rechecked

| ID | Result | Read-only evidence |
|---|---|---|
| G-23 | Two T-7 roster_mismatch rows for M35 and M33 show actual_seconds=0, while R2 attendance totals are 252 h and 200 h. This is stale queue evidence; it did not change P-2 classification or money. | [T-7 queue read](data/stage3-t7-cem05-queues.json), [R2 attendance](system/attendance-r2-seq2.json), [queue row classes](data/stage3-cem05-queue-classifications.csv) |
| G-48 | Not reproduced. The 34 instructed enrolments all use registered wage 290 in SS assessments. | [R2 payslips and SS assessments](system/payslips-r2-seq2.json) |
| G-49 | Reproduced on a completed-run recompute. All 29 May instalments (2,670 JOD due) remain bound through posted_payslip_line_id to sequence-1 advance_repayment lines; sequence 2 contains zero advance_repayment lines. Principal is 2,895 JOD across 29 plans. | [binding readback](data/stage3-cem05-advance-binding.json), [sequence-1 lines](system/payslips-r2.json), [sequence-2 lines](system/payslips-r2-seq2.json), [SQL readback](sql/1791917417874-stage3-cem05-advance-installment-readback.txt) |
| G-55 | Rechecked on the BR-6a rest calculation. The active M rule snapshot reads weekly weighting, nominal day 8 h, minimum 3 qualifying days, partial-week weighted. Persisted rest_entitlement quantities differ from the R2 rule oracle by more than 0.01 h for nine aliases; M19/M36 are separately OR-02 partial-week cases. The run confirms the persisted output against the configured rule and oracle. It does not claim a lower-level cause beyond the saved calculation result. | [effective rules](data/stage1-cem05-site-rules.json), [R2 payslip-line readback](sql/1791917417829-stage3-cem05-payslip-lines-readback-seq2.txt), [per-person comparison](compare/rest-entitlement-by-person.csv), [BR-6a comparison](compare/comparison.md) |

## Product candidates for the central register

GAPS.md currently ends at G-62. These retain the attempt-1 proposed IDs from G-63 and do not create a second ID for already known behavior.

### G-63 — A-9 cohort dry run cannot price daily_wage from the contract rate

A-9 dry-run text says the cohort form cannot price pay_model.daily_wage from contract rates, and it skips 25 daily-wage kinds. The cohort price needs the K contract rate (9 JOD/day) and the 8-hour conversion (9 ÷ 8 = 1.125 JOD/h); individual P-2 contract pricing did succeed. This is a product limitation in the cohort dry-run adapter, not a harness failure and not a payroll-compute blocker. This remains consistent with the daily-wage pay model being site/contract configured under PRD §4.6 and PD-404; no decision says cohort dry run should omit this family.

Readback: [world/rule setup](system/world.json), [dry-run evidence](data/stage1-cem05-site-rules.json), [dry-run screenshot](screenshots/stage1-a9-cem05-dry-run.png), [money inputs](data/stage3-cem05-money-inputs.csv). The visible skip text is retained in the stage-1 A-9 evidence.

### G-64 — Client holiday calendar overlays the daily-wage K pattern

The client/site PH calendar covers 25–30 May. K is an every-day, eight-hour daily-wage pattern and its pay profile disables PH premium. After accepting its 25/26/30 May work, 424 K hours are payable, but 392 h classify as holiday_seconds and 32 h as basic_seconds; K has no holiday_work payslip line. The hours receive ordinary daily-wage money at 1.125 JOD/h, so the 152 h basic/OT class redistribution has no cash impact. This run's configured behavior has no path that excludes site-calendar PH overlays from K's every-day pattern or explicitly converts those PH-classified K records into ordinary class.

The written requirement says public holidays marked on a pattern flow to everyone on it and daily-wage patterns are never marked (requirements §4.4); daily-wage has no PH premium (PRD §5.4.2 / requirements §4.4). [PD-415 and PD-573](../../../../../../docs/phases/DECISIONS.md) make a disabled PH multiplier no rule for P-2 multiplier reads and keep PH-inclusive roster hours for monthly BR-6a and the monthly holiday allowance, not a K PH premium. Neither decision says to overlay the client calendar onto the daily-wage pattern. The saved R2 readback verifies the cause: accepted attendance records, K day classifications, disabled K PH rule, and no K holiday_work line. The editor also offers worked_days / pattern_days for allowance proration, not a fixed 31-day denominator; K resolves to 25 pattern days under the same overlay. No K general allowance was due in May, so the denominator limitation caused no cash delta here.

Readback: [PH acceptances](data/stage3-cem05-ph-acceptances.json), [R2 attendance](system/attendance-r2-seq2.json), [R2 payslips](system/payslips-r2-seq2.json), [effective K parameters](data/stage1-cem05-site-rules.json), [R2 comparison](compare/comparison.md). Classification: product limitation, no K premium underpayment claimed.

## Owner decisions and source behavior

- **PD-364 / withdrawn G-65:** the monthly pay model intentionally puts the displayed-basic value on one basic money line: salary × (basic + entitled rest + holiday-allowance hours) ÷ (nominal hours × calendar days). The rest_entitlement and holiday_allowance lines carry hours with zero amount. This matches PRD §5.5.1. Attempt 1's 190 apparent product rows compared unfolded line values; do not retain G-65.
- **OR-11:** P-2 returns 40 holiday-allowance hours for 34 M workers and zero for M16/M19/M33/M36. R2 keeps the whole-May attendance-window candidate, while the earlier convention used a cutoff of three attended days in the PH block and qualifies only M12/M20/M28/M35/M38. The workbook has 48 h for 36 rows. Treat as owner_ruling_needed, not product, pending resolution of the cutoff window.
- **OR-02:** M19/M36 system quantities are zero while R2's partial-contract-week candidate is 8.00 / 9.14286 h. Keep owner_ruling_needed; do not infer full-week treatment for a partial hire week.
- **OR-05:** M57's -40 BE is present and reduces net by 40. Its sequence-2 settlement presentation is +40 gross and +40 deduction versus the oracle presentation. This is a presentation ruling, not a net defect.
- **OR-06:** M33 has 72 workbook sick hours and no dated sick evidence. No leave was created; BF/BG differences are input (no dates).
- **Harness precision:** 68 small money deltas compare a four-decimal stored amount against a full-precision expected amount. The adjusted tables retain exact values; these are not product findings.
- **G-23 stale metadata:** the two queue values above do not suppress the positive R2 attendance records and do not change pay.
- **Synthetic timing:** 24-hour spans do not prove real clock times. Span-specific conclusions remain uncertain (synthetic).

No further central G-ID is proposed. G-63 and G-64 remain proposed additions; G-65 is withdrawn. No edits were made to GAPS.md, COVERAGE.md, or CASE-CATALOGUE.md.
