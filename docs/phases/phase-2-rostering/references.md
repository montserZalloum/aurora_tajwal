# Phase 2 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 70–82 | §1.4 goals — **G4** "the roster flip is a non-event" | the definition the gate's flip test implements |
| 353–426 | §3.2.3 rostering tables + the `required_hours` enforcement text | every table of `spec.md` §1, the three mechanisms of `PRD-INV-2`, the one stored threshold |
| 920–955 | §3.3 — `PRD-INV-2`, `PRD-INV-3`, `PRD-INV-22` (and the v1.1 note on INV-4) | this phase's invariants |
| 955–969 | §3.4 temporal model | validity time for segments and windows; `Asia/Amman` |
| 1027–1075 | §4.3 template catalog — rows `transition_day`, `holiday_allowance` (`roster_hours_of_day`), `rest_proration` (weeks are Sat–Thu, availability from the employee's own pattern) | the `transition_day` kind; what phase 5 will read from `pattern_day` |
| 1261–1385 | **§5.2 rostering & the المطلوب engine** — 5.2.1 generator, 5.2.2 segments and the flip, 5.2.3 the two projections (pseudocode), 5.2.4 special months, 5.2.5 client roster and variance | the behaviour of `spec.md` §2, quoted |
| 1592–1646 | §5.5.2 rest entitlement — `employed_days`, `roster_hours` PH-inclusive, availability from the employee's own pattern | what `roster_hours` must return and why it is not المطلوب |
| 1646–1691 | §5.5.3 holiday allowance — `roster_hours_of_day` | why `pattern_day` of kind `public_holiday` **carries its hours** |
| 2055–2073 | §6.0 — decision (3) **the day axis stays LTR** | R-4, R-5, R-11 layouts |
| 2113–2129 | §6.3 rostering screens | rows R-1…R-11 |
| 2220–2254 | §7.1 — "المطلوب recomputation after a flip, 456-person cohort, one month, < 2 s" | the performance budget |
| 2452–2528 | §9 — the P2 row, "P2 … is where the previous vendor died" | the gate, verbatim |
| 2613–2686 | §12.1 API sketch — the Rostering block and the two API-level laws | endpoints; **no write path to a projection** |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 124–144 | §4.2 `FR-ROS-1` … `FR-ROS-9` (incl. `3a`, `3b`, `3c`, `5a`, `6a`, `6b`) | the requirement ids every task and test cites |
| 190–208 | §4.5 `FR-FRI-3` (adaptive denominator), `FR-FRI-7`/`FR-FRI-11` (holiday levels), `FR-FRI-12` | why holidays are two-level data; what phase 5 will read |
| 236 | `FR-PAY-14` roster-flip compensation allowance | the optional hook on `flip_event` |
| 289–336 | §5 — `BR-4`, `BR-14`, `BR-17`, `BR-20` (declared standard day — phase 4 reads `pattern_day`), `BR-22`, `BR-24` | the business rules this phase encodes |
| 477–491 | §10 **Group B** `B1`–`B9` | the case-bank tests of `gate.md` |
| 531 | §10 Group E `E10` (168 → 160) | the `ph_adjacent_absence_reduction` hook, asserted in phase 5 |
| 390–419 | §9.1 per-site parameters — the pattern tables per site | seeds (Phosphate A1…F, JPMC M/K/M1–M5, GAS1/GAS2, Golden M/S1/S2/K, Tadamon T/TT/BB, Cementra KK/M, Maint MHD1–19) |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 74–90 (R-1…R-11), line 49 (A-8), build-order table | the rows to wire; R-6 Touch approve/preview |
| `design-guidelines.md` DS-50…DS-53 | RTL page, site colour on row-group headers (DS-53) for R-5/R-11 |
| `app/AGENTS.md` | "PRD §6.0(3) the day axis stays LTR" — already a house rule in the prototype |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Section | What | Where it lands |
|---|---|---|
| §1.4 | المطلوب screen approved as read-only, derived, المطلوب vs actual per contract and month | R-7 stays read-only by construction |
| §3 table | "ربط موظف بنمط لفترة محددة" → **open-ended** and **department-level** assignment | `pattern_assignment.valid_to NULL`, `department_id` |
| §3.1 | the same person in two departments has two rosters and two independent computations | segments are per contract **and** department; المطلوب per contract (`BR-23`) |
| §3.2 | special treatment is a dated window; a calendar month may carry two shift regimes; المطلوب derived day by day | `special_period_adjustment`, PD-9 |
| §5.6 | the flip cut-over question («وين بوقفه ووين بخليه؟») — the prototype did not answer it | R-6 shows the cut-over point before confirm; `flip_event.cutover_moment`, `preview_report` |
| §8 | س6 open (sharper), س7 open (wider) | shipped defaults in README §3 |

## Corpus analysis (evidence)

| Path | What | Use |
|---|---|---|
| `analysis/excel-07-analysis.md` §3.1–3.2 (lines 159–195) | Phosphate July patterns A1…B4, M, T, MM, KK, F with hours per day and المطلوب; the 6-hour Sundays fully decoded: A1 all 58, A2 zero, A3 30, A4 28, B1 58, B3 29, B4 29; monthly A1 table | the `B3` fixture and the generator's expected output |
| `analysis/excel-07-analysis.md` §1.2 (line 55) | المطلوب = sum of the type's template row, month-specific | why the projection is a monthly walk |
| `analysis/excel-07-analysis.md` §4.4 (line 241) | Cementra Other `7_2026` sheet: per-department assignment source | department-level assignment evidence |
| `analysis/verification-analysis.md` lines 81–107 (unit 07/phosphate) | 13 patterns with days/hours; Roster calendar matches the 8 rotating patterns exactly for July | cross-check of the fixture |
| `analysis/verification-analysis.md` lines 186–191 | **KK May ≠ KK July** at the same site | `B2` |
| `analysis/verification-analysis.md` lines 225–240 | GAS1/GAS2 mirror rosters 13×12 / 12×12 with PH 25–30 | `B5` seed; PH days carrying hours |
| `analysis/verification-analysis.md` line 254 | Golden M 21d/168, S1 16×16 = 256, S2 15×16 = 240, K 27×12 = 324 | `B9` |
| `analysis/excel-05-analysis.md` (Maint MP sheet) | client D/N/OFF calendar, "12*2"/"6*1" duty strings, MHD1–19, 24 of 39 on 12×2 | `B6`, the declaration importer |
| `docs/files-sent-from-them/…Phosphate_Salary_7_2026.xlsx` sheet `Roster` (11 × 405; row 2 = dates 2026-01-01 → 2027-02-07) | the 403-day plan | the gate fixture (`api/test/fixtures/p2/phosphate-roster-2026.json`), extracted once with the venv |

## Prototype code to reuse or move

| Path | Use |
|---|---|
| `packages/seed-data/roster.ts` (moved from `app/src/data/roster.ts` in phase 0): `SHIFT_TYPES`, `CYCLES`, `PATTERNS`, `ASSIGNMENTS`, `yearlyPlanDays`, `SPECIAL_MONTHS`, `ROSTER_VARIANCE`, `TRANSITION_DAYS` | seed shapes and the prototype's own (simplified) generator — **replace `yearlyPlanDays` with the real generator; the prototype's 8-day cycle is not Phosphate's 14-day cycle** |
| `packages/seed-data/core.ts`: `HOLIDAYS_2026` with `recognisedBy` per client | holiday seed + recognition rows |
| `app/src/pages/roster/R01…R11*.tsx`, `app/src/pages/admin/A08Holidays.tsx` | the screens to wire; keep layouts and the LTR day axis they already implement |
| `app/src/ui/Trace.tsx` | R-7's breakdown renders as trace steps |
