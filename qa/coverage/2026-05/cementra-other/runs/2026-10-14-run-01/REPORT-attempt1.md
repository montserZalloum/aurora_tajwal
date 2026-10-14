# Cementra Other May 2026 — delta 2 report

Run: `2026-10-14-run-01` · stage 2 · attempt 1 is the verdict basis. The stage stopped after one audit P-2 run; no close or payment occurred.

## Verdict recount

| Verdict | Cases |
|---|---:|
| COV | 9 |
| PART | 3 |
| GAP | 0 |
| N-E | 12 |
| **Total** | **24** |

Recounted directly from [`coverage-matrix-attempt1.csv`](coverage-matrix-attempt1.csv), one row per K-id. No existing GAP was edited.

| Case | Verdict | Class / decision | Evidence |
|---|---|---|---|
| K-006 — rostered overtime | PART | Product candidate G-75 blocked authorization of the exact 402 workbook OT hours. Attendance classified 1,912 basic + 402 OT; unpaid OT makes the money check partial. | [`queue-dispositions`](data/stage2-cemo05-queue-dispositions.csv), [`attendance`](system/attendance.json), [`findings`](findings-attempt1.md) |
| K-007 — concurrent second contract / double shift | COV | All 104 two-person segments used attribution step 1 `work_code`; no wrong/held segment. | [`2-person import`](data/stage2-cemo05-import-2p.json), [`segment read-back`](sql/1791970246488-stage2-cemo05-t5-two-person-segment-readback.txt) |
| K-009 — roster shortfall / blank KK dates | COV | Blank/short source days remain shortfalls; no absence reason or end date was inferred. | [`queue dispositions`](data/stage2-cemo05-queue-dispositions.csv), [`attendance`](system/attendance.json) |
| K-014 — current-month advance recovery | COV | Person-level May current recovery is included in 500 JOD total. | [`payslips`](system/payslips.json), [`SS/advance SQL read-back`](sql/1791971719576-stage2-cemo05-payslip-ss-advance-readback.txt) |
| K-015 — older advance recovery | COV | Old-principal schedules were read back; O02/O04 current plus old recovery is 200 each, O06 current 100. | [`payslips`](system/payslips.json), [`P-2 readiness`](data/stage2-cemo05-p2-preflight.json) |
| K-017 — person-level social security | COV | O02/O04/O06 each have one 290 JOD registered-wage assessment and 21.75 JOD employee share, on the primary slip. | [`payslips`](system/payslips.json), [`SS/advance SQL read-back`](sql/1791971719576-stage2-cemo05-payslip-ss-advance-readback.txt) |
| K-047 — personal-hourly daily wage, no premium | PART | Hour classes and contract rates match the written rule; OT amounts remain unpaid because authorization was blocked. | [`comparison`](compare-attempt1/comparison.md), [`attendance`](system/attendance.json) |
| K-048 — general allowance proration | PART | The supported `worked_days ÷ pattern_days` rule resolves to denominator 31 and matches exact ÷31 to under 0.0001 JOD at 4 dp. BA29/BA31/BA38 are still owner-ruling items. | [`payslips`](system/payslips.json), [`money classifications`](data/stage2-cemo05-money-line-classifications.csv), [`needs register`](needs-register-attempt1.md) |
| K-049 — manual SS list vs 16-day default | COV | The ruling excludes O01/O05/O09/O10 despite 16+ days; none was assessed. | [`payslips`](system/payslips.json), [`P-2 readiness`](data/stage2-cemo05-p2-preflight.json) |
| K-051 — company ledger without person/voucher key | N-E | Workbook-only ledger evidence; no ledger-only amount was loaded as a deduction. | [`setup inputs`](../../reference/setup-inputs.md), [`needs register`](needs-register-attempt1.md) |
| K-052 — daily-sheet rows without a SALARY person | N-E | Five ghost rows / 320 h are retained as workbook-only rows, outside payroll. | [`self-check`](../../reference/self-check.md), [`cases`](../../reference/cases.md) |
| K-053 — daily source rate/allowance conflicts | N-E | Workbook mirror conflicts remain input evidence; SALARY drives payroll. | [`self-check`](../../reference/self-check.md), [`cases`](../../reference/cases.md) |
| K-054 — exact allowance fractions and manual/formula exceptions | N-E | Workbook-only formula/manual exceptions are preserved; see owner rulings in the register. | [`self-check`](../../reference/self-check.md), [`needs register`](needs-register-attempt1.md) |
| K-032 — first/last appearance is not employment date | COV | Explicit placeholder hire dates were used; all contracts start 1 May and stay open-ended. | [`world`](system/world.json), [`hire-date read-back`](data/stage1-e2-hire-dates.json) |
| K-033 — blank scheduled day has no reason | COV | Missing hours remain roster shortfalls; no leave or absence reason was invented. | [`queue dispositions`](data/stage2-cemo05-queue-dispositions.csv), [`attendance`](system/attendance.json) |
| K-035 — raw title/name whitespace and suffix marker | N-E | Reference-only normalization/mapping; no distinct payroll behavior was asserted. | [`world`](system/world.json), [`employees`](../../reference/employees.json) |
| K-201 — official public-holiday work | COV | No site calendar or PH recognition was created; May holiday dates remain ordinary KK days, with zero PH hours. G-64 was not observed. | [`world`](system/world.json), [`attendance`](system/attendance.json), [`comparison`](compare-attempt1/comparison.md) |
| K-202 — site allowance from البدلات | N-E | No `البدلات` sheet or site allowance input exists. | [`cases`](../../reference/cases.md), [`needs register`](needs-register-attempt1.md) |
| K-101 — missing/reversed punch behavior | N-E | Synthetic files have paired, correctly ordered events. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-102 — unknown badge | N-E | No unknown badge exists in the accepted synthetic file. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-103 — duplicate device event | N-E | No duplicate-device event exists in the accepted synthetic file. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-104 — clock jitter | N-E | No jitter case exists in the accepted synthetic file. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-105 — over-20-hour contract segment | N-E | No such segment exists in the accepted synthetic file. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-106 — quarter-hour edge variation | N-E | No quarter-hour boundary variation exists in the accepted synthetic file. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |

## Import, queue, sheets, and P-2

- The O02/O04 file produced 208 events, 104 pairs, and 104 segments. Every segment was assigned by attribution step 1 `work_code`. O02's 30 May S segment from 16:00 to 31 May 08:00 (16 h) went to O02 S, `entry_date=2026-05-30`; O02 P starts 31 May at 08:00. They touch at the boundary. O04 P-end/S-start also touch daily at 16:00. Read-back: [`2-person import`](data/stage2-cemo05-import-2p.json), [`segment SQL`](sql/1791970246488-stage2-cemo05-t5-two-person-segment-readback.txt).
- Full T-5 import passed: 478 unique events, 270 newly inserted, zero quarantined, 239 active attendance pairs. Evidence: [`full import`](data/stage2-cemo05-import-full.json), [`SQL`](sql/1791970254629-stage2-cemo05-t5-full-import-readback.txt).
- One queue read found 51 `unauthorised_overtime` items (402 h) and 22 `roster_mismatch` items. No rest-day, PH-date, conflict, overlap, or ambiguous-attribution item was present. All 73 rows and their dispositions are in [`queue-dispositions.csv`](data/stage2-cemo05-queue-dispositions.csv). The 22 roster items comprise 10 May source/roster comparisons and 12 September open-ended-contract warnings.
- A-17 authorization of exactly 51 contract-day OT items was blocked before POST: `QA-CEMO05-DEPARTMENT-HEAD` could not select the active `QA-CEMO05-SUPERVISOR` requester under the G-29 department-only scope. No authorization row was created and no manual A-13 scope was added. This is the G-75 product candidate in [`findings-attempt1.md`](findings-attempt1.md).
- T-2 materialized 31 open May daily sheets; all 31 were blocked by unauthorized OT. There are zero completed approval instances. The approval chain could not advance; `_snap_sheets_approved` was therefore not created. See [`sheet preparation`](data/stage2-cemo05-daily-sheet-preparation.json) and [`SQL`](sql/1791971370568-stage2-cemo05-t2-sheet-preparation-readback.txt).
- P-2 readiness was read once; the UI had `startEnabled=true` and no blockers. P-2 ran once in audit mode as `QA-CEMO05-PAYROLL`, for May 2026 at the single site/department cell. It completed with 12 contract slips and no halts. It ran while all 31 sheets remained open and zero approval instances were complete; record this as an observation, not a new gap. No close or payment followed. Evidence: [`preflight`](data/stage2-cemo05-p2-preflight.json), [`run`](data/stage2-cemo05-p2-run.json), [`SQL`](sql/1791971591902-stage2-cemo05-p2-one-run-readback.txt).

## Comparison and classifications

The P-2 output is 12 contract-level slips for 10 people. Attendance is 2,314 h total (1,912 basic + 402 OT; zero rest/PH). `compare_hours.py` matches every person-day and contract-day class cell to both the workbook and the written rule. The money comparison has 150 person/category rows (122 match, 28 differ) and 180 contract/category rows (145 match, 35 differ). Difference causes and examples are in [`compare-attempt1/comparison.md`](compare-attempt1/comparison.md) and [`stage2-cemo05-money-line-classifications.csv`](data/stage2-cemo05-money-line-classifications.csv).

G-48 was not reproduced: each enrolled person's 290 JOD registered wage is the SS pot, the system raises `pot_below_actual`, and 21.75 JOD posts once on the primary slip. The five May installments recover exactly 500 JOD: O02 200, O04 200, O06 100, each on the primary P slip. O02 P is −15.8146 JOD but the person-level summed net is +190.1208 JOD; all ten person totals are nonnegative, so INV-12 is not a defect. G-49 was not retested because P-2 ran exactly once. O04 P has 8.40 JOD income tax from the unconfirmed Jordan-2026 workaround (G-28).

## Existing and proposed G-ids

- Existing references: G-23 (classifier/queue seconds), G-28 (tax seed), G-29 (scoped QA accounts), G-48 (SS pot), G-49 (advance recompute), G-50 (SS bounds), G-58 (four-decimal allowance storage), G-59 (Cementra inputs/rulings), G-62 (create-time work-code workaround), G-63 (A-9 dry-run pricing limit), and G-64 (PH overlay).
- Proposed G-75 only: A-17 requester-option scope mismatch between a department-only department head and a supervisor who has legal-entity plus department scope. It prevented all 402 OT hours from being authorized and blocked all daily sheets. It is a candidate for owner review, not a confirmed product claim. The T-7 overview's one `over_16h_person_day` counter with zero list/database rows is classified uncertain and has no proposed G-id.

