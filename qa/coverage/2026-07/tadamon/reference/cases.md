# Tadamon July 2026 — case mapping

Aliases follow SALARY row order (`T01` = row 27). `SI-*` IDs point to the complete cell evidence in [`self-check.json`](self-check.json). New IDs continue after K-036; they are lane proposals and are not added to the shared catalogue here.

| K-id | Situation | Aliases | Evidence / disposition |
|---|---|---|---|
| K-001 | Fixed day shift, 10 h per rostered day | T01–T36 | T/TT/BB are all 10-hour day cells in SALARY. Clock span is a synthetic convention; see [`../punches/README.md`](../punches/README.md). |
| K-009 | Rostered shortfall without a leave entry | T13 | TT requires 310 h; SALARY and الدوام record 0 h and blank daily cells for the month. |
| K-015 | Current recovery of an older advance | T03, T07, T09, T36 | July repayments are 50, 100, 100, and 250 JOD. None has a July advance grant; source `السلف!Z` and SALARY BL. |
| K-017 | 7.5% SS formula with an 8-day threshold | T33–T36 | These four rows use `COUNT(F:AI)>=8`, but their BJ registered bases are blank, so the formula pays 0. |
| K-018 | Cash vs bank disbursement | Cash: T01–T08, T11, T13–T17, T20–T21, T23, T26, T28, T30–T36. Bank: T09–T10, T12, T18–T19, T22, T24–T25, T27, T29. | 26 cash / 10 bank from SALARY BV. Bank identifiers are redacted in the reference output. |
| K-023 | Zero hours all month, blank cells, net 0 | T13 | 31 blank salary day cells; SALARY CA=0 and BP=0. The TT roster still has 310 required hours. |
| K-027 | SS count range ends at day 30 | T01–T36 | All BK formulas count F:AI while CA counts F:AJ. No typed-zero rest-day example is present; the day-31 count quirk is observed, the typed-zero effect is N-E. |
| K-028 | Remaining advance uses future scheduled instalments | T03, T07, T09, T36 | Future Aug–Dec schedules total 2,650 JOD; workbook balances subtract them before collection. Workbook-only comparison. |
| K-032 | First/last appearance without employment dates | T08, T18, T32–T35 | SITE has date annotations for T08/T32–T35; T18 starts rostered work on Jul 3 because of its BB cycle. None is accepted as a hire date without client confirmation. |
| K-033 | Blank person-days with no reason | T13 | The entire 31-day SALARY grid is blank; workbook does not distinguish absence from not employed or missing entry. |
| K-035 | Text normalization / trailing spaces | T01–T36; job titles T19, T25, T31, T35 | Raw department is `تضامن ` (one trailing space; SI-003); four job-title trailing spaces are SI-005–SI-008. |
| K-037 (proposed) | SALARY roster conflicts with external SITE roster | T02, T03, T07, T09, T10, T12, T18, T19, T22, T24, T25, T26, T27, T29, T31 | 15 person-rosters differ (SI-010, SI-012, SI-029, SI-038, SI-042, SI-050, SI-074, SI-079, SI-091, SI-099, SI-103, SI-107, SI-112, SI-122, SI-132). T13 and T36 are absent from the 34-row SITE sheet (SI-057, SI-163). |
| K-038 (proposed) | Manual OT money with no workbook OT hours or roster excess | T02, T20, T26, T28 | AN/AW amounts are 25, 25, 87, 25 JOD (162 total); no approved hours are recorded. |
| K-039 (proposed) | Missing registered SS base on threshold-qualified rows | T01–T08, T11, T14–T18, T20–T21, T23, T26, T28, T30–T36 | 26 qualifying rows have blank BJ (listed individually in self-check SI records). T13 also has blank BJ but did not meet an attendance threshold. Nine other rows have an explicit base and a 7.5% deduction. |
| K-040 (proposed) | Payroll formulas link to another person’s side-sheet row | T03–T36 | 112 formula links in BA, BE, BG, and AP point at a different employee; the individual `payroll_link_targets_different_person` SI records (IDs within SI-013–SI-162) contain exact cells. Current linked values are blank/zero, masking the wrong-person risk. |
| K-041 (proposed) | Attendance type is blank | T01–T36 | SALARY AU is blank in all 36 rows (SI-002); the prior unit maps patterns to `شهري` by hand as a convention, but AU itself does not establish it. |
| K-042 (proposed) | Duplicate employee number | T06, T27 | SALARY A contains number 9 for both (SI-004). |
| K-043 (proposed) | Annual pay BH is calculated but excluded from gross BI | T01–T36 | The July leave hours and BH amounts are zero, so no current amount differs; the workbook BI formula omits BH while BR-10b describes paid annual leave. |
| K-044 (proposed) | BB-pattern paid-rest eligibility and completion policy | T18 | BB has 210 roster hours; BR-6a candidate rest gap is 38 h. Monthly-staff eligibility and completion policy are not configured in the workbook. |
| K-201 | Public-holiday work | None | N-E for July: the official Jordan 2026 calendar has no national public holiday in July; no holiday hours are recorded. |
| K-202 | Site allowance from البدلات / SITE | T01–T36 | Explicit check passed: البدلات!AL nonzero=0, SALARY BA nonzero=0, and SITE!D has header `بدل` but 0 numeric values; its cells contain job-title text. |

## Synthetic-only cases

K-101, K-102, K-103, K-104, K-105, and K-106 are all **N-E**. The punch workbooks are synthetic and intentionally contain no orphan, reversal, unknown badge, multi-reader, >20-hour span, or quarter-hour rounding behavior.

K-014 is not observed: no July advance grant appears in the `السلف` grant columns. K-019 (fingerprint vs sheet) is not observable because there is no device export. K-020 is not treated as observed because SALARY AU is blank and Friday!AU is zero for all employees.
