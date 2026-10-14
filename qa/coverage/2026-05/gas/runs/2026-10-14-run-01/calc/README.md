# GAS May 2026 expected payroll

`expected.json` is generated from [employees.json](../../../reference/employees.json), the written rules, and the conventions below. It carries 17 people × 31 daily classifications and person-level payslip lines. `build_expected.py` also writes the UI pre-entry queue lists to [`punches/ot-and-acceptances.json`](../../../punches/ot-and-acceptances.json).

## Rule and convention basis

- Shifts are monthly pay: basic hours × salary ÷ required hours (GAS1 156 h; GAS2 144 h), with one folded monthly Basic line (lesson 26 / PD-364). OT is ×1.25, rest-day work ×1.25 (PD-428), and PH work ×1.5, each priced on the basic denominator under PD-383. No GAS Shifts weekly paid rest or unworked-PH allowance applies.
- Daily-wage K basic = basic hours ÷ 8 × 14 JOD; OT/rest work is flat 1 JOD/h. K has all 31 calendar dates in its roster and no PH overlay. A-10 supports the multiplier and `flat_per_hour` forms; A-10 cannot express flat JOD/hour rest-day pay (G-54), and A-9's daily-wage cohort dry-run limit remains G-63. No K rest-day work occurs here.
- Workbook Shift premiums AW/AX/AY use C÷248 while the written rule uses C÷required. Each nonzero workbook-vs-rule difference is annotated `decided_difference: PD-383` and the comparator classifies it `source_inconsistency (decided, PD-383)`. This is a decided source difference, not an owner ruling.
- **CONVENTION SS-BK:** exactly G01/G03/G04/G07/G08/G09/G10/G15/G16/G17 enrolled at registered wage 290 JOD × 7.5% = 21.75 JOD each (217.50 total); hire placeholder 2026-01-01. G11/G14 are not enrolled pending client input. K is 0 because none reaches 16 attended dates.
- **CONVENTION ADV-BL:** posted BL is the May installment/current advance for G01 100, G04 70, G07 50, G08 200, G09 50, G15 50, G17 50 JOD (570 total). G05/G06/G11/G14 ledger-only and G12 no-key entries recover 0 pending client input.
- **CONVENTION SICK-NONE:** G14's 48 aggregate hours have no dates, so nothing is entered; expected Sick pay is 0 on both sides (SI-009; SALARY BF41/BG41).
- **CONVENTION TAX-JO2026 (G-28):** annualise the person's monthly taxable earning lines ×12, subtract the 9,000 JOD annual exemption, apply the six progressive annual rates, then divide annual tax by 12. The static bracket/exemption data is in [`api/db/seed/p5/tax-brackets.ts`](../../../../../../../api/db/seed/p5/tax-brackets.ts:29); the source marks the table unconfirmed and DD-5 requires accountant confirmation. GAS monthly earning bases are below the exemption, so expected tax is 0. The workbook has no tax line; its amount is 0/not applicable.
- **CONVENTION HIRE-DATES:** contract start placeholder 2026-05-01 for all 17, no end date. SS enrollees and posted-advance bearers use 2026-01-01 to model established employment. These are client inputs, not workbook facts.

## Rounding and comparison

- Attendance hours and intermediate money remain exact Decimal strings; there is no intermediate rounding.
- `bank_net` truncates toward zero to 2 decimal places after net calculation (BR-13). Workbook net is SALARY BP; bank net is BU.
- There are **0 nulls** in every `system_by_written_rule.amount`. Zeros have status `not_applicable`, `convention`, or `client_input` as applicable; a client-input status marks the numeric amount as the stated coverage convention pending confirmation.
- INV-12 is evaluated once at the person total, not by daily row or employee serial. `expected.json` contains no owner rulings; unresolved facts are listed in `client_inputs_needed`.

## Pre-entry authorization and acceptance queues

The sidecar contains every positive OT excess over 12 h for Shifts or 8 h for K on a rostered date, each off-pattern work acceptance, every positive Shifts workday on May 25–30 PH, and every non-PH rostered no/partial-attendance date with per-person counts. PH overlay dates do not enter the regular shortfall queue. The UI lane should create the listed OT authorizations and acceptances before classifying daily sheets.
