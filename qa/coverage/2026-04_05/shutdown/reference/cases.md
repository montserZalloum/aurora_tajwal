# Shutdown case map

K-070–K-073 are proposed after K-069; K-101–K-106 remain N-E synthetic. Workbook-only quirks are N-E workbook-only.

| Case | Situation | Result | Aliases | Source |
|---|---|---|---|---|
| K-070 proposed | One free-date cycle crosses months; one P-2 run makes two halves and P-12 settles once | New | S001, S002, S003, S004, S005, S009, S011, S012, S013, S014, S015, S017, S022, S041, S044, S046, S047, S056, S060, S061, S064, S078, S081, S085, S113, S164, S222, S260, S263, S318, S325, S371, S408, S446 | PD-399/410; BR-19; FR-PAY-16 |
| K-071 proposed | flat_cycle / BR-20 12 h day; all hours including OT paid at daily rate/12, no premiums | New | S009, S013, S017, S041, S044, S046, S056, S113, S164, S237, S325, S371, S408, S446 | BR-20/21; PD-437 |
| K-072 proposed | Hand-written paid day rate overrides different DATA lookup | New | S005, S027, S090, S408 | All (Salary)!D vs DATA!D; corpus RULE 1 |
| K-073 proposed | Voucher/aggregate evidence vs per-person AR and cycle recovery | New | S002, S004, S005, S009, S011, S012, S013, S014, S015, S017, S022, S041, S044, S046, S047, S056, S060, S061, S078, S081, S085, S090, S164, S222, S237, S260, S263, S318, S325, S446 | AR; both advance sheets; G-49; PD-735/742 |
| N-E / K-047 variant | Six twin pairs are one-person dated rate changes inside the cycle, with no overlapping same-date work; S263 is 17→17. This is not K-007 concurrent contracts. | N-E workbook effective-day conflicts; written-rule inputs follow memo/TWIN-ROW | S014, S027, S085, S164, S260, S263 | lesson 21; SI-513/540/541; K-047 rate basis |
| N-E (FR-PAY-5/17, BR-18) | Three people have «على راتبه» route input; target monthly payroll/payee is absent. | Input present; destination not evidenced | S113, S273, S292 | All (Salary)!BA; OR-SHUT-BRIDGE |
| K-006 | Overtime classification above nominal day; flat premium ×1 | Existing | S009, S013, S017, S041, S044, S046, S056, S113, S164, S237, S325, S371, S408, S446 | BR-20/21; PD-437 |
| K-009/K-033 | Short stints and zero-day shortfalls within roster spans | Existing | S027, S090, S113, S273, S292 | BR-20; FR-ATT-6; no source absence reason |
| K-014 | Cycle advance and one-time AR recovery | Existing | S002, S004, S005, S009, S011, S012, S013, S014, S015, S017, S022, S041, S044, S046, S047, S056, S060, S061, S078, S081, S085, S090, S164, S222, S237, S260, S263, S318, S325, S446 | All (Salary)!AR; ADV-AR; G-49 |
| K-016 | Manual AS as P-7 deduction | Existing | S002, S056, S064, S085, S260, S318 | AS; BR-16; PD-430; OR-SHUT-AS |
| K-017/K-039 | Statutory SS 16-day position with no enrollment input | Existing | S011, S041, S078, S164 | BR-9a/9b; AQ blank; OR-SHUT-SS |
| K-018 | Cash payout channel | Existing | S001, S009, S012, S164, S446 | FR-PAY-5/17; BA |
| K-032/K-033 | Contract start/boundary cases under START convention | Existing | S001, S002, S003, S004, S005, S007, S009, S012, S013, S014, S015, S017, S022, S027, S041, S044, S046, S047, S056, S060, S061, S064, S078, S081, S085, S090, S113, S179, S222, S237, S260, S263, S273, S292, S318, S325, S371, S408, S446 | All (Salary) vs المباشرات!G; SI-517; lessons 7/24 |
| K-035 | Job title normalization | Existing | S001, S002, S003, S004, S005, S007, S009, S011, S012, S013, S014, S015 | All (Salary)!C; lesson 6 |
| K-047 | Daily wage at personal hourly rate, every hour ×1; twin pairs are a dated-rate variant, not concurrent K-007 rows | Existing | S001, S002, S003, S004, S005, S007, S009, S011, S012, S013, S014, S015; twin aliases: S014, S027, S085, S164, S260, S263 | PRD §5.5.1; BR-20; lesson 21 |
| K-101–K-106 | Synthetic device/punch behavior | N-E synthetic | generated punches | No client device export |
| K-105 | Synthetic clock span over 20 hours | N-E synthetic | S237, S325 | CLOCKS-DAY only; S325 >24 h remains FR-ATT-9 hold |
| K-201 | PH work | N-E | none | PD-136 excludes 1 May payroll PH |
| K-202 | Site allowance | N-E | all | No allowance sheet; AO blank |
| N-E workbook-only | DATA AO/AZ price layers, hidden rows, formulas, dead mirror, ghosts | N-E workbook-only | source rows | Workbook transformations are not product behavior |
