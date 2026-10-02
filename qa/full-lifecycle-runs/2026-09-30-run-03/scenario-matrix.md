# Run 03 scenario matrix — source-backed coverage

## Primary cohort: Phosphate, July 2026

All four people are real source records, pseudonymised as QA-E01..QA-E04. The baseline combines the BioTime export, monthly payroll workbook, daily-hours sheet, and dated roster. Per-person source pointers are in [`data/source-manifest.json`](data/source-manifest.json); raw names and badge crosswalks are only in private-r03.

| Alias | Evidence pointer | REAL cases preserved from source | Baseline oracle signal |
|---|---|---|---|
| QA-E01 | Transaction `20260804` rows 774–803; SALARY 57; `الدوام` 32; Roster 5 (A2) | 28 device events, 14 paired overnight shifts, source daily hours, A2 roster, monthly rate, source SS and net. | 168 roster/required h; 178.75 exact / 179.25 payable h; 11.25 h unauthorized OT; 14 overnight pairs. |
| QA-E02 | Transaction rows 1002–1040; SALARY 50; `الدوام` 25; Roster 11 (B4) | 37 device events, rotating B4 roster, July 29 no-punch absence, one orphan OUT on July 15, source daily hours and payroll totals. | 204 roster/required h; 191.5 source attendance h; 204.2167 exact / 204.25 payable h; 13 h unauthorized OT. |
| QA-E03 | Transaction rows 1043–1084; SALARY 41; `الدوام` 16; Roster 4 (A1) | 40 device events; work on roster-rest dates July 13, 14, 27, 28; source labels 48 h “Eid 1.5”; source daily hours and payroll totals. | 48.5 h rest work at written-rule classification; 19.75 h unauthorized OT; source attendance 221 h vs source shift 167 h. |
| QA-E04 | Transaction rows 1670–1708; SALARY 43; `الدوام` 18; Roster 4 (A1) | 37 events containing two collapsed same-state duplicates, a two-event short noise pair, an unmatched IN on July 22, and an A1 roster/payroll row. | 33 kept events, 16 pairs, one stray IN; July 22 absence; 14.75 h unauthorized OT. |

## Coverage status by business case

| Case | Status | Witness / expected coverage | Source pointer or derivation |
|---|---|---|---|
| Device punches and T-5 import | REAL | All four aliases; 142 source events retained with original Amman timestamps, states, event order and window. | `Transaction_July_2026.xlsx`, selected sections in the manifest. |
| Overnight shifts | REAL | QA-E01 has 14/14 overnight pairs; other selected patterns also include date-crossing pairs. Entry date follows BR-5; PH segments split at local midnight under PD-621. | Real paired event intervals in `data/oracle-expected.json`. |
| Multiple roster patterns | REAL | A1 (QA-E03/E04), A2 (QA-E01), B4 (QA-E02). Exact July daily hours are copied from the roster. | SALARY workbook `Roster` rows 4, 5, 11. |
| Work on roster-rest dates | REAL | QA-E03 works July 13, 14, 27, 28; expected 48.5 h in the rest bucket under BR-1/PD-428. | A1 roster row 4 plus QA-E03 BioTime section. |
| Public-holiday work | DERIVED | Add one isolated QA holiday on 2026-07-10. The date is not a July source holiday. Real overnight intervals cross into and out of it; PD-621 splits physical holiday seconds once. | One date/recognition input changes; all punch and roster facts stay fixed. Expected per-person PH hours and pay are in the derived section of `data/oracle-expected.md` and JSON. |
| Overtime | REAL | Punch duration above daily roster is visible for all four; all such hours are unauthorized in the source-only baseline because no A-17 document is supplied. | Device pairs + exact date roster; `data/oracle-expected.json`. |
| Authorized overtime | DERIVED | Grant QA-E03 6.25 h on 2026-07-25 with a synthetic reason and document; remaining overtime stays unauthorized. | A-17 data is absent from the customer corpus; one authorization is added over real punches. |
| Missing/unmatched punches and cleaning | REAL | QA-E02 has an orphan OUT; QA-E04 has a stray IN, two collapsed duplicates and a short noise pair. | Source rows are recorded in `data/oracle-expected.json`. |
| Attendance correction | DERIVED | QA-E02 July 4 differs by 0.25 h between rounded punch duration (11.25) and the customer daily figure (11.50). | The workbook provides a daily total, not a signed correction. Keep the 0.25 h correction out of baseline. |
| Payroll override / SoD | DERIVED | QA-E02 basic-hours line was proposed at +0.25 h, self-approval refused, independent approver approved, proposer applied; JOD +1.2377 remained visible in post-audit/payment P-4. | No customer payroll correction document supports this override; it is an explicit workflow/SoD fixture and excluded from the independent payroll baseline. |
| Contract changes with evidence | Not available | No effective-dated contract change evidence in the source files. Do not fabricate one in the primary cohort. | Source file inventory and selected SALARY rows. |
| Allowances / advances | REAL zero | Selected source allowance, advance and other-deduction columns are zero for all four. | Per-person payroll totals in the oracle JSON. |
| Negative-net / payroll edges | Not present as source fact | No negative-net employee in this cohort. Keep the real source comparison; do not alter salary/SS/advances to manufacture a negative net. | Selected source payroll rows. |
| Close / post-close | Workflow, not source data; UI lifecycle exercised | P-11 proposed, withdrew, reproposed, refused same-person approval, approved with a second HR actor and froze payment#1. Post-close UI probes covered P-2, T-1, T-7, E-3, P-4, T-5 and A-17. T-7 accepted a decision after close (R03-003). | Payment and close are QA workflow state, not source facts; no real transfer or contract change was asserted. |

## Lane C payroll cases

The primary comparison uses the three Lane B attendance-derived inputs (synthetic 10 July PH, QA-E03 25 July OT authorization, QA-E02 4 July +0.25 h T-1 correction) against customer source totals and the written-rule oracle. A separate derived P-4 override adds +0.25 basic hours for QA-E02 solely to exercise proposer/approver/application and rerun persistence. It is shown separately in the three-way payroll comparison. QA-E04's +12 payable hours are inherited from product defect R03-002, not a planned scenario variation. No negative-net or source allowance/advance case exists for this cohort.

No source-backed case was dropped to save setup time. The three derived exercises each change one variable and are excluded from primary baseline expectations.
