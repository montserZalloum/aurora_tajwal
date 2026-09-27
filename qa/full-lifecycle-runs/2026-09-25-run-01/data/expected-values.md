# Independent expected values — July 2026

Oracle basis: written rules only (see `rules` in the JSON). The script reads the original source rows by `file / sheet / row` through the private alias map; it does not import product or contract calculation code.

Rule references used throughout: requirements §4.4 BR-1/4/5/5a and FR-ATT-14; requirements §4.6 BR-2/3/6/6a/8/9/11/12/13; PRD §4.3 and §5.4/§5.5; phase-5 payroll spec §§2.3, 2.5–2.9; DECISIONS PD-20 and PD-545; M4 attendance RULES §D/§F; M5 classification RULES §§A/C/D. Income tax is UNVERIFIED under requirements FR-PAY-4 and PRD/DECISIONS DD-5.

Method notes: raw punches are kept unchanged in the import. The independent baseline applies M4-R-C2/C3 before pairing: later same-state repeats within 3 minutes collapse; adjacent Check In→Check Out pairs within 5 minutes are discarded, with overlaps charged to discarded_noise. Source sections are sorted by timestamp before M4-R-D1 oldest-plausible pairing. At each Check Out, the oldest pending Check In within 0–20 hours closes; if none is within the pairing window, the oldest pending Check In closes. Paired duration is credited to the entry date under BR-5. The paired seconds are summed per entry date, rounded to a quarter-hour using nearest/symmetric half-up, then classified under BR-1. M4-R-D6/PD-342 may reconsider discarded noise when an unambiguous roster clock window exists; the source contains roster hours but no clock windows, so such an override is UNVERIFIED and not applied. The seed calendar has no July 2026 holiday; calendar ownership/list remains unconfirmed. Open OT authorization is required and no authorisation evidence is in this cohort, so unauthorised OT has a zero-amount premium line. Line amounts are truncated to 4 decimals (PD-20). Net below is gross less SS and entered deductions, truncated to 2 dp (BR-13), before any income-tax line because DD-5 is unresolved.

UNVERIFIED across all aliases: source contract/hire dates are absent, so the first-month <16-days SS rule cannot be resolved for the source workers; shift clock starts are absent (lateness not computable); SS registered wage is not separately stated (salary is used as a disclosed proxy); actual customer holiday ownership is unconfirmed; DD-5 income-tax brackets/exemptions are absent, so net is before tax. Open decisions: DD-3 qualifying-day value; DD-4 allowance in OT base; DD-5 income tax; DD-6 end-of-service (not exercised); DD-7 SS classification for shifts; DD-8 billing recognition (not exercised); DD-9 rate change (no July rate change shown); DD-10 holiday-calendar ownership; DD-14 allowance proration (no selected allowance); DD-15 leave treatment (not exercised); DD-16 rounding stage/granularity; DD-17 midnight/PH bucket source (no selected PH interval). DD-5 can change net; DD-7 can change SS for `شفتات`; DD-16 changes payable rounding if its shipped per-day default changes. The daily `الدوام` values are quarter-hour-compatible.

## QA-E01

Source refs: transaction `Transaction_July_2026.xlsx` / `20260804` rows 774–805; SALARY row 57; الدوام row 32; Roster row 5. No employee identity appears here.

Pay type: **شفتات (shifts)**; salary rate = **763.00 JOD**. Roster rule: BR-4 sums the July pattern slice excluding PH; BR-6a defines PH-inclusive `roster_hours`. No PH date is present in the QA seed for July.

| Roster measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Rostered days | 14 | — | — | Roster row; source pattern hours > 0 |
| المطلوب (hours) | 168.0000 | 168.0000 | 0.0000 | BR-4, July pattern sum excluding PH; source SALARY required-hours cell |
| roster_hours (hours) | 168.0000 | 168.0000* | 0.0000 | BR-6a; source SALARY stores المطلوب here; because there is no July PH the totals coincide. |
| Rest days | 17 dates | — | — | Roster hours = 0 |

| Date | Roster h | Customer الدوام h | Raw paired h | Rounded actual A | A − customer | Basic | OT | Rest | Holiday | Pairs / midnight | PD-545 status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| 2026-07-01 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-02 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-03 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-04 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-05 | 12.0000 | 12.0000 | 12.7167 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-06 | 12.0000 | 12.0000 | 12.6333 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-07 | 12.0000 | 12.0000 | 13.1667 | 13.2500 | 1.2500 | 12.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-08 | 12.0000 | 12.0000 | 12.5667 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-09 | 12.0000 | 12.0000 | 12.9667 | 13.0000 | 1.0000 | 12.0000 | 1.0000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-10 | 12.0000 | 12.0000 | 12.8833 | 13.0000 | 1.0000 | 12.0000 | 1.0000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-11 | 12.0000 | 12.0000 | 12.4833 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-12 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-13 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-14 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-15 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-16 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-17 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-18 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-19 | 12.0000 | 12.0000 | 12.3667 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-20 | 12.0000 | 12.0000 | 12.8000 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-21 | 12.0000 | 12.0000 | 13.2500 | 13.2500 | 1.2500 | 12.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-22 | 12.0000 | 12.0000 | 12.6500 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-23 | 12.0000 | 12.0000 | 13.1500 | 13.2500 | 1.2500 | 12.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-24 | 12.0000 | 12.0000 | 12.4000 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-25 | 12.0000 | 12.0000 | 12.7167 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-26 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-27 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-28 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-29 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-30 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-31 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |

**Daily ledger reasoning:** each `Roster h` comes from the alias’s Roster row and each customer-hours value from the same date column in الدوام. The independent M4 baseline applies the cleaning actions listed below, then rounds kept paired time under FR-ATT-14; BR-5 assigns crossings to entry dates; BR-1 applies `basic=min(A,R)`, `OT=max(A−R,0)`, `rest=A` where R=0, and holiday=A only if R is a PH date. The PH buckets remain zero because July has no seed holiday. Per-day customer differences isolate attendance pairing/rounding from payroll pricing.

| Month attendance measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Worked days | 14 | — | — | Count entry dates with rounded A > 0; BR-5/PD-545 |
| Absences | 0 (none) | — | — | PD-545; seed `incomplete_day=pending`; unresolved event rows remain pending where no payable hours exist |
| Lateness count | UNVERIFIED | UNVERIFIED | UNVERIFIED | No roster clock-start times in source, so no lateness threshold comparison |
| Rounded actual | 179.2500 h | 168.0000 h | 11.2500 h | FR-ATT-14 vs customer daily attendance sheet |
| Basic | 168.0000 h | 168.0000 h | 0.0000 h | BR-1 |
| OT (unauthorised / authorised) | 11.2500 / 0.0000 h | 0.0000 h at OT 1.25 | — | `ot_authorization=required`; no authorization evidence supplied; only authorised OT earns premium |
| Rest-day work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1 |
| Holiday work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1/BR-5a; no July holiday rows |
| Midnight-crossing intervals | 14 | — | — | BR-5 entry-day attribution; no interval touches a July holiday, so BR-5a split is not triggered |
| Raw punches → kept | 28 → 28 | — | — | M4-R-C2/C3 baseline; source import rows remain unchanged |
| Collapsed duplicate source rows | none | — | — | M4-R-C2; later same-state event within 3 minutes |
| Discarded noise source rows | none | — | — | M4-R-C3; adjacent IN→OUT within 5 minutes; overlaps charged here |
| Roster-assisted reconsideration | UNVERIFIED | — | — | M4-R-D6 / PD-342 needs an unambiguous roster clock window; source clock windows are absent |
| Punch anomaly | No unmatched IN/OUT | Source rows in transaction section | — | Paired interval counts match by state; unusual calendar-day edges are due to midnight crossings |

| Pay line | Rules-oracle exact JOD | Line JOD (4 dp) | Customer sheet JOD | Difference | Rule / reasoning |
|---|---:|---:|---:|---:|---|
| Basic | 763.0000000000000000000000001 | 763.0000 | 763.0000 | 0.0000 | Shifts: basic hours × salary ÷ المطلوب; BR-3’s basic denominator. |
| Rest entitlement | 0 | 0.0000 | — | — | BR-6a is monthly-only; shifts receives zero. |
| Holiday allowance | 0 | 0.0000 | 0.0000 | 0.0000 | BR-8 is monthly-only; July seed PH count is zero. |
| Authorised OT premium | 0E-29 | 0.0000 | 0.0000 | 0.0000 | BR-2 ×1.25, but no authorised OT evidence; zero paid premium. |
| Unauthorised OT informational line | 0 | 0.0000 | — | — | Phase-5 spec §2.3: zero amount; open queue/block-close. |
| Rest-day premium | 0E-33 | 0.0000 | 0.0000 | 0.0000 | Shifts rest multiplier 1.25 × salary ÷ المطلوب; BR-3 deliberately differs from the source premium denominator. |
| Holiday-work premium | 0E-33 | 0.0000 | — | — | No July PH work; BR-2 not exercised. |
| Allowances | 0 | 0.0000 | 0.0000 | 0.0000 | No selected source allowance; DD-14 proration is not exercised. |
| **Gross** | — | **763.0000** | **763.0000** | **0.0000** | Sum of 4-dp earnings lines. |
| SS employee share | 763.00 × 7.5% | **57.2250** | **57.2250** | **0.0000** | BR-9; salary proxy for missing registered wage; DD-7 remains an inference for شفتات. |
| Advances / other deductions | 0.0000 / 0.0000 | **0.0000 / 0.0000** | **0.0000 / 0.0000** | 0.0000 | None entered; there are no selected source deductions to represent in the UI. |
| Income tax | UNVERIFIED; amount not computed | — | Not separately reported; implied residual 0.0000 | UNVERIFIED | DD-5 brackets/exemptions are absent; customer-sheet arithmetic does not confirm the required treatment. |
| **Net before unverified income tax** | — | **705.77** | **705.7750** (bank display 705.7700) | **-0.0050** | Gross less SS and entered deductions, truncated to 2 dp (BR-13); this is not tax-complete while DD-5 is open. |
| Pay using customer daily hours | — | gross 763.0000; net 705.77 | customer sheet gross/net 763.0000/705.7750 | — | Second function: observed-hours path, sourced per day from الدوام, then classified/priced by the same written rules. |

**Known intentional source differences:** the oracle uses the BR-3 premium denominator `salary ÷ المطلوب` and the authorization gate; source OT/rest amounts use the legacy premium divisor and pay the sheet OT without authorization documents. Team BR-6a rest entitlement treatment also deliberately differs from the customer workbook’s treatment, but this cohort contains shifts-paid records only, so monthly rest entitlement is not exercised. The seeded holiday calendar is unconfirmed, though it has no July 2026 holiday.

### Conditional variants (baseline above is unchanged)

Variants below are independent rule scenarios. Each precondition is explicit; they are not substituted into the baseline ledger.

| Variant | Actual h | Basic h | OT h | Payable rest h | Holiday h | المطلوب h | Gross JOD | SS JOD | Net JOD | Precondition / status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| OT gate on | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 57.2250 | 705.77 | CONDITIONAL: Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. |
| OT gate off | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 826.8671 | 57.2250 | 769.64 | CONDITIONAL: Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. |
| Rest premium per spec ×1.25 | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 57.2250 | 705.77 | CONDITIONAL: Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. |
| Rest premium resolved system ×1.50 | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 57.2250 | 705.77 | CONFIGURATION_CONDITIONAL: Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. |
| SS enrolled; registered wage missing (UI observed) | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 0.0000 | 763.00 | UI_OBSERVED_CONDITION: E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. |
| SS not enrolled (conditional) | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 0.0000 | 763.00 | CONDITIONAL: Conditional comparison: if ss_enrolled=false, the BR-9 employee share is 0. |
| SS enrolled; source-rate basis proxy | 179.2500 | 168.0000 | 11.2500 | 0.0000 | 0.0000 | 168.0000 | 763.0000 | 57.2250 | 705.77 | CONDITIONAL_UNVERIFIED_BASE: Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. |
UI SS fields: `{"national_id": "null for QA fixture; no SS number or registered-wage source value was supplied.", "ss_enrolled": "E-2 checkbox is editable; U-133 set true for all four canonical aliases; persisted after reload.", "ss_enrolled_from": "not displayed or requested by E-2.", "ss_registered_wage": "read-only display; database value remains NULL for all four; no edit path."}`. The SALARY deduction is source evidence of enrolment, but the registered-wage amount remains unavailable; E-2 has no editable wage/date control. The current UI-observed state is enrolled=true with missing registered wage, which produced SS=0 in the payroll assessment; the source-rate proxy remains UNVERIFIED.

## QA-E02

Source refs: transaction `Transaction_July_2026.xlsx` / `20260804` rows 1002–1042; SALARY row 50; الدوام row 25; Roster row 11. No employee identity appears here.

Pay type: **شفتات (shifts)**; salary rate = **1010.00 JOD**. Roster rule: BR-4 sums the July pattern slice excluding PH; BR-6a defines PH-inclusive `roster_hours`. No PH date is present in the QA seed for July.

| Roster measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Rostered days | 18 | — | — | Roster row; source pattern hours > 0 |
| المطلوب (hours) | 204.0000 | 204.0000 | 0.0000 | BR-4, July pattern sum excluding PH; source SALARY required-hours cell |
| roster_hours (hours) | 204.0000 | 204.0000* | 0.0000 | BR-6a; source SALARY stores المطلوب here; because there is no July PH the totals coincide. |
| Rest days | 13 dates | — | — | Roster hours = 0 |

| Date | Roster h | Customer الدوام h | Raw paired h | Rounded actual A | A − customer | Basic | OT | Rest | Holiday | Pairs / midnight | PD-545 status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| 2026-07-01 | 12.0000 | 12.0000 | 12.6333 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-02 | 12.0000 | 12.0000 | 12.8000 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-03 | 12.0000 | 12.0000 | 12.4167 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-04 | 12.0000 | 11.5000 | 11.2333 | 11.2500 | -0.2500 | 11.2500 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-05 | 6.0000 | 6.0000 | 7.3167 | 7.2500 | 1.2500 | 6.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-06 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-07 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-08 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-09 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-10 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-11 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-12 | 12.0000 | 12.0000 | 12.7833 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-13 | 12.0000 | 12.0000 | 12.7333 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-14 | 12.0000 | 12.0000 | 13.1500 | 13.2500 | 1.2500 | 12.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-15 | 12.0000 | 12.0000 | 13.0500 | 13.0000 | 1.0000 | 12.0000 | 1.0000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-16 | 12.0000 | 12.0000 | 13.0167 | 13.0000 | 1.0000 | 12.0000 | 1.0000 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-17 | 12.0000 | 12.0000 | 12.7667 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-18 | 12.0000 | 12.0000 | 13.3333 | 13.2500 | 1.2500 | 12.0000 | 1.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-19 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-20 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-21 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-22 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-23 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-24 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-25 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-26 | 6.0000 | 6.0000 | 6.4333 | 6.5000 | 0.5000 | 6.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-27 | 12.0000 | 12.0000 | 12.9000 | 13.0000 | 1.0000 | 12.0000 | 1.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-28 | 12.0000 | 12.0000 | 12.5500 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-29 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | absent |
| 2026-07-30 | 12.0000 | 12.0000 | 12.8167 | 12.7500 | 0.7500 | 12.0000 | 0.7500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-31 | 12.0000 | 12.0000 | 12.2833 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 0 | present |

**Daily ledger reasoning:** each `Roster h` comes from the alias’s Roster row and each customer-hours value from the same date column in الدوام. The independent M4 baseline applies the cleaning actions listed below, then rounds kept paired time under FR-ATT-14; BR-5 assigns crossings to entry dates; BR-1 applies `basic=min(A,R)`, `OT=max(A−R,0)`, `rest=A` where R=0, and holiday=A only if R is a PH date. The PH buckets remain zero because July has no seed holiday. Per-day customer differences isolate attendance pairing/rounding from payroll pricing.

| Month attendance measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Worked days | 17 | — | — | Count entry dates with rounded A > 0; BR-5/PD-545 |
| Absences | 1 (2026-07-29) | — | — | PD-545; seed `incomplete_day=pending`; unresolved event rows remain pending where no payable hours exist |
| Lateness count | UNVERIFIED | UNVERIFIED | UNVERIFIED | No roster clock-start times in source, so no lateness threshold comparison |
| Rounded actual | 204.2500 h | 191.5000 h | 12.7500 h | FR-ATT-14 vs customer daily attendance sheet |
| Basic | 191.2500 h | 191.5000 h | -0.2500 h | BR-1 |
| OT (unauthorised / authorised) | 13.0000 / 0.0000 h | 0.0000 h at OT 1.25 | — | `ot_authorization=required`; no authorization evidence supplied; only authorised OT earns premium |
| Rest-day work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1 |
| Holiday work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1/BR-5a; no July holiday rows |
| Midnight-crossing intervals | 7 | — | — | BR-5 entry-day attribution; no interval touches a July holiday, so BR-5a split is not triggered |
| Raw punches → kept | 37 → 37 | — | — | M4-R-C2/C3 baseline; source import rows remain unchanged |
| Collapsed duplicate source rows | none | — | — | M4-R-C2; later same-state event within 3 minutes |
| Discarded noise source rows | none | — | — | M4-R-C3; adjacent IN→OUT within 5 minutes; overlaps charged here |
| Roster-assisted reconsideration | UNVERIFIED | — | — | M4-R-D6 / PD-342 needs an unambiguous roster clock window; source clock windows are absent |
| Punch anomaly | UNVERIFIED pairing outcome retained | Source rows 1024 | — | Source anomaly is preserved; no repair or inferred duration |

| Pay line | Rules-oracle exact JOD | Line JOD (4 dp) | Customer sheet JOD | Difference | Rule / reasoning |
|---|---:|---:|---:|---:|---|
| Basic | 946.8750000000000000000000001 | 946.8750 | 948.1127 | -1.2377 | Shifts: basic hours × salary ÷ المطلوب; BR-3’s basic denominator. |
| Rest entitlement | 0 | 0.0000 | — | — | BR-6a is monthly-only; shifts receives zero. |
| Holiday allowance | 0 | 0.0000 | 0.0000 | 0.0000 | BR-8 is monthly-only; July seed PH count is zero. |
| Authorised OT premium | 0E-29 | 0.0000 | 0.0000 | 0.0000 | BR-2 ×1.25, but no authorised OT evidence; zero paid premium. |
| Unauthorised OT informational line | 0 | 0.0000 | — | — | Phase-5 spec §2.3: zero amount; open queue/block-close. |
| Rest-day premium | 0E-33 | 0.0000 | 0.0000 | 0.0000 | Shifts rest multiplier 1.25 × salary ÷ المطلوب; BR-3 deliberately differs from the source premium denominator. |
| Holiday-work premium | 0E-33 | 0.0000 | — | — | No July PH work; BR-2 not exercised. |
| Allowances | 0 | 0.0000 | 0.0000 | 0.0000 | No selected source allowance; DD-14 proration is not exercised. |
| **Gross** | — | **946.8750** | **948.1127** | **-1.2377** | Sum of 4-dp earnings lines. |
| SS employee share | 1010.00 × 7.5% | **75.7500** | **75.7500** | **0.0000** | BR-9; salary proxy for missing registered wage; DD-7 remains an inference for شفتات. |
| Advances / other deductions | 0.0000 / 0.0000 | **0.0000 / 0.0000** | **0.0000 / 0.0000** | 0.0000 | None entered; there are no selected source deductions to represent in the UI. |
| Income tax | UNVERIFIED; amount not computed | — | Not separately reported; implied residual 0.0000 | UNVERIFIED | DD-5 brackets/exemptions are absent; customer-sheet arithmetic does not confirm the required treatment. |
| **Net before unverified income tax** | — | **871.12** | **872.3627** (bank display 872.3600) | **-1.2427** | Gross less SS and entered deductions, truncated to 2 dp (BR-13); this is not tax-complete while DD-5 is open. |
| Pay using customer daily hours | — | gross 948.1127; net 872.36 | customer sheet gross/net 948.1127/872.3627 | — | Second function: observed-hours path, sourced per day from الدوام, then classified/priced by the same written rules. |

**Known intentional source differences:** the oracle uses the BR-3 premium denominator `salary ÷ المطلوب` and the authorization gate; source OT/rest amounts use the legacy premium divisor and pay the sheet OT without authorization documents. Team BR-6a rest entitlement treatment also deliberately differs from the customer workbook’s treatment, but this cohort contains shifts-paid records only, so monthly rest entitlement is not exercised. The seeded holiday calendar is unconfirmed, though it has no July 2026 holiday.

### Conditional variants (baseline above is unchanged)

Variants below are independent rule scenarios. Each precondition is explicit; they are not substituted into the baseline ledger.

| Variant | Actual h | Basic h | OT h | Payable rest h | Holiday h | المطلوب h | Gross JOD | SS JOD | Net JOD | Precondition / status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| OT gate on | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 75.7500 | 871.12 | CONDITIONAL: Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. |
| OT gate off | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 1027.3284 | 75.7500 | 951.57 | CONDITIONAL: Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. |
| Rest premium per spec ×1.25 | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 75.7500 | 871.12 | CONDITIONAL: Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. |
| Rest premium resolved system ×1.50 | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 75.7500 | 871.12 | CONFIGURATION_CONDITIONAL: Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. |
| SS enrolled; registered wage missing (UI observed) | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 0.0000 | 946.87 | UI_OBSERVED_CONDITION: E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. |
| SS not enrolled (conditional) | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 0.0000 | 946.87 | CONDITIONAL: Conditional comparison: if ss_enrolled=false, the BR-9 employee share is 0. |
| SS enrolled; source-rate basis proxy | 204.2500 | 191.2500 | 13.0000 | 0.0000 | 0.0000 | 204.0000 | 946.8750 | 75.7500 | 871.12 | CONDITIONAL_UNVERIFIED_BASE: Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. |
UI SS fields: `{"national_id": "null for QA fixture; no SS number or registered-wage source value was supplied.", "ss_enrolled": "E-2 checkbox is editable; U-133 set true for all four canonical aliases; persisted after reload.", "ss_enrolled_from": "not displayed or requested by E-2.", "ss_registered_wage": "read-only display; database value remains NULL for all four; no edit path."}`. The SALARY deduction is source evidence of enrolment, but the registered-wage amount remains unavailable; E-2 has no editable wage/date control. The current UI-observed state is enrolled=true with missing registered wage, which produced SS=0 in the payroll assessment; the source-rate proxy remains UNVERIFIED.

## QA-E03

Source refs: transaction `Transaction_July_2026.xlsx` / `20260804` rows 1043–1086; SALARY row 41; الدوام row 16; Roster row 4. No employee identity appears here.

Pay type: **شفتات (shifts)**; salary rate = **1391.10 JOD**. Roster rule: BR-4 sums the July pattern slice excluding PH; BR-6a defines PH-inclusive `roster_hours`. No PH date is present in the QA seed for July.

| Roster measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Rostered days | 16 | — | — | Roster row; source pattern hours > 0 |
| المطلوب (hours) | 168.0000 | 168.0000 | 0.0000 | BR-4, July pattern sum excluding PH; source SALARY required-hours cell |
| roster_hours (hours) | 168.0000 | 168.0000* | 0.0000 | BR-6a; source SALARY stores المطلوب here; because there is no July PH the totals coincide. |
| Rest days | 15 dates | — | — | Roster hours = 0 |

| Date | Roster h | Customer الدوام h | Raw paired h | Rounded actual A | A − customer | Basic | OT | Rest | Holiday | Pairs / midnight | PD-545 status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| 2026-07-01 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-02 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-03 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-04 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-05 | 6.0000 | 5.5000 | 5.6500 | 5.7500 | 0.2500 | 5.7500 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-06 | 12.0000 | 12.0000 | 12.1000 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-07 | 12.0000 | 12.0000 | 12.0667 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-08 | 12.0000 | 12.0000 | 12.1833 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-09 | 12.0000 | 12.0000 | 12.0333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-10 | 12.0000 | 12.0000 | 11.9500 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-11 | 12.0000 | 12.0000 | 11.9333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-12 | 6.0000 | 6.0000 | 12.1333 | 12.2500 | 6.2500 | 6.0000 | 6.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-13 | 0.0000 | 12.0000 | 12.2833 | 12.2500 | 0.2500 | 0.0000 | 0.0000 | 12.2500 | 0.0000 | 1 / 0 | present |
| 2026-07-14 | 0.0000 | 12.0000 | 12.2167 | 12.2500 | 0.2500 | 0.0000 | 0.0000 | 12.2500 | 0.0000 | 1 / 0 | present |
| 2026-07-15 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-16 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-17 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-18 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-19 | 6.0000 | 5.5000 | 5.5167 | 5.5000 | 0.0000 | 5.5000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-20 | 12.0000 | 12.0000 | 12.0333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-21 | 12.0000 | 12.0000 | 12.0333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-22 | 12.0000 | 12.0000 | 12.2833 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-23 | 12.0000 | 12.0000 | 12.1667 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-24 | 12.0000 | 12.0000 | 12.1500 | 12.2500 | 0.2500 | 12.0000 | 0.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-25 | 12.0000 | 18.0000 | 18.1667 | 18.2500 | 0.2500 | 12.0000 | 6.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-26 | 6.0000 | 6.0000 | 12.2167 | 12.2500 | 6.2500 | 6.0000 | 6.2500 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-27 | 0.0000 | 12.0000 | 12.3167 | 12.2500 | 0.2500 | 0.0000 | 0.0000 | 12.2500 | 0.0000 | 1 / 0 | present |
| 2026-07-28 | 0.0000 | 12.0000 | 11.8500 | 11.7500 | -0.2500 | 0.0000 | 0.0000 | 11.7500 | 0.0000 | 1 / 0 | present |
| 2026-07-29 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-30 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-31 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |

**Daily ledger reasoning:** each `Roster h` comes from the alias’s Roster row and each customer-hours value from the same date column in الدوام. The independent M4 baseline applies the cleaning actions listed below, then rounds kept paired time under FR-ATT-14; BR-5 assigns crossings to entry dates; BR-1 applies `basic=min(A,R)`, `OT=max(A−R,0)`, `rest=A` where R=0, and holiday=A only if R is a PH date. The PH buckets remain zero because July has no seed holiday. Per-day customer differences isolate attendance pairing/rounding from payroll pricing.

| Month attendance measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Worked days | 20 | — | — | Count entry dates with rounded A > 0; BR-5/PD-545 |
| Absences | 0 (none) | — | — | PD-545; seed `incomplete_day=pending`; unresolved event rows remain pending where no payable hours exist |
| Lateness count | UNVERIFIED | UNVERIFIED | UNVERIFIED | No roster clock-start times in source, so no lateness threshold comparison |
| Rounded actual | 235.5000 h | 221.0000 h | 14.5000 h | FR-ATT-14 vs customer daily attendance sheet |
| Basic | 167.2500 h | 167.0000 h | 0.2500 h | BR-1 |
| OT (unauthorised / authorised) | 19.7500 / 0.0000 h | 6.0000 h at OT 1.25 | — | `ot_authorization=required`; no authorization evidence supplied; only authorised OT earns premium |
| Rest-day work | 48.5000 h | 48.0000 h | 0.5000 h | BR-1 |
| Holiday work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1/BR-5a; no July holiday rows |
| Midnight-crossing intervals | 1 | — | — | BR-5 entry-day attribution; no interval touches a July holiday, so BR-5a split is not triggered |
| Raw punches → kept | 40 → 40 | — | — | M4-R-C2/C3 baseline; source import rows remain unchanged |
| Collapsed duplicate source rows | none | — | — | M4-R-C2; later same-state event within 3 minutes |
| Discarded noise source rows | none | — | — | M4-R-C3; adjacent IN→OUT within 5 minutes; overlaps charged here |
| Roster-assisted reconsideration | UNVERIFIED | — | — | M4-R-D6 / PD-342 needs an unambiguous roster clock window; source clock windows are absent |
| Punch anomaly | No unmatched IN/OUT | Source rows in transaction section | — | Paired interval counts match by state; unusual calendar-day edges are due to midnight crossings |

| Pay line | Rules-oracle exact JOD | Line JOD (4 dp) | Customer sheet JOD | Difference | Rule / reasoning |
|---|---:|---:|---:|---:|---|
| Basic | 1384.889732142857142857142857 | 1384.8897 | 1382.8196 | 2.0701 | Shifts: basic hours × salary ÷ المطلوب; BR-3’s basic denominator. |
| Rest entitlement | 0 | 0.0000 | — | — | BR-6a is monthly-only; shifts receives zero. |
| Holiday allowance | 0 | 0.0000 | 0.0000 | 0.0000 | BR-8 is monthly-only; July seed PH count is zero. |
| Authorised OT premium | 0E-29 | 0.0000 | 42.0696 | -42.0696 | BR-2 ×1.25, but no authorised OT evidence; zero paid premium. |
| Unauthorised OT informational line | 0 | 0.0000 | — | — | Phase-5 spec §2.3: zero amount; open queue/block-close. |
| Rest-day premium | 501.9966517857142857142857142 | 501.9966 | 336.5565 | 165.4401 | Shifts rest multiplier 1.25 × salary ÷ المطلوب; BR-3 deliberately differs from the source premium denominator. |
| Holiday-work premium | 0E-33 | 0.0000 | — | — | No July PH work; BR-2 not exercised. |
| Allowances | 0 | 0.0000 | 0.0000 | 0.0000 | No selected source allowance; DD-14 proration is not exercised. |
| **Gross** | — | **1886.8863** | **1761.4457** | **125.4406** | Sum of 4-dp earnings lines. |
| SS employee share | 1391.10 × 7.5% | **104.3325** | **104.3325** | **0.0000** | BR-9; salary proxy for missing registered wage; DD-7 remains an inference for شفتات. |
| Advances / other deductions | 0.0000 / 0.0000 | **0.0000 / 0.0000** | **0.0000 / 0.0000** | 0.0000 | None entered; there are no selected source deductions to represent in the UI. |
| Income tax | UNVERIFIED; amount not computed | — | Not separately reported; implied residual -0.0000 | UNVERIFIED | DD-5 brackets/exemptions are absent; customer-sheet arithmetic does not confirm the required treatment. |
| **Net before unverified income tax** | — | **1782.55** | **1657.1132** (bank display 1657.1100) | **125.4368** | Gross less SS and entered deductions, truncated to 2 dp (BR-13); this is not tax-complete while DD-5 is open. |
| Pay using customer daily hours | — | gross 1879.6410; net 1775.30 | customer sheet gross/net 1761.4457/1657.1132 | — | Second function: observed-hours path, sourced per day from الدوام, then classified/priced by the same written rules. |

**Known intentional source differences:** the oracle uses the BR-3 premium denominator `salary ÷ المطلوب` and the authorization gate; source OT/rest amounts use the legacy premium divisor and pay the sheet OT without authorization documents. Team BR-6a rest entitlement treatment also deliberately differs from the customer workbook’s treatment, but this cohort contains shifts-paid records only, so monthly rest entitlement is not exercised. The seeded holiday calendar is unconfirmed, though it has no July 2026 holiday.

### Conditional variants (baseline above is unchanged)

Variants below are independent rule scenarios. Each precondition is explicit; they are not substituted into the baseline ledger.

| Variant | Actual h | Basic h | OT h | Payable rest h | Holiday h | المطلوب h | Gross JOD | SS JOD | Net JOD | Precondition / status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| OT gate on | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 104.3325 | 1782.55 | CONDITIONAL: Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. |
| OT gate off | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 2091.3076 | 104.3325 | 1986.97 | CONDITIONAL: Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. |
| E03 out-of-roster accepted | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 104.3325 | 1782.55 | CONDITIONAL: A supervisor accepts all four source-supported out-of-roster dates (PRD §5.3.8(1), M4-R-F8, M5-R-A8); 48.5 rounded attendance hours remain payable under the independent per-day rounding rule. The customer sheet totals 48.0 h, a 0.5 h rounding difference. |
| E03 out-of-roster not accepted | 235.5000 | 167.2500 | 19.7500 | 0.0000 | 0.0000 | 168.0000 | 1384.8897 | 104.3325 | 1280.55 | CONDITIONAL: No supervisor acceptance; payable rest-day hours are zero. Attendance classification still records the four out-of-roster days. |
Accepted dates: 2026-07-13, 2026-07-14, 2026-07-27, 2026-07-28. The source sheet reports 48.0000 rest h; independent quarter-hour rounding yields 48.5000 h on those dates, a 0.5 h difference retained rather than tuned away.
| Rest premium per spec ×1.25 | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 104.3325 | 1782.55 | CONDITIONAL: Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. |
| Rest premium resolved system ×1.50 | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1987.2856 | 104.3325 | 1882.95 | CONFIGURATION_CONDITIONAL: Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. |
| SS enrolled; registered wage missing (UI observed) | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 0.0000 | 1886.88 | UI_OBSERVED_CONDITION: E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. |
| SS not enrolled (conditional) | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 0.0000 | 1886.88 | CONDITIONAL: Conditional comparison: if ss_enrolled=false, the BR-9 employee share is 0. |
| SS enrolled; source-rate basis proxy | 235.5000 | 167.2500 | 19.7500 | 48.5000 | 0.0000 | 168.0000 | 1886.8863 | 104.3325 | 1782.55 | CONDITIONAL_UNVERIFIED_BASE: Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. |
UI SS fields: `{"national_id": "null for QA fixture; no SS number or registered-wage source value was supplied.", "ss_enrolled": "E-2 checkbox is editable; U-133 set true for all four canonical aliases; persisted after reload.", "ss_enrolled_from": "not displayed or requested by E-2.", "ss_registered_wage": "read-only display; database value remains NULL for all four; no edit path."}`. The SALARY deduction is source evidence of enrolment, but the registered-wage amount remains unavailable; E-2 has no editable wage/date control. The current UI-observed state is enrolled=true with missing registered wage, which produced SS=0 in the payroll assessment; the source-rate proxy remains UNVERIFIED.
QA-E03 harness pollution note: 3 approved alias rows, 2 extra retry-created rows; canonical is earliest-created; extras have no contracts or BioTime badges.

## QA-E04

Source refs: transaction `Transaction_July_2026.xlsx` / `20260804` rows 1670–1708; SALARY row 43; الدوام row 18; Roster row 4. No employee identity appears here.

Pay type: **شفتات (shifts)**; salary rate = **1194.20 JOD**. Roster rule: BR-4 sums the July pattern slice excluding PH; BR-6a defines PH-inclusive `roster_hours`. No PH date is present in the QA seed for July.

| Roster measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Rostered days | 16 | — | — | Roster row; source pattern hours > 0 |
| المطلوب (hours) | 168.0000 | 168.0000 | 0.0000 | BR-4, July pattern sum excluding PH; source SALARY required-hours cell |
| roster_hours (hours) | 168.0000 | 168.0000* | 0.0000 | BR-6a; source SALARY stores المطلوب here; because there is no July PH the totals coincide. |
| Rest days | 15 dates | — | — | Roster hours = 0 |

| Date | Roster h | Customer الدوام h | Raw paired h | Rounded actual A | A − customer | Basic | OT | Rest | Holiday | Pairs / midnight | PD-545 status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| 2026-07-01 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-02 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-03 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-04 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-05 | 6.0000 | 6.0000 | 5.5000 | 5.5000 | -0.5000 | 5.5000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-06 | 12.0000 | 12.0000 | 11.9333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-07 | 12.0000 | 12.0000 | 11.8833 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-08 | 12.0000 | 12.0000 | 12.0000 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-09 | 12.0000 | 12.0000 | 11.9333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-10 | 12.0000 | 12.0000 | 12.1000 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-11 | 12.0000 | 12.0000 | 12.0333 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-12 | 6.0000 | 6.0000 | 6.4667 | 6.5000 | 0.5000 | 6.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-13 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-14 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-15 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-16 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-17 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-18 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-19 | 6.0000 | 6.0000 | 5.6667 | 5.7500 | -0.2500 | 5.7500 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-20 | 12.0000 | 16.0000 | 16.1167 | 16.0000 | 0.0000 | 12.0000 | 4.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-21 | 12.0000 | 15.0000 | 14.9667 | 15.0000 | 0.0000 | 12.0000 | 3.0000 | 0.0000 | 0.0000 | 2 / 0 | present |
| 2026-07-22 | 12.0000 | 12.0000 | 0.0000 | 0.0000 | -12.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | pending |
| 2026-07-23 | 12.0000 | 12.0000 | 11.9500 | 12.0000 | 0.0000 | 12.0000 | 0.0000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-24 | 12.0000 | 12.0000 | 12.4333 | 12.5000 | 0.5000 | 12.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-25 | 12.0000 | 18.0000 | 18.2167 | 18.2500 | 0.2500 | 12.0000 | 6.2500 | 0.0000 | 0.0000 | 1 / 1 | present |
| 2026-07-26 | 6.0000 | 6.0000 | 6.5500 | 6.5000 | 0.5000 | 6.0000 | 0.5000 | 0.0000 | 0.0000 | 1 / 0 | present |
| 2026-07-27 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-28 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-29 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-30 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |
| 2026-07-31 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0 / 0 | rest_day |

**Daily ledger reasoning:** each `Roster h` comes from the alias’s Roster row and each customer-hours value from the same date column in الدوام. The independent M4 baseline applies the cleaning actions listed below, then rounds kept paired time under FR-ATT-14; BR-5 assigns crossings to entry dates; BR-1 applies `basic=min(A,R)`, `OT=max(A−R,0)`, `rest=A` where R=0, and holiday=A only if R is a PH date. The PH buckets remain zero because July has no seed holiday. Per-day customer differences isolate attendance pairing/rounding from payroll pricing.

| Month attendance measure | Rules-oracle | Customer sheet | Difference | Rule / reason |
|---|---:|---:|---:|---|
| Worked days | 15 | — | — | Count entry dates with rounded A > 0; BR-5/PD-545 |
| Absences | 0 (none) | — | — | PD-545; seed `incomplete_day=pending`; unresolved event rows remain pending where no payable hours exist |
| Lateness count | UNVERIFIED | UNVERIFIED | UNVERIFIED | No roster clock-start times in source, so no lateness threshold comparison |
| Rounded actual | 170.0000 h | 181.0000 h | -11.0000 h | FR-ATT-14 vs customer daily attendance sheet |
| Basic | 155.2500 h | 168.0000 h | -12.7500 h | BR-1 |
| OT (unauthorised / authorised) | 14.7500 / 0.0000 h | 13.0000 h at OT 1.25 | — | `ot_authorization=required`; no authorization evidence supplied; only authorised OT earns premium |
| Rest-day work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1 |
| Holiday work | 0.0000 h | 0.0000 h | 0.0000 h | BR-1/BR-5a; no July holiday rows |
| Midnight-crossing intervals | 1 | — | — | BR-5 entry-day attribution; no interval touches a July holiday, so BR-5a split is not triggered |
| Raw punches → kept | 37 → 33 | — | — | M4-R-C2/C3 baseline; source import rows remain unchanged |
| Collapsed duplicate source rows | 1678, 1676 | — | — | M4-R-C2; later same-state event within 3 minutes |
| Discarded noise source rows | 1683, 1682 | — | — | M4-R-C3; adjacent IN→OUT within 5 minutes; overlaps charged here |
| Roster-assisted reconsideration | UNVERIFIED | — | — | M4-R-D6 / PD-342 needs an unambiguous roster clock window; source clock windows are absent |
| Punch anomaly | UNVERIFIED pairing outcome retained | Source rows 1684 | — | Source anomaly is preserved; no repair or inferred duration |

| Pay line | Rules-oracle exact JOD | Line JOD (4 dp) | Customer sheet JOD | Difference | Rule / reasoning |
|---|---:|---:|---:|---:|---|
| Basic | 1103.568750000000000000000000 | 1103.5687 | 1194.2000 | -90.6313 | Shifts: basic hours × salary ÷ المطلوب; BR-3’s basic denominator. |
| Rest entitlement | 0 | 0.0000 | — | — | BR-6a is monthly-only; shifts receives zero. |
| Holiday allowance | 0 | 0.0000 | 0.0000 | 0.0000 | BR-8 is monthly-only; July seed PH count is zero. |
| Authorised OT premium | 0E-29 | 0.0000 | 78.2490 | -78.2490 | BR-2 ×1.25, but no authorised OT evidence; zero paid premium. |
| Unauthorised OT informational line | 0 | 0.0000 | — | — | Phase-5 spec §2.3: zero amount; open queue/block-close. |
| Rest-day premium | 0E-33 | 0.0000 | 0.0000 | 0.0000 | Shifts rest multiplier 1.25 × salary ÷ المطلوب; BR-3 deliberately differs from the source premium denominator. |
| Holiday-work premium | 0E-33 | 0.0000 | — | — | No July PH work; BR-2 not exercised. |
| Allowances | 0 | 0.0000 | 0.0000 | 0.0000 | No selected source allowance; DD-14 proration is not exercised. |
| **Gross** | — | **1103.5687** | **1272.4490** | **-168.8803** | Sum of 4-dp earnings lines. |
| SS employee share | 1194.20 × 7.5% | **89.5650** | **89.5650** | **0.0000** | BR-9; salary proxy for missing registered wage; DD-7 remains an inference for شفتات. |
| Advances / other deductions | 0.0000 / 0.0000 | **0.0000 / 0.0000** | **0.0000 / 0.0000** | 0.0000 | None entered; there are no selected source deductions to represent in the UI. |
| Income tax | UNVERIFIED; amount not computed | — | Not separately reported; implied residual 0.0000 | UNVERIFIED | DD-5 brackets/exemptions are absent; customer-sheet arithmetic does not confirm the required treatment. |
| **Net before unverified income tax** | — | **1014.00** | **1182.8840** (bank display 1182.8800) | **-168.8840** | Gross less SS and entered deductions, truncated to 2 dp (BR-13); this is not tax-complete while DD-5 is open. |
| Pay using customer daily hours | — | gross 1194.2000; net 1104.63 | customer sheet gross/net 1272.4490/1182.8840 | — | Second function: observed-hours path, sourced per day from الدوام, then classified/priced by the same written rules. |

**Known intentional source differences:** the oracle uses the BR-3 premium denominator `salary ÷ المطلوب` and the authorization gate; source OT/rest amounts use the legacy premium divisor and pay the sheet OT without authorization documents. Team BR-6a rest entitlement treatment also deliberately differs from the customer workbook’s treatment, but this cohort contains shifts-paid records only, so monthly rest entitlement is not exercised. The seeded holiday calendar is unconfirmed, though it has no July 2026 holiday.

### Conditional variants (baseline above is unchanged)

Variants below are independent rule scenarios. Each precondition is explicit; they are not substituted into the baseline ledger.

| Variant | Actual h | Basic h | OT h | Payable rest h | Holiday h | المطلوب h | Gross JOD | SS JOD | Net JOD | Precondition / status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| OT gate on | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 89.5650 | 1014.00 | CONDITIONAL: Gate effective on or before July 2026 (2026-01-01); no source authorization evidence, so OT premium is unpaid. |
| OT gate off | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1234.6285 | 89.5650 | 1145.06 | CONDITIONAL: Gate is NULL or effective after 2026-07-31; the rule treats July OT as authorized and prices the premium at 1.25×. |
| E04 kept-only baseline | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 89.5650 | 1014.00 | CONDITIONAL: M4-R-C2/C3 kept-only baseline; the adjacent pair on 2026-07-22 is discarded as noise because no source clock window is supplied. |
| E04 roster-assisted Jul 22 | 182.0000 | 167.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1188.8687 | 89.5650 | 1099.30 | UNVERIFIED_PRECONDITION: If the QA-derived 06:00–18:00 roster window is accepted and M4-R-D6/PD-342 pairs 06:10 IN with 18:07 OUT on 2026-07-22 as a 12.00 h shift. |
| Rest premium per spec ×1.25 | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 89.5650 | 1014.00 | CONDITIONAL: Requirements §4.4 BR-3 and phase-5 spec §2.4 shift rest premium = 1.25×; independent baseline. |
| Rest premium resolved system ×1.50 | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 89.5650 | 1014.00 | CONFIGURATION_CONDITIONAL: Conditional configuration variant: the QA run resolved rest_day_multiplier=1.5 at scope=system because QA-PHX has no site profile. |
| SS enrolled; registered wage missing (UI observed) | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 0.0000 | 1103.56 | UI_OBSERVED_CONDITION: E-2 ss_enrolled=true persisted for all aliases; ss_registered_wage is NULL/read-only and ss_enrolled_from is absent. Payroll assessment reports pot=NULL and employee share 0. |
| SS not enrolled (conditional) | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 0.0000 | 1103.56 | CONDITIONAL: Conditional comparison: if ss_enrolled=false, the BR-9 employee share is 0. |
| SS enrolled; source-rate basis proxy | 170.0000 | 155.2500 | 14.7500 | 0.0000 | 0.0000 | 168.0000 | 1103.5687 | 89.5650 | 1014.00 | CONDITIONAL_UNVERIFIED_BASE: Source SALARY sheet SS equals 7.5% of the listed rate for this row; conditional only because the UI has no registered-wage or enrolment-date field. |
UI SS fields: `{"national_id": "null for QA fixture; no SS number or registered-wage source value was supplied.", "ss_enrolled": "E-2 checkbox is editable; U-133 set true for all four canonical aliases; persisted after reload.", "ss_enrolled_from": "not displayed or requested by E-2.", "ss_registered_wage": "read-only display; database value remains NULL for all four; no edit path."}`. The SALARY deduction is source evidence of enrolment, but the registered-wage amount remains unavailable; E-2 has no editable wage/date control. The current UI-observed state is enrolled=true with missing registered wage, which produced SS=0 in the payroll assessment; the source-rate proxy remains UNVERIFIED.

