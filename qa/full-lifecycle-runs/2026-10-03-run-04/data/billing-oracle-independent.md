# Independent B-1 billing oracle (written before successful run read)

- Database: tajwal_qa_e2e_r04b
- Source records: 67, all approved and segment seconds checked against day classification.
- A-4 cell(s): QA-PHX-R03-T1 / QA-1 / regular / hour @ 1.0000.
- Price match uses the documented full key: title + grade + hour class + person + unit.

| Employee | Hour class | Approved effective hours | Matching A-4 rate | Expected amount/status | Scope |
|---|---|---:|---:|---|---|
| موظف اختبار QA-E01 (88161) | overtime | 10.7500 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | July package |
| موظف اختبار QA-E01 (88161) | regular | 168.0000 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require QA-1 | July package |
| موظف اختبار QA-E02 (88162) | overtime | 12.3500 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | July package |
| موظف اختبار QA-E02 (88162) | overtime | 0.6333 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | no July package |
| موظف اختبار QA-E02 (88162) | regular | 179.2333 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require QA-1 | July package |
| موظف اختبار QA-E02 (88162) | regular | 12.0000 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require QA-1 | no July package |
| موظف اختبار QA-E03 (88163) | overtime | 19.5667 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | July package |
| موظف اختبار QA-E03 (88163) | overtime_holiday | 48.6667 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | July package |
| موظف اختبار QA-E03 (88163) | regular | 167.0500 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require QA-1 | July package |
| موظف اختبار QA-E04 (88164) | overtime | 14.8833 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require a matching grade | July package |
| موظف اختبار QA-E04 (88164) | regular | 166.8167 | no matching cell | held no_rate — employment-contract grade is NULL; A-4 cells require QA-1 | July package |

- Records without the July work package: 1.
- Public holidays: 0.
- Holiday expectation: No July 2026 holiday rows exist in the configured legal-entity calendar; no unworked-public-holiday line is expected.

This file was generated from attendance segments, completed approval fingerprints, day classifications, dated billing rosters, and A-4 price-list cells only. It did not query billing_run or billing_line.
