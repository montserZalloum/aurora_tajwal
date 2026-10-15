# Case catalogue

Every business situation seen in any client workbook, listed ONCE (K-id). A client-month's run maps its
workbook rows to these K-ids and adds a new K-id only for a situation nobody has seen before.
Each client-month column holds that run's verdict for the situation:
`COV` covered · `PART` partial · `GAP` gap · `N-E` not exercised · `—` not present in that workbook ·
blank = not yet run. Add a column when a client-month starts.

The run's own case IDs (e.g. Phosphate `C06`) stay in its run folder; this file maps them to K-ids.

## Seeded from Phosphate July 2026 (run-01, REAL punches); K-029…K-036 from AMCO July 2026 (run-01, SYNTHETIC); K-037…K-044 from Tadamon July 2026 (run-01, SYNTHETIC); K-045…K-046 from JPMC & Shadeeh July 2026 (run-01, SYNTHETIC); K-047…K-054 from Cementra Other July 2026 (run-01, SYNTHETIC); K-055…K-063 from Cementra May 2026 run-01 (SYNTHETIC); K-064, K-065, K-067 from Golden May 2026 run-01 (SYNTHETIC); Cementra Other May 2026 run-01 (SYNTHETIC) added no K-id; GAS May 2026 run-01 (SYNTHETIC) added no K-id; K-068, K-069 from Maint May 2026 run-01 (SYNTHETIC); K-070…K-073 from Shutdown Apr–May 2026 run-01 (SYNTHETIC)

AMCO verdicts are run-01's ([REPORT](2026-07/amco/runs/2026-10-11-run-01/REPORT.md)); Tadamon verdicts are run-01's after orchestrator review ([REPORT](2026-07/tadamon/runs/2026-10-12-run-01/REPORT.md)); Cementra Other verdicts are run-01's attempt 2 after orchestrator review ([REPORT](2026-07/cementra-other/runs/2026-10-13-run-01/REPORT.md)); JPMC & Shadeeh verdicts are run-01's after orchestrator review ([REPORT](2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/REPORT.md)); `—` = not in that workbook.
Shutdown verdicts are run-01 after orchestrator review ([REPORT](2026-04_05/shutdown/runs/2026-10-15-run-01/REPORT.md)).
Phosphate verdicts are the original run-01 verdicts
([REPORT](2026-07/phosphate/runs/2026-10-04-run-01/REPORT.md) "Per-case verdicts"); several gaps behind
them were fixed afterwards (see [GAPS.md](GAPS.md)) and await the Run-02 rerun.
Cementra May verdicts are run-01's after orchestrator review ([REPORT](2026-05/cementra/runs/2026-10-13-run-01/REPORT.md)); `—` = not in that workbook.

| K-id | Situation | Phosphate 2026-07 (case) | AMCO 2026-07 | Tadamon 2026-07 | JPMC & Shadeeh 2026-07 | Cementra Other 2026-07 | Cementra 2026-05 | Cementra Other 2026-05 | GAS 2026-05 | Golden 2026-05 | Maint 2026-05  | Shutdown 2026-04_05 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---  | --- |
| K-001 | Shift pay, fixed day crew | COV (C01) | — | COV | — | — | — | — | — | COV | —  | — |
| K-002 | Shift pay, fixed night crew, shifts cross midnight | COV (C02) | COV | — | — | — | — | — | COV | COV | —  | — |
| K-003 | Rotating crew: day block then night block | COV (C03) | — | — | — | — | — | — | — | — | —  | — |
| K-004 | Crews with different phase and required monthly hours | COV (C04) | — | — | — | — | — | — | COV | COV | —  | — |
| K-005 | Handover half-shift days (6 h at block start/end) | COV (C05) | — | — | — | — | — | — | — | — | —  | — |
| K-006 | Overtime on a rostered day | PART (C06) | COV | — | COV | COV | PART | COV (G-75 dept-head path) | PART (G-64: K OT on 25–30 May paid as PH basic) | PART (G-64: 9 K OT h → PH) | COV (494 OT rows / 1,444 h via U-140)  | COV |
| K-007 | Concurrent second contract / second shift on the same day (double shift), including a second contract at a different rate | PART (C07) | — | — | — | PART (G-62) | N-E | PART (G-62) | — | — | —  | — |
| K-008 | Work on a rest day | GAP (C08) | see K-030 (Friday work on a Sat–Thu pattern; payroll treatment G-42) | — | COV | COV (Friday at ×1.0) | COV | — | COV | PART (G-80 K rest at OT base) | COV (24 rest dates / 242 h)  | — |
| K-009 | Shortfall: rostered hours not worked, not covered by leave | COV (C09) | — | COV | PART (G-23 stale queue seconds) | PART (G-59 C02 reasons) | — | COV | COV | COV | COV  | COV |
| K-010 | Annual leave within balance | PART (C10) | — | — | PART (G-56 LEAVE-J05) | — | PART | — | — | COV | N-E (no dated annual)  | — |
| K-011 | Annual leave beyond balance (taken > paid) | PART (C11) | — | — | — | — | — | — | — | — | —  | — |
| K-012 | Sick leave | PART (C12) | — | — | N-E (Sick sheet empty) | N-E (Sick sheet empty) | PART | — | N-E (48 h, no dates; G-78) | COV | PART (OR-MAINT-04 ⅓ vs 100 %; balances via SQL, G-83/G-84)  | — |
| K-013 | Personal allowance entered by hand | COV (C13) | — | — | COV | N-E (BB/BC blank) | PART | — | — | — | COV (N15 BB 100; BC bonus via purpose kind; mis-key → G-82)  | — |
| K-014 | Advance granted this month + instalment recovery | COV (C14) | — | N-E | PART (G-49) | PART (G-59 slip allocation) | GAP | COV | COV | N-E | COV (G-49 fixed: 41 instalments on seq 2)  | COV |
| K-015 | Recovery of an older advance only (opening balance) | GAP (C15) | — | GAP (G-49) | PART (G-49) | PART (G-59 slip allocation) | GAP | COV | — | N-E | COV (BM as older advance)  | — |
| K-016 | One-off other deduction | N-E (C16) | — | — | — | N-E | — | — | — | COV | PART (OR-MAINT-01/02)  | COV |
| K-017 | Social security 7.5 % at ≥ 8 attendance days | COV (C17) | — | PART (G-48) | PART (G-56 SS inputs) | COV | COV | COV | COV | COV | PART (input: profile full_salary; 3 typed BK need SS override)  | COV |
| K-018 | Paid in cash, not bank | PART (C18) | — | PART (no payment run) | — | — | — | — | — | — | —  | COV |
| K-019 | Fingerprint and sheet disagree on a day | COV (C19) | — | N-E | N-E | — | — | — | — | N-E | —  | — |
| K-020 | Monthly (شهري) pay with Friday ratio | PART (C20) | — | N-E | PART (G-55) | — | PART | — | — | PART (G-55: D06 ratio 1) | PART (G-55: N12, N18)  | — |
| K-021 | Daily (يوميات) pay on fixed non-crew patterns | PART (C21) | — | — | COV | see K-047 | PART | — | — | PART (G-64, G-80) | —  | — |
| K-022 | Flat 8 h × every day pattern, no fingerprint at all | GAP (C22) | — | — | — | — | — | — | — | — | —  | — |
| K-023 | Zero hours all month, blank cells → net 0 | COV (C23) | — | COV | — | — | — | — | — | COV | —  | — |
| K-024 | Zero hours with typed zeros → SS still deducted → negative net | COV (C24) | — | — | — | — | — | — | — | — | —  | — |
| K-025 | One person's special pay formula (rest day ×1.5 instead of ×1) | GAP (C25) | — | — | — | — | — | — | — | — | —  | — |
| K-026 | Conflicting source records for one day (sick and annual) | PART (C26) | — | — | — | — | — | — | — | — | —  | — |
| K-027 | SS threshold counts typed zeros and stops at day 30 (workbook quirk) | N-E (C27, workbook-only) | — | N-E (workbook-only) | — | — | — | — | — | N-E | —  | — |
| K-028 | Remaining-advance balance includes future instalments (workbook quirk) | N-E (C28, workbook-only) | — | PART (G-49) | — | — | — | — | — | — | —  | — |
| K-029 | Overtime decided by check-out time bands (19:00 ⇒ 2 h, 20:00 ⇒ 3 h; night 07:00/08:00) | — | PART (A25 edge, G-46) | — | — | — | — | — | — | — | —  | — |
| K-030 | Every Friday hour billed as "OT Holiday" | — | PART (G-40 workaround; payroll G-42) | — | — | COV (×1.0, no premium) | COV | — | — | — | —  | — |
| K-031 | Signed daily-sheet notation (6.3 = 6 h 30) and signed total differ from the consolidation (workbook-only) | — | N-E (G-47) | — | — | — | — | — | — | — | —  | — |
| K-032 | First/last appearance mid-month with no employment dates | — | PART (G-45) | PART (G-51) | PART (G-56) | PART (G-59) | COV | COV | COV | COV | —  | COV |
| K-033 | Blank person-day with no reason (absent / not employed / missing entry) | — | COV (G-44 UX) | COV | PART | PART (G-59) | COV | COV | — | — | —  | COV |
| K-034 | Daily job code differs from the monthly category (HK billed as SV) | — | N-E (G-45) | — | — | — | — | — | — | — | —  | — |
| K-035 | Category/name text inconsistencies (case, trailing spaces) | — | PART | COV | COV | COV | — | N-E | — | N-E (company name in the department field; K-066 folded) | N-E  | COV |
| K-036 | Short partial day without a recorded reason | — | COV | — | — | COV | — | — | — | — | —  | — |
| K-037 | Two rosters in one workbook disagree (SALARY pattern vs the SITE sheet) for the same person | — | — | N-E (workbook-only) | — | — | — | — | — | — | N-E  | — |
| K-038 | Manual OT money with no OT hours | — | — | PART (G-52) | — | — | — | — | — | — | —  | — |
| K-039 | SS-qualifying person with no registered SS wage (not enrolled, 0 deducted) | — | — | COV | N-E | N-E | — | — | — | — | —  | COV |
| K-040 | Workbook formulas read another person's side-sheet row (workbook-only) | — | — | N-E (workbook-only) | — | — | — | — | — | — | —  | — |
| K-041 | Attendance type (نوع الدوام) blank for everyone | — | — | COV | — | — | — | — | — | — | —  | — |
| K-042 | Two people share one employee number | — | — | COV | — | — | — | — | — | N-E | —  | — |
| K-043 | Annual-leave pay computed but left out of gross (workbook-only) | — | — | N-E (workbook-only) | — | — | — | — | — | — | —  | — |
| K-044 | Personal 5-on/2-off pattern under all-or-prorate (paid-rest eligibility) | — | — | PART (G-53) | N-E | — | — | — | — | — | —  | — |
| K-045 | Daily wage at a fixed site rate (14 JOD per 8 roster hours) with flat 1 JOD/h OT and rest-day work | — | — | — | PART (G-54) | — | — | — | PART (G-64; G-54 set, not exercised; G-63) | — | —  | — |
| K-046 | Monthly pattern with paired rest days (M1) and weekly paid rest under BR-6a | — | — | — | PART (G-55) | — | — | — | — | — | —  | — |
| K-047 | Daily wage at a personal hourly rate per contract; every hour (OT, Friday) at ×1.0, no premium | — | — | — | — | COV | — | COV | — | — | —  | GAP (G-86) |
| K-048 | General allowance prorated by days with basic work ÷ 26 (Friday-only days excluded) | — | — | — | — | COV (G-58 precision on a split) | PART | PART (BA rulings) | — | N-E | —  | — |
| K-049 | Manual SS list disagrees with the 16-day default (3 qualifying people not charged) | — | — | — | — | PART (G-59) | COV | COV | COV | — | —  | — |
| K-050 | *Withdrawn* — the Cementra «1» twin rows proved to be concurrent contracts (K-007), not dated rate changes | — | — | — | — | — | — | — | — | — | —  | — |
| K-051 | Company-wide advance ledger with no person key or voucher; recovery only in the salary sheet (workbook-only) | — | — | — | — | N-E (workbook-only) | — | N-E | N-E (workbook-only) | — | N-E  | — |
| K-052 | Daily-attendance rows with no salary row (ghosts, 280 h) (workbook-only) | — | — | — | — | N-E (workbook-only) | — | N-E | — | — | —  | — |
| K-053 | Daily source sheet's rate/allowance/name disagree with SALARY (workbook-only) | — | — | — | — | N-E (workbook-only) | — | N-E | — | — | —  | — |
| K-054 | Allowance formulas unrounded while the corpus says 2 dp (workbook-only) | — | — | — | — | N-E (workbook-only) | — | N-E | — | — | —  | — |
| K-055 | Weekly rest qualification, minimum 3 qualifying days | — | — | — | — | — | PART (G-55) | — | — | — | —  | — |
| K-056 | Eid holiday-allowance eligibility, cutoff window, and work stacking | — | — | — | — | — | PART (OR-11) | — | — | COV | —  | — |
| K-057 | Signed salary differences / فروقات | — | — | — | — | — | COV | — | — | PART (G-79 tax base) | PART (G-79 tax base)  | — |
| K-058 | Repeated name, distinct row/employee number, outside totals | — | — | — | — | — | N-E (OR-01) | — | — | N-E | N-E  | — |
| K-059 | Payment-channel summary defects | — | — | — | — | — | N-E (workbook-only) | — | N-E (workbook-only) | — | —  | — |
| K-060 | Sick-pay denominator hard-coded to 240 | — | — | — | — | — | N-E (workbook-only) | — | N-E (workbook-only) | — | —  | — |
| K-061 | Deleted social-security formula cells | — | — | — | — | — | N-E (workbook-only) | — | — | N-E | N-E  | — |
| K-062 | Abandoned Sheet1 payroll copy | — | — | — | — | — | N-E (workbook-only) | — | N-E (workbook-only) | — | N-E  | — |
| K-063 | Row-90 audit and hour controls | — | — | — | — | — | N-E (workbook-only) | — | — | N-E | —  | — |
| K-064 | Manual Eid allowance block (48 h) with no PH markers, Friday 29 inside Eid paid twice (F5 + block) | — | — | — | — | — | — | — | — | N-E (workbook-only, FR-FRI-8 / SI-029…047; system pays 40 h on the 25–30 calendar, PD-573) | —  | — |
| K-065 | Deleted salary class/premium formulas (OT, rest, PH columns) leave worked hours unpaid | — | — | — | — | — | — | — | — | N-E (workbook-only, SI-001…018; 143 OT h / 786.96 JOD unpaid in the file) | —  | — |
| K-067 | Hand-typed gross on a person with zero attendance | — | — | — | — | — | — | — | — | COV (P-7 line, PD-430; D14 274.78) | —  | — |
| K-068 | Client-calendar PH block (25–30 May) overlaid on monthly cycle patterns, PH on scheduled days only, rest stays rest | — | — | — | — | — | — | — | — | — | COV (all 42; PD-66/PD-573)  | — |
| K-069 | Duplicate daily grid (Friday sheet) disagrees with the salary sheet | — | — | — | — | — | — | — | — | — | N-E (workbook-only: N05 31 May, N37 7/9 May)  | — |
| K-070 | One free-date payroll cycle across April and May, followed by one P-12 settlement | — | — | — | — | — | — | — | — | — | — | GAP (G-86) |
| K-071 | Flat-cycle daily-wage pay at day rate ÷ 12 for a 12 h standard day, without premiums | — | — | — | — | — | — | — | — | — | — | COV |
| K-072 | Personal daily rate entered on contract and applied through the cycle | — | — | — | — | — | — | — | — | — | — | COV |
| K-073 | Per-person advances recovered once through the cycle settlement | — | — | — | — | — | — | — | — | — | — | COV |


## Device-behaviour situations (need REAL punches)

Only exercisable with a real device export. Phosphate July is the only one; SYNTHETIC runs mark these N-E.

| K-id | Situation | Phosphate 2026-07 | AMCO 2026-07 | Tadamon 2026-07 | JPMC & Shadeeh 2026-07 | Cementra Other 2026-07 | Cementra 2026-05 | Cementra Other 2026-05 | GAS 2026-05 | Golden 2026-05 | Maint 2026-05  | Shutdown 2026-04_05 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---  | --- |
| K-101 | Missing IN or OUT punch (orphan / unpaired) | COV (run-01 T-6/T-7) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E  | N-E |
| K-102 | Reversed In/Out state on a pair | COV (run-01 E04/E39 corrections) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E  | N-E |
| K-103 | Unknown badge, mapped after import | COV (run-01 E-4; PD-723 since) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E  | N-E |
| K-104 | One badge read by two devices/readers | COV (fix-retest S3) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E  | N-E |
| K-105 | Span over 20 hours | COV (run-01 delta-6) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E (2 synthetic 24 h spans)  | N-E |
| K-106 | Clock times between quarter-hours (rounding) | COV (PD-697 exact seconds) | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E | N-E  | N-E |

## Known but not yet seen in any workbook

| K-id | Situation | Cementra 2026-05 | Cementra Other 2026-05 | GAS 2026-05 | Golden 2026-05 | Maint 2026-05 | Note  | Shutdown 2026-04_05 |
| --- | --- | --- | --- | --- | --- | --- | ---  | --- |
| K-201 | Work on a public holiday | PART | COV (ordinary KK day) | PART (shift PH work COV at ×1.5 on C÷required; G-77 29→30 May night split; G-64 on K) | COV (M D06–D09 and S1 D05 PH work ×1.5, allowance stacked per PD-573; G-64 on K) | COV (133 PH dates / 1,215.5 h) | N-E | Phosphate July had none (column AO all 0). AMCO July: not the same thing — its `OT Holiday` rows are all Fridays (K-030); no public holiday in July. Tadamon July: none (N-E). JPMC & Shadeeh July: none (N-E). Cementra Other July: none (N-E).  |
| K-202 | Site allowance from the allowances sheet (`البدلات`) | N-E | N-E | — | N-E | N-E | N-E | Phosphate's sheet is wired but all zero. Tadamon July: `البدلات` all zero and `SITE` column D holds job titles, not allowances (N-E). JPMC & Shadeeh July: no `البدلات` sheet; SALARY column D general allowance (9 people) and BB personal (J21) entered on E-3 → COV. Cementra Other July: none (N-E).  |
