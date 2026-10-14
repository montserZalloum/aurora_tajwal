# GOLD05 May 2026 — findings

## Product findings

### G-55 — monthly BR-6a completion ratio resolves to 1 for D06

**Class:** product; existing G-55. **Evidence:** `system/payslips.json`, `compare/adjudication.csv`, and the read-only trace in `sql/stage2-gold05-trace-adjudication.json`.

D06's written-rule completion ratio is 19/21, so paid rest is 36.190476 h. The computed line uses 40 h at ratio 1, adding 7.68049155 JOD to basic and changing the downstream tax. The rest quantity and rule parameters were read back from the final payroll trace.

### G-64 — legal-entity PH calendar marks K work as public-holiday work

**Class:** product; existing G-64 and expected per the ruling. **Evidence:** `system/attendance.json`, `compare/hours/comparison.json`, `compare/adjudication.csv`, `data/stage2-gold05-rest-ph-acceptances.json`.

The A-8 calendar is legal-entity scoped. K's 25, 26, 28, and 30 May work receives 51 PH hours per person. Compared with the daily-wage written-rule oracle, 144 K hours move from basic and 9 from OT to PH; the net cash delta is −0.21841398 JOD per person. The result matches the known G-64 behavior and is not proposed again.

### G-79 proposed — approved P-7 settlement components are excluded from taxable base

**Class:** product; proposed from G-79. **Evidence:** `system/payslips.json`, `compare/payslips/comparison.json`, and `sql/stage2-gold05-trace-adjudication.json`.

The approved positive P-7 line appears in sequence 2, but the trace's taxable-base definition excludes `settlement_component`. D05 tax is 5.25 JOD vs 8.4585 expected (−3.2085). D08 and D09 differ by −0.25951085 and −0.24601758 JOD. The trace links the final run, line types, and tax calculation; this is a verified product discrepancy, not an assumption from gross totals.

### G-80 proposed — K rest work uses the OT base override

**Class:** product; proposed from G-80. **Evidence:** `system/attendance.json`, `system/payslips.json`, `compare/payslips/comparison.json`, `sql/stage2-gold05-trace-adjudication.json`.

D11, D12, and D13 each worked 8 h on K rest date 29 May. The configured rest multiplier is ×1.0, but the read-only line trace resolves the rate to the daily OT base 290÷248. Each line is 9.35483871 JOD instead of 11.11111111 JOD at personal rate 450÷324, a −1.75627240 JOD difference per person. This is distinct from the expected G-64 PH overlay.

## Source, input, and harness findings

- **Source inconsistency, FR-FRI-8:** the workbook's Eid block lists 48 h for each continuity-qualified M employee; the corrected calendar and Friday-rest pattern yield 40 PH allowance hours. The extra 8 h on Friday 29 May double-counts the rest date. The system's 40-hour quantity matches the written rule.
- **Source inconsistency, SI-001…018:** deleted workbook OT/rest formulas suppress source-side results. The comparison keeps the independent written-rule oracle; those workbook differences are not product defects.
- **Input:** D04's requested manual deduction is −96.98 JOD, while a workbook comparison field presents the positive magnitude 96.98. The P-7 sign follows the explicit run instruction.
- **Harness:** 29 adjudicated payslip rows reflect comparator mapping/precision/readback presentation. The final adapter maps `holiday_work` to `public_holiday_work`; exact line values are retained while payslip totals round to 4dp. One P-7 checker readback initially used the wrong login case and was corrected without duplicating a line.
- **Expected prerequisite refusal:** P-7 before sequence 1 returned a non-2xx because there was no computed payslip. No row was created; the flow continued with one audit P-2, then P-7 and sequence 2. This is not a product defect.
- **E-9 sick opening balance candidate, no G-id:** A-7 sick type was set to `carriesOver=true` only to get E-9 to accept the opening sick balance; A-10 still says `sick_carries_over=false`. This workaround may block a legitimate mid-year setup with opening used-to-date sick days. FR-PAY-15 and BR-10a specify sick carryover and day-based balances but do not explicitly require E-9 to accept this particular opening-balance shape, so this remains a candidate for owner review rather than a filed gap.
- **Synthetic non-exercise:** K-101–K-106 remain N-E because the generated files contain clean exact-duration punch pairs and do not exercise those device-noise behaviors.

## Existing coverage references

Used existing IDs: G-23, G-28, G-50, G-54, G-55, G-63, G-64, G-66/OR-12, and G-75. Proposed only genuinely new behavior: G-79 and G-80. No shared gaps or case catalogue file was changed.
