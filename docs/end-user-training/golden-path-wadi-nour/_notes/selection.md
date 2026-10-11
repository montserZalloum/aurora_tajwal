# Golden Path selection — Phase A

**Proposed course folder:** `docs/end-user-training/golden-path-wadi-nour/`  
**Selected source case:** E20, fixed day crew — C01; C04-A is supporting evidence for the 168-hour requirement.  
**Source run:** `qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/`, build `314f2517`; final payroll run `01M46DQA3TNC2326GW1HYCKAND`.

## Selection decision

No cohort alias is completely clean across every case attached to it. E20's **C01 fixed day-crew slice** is the easiest proven setup-to-payslip path: it is a monthly salary, a fixed daytime cycle, the basic and overtime paths are covered, its required hours and pay rate are matched by C04-A, it has no rest-day work, and its P-4 result has four legible lines. Its separate C10 leave row has F-05 and its C16 deduction row was not exercised. Those are not part of the course case: the fictional employee takes no leave and has no one-off deduction. The course also uses exact in/out times for the roster so it has no shortfall, rounding difference, unmatched punch, or OT.

This selection is intentionally a **case-level** choice, not a claim that E20's whole July payroll was clean. If “no product gap affecting the employee” is meant to disqualify an alias for any issue in any of its cohort cases, E20 is ineligible because of C10/F-05. No alias meets every filter without qualification; the next-best no-leave alternative, E37, is a less teachable 31-day night pattern with a wrong first-day rate, two contract tabs, five hours of unpaid OT, and a C21 input-class mismatch. This is the primary selection point for the orchestrator to review before Phase B.

## Candidate comparison — all 11 cohort aliases

Attendance differences below are `system hours / typed source hours`; `—` means `attendance-days.md` has no difference row. Comparison counts exclude derived totals where stated. Source keys are the alias entry in `calc/ui-cohort.json`, comparison rows in `compare/comparison.json`, day differences in `compare/attendance-days.md`, and the case rows in `coverage-matrix.csv`.

| Alias — pay model / roster / required hours | Leave / advance / allowance | Rest-day work; OT; final net | Findings and comparison rows | Attendance days that differ |
|---|---|---|---|---|
| **E04** — monthly; M / Friday-ratio; 208 h | No leave, advance, or allowance | Rest-day work rejected (system 0); 62.75 h OT paid; net 1,191.0309 | C20 partial. F-02/F-03 product, F-11 uncertain, R-ROUNDING owner ruling. Component rows: 8 match, 1 uncertain, 1 owner ruling, 1 product; plus 2 derived. | 03 (0/11), 10 (0/8), 16 (9.75/11), 17 (0/11), 24, 27, 31 (each 0/11). |
| **E05** — daily wage; fixed F; 228 h | No leave, advance, or allowance | No rest-day line; 31.5 h OT listed at 0; net 1,019.3873 | C21 partial. F-10 first-day rate/input issue and F-11 uncertain missing day. 10 match and 1 uncertain; plus 2 derived. Two visible contract tabs, one at zero hours. | 05 (6.25/6); 06–13 above typed; 19 (7.25/6), 20 (15.75/12), 21 (13.75/12); 22 (0/12); 23–27 above typed; 28 (11.75/12). |
| **E12** — daily wage; fixed T; 324 h | No leave, advance, or allowance | Rest-day work blocked (0 in system); 26.5 h OT listed at 0; net 1,782.0000 | C21 partial; C25 gap. F-02/F-03 product, F-10 input, F-11 uncertain. 9 match, 1 input, 1 product; plus 2 derived. Two contract tabs; July 1 used the predecessor rate. | 01 (13/12), 02 (13.25/12), 03 (0/12), 04–27 above typed, 28–31 (0/12). |
| **E16** — daily wage; fixed T; 324 h | No approved leave, advance, or allowance | No attendance; no rest-day amount; net 0 | C23 covered, but zero hours makes it a poor normal-attendance lesson. Comparison component rows all match (13); plus 2 derived. C25 appears in the cohort/source case map but produced no useful attended-pay example for this alias. | —; blank zero-hour source cells. |
| **E18** — shifts; B1 fixed day crew; 204 h | No leave, advance, or allowance | Rest-day work blocked; 14.25 h OT paid plus 11.75 h unauthorized/unpaid; net 684.9225 | C01 covered, but the alias is affected by C06–C08. F-02/F-03/F-04 product, F-11 uncertain, PD-383/429 owner ruling; final P-2 used a classification override for its three unpaired days. 8 match, 1 owner ruling, 2 product; plus 2 derived. | 01–03 (0/12); 04 (11.75/12); 05 (12/6); 06 (0/12); 07 (0/6); 12 (0/6); 14 (12.25/12); 15 (12.5/17); 16 (16.75/12); 18 (19.75/20); 19 (12.25/12); 20 (0/12); 21 (0/8); 26 (1.75/8); 29 (0/12); 30 (12.5/12); 31 (11.75/12). |
| **E20 — selected C01/C04-A slice** — shifts; A1 fixed day crew; 168 h | The alias also has one approved annual-leave case (C10); no advance or personal allowance | No rest-day work; 0.5 h unauthorized OT listed at 0; net 599.7018 | C01 and C04-A covered. Separate C10 is F-05 product; C16 has an unentered −102 deduction (final class input; F-09 label in run docs). Basic has R-ROUNDING owner ruling. Component rows: 7 match, 1 owner ruling, 1 product, 1 input; plus 3 derived. | 07 (11.75/12), 08 (11.75/12), 12 (2.75/3), 19 (5.25/6), 21 (12.25/12), 22 (11.75/12), 23 (12.25/12), 24 (11.75/11.5), 26 (2.75/3). |
| **E25** — shifts; B3 rotating day/night; 204 h | Approved annual leave (C11), 1,000 advance with 333.3333 July recovery, 50 personal allowance | No rest-day work; 6 h OT listed at 0; net 363.9711 | C03 covered, but C11/C18 partial. F-05 and F-07 product, R-ROUNDING owner ruling. 9 match, 1 owner ruling, 1 product; plus 2 derived. | 12 (3.5/3), 13 (12.75/12), 14 (13.25/12), 15–16 (12.25/12), 17–18 (12.5/12), 19 (6.5/6), 26–28 (12.25/12), 29 (12.75/12), 30–31 (12.25/12). |
| **E27** — daily wage; fixed T; 324 h | No leave, advance, or allowance; source has typed zeros | No attendance; no OT; system net 0 | C24 covered with owner ruling PD-673: source workbook net −59.6250, system net 0 because zero-attendance days do not qualify for SS. 10 match, 1 owner ruling; plus 2 derived. Negative source net makes it unsuitable. | —; typed zero hours match the system's zero hours. |
| **E37** — daily wage; KK custom 31-day night pattern; 264 h | No leave, advance, allowance, or advance | No rest-day work; 5 h OT listed at 0; net 2,076.1536 | C21 partial because F-10 left July 1 at the predecessor rate (input-class basic row; N-6 also records the first-day correction need). 10 match, 1 input; plus 2 derived. Two contract tabs and twenty quarter-hour differences make this less teachable. | 01–06, 12–19, 26–31: each 12.25/12. |
| **E39** — shifts; B2 fixed night crew; 204 h | Approved sick and annual leave conflict (C12/C26); no advance or allowance | No rest-day work; 3.25 h OT listed at 0; net 729.0321 | C02 covered, C12/C26 partial. F-05 product and R-ROUNDING owner ruling. 8 match, 1 owner ruling, 2 product; plus 2 derived. Two reversed pairs were corrected on T-6 for C02. | 01 (11/12), 03 (12.75/12), 15 (10/9), 16 (11.5/12), 17–18 (12.5/12), 26 (12.5/12), 28 (12.5/12), 29–30 (12.25/12). |
| **E40** — daily wage; MM flat 8 h × 31; 248 h | No approved leave or advance; personal allowance 485 split across two contract tabs | No fingerprint attendance; manual attendance blocked; net 484.9999; older advance 400 not recovered | C22 gap F-02 and C15 gap F-01. Three product rows (basic, advance recovery, SS); plus 3 derived. The positive net is allowance-only, so not a normal payroll outcome. | 01–31: each 0/8. |

## Why E20's C01 slice is easiest

- It is a **monthly salary × fixed day crew**, with a two-week A1 cycle that the run generated and assigned through the UI. C01 and the 168-hour crew comparison C04-A are `COVERED` in `REPORT.md` and `coverage-matrix.csv`.
- The real path has clear day and half-day shift boundaries; the training data can exactly match them with one daytime reader. It avoids the night pairing, daily-wage conversion, repeated 31-day pattern, multi-reader badge, rest-day correction, leave, advance, allowance, special deduction, and negative-net branches.
- Its person-month does not need T-6 replacement, an A-17 OT ceiling, or P-2 classification override. The full cohort's final P-2 needed an override only for E18; this course has one employee with no unresolved classification.
- Its actual P-4 has no leave, advance, allowance, or rest-day line to explain. The separate leave and deduction rows are deliberately removed in the fictional data, and all 168 roster hours are supplied, so the training P-4 has a fully explainable result.

## E20 evidence and hours

Run artefacts proving the selected case:

- `REPORT.md` → **Per-case verdicts** C01/C04 and C10/C16; `coverage-matrix.csv` → rows C01 and C04.
- `calc/ui-cohort.json` → `employees[alias=E20]` (Shifts, salary 780.1000, pattern A1, required hours 168).
- `system/attendance.json` → `totalsByAliasAndDayClass[alias=E20]` and `days[alias=E20]`.
- `compare/comparison.json` → `rows[alias=E20]`; `compare/attendance-days.md` → E20 dates above.
- `system/payslips.json` → `employees[alias=E20]` and its `lines`; this is the final P-4 UI readback for run `01M46DQA3TNC2326GW1HYCKAND`.
- `data/daily-sheets-july.json` → each attempted date's `t2Materialise`, `t2SignSend`, `t16DepartmentHead`, `t16Hr`, and `c1External`; `data/t7-*` → queue review; `data/p11-close.json` → close roles and result.

| Hours | Real E20 in the final run | Fictional training record |
|---|---:|---:|
| Required / rostered | 168.00 h | 168.00 h |
| Attendance actually recorded | 142.25 h | 168.00 h |
| Basic-class hours | 141.75 h | 168.00 h |
| Unauthorized overtime hours | 0.50 h | 0.00 h |
| Paid overtime hours | 0.00 h | 0.00 h |
| Rest-day / holiday / leave hours | 0.00 h | 0.00 h |

The selected alias's final run class totals and paid quantities are separated here because the source workbook hours are not the same as the payroll quantity:

| Day/pay class | Real E20 actual hours | Real E20 paid hours | Fictional training actual hours | Fictional training paid hours |
|---|---:|---:|---:|---:|
| Scheduled work / basic | 142.25 h recorded across work-class days; 141.75 h classified basic | 141.75 h represented by the basic payslip quantity (510,300 sec) | 168.00 h | 168.00 h basic |
| Overtime | 0.50 h unauthorized | 0.00 h | 0.00 h | 0.00 h |
| Friday / rest day | 0.00 h payable attendance | 0.00 h | 0.00 h | 0.00 h |
| Leave pay | Approved annual-leave snapshot had a 0.00% tier; no paid leave quantity/line | 0.00 h | No leave requested | 0.00 h |
| Public-holiday work | 0.00 h | 0.00 h | 0.00 h | 0.00 h |

The 142.25 actual work-class hours and the 141.75 basic quantity differ by the 0.50 unauthorized overtime hour. The training case uses roster-matched attendance and has no such split.

The real run's 0.5 OT hour remained unpaid because acknowledgement in T-7 does not authorize OT. The selected course removes the extra 30 minutes and all nine attendance-hour discrepancies by using exact punches. It does not instruct a learner to authorize or discard exceptions.

## Every real E20 P-4 line and total — final run

Amounts are JOD. The line labels are taken from the P-4 readback in `system/payslips.json`; the totals are the employee summary in the same file.

| P-4 line | Real quantity | Real amount | Formula / interpretation |
|---|---:|---:|---|
| الأجر الأساسي | 510,300 seconds = 141.75 h | 658.2093 | `780.10 × (141.75 ÷ 168) = 658.209375`; payslip line is truncated toward zero to 4 decimals (INV-6). |
| العمل الإضافي | 1,800 seconds = 0.50 h | 0.0000 | Unauthorized hours are never priced at a premium. |
| الضمان الاجتماعي — حصة العامل | — | 58.5075 | `min(registered wage 780.10, 2026 ceiling 3,733) × 7.5%`. |
| الضمان الاجتماعي — حصة صاحب العمل (معلوماتي، لا تُخصم من الصافي) | — | 111.1642 | `780.10 × 14.25% = 111.16425`, truncated to 4 decimals; informational only. |
| **Gross** | — | **658.2093** | `basic + paid OT = 658.2093 + 0`. |
| **Total deductions** | — | **58.5075** | Employee SS only. The approved leave snapshot yielded no leave pay, and the −102 source deduction was not entered. |
| **Net** | — | **599.7018** | `gross − total deductions = 658.2093 − 58.5075`. |

The comparison classifies the basic row as `owner_ruling` because punch time and the source's typed round hours differ under R-ROUNDING; the difference is −8.1261 JOD. The annual-leave row is `product`/F-05, and the omitted −102 row is `input` (F-09 label in the run notes; the orchestrator review says the A-6/P-7 path exists). Those rows are intentionally absent from the course scenario.

## Fictional training payroll — recomputed for current main

The fictional employee starts on 2026-09-01, has a September-only monthly Shifts contract, and works all 16 rostered days. Current main includes effective 2026 income-tax brackets, so the training result differs from the historical QA run that had no tax bracket rows. The P-11 menu window means the course must be walked by 2026-11-30.

1. Basic: `780.1000 × (168.00 ÷ 168.00) = 780.1000` JOD. Actual and paid basic hours are 168.00.
2. Overtime: `0.00 h × hourly rate × premium = 0.0000` JOD; no out-of-window attendance, overtime or rest-day work.
3. Employee SS: `min(780.1000, 3733.0000) × 0.075 = 58.5075` JOD. The first-month threshold is 16 distinct attendance days, met by the full roster.
4. Employer SS display: `780.1000 × 0.1425 = 111.16425`, stored as `111.1642`; informational only, not deducted from employee net.
5. Income tax: annualized taxable wage `780.1000 × 12 = 9361.2000`; subtract the 9,000.0000 annual exemption = 361.2000; first 5,000 taxable band at 5% gives 18.0600 annual; divide by 12 = `1.5050` monthly.
6. Gross: `780.1000 + 0.0000 = 780.1000` JOD. Employee deductions: `58.5075 + 1.5050 = 60.0125` JOD. Net: `780.1000 − 60.0125 = 720.0875` JOD.

Expected P-4 lines are basic 780.1000, worker SS 58.5075, income tax 1.5050, and employer SS display 111.1642; no overtime line is created because overtime quantity is zero; gross 780.1000, employee deductions 60.0125, net **720.0875**. No allowance, leave, advance recovery, penalty, or other pay line is created. The tax calculation assumes current-main effective bracket rows and its enabled rule are present. Missing effective brackets must block P-2; the expected tax is not zero.

## Complexity removed from the training data

| Real-run quirk | Training choice | Effect on expected result |
|---|---|---|
| E20 C10 annual leave retained a 0% tier snapshot (F-05). | No leave request, approved or otherwise. Do not visit A-7/P-5 for this one-person case. | Removes an unpaid leave line and avoids the un-cancellable approval route. |
| C16 source deduction −102 was omitted; the A-6/P-7 route was not exercised in the run. | No one-off deduction. | Gross, deductions, and net do not include −102. |
| Actual attendance was 142.25 h: 141.75 basic + 0.5 unauthorized OT, with the nine dates above. | 168.00 exact hours from the A1 pattern; no overtime or shortfall. | Basic changes from 658.2093 to 780.1000; OT stays zero. Net recomputes to 720.0875 after the 1.5050 JOD current-main income-tax line. |
| E20's hire date was changed to 30 June as a run workaround so July SS applied. | Fictional hire date, employment contract start, and SS registration all begin 2026-09-01; registered wage is 780.10. | The September first-month threshold is met by 16 distinct attendance days; no earlier-month record is created. |
| Other cohort records triggered T-6 corrections, T-7 queue decisions, and the P-2 override for E18. | Exact one-device punches; no out-of-roster work; one employee only. | T-7 is a clear-queue check; no T-6 edit, A-17 ceiling, or P-2 override. |
| Settlement/payment-file sequence is blocked by F-07/N-5. | Stop after P-4 and the appropriate P-11 proposal/approval close. | No claim of settlement, payment instruction, or payment-file completion. |

## Evidence map

- Cohort/pay model/pattern/hours: `calc/ui-cohort.json#employees[alias=E20]`, `calc/case-row-map.md#C01`, `coverage-matrix.csv#C01,C04`.
- Finding labels and limits: `findings.md#F-02,F-03,F-05,F-07,F-09,F-11`; `needs-register.md#N-1,N-2,N-4,N-5`.
- C01 system and reference line comparison: `compare/comparison.json#rows[alias=E20]`, `compare/attendance-days.md#E20`.
- Final actual P-4: `system/payslips.json#employees[alias=E20]`, run id `01M46DQA3TNC2326GW1HYCKAND`.
- Training formula: `docs/phases/phase-5-payroll/spec.md` §2.3–2.4 and §2.9; `api/src/money/payroll/templates/line-builder.ts#toPayslipLine` (4-dp truncation).
