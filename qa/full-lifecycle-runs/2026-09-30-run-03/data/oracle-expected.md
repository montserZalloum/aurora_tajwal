# Independent oracle — Phosphate July 2026

**Primary baseline:** real source facts only; no July public holiday, no source OT authorization, no manual correction, no allowance/advance. The JSON also holds three explicitly derived variants. Computed from pseudonymized workbooks and written rules; no product implementation is imported.

| Alias | Pattern | Roster / required h | Device events | Kept → pairs | Unmatched | Worked exact / payable h | Basic h | Auth / unauth OT h | Rest h | PH h | Basic pay JOD | OT premium JOD | Rest pay JOD | SS emp. JOD | Net before tax JOD | Source gross / net JOD |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| QA-E01 | A2 | 168.0000 / 168.0000 | 28 | 28 → 14 | 0 | 178.7500 / 179.2500 | 168.0000 | 0.0000 / 11.2500 | 0.0000 | 0.0000 | 763.0000 | 0.0000 | 0.0000 | 57.2250 | 705.77 | 763.0000 / 705.7750 |
| QA-E02 | B4 | 204.0000 / 204.0000 | 37 | 37 → 18 | 1 | 204.2167 / 204.2500 | 191.2500 | 0.0000 / 13.0000 | 0.0000 | 0.0000 | 946.8750 | 0.0000 | 0.0000 | 75.7500 | 871.12 | 948.1127 / 872.3627 |
| QA-E03 | A1 | 168.0000 / 168.0000 | 40 | 40 → 20 | 0 | 235.2833 / 235.5000 | 167.2500 | 0.0000 / 19.7500 | 48.5000 | 0.0000 | 1384.8897 | 0.0000 | 501.9966 | 104.3325 | 1782.55 | 1761.4457 / 1657.1132 |
| QA-E04 | A1 | 168.0000 / 168.0000 | 37 | 33 → 17 | 0 | 181.7000 / 182.0000 | 167.2500 | 0.0000 / 14.7500 | 0.0000 | 0.0000 | 1188.8687 | 0.0000 | 0.0000 | 89.5650 | 1099.30 | 1272.4490 / 1182.8840 |

## Per-employee oracle and source totals

Hours use the written BR-1/PD-562/PD-428 precedence and date-specific roster. Money is JOD. Source totals are transcribed from the customer workbook and appear beside, but do not override, the independent oracle.

| Alias | Punch cleanup / pairing | Absence dates | Source attendance / shift / required h | Oracle basic / authorised OT / unauthorised OT / rest / PH h |
|---|---|---|---:|---:|
| QA-E01 | 28 raw; 28 kept; 14 pairs; 0 unmatched | none | 168.0000 / 168.0000 / 168.0000 | 168.0000 / 0.0000 / 11.2500 / 0.0000 / 0.0000 |
| QA-E02 | 37 raw; 37 kept; 18 pairs; 1 unmatched; orphan_out 2026-07-15 (source row 1024) | 2026-07-29 | 191.5000 / 191.5000 / 204.0000 | 191.2500 / 0.0000 / 13.0000 / 0.0000 / 0.0000 |
| QA-E03 | 40 raw; 40 kept; 20 pairs; 0 unmatched | none | 221.0000 / 167.0000 / 168.0000 | 167.2500 / 0.0000 / 19.7500 / 48.5000 / 0.0000 |
| QA-E04 | 37 raw; 33 kept; 17 pairs; 0 unmatched (includes PD-342 roster rescue source rows 1684→1682); collapsed source rows 1678, 1676; discarded short noise rows 1683, 1682 | none | 181.0000 / 168.0000 / 168.0000 | 167.2500 / 0.0000 / 14.7500 / 0.0000 / 0.0000 |

| Alias | Basic proration factor | Source OT 1.25 / Eid 1.5 h | Oracle basic / authorised OT / unauthorized OT premium / rest / PH pay | Oracle allowances / advances / other deductions | Oracle gross | SS employee / employer | Oracle net before tax | Source gross / SS employee / net | Source allowances / advances / other deductions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| QA-E01 | 1.0000 | 0.0000 / 0.0000 | 763.0000 / 0.0000 / 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.0000 / 0.0000 | 763.0000 | 57.2250 / 108.7275 | 705.77 | 763.0000 / 57.2250 / 705.7750 | 0.0000 / 0.0000 / 0.0000 |
| QA-E02 | 0.9375 | 0.0000 / 0.0000 | 946.8750 / 0.0000 / 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.0000 / 0.0000 | 946.8750 | 75.7500 / 143.9250 | 871.12 | 948.1127 / 75.7500 / 872.3627 | 0.0000 / 0.0000 / 0.0000 |
| QA-E03 | 0.9955 | 6.0000 / 48.0000 | 1384.8897 / 0.0000 / 0.0000 / 501.9966 / 0.0000 | 0.0000 / 0.0000 / 0.0000 | 1886.8863 | 104.3325 / 198.2317 | 1782.55 | 1761.4457 / 104.3325 / 1657.1132 | 0.0000 / 0.0000 / 0.0000 |
| QA-E04 | 0.9955 | 13.0000 / 0.0000 | 1188.8687 / 0.0000 / 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.0000 / 0.0000 | 1188.8687 | 89.5650 / 170.1735 | 1099.30 | 1272.4490 / 89.5650 / 1182.8840 | 0.0000 / 0.0000 / 0.0000 |

## Three-way source / oracle / later UI comparison

Each row shows customer source lines, the independent written-rule oracle, and the observed UI slot reserved for the later payroll stage. Difference is oracle − source. Lane B stops at AC-1, so observed UI payroll is pending and no payroll PASS is implied. Differences are evidence for comparison, not forced into agreement.

| Alias | Customer source lines (JOD) | Independent written-rule oracle lines (JOD) | Oracle − source gross / net (JOD) | Line-by-line explanation | Observed UI |
|---|---|---|---:|---|---|
| QA-E01 | Basic 763.0000; OT 1.25 0.0000; Eid 1.5 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 57.2250; gross 763.0000; net 705.7750 | Basic 763.0000; authorised OT 0.0000; unauthorised OT premium 0.0000; rest 0.0000; PH 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 57.2250; gross 763.0000; net 705.77 | 0.0000 / -0.0050 | Source and oracle gross components agree. Net differs by JOD 0.005 because the oracle truncates the final pre-tax net to 2 dp while the source retains 3 dp. | PENDING — AC-1 stops before payroll; no UI payroll result is claimed in Lane B. |
| QA-E02 | Basic 948.1127; OT 1.25 0.0000; Eid 1.5 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 75.7500; gross 948.1127; net 872.3627 | Basic 946.8750; authorised OT 0.0000; unauthorised OT premium 0.0000; rest 0.0000; PH 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 75.7500; gross 946.8750; net 871.12 | -1.2377 / -1.2427 | Source basic pay uses 191.50 daily-source attendance hours; the written-rule oracle uses 191.25 basic hours after exact pairing and per-day quarter-hour rounding. Both show zero OT premium; SS is equal. | PENDING — AC-1 stops before payroll; no UI payroll result is claimed in Lane B. |
| QA-E03 | Basic 1382.8196; OT 1.25 42.0696; Eid 1.5 336.5565; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 104.3325; gross 1761.4457; net 1657.1132 | Basic 1384.8897; authorised OT 0.0000; unauthorised OT premium 0.0000; rest 501.9966; PH 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 104.3325; gross 1886.8863; net 1782.55 | 125.4406 / 125.4368 | Source basic pay uses 167 shift hours; oracle basic is 167.25 h (+JOD 2.0701). Source adds JOD 42.0696 for 6 h at OT 1.25 without an A-17 authorization, so oracle unauthorized-OT premium is zero (−JOD 42.0696). Source labels 48 h Eid 1.5 and pays JOD 336.5565; those dates are roster-rest dates, not July holidays. Oracle classifies 48.50 h as rest work at 1.25 and pays JOD 501.9967 (+JOD 165.4402 vs source Eid line). Net gross change: +JOD 125.4407; SS is equal; displayed net change is +JOD 125.4368 after final truncation. | PENDING — AC-1 stops before payroll; no UI payroll result is claimed in Lane B. |
| QA-E04 | Basic 1194.2000; OT 1.25 78.2490; Eid 1.5 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 89.5650; gross 1272.4490; net 1182.8840 | Basic 1188.8687; authorised OT 0.0000; unauthorised OT premium 0.0000; rest 0.0000; PH 0.0000; allowances 0.0000; advances 0.0000; other deductions 0.0000; employee SS 89.5650; gross 1188.8687; net 1099.30 | -83.5803 / -83.5840 | PD-342 roster-aware rescue uses kept source row 1684 at 06:10 through discarded-noise OUT row 1682 at 18:07 (11.95 exact / 12.00 payable h), matching the source daily total of 12 h; the noise verdict remains recorded. Oracle basic is 167.25 h (JOD 1,188.8687), 0.75 h below the 168 required/source full basic (−JOD 5.3313). Source also pays JOD 78.2490 for 13 h OT 1.25 without A-17 authorization; oracle leaves 14.75 h visible but pays no unauthorized premium (−JOD 78.2490). Together oracle − source is −JOD 83.5803 gross / −JOD 83.5840 displayed pre-tax net; employee SS is equal. The derived Jul 10 PH adds JOD 137.7923; corrected combined oracle and frozen P-4 gross both equal JOD 1,326.2509, while pre-tax net differs by JOD 0.0059 because oracle truncates to 2 dp. | PENDING — AC-1 stops before payroll; no UI payroll result is claimed in Lane B. |

## Rules and limits

- Exact device seconds are preserved; the default rounding policy is symmetric nearest quarter per day. A record is classified against the exact date-specific roster slice. July has no public holiday in the selected source calendar.
- Uncovered overtime remains classified but receives no 1.25 premium and blocks close. The derived A-17 variant authorizes only QA-E03 on July 25; other OT remains unauthorized.
- Rest-day hours for Shifts are priced at 1.25 (PD-428); authorized OT at 1.25; PH work at 1.5. Premium denominator equals the Shifts basic denominator (BR-3). Shifts receive no monthly rest entitlement or unworked-PH allowance.
- SS uses 7.5% employee / 14.25% employer, cap JOD 3,733, conditional on DD-7 treating Shifts as monthly salaried. Advances, source allowances, and other source deductions are zero for this cohort.
- Net after tax is not computed because DD-5 is unresolved. The reported net is gross less employee SS and sourced advances/other deductions before income tax, truncated to 2 dp.
- Source totals are shown alongside the oracle, not used to override it. Source-vs-oracle differences are expected in E03's 48-hour “Eid 1.5” label, source premium denominator 248, and exact-punch vs payroll daily-hour measurements.

## Derived variants

| Variant | One changed input | Why it is derived |
|---|---|---|
| Synthetic PH — 2026-07-10 | Mark one real-work date as a QA-only public holiday; punches stay unchanged. | No selected source employee has a real July PH; QA-E01 provides real overnight intervals crossing into and out of the date boundary. |
| OT authorization — QA-E03, 2026-07-25 | Add an A-17 document/reason over real overtime. | The customer files contain overtime but no authorization document. |
| Correction — QA-E02, 2026-07-04 | Set payable hours to the source daily-work value when the measured delta is exactly 0.25 h. | The workbook supplies a daily total, not a signed correction record. |

| Alias | PH variant hours / pay at 1.5 JOD | A-17 variant authorised OT h / pay JOD |
|---|---:|---:|
| QA-E01 | 12.8667 / 94.3967 | 0.0000 / 0.0000 |
| QA-E02 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| QA-E03 | 12.0000 / 160.5115 | 6.2500 / 64.6902 |
| QA-E04 | 12.0000 / 137.7923 | 0.0000 / 0.0000 |

Correction variant for QA-E02 on 2026-07-04: 11.2500 → 11.5000 h (+0.2500 h); month payable total 204.5000 h; basic 191.5000 h; net before tax 872.36 JOD.

Full per-day buckets, every source row pointer, pairing, cleaning action, money line, source-total fields, and each derived variant are in this folder’s `oracle-expected.json`.

## Combined expected payroll for the observed derived case set

The table below applies the synthetic Jul 10 PH, QA-E03 Jul 25 A-17 authorization, and QA-E02 Jul 4 +0.25 h T-1 correction together. This is the expected C1 comparison basis; the primary baseline and each one-variable variant remain separate above/in JSON.

| Alias | Roster / required h | Worked exact / payable h | Basic / auth OT / unauth OT / rest / PH h | Basic pay / auth OT / rest / PH JOD | Gross / SS employee / net before tax JOD |
|---|---:|---:|---:|---:|---:|
| QA-E01 | 168.0000 / 156.0000 | 178.7500 / 179.2500 | 157.1333 / 0.0000 / 9.2500 / 0.0000 / 12.8667 | 768.5431 / 0.0000 / 0.0000 / 94.3967 | 862.9398 / 57.2250 / 805.71 |
| QA-E02 | 204.0000 / 204.0000 | 204.4667 / 204.5000 | 191.5000 / 0.0000 / 13.0000 / 0.0000 / 0.0000 | 948.1127 / 0.0000 / 0.0000 / 0.0000 | 948.1127 / 75.7500 / 872.36 |
| QA-E03 | 168.0000 / 156.0000 | 235.2833 / 235.5000 | 155.2500 / 6.2500 / 13.5000 / 48.5000 / 12.0000 | 1384.4120 / 69.6664 / 540.6117 / 160.5115 | 2155.2016 / 104.3325 / 2050.86 |
| QA-E04 | 168.0000 / 156.0000 | 181.7000 / 182.0000 | 155.2500 / 0.0000 / 14.7500 / 0.0000 / 12.0000 | 1188.4586 / 0.0000 / 0.0000 / 137.7923 | 1326.2509 / 89.5650 / 1236.68 |

## Settled and unresolved business inputs

E2E-006 is settled by the owner ruling of 26 Sep 2026: the E-3 شفتات contract rate is the monthly salary. E-3 setup and the oracle both use each source monthly salary; basic hourly rate is monthly salary ÷ المطلوب. DD-5 (tax brackets/exemptions) and DD-7 (Shifts SS treatment) remain unresolved; net stays before tax and SS remains explicitly conditional on the monthly-salaried inference.
