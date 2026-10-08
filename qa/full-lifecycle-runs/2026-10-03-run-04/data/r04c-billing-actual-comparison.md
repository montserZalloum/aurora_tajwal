# R04C B-1 actual versus payable-seconds oracle

- Database/run: tajwal_qa_e2e_r04c/01M43S2VWM1X8WA1H9MHR7MK45; status complete.
- Oracle source: /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/r04c-billing-oracle.json; created before billing read: true.
- Attendance lines expected/actual: 104/104; missing 0; extra 0; duplicate keys 0.
- Record/class quantity mismatches: 0; rate mismatches: 0; amount mismatches: 0; status mismatches: 0.
- Packaged payable sum / actual attendance quantity sum: 2663100/2663100 seconds; match: true.
- Run totals: {"lineCount":104,"attendanceLineCount":104,"otherSourceCounts":{},"heldLineCount":104,"noRateLineCount":104,"quantitySeconds":2663100,"amountTotal":null,"billableLineCount":0}.

| Employee | Hour class | Oracle hours | Actual hours | Δ seconds | Oracle rate | Actual rate | Oracle amount | Actual amount | Actual status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | overtime | 11.2500 | 11.2500 | 0 | no matching cell | null | null | null | held/no_rate × 14 |
| موظف اختبار QA-E01 (88161) | regular | 168.0000 | 168.0000 | 0 | no matching cell | null | null | null | held/no_rate × 14 |
| موظف اختبار QA-E02 (88162) | overtime | 12.2500 | 12.2500 | 0 | no matching cell | null | null | null | held/no_rate × 15 |
| موظف اختبار QA-E02 (88162) | regular | 179.2500 | 179.2500 | 0 | no matching cell | null | null | null | held/no_rate × 16 |
| موظف اختبار QA-E03 (88163) | overtime | 19.7500 | 19.7500 | 0 | no matching cell | null | null | null | held/no_rate × 7 |
| موظف اختبار QA-E03 (88163) | regular | 167.2500 | 167.2500 | 0 | no matching cell | null | null | null | held/no_rate × 16 |
| موظف اختبار QA-E04 (88164) | overtime | 14.7500 | 14.7500 | 0 | no matching cell | null | null | null | held/no_rate × 6 |
| موظف اختبار QA-E04 (88164) | regular | 167.2500 | 167.2500 | 0 | no matching cell | null | null | null | held/no_rate × 16 |

The payable-seconds quantities match per record/hour class and in aggregate. Every line has null rate and amount with `held/no_rate`: the active A-4 price list has only a QA-1 regular/hour cell while all cohort employment contracts have grade NULL. This is not a priced amount PASS; the missing default/no-grade price cell prevents priced attendance lines and invoice issue.

The full per-record comparison (including exact quantity, rate, amount and status fields), run totals, and any unexpected lines are in `r04c-billing-actual-comparison.json`.
