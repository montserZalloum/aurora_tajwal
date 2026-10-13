# JPMC & Shadeeh — workbook situations, July 2026

Aliases follow non-empty `SALARY` rows 28–54 in order: J01–J27. This maps source situations for the UI lane; it does not assign run verdicts.

| K-id | Situation | Aliases / source rows | Workbook evidence and coverage note |
|---|---|---|---|
| K-006 | Overtime on a rostered day | J01–J27 | Every person has positive `الدوام` Over_1 hours on at least one scheduled workday. Workbook formula/cell omissions in SALARY!AN are source inconsistencies, not exclusions from this business case. |
| K-008 | Work on a rest day | J02, J07–J10, J21 | Positive `الدوام` Over_2 hours on SALARY-pattern rest days. J21 has a direct contradiction: `الدوام!ED22`=27 but SALARY!AQ48=0. |
| K-009 | Rostered shortfall | J01, J03, J05–J07, J10–J11, J14–J17, J20–J21, J26–J27 | At least one rostered day has fewer SALARY grid hours than the selected pattern. |
| K-010 | Annual leave within balance | J05 / SALARY row 32 | SALARY!BH32 records 72 annual-leave hours and SALARY!BI32 pays 29 JOD. Opening balance, approval and tier are not supplied; the written BR-10b value is 126 JOD at the daily fixed-site rate if the 72 hours are approved and payable. |
| K-012 | Sick leave | None — N-E | `Sick!B2:C10` has no populated records; BF/BG are zero. |
| K-013 | Personal allowance entered by hand | J21 / SALARY!BB48=250 | Distinct from general allowance; personal allowance is not prorated under BR-11. |
| K-014 | Current advance/recovery | J02, J03, J05, J06, J11, J14, J15, J26 | SALARY!BL is nonzero. J11 and J14 match `سلف!A:C` by employee number; the other six are manual SALARY values with no matching employee-number row. Do not treat an advance amount as a posted repayment without client evidence. |
| K-015 | Older advance only | J09, J17 / SALARY!BM36 and BM44 | Manual old-advance deduction values; no posted repayment evidence is supplied. |
| K-017 | Social-security contribution | J02–J06, J08–J09, J11, J14–J15, J17, J20–J21, J26–J27 | Nonzero contribution appears in SALARY!BK or the reference table F92:F118. J04 is charged 21.75 although its reference F cell is blank; J14 has reference contribution 30 but blank SALARY!BK. Registered wage/enrolment are not explicit client fields. |
| K-019 | Fingerprint and sheet disagree on a day | N-E | Punches are generated from the SALARY grid, so they provide no independent device evidence for a disagreement. |
| K-020 | Monthly (`شهري`) pay with Friday ratio | J02, J07–J10, J14, J20–J21, J27 | Nine monthly employees. SALARY!AP links to manual Friday!AN:AS slots and AU. Compare this legacy slot value with BR-6a’s derived weekly completion model. |
| K-021 | Daily (`يوميات`) pay on fixed non-crew patterns | J01, J03–J06, J11–J13, J15–J19, J22–J26 | Eighteen daily-wage employees; all are on pattern K. The SALARY C value (usually 290) is not the daily rate. |
| K-032 | First/last workbook attendance day is inside the month; employment dates are unstated | J01, J05, J10–J11, J14, J20–J21, J27 | First/last positive day is not 1/31. Attendance bounds are not hire/leave dates; get the actual dates from the client. |
| K-033 | Blank rostered person-day with no reason | J01, J03, J05–J07, J10–J11, J14–J17, J20–J21, J26–J27 | Blank actual grid cells occur on rostered workdays. The workbook does not say absent, not employed, or missing entry; retain as an unresolved day reason. |
| K-035 | Name/category text variation | J01, J02, J05, J07–J09, J14, J17–J18, J20, J22–J26 | The 15 matched Roster rows use abbreviated, spelling-variant, or whitespace-different names relative to SALARY. Keep the alias map explicit; do not merge on display text. |
| K-039 | Qualifying SS person with no registered wage | Client input required; N-E for coverage adjudication | The workbook does not supply a registered SS wage or an explicit enrolment flag. The system default covers monthly staff regardless of days and daily staff at 16+ days; confirm each person's actual enrolment and wage before asserting a deduction. |
| K-044 | Personal five-on/two-off pattern under all-or-prorate | None — not present | JPMC has M1 (22 workdays / 9 rest days), not the personal 5-on/2-off pattern in K-044. The related JPMC case is proposed K-046. |
| K-201 | Work on a public holiday | None — N-E | No July PH marker or PH hours in SALARY or `الدوام`; no Jordanian public holiday falls in July 2026. |
| K-202 | General/site allowance | J02, J03, J07–J10, J14, J21, J27 | SALARY!D carries reference allowance values; BA prorates them by positive basic days / pattern days. J21 also has the separate hand-entered personal allowance in K-013. |
| **Proposed K-045** | **Daily-wage fixed site rate: 14 JOD per 8 basic hours, OT flat 1 JOD/hour** | **J01, J03–J06, J11–J13, J15–J19, J22–J26** | **Distinct pay formula explicitly documented by the JPMC corpus unit and PRD §4.6; K-021 covers daily-wage attendance generally.** |
| **Proposed K-046** | **Monthly M1 pattern with paired weekly rest days and weekly-derived paid rest** | **J14, J20, J21** | **M1 is 22 workdays / 176 hours. It exercises the monthly BR-6a rest gap and distinguishes JPMC's multi-rest pattern from the Tadamon personal 5-on/2-off case K-044.** |
| K-101…K-106 | Device export edge behavior | None — N-E | Punches are synthetic; missing/reversed/unknown/duplicate-device, >20h span, and sub-quarter-hour behavior are not represented. |

## Workbook-only findings (N-E, not coverage cases)

- Formula omissions and manual replacements in SALARY, including AN overtime hours, AQ rest-work hours, BK social security and BL advances. The BK cell audit finds 12 missing formulas plus manual BK54=45; its cell-level report says 12 although the corpus unit overview comment says nine. These are workbook-only N-E findings, not coverage cases.
- Existing case K-037 is not instantiated: the J02/J07 pattern disagreements are workbook-only source inconsistencies, not coverage cases.
- SALARY C/D/E values that do not match the reference table, including the missing J01 lookup row and seven pattern-code disagreements.
- The four Roster-only ghost rows, five SALARY people without a Roster row, two dual-site roster assignments, and J02/J07 roster conflicts.
- `Sheet1` and `Sheet1 (2)` are pasted stale copies. They are compared to the live SALARY grid and not used as truth.
- Employee-number advance lookups that do not match the manual SALARY BL values.
