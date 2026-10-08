# Independent R04D B-1 payable-seconds oracle

- Written before reading any billing run or billing line in r04d.
- Database: tajwal_qa_e2e_r04d; source attendance records: 67; packaged records: 66.
- Packaged payable: 2663100 seconds (739.7500 hours); class-allocation sum matches.
- PD-677 A-4 cells read: QA-PHX-R03-T1/NULL/overtime/hour @ 1.5000; QA-PHX-R03-T1/NULL/regular/hour @ 1.0000.
- Contract grade resolves to NULL; PD-677 all-grades cells price the cohort.

| Employee | Hour class | Approved payable hours | A-4 rate | Expected amount | Expected status |
|---|---|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | overtime | 11.2500 | 1.5000 | 16.8750 | held_unauthorised_overtime × 14 |
| موظف اختبار QA-E01 (88161) | regular | 168.0000 | 1.0000 | 168.0000 | priced × 14 |
| موظف اختبار QA-E02 (88162) | overtime | 12.2500 | 1.5000 | 18.3750 | held_unauthorised_overtime × 15 |
| موظف اختبار QA-E02 (88162) | regular | 179.2500 | 1.0000 | 179.2500 | priced × 16 |
| موظف اختبار QA-E03 (88163) | overtime | 19.7500 | 1.5000 | 29.6250 | held_unauthorised_overtime × 7 |
| موظف اختبار QA-E03 (88163) | regular | 167.2500 | 1.0000 | 167.2500 | priced × 16 |
| موظف اختبار QA-E04 (88164) | overtime | 14.7500 | 1.5000 | 22.1250 | held_unauthorised_overtime × 6 |
| موظف اختبار QA-E04 (88164) | regular | 167.2500 | 1.0000 | 167.2500 | priced × 16 |

- Records without the July package: 1; the predecessor slice is excluded from packaged billing (88162 2026-07-01).
- July public-holiday calendar rows: 0; No July 2026 holiday rows exist in this legal-entity calendar; no unworked-public-holiday line is expected.
- Oracle quantities come from persisted payable/day-classification seconds, with raw effective punch-pair seconds retained only for audit comparison.
- This script did not query billing_run or billing_line.
