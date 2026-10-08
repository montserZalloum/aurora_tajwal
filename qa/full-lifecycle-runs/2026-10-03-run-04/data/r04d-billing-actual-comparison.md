# R04D B-1 actual versus payable-seconds oracle

- Database/run: tajwal_qa_e2e_r04d/01M4443W9TB19HBZH3ACTN6DXM; status complete.
- Oracle source: /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/r04d-billing-oracle.json; created before billing read: true.
- Attendance lines expected/actual: 104/104; missing 0; extra 0; duplicate keys 0.
- Record/class quantity mismatches: 0; rate mismatches: 104; amount mismatches: 104; price_list_item_id mismatches: 104; status mismatches: 104.
- Packaged payable sum / actual attendance quantity sum: 2663100/2663100 seconds; match: true.
- Run totals: {"lineCount":104,"attendanceLineCount":104,"otherSourceCounts":{},"heldLineCount":104,"noRateLineCount":104,"quantitySeconds":2663100,"amountTotal":null,"billableLineCount":0}.
- Expected fallback cell IDs: regular 01M44243R19MMAGGWD9QMX0GX9; overtime 01M44243R2G7BAB7641GS98P84. Actual price_list_item_id is null on all 104 lines.

| Employee | Hour class | Oracle hours | Actual hours | Δ seconds | Oracle rate | Actual rate | Oracle amount | Actual amount | Actual status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | overtime | 11.2500 | 11.2500 | 0 | 1.5000 | null | 16.8750 | null | held/no_rate × 14 |
| موظف اختبار QA-E01 (88161) | regular | 168.0000 | 168.0000 | 0 | 1.0000 | null | 168.0000 | null | held/no_rate × 14 |
| موظف اختبار QA-E02 (88162) | overtime | 12.2500 | 12.2500 | 0 | 1.5000 | null | 18.3750 | null | held/no_rate × 15 |
| موظف اختبار QA-E02 (88162) | regular | 179.2500 | 179.2500 | 0 | 1.0000 | null | 179.2500 | null | held/no_rate × 16 |
| موظف اختبار QA-E03 (88163) | overtime | 19.7500 | 19.7500 | 0 | 1.5000 | null | 29.6250 | null | held/no_rate × 7 |
| موظف اختبار QA-E03 (88163) | regular | 167.2500 | 167.2500 | 0 | 1.0000 | null | 167.2500 | null | held/no_rate × 16 |
| موظف اختبار QA-E04 (88164) | overtime | 14.7500 | 14.7500 | 0 | 1.5000 | null | 22.1250 | null | held/no_rate × 6 |
| موظف اختبار QA-E04 (88164) | regular | 167.2500 | 167.2500 | 0 | 1.0000 | null | 167.2500 | null | held/no_rate × 16 |

Quantity seconds match per record/hour class and in aggregate. All-grades cells exist at the expected rates, but actual line rate, amount, and price_list_item_id are null. The A-1 successor points to a predecessor-owned list; the billing resolver requires the pointed list owner to equal the successor, so the selected inherited list is not resolved.

The JSON records all per-record quantity, rate, amount, expected/actual price_list_item_id and status comparisons, plus run totals and any unexpected lines.
