# SHUT-UI delta 3 — final comparison

## Verdict basis

The verdict basis is audit sequence 3, the frozen payment version, and 41 P-12 settlements. REF's 41-alias subset was taken from calc/expected.json. No real names are present in the new comparison inputs.

The final payslip comparator has 451 alias/category rows: 392 exact matches and 59 differences. All 59 reconcile to the listed conventions or display precision; no amount differs from the written-rule oracle by more than JOD 0.005. With the labelled G-86 successor-participation workaround, settlement net payable is JOD 21,433.76, exactly REF; gross is JOD 25,032.4992 versus JOD 25,032.5000 because slip lines retain four decimals. Without the workaround, the six persons with dated rate changes lose every hour after their rate-change date from the cycle computation.

The hour comparator covers 1,435 person-days in each of basic, overtime, rest-day, and public-holiday classes. All 5,740 cells match the REF written-rule classification; no positive day is unmatched. The shared comparator needs a class split that the Shutdown workbook does not supply. Its run-local adapter mirrors REF's written-rule classes on the workbook side solely to fit that schema; this is not a claim that the workbook has per-class attendance columns. See data/stage3-hours-expected-subset.json.

## Final hours and priced quantities

- Attendance readback: 640 rows, 7,700.5 actual hours, 7,564 basic hours, and 136.5 authorized overtime hours. Unauthorized OT, rest-day, and public-holiday hours are all zero.
- The final P-2 audit run is sequence 3 with 85 computed slips, 44 April slips for 38 people and 41 May slips for 41 people. There are no halted slips. The three people without April slips have zero expected April hours. For all 41 aliases across both calendar halves, basic-line hours match REF exactly; all 31 OT dates remain priced on the basic line at day rate ÷ 12 with no premium line.
- The six successor contracts added by the labelled G-86 API workaround are priced in sequence 3:

| Alias | Successor-contract April hours / JOD | Successor-contract May hours / JOD | Alias total April / May hours |
|---|---:|---:|---:|
| S014 | 24 / 80.0000 | 131 / 436.6666 | 132 / 131 |
| S027 | 12 / 20.0000 | 0 / 0.0000 | 36 / 0 |
| S085 | 84 / 280.0000 | 119 / 396.6666 | 132 / 119 |
| S164 | 36 / 105.0000 | 196 / 571.6666 | 84 / 196 |
| S260 | 12 / 17.0000 | 96 / 136.0000 | 60 / 96 |
| S263 | 24 / 34.0000 | 120 / 170.0000 | 48 / 120 |

The sequence 3 per-contract/per-half readback is system/payslips-seq3.json; the final frozen payment-version readback is system/payslips.json. Both use resolved basic rule ID 01M4ZPFXKG2X08V5FVK2FBNQQZ, rule-set version 2.

## P-12 settlement comparison

P-12 assembled and settled one row per person, including the April and May slips that existed for that person. The three zero-hour April halves have no slip to include. System totals:

| Measure | System | REF written-rule total | Difference / note |
|---|---:|---:|---|
| Gross | JOD 25,032.4992 | JOD 25,032.5000 | -0.0008 from 4-decimal line amounts |
| Advance recovery | JOD 3,540.0000 | JOD 3,540.0000 | 30 of 30 P-6 installments |
| P-7 deductions | JOD 35.0000 | JOD 35.0000 | Six manual deductions |
| Tax | JOD 23.6665 | JOD 23.6667 | -0.0002 from line rounding; TAX-JO2026 workaround |
| Raw net before per-person settlement truncation | JOD 21,433.8327 | — | Settlement rows retain line precision |
| Net payable | JOD 21,433.76 | JOD 21,433.76 | 2-decimal truncation per person |

All 41 settlement rows have routing cash and state settled. The five BA نقدي inputs match. The 33 BA علاونة per-person payment channels were not set to `exchange_house` on E-2 and remain N-E input under G-90. P-9's `direct` is cycle routing; it does not set the person's E-2 payment profile. P-12's cash result for those 33 does not test exchange-house disbursement. The three BA على_راتبه rows also ended as cash and are detailed below; G-89 is a product issue to confirm with the owner, since BR-18 requires double payment to be impossible by construction. Payment instructions remain incomplete, so no downstream payment-file step or disbursement was executed. Per-alias route evidence is in data/stage3-routing-comparison.json.

The 19 settlement comparator differences versus the written-rule strings are below JOD 0.005 and reflect line precision and per-person truncation. Forty-one SS rows are not comparable because P-12 has no SS amount or mapped line; SS-NONE is the declared input. See compare/payslips/comparison.json and system/settlements.json.

## BR-18 bridge result

P-9 retained routing على_راتبه for S113, S273, and S292. P-12 nevertheless settled positive cycle amounts as cash, with no typed transfer line or target monthly payroll:

| Alias | Basic hours (April / May) | Positive cycle gross | Net payable | P-12 outcome |
|---|---:|---:|---:|---|
| S113 | 6 / 16 | JOD 31.1666 | JOD 31.16 | settled; cash instruction; no transfer target |
| S273 | 6 / 0 | JOD 8.5000 | JOD 8.50 | settled; cash instruction; no transfer target |
| S292 | 12 / 0 | JOD 20.0000 | JOD 20.00 | settled; cash instruction; no transfer target |

These amounts use the daily-wage flat-cycle rule (rule ID 01M4ZPFXKG2X08V5FVK2FBNQQZ, rule-set version 2; daily rates 17, 17, and 20; divisor 12; premium multiplier 1). The rule computation itself matches the written-rule amount oracle. No target monthly payroll exists in this world, so P-13 transfer into a target slip is N-E under OR-SHUT-BRIDGE. The three case rows are N-E. BR-18 says double payment must be impossible by construction; the observed cash settlements with no transfer or hold make G-89 a product issue to confirm with the owner, specifically whether P-12 must hold/refuse these participants until P-13 moves them.

## Differences against workbook and their classification

| Difference | Observed result | Classification |
|---|---|---|
| Twin rates | S014 and S085 are +JOD 20 each; S164 is +JOD 90 versus workbook amounts. The written-rule values match the system within JOD 0.005. | owner_ruling_needed: OR-SHUT-RATE-TWIN |
| Bridge rates and routing | S113 +31.1666, S273 +8.5000, S292 +20.0000 basic/gross versus workbook blanks. These match received-rate written-rule arithmetic; there is no target monthly payroll for the P-13 transfer. | source_inconsistency for blank workbook rates; N-E for BR-18 transfer destination; product-to-confirm G-89 for cash settlement without transfer/hold |
| Tax | Workbook tax is zero; system tax totals JOD 23.6665 using the enabled Jordan-2026 brackets. REF written-rule total is JOD 23.6667. | owner_ruling_needed: OR-SHUT-TAX; labelled G-28 workaround; rounding below JOD 0.005 |
| Basic/gross display | The comparator marks some long-decimal amounts as different from exact oracle strings, while system amounts are written to four decimals. | harness/display precision; no written-rule delta over JOD 0.005 |
| SS | No SS enrollment or deductions for this subset; P-8 bounds remain configured. | owner_ruling_needed: OR-SHUT-SS; SS-NONE convention |
| Allowances, overtime premium, rest-day, public-holiday, advance recovery, and P-7 deductions | Expected zero or exact configured totals; no unexpected premium or allowance line. | match / input convention |
| Exchange-house routing | The 33 BA علاونة people were not given `exchange_house` as their E-2 per-person payment channel; their output remains N-E input. | client input under grouped G-90; no product gap is established because the channel was not entered |

## Stage 2 checkpoint

Stage 2 ended at audit sequence 2. Five positive May halves for the six twin aliases were absent because successor contracts were not P-9 participants; 12 sheets were unsigned and blocked the normal payment version. Delta 3 added the six successor participants through the P-9 API, authorized OT by department-period, completed the 12 sheets, created audit sequence 3 and a frozen payment version, and settled 41 people. The sequence-2 evidence remains in data/stage2-*; it is historical, not the final verdict basis.

## Machine outputs

- Payslip amounts and settlements: compare/payslips/comparison.json and compare/payslips/comparison.md
- Attendance classes: compare/hours/comparison.json and compare/hours/comparison.md
- Final payslips: system/payslips.json
- Final settlements: system/settlements.json
- Final attendance: system/attendance.json
- Final database snapshot: snapshots/tajwal_qa_shut0405_202605_snap_settled_r3.json
