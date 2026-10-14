# Needs register — Cementra Other May 2026

The first table carries REF's 18 `owner_ruling_needed` entries from [`calc/expected.json`](calc/expected.json). Statuses below distinguish the explicit lane ruling applied in the run from customer confirmation that remains open.

| ID | Need / source | Applied decision and status | Evidence |
|---|---|---|---|
| N-01 | SS-O01: O01 has 16+ attended dates but blank SALARY BK. | Owner ruling SS-LIST applied: not enrolled. Customer confirmation of legal SS status/wage remains open. | [`payslips`](system/payslips.json); `calc/expected.json` |
| N-02 | O01 P: ledger row 19 has 10 JOD but SALARY BL/BM are blank and ledger has no voucher/period key. | No advance deduction, per explicit ruling for ledger-only rows. | [`setup inputs`](../../reference/setup-inputs.md); `calc/expected.json` |
| N-03 | ALLOWANCE-O02-P: BA29=25 differs from D × positive-basic days ÷31. | System used the written rule. Owner decision whether BA29 overrides that rule remains open. | [`payslips`](system/payslips.json); [`comparison`](compare-attempt1/comparison.md) |
| N-04 | O02 P: SALARY BL=50, BM=100, BQ=325; `سلف` row 75 is not period-linked. | ADV ruling creates current 100 and old-principal 425 plans person-level; May recovery 200 is on P. Ledger provenance remains unlinked. | [`payslips`](system/payslips.json); [`setup inputs`](../../reference/setup-inputs.md) |
| N-05 | O02 S: SALARY BL=50; same person ledger row, no separate voucher key. | No second plan was created; ADV is person-level and the person total is on primary P. | [`payslips`](system/payslips.json); [`comparison`](compare-attempt1/comparison.md) |
| N-06 | ALLOWANCE-O03-P: BA31=`25/21` differs from D × positive-basic days ÷31. | System used the written rule. Owner decision whether BA31 overrides that rule remains open. | [`payslips`](system/payslips.json); [`comparison`](compare-attempt1/comparison.md) |
| N-07 | O03 P: ledger row 96 has 50 JOD; no SALARY BL/BM/BQ repayment. | No advance deduction, per explicit ruling for ledger-only rows. | [`setup inputs`](../../reference/setup-inputs.md); `calc/expected.json` |
| N-08 | O04 P: SALARY BL=100, BM=100, BQ=325; ledger row 114 has no employee number/voucher. | ADV ruling creates current 100 and old-principal 425 person-level; May recovery 200 is on P. | [`payslips`](system/payslips.json); [`advance SQL`](sql/1791971719576-stage2-cemo05-payslip-ss-advance-readback.txt) |
| N-09 | SS-O05: O05 has 16+ attended dates but blank SALARY BK. | Owner ruling SS-LIST applied: not enrolled. Customer confirmation of legal SS status/wage remains open. | [`payslips`](system/payslips.json); `calc/expected.json` |
| N-10 | O06 P: SALARY BL=100; no old recovery. | Current 100 JOD person-level plan applied; May recovery 100 is on primary P. | [`payslips`](system/payslips.json); [`advance SQL`](sql/1791971719576-stage2-cemo05-payslip-ss-advance-readback.txt) |
| N-11 | O07 P: ledger row 160 has 50 JOD but no SALARY repayment. | No advance deduction, per explicit ruling for ledger-only rows. | [`setup inputs`](../../reference/setup-inputs.md); `calc/expected.json` |
| N-12 | O08 P: ledger row 163 has 100 JOD but no SALARY repayment. | No advance deduction, per explicit ruling for ledger-only rows. | [`setup inputs`](../../reference/setup-inputs.md); `calc/expected.json` |
| N-13 | ALLOWANCE-O09-P: BA38=25 differs from D × positive-basic days ÷31. | System used the written rule. Owner decision whether BA38 overrides that rule remains open. | [`payslips`](system/payslips.json); [`comparison`](compare-attempt1/comparison.md) |
| N-14 | SS-O09: O09 has 16+ attended dates but blank SALARY BK. | Owner ruling SS-LIST applied: not enrolled. Customer confirmation of legal SS status/wage remains open. | [`payslips`](system/payslips.json); `calc/expected.json` |
| N-15 | O09 P: ledger row 164 has 150 JOD but no SALARY repayment. | No advance deduction, per explicit ruling for ledger-only rows. | [`setup inputs`](../../reference/setup-inputs.md); `calc/expected.json` |
| N-16 | SS-O10: O10 has 16+ attended dates but blank SALARY BK. | Owner ruling SS-LIST applied: not enrolled. Customer confirmation of legal SS status/wage remains open. | [`payslips`](system/payslips.json); `calc/expected.json` |
| N-17 | TAX-G28: no confirmed tax brackets or workbook tax amount. | Jordan-2026 seed used as the labelled workaround; customer/statutory confirmation remains open. O04 P tax is 8.40 JOD. | [`tax workaround`](data/workaround-tax-brackets.json); [`payslips`](system/payslips.json) |
| N-18 | PAYSLIP-LINE-SPLIT: SALARY AV includes all hours × rate on basic; AW is blank/zero. | Written-rule comparison treats 1,912 h as basic and 402 h as OT. OT money is blocked by A-17; confirm preferred line presentation if AV is meant as display oracle. | [`comparison`](compare-attempt1/comparison.md); [`queue dispositions`](data/stage2-cemo05-queue-dispositions.csv) |

## Lane rulings and client inputs applied

| ID | Convention / input | State and evidence |
|---|---|---|
| R-01 | Client `شركة سمنترا (Cementra)`; site `سمنترا — الأقسام الأخرى` (SITE-INPUT); department `الراجحي-اقسام`; payroll-only, no work package or billing. | Applied in [`world`](system/world.json); no A-4/B-1. |
| R-02 | 10 people / 12 contracts; O02 and O04 have concurrent P/S contracts; each contract starts 2026-05-01 and has no end date. | Applied; no amendments. [`world`](system/world.json) |
| R-03 | WC-API / G-62: P=`CEMO-P`, S=`CEMO-S` at E-3 contract creation through the API create path as scoped HR. | Applied; O01 read back in E-1/E-3. [`world`](system/world.json), [`contract read-back`](data/cemo05-contract-create-readback.json) |
| R-04 | A-9 system-v2 profile: 29 system rules unchanged at scope 0 plus 31 site overrides at scope 3; all completeness checks passed. | Applied; exact effective values in [`site rules`](data/cemo05-site-rules-readback.json). A-9 period choice was May; report still skipped all 12 daily-wage subjects under existing G-63. |
| R-05 | Allowance closest rule is `worked_days ÷ pattern_days`; `pattern_days=31`; 4-decimal storage, 2-decimal money comparison. | Applied; BA29/BA31/BA38 stay open under N-03/N-06/N-13. |
| R-06 | No client holiday calendar, recognition, or PH day kind; read p0 national calendar and site application. | Applied; p0 and site calendars do not classify these dates as PH; G-64 not observed. [`world`](system/world.json) |
| R-07 | KK day/evening shifts, every calendar day 8 h, no rest days; P day shift, S evening shift from 1 May. | Applied; [`world`](system/world.json), [`attendance`](system/attendance.json). |
| R-08 | Placeholder hire dates: O02/O04/O06=2026-01-01 before E-9; others=2026-05-01. All have no end date. | Applied with exact client-input reason; not client-confirmed. [`hire dates`](data/stage1-e2-hire-dates.json) |
| R-09 | SS-LIST: O02/O04/O06 at registered wage 290; others not enrolled, including O01/O05/O09/O10 despite 16+ days. | Applied; P-8 bounds set before P-2; remain unconfirmed customer/statutory data. [`world`](system/world.json), [`payslips`](system/payslips.json) |
| R-10 | Jordan-2026 income-tax brackets as labelled workaround (G-28). | Applied, unconfirmed; tax difference is environment. [`tax workaround`](data/workaround-tax-brackets.json) |
| R-11 | ADV person-level: O02 current 100 + old 425, O04 current 100 + old 425, O06 current 100; May recovery 500. | Applied after hire-date setup; scheduled five 100 JOD May installments; all posted to primary P slips. [`payslips`](system/payslips.json) |
| R-12 | General allowance D per supplied contract list; no personal allowance, bonus, فروقات, other deductions, sick leave, or annual leave. | Applied; exact per-contract money values in [`world`](system/world.json); outputs in [`payslips`](system/payslips.json). |
| R-13 | Exact workbook OT authorization only; no rest-day acceptance expected. | A-17 blocked before POST by G-75 candidate; 0 of 51 authorizations saved. Synthetic attachment and attempt evidence in [`authorization data`](data/stage2-cemo05-overtime-authorizations.json). |
| R-14 | Approval chain: supervisor → department head → HR → client, using owning roles. | Chain existed before sheets. All 31 T-2 sheets remained blocked by unauthorized OT; no approval instance completed. [`sheet preparation`](data/stage2-cemo05-daily-sheet-preparation.json) |
| R-15 | One site device and one manifest badge per person. | Applied and read back in [`world`](system/world.json). |
| R-16 | Attempt 1 verdict basis; no P-2 recompute; no close or payment. | Applied. One audit run only; [`P-2 run`](data/stage2-cemo05-p2-run.json). |

## Source inconsistencies

REF's `SI-002` to `SI-008` remain recorded in [`self-check.md`](../../reference/self-check.md): five daily-source ghosts / 320 h; BA allowance differences; daily-source summary conflicts; ledger number mismatches; manual SS list vs 16-day default; and the concurrent-contract interpretation for O02/O04. K-051 through K-054 and K-035 remain N-E where the case is workbook-only.
