# Maint May 2026 — needs register

Inputs and open rulings are copied from REF's `reference/setup-inputs.md` and `calc/expected.json`. Conventions below are test inputs, not client confirmations. The explicit orchestrator rulings in the run brief control where REF differs.

## Client inputs to confirm

| ID | Input still needed | Applied for this run | Source |
|---|---|---|---|
| CI-MAINT-ENTITY-SITE-DEPT-BILLING | Confirm the actual legal/client/site/dept assignments, job titles, billing scope, sale rates/PO, and whether 1 May is recognized as a holiday. | Default Tajwal entity; client OMCO; site MHD صيانة — العطارات; department Maintenance; payroll-only with no billing records; 1 May ordinary. | [setup inputs](../../reference/setup-inputs.md#client-and-scope), [case map](../../reference/cases.md) |
| CI-MAINT-HIRE-DATES | Confirm actual hire/contract dates. | Hire placeholders 2026-01-01 except N12/N41; contracts 2026-05-01, no end date. | [setup inputs](../../reference/setup-inputs.md#advances-p-7-inputs-and-hire-placeholders), [world2](system/world2.json) |
| CI-MAINT-SS | Confirm enrolment, registered wage, and official wage bounds/rates. | 39 nonzero-BK enrollees at BK÷7.5%; N31 registered wage 4,000 accepted; P-8 ceiling 3,733. The MAINT site profile pays SS on full salary (> 15 days), as the workbook formula does; N11 (45), N29 (22.5), N31 (300) are typed exceptions — confirm and enter as per-person SS overrides. | [setup inputs](../../reference/setup-inputs.md#complete-pay-rules-and-a-9a-10-expression), [SS trace](sql/stage2-maint05-tax-ss-readback.json) |
| CI-MAINT-ADVANCES | Confirm voucher keys, balances, dates, due installments, and current vs old status. | ADV-BL/ADV-OLD convention; principal equals the one known installment; 41 installments total 4,950 JOD. N15 zero BL could not create a plan. | [setup inputs](../../reference/setup-inputs.md#advances-p-7-inputs-and-hire-placeholders), [G-49 per person](data/stage2-maint05-g49-seq2-by-person.csv) |
| CI-MAINT-MANUAL-AMOUNTS | Confirm business reasons/vouchers for BE and BN amounts. | Three signed BE amounts and two negative BN P-7 entries; N15 BB=100 on E-3; BC bonus through E-3 purpose scope. | [setup inputs](../../reference/setup-inputs.md#p-7-inputs), [P-7 lines](data/stage2-maint05-p7-lines.json) |
| CI-MAINT-SICK-RATE-AND-UNITS | Confirm one-third vs first-tier 100% pay and whether Sick totals use 8-hour or legacy 24-hour units. | Four aliases, 18 approved dated requests; current pay uses configured first-tier 100%. | [setup inputs](../../reference/setup-inputs.md#complete-pay-rules-and-a-9-a-10-expression), [payslips](system/payslips.json) |
| CI-MAINT-SICK-DATES | Confirm synthetic Sick dates and opening amounts; source has hours only and no dates/balance. | Four opening balances of 14 days and 18 requests; N07's partial entries use REF's three whole-day fallback requests. | [setup inputs](../../reference/setup-inputs.md#advances-p-7-inputs-and-hire-placeholders), [sick approvals](data/stage2-sick-approvals.json) |
| CI-MAINT-TAX | Accountant confirms tax bands and exemption. | Six Jordan-2026 bands and 9,000 JOD exemption under labelled G-28 workaround. | [setup inputs](../../reference/setup-inputs.md#complete-pay-rules-and-a-9-a-10-expression), [world2](system/world2.json) |

## Owner rulings still open

| ID | Question | Current treatment | Source / read-back |
|---|---|---|---|
| OR-MAINT-01 | Is N35's manual 200 JOD BN amount an approved P-7 deduction without a named ledger voucher? | Preserved as −200 JOD and checker-approved; no approval is inferred from the source. | SALARY!BN63; [setup input](../../reference/setup-inputs.md); [P-7](data/stage2-maint05-p7-lines.json) |
| OR-MAINT-02 | Does N38's manual 12.903225… JOD BN value override the named 24 JOD voucher? | Preserved as −12.9032 JOD; no approval is inferred from the source. | SALARY!BN66, خصومات!B2:C5; [setup input](../../reference/setup-inputs.md); [P-7](data/stage2-maint05-p7-lines.json) |
| OR-MAINT-04 | Does Maint use the workbook's one-third Sick formula or the written 100% first tier, and which hour unit applies? | UI uses first-tier 100% at C÷248; workbook remains one-third. Difference is not resolved by this run. | SALARY!BG28:BG70; [calculation comparison](compare/comparison.md#sick-leave), [expected](calc/expected.json) |

REF lists 74 source inconsistencies; their cell-level ledger remains in [self-check](../../reference/self-check.md) and `calc/expected.json`. The sick opening was mistakenly omitted from the first E-9 batch that already contained advance plans; see the lesson and SQL workaround in [findings](findings.md#leave-opening-order-lesson-and-candidate-gap).
