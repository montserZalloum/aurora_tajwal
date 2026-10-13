# G-58 — before / after / workbook

System net = Σ payslip.net over the person's slips (38 slips: 19 logical contracts × Jul-1 predecessor + Jul-2 successor).
Workbook net = Σ SALARY «صافي الراتب » over the person's rows. The workbook has no income tax; the run's tax line is the labelled
Jordan-2026 workaround (F-05), so «comparable» = system net + workaround tax.

| Person | Workbook | Before: net | Before: TRUNC(+tax,2) | After: net | After: TRUNC(+tax,2) | Allowances before → after | Verdict |
|---|---:|---:|---:|---:|---:|---:|---|
| C01 | 486.25 | 486.2498 | 486.24 | 486.2500 | 486.25 | 49.9998 → 50.0000 | match (fixed by G-58) |
| C02 | 171.00 | 171.0000 | 171.00 | 171.0000 | 171.00 | 0 → 0 | match |
| C03 | 350.88 | 350.8844 | 350.88 | 350.8846 | 350.88 | 27.8844 → 27.8846 | match |
| C04 | 374.25 | 374.2500 | 374.25 | 374.2500 | 374.25 | 0 → 0 | match |
| C05 | 324.00 | 324.0000 | 324.00 | 324.0000 | 324.00 | 0 → 0 | match |
| C06 | 346.00 | 345.9999 | 345.99 | 346.0000 | 346.00 | 24.9999 → 25.0000 | match (fixed by G-58) |
| C07 | 496.25 | 487.8499 | 496.24 | 487.8500 | 496.25 | 49.9998 → 50.0000 | match (fixed by G-58) |
| C08 | 135.61 | 135.6153 | 135.61 | 135.6153 | 135.61 | 9.6153 → 9.6153 | match |
| C09 | 9.00 | 9.0000 | 9.00 | 9.0000 | 9.00 | 0 → 0 | match |
| C10 | 36.00 | 36.0000 | 36.00 | 36.0000 | 36.00 | 0 → 0 | match |
| C11 | 338.25 | 338.2500 | 338.25 | 338.2500 | 338.25 | 0 → 0 | match |
| C12 | 15.42 | 15.4230 | 15.42 | 15.4230 | 15.42 | 1.9230 → 1.9230 | match |
| C13 | 45.96 | 45.9615 | 45.96 | 45.9615 | 45.96 | 0.9615 → 0.9615 | match |
| C14 | 19.92 | 19.9230 | 19.92 | 19.9230 | 19.92 | 1.9230 → 1.9230 | match |

Lines whose stored amount changed: 8 — allowance lines, plus income_tax where its taxable base contains them; any other line changed: 0.

- `GYAN20` #3 allowance_general: 24.0384 → 24.0385
- `YZHEPP` #3 allowance_general: 24.0384 → 24.0385
- `AGD1HF` #2 allowance_general: 24.0384 → 24.0385
- `XDPMGF` #3 allowance_general: 1.9230 → 1.9231
- `8FQ0SX` #4 allowance_general: 24.0384 → 24.0385
- `SY8H92` #3 allowance_general: 24.0384 → 24.0385
- `SY8H92` #6 income_tax: 8.3999 → 8.4000
- `Q3PF7Y` #3 allowance_general: 24.0384 → 24.0385
