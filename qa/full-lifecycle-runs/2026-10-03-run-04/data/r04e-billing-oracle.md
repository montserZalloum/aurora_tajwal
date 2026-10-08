# Independent R04E B-1 payable-seconds oracle

- Written before reading any billing run or billing line in r04e.
- Database: tajwal_qa_e2e_r04e; source attendance records: 67; packaged records: 66.
- Packaged payable: 2663100 seconds (739.7500 hours); class-allocation sum matches.
- PD-677 A-4 cells read: QA-PHX-R03-T1/NULL/overtime/hour @ 1.5000; QA-PHX-R03-T1/NULL/regular/hour @ 1.0000.
- Contract grade resolves to NULL; PD-677 all-grades cells price the cohort.

| Employee | Hour class | Approved payable hours | A-4 rate | Expected amount | Expected status |
|---|---|---:|---:|---:|---|
| موظف اختبار QA-E01 (88161) | regular | 179.2500 | 1.0000 | 179.2500 | priced × 14 |
| موظف اختبار QA-E02 (88162) | regular | 191.5000 | 1.0000 | 191.5000 | priced × 16 |
| موظف اختبار QA-E03 (88163) | overtime | 6.2500 | 1.5000 | 9.3750 | priced × 1 |
| موظف اختبار QA-E03 (88163) | regular | 180.7500 | 1.0000 | 180.7500 | priced × 16 |
| موظف اختبار QA-E04 (88164) | regular | 182.0000 | 1.0000 | 182.0000 | priced × 16 |

- Records without the July package: 1; the predecessor slice is excluded from packaged billing (88162 2026-07-01).
- July public-holiday calendar rows: 0; No July 2026 holiday rows exist in this legal-entity calendar; no unworked-public-holiday line is expected.
- Oracle quantities come from persisted payable/day-classification seconds, with raw effective punch-pair seconds retained only for audit comparison.
- Overtime authority: **PD-679** (docs/phases/DECISIONS.md:947; owner ruling 2026-10-05, amending PD-484). A latest T-7 `accepted_unauthorised` item releases its seconds to the regular-rate line; authorisation alone earns the overtime premium. This ruling is the oracle authority for the accepted-unauthorised treatment.
- This script did not query billing_run or billing_line.
