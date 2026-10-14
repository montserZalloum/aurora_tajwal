# Findings — Cementra May 2026 delta 2

## Existing gaps reproduced or checked

| Gap | Result | Evidence |
|---|---|---|
| G-23 | Reproduced: 18 auto-cleared May roster_mismatch queue rows retain stale actual_seconds. Pay classification is independent and is not affected. | [queue classifications](data/stage2-cem05-queue-classifications.csv), [queue status readback](data/stage2-cem05-postdecision-queues.json) |
| G-55 | Reproduced: 35/38 monthly M rest-entitlement amounts differ from BR-6a by more than 0.01 hours. | [payslips](system/payslips.json), [SQL line readback](sql/1791913850173-stage2-cem05-payslip-lines-readback.txt) |
| G-48 | Not reproduced: all 34 enrolled SS assessments use registered wage 290 and have a pot warning; all 60 SS slip comparisons match. | [payslips](system/payslips.json), [comparison](compare-attempt1/comparison.md) |
| G-50 | Setup condition satisfied: P-8 has a wage-bound row before P-2; no SS-related halts occurred. | [P-2 preflight](data/stage2-cem05-p2-preflight.json), [P-8 evidence](data/stage1-p8-cem05-ss-wage-bound.json) |
| G-54 | Not exercised: daily-wage K has no rest-day entitlement and there is no daily rest-day work. | [world](system/world.json), [attendance](system/attendance.json) |
| G-58 / G-60 | Four-decimal stored allowance/pay-model line amounts are present, but there is no contract-version split in this run to reproduce the documented one-cent split behavior. | [payslips](system/payslips.json) |
| G-28 / G-40 | Tax uses labelled Jordan-2026 workaround brackets. A-10 rejected the empty counted_entitled_states array as text; inherited empty array remained. | [world](system/world.json), [P-2 preflight](data/stage2-cem05-p2-preflight.json) |

## Proposed new gaps

These are proposals only. Do not add them to GAPS.md or the case catalogue in this lane.

### G-63 — cohort dry run cannot price daily_wage from contract rates

The site-profile dry run completed without errors, but marked 25 daily-wage kinds as skipped. Its screen text says the cohort form cannot price pay_model.daily_wage from contract rates. The dry run needs the contract's daily rate and the daily-to-hour conversion (9 JOD/day ÷ 8 hours for this cohort) to price these rows. The individual contract rate is available and P-2 did calculate it. Classification: product limitation; not blocking to activation or this single P-2.

Evidence: [world profile dry-run readback](system/world.json), [money inputs](data/stage2-cem05-money-inputs.csv).

### G-64 — allowance proration cannot select a fixed 31-day denominator for K

A-10 offers numerator worked_days and denominator pattern_days, with rounding_dp 2 and cap_percent 100. M resolves to 21 work days as requested. K resolves to 25 because the legal-entity holiday calendar changes 25–30 May to public-holiday kinds in an otherwise every-day K pattern. There is no fixed 31 denominator or K-specific exclusion of calendar holidays in the screen. No K general allowance is due in this month, so the configured limitation has no May cash impact. Classification: product limitation.

Evidence: [world effective parameters and limitations](system/world.json).

### G-65 — P-2 puts rest/holiday entitlement value into monthly basic while component lines are zero

The independent SQL and P-2 line readback show the monthly basic line amount includes rest_entitlement and holiday_allowance quantities, even though those separate line amounts are zero. M04 is a clear example: 152 basic hours + 32.380833 rest hours + 40 holiday hours are priced at 1.1693548387, producing a basic amount of 262.3809 JOD; the separate rest and holiday lines each show 0.0000 JOD. M12's basic line likewise contains the 40-hour holiday quantity while the holiday_allowance line amount is 0.0000 JOD. Mid-month M06 has 55 basic hours but a 121.7799-JOD basic amount. Classification: product; the readback identifies the persisted amounts and quantities as the cause.

Evidence: [SQL payslip-line readback](sql/1791913850173-stage2-cem05-payslip-lines-readback.txt), [system payslips](system/payslips.json), [comparison](compare-attempt1/comparison.md).

## Input and source exceptions

- P-7 signed BE: A-6 now has positive and negative Cementra categories, but P-7 displayed no compiled May payslip and POST failed validation because payslip_id must be nonempty. No amount saved; defer all ten per-person inputs to delta 3. This is input (deferred, P-7 needs a computed slip), not a P-2 recompute.
- M33 sick leave: 72 hours appear in the workbook but no dates appear in REF employee evidence. No leave was entered; comparison class is input (no dates — OR-06).
- Public-holiday punch work remains unaccepted/out-of-roster. It was not dismissed. PH work money differences are input; the K multiplier offer is disabled even though the calendar overlays K dates.
- Twenty-four-hour spans are synthetic because REF provides daily hours rather than source clock times. Classify any span-specific clock conclusion as uncertain (synthetic times).
- M61 is absent from the system by owner ruling OR-01; missing M61 rows are not product failures.
