# Golden May 2026 — needs register

Source inputs: `reference/setup-inputs.md`, `reference/cases.md`, `reference/employees.json`, and the delta 1/2 binding rulings. Status records what was used in this synthetic run; it does not turn a provisional value into customer-confirmed data.

## Client inputs still needed

| ID | Input needed | Run treatment | Source |
|---|---|---|---|
| N-01 | Confirm the client's formal name and its relationship to the workbook text «شركة المثلث الذهبي». | Set up that name as the client under p0's default TAJWAL employing entity per the user's correction; no new legal entity. | `reference/setup-inputs.md` §Client and scope; delta 1b correction |
| N-02 | Real site name, count, code, address, and representative. | One provisional site «موقع المثلث الذهبي — غير مسمى». | `reference/setup-inputs.md` §Client and scope; CONVENTION SITE-INPUT |
| N-03 | Actual department name. | Normalize `SALARY!AS27:AS40` (company name in a department field) to «عام» for the fixture only. | `reference/setup-inputs.md` §Client and scope; CONVENTION DEPT-INPUT |
| N-04 | Work-package, sale-rate, PO, invoice, or billability evidence. | Payroll-only. No work package, A-4 price list, or B-1 billing row. Billability remains unknown. | `reference/setup-inputs.md` §Client and scope; ruling 1 |
| N-05 | Confirm D14's job title. | Blank workbook title normalized to «عامل». | `reference/setup-inputs.md` per-person money inputs; CONVENTION D14-JOB-TITLE |
| N-06 | Actual contract start/end dates and hire dates. | All contracts start 2026-05-01 with no end date; D01–D12 use 2026-01-01 E-2 hire placeholders; D13/D14 remain 2026-05-01. | `reference/setup-inputs.md`; CONVENTION EMPLOYMENT-DATES and HIRE-PLACEHOLDER |
| N-07 | Confirm May 1 Labour Day recognition. | May 1 was not entered as a public holiday; the client calendar contains only May 25–30. | `reference/setup-inputs.md` §Explicit setup conventions; CONVENTION CLIENT-PH-CALENDAR |
| N-08 | Confirm salary and pay-rate inputs, allowances, advances, and payment account details. | Used the 14 C values in `setup-inputs.md`; D and BB blank; current/old advances zero/blank. Raw channel is bank for D01–D10/D14 and cash for D11–D13; no bank account was invented. | `reference/setup-inputs.md` §Per-person money inputs |
| N-09 | Confirm the amounts, reason codes, and vouchers for manual differences/deduction/gross adjustment. | Entered the instructed P-7 values D05 +64.17, D08 +5.19, D09 +4.92, D04 −96.98, D14 +274.78. U-152 created salary-difference, manual-deduction, and gross-override categories; approvals are synthetic scoped QA approvals. | `reference/setup-inputs.md`; CONVENTION MANUAL-OVERRIDES / PD-430 |
| N-10 | Confirm annual/sick opening balances, contract-year anchor, and source leave dates. | Converted positive source opening hours to days using nominal hours/day; E-9 rounded to 0.01 day. Twelve supplied dated requests were approved; 8 blank/zero opening values were omitted. | `reference/setup-inputs.md` §Leave balances and dated leave; CONVENTION LEAVE-BALANCE-UNIT |
| N-11 | Confirm SS membership, registered wages, and the source-specific person thresholds. | SS-BK enrolls D01–D10 at C once; D11–D14 remain unenrolled. Source thresholds D03=12 and D04/D05/D10=8 remain metadata. The E-2 screen offered no per-person threshold field; every enrollee exceeds the source threshold. | `reference/setup-inputs.md`; CONVENTION SS-BK |
| N-12 | Confirm 2026 P-8 bounds. | Used prior-run values: ceiling 3,733 JOD; employee rate 7.5%; employer rate 14.25%; floor unset. | `reference/setup-inputs.md`; G-50 setup convention |
| N-13 | Confirm Jordan-2026 tax brackets and tax treatment. | Six brackets loaded as a labelled workaround; this is not customer-confirmed law/data. | `reference/setup-inputs.md`; G-28 WORKAROUND |
| N-14 | Confirm real device, serial, and badge assignments. | One synthetic device and manifest badges for 14 people. | `punches/README.md`; `punches/manifest.json` |

## Owner rulings and test conventions

| ID | Ruling/convention | Applied value | Source |
|---|---|---|---|
| R-01 | Employing entity and client scope | Default TAJWAL legal entity owns the Golden client; create client through A-1. | User delta 1b correction; `scope-and-environment.md` |
| R-02 | Employment dates and contract count | One contract per person, 14 total, effective 2026-05-01, open-ended. | User ruling 2; CONVENTION EMPLOYMENT-DATES |
| R-03 | Work patterns | M six-on/one-off Friday rest; S1/S2 seven-on/seven-off with stated anchors; K rests 1, 8, 27, 29. | User ruling 5; `punches/README.md` |
| R-04 | PH calendar | May 25–30 only; legal-entity scope. K PH classes on 25, 26, 28, 30 are accepted as existing G-64 behavior. | User ruling 4; lesson 31; G-64 |
| R-05 | Rule scope | Clone/edit the Golden site profile, never the system rule set; completeness → dry run → activation preview → activation before import. | User ruling 3; lessons 1, 4, 15 |
| R-06 | A-9 and A-10 expressibility | A-9 cannot price shift/daily-wage cohorts in dry run (G-63). Allowance proration exposes only worked_days ÷ pattern_days and no amount applies here (G-66/OR-12). K rest accepts multiplier × personal hourly rate but no flat JOD/h field (G-54); configured ×1.0. | Accepted delta 1 review; G-54, G-63, G-66/OR-12 |
| R-07 | M/S/K pay rules | M C÷248 with folded basic and monthly BR-6a; shifts C÷required; K C=450 with 12 h / 27 days, OT base 290÷248 ×1.25 and rest ×1.0. | User ruling 3; PD-364, PD-383, PD-428, PD-438 |
| R-08 | Sick type workaround | A-7 sick type carries over only to let E-9 accept an opening balance; A-10 policy remains `sick_carries_over=false`. Treat E-9 acceptance behavior as a candidate, not a G-id. | Accepted delta 1 review; FR-PAY-15, BR-10a |
| R-09 | SS and tax | Apply SS-BK exactly; label Jordan-2026 tax data as G-28 workaround. | User rulings 7–8; G-28; G-50 |
| R-10 | Approval and acceptance roles | U-140 entity-scoped project manager authorizes OT with the scoped supervisor as requester; daily sheets use the four-role chain. | User rulings 10 and delta 2; lessons 29–30; G-75 |
| R-11 | P-7 and P-2 order | Attempt P-7 before P-2; if prerequisite blocks it, compute once, enter/approve P-7, then compute sequence 2. Verified zero advances before recompute. | User ruling 4 in delta 2; PD-430; G-49 |
| R-12 | Comparison tolerance and adjudication | Keep raw comparator output; adjudicate differences with 0.0005 JOD tolerance and classify every row. | User delta 2; `compare/adjudication.csv` |

## Known expressibility / coverage limits

- A-10's K rest setting is a multiplier on personal rate; it cannot store the workbook's flat 1 JOD/h. The run uses ×1.0 per written PD-438 and records the actual OT-base mismatch as proposed G-80.
- A-8 only offers the legal-entity calendar. The K overlay is expected under G-64 and has the observed cash effect recorded in `findings.md`.
- E-2 exposes no per-person SS day-threshold control. No threshold values were changed; all ten enrollees are above their source thresholds.
- P-7's positive `settlement_component` tax-base treatment and daily-wage rest-rate resolution are proposed G-79/G-80, based on final read-only traces. Shared `GAPS.md` was not edited.
