# QP-1 independent oracle

This is the Lane B comparison target. It is derived from the pseudonymized source-event JSON, written rules, actual A-9/A-10 UI values, and the guarded calendar read. It does not import or call product calculation code.

## Configured rule values and calculation method

- Rounding: enabled, per day, nearest quarter-hour, half-up. Grace: 15 minutes and adds no payable time. Duplicate/noise windows: 3/5 minutes. Pairing/max-span: 20 hours. Discretion ceiling: 1.0 hour.
- OT authorization is required at a zero-hour threshold; authorized premium ×1.25. Rest and recognized public-holiday multipliers are ×1.50. Midnight split is at local midnight and `bucket_source=overtime_first`.
- A-19's six active close blockers are unauthorized OT, negative rest gap, negative net, missing tax bands, roster beyond nominal day, and incomplete month classification. It shows punch anomalies and `midnight_ph_choice` as non-blocking. Phase-4 spec §2.3 says an undecided midnight choice blocks close; preserve this config/spec conflict for the owner.
- R-7 visible required hours used for the shift-rate denominator: June A1/A2 168, B4 174; July A1/A2 168, B4 204. June B4's generated pattern initially shows 186 hours, while R-7's holiday-aware readback is 174; use the visible R-7 value. July B4 reads 204. See data/QA08-roster-setup.json.
- The seeded calendar contains May 1, May 25, May 27–30, June 17, and August 26. Only June 17 is confirmed in the adjacent-month range; it is recognized for CL-02/JPMC with `as_holiday`, already present before QA05. August 26 is not confirmed. No July holiday exists. The customer's recognition policy remains an open question.
- Source roster data gives daily hours but no clock windows, so noise-pair roster assistance is not inferred. Rest/out-of-roster device hours are withheld until the supervisor positively accepts that record.
- E-2 shows SS enrollment true and registered wage equal to the source monthly rate for each payroll-backed alias. Expected employee share is 7.5% of registered wage (BR-9a–BR-9d); the shift-worker basis remains inferred under DD-7. No source advances or other deductions are copied. Tax brackets are absent (DD-5), so rule-based net is before unverified tax.
- Rules used: requirements §4.4 BR-1/2/3/5/5a/16, FR-ATT-14; §4.6 BR-9a–9d, BR-13; PRD §§5.3.3, 5.3.8, 5.4.3, 5.5.6; phase-3 spec §§2.5–2.14; phase-4 classification spec §2.3; phase-5 payroll spec §§2.3–2.9; M4 attendance RULES §§C/D/F/G; M5 classification RULES §§A/C; DECISIONS PD-20/PD-342/PD-349/DD-7/DD-17.

## T-8 boundary

QP1-E01 2026-07-08: raw 12.5667 h rounds down to 12.5000 h. Lane B may set discretion to 13.5000 h with reason and effective date 2026-07-08; this is +1.0 h from raw device and is within the 1.0 h ceiling. A +1.25 h attempt should return 422 and leave values unchanged. Rule: requirements §4.4 BR-16; phase-3 spec §2.8; M4-R-F5/F7.

## T-1 and T-6 input cases

- **T-1 manual entry:** QP1-E02 has no source event on rostered absence 2026-07-29. Enter 06:00–18:00 with RC-11. Expected after write: 12.0000 h, basic 12.0000, OT/rest/PH 0. A second same-contract/day create returns 409 `AttendanceRecordExists`; 2025-12-31 is before synthetic contract start 2026-01-01 and returns 422 `ContractNotEffective`. A closed period returns 409 `PeriodClosed`; Lane A leaves July open, so no closed-month fixture is created. Reclassification should appear immediately in the July input. Rule: phase-3 spec §§2.11–2.12; manual-attendance design MA-1/MA-2; phase-4 spec §§2.8–2.9.
- **T-6 pair repair:** QP1-E04 row 1684 IN 06:10 to row 1682 OUT 18:07 is 11.9500 exact, rounds to 12.0000, all basic against the 12-hour A1 day. RC-04 requires a note. Row 1682 also belongs to the discarded row 1683/1682 noise pair; if T-6 does not offer it, Lane B must record BLOCKED instead of making a new punch. Rule: phase-3 spec §§2.5–2.6/2.11; FR-ATT-14; manual-attendance design MA-2/MA-4.

## Permission boundaries

U-140 project_manager is the working exception actor: it has the attendance write/queue/OT permissions and CL-02 scope. U-121 site_supervisor is scoped to CEM, so it is not the Phosphate actor. U-104 payroll_accountant is the denied actor. For manual T-1, T-6 repair, T-8 adjustment, and a generic T-7 reject/defer, expect hidden write controls and 403 on a direct write; U-104 separately has `classification.midnight_ph.decide`, so do not use the midnight-choice endpoint as the T-7 denial probe. Role/scope/permission evidence: `AR00-acl-role-permissions-readonly-verification.txt` and the guarded actor/scope readback.

## A-17 and post-correction effects

QP1-E03 2026-07-25 is 06:10–00:20 (+1 day): 18.1667 exact → 18.2500 payable, 12.0000 basic + 6.2500 OT. With required authorization, an A-17 person-day grant with the synthetic QP1_OT_01 reason and an explicitly QA-only supporting file makes the 6.25 h ×1.25 premium JOD 64.6902. The punches' classification hours stay unchanged; only OT coverage/premium and the A-19 blocker change. E03 rest-day work on Jul 13, 14, 27, and 28 is 48.5000 h; positive acceptance changes it from withheld to rest-day hours ×1.50 (JOD 602.3959). Rules: BR-2/3/6a/8, phase-3 §§2.10/2.14, phase-4 §§2.2/2.4/2.9, phase-5 §§2.3–2.6.

## July per-day ledger

The JSON has every roster day for QP1-E01…E04 and E06, and import-only unknown-badge events for E05. `days_before_lane_b_actions` is the cleaned, auto-paired baseline; `days_after_planned_lane_b_actions` applies the stated T-1/T-6/T-8/T-2/T-7 actions. Exact source times and source row references are retained in JSON; public labels contain aliases only.

| Alias | Raw → kept | Collapsed dup rows | Noise rows | Orphan/unpaired/>20 h | July rule hours before | After planned actions | Customer source attendance |
|---|---:|---:|---:|---:|---:|---:|---:|
| QP1-E01 | 28 → 28 | none | none | 0/0/0 | 179.2500 | 180.2500 | 168.0000 |
| QP1-E02 | 35 → 35 | none | none | 1/0/0 | 204.2500 | 216.2500 | 191.5000 |
| QP1-E03 | 40 → 40 | none | none | 0/0/0 | 235.5000 | 235.5000 | 221.0000 |
| QP1-E04 | 37 → 33 | 1678, 1676 | 1683, 1682 | 0/1/0 | 170.0000 | 182.0000 | 181.0000 |
| QP1-E05 | 52 → 47 | 1476, 1471, 1464, 1456, 1447 | none | 1/12/0 | no payroll | no payroll | — |
| QP1-E06 | 58 → 39 | 409, 406, 403, 401, 399, 397, 392, 389, 385, 382, 380, 374, 370, 366, 364, 362, 359, 358, 353 | none | 0/7/0 | 185.2500 | 185.2500 | 184.0000 |

### Rule-based July payroll lines

Amounts below use the observed E-2 SS state and source registered wages, with 7.5% employee share. No source deductions or advances are recreated as UI entries. `net_before_unverified_tax_jod` excludes missing tax brackets. Compare source SALARY lines below; customer attendance is roster-capped and can include customer-specific OT/rest formulas.

| Alias | Stage | Basic | Authorized OT premium | Rest premium | PH work premium | Holiday allowance | Allowances | SS | Gross | Net before tax | Basic/OT/rest/PH hours |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| QP1-E01 | before Lane B actions | 763.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 57.2250 | 763.0000 | 705.77 | 168.0000/11.2500/0.0000/0.0000 |
| QP1-E01 | after planned actions | 763.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 57.2250 | 763.0000 | 705.77 | 168.0000/12.2500/0.0000/0.0000 |
| QP1-E02 | before Lane B actions | 946.8750 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 75.7500 | 946.8750 | 871.12 | 191.2500/13.0000/0.0000/0.0000 |
| QP1-E02 | after planned actions | 1006.2867 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 75.7500 | 1006.2867 | 930.53 | 203.2500/13.0000/0.0000/0.0000 |
| QP1-E03 | before Lane B actions | 1384.8897 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 104.3325 | 1384.8897 | 1280.55 | 167.2500/19.7500/0.0000/0.0000 |
| QP1-E03 | after planned actions | 1384.8897 | 64.6902 | 602.3959 | 0.0000 | 0.0000 | 0.0000 | 104.3325 | 2051.9758 | 1947.64 | 167.2500/19.7500/48.5000/0.0000 |
| QP1-E04 | before Lane B actions | 1103.5687 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 89.5650 | 1103.5687 | 1014.00 | 155.2500/14.7500/0.0000/0.0000 |
| QP1-E04 | after planned actions | 1188.8687 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 89.5650 | 1188.8687 | 1099.30 | 167.2500/14.7500/0.0000/0.0000 |
| QP1-E05 | before Lane B actions | — | — | — | — | — | — | — | — | — | no payroll twin |
| QP1-E05 | after planned actions | — | — | — | — | — | — | — | — | — | no payroll twin |
| QP1-E06 | before Lane B actions | 1035.6553 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 99.3450 | 1035.6553 | 936.31 | 159.5000/25.7500/0.0000/0.0000 |
| QP1-E06 | after planned actions | 1035.6553 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 99.3450 | 1035.6553 | 936.31 | 159.5000/25.7500/0.0000/0.0000 |

### Customer SALARY comparison

Run 01 documented the same source-vs-punch pattern: customer attendance is roster-capped, and the customer sheet may pay OT without authorization evidence; BR-3/BR-6a and the configured rule set determine this oracle. The source figures below are evidence, not replacement expectations. Rule-based July before/after amounts are in the preceding table and full detail in JSON.

| Alias | Source attendance h | Rule before → after h | Source basic/OT/rest h | Source gross / SS / net JOD | Difference to rule after | Note |
|---|---:|---:|---|---|---:|---|
| QP1-E01 | 168.0 | 179.2500 → 180.2500 | 168.0/0.0/0.0 | 763.0 / 57.225 / 705.775 | 0.0000 | Source records 168 roster hours; 14 real overnight pairs produce 179.25 h before T-8 and 180.25 after +1.0 h. |
| QP1-E02 | 191.5 | 204.2500 → 216.2500 | 191.5/0.0/0.0 | 948.1127 / 75.75 / 872.3627 | 58.1740 | Source records 191.5 h and an absence Jul 29; punch rule yields 204.25 h before T-1. The planned manual entry adds 12 h. |
| QP1-E03 | 221.0 | 235.5000 → 235.5000 | 167.0/6.0/48.0 | 1761.4457 / 104.3325 / 1657.1132 | 290.5301 | Source pays 6 OT h and 48 rest h; punch rule yields 19.75 OT / 48.5 rest. Authorization gates the 6.25 h premium; configured rest multiplier is ×1.50. |
| QP1-E04 | 181.0 | 170.0000 → 182.0000 | 168.0/13.0/0.0 | 1272.449 / 89.565 / 1182.884 | -83.5803 | Source records 181 h / 13 OT; kept-only is 170 h, planned repair makes 182 h / 14.75 OT. Rows 1682–1683 are noise in baseline. |
| QP1-E05 | — | no payroll → no payroll | — | — | — | No matching SALARY, attendance or roster row; no source rate or payroll lines. |
| QP1-E06 | 184.0 | 185.2500 → 185.2500 | 184.0/0.0/0.0 | 1194.7373 / 99.345 / 845.3923 | -159.0820 | Source records 184 h; punch rule yields 185.25 h. Source net includes a JOD 250 advance recovery, intentionally not recreated in QA setup. |

## Derived June cases

Every derived row changes only the date; clock, state, source row, synthetic badge, and device remain unchanged. Batch 2 contains the three calendar-holiday pairs plus the minimal >20-hour case. The holiday crossings each raise `midnight_ph_choice`; the >20-hour pair is deferred/escalated under T-7 and remains flagged. Expected classification is:

| Case | Alias / source rows | IN → OUT (times) | Raw → rounded h | Holiday segment | Basic / OT / rest / PH h | Queue/action |
|---|---|---|---:|---:|---:|---|
| QP1-D-MIDNIGHT-PH-WORKDAY-TO-PH | QP1-E02 / [1021, 1020] | 17:22 → 06:23 | 13.0167 → 13.0000 | 6.3833 h | 6.6167 / 0.0000 / 0.0000 / 6.3833 | `midnight_ph_choice`; accept `overtime_first` default |
| QP1-D-MIDNIGHT-PH-PH-TO-WORKDAY | QP1-E02 / [1019, 1018] | 17:37 → 06:23 | 12.7667 → 12.7500 | 6.3833 h | 6.3667 / 0.0000 / 0.0000 / 6.3833 | `midnight_ph_choice`; accept `overtime_first` default |
| QP1-D-MIDNIGHT-PH-REST | QP1-E01 / [799, 798] | 17:21 → 06:31 | 13.1667 → 13.2500 | 6.6500 h | 0.0000 / 0.0000 / 6.6000 / 6.6500 | `midnight_ph_choice`; accept `overtime_first` default |
| QP1-D-OVER20H-DATE-ONLY | QP1-E06 / [356, 354] | 05:44 → 18:18 | 36.5667 → 36.5000 | 0.0000 h | 12.0000 / 24.5000 / 0.0000 / 0.0000 | `over_20h_span`; defer, then escalate |

### June case-only payroll contributions after midnight choice

These represent only holiday-pair rows in Batch 2, not a complete June payroll; no other June punches or source June pay sheet were supplied. Monthly SS is shown as a full-June amount if the full payroll were computed; the partial batch has no asserted SS/net line.

| Alias | Basic h | OT h | Rest h | PH h | Basic JOD | OT premium JOD | Rest JOD | PH JOD | Allowances | Case gross JOD | Full-month SS if computed | Partial-June net |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| QP1-E02 | 12.9834 | 0.0000 | 0.0000 | 12.7666 | 75.3634 | 0.0000 | 0.0000 | 111.1574 | 0.0000 | 186.5208 | 75.7500 | not assertable |
| QP1-E01 | 0.0000 | 0.0000 | 6.6000 | 6.6500 | 0.0000 | 0.0000 | 44.9625 | 45.3031 | 0.0000 | 90.2656 | 57.2250 | not assertable |

## Unavailable cases and comparison notes

- Ambiguous employee attribution / ambiguous badge is not sourceable: no selected raw badge has multiple effective person mappings and no multiple contracts cover an event. Creating an artificial collision would exceed the one-variable derived-case rule.
- There is no July recognized calendar holiday. June 17 supplies three minimal date-only derived crossings: workday→holiday, holiday→workday, and holiday on a roster rest day.
- Known customer-versus-punch gaps remain visible in `customer_comparison`: the customer sheet uses its own daily totals and premiums; Lane B must compare both instead of treating the source payroll amount as the attendance oracle.
- The public files contain aliases and source workbook sheet/row references only. Names, badge crosswalk, and private profiling remain under `tajwal-qa-work/private-qp1/`.
