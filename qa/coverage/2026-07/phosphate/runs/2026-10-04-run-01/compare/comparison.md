# Phase D comparison — July 2026 v4 payroll vs verified reference

Run `01M46DQA3TNC2326GW1HYCKAND` (v4). Amounts JOD, 4 dp. `written_rule` is the reference's system_by_written_rule where it could be computed from the workbook alone; otherwise blank (depends on UI inputs — the explanation states the rule applied).

| Class | Rows |
|---|---|
| derived | 22 |
| input | 3 |
| match | 99 |
| owner_ruling | 6 |
| product | 11 |
| uncertain | 2 |

| Alias | Line | Workbook | System | Written rule | Diff | Class | Refs | Explanation |
|---|---|---|---|---|---|---|---|---|
| E04 | basic_pay | 990.2000 | 952.1153 |  | -38.0847 | uncertain | F-11 | Monthly identity salary ÷ 248 × (basic 200 h + rest entitlement 38.46 h) = 952.12 is correct for the hours the system holds. The 8 h basic shortfall is July 27 (system 0 h vs typed 11 h; roster 8 h) — the day has no attendance after the T-6 replacements; cause not established (missing pair after correction?). Day breakdown (system − typed): 0 day(s) within ±0.25 h (net +0); 03 Jul -11.0000, 10 Jul -8.0000, 16 Jul -1.2500, 17 Jul -11.0000, 24 Jul -11.0000, 27 Jul -11.0000, 31 Jul -11.0000. |
| E04 | overtime_pay | 334.3921 | 313.1806 |  | -21.2115 | owner_ruling | F-11, R-ROUNDING | Rate equals the workbook (salary ÷ 248 × 1.25). Paid 62.75 h vs 67 h: the authorised 67 h ceiling is only partly reached because July 27 is empty and July 16 holds 9.75 h vs 11 h (F-11); remaining gap is quarter-hour rounding (R-ROUNDING, owner 5 Oct). |
| E04 | rest_day_work_pay | 311.4339 | 0.0000 | 311.4338 | -311.4339 | product | F-02, F-03 | Rest-day (out-of-roster) work was never accepted: the sheets were signed before acceptance (our order error) and after full client approval there is no return route (F-02); the returned July 30 cell stays locked (F-03). |
| E04 | gross | 1636.0260 | 1265.2959 |  | -370.7301 | derived |  | Sum of the component differences above. |
| E04 | net | 1561.7610 | 1191.0309 |  | -370.7301 | derived |  | Sum of the component differences above. |
| E05 | basic_pay | 1170.0000 | 1107.1373 |  | -62.8627 | uncertain | F-11 | Hourly rate equals the workbook (41.0526 ÷ 8 = 1170 ÷ 228). 12.25 h short: July 22 has no attendance (system 0 h vs 12 h typed) — not explained by the run evidence. Excess punch time on other days is unauthorised OT (R-OT-AUTHORIZATION) and does not offset basic. Day breakdown (system − typed): 2 day(s) within ±0.25 h (net +0.0000); 06 Jul +2.0000, 07 Jul +3.2500, 08 Jul +1.7500, 09 Jul +1.5000, 10 Jul +1.5000, 11 Jul +1.2500, 12 Jul +1.2500, 13 Jul +1.5000, 19 Jul +1.2500, 20 Jul +3.7500, 21 Jul +1.7500, 22 Jul -12.0000, 23 Jul +3.0000, 24 Jul +1.5000, 25 Jul +2.7500, 26 Jul +1.5000, 27 Jul +1.7500. |
| E05 | gross | 1170.0000 | 1107.1373 |  | -62.8627 | derived |  | Sum of the component differences above. |
| E05 | net | 1082.2500 | 1019.3873 |  | -62.8627 | derived |  | Sum of the component differences above. |
| E12 | basic_pay | 758.0000 | 1838.8500 |  | 1080.8500 | input | F-10, F-11 | July 1 still priced at the monthly salary mistakenly entered as a daily rate; E-3 accepts the corrected rate only from July 2. Residue = July-1 hours × (wrong − corrected hourly rate). E12 residue 1137.00 − 12 h × 2.3395 = 1108.93; the other −28.07 is July 3 (0 h vs 12 h typed: an orphan_out hold left without a pair). Day breakdown (system − typed): 0 day(s) within ±0.25 h (net +0); 01 Jul +1.0000, 02 Jul +1.2500, 03 Jul -12.0000, 04 Jul +1.0000, 05 Jul +1.0000, 06 Jul +2.0000, 07 Jul +1.0000, 08 Jul +1.5000, 09 Jul +1.0000, 10 Jul +1.0000, 11 Jul +1.0000, 12 Jul +1.0000, 13 Jul +1.0000, 14 Jul +1.0000, 15 Jul +0.5000, 16 Jul +1.0000, 17 Jul +0.5000, 18 Jul +0.7500, 19 Jul +1.0000, 20 Jul +1.2500, 21 Jul +1.2500, 22 Jul +0.7500, 23 Jul +1.0000, 24 Jul +1.2500, 25 Jul +1.0000, 26 Jul +1.0000, 27 Jul +0.5000, 28 Jul -12.0000, 29 Jul -12.0000, 30 Jul -12.0000, 31 Jul -12.0000. |
| E12 | rest_day_work_pay | 72.0000 | 0.0000 |  | -72.0000 | product | F-02, F-03 | Rest-day (out-of-roster) work was never accepted: the sheets were signed before acceptance (our order error) and after full client approval there is no return route (F-02); the returned July 30 cell stays locked (F-03). |
| E12 | gross | 830.0000 | 1838.8500 |  | 1008.8500 | derived |  | Sum of the component differences above. |
| E12 | net | 773.1500 | 1782.0000 |  | 1008.8500 | derived |  | Sum of the component differences above. |
| E18 | basic_pay | 945.6000 | 673.2764 | 945.6000 | -272.3236 | product | F-04, F-11 | Rate equals salary ÷ required (945.6 ÷ 204). 58.75 h short: July 2/12/29 (30 h) have no attendance — their OUT punches on the Karaj reader stayed unknown_badge because E-4 maps only a device-scoped badge and its overlap check refuses the second reader (verified product defect, F-04; PD-133 wants one site-scoped id). July 1 and 3 (24 h) are also empty; July 26 holds 1.75 h vs 8 h (F-11). Day breakdown (system − typed): 5 day(s) within ±0.25 h (net -0.2500); 01 Jul -12.0000, 02 Jul -12.0000, 03 Jul -12.0000, 05 Jul +6.0000, 06 Jul -12.0000, 07 Jul -6.0000, 12 Jul -6.0000, 15 Jul -4.5000, 16 Jul +4.7500, 20 Jul -12.0000, 21 Jul -8.0000, 26 Jul -6.2500, 29 Jul -12.0000, 30 Jul +0.5000. |
| E18 | overtime_pay | 100.0887 | 82.5661 |  | -17.5226 | owner_ruling | PD-383, PD-429, F-04 | Ruled divergence PD-383/PD-429: system OT = salary ÷ required_hours × 1.25 (5.7941/h) vs the workbook ÷ 248 (4.7661/h). Paid 14.25 h of the 21 h authorised (missing days above). |
| E18 | rest_day_work_pay | 181.1129 | 0.0000 | 220.1764 | -181.1129 | product | F-02, F-03 | Rest-day (out-of-roster) work was never accepted: the sheets were signed before acceptance (our order error) and after full client approval there is no return route (F-02); the returned July 30 cell stays locked (F-03). |
| E18 | gross | 1226.8016 | 755.8425 |  | -470.9591 | derived |  | Sum of the component differences above. |
| E18 | net | 1155.8816 | 684.9225 |  | -470.9591 | derived |  | Sum of the component differences above. |
| E20 | basic_pay | 666.3354 | 658.2093 | 666.3354 | -8.1261 | owner_ruling | R-ROUNDING | Rate equals the workbook; the hours gap is punch time (rounded per day to the quarter-hour, FR-ATT-14, R-ROUNDING owner 5 Oct) vs the client's typed hours — see day breakdown. Day breakdown (system − typed): 8 day(s) within ±0.25 h (net -0.5000); 19 Jul -0.7500. |
| E20 | annual_leave_pay | 58.5075 | 0.0000 |  | -58.5075 | product | F-05 | Approved leave carries a 0.00 % tier snapshot from the empty A-7 setup (our input error); P-5 offers no cancel/reverse of an approved request, so the corrected tiers could not be applied. |
| E20 | other_deduction | 102.0000 | 0.0000 | 102.0000 | -102.0000 | input | F-09 | The one-off 102 JOD deduction (BM) was not entered. The designed path exists: an A-6 «فئات التسويات» negative category, then a −102 P-7 settlement_component on the open, unfrozen July slip (spec §2.13; components.service.ts). The QA world had no settlement category, and the lane read P-7 as post-payroll only. Orchestrator verification overturns F-09's product class. |
| E20 | gross | 724.8429 | 658.2093 |  | -66.6336 | derived |  | Sum of the component differences above. |
| E20 | total_deductions | 160.5075 | 58.5075 |  | -102.0000 | derived |  | Sum of the component differences above. |
| E20 | net | 564.3354 | 599.7018 |  | 35.3664 | derived |  | Sum of the component differences above. |
| E25 | basic_pay | 716.6250 | 718.9669 | 716.6250 | 2.3419 | owner_ruling | R-ROUNDING | Rate equals the workbook; +0.5 h is punch time vs typed hours (R-ROUNDING) — see day breakdown. Day breakdown (system − typed): 7 day(s) within ±0.25 h (net +1.7500); 12 Jul +0.5000, 13 Jul +0.7500, 14 Jul +1.2500, 17 Jul +0.5000, 18 Jul +0.5000, 19 Jul +0.5000, 29 Jul +0.7500. |
| E25 | annual_leave_pay | 63.6912 | 0.0000 |  | -63.6912 | product | F-05 | Approved leave carries a 0.00 % tier snapshot from the empty A-7 setup (our input error); P-5 offers no cancel/reverse of an approved request, so the corrected tiers could not be applied. |
| E25 | gross | 830.3162 | 768.9669 |  | -61.3493 | derived |  | Sum of the component differences above. |
| E25 | net | 425.3204 | 363.9711 |  | -61.3493 | derived |  | Sum of the component differences above. |
| E27 | ss_employee | 59.6250 | 0.0000 |  | -59.6250 | owner_ruling | PD-673, R-SOCIAL-SECURITY | Ruled divergence: the workbook deducts SS on typed zeros (COUNT includes zeros → net −59.625); the written rule (BR-9a, PD-673 qualifying days) deducts nothing with zero attendance. System follows the rule. |
| E27 | total_deductions | 59.6250 | 0.0000 |  | -59.6250 | derived |  | Sum of the component differences above. |
| E27 | net | -59.6250 | 0.0000 |  | 59.6250 | derived |  | Sum of the component differences above. |
| E37 | basic_pay | 872.5000 | 2141.5911 |  | 1269.0911 | input | F-10 | July 1 still priced at the monthly salary mistakenly entered as a daily rate; E-3 accepts the corrected rate only from July 2. Residue = July-1 hours × (wrong − corrected hourly rate). Day breakdown (system − typed): 20 day(s) within ±0.25 h (net +5.0000); no larger day differences. |
| E37 | gross | 872.5000 | 2141.5911 |  | 1269.0911 | derived |  | Sum of the component differences above. |
| E37 | net | 807.0625 | 2076.1536 |  | 1269.0911 | derived |  | Sum of the component differences above. |
| E39 | basic_pay | 806.2353 | 803.7921 | 806.2352 | -2.4432 | owner_ruling | R-ROUNDING | Rate equals the workbook; −0.5 h is punch time vs typed hours (R-ROUNDING) — see day breakdown. Day breakdown (system − typed): 2 day(s) within ±0.25 h (net +0.5000); 01 Jul -1.0000, 03 Jul +0.7500, 15 Jul +1.0000, 16 Jul -0.5000, 17 Jul +0.5000, 18 Jul +0.5000, 26 Jul +0.5000, 28 Jul +0.5000. |
| E39 | sick_leave_pay | 99.6800 | 0.0000 |  | -99.6800 | product | F-05 | Approved leave carries a 0.00 % tier snapshot from the empty A-7 setup (our input error); P-5 offers no cancel/reverse of an approved request, so the corrected tiers could not be applied. |
| E39 | annual_leave_pay | 49.8400 | 0.0000 |  | -49.8400 | product | F-05 | Approved leave carries a 0.00 % tier snapshot from the empty A-7 setup (our input error); P-5 offers no cancel/reverse of an approved request, so the corrected tiers could not be applied. |
| E39 | gross | 955.7553 | 803.7921 |  | -151.9632 | derived |  | Sum of the component differences above. |
| E39 | net | 880.9953 | 729.0321 |  | -151.9632 | derived |  | Sum of the component differences above. |
| E40 | basic_pay | 1131.0000 | 0.0000 |  | -1131.0000 | product | F-02 | C22 (MM, no fingerprint): manual attendance could not be entered because the approved sheets cannot be returned (F-02); 0 h for the month. Day breakdown (system − typed): 0 day(s) within ±0.25 h (net +0); 01 Jul -8.0000, 02 Jul -8.0000, 03 Jul -8.0000, 04 Jul -8.0000, 05 Jul -8.0000, 06 Jul -8.0000, 07 Jul -8.0000, 08 Jul -8.0000, 09 Jul -8.0000, 10 Jul -8.0000, 11 Jul -8.0000, 12 Jul -8.0000, 13 Jul -8.0000, 14 Jul -8.0000, 15 Jul -8.0000, 16 Jul -8.0000, 17 Jul -8.0000, 18 Jul -8.0000, 19 Jul -8.0000, 20 Jul -8.0000, 21 Jul -8.0000, 22 Jul -8.0000, 23 Jul -8.0000, 24 Jul -8.0000, 25 Jul -8.0000, 26 Jul -8.0000, 27 Jul -8.0000, 28 Jul -8.0000, 29 Jul -8.0000, 30 Jul -8.0000, 31 Jul -8.0000. |
| E40 | advance_repayment_total | 400.0000 | 0.0000 |  | -400.0000 | product | F-01 | C15 older-advance recovery: the E-9 opening-balance batch failed to post (HTTP 500 twice), so no plan exists to recover from. |
| E40 | ss_employee | 84.8250 | 0.0000 |  | -84.8250 | product | F-02 | Consequence of E40's 0 attendance (no qualifying days, BR-9a/PD-673) — follows F-02. |
| E40 | gross | 1616.0000 | 484.9999 |  | -1131.0001 | derived |  | Sum of the component differences above. |
| E40 | total_deductions | 484.8250 | 0.0000 |  | -484.8250 | derived |  | Sum of the component differences above. |
| E40 | net | 1131.1750 | 484.9999 |  | -646.1751 | derived |  | Sum of the component differences above. |

Matching lines: 99 (listed in comparison.json).

July 1 sibling-contract basic (F-10 residue source): E12 1137.0000, E37 1308.7500
