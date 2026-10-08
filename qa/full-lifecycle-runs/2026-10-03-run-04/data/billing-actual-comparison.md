# B-1 actual versus independent oracle

- Database/run: tajwal_qa_e2e_r04b / 01M43CDD80TZ573A29F3R7PDDN (complete).
- Expected / actual packaged attendance lines: 115 / 108; missing 7; extra 0.
- Record/hour-class quantity or status mismatches: 63.

| Employee | Hour class | Oracle hours | Actual line hours | Delta hours | A-4 expected rate | Actual rate | Expected/actual status |
|---|---|---:|---:|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | overtime | 10.7500 | 11.2500 | +0.5000 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E01 (88161) | regular | 168.0000 | 168.0000 | +0.0000 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E02 (88162) | overtime | 12.3500 | 12.2500 | -0.1000 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E02 (88162) | regular | 179.2333 | 179.2500 | +0.0167 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E03 (88163) | overtime | 19.5667 | 19.7500 | +0.1833 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E03 (88163) | overtime_holiday | 48.6667 | 48.5000 | -0.1667 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E03 (88163) | regular | 167.0500 | 167.2500 | +0.2000 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E04 (88164) | overtime | 14.8833 | 14.7500 | -0.1333 | no matching cell | — | held no_rate / held no_rate |
| موظف اختبار QA-E04 (88164) | regular | 166.8167 | 167.2500 | +0.4333 | no matching cell | — | held no_rate / held no_rate |

Rates and amounts are null in actual lines because every line is held as `no_rate`. The configured A-4 list has a QA-1 regular/hour cell at 1.0000; the contracts resolve to NULL grade, so no line matches that cell. Quantities above compare approved effective punch-pair seconds classified into hour classes against the line `quantity_seconds`.

Per-record comparison keys are attendance_record_id + hour_class in `billing-actual-comparison.json`.
