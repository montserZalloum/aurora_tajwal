# R04E B-1 actual versus payable-seconds oracle

- Database/run: tajwal_qa_e2e_r04e/01M45PMCNGKGC7PB8DJXYWYYMQ; status complete.
- Oracle source: /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/r04e-billing-oracle.json; created before billing read: true.
- Attendance lines expected/actual: 63/63; missing 0; extra 0; duplicate keys 0.
- Record/class quantity mismatches: 0; rate mismatches: 0; amount mismatches: 0; price_list_item_id mismatches: 0; status mismatches: 0.
- Packaged payable sum / actual attendance quantity sum: 2663100/2663100 seconds; match: true.
- Expected billable line amount: 742.8750 JOD; actual billable line amount: 742.8750 JOD across 63 lines; delta: 0.0000 JOD.
- Actual held lines: 0, held amount 0.0000 JOD; these amounts are excluded from the billable sum.
- Run totals: {"lineCount":63,"attendanceLineCount":63,"otherSourceCounts":{},"heldLineCount":0,"noRateLineCount":0,"quantitySeconds":2663100,"amountTotal":"742.88","billableLineCount":63}.
- Oracle all-grades price_list_item_id values: 01M458P6GHF2W6FH9XSQ6REZG0, 01M458P6GJPYSCP0D5MP5KQCH2.

| Employee | Hour class | Oracle hours | Actual hours | Δ seconds | Oracle rate | Actual rate | Oracle amount | Actual amount | Actual status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | regular | 179.2500 | 179.2500 | 0 | 1.0000 | 1.0000 | 179.2500 | 179.2500 | draft × 14 |
| موظف اختبار QA-E02 (88162) | regular | 191.5000 | 191.5000 | 0 | 1.0000 | 1.0000 | 191.5000 | 191.5000 | draft × 16 |
| موظف اختبار QA-E03 (88163) | overtime | 6.2500 | 6.2500 | 0 | 1.5000 | 1.5000 | 9.3750 | 9.3750 | draft × 1 |
| موظف اختبار QA-E03 (88163) | regular | 180.7500 | 180.7500 | 0 | 1.0000 | 1.0000 | 180.7500 | 180.7500 | draft × 16 |
| موظف اختبار QA-E04 (88164) | regular | 182.0000 | 182.0000 | 0 | 1.0000 | 1.0000 | 182.0000 | 182.0000 | draft × 16 |

| Employee / date | Hour class | Oracle qty (s) | Actual qty (s) | Oracle rate | Actual rate | Oracle amount | Actual amount | Oracle / actual price_list_item_id | Expected / actual status |
|---|---|---:|---:|---:|---:|---:|---:|---|---|
| موظف اختبار QA-E01 (88161) / 2026-07-05 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-06 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-07 | regular | 47700 | 47700 | 1.0000 | 1.0000 | 13.2500 | 13.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-08 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-09 | regular | 46800 | 46800 | 1.0000 | 1.0000 | 13.0000 | 13.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-10 | regular | 46800 | 46800 | 1.0000 | 1.0000 | 13.0000 | 13.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-11 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-19 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-20 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-21 | regular | 47700 | 47700 | 1.0000 | 1.0000 | 13.2500 | 13.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-22 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-23 | regular | 47700 | 47700 | 1.0000 | 1.0000 | 13.2500 | 13.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-24 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E01 (88161) / 2026-07-25 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-02 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-03 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-04 | regular | 40500 | 40500 | 1.0000 | 1.0000 | 11.2500 | 11.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-05 | regular | 26100 | 26100 | 1.0000 | 1.0000 | 7.2500 | 7.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-12 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-13 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-14 | regular | 47700 | 47700 | 1.0000 | 1.0000 | 13.2500 | 13.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-15 | regular | 46800 | 46800 | 1.0000 | 1.0000 | 13.0000 | 13.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-16 | regular | 46800 | 46800 | 1.0000 | 1.0000 | 13.0000 | 13.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-17 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-18 | regular | 47700 | 47700 | 1.0000 | 1.0000 | 13.2500 | 13.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-26 | regular | 23400 | 23400 | 1.0000 | 1.0000 | 6.5000 | 6.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-27 | regular | 46800 | 46800 | 1.0000 | 1.0000 | 13.0000 | 13.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-28 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-30 | regular | 45900 | 45900 | 1.0000 | 1.0000 | 12.7500 | 12.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E02 (88162) / 2026-07-31 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-05 | regular | 20700 | 20700 | 1.0000 | 1.0000 | 5.7500 | 5.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-06 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-07 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-08 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-09 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-10 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-11 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-12 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-19 | regular | 19800 | 19800 | 1.0000 | 1.0000 | 5.5000 | 5.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-20 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-21 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-22 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-23 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-24 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-25 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-25 | overtime | 22500 | 22500 | 1.5000 | 1.5000 | 9.3750 | 9.3750 | 01M458P6GJPYSCP0D5MP5KQCH2 / 01M458P6GJPYSCP0D5MP5KQCH2 | priced / draft |
| موظف اختبار QA-E03 (88163) / 2026-07-26 | regular | 44100 | 44100 | 1.0000 | 1.0000 | 12.2500 | 12.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-05 | regular | 19800 | 19800 | 1.0000 | 1.0000 | 5.5000 | 5.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-06 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-07 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-08 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-09 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-10 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-11 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-12 | regular | 23400 | 23400 | 1.0000 | 1.0000 | 6.5000 | 6.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-19 | regular | 20700 | 20700 | 1.0000 | 1.0000 | 5.7500 | 5.7500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-20 | regular | 57600 | 57600 | 1.0000 | 1.0000 | 16.0000 | 16.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-21 | regular | 54000 | 54000 | 1.0000 | 1.0000 | 15.0000 | 15.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-22 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-23 | regular | 43200 | 43200 | 1.0000 | 1.0000 | 12.0000 | 12.0000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-24 | regular | 45000 | 45000 | 1.0000 | 1.0000 | 12.5000 | 12.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-25 | regular | 65700 | 65700 | 1.0000 | 1.0000 | 18.2500 | 18.2500 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |
| موظف اختبار QA-E04 (88164) / 2026-07-26 | regular | 23400 | 23400 | 1.0000 | 1.0000 | 6.5000 | 6.5000 | 01M458P6GHF2W6FH9XSQ6REZG0 / 01M458P6GHF2W6FH9XSQ6REZG0 | priced / draft |

## Unexpected actual overtime lines

| Employee / date | Record ID | Actual qty (s) | Actual rate | Actual amount | Actual price_list_item_id | Status / hold | Billable | Expected treatment | Expected regular cell ID |
|---|---|---:|---:|---:|---|---|---|---|---|

Expected amounts apply PRD-INV-21 and §5.3.8: all overtime remains billable; only authorised overtime receives the premium. Each record/class amount is truncated to four decimals under PD-17. The per-line JSON and table also compare the A-4 all-grades price_list_item_id and status; the run totals are compared with the sum of line amounts.

The JSON records all per-record quantity, rate, amount, expected/actual price_list_item_id and status comparisons, plus run totals and any unexpected lines.
