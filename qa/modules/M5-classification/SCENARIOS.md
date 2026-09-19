# M5 — Classification · scenario catalog

Baseline **`QA-BASELINE-1`** (`8010a27`). Rules are `M5-R-*` in `RULES.md` (166 rules, sections A–N). Open items are `QA-nn` in `qa/OPEN-QUESTIONS.md`; this module's own are `QA-113`…`QA-131` (§J of that file), minted here directly.

**Expected results come from the sources named in each scenario's rule rows — never from the running application.** Where reading the code at the baseline predicts a different outcome, the scenario says so under *Predicted at baseline*; that prediction is a hypothesis for the tester, not an expected result. Numbers on the wire are **integer seconds** (`43200`=12h, `21600`=6h, `28800`=8h); screens render hours through the `hours` string the API carries — both are stated wherever a screen participates.

## 0. Conventions

- **Levels**: `API` (HTTP through the test harness or curl) · `DB` (owner-role SQL) · `UNIT` (`@tajwal/contracts` schemas or the pure engine functions `firstPass` / `compute` / `check`) · `UI` (browser walk — `browser-walk-mechanics`; manual/Playwright where noted) · `OPS` (seed / perf scripts, clock).
- **Envelope**: every non-2xx response carries `{code, message_ar, message_en, details, trace_id}` (M1-R-O1) — stated once here, implied everywhere below.
- **Clock**: `FX-CLOCK` unless a scenario says otherwise. Business "today" is Asia/Amman (`platform/time.ts`).
- **Tenancy**: every by-id classification route carries a tenancy variant — a session `asStaffOf(LE-2)` against an LE-1 id → **404**, never 403; list-shaped reads → `rows: []`, `total_row_count: 0` (`M5-R-I4`). Stated once; repeated only where a scenario's own point is tenancy.
- **Runs**: the seed writes NO classification (`M5-R-N5`), so every seed-based scenario begins with `POST /classification/run?scope=…&ref=…&period=…` as `qa.pay` (or `qa.super`) unless a writer trigger is the scenario's own subject.
- **Buckets** are written `basic / overtime / rest / holiday` in that order, plus `ph_allowance` and the `authorised / unauthorised` halves of overtime where they matter.
- **Oracle tiers**: `T1 grid:<unit>` = the workbook formula's own per-day expected buckets in `api/test/fixtures/corpus/<unit>/grid.json`; `T1 unit` = a verification-unit report number with no grid; `T1-authored` = `api/test/fixtures/p4/*.json` (PRD-arithmetic the build itself labels authored); `none — spec-derived` / `none — meeting-derived` / `none — measured` as in `RULES.md`.
- **Numbering**: sections mirror `RULES.md`'s letters. A 001–012 · B 013–018 · C 020–039 · D 040–055 · E 056–064 · F 065–074 · G 075–091 · H 093–098 · I 100–109 · J 110–119 · K 120–130 · L 131–139 · M 140 · N 141–144. §M's rows are regression cross-references folded into the scenario that owns each class; one dedicated scenario (`M5-S-140`) covers the class `RULES.md` §M12 names.

## 1. Shared fixtures (`FX-*`)

Built on the seed at `8010a27` unless marked "in-file fixture only" (a test-time factory the real seed never runs) or "owner SQL / factory".

| Id | Content | Built by |
|---|---|---|
| `FX-SYS` | The seeded ACTIVE system rule set v1, effective `2026-01-01` open-ended (P4-FIX-11's normalised window), carrying the template defaults for the seven kinds: `classification_source {source: roster_comparison, standard_day_hours: null}` (template **v1** — no key at all, `M5-R-H8`), `midnight_ph {split_at_midnight, overtime_first}`, `ot_authorization {required}`, `ot_rule {variant multiplier 1.25, basic_hourly '1.0000', premium_denominator '1.0000'}`, `rest_day_multiplier 1.5`, `ph_multiplier 1.5`, `qualifying_day any_basic_hours`; `queue_sla` default (blocking = `unauthorised_overtime`, `negative_rest_gap`, + phase 5's three). `legal_entity.ot_authorization_gate_from = 2026-01-01`. | `pnpm db:seed` (`api/db/seed/system-rule-set.ts`, `rule-parameters.ts` flavor `system`) |
| `FX-PROFILES` | The four DRAFT site profiles (never activated, never applied by the seed): PHOSPHATE (rest 1.25, PH 1.5, standard day null), MAINT (rest **1.0**, PH **disabled**), GOLDEN (rest 1.0, PH disabled, `ot_rule.base_override 290`), SHUTDOWN (`standard_day_hours '12.0000'`, `holiday_allowance` disabled, `rest_proration` disabled). `site.profile_id`: JPMC→PHOSPHATE, GLD→GOLDEN, SHD→SHUTDOWN; the other five sites none. To make a profile LIVE a scenario forks the system set and `apply(profile, site)` (M1-R-G2, `rules.site_profile.apply`, then completeness → dry run → activate as a different actor) — or, cheaper, authors the one rule it needs on a fork (the 16-Sep walk's method). | `pnpm db:seed` (`site-profiles.ts`, `p1/org.ts` L60–64); the apply path is M1's |
| `FX-WIT-MAY` | The May 2026 Cementra witness (P4-FIX-11, `api/db/seed/p3/historical.ts`): department `CEM-D05` («الخدمات المساندة»), عتويل (job number 82401) with two simultaneous A2 contracts — one **timed manual crossing** `2026-05-24 18:00 → 05-25 06:00` (Asia/Amman; `punch_pair` with NULL event ids, `crosses_midnight` generated) onto **عيد الاستقلال 2026-05-25** (seeded `HOLIDAYS_2026`, recognised by commercial contract `CL-01`), plus totals-only days on shared dates (05-24 and 05-26 on both contracts). 4 records. Measured after a run at `c352b3b`: OT 1.92 h; 3 `unauthorised_overtime` items with the gate on; one `midnight_ph_choice`; person-day 05-24 = 20 h (12 h statutory OT), 05-26 = 16 h (8 h). | `pnpm db:seed` |
| `FX-WIT-JUL` | The July 2026 JPMC witness: `JPMC-D01`, A4's cross-site man, three totals-only days. | `pnpm db:seed` |
| `FX-AUG` | The seeded August 2026 month (`p3/month.ts`): ~259 contracts, `شفتات` contracts rotating day (07:00) / night (**18:00**, timed punches, crossing midnight) shifts; one contract's 31 Aug FORCED into a night into 1 Sep; real out-of-roster days; rounding applied by the seed's `roundPayable()`. **No PH in August 2026 on the seeded calendar** (`HOLIDAYS_2026`: 08-26 المولد النبوي — one day; check the department's rostered nights against it). | `pnpm db:seed` |
| `FX-GRID-<unit>` | The five corpus grids loaded as a classification world: contracts per row (`attendance_type`, `pattern` → a personal/site pattern with the grid's `template_days`), one `attendance_record` per non-blank day cell with `payable_seconds = actual_hours × 3600` (fractional hours → exact seconds, e.g. 3.47 h = 12,492 s), **no instants** (totals-only), the PH cells as `public_holiday` pattern days. `cases/d/*` and the P4-T01 extractor controls build exactly this shape from `grid.json`. Units: `05-cementra-main` (61 rows), `05-cementra-other` (12), `05-gas` (17), `07-jpmc-shadeeh` (27), `07-phosphate` (40). | in-file fixture only (`cases/d/*` loaders; `api/test/fixtures/corpus/index.ts`) |
| `FX-PH-NIGHT` | `api/test/fixtures/p4/ph-crossing-night.json`: (a) `next_day_is_ph` — entry 2026-05-24 (work, R 12 h), punch 18:00 → 05-25 08:00 (A 14 h, 6 h inside the PH); (b) `entry_day_is_ph` — entry 2026-05-30 (PH cover carrying R 12 h), punch 18:00 → 05-31 08:00 (A 14 h, 6 h before midnight). | `api/test/fixtures/p4/index.ts` |
| `FX-AUTH` | `api/test/fixtures/p4/authorisation-cases.json`: `no_cover` (4 h OT, 2026-07-10), `partial_cover_with_ceiling` (department cover 10 h over 4/4/4 h on 07-10/11/12), `department_not_required`, `before_gate` (2026-05-31 with gate 2026-06-01), `after_gate_needs_cover` (2026-06-02). | same |
| `FX-STD` | `api/test/fixtures/p4/standard-day-cohort.json`: 40 مقطوع contracts at `P4SD-SHD`, no assignments, 2026-08-01 = 14 h then 12 h × 26 days, no record 28–31; `standard_day_hours = 12`. | same |
| `FX-PD` | `totals-only-day.json` (two 8 h contracts, no instants, 2026-05-14) and `overlapping-timed-records.json` (06:00–14:00 + 13:00–21:00 on 2026-07-14 = 1 h overlap; the 06–12 + 13–19 control on 07-15). | same |
| `FX-ACC` | One staff session per role, `qa.<role>` — as M1/M3: `qa.super`, `qa.pm`, `qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.hr`, `qa.pay`, `qa.audit`, `qa.entry`, external `qa.rep`. Classification holders (`matrix.ts` L1474–1486): `run.execute` = `qa.super`, `qa.pm`, `qa.pay`; `midnight_ph.decide` = those three + `qa.hr`. | owner SQL / `seedUser()` |
| `FX-LE2` | M1's second legal entity with one contract, one record, one run — for the 404/empty tenancy variants. | owner SQL / factory |
| `FX-CLOCK` | Fake clock pinned to `2026-09-17T09:00:00+03:00`. A rule-set activation stamps `effective_from = today()` (M1's `QA-83`) — scenarios that activate a fork must date their records ON or AFTER the fake today, or use the seed's already-normalised set. | harness |

### Coverage checklist — every item of the brief visibly covered

| # | Item | Scenario(s) |
|---|---|---|
| 1 | Attendance input → classification result (every `(R, A)` shape) | S-001…S-007, S-120…S-126 |
| 2 | Roster-aware classification (day grain, override first, PH conversion) | S-004, S-008, S-009, S-131 |
| 3 | Entry-day rule (BR-5) and shifts crossing calendar boundaries | S-011, S-032, S-088 |
| 4 | Normal workday / rest day / Friday / public holiday | S-001, S-002, S-003, S-005, S-006, S-122 |
| 5 | Absence, missing punches, zero vs blank | S-007, S-010, S-135 |
| 6 | Partial attendance, over-long spans, overnight shifts | S-001 (A<R), S-012, S-032, S-033 |
| 7 | Shutdown / BR-20 standard day | S-013…S-018 |
| 8 | Midnight/PH: both orientations, bucket_source, choice, decision, supersession, pricing | S-020…S-039 |
| 9 | Authorised/unauthorised OT: gate date, three policies, ceilings, revocation, eligibility, close-blocking | S-040…S-055 |
| 10 | Multipliers, person deals, per-type grid, qualifying day, BR-3/INV-16, tags, exempt cohort | S-056…S-064 |
| 11 | Multi-contract person-day, 16h/24h, time_overlap vs day_sum_only, merge, statutory bound | S-065…S-074 |
| 12 | Employee/contract/site changes, roster flips, holiday changes, authorisation changes (triggers) | S-075…S-091 |
| 13 | Overrides (the midnight decision; hour-class override gap; payroll line overrides as the D6 path) | S-034…S-037, S-139 |
| 14 | Ambiguous or invalid input (422s, halts, corrupted cover, no rule set) | S-084, S-087, S-100…S-105 |
| 15 | Conflicting roster vs attendance evidence (client declaration ignored; T-13 is D4's) | S-131 |
| 16 | Thresholds and boundary values (A=R, A=R+1s, 16h/16h+1s, 24h+1s, gate date strict, threshold strict, ceiling exact, PH tail 0 s) | S-001, S-042, S-044, S-045, S-054, S-066, S-067, S-025 |
| 17 | Downstream effects into payroll (stored rows, no re-run, no pricer, ph_allowance, absence predicate, close blocking) | S-131…S-139 |
| 18 | Every outcome/code supported (buckets, roster kinds, sources, split sources, trigger kinds, run statuses, halts, policy notes, queue kinds, check kinds) | S-093…S-098, S-106…S-109 |
| 19 | Historical defects already recorded (PD-346…352, FIX-06…17) | §M cross-references + S-140 |
| 20 | M3 → M5 handovers (M3-S-143 clauses, M3-S-114 block, M3-S-018/QA-67, M3-S-112 recognition) | S-008, S-009, S-017, S-031, S-131 |
| 21 | Permissions, tenancy, envelope, screens | S-100…S-119 |
| 22 | Workbook / verification-script / authored / spec-only oracle tiers named on every scenario | `Oracle` field throughout; tallied in `SELF-REVIEW.md` §3 |

---

## A. Inputs and the identity (BR-1)

### M5-S-001 · The identity on a work day, at the boundary: `A < R`, `A = R`, `A = R + 1 s`, `A > R` — basic = MIN, overtime = the excess
- **Rules**: M5-R-A1, M5-R-A2, M5-R-A3, M5-R-M12
- **Preconditions**: `FX-SYS`; a contract on an 8 h work pattern (`SH-D8`, any Cementra department); session `qa.pay`
- **Fixture**: four records (manual from-to, totals-only or timed — all four shapes classify identically): `payable_seconds` 25,200 (7 h), 28,800 (8 h), 28,801, 39,600 (11 h) on four work days
- **Actions**: `POST /classification/run?scope=contract&ref=<id>&period=2026-09`; `GET /classification/day?record=<each>`
- **Expected UI**: T-1 day detail for each cell: أساسي 7.0 · إضافي 0.0 / … / أساسي 8.0 · إضافي 3.0 (`hours` strings); the crossing marker absent
- **Expected calculation**: 25200/0/0/0 · 28800/0/0/0 · 28800/**1**/0/0 · 28800/10800/0/0 — every row `basic + overtime + rest + holiday = actual`
- **Expected API**: `200` run `{run_id}`; run row `record_count 4, changed 4, halted 0`; each day row `roster_day_kind: work`, `roster_seconds: 28800`, `midnight_split_applied: false`, `standard_day_applied: false`, `qualifies_as_worked_day: true` (basic > 0)
- **Expected DB**: four `day_classification` rows satisfying `day_classification_continuity`; `authorised + unauthorised = overtime` (the split itself is §D: with the seed's gate `2026-01-01` and no cover every OT second is `unauthorised`)
- **Oracle**: **T1 `grid:07-jpmc-shadeeh`** day 2026-07-25 of row 28 (R 8, A 11 ⇒ 8 / 3) and any A=R cell (1,385 of them across the grids); the 1-second boundary is spec-derived
- **Variants**: (a) fractional hours as exact seconds — `grid:05-gas` row 28 day 17: A 8.77 h = 31,572 s on R 12 h ⇒ basic 31,572 / OT 0; (b) the same four days under `attendance_type = يوميات` and `= شفتات` contracts ⇒ identical buckets (M5-R-A7, `cases/d/d7-*`)
- **Cross-module**: D4 supplies `payable_seconds` (rounded per `rounding.applied_at` — a device 7h58m rounded to 8h is D4's number; M5 asserts only that `actual_seconds = payable_seconds`)

### M5-S-002 · A rest cover with hours ⇒ the whole day is rest-day work; a rest cover without hours ⇒ no row at all
- **Rules**: M5-R-A1, M5-R-A6
- **Preconditions**: `FX-SYS`; a contract whose pattern has a rest day (Friday on `CEM-D8-A`)
- **Fixture**: one **accepted** out-of-roster record on a rest Friday, `payable_seconds 21600` (6 h) — accepted so the payable is not withheld (M5-S-010 is the unaccepted twin); no record on the next rest Friday
- **Actions**: run the contract-month; `GET /classification/day?record=` for the first; `GET /classification/summary?contract=&period=`
- **Expected UI**: T-1 cell shows راحة 6.0 in the day detail; the empty rest Friday is a blank cell (no day read, `t01-day-detail` «a blank cell never requests»)
- **Expected calculation**: 0 / 0 / 21600 / 0; the second Friday contributes nothing to any total
- **Expected API**: day row `roster_day_kind: rest`, `roster_seconds: 0` (a real cover of zero, not null); summary `rest_day.seconds = 21600`, `total_row_count` counts only records
- **Expected DB**: exactly one `day_classification` row for the two Fridays
- **Oracle**: **T1 `grid:07-phosphate`** — 27 «rest worked» cells (e.g. rows on B1/B2 with hours on a rest day ⇒ `expected.rest_day = A`) and 438 «rest unworked» cells with no row; **T1 `grid:07-jpmc-shadeeh`** 21 rest-worked cells
- **Variants**: (a) `roster_seconds` must be `0`, never `NULL`, for a rest cover (PD-349's split — M5-R-A5; `day-input.spec.ts` «a real cover, never null»); (b) a `rest` cover carrying non-zero seconds (owner SQL corruption of `pattern_day`) ⇒ the run halts with the named "corrupted read" 500, not a classified row
- **Cross-module**: D3 owns which weekday is rest (M3-S-013); D4 owns acceptance (S-010)

### M5-S-003 · A recognised public holiday worked ⇒ the whole day is holiday, `ph_allowance 0`; unworked ⇒ an all-zero row with `ph_allowance = the day's own pattern seconds`
- **Rules**: M5-R-A1, M5-R-A5, M5-R-A9
- **Preconditions**: `FX-SYS`; a contract on `CEM-D8-A` covering `2026-05-25` (عيد الاستقلال — a converted PH pattern day carrying 8 h, M3-S-111)
- **Fixture**: contract X: record on 05-25 `payable_seconds 43200` (12 h); contract Y (same pattern): record on 05-25 with `payable_seconds 0`; contract Z: NO record on 05-25
- **Actions**: run the department-month 2026-05; read the three
- **Expected UI**: X's cell: عطلة 12.0; Y's cell: an all-zero day detail with بدل عطلة 8.0; Z: blank
- **Expected calculation**: X 0 / 0 / 0 / 43200, `ph_allowance 0`; Y 0 / 0 / 0 / 0, `ph_allowance 28800`; Z no row
- **Expected API**: X and Y `roster_day_kind: public_holiday`, `roster_seconds: 28800` (the CARRIED work seconds, M5-R-A5); summary `holiday 43200`, `ph_allowance 28800`
- **Expected DB**: `holiday_seconds = actual_seconds` on X; the continuity CHECK ignores `ph_allowance_seconds`
- **Oracle**: **T1 `grid:05-gas`** row 28 days 25 (3.47 h) and 30 (12 h) — `expected.holiday = A`, basic 0; **T1 `grid:05-cementra-main`** 38 worked-PH cells and 196 unworked-PH cells (`expected` all zero); the CARRIED `roster_seconds 28800` on a PH day is **spec-derived** (every corpus PH cell is `roster_hours: null`, M5-R-K3)
- **Variants**: (a) FR-FRI-7 / case E2 — the customer PAYS the allowance on a WORKED PH (48 h + 14 h × 1.5, Hussam); the row's `ph_allowance 0` on X is what `QA-123` records; the allowance itself is D6's (`holiday-allowance.ts` reads pattern seconds, not this column — M5-S-133); (b) Y's zero row is the INV-7 absence witness on a PH: it exists, `qualifies_as_worked_day false`
- **Cross-module**: D3 (the PH conversion, M3-S-111/S-114 — the seeded calendar lacks `2026-05-26`), D6 (the allowance)

### M5-S-004 · `transition_day_override` beats the covering segment — a flip's transition day classifies against the override's seconds, not the pattern's
- **Rules**: M5-R-A4, M5-R-A5
- **Preconditions**: `FX-SYS`; M3's `FX-PHOS` contract on `A1`; a confirmed `split_at_handover` flip effective on a work day (M3-S-063: the transition day carries 6 h + 6 h = 43,200 s by override while the outgoing pattern's own day was 12 h — and a `double_shift` variant carries 24 h)
- **Fixture**: a record of 12 h on the transition date; the flip confirmed BEFORE the run
- **Actions**: run the contract-month; read the day; `GET /traces/{trace_id}`
- **Expected UI**: the trace's `input` step names `transition_day_override#…` as the roster source (T-1 «لماذا هذا الرقم؟»)
- **Expected calculation**: under `split_at_handover` (6+6 = 12 h): 43200 / 0 / 0 / 0; under `double_shift` (24 h override): basic 43200 / OT 0 (A 12 h < R 24 h)
- **Expected API**: day row `roster_seconds` = the override's seconds; the trace `input.from` = `transition_day_override#<id>`
- **Expected DB**: `input_hash` differs between "override present" and "override absent" (M5-R-G2)
- **Oracle**: none — spec-derived (spec §2.1 L137; M3-S-063's measured 43,200 s is a walk number)
- **Variants**: confirming the flip AFTER the first run ⇒ a `roster_change` run reclassifies the date (M5-S-080)
- **Cross-module**: D3 owns the override's arithmetic (M3-R-E*)

### M5-S-005 · A Friday is nothing special to classification — it is whatever the pattern says (rest on `CEM-D8-A`; work on May's `KK`; a PH inside the Eid block)
- **Rules**: M5-R-A1, M5-R-L7
- **Preconditions**: `FX-SYS`; three contracts: (a) `CEM-D8-A` (Friday rest), (b) M3's `FX-KK` in-file pattern (May 2026: 31 work days, Friday a work day), (c) a Maint-style pattern with PH on 25–30 May (Friday 29 May a PH)
- **Fixture**: 8 h on Friday 2026-05-08 for (a) and (b); 8 h on Friday 2026-05-29 for (c)
- **Actions**: run; read the three
- **Expected UI**: (a) راحة 8.0; (b) أساسي 8.0; (c) عطلة 8.0
- **Expected calculation**: (a) 0/0/28800/0; (b) 28800/0/0/0; (c) 0/0/0/28800
- **Expected API**: `roster_day_kind` rest / work / public_holiday respectively
- **Expected DB**: as calculated
- **Oracle**: **T1 `grid:05-cementra-other`** (`KK` May — 372 work cells, zero rest: Fridays are work days, M3-S-023); **T1 `grid:05-cementra-main`** Friday 29 May PH cells; (a) is the seeded pattern (spec-derived)
- **Variants**: FR-FRI-8's "no double-dip" (a Friday inside the PH span leaves the week count) is D6's rest-proration reading of `roster_day_kind`, not a classification fact
- **Cross-module**: D6 (BR-6a reads the day kinds; `qualifies_as_worked_day` per row)

### M5-S-006 · An unassigned day (no pattern covers the date, no standard day) is rest-day work — and `roster_seconds` is NULL, `roster_day_kind = unassigned`
- **Rules**: M5-R-A1, M5-R-A5, M5-R-B1
- **Preconditions**: `FX-SYS`; a contract with an assignment segment that ENDS on 2026-09-15 (M3-S-045 close mid-month); no profile applied (standard day null)
- **Fixture**: an accepted out-of-roster record of 10 h on 2026-09-20
- **Actions**: run the contract-month 2026-09; read the day
- **Expected UI**: T-1 shows راحة 10.0 (the cell is out-of-roster marked by D4)
- **Expected calculation**: 0 / 0 / 36000 / 0; `standard_day_applied false`
- **Expected API**: `roster_day_kind: unassigned`, `roster_seconds: null`, `midnight_split_applied: false`
- **Expected DB**: `roster_seconds IS NULL` only on this row (the 0403 comment's meaning, M5-R-H6)
- **Oracle**: none — spec-derived (spec §2.2 L152: «BR-1: empty roster ⇒ rest-day work (and BR-20 says why a whole population must not land here)»); the corpus conflates blank and zero rosters (M5-R-A1 Notes)
- **Variants**: the same day with a SHD standard day live ⇒ M5-S-014
- **Cross-module**: D3 (`rostering_day()` answers `day_kind NULL`, M3-S-085)

### M5-S-007 · Absence is one representation: `A = 0` on a work day writes an all-zero row; a missing record writes nothing; neither `qualifies_as_worked_day`
- **Rules**: M5-R-A6, M5-R-E6
- **Preconditions**: `FX-SYS`; `FX-GRID-07-phosphate` row 53 (مجدي صبح, type T, 31 written zeros) and row 42 (عبد العظيم, 31 blanks)
- **Fixture**: the two rows as loaded: 31 records of `payable_seconds 0` for row 53; NO records for row 42
- **Actions**: run the contract-month for both; `GET /classification/summary?contract=` each
- **Expected UI**: T-1 row 53 shows 31 zero cells (each openable: all buckets 0.0); row 42 shows 31 blanks
- **Expected calculation**: row 53: 31 rows of 0/0/0/0, `qualifying_days 0`; row 42: 0 rows
- **Expected API**: row 53 summary `total_row_count 31`, every bucket 0; row 42 summary `total_row_count 0`, `rows: []`
- **Expected DB**: 31 vs 0 `day_classification` rows
- **Oracle**: **T1 `grid:07-phosphate`** rows 53 (`actual_hours: 0` × 31, `expected_totals` all 0) and 42 (`null` × 31) — the −59.62 SS witness (X7 §3.4) that INV-7 exists for
- **Variants**: payroll's SS day count must read the ROW KIND, never the number: 31 zero rows ≠ 31 attended days (M5-S-136; M7 owns the count)
- **Cross-module**: D6/D7 (INV-7, BR-9b)

### M5-S-008 · Phosphate's six-hour transition Sunday: a 12 h punch on a 6 h roster is 6 basic + 6 overtime; the corpus's own 4 h on the 26th is 4 / 0
- **Rules**: M5-R-A4, M5-R-K10, M5-R-A1
- **Preconditions**: `FX-SYS`; M3's `FX-PHOS` A1 contract for July 2026 (six-hour Sundays 5/12/19/26 from the seeded 403-day plan, M3-S-002)
- **Fixture**: records: 07-05 6 h, 07-19 6 h, 07-26 4 h (the corpus row), and an AUTHORED 07-12 record of 12 h (43,200 s)
- **Actions**: run the contract-month 2026-07; read the four days
- **Expected UI**: 07-12 day detail: أساسي 6.0 · إضافي 6.0 (unauthorised under the seed's gate)
- **Expected calculation**: 07-05 21600/0 · 07-19 21600/0 · 07-26 14400/0 · 07-12 **21600 / 21600** / 0 / 0
- **Expected API**: each day row `roster_seconds: 21600`, `roster_day_kind: work`
- **Expected DB**: as calculated
- **Oracle**: **T1 `grid:07-phosphate`** A1 rows, days 05 (6/6 ⇒ basic 6), 19 (6/6), 26 (6/4 ⇒ basic 4, OT 0) — the 12 h-on-6 h split is the corpus formula applied to an authored input (no A1 man exceeded his Sunday in July)
- **Variants**: the boundary-Sunday `boundary_split` flag on the pattern day is invisible to classification (only `seconds` and `kind` reach `DayInput`) — assert the trace's `input.roster` names `pattern_day#…` with 21,600 s and nothing about crews (PD-99's lesson is D3's)
- **Cross-module**: D3 (M3-S-002, M3-S-013)

### M5-S-009 · M3 → M5 handover, clause by clause: override-first ✔, standard-day-only-when-null ✔, "recognition decides PH for this contract" ✘ — recognition never reaches the day input
- **Rules**: M5-R-A10, M5-R-G12, M5-R-L7
- **Preconditions**: `FX-SYS`; `FX-WIT-MAY` (عتويل, `CL-01` recognises 05-25); a second commercial contract `CL-02` whose recognition row for the 05-25 holiday is `recognised: false` (M3-S-112's toggle), with a contract of its own on `CEM-D8-A`
- **Fixture**: 8 h records on 2026-05-25 for a `CL-01` contract and a `CL-02` contract
- **Actions**: run the department-month; read both days; then `PUT /holidays/{05-25}/recognition` flipping `CL-02` to `recognised: true` and read the run it opens (`GET /classification/runs/{id}`)
- **Expected UI**: both cells عطلة 8.0
- **Expected calculation**: both 0/0/0/28800 — the payroll effect of a holiday is BINDING regardless of client recognition (FR-FRI-11, `holiday.ts` L13–15)
- **Expected API**: both `roster_day_kind: public_holiday`; the recognition edit opens a `holiday_change` run with `record_count 1, changed 0, unchanged 1` (P4-FIX-12c: "changes NO input")
- **Expected DB**: `input_hash` unchanged by the recognition flip (`recognised_public_holiday` in the hash is derived from the cover, not from `client_holiday_recognition`)
- **Oracle**: **T1** — Maint's client roster: days 25–30 are `PH` «مهما كان الرمز» (`05/README.md` L45) — the holiday binds every pattern; **T1** Golden treats the same block as plain REST (case B7) — but through the PATTERN (no PH cells), not through recognition
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (M3-S-112, M3-S-143's third clause is contradicted here — `QA-122`); D9 (recognition's real consumer, phase 7's `billing_recognition`)
- **Predicted at baseline**: as expected — the code sides with FR-FRI-11; the phase-4 spec §2.1 sentence and M3-S-143 are the stale texts (`QA-122`)

### M5-S-010 · An unaccepted out-of-roster record classifies with zero hours; acceptance reclassifies it to rest-day work in the same transaction
- **Rules**: M5-R-A8, M5-R-G3, M5-R-L8
- **Preconditions**: `FX-SYS`; a `CEM-D8-A` contract; session `qa.sup` (holds `attendance.attendance_record.manage`) for the writes, `qa.pay` for the reads
- **Fixture**: `POST /attendance/manual` 6 h from-to on a rest Friday (D4 generates `out_of_roster = true`, `payable_seconds 0` while unaccepted — `payable.service.ts` L360)
- **Actions**: read the day row the write's `attendance_change` run created; `GET /classification/person-day?person=&date=`; then `POST /attendance/{id}/accept-out-of-roster` as `qa.sup`; read again
- **Expected UI**: before acceptance the T-1 cell is out-of-roster marked with a day detail of all zeros (فعلي 0.0); after acceptance راحة 6.0
- **Expected calculation**: before: 0/0/0/0 (`actual_seconds 0`, `roster_day_kind rest`); after: 0/0/21600/0
- **Expected API**: the acceptance answers 200 AND its `attendance_change` run reports `changed 1`; the person-day row's `total_actual_seconds` moves 0 → 21600
- **Expected DB**: the SAME `day_classification` row updated in place (UNIQUE on the record), two traces
- **Oracle**: none — spec-derived (PRD §5.3.8 property 1 vs the payable gate; recorded as `QA-126`)
- **Variants**: a re-accept by the same actor is a 200 no-op with no run (PD-252)
- **Cross-module**: D4 (the withholding), D6 (a withheld day is not payable)
- **Predicted at baseline**: as expected (0 then 6 h) — the prediction is that the SOURCES' "captured and classified — it is evidence" reads as hours visible in classification, which they are not; the tester records which reading the owner wants

### M5-S-011 · BR-5: a night starting on 31 July and ending 1 August is July's row — July's run classifies it, August's does not
- **Rules**: M5-R-A14, M5-R-G14
- **Preconditions**: `FX-AUG`'s forced 31-Aug→1-Sep night (`crossingContractId`) — or, for the corpus date, a `FX-PHOS` contract with a manual 2026-07-31 17:44 → 08-01 06:00 record (ناجح, case C3)
- **Fixture**: the one record; the roster for 31 July a work day (12 h)
- **Actions**: run the contract for 2026-07 and for 2026-08; read `GET /classification/summary?contract=&period=` for both
- **Expected UI**: T-1 July shows the 31st with the crossing marker; T-1 August shows the 1st blank
- **Expected calculation**: July: one row, basic = MIN(12h16m, 12 h) = 43200, OT 960 (16 min); August: `total_row_count 0`
- **Expected API**: the July run `record_count 1`; the August run `record_count 0`
- **Expected DB**: `day_classification.entry_date = 2026-07-31`
- **Oracle**: **T1** — `Transaction_July_2026.xlsx`: 9 Jul→Aug crossings credited to 31 July (`07/transaction-fingerprint` report §[3]; case C3, 99.6 % machine-validated)
- **Variants**: the SAME record is also M5-S-032's P1 shape (a work-cover night with no PH on 1 Aug ⇒ predicted spurious split)
- **Cross-module**: D4 owns `entry_date`

### M5-S-012 · An over-long record (up to the 24 h manual cap) classifies without complaint; the person-day layer, not the identity, flags it
- **Rules**: M5-R-A1, M5-R-F3
- **Preconditions**: `FX-SYS`; a contract on a 12 h work pattern
- **Fixture**: a manual from-to of exactly 24 h (`MANUAL_ENTRY_MAX_SECONDS = 86400`, D4's ceiling) on one work day; a second record of 24 h 1 s is REFUSED by D4 (422) — not a classification case
- **Actions**: run; read the day and the person-day
- **Expected UI**: T-4 «تجاوز 16 س/يوم» line; day detail أساسي 12.0 · إضافي 12.0
- **Expected calculation**: 43200 / 43200 / 0 / 0; person-day total 86400 ⇒ `over_16h true`, `over_24h FALSE` (24 h is not > 24 h)
- **Expected API**: `over_16h_person_day` item opened (or reconciled) by the pass; NO `over_24h_person_day`
- **Expected DB**: as calculated
- **Oracle**: **T1 (negative)** — the two 24 h cells at Maint and the SUMIF 16 h merges (req FR-ATT-9 L158): the corpus never flags them; **T1-authored** `totals-only-day.json`'s note "16 h is NOT > 16 h" gives the strict-inequality reading
- **Variants**: two contracts 12 h + 12 h 1 s on one day ⇒ `over_24h true` AND `over_16h true` (both, PD-165) — M5-S-067
- **Cross-module**: D4 (`over_20h_span` is a punch-span queue, D4's; the >24 h HARD FLAG of FR-ATT-9 is this person-day flag — assert nothing blocks)

## B. The declared standard day (BR-20)

### M5-S-013 · An explicit `standard_day_hours: null` is a FILLED parameter (PD-346); a MISSING key is not — and the completeness check names neither as the مقطوع warning (phase 5's)
- **Rules**: M5-R-B2, M5-R-M5
- **Preconditions**: `FX-SYS`; session `qa.pay` (rule author) and `qa.super` (activator ≠ author); `FX-PROFILES`
- **Fixture**: fork the system set; add a `classification_source` rule targeted at site SHD with parameters `{source: roster_comparison, standard_day_hours: null}` (v2 template); a second fork whose SHD rule OMITS the key entirely (owner SQL, since the API merges defaults)
- **Actions**: `POST /rule-sets/{fork}/completeness-check` (bodyless, A-12's shape) on both
- **Expected UI**: A-12 shows 201 with the cohort table and NO مقطوع warning on the first fork
- **Expected calculation**: n/a
- **Expected API**: first fork: `201`, zero errors, no `standard_day_hours` warning (spec §3 L316; gate §3a item 6: 281 cohorts, no warning); second fork: the missing key reads UNFILLED (`NOT jsonb_exists`) ⇒ a `gap`-class error naming the SHD cohort and `standard_day_hours`
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (PD-346)
- **Variants**: the same null under a kind whose schema does NOT admit null (e.g. `ph_multiplier.multiplier: null`) ⇒ unfilled (PD-121 still governs everything but this case)
- **Cross-module**: D0 (M1-R-E*, the completeness engine)

### M5-S-014 · With the Shutdown profile LIVE, an unassigned 14 h day is basic 12 / overtime 2, `standard_day_applied = true`; the same day on the seeded system set is 14 h rest-day work
- **Rules**: M5-R-B1, M5-R-B2
- **Preconditions**: `FX-STD`'s shape on the real seed: a SHD contract with NO pattern assignment for 2026-08 (owner SQL: close its segment before August — the seed's SHD contracts DO carry the 10 h `SH-D10` roster, M5-R-B4); two worlds: (a) `FX-SYS` untouched; (b) a fork with a site-SHD `classification_source {standard_day_hours: '12.0000'}` rule activated by `qa.super` (records dated on/after `FX-CLOCK`'s today, or the fork's window normalised by owner SQL as the seed does)
- **Fixture**: records 08-01 14 h, 08-02…08-27 12 h, none 28–31
- **Actions**: run the contract-month in each world; read 08-01 and the summary
- **Expected UI**: (b) T-1 day detail 08-01 أساسي 12.0 · إضافي 2.0; (a) راحة 14.0
- **Expected calculation**: (a) every day `rest_day = A` (326 h rest for the person), `standard_day_applied false`; (b) 08-01 43200/7200/0/0 with `standard_day_applied true`, the other 26 days 43200/0/0/0; summary basic 324 h, OT 2 h
- **Expected API**: (b) the trace `input` step carries `standard_day: 43200`; (a) it does not
- **Expected DB**: `roster_seconds NULL`, `roster_day_kind unassigned` in both worlds
- **Oracle**: **T1-authored** `standard-day-cohort.json` (per person basic 324 h / OT 2 h with; rest 326 h without; cohort 13,040 h); the shutdown's own grid is empty (M5-R-K11)
- **Variants**: (c) the same in `FX-STD`'s pure-function form (`firstPass` with `roster: null, standardDaySeconds: 43200`) — `standard-day-br20.spec.ts` already does this; the API/seed form above is the one the gate's §3 item 6 never reached
- **Cross-module**: D0 (apply/activate), D6 (`flat_cycle` reads the same parameter — M5-S-134)
- **Predicted at baseline**: world (a) is the SEEDED reality for SHD — `standard_day_hours` lives only in the draft profile (`QA-67` update, P20); world (b) requires the operator's fork

### M5-S-015 · `standard_day_hours` is a decimal-hours string with ≤ 4 decimals and non-negative; a fractional standard day that is not a whole second is refused at the day-input boundary, not silently rounded
- **Rules**: M5-R-B2, M5-R-A11
- **Preconditions**: `FX-SYS`; a fork as in S-014(b)
- **Fixture**: rule parameters `standard_day_hours: '12.0001'` (= 43,200.36 s)
- **Actions**: `POST /rule-sets/{fork}/rules` (422 expected on regex? `^\d+(\.\d{1,4})?$` ADMITS it); run a record under it
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: the rule saves (the regex admits four decimals); the run **halts the subject or fails** at `Hours.fromDecimalHours('12.0001')` (`RangeError` — the same PD-188 shape as `threshold_hours_per_period`, `runner.ts` L938) — never a row with 43,200.36 s
- **Expected DB**: no `day_classification` row for the subject
- **Oracle**: none — spec-derived (CONVENTIONS §3: durations are integer seconds)
- **Variants**: `'12.5'` (45,000 s) is fine ⇒ basic MIN(A, 45000)
- **Cross-module**: D0 (template schema)
- **Predicted at baseline**: the failure mode is a 500-class defect on the manual run route (`RangeError` is not a domain halt) — record the envelope (`QA-80`)

### M5-S-016 · A standard-day cohort's night that crosses midnight into a PH is never split — the PH hours stay basic/overtime
- **Rules**: M5-R-B5, M5-R-C15
- **Preconditions**: S-014(b)'s world; the seeded 2026-08-26 (المولد النبوي) as the PH
- **Fixture**: a TIMED manual record 2026-08-25 18:00 → 08-26 06:00 (12 h) on the unassigned SHD contract
- **Actions**: run 2026-08; read the day; `GET /review-queue?kind=midnight_ph_choice`
- **Expected UI**: T-1 crossing marker without the BR-5a split line
- **Expected calculation**: PRD §5.4.3 (hours calendar-wise inside the PH are holiday work) would give 21600 / 0 / 0 / 21600 — **the sources never state the standard-day case**; record both readings
- **Expected API**: per the code, 43200/0/0/0, `midnight_split_applied false`, no item
- **Expected DB**: —
- **Oracle**: none — spec-derived, and the spec is silent (`QA-114`)
- **Variants**: the same night on a REST cover (M5-S-033)
- **Cross-module**: D6 (`flat_cycle` declines premiums anyway — money-neutral for the shutdown, not for billing)
- **Predicted at baseline**: no split (`runner.ts` L1239: `dayInput.roster === null` ⇒ not applied)

### M5-S-017 · BR-20's two numbers for one population: the seeded SHD roster runs a real 10 h shift while the profile declares 12 h — a rostered shutdown day classifies against 10 h, not 12
- **Rules**: M5-R-B4
- **Preconditions**: `FX-SYS`; a seeded SHD contract on the `SH-D10` cycle (M3-S-018); the SHUTDOWN profile applied on a fork (S-014(b))
- **Fixture**: a 12 h record on a rostered work day
- **Actions**: run; read the day
- **Expected UI**: أساسي 10.0 · إضافي 2.0
- **Expected calculation**: 36000 / 7200 / 0 / 0, `standard_day_applied false` (a cover exists)
- **Expected API**: `roster_seconds 36000`, `roster_day_kind work`
- **Expected DB**: as calculated
- **Oracle**: **T1** — the shutdown's rate ÷ **12** (`05/README.md` L66: «مقام الـ12 يعني أن «اليومية» يومُ اثنتي عشرة ساعة لا ثمانٍ») vs the seed's 10 h shift — which is right is `QA-67`'s open question
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (M3-S-018), D6 (`flat_cycle ÷ standard_day`: pays 12 h days while the roster says 10 — M6's question)

### M5-S-018 · Switching the standard day on for a cohort changes every unassigned day's `input_hash` — a re-run rewrites those rows and appends one trace each; rostered days are `unchanged`
- **Rules**: M5-R-B6, M5-R-G2
- **Preconditions**: S-014 worlds (a) then (b) on ONE database (the fork activated between two runs — or the two runs against two system sets, PD-351)
- **Fixture**: the 27 unassigned days + 3 rostered days of one SHD contract
- **Actions**: run under (a); activate the fork; the activation's own `rule_activation` run covers the period (M5-R-G10) — read its summary; then run manually again
- **Expected UI**: status-bar progress twice
- **Expected calculation**: activation run: `record_count 30`, `changed 30` (rule ids changed by the fork, M5-R-G2 Notes — ALL rows change, not only the 27); the manual re-run: `changed 0, unchanged 30`
- **Expected API**: as calculated
- **Expected DB**: exactly one new `resolution_trace` per row after the activation run; none after the manual re-run
- **Oracle**: none — spec-derived
- **Variants**: the fork with IDENTICAL parameters still counts every record `changed` (`rule-activation-whole-population-run.spec.ts` «counts changed vs unchanged honestly») — a tester must not read "30 changed" as "30 different numbers"
- **Cross-module**: D0 (activation)

## C. The midnight / public-holiday second pass (BR-5a)

### M5-S-020 · Forward orientation, the PRD's own numbers: A 14 h on R 12 h with 6 h inside the next-day PH ⇒ `overtime_first` 8 / 0 / 6 and `basic_first` 6 / 2 / 6, from ONE stored first pass 12 / 2
- **Rules**: M5-R-C1, M5-R-C3, M5-R-C6, M5-R-M12
- **Preconditions**: `FX-PH-NIGHT` case (a) as a live world: a contract on a 12 h work pattern where 2026-05-25 is a converted PH day (the seeded عيد الاستقلال); `FX-SYS` (default `overtime_first`); session `qa.pay`
- **Fixture**: a timed record entry 2026-05-24, `18:00 → 05-25 08:00` (+03:00), `payable_seconds 50400`
- **Actions**: (UNIT) `createMidnightPhSecondPass().compute({firstPass:{actualSeconds:50400, buckets:{basic:43200, overtime:7200, restDay:0, holiday:0, phAllowance:0}}, roster:{kind:'work', seconds:43200}, phSeconds:21600, nonPhSeconds:28800, defaultSource:'overtime_first', multipliers})`; (API) run the contract-month 2026-05 and `GET /classification/day?record=`
- **Expected UI**: T-1 05-24 cell: MoonStar marker, tooltip «… 6 س عطلة + 8 س أساسي (BR-5a)» (the default applied); day detail أساسي 8.0 · إضافي 0.0 · عطلة 6.0
- **Expected calculation**: `overtimeFirst` {28800, 0, 0, 21600}; `basicFirst` {21600, 7200, 0, 21600}; both sum to 50400; the stored row carries the DEFAULT candidate (8/0/0/6), `midnight_split_applied true`, `midnight_split_source overtime_first`
- **Expected API**: the day row as above; `open_queue_items` contains one `midnight_ph_choice` ref
- **Expected DB**: `holiday_seconds 21600`, `basic_seconds 28800`; the CHECK `split_source_consistent` satisfied
- **Oracle**: **T1-authored** `ph-crossing-night.json` `next_day_is_ph.expected` (PRD §5.4.3 L1541–1555's arithmetic; «the corpus contains no instance»)
- **Variants**: (a) per-bucket assertion of BOTH candidates, never the sum (M5-R-M12 — a collapsed implementation that moved 6 h out of basic under both names passes a sum check); (b) the seeded witness `FX-WIT-MAY` is the 12 h version: `overtime_first` 6 / 0 / 6, `basic_first` 4,896 / 16,704 / 21,600 s after the gate's earlier discretion/rounding (measured, not a customer number)
- **Cross-module**: D3 (05-25 must be a converted PH pattern day carrying 12 h), D4 (the instants come from `punch_pair` MIN/MAX per (person, contract, entry_date))

### M5-S-021 · Deciding `basic_first` with a reason reclassifies the row to 6 / 2 / 6, records the decision, closes the item, and the T-1 cell follows
- **Rules**: M5-R-C9, M5-R-C10, M5-R-C11, M5-R-J8
- **Preconditions**: S-020's world after the run (one open `midnight_ph_choice` item); session `qa.hr` (holds `decide`; note it cannot open T-7 — S-104) or `qa.pm`; a reason code in domain `attendance_correction`
- **Fixture**: `POST /classification/midnight-ph/{item}/decide {chosen_source:'basic_first', reason_code_id:'RC-01', note:'…'}`
- **Actions**: send; `GET /classification/day?record=`; `GET /review-queue?kind=midnight_ph_choice`; `GET /audit?entity_type=midnight_ph_decision`
- **Expected UI**: T-7 toast «تم اعتماد اختيار الاحتساب (basic_first) مع تسجيل السبب»; the kind's count drops to 0; T-1 cell tooltip now «6 س عطلة + 6 س أساسي» and day detail أساسي 6.0 · إضافي 2.0 · عطلة 6.0
- **Expected calculation**: 21600 / 7200 / 0 / 21600; the 2 h OT re-split by the third pass (unauthorised under the seed's gate)
- **Expected API**: `200 {decision, day_classification}`; `decision.chosen_source basic_first`, `default_source overtime_first`, `decided_by` = the session user, `reason_code_id`, `note`, `superseded_at null`; the item `resolved / candidate_chosen`; the day row `midnight_split_source basic_first`, `midnight_decision_id` = the decision id; a `midnight_decision` run of `record_count 1`
- **Expected DB**: one `midnight_ph_decision` row (current); the audit event carries actor, role, reason, note and both distributions
- **Oracle**: **T1-authored** (`basic_first` 6/2/6 from the same fixture); the lifecycle is spec-derived (spec §2.3 step 3)
- **Variants**: choosing `overtime_first` (= the default) still writes a decision row and closes the item — the choice is recorded even when it equals the default (M5-R-C7)
- **Cross-module**: D0 (sensitive permission, audit spine — M1)

### M5-S-022 · The item is opened even when the default is what will be chosen, and it carries BOTH distributions, the first pass, the default and the weighted delta — nothing priced
- **Rules**: M5-R-C7, M5-R-C12, M5-R-C18
- **Preconditions**: S-020's world
- **Fixture**: the run's queue item
- **Actions**: `GET /review-queue?kind=midnight_ph_choice` → the item's `evidence`
- **Expected UI**: T-7 shows two columns with five buckets each, «الافتراضي المطبَّق: overtime_first», the delta, and «تسعير الجدول (JOD) يصل مع الرواتب؛ الفرق أعلاه بالساعات الموزونة حتى ذلك الحين»
- **Expected calculation**: `first_pass {43200, 7200, 0, 0, 0}`, `computed_overtime_first {28800, 0, 0, 21600, 0}`, `computed_basic_first {21600, 7200, 0, 21600, 0}`, `default_source overtime_first`, `weighted_hours_delta` — see S-036 for the value
- **Expected API**: severity `critical`; the payload in both snake_case and camelCase vocabularies; no JOD member
- **Expected DB**: `review_queue_item.kind = midnight_ph_choice`, `subject_ref.attendance_record_id`
- **Oracle**: **T1-authored** for the distributions; none for the severity/SLA (spec-derived)
- **Variants**: a second run with unchanged inputs opens NO second item (idempotent — the open item is the subject's; `reclassify-triggers-idempotent`)
- **Cross-module**: D4 (queue infrastructure, SLA — `queue_sla` 48 h → department head by default)

### M5-S-023 · `decide` refuses a missing reason (422), a reason code of another legal entity, and a note over 1,000 characters; `chosen_source` must be one of the two values
- **Rules**: M5-R-C9, M5-R-I5
- **Preconditions**: S-020's world; `FX-LE2` with its own reason code `RC-LE2`
- **Fixture**: four bodies: `{chosen_source:'basic_first'}`; `{…, reason_code_id:'RC-LE2'}`; `{…, reason_code_id:'RC-01', note:'x'×1001}`; `{chosen_source:'uniform', reason_code_id:'RC-01'}`
- **Actions**: send each
- **Expected UI**: T-7's decide button is disabled until a candidate is picked (the reason select — see S-039)
- **Expected calculation**: n/a
- **Expected API**: all four **422 `ValidationFailed`** in the envelope (the cross-entity reason is refused by the service's own entity-scoped lookup, `midnight-decision.service.ts` L525–540, as a 422); the item stays open; no decision row
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived (spec §4 L331 "422 without reason")
- **Variants**: `note: null` and an absent `note` are both accepted (`.nullable().default(null)`)
- **Cross-module**: D0 (reason codes are entity-scoped — PD-279's ruling for authorisations, applied here)

### M5-S-024 · `decide` on an already-resolved item, on an item of another kind, and on a locked contract-day are refused 409 — and the code is the borrowed `DatedRowStarted`
- **Rules**: M5-R-C9, M5-R-G7
- **Preconditions**: S-021's world (a resolved item); an open `unauthorised_overtime` item; a closed `accounting_period` for the record's department-month (phase 5's `POST /payroll/periods/…/approve-close` — M7's mechanics; or owner SQL `status = closed` with the payroll module booted so `accountingPeriodLock` is registered)
- **Fixture**: three decide calls with a valid reason
- **Actions**: send each
- **Expected UI**: T-7 shows the server's `message_ar` verbatim
- **Expected calculation**: n/a
- **Expected API**: each **409** with the envelope; `details.queue_item_id` / `details.kind` / `details.status` as the service sets; NO write, NO audit event, the day row unchanged
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived (spec §4 L331 "409 if the item is closed or the period locked")
- **Variants**: the locked case with the payroll lock NOT registered (classification booted alone) ⇒ `NeverLocked` ⇒ the decide SUCCEEDS on a closed month — the seam's boot order is the falsifier (M5-S-084)
- **Cross-module**: D6 (the period lock)
- **Predicted at baseline**: 409 with `code: 'DatedRowStarted'` on all three (`midnight-decision.service.ts` L223, L234, L258) — record it under `QA-80` / `QA-118`; the sources name no code

### M5-S-025 · Boundary values of the crossing: an out-punch at exactly 00:00:00 puts 0 s inside the PH ⇒ no split; 00:00:01 ⇒ a 1-second holiday bucket
- **Rules**: M5-R-C2, M5-R-C5
- **Preconditions**: S-020's world (05-25 a PH)
- **Fixture**: two records on 05-24: `18:00 → 05-25 00:00:00` (6 h) and `18:00 → 05-25 00:00:01` (6 h 1 s), payable = wall-clock
- **Actions**: run; read both
- **Expected UI**: the first cell has the crossing marker (D4's `crosses_midnight` is a date fact) but no BR-5a line; the second «1 ث عطلة»-class detail (the `hours` string `0.0003`)
- **Expected calculation**: first: 21600/0/0/0, `midnight_split_applied false`, no item; second: `overtime_first` 21600/0/0/**1** (the 1 s drawn from basic since OT is 0), one item
- **Expected API**: as calculated
- **Expected DB**: `midnight_split_source NULL` on the first
- **Oracle**: none — spec-derived (`runner.ts` L1273 `phSeconds <= 0` ⇒ not applied; the sources give no boundary)
- **Variants**: an in-punch AT 00:00:00 on the PH day itself (`inDate = 05-25`) is not a crossing at all — a whole-day PH record (S-003)
- **Cross-module**: D4 (`crosses_midnight` generated on `punch_pair`, 0300)

### M5-S-026 · A decision that overrides the default renders as «تجاوز» in the trace; one that equals it renders as «قالب»; the `split` step names default and chosen and the decision id
- **Rules**: M5-R-H9, M5-R-J6, M5-R-I9
- **Preconditions**: S-021's world (a `basic_first` decision) and a second record decided `overtime_first`
- **Fixture**: the two traces (`GET /traces/{trace_id}` from each day read)
- **Actions**: read; open T-1 «لماذا هذا الرقم؟» for each cell
- **Expected UI**: the first shows a تجاوز layer between قالب and ناتج; the second shows only قالب steps; every digit inside `.num`; step labels — the English residue (`input`, `formula`, `split`) is recorded, not asserted
- **Expected calculation**: n/a
- **Expected API**: the `split` step `{defaultSource:'overtime_first', chosenSource:'basic_first', decision: 'midnight_ph_decision#…', phSeconds: 21600}` on the first; `chosenSource === defaultSource` on the second; the trace's `output` step carries the FINAL buckets
- **Expected DB**: a NEW `resolution_trace` row after the decision (append-only), the pre-decision trace retained
- **Oracle**: none — spec-derived (spec §2.10 L293, L297)
- **Variants**: the adapter maps a `rule` step with two candidates onto a second استهداف/أولوية pair (`traces-classification.spec.ts`) — exercised by S-057's person deal
- **Cross-module**: D0 (`GET /traces/{id}`, M1-R-F*), P-4 (phase 5 consumes the same adapter)

### M5-S-027 · The stored row always carries the SELECTED candidate and a consistent `(midnight_split_applied, midnight_split_source)` pair — the CHECK refuses the two inconsistent states
- **Rules**: M5-R-C6, M5-R-H1
- **Preconditions**: owner-role SQL on `day_classification`
- **Fixture**: two UPDATEs on a classified row: `midnight_split_applied = true, midnight_split_source = NULL`; `midnight_split_applied = false, midnight_split_source = 'basic_first'`
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a (DB level)
- **Expected DB**: both refused by `day_classification_split_source_consistent` (0400 L116–117); a third UPDATE with `midnight_split_source = 'uniform'` refused by the enum CHECK (L71)
- **Oracle**: none — spec-derived
- **Variants**: the application role cannot DELETE the row (INV-10)
- **Cross-module**: DX (INV-10)

### M5-S-028 · A site cannot set `basic_first` as its default nor choose `uniform_by_entry_day`: the rule template admits only `split_at_midnight` / `overtime_first`
- **Rules**: M5-R-C13, M5-R-E9
- **Preconditions**: `FX-SYS`; a fork as `qa.pay`
- **Fixture**: `POST /rule-sets/{fork}/rules {kind:'midnight_ph', targeting: site JPMC, parameters:{split:'uniform_by_entry_day', bucket_source:'basic_first'}}`; a second rule with only `bucket_source:'basic_first'`
- **Actions**: send both; if either saves, run a crossing under it (S-020's shape) and read the row
- **Expected UI**: A-10's generated form offers both documented values (PRD §4.3 L1062: `split_at_midnight · uniform_by_entry_day`; `overtime_first / basic_first`)
- **Expected calculation**: under a saved `basic_first` default the stored row would be 6 / 2 / 6 with `midnight_split_source basic_first` and `default_source basic_first` on the item; under `uniform_by_entry_day` no redistribution, the item still opened (spec §3 L308)
- **Expected API**: both rules save (`201`) and behave as calculated
- **Expected DB**: —
- **Oracle**: none — spec-derived (PRD §4.3, spec §3, req §9.1 L410 "site default")
- **Variants**: the seeded `DD_NOTE.midnight_ph` says "DD-17: the bucket_source is open with customer payroll" — an OPEN decision whose alternative value cannot be configured
- **Cross-module**: D0 (template schemas, A-10 form generation from the JSON schema)
- **Predicted at baseline**: both saves **422** (`midnight_ph.ts` L11–12 `z.enum(['split_at_midnight'])`, `z.enum(['overtime_first'])`) — `QA-115`, P3

### M5-S-029 · An undecided `midnight_ph_choice` item blocks the monthly close (PRD "before close") — the shipped `queue_sla` makes it a non-blocking kind
- **Rules**: M5-R-C8, M5-R-L5
- **Preconditions**: S-020's world with the item left OPEN; phase 5's close path (`POST /payroll/periods/{dept}/{month}/propose-close` as `qa.pay`, M7's mechanics); `FX-SYS`'s `queue_sla`
- **Fixture**: the open item; no other blocking item (grant cover so no `unauthorised_overtime` remains — S-047)
- **Actions**: propose the close; read P-11's blocking list
- **Expected UI**: P-11 lists the open midnight choice among «العناصر الحاجبة» with its owner
- **Expected calculation**: n/a
- **Expected API**: the close proposal is refused (`409 BlockingItems`, the phase-5 code) naming the item
- **Expected DB**: the period stays open
- **Oracle**: none — spec-derived, and the sources DISAGREE: PRD §5.4.3 L1570 + spec §2.3 L212 (blocking) vs PRD §4.3 L1067 + `queue_sla.ts` L87–93 (not blocking)
- **Variants**: a site `queue_sla` rule with `by_kind.midnight_ph_choice.blocks_close = true` ⇒ blocking — the configuration that would satisfy the PRD's sentence
- **Cross-module**: D6/D7 (the close), D0 (`queue_sla`)
- **Predicted at baseline**: the close PROCEEDS (`QA-117`, P6)

### M5-S-030 · Reverse orientation (PD-349): entry day IS the PH (carried R 12 h), 18:00 → 08:00 ⇒ holiday 6 h (before midnight), basic 8 h (after, against R), OT 0, rest 0 — for BOTH candidates, delta `'0'`, item still opened
- **Rules**: M5-R-C4, M5-R-C7, M5-R-M1
- **Preconditions**: `FX-PH-NIGHT` case (b) live: 2026-05-30 a converted PH day (seeded عيد الأضحى block 27–30) on a 12 h work pattern; 05-31 an ordinary work day
- **Fixture**: a timed record entry 05-30 `18:00 → 05-31 08:00`, 50,400 s
- **Actions**: run; read the day, the item, the grid cell
- **Expected UI**: T-1 05-30 cell «6 س عطلة + 8 س أساسي»; the grid's `midnight_split.holiday_date` = **2026-05-30** (the entry date); T-7 two IDENTICAL columns, delta 0 / 0
- **Expected calculation**: first pass (PH branch) 0/0/0/50400 (`holiday := A`); second pass BOTH candidates 28800 / 0 / 0 / 21600; stored row the same
- **Expected API**: `weightedHoursDelta {overtime_first:'0', basic_first:'0'}`; `roster_day_kind public_holiday`, `roster_seconds 43200`
- **Expected DB**: as calculated; the CHECK holds (28800 + 0 + 0 + 21600 = 50400)
- **Oracle**: **T1-authored** `ph-crossing-night.json` `entry_day_is_ph` (`expectation_source: PD-349`); the corpus has no instance
- **Variants**: (a) a literal §2.3 redistribution on the all-holiday first pass (the pre-PD-349 code) would try to draw 21,600 s out of basic 0 / OT 0 and throw — `MidnightPhSplitViolation` is the regression signal, never a negative bucket; (b) A 14 h with R **6 h** carried (a PH on a six-hour Sunday) ⇒ basic MIN(8h, 6h) = 6 h, OT 2 h, holiday 6 h
- **Cross-module**: D3 (a PH pattern day CARRIES its seconds — M3-S-111; the corpus's PH cells carry none, M5-R-K3)

### M5-S-031 · A night INSIDE the six-day May block (25→26 … 29→30, both days PH): the workbook classifies the whole worked PH day as holiday; the reverse branch would classify the post-midnight PH hours as basic
- **Rules**: M5-R-C4, M5-R-K4, M5-R-K13
- **Preconditions**: `FX-GRID-05-gas` shape for a GAS1 man (PH on 25–30 on the pattern) — with INSTANTS added: the corpus grid is totals-only, so this world authors `18:00 → 06:00` nights on the same dates and hours (`grid:05-gas` row 28: day 25 3.47 h, day 30 12 h; author a 12 h night on 05-26 → 05-27)
- **Fixture**: a timed 12 h record entry 05-26 18:00 → 05-27 06:00 (both PH)
- **Actions**: run; read the day; `GET /review-queue?kind=midnight_ph_choice`
- **Expected UI**: عطلة 12.0 (the workbook's answer)
- **Expected calculation**: **0 / 0 / 0 / 43200** — every second is calendar-wise inside a PH (PRD §5.4.3 L1537), and the workbook's `Over-ph = A` on a PH day; no ambiguity, so the sources give no reason to open a choice
- **Expected API**: `midnight_split_applied` — the sources are silent; the EXPECTED buckets are all-holiday either way
- **Expected DB**: `holiday_seconds 43200`
- **Oracle**: **T1 `grid:05-gas`** — every worked-PH cell of the block has `expected.holiday = A` (20 cells; e.g. row 28 day 30: 12 ⇒ holiday 12); **T1 `05/maint`** 1,289 worked-PH hours all `holiday`
- **Variants**: the LAST night of the block (05-30 → 05-31, S-030) is the only one where the split is meaningful; nights 24→25 (forward, S-020) and 30→31 (reverse) bracket it
- **Cross-module**: D3 (M3-S-114: the seeded calendar has NO 05-26 — build this world on a corrected calendar or on the 27–30 block: 05-28 → 05-29)
- **Predicted at baseline**: 21600 / 0 / 0 / 21600 with a `midnight_ph_choice` item and delta 0 (`runner.ts` L1252–1256 reads only the ENTRY cover; `second-pass-midnight-ph.ts` L105–113 classifies `nonPhSeconds` as basic against carried R) — 6 h of PH work priced as basic (`QA-114`, P2)

### M5-S-032 · An ordinary night (no PH on either side) must NOT be split and must open no choice — the 260 corpus crossings and the 31 Jul → 1 Aug night are the population
- **Rules**: M5-R-C2, M5-R-C17, M5-R-A14
- **Preconditions**: `FX-SYS`; a JPMC `SH-N12` (18:00–06:00) contract on `A2` (fixed evening, M3's `FX-PHOS`) in July 2026 — a month with **no PH** (X7 §1.1 L52); or `FX-AUG`'s seeded شفتات nights with 08-26 excluded
- **Fixture**: a timed record entry 2026-07-14 `18:00 → 07-15 06:00`, 43,200 s (and the C3 month-end night 07-31 17:44 → 08-01 06:00 of S-011)
- **Actions**: run the contract-month; read the day; `GET /review-queue?kind=midnight_ph_choice`
- **Expected UI**: the cell has the crossing marker (BR-5) and NO «BR-5a» split line; T-7 has no classification items; day detail أساسي 12.0 · عطلة 0.0
- **Expected calculation**: 43200 / 0 / 0 / 0, `midnight_split_applied false`, `midnight_split_source null`; no item; the month-end night 43200 / 960 / 0 / 0
- **Expected API**: run summary `queue_items_opened 0` (no OT ⇒ no `unauthorised_overtime` either)
- **Expected DB**: `holiday_seconds 0`
- **Oracle**: **T1** — `grid:07-phosphate` A2/B2 rows: every July work cell `expected.holiday = 0` (there is no PH in July and the fixed-evening crews' nights are ordinary); `transaction-july.json`: 260 crossings, 0 touching a PH
- **Variants**: (a) the same night with `payable_seconds` rounded to 43,200 from a 12h05m device span — identical; (b) the 15-Sep walk's August department: "0 opened items" on 237 records with the gate after August (`2026-09-15-p4-t14-gate.md` item 1) — if those 237 included timed night crossings on work covers, this scenario is REFUTED for that seed; the tester should re-run that exact department first
- **Cross-module**: D4 (the instants), D6 (a spurious 6 h `holiday` per night would be priced ×1.5 by every night crew's slip)
- **Predicted at baseline**: **21600 / 0 / 0 / 21600 with `midnight_split_applied true`, `midnight_split_source overtime_first`, and a critical `midnight_ph_choice` item per night** — `resolveMidnight` never checks that 07-15 is a PH (`runner.ts` L1252–1275; no next-day lookup anywhere in the module). `QA-113`, P1 — the first scenario to run.

### M5-S-033 · A rest-cover night crossing into a PH: the sources classify the in-PH seconds as holiday; the second pass has no rest branch
- **Rules**: M5-R-C15
- **Preconditions**: S-020's calendar (05-25 PH); a contract whose pattern has 05-24 as a REST day (JPMC `M1` Fri+Sat off — 2026-05-24 is a Sunday; use a `CEM-D8-A` Friday: 2026-05-22 is a Friday and 05-23 is not a PH — so build a personal pattern with rest on 05-24)
- **Fixture**: an ACCEPTED out-of-roster timed record entry 05-24 `18:00 → 05-25 06:00`, 43,200 s
- **Actions**: run; read the day
- **Expected UI**: —
- **Expected calculation**: the PRD's "hours falling calendar-wise inside the PH are classified as holiday work" ⇒ 0 / 0 / 21600 / 21600; the PRD's next clause ("the remainder keeps the entry day's classification") ⇒ rest for the pre-midnight 6 h. For a monthly contract both buckets price ×1.5; for shifts rest ×1.25 vs PH ×1.5 (M5-R-E1)
- **Expected API**: the sources never state whether a choice item opens for a rest entry
- **Expected DB**: —
- **Oracle**: none — spec-derived, and the spec names only work and PH entry days (`QA-114`)
- **Variants**: the same on a `double_shift` transition override (24 h cover) — a work cover, S-004's world
- **Cross-module**: D4 (acceptance), D6 (pricing the difference)
- **Predicted at baseline**: 0 / 0 / 43200 / 0, no split, no item (`runner.ts` L1252–1256: `crossing === null` for a rest cover)

### M5-S-034 · A settled decision cannot be corrected: `decide` again is 409, no route opens a second item, the runner never re-opens one while a current decision exists
- **Rules**: M5-R-C10, M5-R-C7
- **Preconditions**: S-021's world (a `basic_first` decision current); session `qa.pm`
- **Fixture**: (1) `POST …/decide` on the resolved item with `overtime_first`; (2) `POST /classification/reclassify {attendance_record_id}`; (3) an attendance adjustment on the record (`PUT /attendance/{id}` +1 h)
- **Actions**: send each; `GET /review-queue?kind=midnight_ph_choice&status=open`; `GET /classification/day?record=`
- **Expected UI**: T-7 offers nothing to reopen; the resolved item shows its decision
- **Expected calculation**: after (3) the row is re-split with the CURRENT decision's `basic_first` on the new first pass (13 h: basic 12 / OT 1 ⇒ `basic_first` 6 / 1 / 6) — the decision survives a reclassification
- **Expected API**: (1) **409**; (2) and (3) succeed with `midnight_split_source basic_first`, `midnight_decision_id` unchanged, and **no new item** (`openChoice: currentDecision === null`)
- **Expected DB**: exactly one `midnight_ph_decision` row, still current
- **Oracle**: none — spec-derived (PD-348 promises a NEW item on a later decision; nothing produces it)
- **Variants**: owner SQL that INSERTs a second current decision is refused by `midnight_ph_decision_current` (S-037); owner SQL that stamps the first superseded and inserts a new one WORKS — the lifecycle exists only below the API
- **Cross-module**: D7 (phase 6's approval chains might own "reopen" — unstated)
- **Predicted at baseline**: as described — `QA-118`, P7

### M5-S-035 · The decision drives every later reclassification of the record (re-run, adjustment, roster change) and the re-run with unchanged inputs writes nothing
- **Rules**: M5-R-C11, M5-R-G2
- **Preconditions**: S-021's world
- **Fixture**: a manual re-run of the department-month; then a roster change touching the date (M3's flip, S-080)
- **Actions**: run; read `GET /classification/runs/{id}`; flip; read again
- **Expected UI**: —
- **Expected calculation**: the re-run: `changed 0` for the decided record (its hash includes `midnight_split_source basic_first` and the decision's rule ids — unchanged); the roster change: `changed 1`, the new first pass re-split under `basic_first`
- **Expected API**: as calculated; `midnight_decision_id` constant across both
- **Expected DB**: one new trace after the roster change only
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (the flip)

### M5-S-036 · The weighted-hours delta on the choice: the PRD's formula gives ±1.5 h for the authored night; the walk measured ±3; `priced_delta` stays null until a pricer exists
- **Rules**: M5-R-C12, M5-R-E2, M5-R-E8
- **Preconditions**: S-020's world with the system multipliers (ph 1.5, `ot_rule.multiplier 1.25`, `basic_hourly 1.0`)
- **Fixture**: the item and, after S-021, the decision row
- **Actions**: read `evidence.weighted_hours_delta`; read `midnight_ph_decision.priced_delta`
- **Expected UI**: T-7 shows the delta beside the columns and the JOD note
- **Expected calculation**: PRD §5.4.3 L1553: «hours × (ph_multiplier − ot_multiplier)» = 6 × (1.5 − 1.25) = **1.5** for `overtime_first`, −1.5 for `basic_first`; the candidate-difference reading (2 h OT→PH ×0.25 + 4 h basic→PH ×0.5 = 2.5 vs 6 h basic→PH ×0.5 = 3.0) gives 0.5; the sources do not settle which
- **Expected API**: `priced_delta: null` (no pricer registered — `QA-121`)
- **Expected DB**: —
- **Oracle**: none — spec-derived and under-specified (`QA-125`)
- **Variants**: a person-scope `ph_multiplier 1.25` (Golden's dormant deal, M5-R-E8) makes the PRD-formula delta **0** (1.25 − 1.25) while the code's reading still gives +1.5 (1.25 − 1.0 × 6); a PH multiplier BELOW the OT multiplier makes the PRD delta negative — the reason `decimalHoursString` is signed
- **Cross-module**: D6 (the pricer that never arrived)
- **Predicted at baseline**: `{overtime_first:'3', basic_first:'-3'}` — `(1.5 − basic_hourly 1.0) × 6` (`second-pass-midnight-ph.ts` L203–206; `multipliers.ts` L141) — P14

### M5-S-037 · Append-only supersession at the schema: a second CURRENT decision is refused; the application role may stamp `superseded_at/by` and nothing else; a supersession target from another day classification is refused and rolled back
- **Rules**: M5-R-C10, M5-R-H4, M5-R-M2
- **Preconditions**: S-021's world; the application role and the owner role
- **Fixture**: (1) app-role INSERT of a second decision with `superseded_at NULL` for the same `day_classification_id`; (2) app-role `UPDATE midnight_ph_decision SET chosen_source = 'overtime_first'`; (3) app-role `DELETE`; (4) app-role `UPDATE … SET superseded_at = now(), superseded_by = <an id belonging to ANOTHER day_classification>`; (5) the legal pair: INSERT new + UPDATE old's two columns in one transaction
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: (1) unique violation on `midnight_ph_decision_current`; (2) and (3) permission denied (column-level grant / no DELETE); (4) refused (the `UNIQUE (id, day_classification_id, legal_entity_id)` composite FK the self-reference rides, 0402 L80) and the transaction rolled back; (5) commits, exactly one current row, `day_classification.midnight_decision_id` repointed only if the service did it (SQL alone does not)
- **Oracle**: none — spec-derived (PD-348)
- **Variants**: the paired CHECK: `superseded_at` set with `superseded_by NULL` refused (`midnight_ph_decision_superseded_pair`)
- **Cross-module**: DX (INV-10, INV-15's spirit)

### M5-S-038 · The partition uses wall-clock seconds against ROUNDED payable seconds: a payable below the in-PH segment silently skips the split; the midnight instant is a hard-coded `+03:00`
- **Rules**: M5-R-C5, M5-R-L10
- **Preconditions**: S-020's calendar; a 12 h work pattern; the seed's `rounding` rule (nearest quarter, per day)
- **Fixture**: (a) a night `23:00 → 05-25 05:00` whose payable is ADJUSTED to 4 h (a −2 h `correction` adjustment, D4's `PUT /attendance/{id}`); (b) a night `22:00 → 05-25 05:52` (7 h 52 m, rounds to 7.75 h = 27,900 s) — ph 5 h 52 m = 21,120 s, non-ph 6,780 s
- **Actions**: run; read both
- **Expected UI**: —
- **Expected calculation**: the spec's `ph_seconds = the seconds falling calendar-wise INSIDE the PH` presumes payable = wall-clock; for (a) the in-PH share of a 4 h payable is unstated (pro-rata 4 × 5/6 = 3 h 20 m? the last 4 h = all in-PH?) ; for (b) ph 21,120 + non-ph 6,780 = 27,900 partitions — fine
- **Expected API**: (a) — the sources are silent; (b) a split of 21,120 s into holiday
- **Expected DB**: —
- **Oracle**: none — spec-derived (`QA-129`)
- **Variants**: `BUSINESS_TIMEZONE` set to anything but Asia/Amman (a DST-observing zone) makes `toBusinessDate` and `midnightInstant` disagree by the offset — assert they agree under the default (existing `QA-94`)
- **Cross-module**: D4 (adjustments, rounding), DX (time)
- **Predicted at baseline**: (a) `phSeconds 18000`, `nonPhSeconds −3600` ⇒ **not applied, no item, no error** — 5 h of PH work classified as ordinary work with no trace of the skip (`runner.ts` L1272–1275); (b) applied as calculated — P18

### M5-S-039 · T-7's decide auto-selects the first reason code when none was chosen, never sends a note, and cannot show the DS-59 locked state from the API
- **Rules**: M5-R-C16, M5-R-J8
- **Preconditions**: S-020's world; a browser as `qa.pm`; three reason codes in `attendance_correction`
- **Fixture**: T-7 → «اختيار منتصف الليل / العطلة» → the item
- **Actions**: pick «الأولوية للأساسي» WITHOUT touching the reason select; click decide; inspect the request body and the decision row; separately mark the period closed (S-024's lock) and reload T-7
- **Expected UI**: the decide button stays DISABLED until a reason is explicitly chosen (BR-16: «who/why»); the note field, if present, is sent; a locked period renders «مقفل» with the disabled treatment
- **Expected calculation**: n/a
- **Expected API**: the request carries the reason the user chose and the note typed
- **Expected DB**: `midnight_ph_decision.note` = the typed note
- **Oracle**: none — spec-derived (PRD §5.4.3 "recorded with a reason"; BR-16)
- **Variants**: with ZERO reason codes in the domain the button is disabled (`effectiveReason === ''`) — the only path where the UI enforces the reason
- **Cross-module**: D0 (reason codes)
- **Predicted at baseline**: the button is ENABLED with no reason chosen, the body carries `reasonCodes[0].id` and `note: null` (`MidnightPhChoice.tsx` L111, L131); the locked badge never appears because `evidence.locked`/`period_locked` is set by nothing (L89) — `QA-124`, P13

## D. Authorised and unauthorised overtime (FR-ATT-6 / INV-21)

### M5-S-040 · 4 h of overtime with no covering authorisation ⇒ 0 authorised / 4 unauthorised and one `unauthorised_overtime` item; the hours never disappear
- **Rules**: M5-R-D1, M5-R-D4
- **Preconditions**: `FX-SYS` (policy `required`, gate `2026-01-01`); a contract on an 8 h pattern in department A with NO authorisation rows; session `qa.pay`
- **Fixture**: `FX-AUTH` `no_cover`: a 12 h record on a work day (OT 4 h = 14,400 s)
- **Actions**: run; read the day; `GET /review-queue?kind=unauthorised_overtime`
- **Expected UI**: T-1 day detail إضافي مفوَّض 0.0 · إضافي غير مفوَّض 4.0; the totals row's two OT columns; T-7 one item under «إضافي غير مفوَّض» showing 4 h, «no cover found», the A-17 link
- **Expected calculation**: 28800 / 14400 / 0 / 0; `authorised 0`, `unauthorised 14400`
- **Expected API**: run `queue_items_opened 1`; the trace `authorisation` step `{policy: required, cover: none, authorised 0, unauthorised 14400, note: no_authorisation}`
- **Expected DB**: `day_classification_authorisation` CHECK holds (0 + 14400 = 14400)
- **Oracle**: **T1-authored** `authorisation-cases.json` `no_cover`; **T1 (negative)** every corpus OT hour is un-authorised (D3, `05/cementra-main`)
- **Variants**: the same record with `payable_seconds 28800` (no OT) ⇒ `authorised 0 / unauthorised 0`, no item (the split of zero is zero)
- **Cross-module**: D4 (the reader), D7/D6 (the item blocks close — S-049)

### M5-S-041 · The gate date is strict: the day BEFORE it is fully authorised with `gate_off_before_effective_date`; the day ON it needs cover; a NULL gate means "off everywhere"
- **Rules**: M5-R-D2, M5-R-D10, M5-R-D13
- **Preconditions**: `FX-SYS` with `legal_entity.ot_authorization_gate_from` set to `2026-06-01` (owner SQL / the phase-3 settings route); no authorisations
- **Fixture**: `FX-AUTH` `before_gate` (2026-05-31, 4 h OT) and `after_gate_needs_cover` (2026-06-02, 4 h OT); a third record ON 2026-06-01
- **Actions**: run 2026-05 and 2026-06; read the three; `GET /classification/runs/{id}` for both
- **Expected UI**: 05-31's trace authorisation step reads `policy=not_required; note=gate_off_before_effective_date`; T-7 items only for June
- **Expected calculation**: 05-31 `authorised 14400 / unauthorised 0`; 06-01 and 06-02 `0 / 14400`
- **Expected API**: the note is on the TRACE, not on the run row (gate re-run item 1's correction of gate §3 item 1); two `unauthorised_overtime` items (June)
- **Expected DB**: —
- **Oracle**: **T1-authored** `authorisation-cases.json` (`gate_rule`: strict `<`); PD-13 (third meeting §5.1: parallel-run months evaluate with the gate OFF)
- **Variants**: gate `NULL` ⇒ no pre-gate exemption for ANY date, so all three need cover (`overtime-coverage-reader.ts` L168–170 tests `gate !== null AND entry_date < gate`); the reader's own phrase «NULL means the gate is off everywhere» must be read as «no exemption window», not «authorisation off» — assert the three records queue
- **Cross-module**: D4 (the gate lives on `legal_entity`, 0303; STATUS carried-forward 36 / `QA-65`: phase 5's per-period reading is dead)

### M5-S-042 · A 10 h department ceiling over three 4 h overtime days consumes 4 / 4 / 2 in entry-date order; the third day queues 2 h; exact exhaustion is not a breach
- **Rules**: M5-R-D4, M5-R-D5
- **Preconditions**: `FX-SYS`; three contracts in department B; a `department_period` authorisation 2026-07-01→31, `hours_ceiling 10`, `document_key` attached (`POST /overtime-authorizations` multipart, A-17's shape)
- **Fixture**: `FX-AUTH` `partial_cover_with_ceiling`: 4 h OT on 07-10, 07-11, 07-12 (one record each)
- **Actions**: run the department-month; read the three days; `GET /overtime-authorizations/{id}` (remaining)
- **Expected UI**: T-7 exactly one item (07-12, 2 h); A-17 shows `consumed 10 h / ceiling 10 h`
- **Expected calculation**: 07-10 `14400 / 0`; 07-11 `14400 / 0`; 07-12 `7200 / 7200`
- **Expected API**: run `queue_items_opened 1`; the 07-12 trace step names the cover `overtime_authorization#…` with `remaining before 7200 / after 0`
- **Expected DB**: `overtime_authorization.consumed_seconds = 36000` after the run
- **Oracle**: **T1-authored** `authorisation-cases.json` `partial_cover_with_ceiling` (`consumption_order: entry-date order … re-derived from scratch on every run`)
- **Variants**: (a) a fourth 4 h day 07-13 ⇒ `0 / 14400` (ceiling exhausted: reader reason `ceiling_exhausted`); (b) a 10 h-exactly ceiling met by 4 + 6 on two days ⇒ both fully authorised, no item (exhaustion ≠ breach)
- **Cross-module**: D4 (A-17, the `ceiling_not_exceeded` CHECK on the authorisation row — STATUS CF-35: classification clamps, the CHECK never raises)

### M5-S-043 · A department toggled `not_required` authorises all overtime — and the choice is reported on every record's trace, never silent
- **Rules**: M5-R-D3, M5-R-D10
- **Preconditions**: `FX-SYS` forked with an `ot_authorization {mode: not_required}` rule targeted at department C (site-level `qa.pay` authoring; `qa.super` activates); records dated after the fork's `effective_from`
- **Fixture**: `FX-AUTH` `department_not_required`: 4 h OT, no cover
- **Actions**: run; read the day and its trace; read the run summary
- **Expected UI**: T-1 إضافي مفوَّض 4.0; T-7 no item; the T-7 `UnauthorisedOvertime` renderer shows the `not_required` note when an item DOES exist for a neighbouring department
- **Expected calculation**: `authorised 14400 / unauthorised 0`
- **Expected API**: trace `authorisation` step `{policy: not_required, note: department_not_required, rule_id: <the department rule>}`; the run summary lists the `not_required` cohort ("the CHOICE is reported in the run summary; never silent" — spec §2.4 L225) — assert what the run row / summary actually carries
- **Expected DB**: —
- **Oracle**: **T1-authored** `authorisation-cases.json` `department_not_required`; third meeting §1.2 L31 (the per-department switch, «أي واحد بطلع نص ساعة زيادة بصير بده إضافة»)
- **Variants**: the seeded `DD_NOTE.ot_authorization` says the mode is unconfirmed — the run report is where a site's `not_required` choice becomes visible to the customer
- **Cross-module**: D0 (rule authoring per department)

### M5-S-044 · `required_above_threshold`: a record AT the threshold needs no cover (strict `>`); the free pool is per contract per calendar month and is consumed in entry-date order
- **Rules**: M5-R-D3, M5-R-D5
- **Preconditions**: a fork with `ot_authorization {mode: required_above_threshold, threshold_hours_per_period: '8.0000'}` on department D; no cover
- **Fixture**: one contract: 07-05 OT 8 h exactly; 07-06 OT 1 h; a second contract in the same department: 07-05 OT 3 h
- **Actions**: run; read the three
- **Expected UI**: T-7 one item (contract 1, 07-06, 1 h)
- **Expected calculation**: contract 1: 07-05 `28800 / 0` (free pool 8 h, exactly consumed), 07-06 `0 / 3600` (pool exhausted, no cover); contract 2: `10800 / 0` (its OWN pool)
- **Expected API**: traces: 07-05 `note: below_threshold`; 07-06 `note: no_authorisation` with `free_remaining 0`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-183 strict `>`; PD-350 per-contract-month pool)
- **Variants**: the same two days in the OPPOSITE run order (07-06 first) is refused at the split service (out-of-order entry dates — a defect, `third-pass-authorisation.spec.ts`) — the runner sorts, so only a unit-level probe reaches it
- **Cross-module**: D0 (the threshold parameter, `Hours.fromDecimalHours`)

### M5-S-045 · Two contracts of one person on one day share NO ceiling by accident: each record's cover is searched by its own scope, and equality of entry dates is allowed by the order rule
- **Rules**: M5-R-D4, M5-R-D5
- **Preconditions**: `FX-WIT-MAY`'s عتويل (two contracts in `CEM-D05`); a `person_period` authorisation for عتويل 05-01→31, ceiling 3 h
- **Fixture**: the witness's 05-24 records (both contracts carry OT after the crossing/discretion: 0.64 h and 1.28 h measured at the gate)
- **Actions**: run 2026-05; read both days
- **Expected UI**: T-4 strips إض. مفوَّض 0.6 / 1.3 (hours strings), إض. غ.مفوَّض 0 / 0
- **Expected calculation**: both authorised in full (0.64 + 1.28 = 1.92 h < 3 h); `consumed_seconds 6912`
- **Expected API**: the two traces name the SAME `overtime_authorization#…`
- **Expected DB**: —
- **Oracle**: none — measured (gate re-run: 1.92 h authorised after a 10 h department cover); the person-scope cover is spec-derived
- **Variants**: ceiling 1 h ⇒ the first record (by entry-date order, then contract id) takes 0.64 h, the second gets 0.36 h authorised / 0.92 h unauthorised — WHICH contract is "first" on an equal date is the reader's order, unstated by any customer source
- **Cross-module**: D2 (two contracts, one person), D4

### M5-S-046 · `overtime_eligible = false` (BR-21): the hours are still classified as overtime, the third pass marks them authorised with `contract_not_eligible`, and nothing is lost
- **Rules**: M5-R-D6, M5-R-K5
- **Preconditions**: `FX-SYS`; `FX-GRID-07-jpmc-shadeeh` rows 29/34/35/36/37/47/54 loaded with `employment_contract.overtime_eligible = false` (the "policy" reading of D3), and once more with `true` (the "error" reading)
- **Fixture**: the seven rows' July grids
- **Actions**: run the department-month twice (one per reading); `GET /classification/summary?department=`
- **Expected UI**: T-1 shows OT on all seven rows in BOTH readings (the hours are recorded either way — BR-21)
- **Expected calculation**: Σ overtime = **385.5 h** (78 + 60 + 81 + 81 + 40.5 + 3 + 42) in both; ineligible: `authorised 385.5 h / unauthorised 0`, no items; eligible (seed gate, no cover): `0 / 385.5 h`, seven items
- **Expected API**: ineligible traces `{policy: not_required, note: contract_not_eligible, rule_id: null}`
- **Expected DB**: `overtime_seconds` identical across readings
- **Oracle**: **T1 `grid:07-jpmc-shadeeh`** rows with `cell_kinds.overtime = blank` (`expected_totals.overtime` 78/60/81/81/40.5/3/42; `continuity_flag false`); PRD §8.2 row 1 (+385.5 h ≈ +1,185 JOD is the EXPECTED delta)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D2 (`overtime_eligible` is a contract column), D6 (pays nothing for the ineligible seven; the `+1,185 JOD` delta is the ELIGIBLE reading — which reading the corpus gate uses is M6's)
- **Predicted at baseline**: as expected for the buckets; the "authorised" label on an ineligible contract's OT is the `QA-127` ambiguity, not a predicted failure

### M5-S-047 · A retroactive authorisation created from A-17 covers the record in the SAME transaction, resolves the exact open item `authorisation_attached`, and counts it — no manual re-run
- **Rules**: M5-R-D7, M5-R-M6
- **Preconditions**: S-040's world (one open item, 4 h unauthorised); session `qa.pm` on A-17
- **Fixture**: `POST /overtime-authorizations` multipart `{scope_kind: department_period, from 07-01, to 07-31, hours_ceiling 10, reason_code_id, document}` for department A
- **Actions**: send; read the response's run (`authorisation_change`); `GET /review-queue?kind=unauthorised_overtime&status=resolved`; `GET /classification/summary`
- **Expected UI**: T-7's count for the kind drops to 0 without any run action; T-1's OT columns move from 0 / 4.0 to 4.0 / 0
- **Expected calculation**: `authorised 14400 / unauthorised 0`
- **Expected API**: `201` and, in the same transaction, a run `{trigger_kind: authorisation_change, record_count ≥ 1, queue_items_closed 1}`; the item `resolved / authorisation_attached` with the cover reference and the actor
- **Expected DB**: one run per month the authorisation spans (a 06-15→07-15 cover opens two)
- **Oracle**: none — spec-derived (spec §2.9; P4-FIX-06's atomic exact-subject UPDATE)
- **Variants**: (a) an unrelated open item (another department) stays open; (b) an unchanged re-run closes nothing (`queue_items_closed 0`); (c) a stale item whose record's `input_hash` is unchanged is still reconciled (FIX-06's before-the-early-return order)
- **Cross-module**: D4 (A-17, the multipart route, PD-279 entity-scoped reason)

### M5-S-048 · Revoking the cover opens an `authorisation_change` run over its scope × months, moves the split back to unauthorised, and opens a NEW item
- **Rules**: M5-R-D7
- **Preconditions**: S-047's world
- **Fixture**: `POST /overtime-authorizations/{id}/revoke {reason_code_id}`
- **Actions**: send; read the run; read the day; `GET /review-queue?kind=unauthorised_overtime&status=open`
- **Expected UI**: T-7 one open item again; A-17 shows the row `revoked` (never deleted)
- **Expected calculation**: `authorised 0 / unauthorised 14400`
- **Expected API**: the run's scope = the authorisation's real `OtScopeKind` and exact `from/to` (`writer-triggers-classification` «AUTHORISATION/scope-mapping»); a second, distinct item id (the first stays `resolved`)
- **Expected DB**: `overtime_authorization.status = revoked`; `consumed_seconds` no longer charged
- **Oracle**: none — spec-derived
- **Variants**: revoking a `person_period` / `contract_period` cover maps to a `person` / `contract` run scope
- **Cross-module**: D4 (PD-343: revoke is a status change, 200)

### M5-S-049 · `unauthorised_overtime` blocks the monthly close by default; a site rule may lower it and the lowering is reported
- **Rules**: M5-R-D9, M5-R-L5
- **Preconditions**: S-040's world (one open item); phase 5's close path as `qa.pay`; a second world with a site `queue_sla` rule `by_kind.unauthorised_overtime.blocks_close = false` activated
- **Fixture**: the open item
- **Actions**: propose the close in each world; read P-11
- **Expected UI**: P-11 lists the item under the blocking reasons (world 1); world 2 closes and the completeness/activation report of the lowered rule named the choice
- **Expected calculation**: n/a
- **Expected API**: world 1 `409 BlockingItems` naming the item; world 2 the proposal succeeds
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §1.2 L28 «بسكّر عليك الإقفال»)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6/D7 (the close is M7's; M5 asserts only the kind's default)

### M5-S-050 · The corpus volume: Cementra main May's 22 daily-wage rows carry 2,586 h of OT and JPMC July's 385.5 h — with the gate on and no cover, every hour queues and the item count equals the records with `unauthorised > 0`
- **Rules**: M5-R-D11, M5-R-K1
- **Preconditions**: `FX-GRID-05-cementra-main` and `FX-GRID-07-jpmc-shadeeh`; `FX-SYS` (gate `2026-01-01`)
- **Fixture**: the two grids as loaded
- **Actions**: run each department-month; `GET /classification/summary?department=`; count `unauthorised_overtime` items
- **Expected UI**: T-1 totals row OT unauthorised 2,586.0 (Cementra) / 391.5 (JPMC, incl. قصي's 6 h) — as `hours` strings
- **Expected calculation**: Cementra Σ `overtime_unauthorised` = **9,309,600 s** (2,586 h) over the 22 `يوميات` rows, 0 over the 39 `شهري` (their `expected_totals.overtime` sum is what it is — assert from the grid); JPMC Σ = 391.5 h; items = the number of day rows with `overtime > 0` (count them from `grid:*` `days[].expected.overtime > 0`)
- **Expected API**: `queue_items_opened` = that count
- **Expected DB**: —
- **Oracle**: **T1 `grid:05-cementra-main`** (Σ `expected_totals.overtime` over rows with `attendance_type يوميات` = 2,586); **T1 `grid:07-jpmc-shadeeh`** (385.5 over the seven + 6 for row 48)
- **Variants**: with the gate AFTER the month (`2026-06-01` for May): 0 items, every hour `gate_off_before_effective_date` — the parallel-run reading PD-13 requires for the corpus gate
- **Cross-module**: D6 (PRD §8.2's "match that site's observed parameters" — the gate must be off for May/July)

### M5-S-051 · An `ot_authorization` rule targeted at a PERSON (third meeting: «على مستوى الموظف والقسم») never resolves — the coverage reader's subject is (legal_entity, department, date) only
- **Rules**: M5-R-D3
- **Preconditions**: a fork with `ot_authorization {mode: not_required}` targeted at `person_id = <X>` (scope_level person) and the system default `required`; X in a department with no department rule; no cover
- **Fixture**: X's 4 h OT record; a colleague Y's identical record
- **Actions**: `POST /rule-sets/{fork}/completeness-check`; activate; run; read both traces
- **Expected UI**: A-12 accepts the person rule; A-10 lets it be authored
- **Expected calculation**: X `authorised 14400 / 0` (the person rule wins for X by the scope chain); Y `0 / 14400`
- **Expected API**: X's trace `rule_id` = the person rule
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §1.2 L31: «تُعرَّف صلاحية التفويض على مستوى الموظف والقسم»)
- **Variants**: a SITE-targeted rule (a whole site `not_required`) — the reader's subject has no `site` either
- **Cross-module**: D0 (the resolver honours person scope everywhere else — S-057), D4 (the reader)
- **Predicted at baseline**: X `0 / 14400` like Y — `loadOtAuthorizationRule` builds `{legal_entity, department, tags: [], date}` (`overtime-coverage-reader.ts` L131–141); the person rule is unreachable — `QA-127`, P16

### M5-S-052 · Two runs of one month re-derive ceiling consumption from scratch: `consumed_seconds`, the splits and the item set are identical after the second run
- **Rules**: M5-R-D12, M5-R-G2
- **Preconditions**: S-042's world after its first run (`consumed 36000`)
- **Fixture**: nothing new
- **Actions**: run the department-month again; read `overtime_authorization.consumed_seconds`, the three days, the items
- **Expected UI**: unchanged
- **Expected calculation**: still 4 / 4 / 2; `consumed_seconds 36000` (not 72,000)
- **Expected API**: run 2 `changed 0, unchanged 3, queue_items_opened 0, queue_items_closed 0`
- **Expected DB**: no new traces
- **Oracle**: none — spec-derived (spec §2.4 L238 "re-running the month re-derives consumption from scratch")
- **Variants**: a NEW 4 h record inserted for 07-09 (earlier than the three) and a re-run ⇒ the order changes: 07-09 4 / 07-10 4 / 07-11 2 / 07-12 0 — the 07-11 and 07-12 rows are `changed`, two items now
- **Cross-module**: D4 (`consumed_seconds` persistence)

### M5-S-053 · T-7's `unauthorised_overtime` item renders the hours, the cover searched, the policy note and the A-17 link; the summary reports the two OT halves separately with a row count
- **Rules**: M5-R-J3, M5-R-I6
- **Preconditions**: S-040's world; a browser as `qa.pm`
- **Fixture**: the item; `GET /classification/summary?department=A&period=2026-07`
- **Actions**: open T-7 → «إضافي غير مفوَّض»; follow the A-17 link; read the summary
- **Expected UI**: the item card: «4 س», «لم يُعثر على تفويض», the link to `/admin/ot-authorisations` (the registry path for A-17); T-1 totals row: two distinct OT columns
- **Expected calculation**: summary `overtime_authorised.seconds 0`, `overtime_unauthorised.seconds 14400`, `total_row_count` = the number of classified days
- **Expected API**: as calculated; `hours` strings `"0"` and `"4"`
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §5 L340; INV-9)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (A-17)

### M5-S-054 · The cumulative crossing (PD-350): with an 8 h monthly threshold, 5 h then 5 h of OT — the second record is individually below the threshold but the accumulated pool is exhausted; only the 2 h excess needs cover and only that excess consumes a ceiling
- **Rules**: M5-R-D3, M5-R-M3
- **Preconditions**: S-044's fork (`required_above_threshold 8 h`); a `department_period` cover with ceiling 1 h
- **Fixture**: one contract: 07-05 OT 5 h; 07-06 OT 5 h
- **Actions**: run; read both; read the cover's `consumed_seconds`
- **Expected UI**: T-7 one item (07-06, 1 h)
- **Expected calculation**: 07-05 `18000 / 0` (free 8 → 3 remaining); 07-06 free part 3 h + excess 2 h: 1 h covered by the ceiling ⇒ `authorised 14400 / unauthorised 3600`; `consumed_seconds 3600` (never the free 3 h)
- **Expected API**: 07-06's trace names the cover with `remaining 3600 → 0`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-350's ruling; `third-pass-authorisation.spec.ts` «including cumulative crossings»)
- **Variants**: charging the reader's whole-record `covered.seconds` would spend 5 h against the 1 h ceiling — the PD-189 defect this rule refused
- **Cross-module**: D4 (`cover()` unchanged, PD-189)

### M5-S-055 · A misconfigured threshold that is not a whole number of seconds fails loudly on the first record — never rounded, never a silent default
- **Rules**: M5-R-D8, M5-R-I12
- **Preconditions**: a fork with `threshold_hours_per_period: '8.0001'` (owner SQL if the template regex refuses it at save — check)
- **Fixture**: any record with OT in the department
- **Actions**: run
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: the run does NOT complete the subject with a rounded threshold; the failure is a `RangeError` propagated (a 500-class defect on the manual route, "a bug, surfaced loudly")
- **Expected DB**: no row for the subject
- **Oracle**: none — spec-derived (PD-188)
- **Variants**: `'8.5'` (30,600 s) is a valid threshold
- **Cross-module**: D0 (A-10's form)

## E. Multipliers, the qualifying day and the premium denominator

### M5-S-056 · Every record resolves all seven kinds against the system defaults: `resolved_multipliers {ot {value '1.0000' = basic_hourly}, rest_day {value '1.5000'}, ph {value '1.5000'}}` with rule ids, scope `system`, a `because`, and never a JOD
- **Rules**: M5-R-E1, M5-R-E2, M5-R-E9
- **Preconditions**: `FX-SYS`; any classified record (S-001)
- **Fixture**: the day read and its trace
- **Actions**: `GET /classification/day?record=`; `GET /traces/{id}`
- **Expected UI**: P-4 / T-1 trace shows seven استهداف steps (one candidate each)
- **Expected calculation**: n/a
- **Expected API**: `resolved_multipliers.ot.value === '1.0000'` (the `basic_hourly`, NOT the 1.25 multiplier — M5-R-E2), `rest_day.value === '1.5000'`, `ph.value === '1.5000'`; `qualifies_as_worked_day true`; the trace's seven `rule` steps each `matched.length 1`, `won true`, `ruleSetVersion 1`
- **Expected DB**: `resolved_multipliers` jsonb as above; no key contains a dinar
- **Oracle**: **T1** — the monthly formulas: OT ×1.25, rest ×1.5, PH ×1.5 (X5 §0.2; req §4.4 table) are what the DEFAULTS encode; the stored `ot.value 1.0` is a build convention (D4's `basic_hourly`)
- **Variants**: a person with no deals resolves one candidate per kind (`multiplier-person-scope` «leaves a person with no deals on the system rules»)
- **Cross-module**: D0 (the resolver), D6 (re-resolves in its snapshot — informative here)

### M5-S-057 · D5: طه حسن resolves `rest_day_multiplier 1.5` at person scope over the Phosphate profile's 1.25; his colleague on the same pattern resolves 1.25; the trace names both candidates and the winner
- **Rules**: M5-R-E3, M5-R-E10, M5-R-J6, M5-R-E8
- **Preconditions**: a fork with the PHOSPHATE profile applied to JPMC (`apply`, M1-R-G2 — rest 1.25 for the site) PLUS a person-scope `rest_day_multiplier {multiplier: '1.5000'}` for طه حسن and عبد العظيم (the spec's seed examples live on the DRAFT profile — author them on the fork); activated by `qa.super`
- **Fixture**: `FX-GRID-07-phosphate` rows 38 (طه) and 42 (عبد العظيم, all blank — use row 38 and a colleague on `T`)
- **Actions**: run; read both days; read طه's trace
- **Expected UI**: T-1 trace for طه: a second استهداف/أولوية pair (two candidates); «scope=person(…) > scope=site(…)»
- **Expected calculation**: buckets identical for both (the ordinary identity); `resolved_multipliers.rest_day.value` `'1.5000'` (طه) vs `'1.2500'` (colleague)
- **Expected API**: طه's `rule` step for `rest_day_multiplier`: `matched [{scope person, won true, priority}, {scope site, won false}]`, `ruleId` = the person rule
- **Expected DB**: —
- **Oracle**: **T1** — Phosphate rows 38/42 `AW ×1.5` flat (X7 §3.3, `05/README`-class evidence in `07/phosphate` report); the profile's 1.25 is req §9.1's shifts value
- **Variants**: the same deal expressed as a TAG (`has 'deal-1.5'`) — S-063
- **Cross-module**: D0 (person-scope rules, M1-R-B*), D6 (the 1.5 JD/h flat is D6's pricing — here only the ratio)

### M5-S-058 · D4: احمد غنيمه resolves a person-scope `ot_rule {variant: same_rate}` over the site's flat 1 JD/h; his buckets are the ordinary identity (345 h on K)
- **Rules**: M5-R-E3, M5-R-K7
- **Preconditions**: a fork with a person-scope `ot_rule {variant: 'same_rate'}` for غنيمه; `FX-GRID-07-jpmc-shadeeh` row 31
- **Fixture**: the row's July grid
- **Actions**: run; read the summary for his contract and one day's trace
- **Expected UI**: —
- **Expected calculation**: basic/overtime per the grid (`expected_totals` of row 31); `resolved_multipliers.ot.rule_id` = the person rule, `kind ot_rule`, `scope person`
- **Expected API**: as calculated
- **Expected DB**: —
- **Oracle**: **T1 `grid:07-jpmc-shadeeh`** row 31 (`AV=(20/11)×AK`, X7 §2.4 L135)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (the 20/11 day-rate pricing — `personal_flat_day` variant is a pay-model matter)

### M5-S-059 · The multiplier grid is per ATTENDANCE TYPE (monthly 1.5/1.5, shifts 1.25/1.5, daily plain/—): a monthly worker at a shifts site must resolve rest 1.5; a Maint monthly worker must resolve PH 1.5
- **Rules**: M5-R-E4, M5-R-E5, M5-R-E1
- **Preconditions**: two forks: (a) PHOSPHATE applied to JPMC, the ONE `شهري` row of `grid:07-phosphate` (row 30, ايمن, pattern M, 52 h rest-day work); (b) MAINT applied to ATR (the OMCO/MHD site) with a monthly worker whose May has 14 h of PH work and 8 h of rest-day work (Hussam, case E2)
- **Fixture**: the two workers' months
- **Actions**: run each; read `resolved_multipliers` on a rest-day-work row and a PH-work row
- **Expected UI**: —
- **Expected calculation**: (a) `rest_day.value '1.5000'` (monthly); (b) `rest_day.value '1.5000'` and `ph.value '1.5000'` with `ph` ENABLED
- **Expected API**: as calculated, with the winning rule targeted by `attendance_type = شهري` (or a per-type rule set the profile should carry)
- **Expected DB**: —
- **Oracle**: **T1** — `grid:07-phosphate` row 30 is monthly (`AY ×1.5` for شهري in the same file, X7 §3.3); Maint's 42 monthly rows pay PH ×1.5 on 1,289 h and rest ×1.5 (`05/README.md` L44; VA §13 table «Maint … ×1.5 … ×1.5 hardcoded»)
- **Variants**: the seeded description of MAINT («يوميات — 18/16», Cementra main's formula) vs the customer answer («شفت ١٢×٢ … عقود شهرية») — S-059 doubles as the profile-identity check
- **Cross-module**: D0 (profile authoring), D6 (the money)
- **Predicted at baseline**: (a) `rest_day.value '1.2500'` for the monthly man (one rule per profile, `rule-parameters.ts` L161–164); (b) `rest_day '1.0000'` and `ph_multiplier.enabled false` for every Maint worker (L162, L166–169) — `QA-116`, P5

### M5-S-060 · The qualifying day: `any_basic_hours` counts a worked 6 h transition day as a full day; `min_hours_threshold` (DD-3 / FR-FRI-4's configurable threshold) cannot be configured
- **Rules**: M5-R-E6
- **Preconditions**: S-008's world (a 6 h Sunday worked 6 h; a 4 h Sunday); a fork attempting `qualifying_day {rule: 'min_hours_threshold', threshold_hours: '7.5000'}`
- **Fixture**: the A1 July month
- **Actions**: run; `GET /classification/summary?contract=` (qualifying_days); save the fork's rule
- **Expected UI**: T-1 totals `qualifying_days`
- **Expected calculation**: under the default: 07-05 and 07-19 (6 h) and 07-26 (4 h) all `qualifies_as_worked_day true` (basic > 0); `qualifying_days` = the number of days with basic > 0; under a 7.5 h threshold the three Sundays would NOT qualify
- **Expected API**: the fork's rule saves (`201`) and the threshold applies after activation
- **Expected DB**: —
- **Oracle**: **T1** — Cementra `BA = COUNTIF(basic > 0) / days × allowance` (X5 §0.2 L84; BR-11 "a worked 6 h transition day counts as a full day by the live formula"); the manual 7.5 h discount seen once (req L197)
- **Variants**: a zero-hour work day (`A = 0`) never qualifies
- **Cross-module**: D6 (rest proration and allowance proration consume the flag)
- **Predicted at baseline**: the rule save **422** (`qualifying_day.ts` L10 `z.enum(['any_basic_hours'])`) — `QA-115`, P4

### M5-S-061 · BR-3 / INV-16 at configuration: `premium_denominator 248` against basic المطلوب (156/144) is a `denominator_inversion` ERROR naming the shifts cohort; the plan default passes; a flat 1.00 JD/h OT under basic 1.75 is a warning that blocks activation until acknowledged
- **Rules**: M5-R-E7, M5-R-K8
- **Preconditions**: a fork as `qa.pay`; the GAS cohort (`GAS1`/`GAS2` shifts, in-file per M3's `FX-GAS`) and a daily-wage cohort; `qa.super` to activate
- **Fixture**: (1) `ot_rule {premium_denominator: '248.0000', basic_denominator: '1.0000'}` on the GAS site; (2) the default; (3) `ot_rule {variant: flat_per_hour, premium_flat_hourly: '1.0000'}` on a daily cohort whose basic is 1.75/h
- **Actions**: completeness-check each; activate; acknowledge (3)'s warning; activate
- **Expected UI**: A-12: (1) one error `denominator_inversion` with `parameter: premium_denominator` and the rule id as the fix link (gate re-run item 7: «1 error … naming the شفتات cohort»); (3) a warning with an acknowledge control
- **Expected calculation**: n/a (the arithmetic is phase 5's)
- **Expected API**: (1) activation refused; (2) activates; (3) refused until acknowledged, then activates with the acknowledgement on the report
- **Expected DB**: —
- **Oracle**: **T1** — GAS PH 1.754 vs basic 1.859/2.014; +347.00 JOD on the pattern denominator (`05/README.md` L60); JPMC/Shidiya/GAS daily OT flat 1 JD/h under 1.75 (X7 §2.2)
- **Variants**: site targeting takes the site ID, not the code (the walk's first attempt with `'JPMC'` matched no cohort)
- **Cross-module**: D0 (completeness), D6 (`inv-16.spec.ts` halts the RUN at the cohort — the money half)

### M5-S-062 · A fingerprint-exempt contract classifies exactly like any other; the premium denial is downstream
- **Rules**: M5-R-E13
- **Preconditions**: `FX-SYS`; a contract tagged/attributed `fingerprint_exempt` (D2's attribute) on an 8 h pattern
- **Fixture**: 10 h on a work day; 4 h on a rest day (accepted)
- **Actions**: run; read both
- **Expected UI**: T-1 shows the ordinary buckets
- **Expected calculation**: 28800 / 7200 / 0 / 0 and 0 / 0 / 14400 / 0
- **Expected API**: `resolved_multipliers` present as for anyone; no `fingerprint_exempt_policy` step in the classification trace (it is not one of the seven kinds)
- **Expected DB**: —
- **Oracle**: none — meeting-derived (FR-EMP-11: "suggested hours for documentation only")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (`fixed_salary_no_premiums`)

### M5-S-063 · A tag-targeted `ph_multiplier` passes the completeness check and never resolves at run time — the classification subject carries `tags: []`
- **Rules**: M5-R-E10
- **Preconditions**: a tag `eid-deal` (A-16, `applies_to contract`) with a dated membership for contract X (M1-R-A7); a fork with `ph_multiplier {multiplier: '1.2500'}` targeted `tag has eid-deal`; a PH-work record for X and for an untagged Y
- **Fixture**: 8 h on 2026-05-25 for both
- **Actions**: completeness-check (expect the tagged cohort to resolve the tag rule); activate; run; read both `resolved_multipliers.ph`
- **Expected UI**: A-12 lists the tag cohort resolving the 1.25 rule
- **Expected calculation**: X `ph.value '1.2500'` (rule id = the tag rule); Y `'1.5000'`
- **Expected API**: X's `rule` step `matched` includes the tag rule as winner
- **Expected DB**: —
- **Oracle**: none — spec-derived (PRD §4 targeting; third meeting §5.4: tags live on the contract; M1-R-A6/A7)
- **Variants**: a tag rule that is the ONLY `ph_multiplier` for a cohort (system default removed on the fork) ⇒ completeness green (cohorts carry tags), run halts `NoRuleResolves` for every subject
- **Cross-module**: D0 (the tag model — M1), D6 and D3 send `[]` too (`inputs.ts` L435, `flip/preview.ts` L183)
- **Predicted at baseline**: X resolves `'1.5000'` from the system rule — `runner.ts` L1477 `tags: []` — `QA-120`, P9

### M5-S-064 · A tie halts the SUBJECT, not the run: two site-scope `rest_day_multiplier` rules at equal priority ⇒ `AmbiguousRuleResolution` naming both, the other subjects complete, the halted subject keeps its previous row; a subject with no candidate halts `NoRuleResolves`
- **Rules**: M5-R-E9, M5-R-G6, M5-R-L9
- **Preconditions**: a fork with two `rest_day_multiplier` rules on site JPMC, same `scope_level`, same `priority` (the completeness check refuses this as `ambiguous` — bypass by owner SQL, or activate before the second rule as PD-351's window allows); two contracts, one at JPMC, one elsewhere
- **Fixture**: one record each
- **Actions**: run the site-month; `GET /classification/runs/{id}`; `POST /classification/reclassify` for the JPMC record
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: run `status complete`, `halted_count 1`, `halts[0] {subject, rules: [id1, id2]}`; the other record classified; `reclassify` answers **409 `AmbiguousRuleResolution`** with `details.rules` both ids; a `PUT /attendance/{id}` on the JPMC record still answers 200 (the write is never refused) and its run reports `halted 1`
- **Expected DB**: no new row/trace for the halted subject; the `SAVEPOINT classification_subject` rolled back only that subject's writes
- **Oracle**: none — spec-derived (spec §2.9 L280; PRD §4.2 "ties halt")
- **Variants**: remove ALL `ph_multiplier` rules on the fork ⇒ `NoRuleResolves` halt with `details.subject`
- **Cross-module**: D0 (M1-R-B* tie law; `gates/p0/tie-halts`)

## F. The person-day layer and concurrency (FR-EMP-16)

### M5-S-065 · عتويل's 496 h through the runner: 62 contract-day rows with 0 overtime AND 31 person-day rows with 8 h statutory overtime each, `day_sum_only`
- **Rules**: M5-R-F1, M5-R-F4, M5-R-K2, M5-R-F8, M5-R-F10
- **Preconditions**: `FX-GRID-05-cementra-other` rows 32/33 (عتويل ×2, 248 h each, no instants)
- **Fixture**: the two rows' May grids (31 × 8 h each)
- **Actions**: run the department-month; `GET /classification/summary?contract=` ×2; `GET /classification/person-day?person=&period=2026-05`
- **Expected UI**: T-4: two strips 248.0 basic / 0 OT each; person-day card 31 days, each أساسي نظامي 8 · إضافي نظامي 8; «فحص مجموع اليوم فقط»
- **Expected calculation**: per contract-day 28800 / 0 / 0 / 0; per person-day `total 57600, statutory_basic 28800, statutory_overtime 28800, contract_count 2, over_16h false` (16 h is not > 16 h), `concurrency_check_kind day_sum_only`; Σ statutory OT = **892,800 s = 248 h**
- **Expected API**: person-day `total_row_count 31`, `contributing_contract_ids` both
- **Expected DB**: 31 current person-day rows
- **Oracle**: **T1 `grid:05-cementra-other`** rows 32/33 (`expected_totals.overtime 0` each — the per-contract half); the 248 h person-day figure is DESIGN (req D2 "never customer-confirmed")
- **Variants**: النجار (row 35): ONE contract with 496 h on a 248 roster ⇒ 248 basic / **248 OT** by BR-1 (the corpus's own `expected_totals`) — not a D2 case at all; person-day 16 h/day × 31 with `contract_count 1`
- **Cross-module**: D2 (two contracts), D6 (pay per contract; the compliance figure for phase 8)

### M5-S-066 · `over_16h` is FALSE at exactly 16 h 0 s and TRUE at 16 h 1 s; the flag and the phase-3 item agree
- **Rules**: M5-R-F3
- **Preconditions**: `FX-PD` `totals-only-day.json` (two 8 h contracts, 2026-05-14) and a variant with 28,801 s on the second
- **Fixture**: the two person-days
- **Actions**: run; read `GET /classification/person-day?person=&date=`; `GET /review-queue?kind=over_16h_person_day`
- **Expected UI**: T-4 shows the alert line only for the second
- **Expected calculation**: first `over_16h false, over_24h false`; second `over_16h true, over_24h false`
- **Expected API**: exactly one `over_16h_person_day` item (the second), with reader-compatible evidence
- **Expected DB**: —
- **Oracle**: **T1-authored** `totals-only-day.json` (`over_16h is > not ≥`); FR-ATT-9 "alert, never block"
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (phase 3 raises the same kind at record-write time; this pass reconciles — S-071)

### M5-S-067 · 24 h 1 s in one person-day opens BOTH `over_16h_person_day` and `over_24h_person_day` (independent, PD-165); nothing blocks
- **Rules**: M5-R-F3
- **Preconditions**: a person with two contracts; records 12 h + 12 h 1 s (43,201 s) on one date — or S-012's single 24 h record plus 1 s on a second contract
- **Fixture**: as stated
- **Actions**: run; read the person-day and the two queues
- **Expected UI**: T-4 two alert lines
- **Expected calculation**: `total 86401`, `over_16h true`, `over_24h true`, `statutory_overtime 57601`
- **Expected API**: two items, each once; the HTTP writes that produced the records were 200s
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-165; FR-ATT-9's >24 h HARD FLAG is a flag, not a refusal)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4

### M5-S-068 · With instants on every row the check is `time_overlap`: a 1 h overlap opens `attribution_ambiguous`; rows that only touch open nothing; one untimed row degrades the whole person-day to `day_sum_only`
- **Rules**: M5-R-F4, M5-R-F5
- **Preconditions**: `FX-PD` `overlapping-timed-records.json` (07-14 06:00–14:00 + 13:00–21:00; the 07-15 06–12 + 13–19 control); a third day with one timed and one `times_unknown` row
- **Fixture**: as stated
- **Actions**: run; read the three person-days; `GET /review-queue?kind=attribution_ambiguous`
- **Expected UI**: T-4 «الفحص المطبَّق: تداخل زمني» (or the equivalent label for `time_overlap`) on the first two, «فحص مجموع اليوم فقط» on the third
- **Expected calculation**: 07-14 `time_overlap`, one item (overlap 13:00–14:00, 3,600 s), `total 57600`, `over_16h false`; 07-15 `time_overlap`, no item; day 3 `day_sum_only`, no overlap evaluated
- **Expected API**: the item's evidence names the two contributing record ids and the overlap window
- **Expected DB**: —
- **Oracle**: **T1-authored** `overlapping-timed-records.json` (incl. the negative control «the check RAN and found no overlap»)
- **Variants**: re-running with the same overlap opens no second item (idempotent per person-day)
- **Cross-module**: D4 (geographic implausibility stays phase 3's — its items are referenced, not recomputed), D2 (FR-EMP-2's "reject simultaneous attendance" is a QUEUE, never a rejection — §2.8)

### M5-S-069 · A same-day duplicate-person merge combines two current person-day rows into one (summed, re-derived, `day_sum_only`), supersedes both, and refuses a pair with different statutory bounds before any write
- **Rules**: M5-R-F7, M5-R-M2
- **Preconditions**: two persons P1/P2 (a deliberate duplicate, M2's merge candidates) each with a classified 8 h record on 2026-05-14; owner SQL to set P2's row `statutory_day_seconds` to a different value for the refusal case
- **Fixture**: `POST /persons/merge/preview` then `POST /persons/merge` (M2's route, reason mandatory)
- **Actions**: merge; `GET /classification/person-day?person=P1&date=&include_superseded=true`
- **Expected UI**: E-5 preview lists the person-day collision
- **Expected calculation**: the combined current row `total 57600, statutory_basic 28800, statutory_overtime 28800, contract_count 2, concurrency_check_kind day_sum_only` (UNCONDITIONALLY), both originals `superseded_by` = the new id; with different bounds: preview reports `MergeConflict`, merge **409**, nothing written
- **Expected API**: `include_superseded=true` returns three rows (two superseded + one current); default returns one
- **Expected DB**: `day_classification` rows repointed to P1 by the plain mover
- **Oracle**: none — spec-derived (PD-347)
- **Variants**: days P2 has and P1 does not are repointed, not combined
- **Cross-module**: D2 (M2 owns the merge; INV-8)

### M5-S-070 · Reclassifying a person-day supersedes the prior current row: exactly one CURRENT row per (entity, person, date); the read returns current rows by default and the evidence on request
- **Rules**: M5-R-F6, M5-R-F12
- **Preconditions**: S-065's world; then an adjustment of +1 h on one of عتويل's 05-14 records
- **Fixture**: `PUT /attendance/{id}` +3,600 s
- **Actions**: read `person-day?person=&date=2026-05-14` with and without `include_superseded=true`
- **Expected UI**: T-4 shows 17 h / 9 h statutory OT for the day
- **Expected calculation**: current row `total 61200, statutory_overtime 32400, over_16h true`; the superseded row keeps `total 57600`
- **Expected API**: default: 1 row; with the flag: 2, ordered deterministically; `total_row_count` accordingly
- **Expected DB**: the partial UNIQUE holds; an owner-SQL INSERT of a second current row for the triple is refused
- **Oracle**: none — spec-derived (PD-347)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (the adjustment), D7 (SS day count reads current rows — M7)

### M5-S-071 · The person-day pass is the authoritative re-evaluation of phase 3's 16 h / 24 h items: it opens a missing one exactly once, keeps one open across idempotent re-runs, and closes a stale one when the total drops
- **Rules**: M5-R-F3, M5-R-G2
- **Preconditions**: a person-day of 17 h (two contracts 9 + 8) with NO phase-3 item (owner SQL deletes it, or the records were seeded below the alert); then an adjustment −2 h
- **Fixture**: as stated
- **Actions**: run (opens); run again (no duplicate); adjust; read the queue
- **Expected UI**: T-4's alert line appears, persists, disappears
- **Expected calculation**: n/a
- **Expected API**: after run 1: one open `over_16h_person_day` keyed on `(person, date)`; after run 2: still one; after the adjustment's `attendance_change` run: the item `resolved`
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §2.7 L268)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (`AlertsService.personDay`, PD-197)

### M5-S-072 · The statutory bound is "a parameter" (spec §1.2) and Art. 57 also bounds the week at 48 h — a 10 h × 6 day week is 12 h of weekly statutory overtime the layer must show
- **Rules**: M5-R-F2
- **Preconditions**: `FX-SYS`; one contract, one person; a fork attempting to set a statutory-day parameter (no kind exists — the attempt IS the scenario)
- **Fixture**: six consecutive 10 h days (Sat–Thu)
- **Actions**: run; read the six person-days; look for a weekly figure on T-4 / the API
- **Expected UI**: T-4 per-day أساسي نظامي 8 · إضافي نظامي 2; a weekly line
- **Expected calculation**: per day `statutory_overtime 7200`; per week Art. 57: 60 − 48 = **12 h** (the six daily 2 h sum to the same 12 h here; a 7 h × 7 day week — 49 h — has 0 daily OT and 1 h weekly)
- **Expected API**: `statutory_day_seconds 28800` on every row; the weekly bound: nowhere
- **Expected DB**: —
- **Oracle**: none — statutory (Art. 57/59 as cited by req FR-EMP-16; a secondary source, R6)
- **Variants**: the 7 h × 7 shape is the falsifier a daily-only implementation cannot pass
- **Cross-module**: D8/RP (phase 8 reports)
- **Predicted at baseline**: `STATUTORY_DAY_SECONDS` is a constant (`runner.ts` L157), no rule kind carries it, and no weekly figure exists — `QA-128`, P17

### M5-S-073 · A halted or locked contract's record drops out of the person-day total: phase 3's 17 h alert is CLOSED by the "authoritative" re-evaluation that only saw 9 h
- **Rules**: M5-R-F3, M5-R-G6, M5-R-G7
- **Preconditions**: S-064's tie fork applied to ONE of two contracts of a person (the other contract on a different site); records 9 h (tied site) + 8 h (other); phase 3's `over_16h_person_day` item open from the writes
- **Fixture**: as stated
- **Actions**: run the person-month; read the person-day and the item
- **Expected UI**: T-4 still shows the alert (the person DID work 17 h)
- **Expected calculation**: `total 61200` (both records) — the person-day layer sums the person's ATTENDANCE, whichever contract-day could be classified
- **Expected API**: the item stays open; `over_16h true`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-197/PD-276: the alert sums `attendance_record.payable_seconds` over every record; spec §2.7 calls this pass "authoritative")
- **Variants**: the same with a LOCKED contract-day instead of a halt (`locked_skipped 1`)
- **Cross-module**: D4 (the alert), D6 (the lock)
- **Predicted at baseline**: `total 32400` (only the classified row is summed, `person-day.ts` L563–590), `over_16h false`, and the open item is **resolved** as stale — `QA-128`, P17

### M5-S-074 · A `rejected` record counts toward the person-day total (PD-276) and a withheld out-of-roster record contributes 0
- **Rules**: M5-R-A13, M5-R-F11
- **Preconditions**: a person with a 10 h `rejected` record and a 7 h accepted record on one day; another day with an 8 h work record and an unaccepted 8 h out-of-roster record
- **Fixture**: as stated
- **Actions**: run; read both person-days
- **Expected UI**: —
- **Expected calculation**: day 1 `total 61200`, `over_16h true` (the owner's ruling); day 2 `total 28800` (the withheld record's row has `actual 0`), `contract_count 2`
- **Expected API**: as calculated
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-276 is the owner's confirmed ruling for phase 3; its extension to `day_classification` is spec-derived)
- **Variants**: after acceptance day 2 becomes 57,600 (S-010)
- **Cross-module**: D4, D6 (whether a `rejected` record's buckets are PRICED — M6, `readRollup` has no status filter either)

## G. Runs, triggers, idempotency, locks and the rule-set window

### M5-S-075 · A manual department-month run answers 200 `{run_id}`, replays the same `Idempotency-Key` to the same id, and its row carries the counters and halts
- **Rules**: M5-R-G1, M5-R-G9, M5-R-I8
- **Preconditions**: `FX-WIT-MAY`; session `qa.pay`
- **Fixture**: `POST /classification/run?scope=department&ref=CEM-D05&period=2026-05` with `Idempotency-Key: k1`, twice
- **Actions**: send twice; `GET /classification/runs/{run_id}`
- **Expected UI**: the status bar shows `classification.run.started` then `completed` (if any screen subscribed — none does, S-107)
- **Expected calculation**: n/a
- **Expected API**: both `200 {run_id}` with the SAME id; the run row `{scope_kind department, scope_ref, period '2026-05', trigger_kind manual, status complete, record_count 4, changed_count 4, unchanged_count 0, halted_count 0, halts [], locked_skipped 0, queue_items_opened 4, queue_items_closed 0, rule_set_id, started_at, finished_at}` (the 4 = 1 `midnight_ph_choice` + 3 `unauthorised_overtime`, measured at the gate re-run)
- **Expected DB**: one `classification_run` row
- **Oracle**: none — measured (gate re-run item 1) / spec-derived (spec §4)
- **Variants**: a second call WITHOUT the key opens a second run reporting `changed 0, unchanged 4`
- **Cross-module**: DX (idempotency, M1-R-O*)

### M5-S-076 · Idempotency by hash: an unchanged re-run writes no row and no trace; a +1 h adjustment updates the SAME row in place and appends exactly one new trace
- **Rules**: M5-R-G2, M5-R-H1, M5-R-G5
- **Preconditions**: S-075's world
- **Fixture**: `PUT /attendance/{id}` +3,600 s on one of the four records (as `qa.sup`)
- **Actions**: re-run manually (count rows/traces before and after); adjust; count again
- **Expected UI**: T-1 cell updates within the write's own request (< 300 ms)
- **Expected calculation**: n/a
- **Expected API**: re-run `unchanged 4`; the adjustment's `attendance_change` run `changed 1`
- **Expected DB**: `day_classification` count constant; `resolution_trace` count +1 after the adjustment only; the row's `id` unchanged, `input_hash` changed, an `audit_event` with before/after
- **Oracle**: none — spec-derived (spec §2.9 L279)
- **Variants**: an adjustment that leaves `payable_seconds` unchanged (a note-only correction) ⇒ `unchanged 1`
- **Cross-module**: D4

### M5-S-077 · Every attendance writer classifies its record inside its own transaction: adjustment, manual entry, out-of-roster acceptance, paste apply, offline replay — and a write is never refused by classification
- **Rules**: M5-R-G3, M5-R-M9, M5-R-L8
- **Preconditions**: `FX-SYS`; sessions `qa.sup` (writer) and `qa.pay` (reader); a tablet session for the outbox replay (M4's mechanics, `QA-29`)
- **Fixture**: one write per path
- **Actions**: perform each; for each, `GET /classification/runs?…` is absent (S-106) — read the run through the write's response or `GET /classification/day?record=` (`computed_by_run_id`)
- **Expected UI**: T-1 shows classified buckets immediately after each write
- **Expected calculation**: n/a
- **Expected API**: each write 200/201 AND a `record`-scoped `attendance_change` run `status complete` committed with it (rolling back the write rolls back the run)
- **Expected DB**: `day_classification.computed_by_run_id` = that run
- **Oracle**: none — spec-derived (P4-FIX-12a)
- **Variants**: the replay of a batch of N manual entries opens N record runs
- **Cross-module**: D4 (every writer), the PWA (offline)

### M5-S-078 · A rule-set activation opens one `legal_entity` `rule_activation` run per period with records from `effective_from`, names the run ids in its audit event, and re-derives every record as `changed`
- **Rules**: M5-R-G10, M5-R-G2
- **Preconditions**: `FX-SYS`; a fork by `qa.pay` changing `rounding.granularity`; records dated on/after `FX-CLOCK`'s today (2026-09-17) in two months (September and, with the clock moved, October)
- **Fixture**: `POST /rule-sets/{fork}/activate` as `qa.super` (reason)
- **Actions**: activate; read the audit event's `after.classification_run_ids`; read each run
- **Expected UI**: A-9 shows the activation; the status bar the runs
- **Expected calculation**: n/a
- **Expected API**: `201`; `classification_run_ids` = one per period with records from the activation day onward (an empty array when none); each run `trigger_kind rule_activation`, `triggered_by` the activator, `changed = record_count` (new rule ids)
- **Expected DB**: the supersede, the activation, the runs and the `activate` audit event in ONE transaction
- **Oracle**: none — spec-derived / measured (gate re-run item 8: 1 record / 1 changed)
- **Variants**: records dated BEFORE `effective_from` are not re-run and keep resolving the superseded set (S-085)
- **Cross-module**: D0 (activation — M1-S-013's `QA-83`: effective from today only)

### M5-S-079 · A pattern assignment write opens one `roster_change` run for the touched (contract, period) and refreshes exactly its records
- **Rules**: M5-R-G3, M5-R-M9
- **Preconditions**: S-001's contract with September records; session `qa.sitemgr`
- **Fixture**: `PUT /assignments` moving the contract to a 12 h pattern from 2026-09-10 (M3-S-040's shape)
- **Actions**: send; read the run and the days before/after the 10th
- **Expected UI**: T-1 cells after the 10th re-read (an 11 h day becomes أساسي 11.0 · إضافي 0.0)
- **Expected calculation**: days < 10th unchanged (8 h roster); days ≥ 10th re-split against 12 h
- **Expected API**: one run `{trigger_kind roster_change, scope contract, period 2026-09}` with `changed` = the days ≥ 10th, `unchanged` = the rest
- **Expected DB**: the rostering refresh queue's `classification` consumer consumed at the generation it read (0405)
- **Oracle**: none — spec-derived (P4-FIX-12c; PD-335)
- **Variants**: a range crossing two months opens two runs (S-088)
- **Cross-module**: D3 (M3-S-142: the refresh queue, not an event)

### M5-S-080 · A transition-day override (a confirmed flip) on a classified date refreshes that record; the trace's roster source flips from `pattern_day#…` to `transition_day_override#…`
- **Rules**: M5-R-G3, M5-R-A4
- **Preconditions**: S-004's world with the record classified BEFORE the flip
- **Fixture**: `POST /flips/{preview}/confirm` as `qa.pm` (M3-S-063)
- **Actions**: confirm; read the run and the day's trace
- **Expected UI**: —
- **Expected calculation**: the transition day's buckets against the override's seconds
- **Expected API**: a `roster_change` run `changed ≥ 1`; the trace `input.from` = `transition_day_override#<id>`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (`flip/confirm.ts` drains the queue like every roster writer)

### M5-S-081 · Creating a holiday on a classified work day converts the record's day to holiday; archiving it reverts; a recognition edit opens a run that changes nothing
- **Rules**: M5-R-G13, M5-R-G12
- **Preconditions**: `FX-SYS`; a `CEM-D8-A` contract with an 8 h record on 2026-09-20 (an ordinary work day); session `qa.hr` (holds `rostering.holiday.write`)
- **Fixture**: `POST /holidays {date: 2026-09-20, …}`; later `POST /holidays/{id}/archive`; `PUT /holidays/{id}/recognition` for CL-01
- **Actions**: each; read the day after each
- **Expected UI**: T-1 cell أساسي 8.0 → عطلة 8.0 → أساسي 8.0
- **Expected calculation**: 28800/0/0/0 → 0/0/0/28800 (`roster_day_kind public_holiday`, `roster_seconds 28800` carried) → 28800/0/0/0
- **Expected API**: two `roster_change`-class runs via the refresh queue (`changed 1` each); the recognition edit a `holiday_change` run `{record_count 1, changed 0, unchanged 1}` restricted to the commercial contract
- **Expected DB**: —
- **Oracle**: **T1** — «"PH" is written into the roster template row … a PH day contributes 0 to المطلوب» (X7 §1.1); the conversion carrying seconds is spec-derived (PD-66/PD-349)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (A-8, M3-S-111/S-112), D9 (recognition's real consumer)

### M5-S-082 · Authorisation writers open one `authorisation_change` run per month the cover spans, with the cover's real scope; the run inside the writer's transaction sees the row it just inserted
- **Rules**: M5-R-D7, M5-R-D14, M5-R-G14
- **Preconditions**: two months of 4 h OT records for one contract (06-20…07-10); session `qa.pm`
- **Fixture**: a `contract_period` cover 2026-06-15 → 07-15, ceiling null, document attached
- **Actions**: create; read the runs; revoke; read again
- **Expected UI**: T-7's counts drop for both months
- **Expected calculation**: every OT hour in the window authorised
- **Expected API**: two runs (`period 2026-06`, `2026-07`), `scope_kind contract`; items of both months resolved `authorisation_attached`; the revoke opens two more and re-opens items
- **Expected DB**: —
- **Oracle**: none — spec-derived (P4-FIX-12c «one run per month spanned»)
- **Variants**: `person_period` ⇒ `scope person`; `department_period` ⇒ `department`; `work_package` ⇒ the mapped scope (`writer-triggers-classification` «scope-mapping»)
- **Cross-module**: D4

### M5-S-083 · A device-file import classifies nothing; the month stays unclassified until a manual run — and no screen offers that run
- **Rules**: M5-R-G4, M5-R-J4
- **Preconditions**: `FX-SYS`; `POST /imports` of a BioTime file for a site-month (D4's, e.g. `transaction-july.json`'s CSV form); a browser as `qa.pm`
- **Fixture**: the import
- **Actions**: import; open T-1 for the site-month; look for a run action; `GET /classification/summary?site=&period=`; then `POST /classification/run?scope=site…`
- **Expected UI**: before the run: totals row «—», footer «غير متاح»; a toolbar action «تصنيف الشهر» (gate §3 item 1's "T-1 toolbar action added in phase 3") — after the run: totals filled
- **Expected calculation**: n/a
- **Expected API**: before: `total_row_count 0`; after: the site's rows
- **Expected DB**: `classification_run` count 0 → 1
- **Oracle**: none — spec-derived (tasks P4-FIX-12a: "the batch import is deliberately NOT hooked — a device file is a scoped run")
- **Variants**: a `POST /imports/{id}/rerun` likewise classifies nothing
- **Cross-module**: D4 (T-5), the operator runbook (who runs it, and when — unstated)
- **Predicted at baseline**: no T-1 run action exists (the 15-Sep review: «T-1 has no classification run toolbar action»); the run is API-only

### M5-S-084 · A locked contract-day is skipped (`locked_skipped`), the HTTP write still answers, no row is written — and the payroll lock must actually be registered at boot for any of it to happen
- **Rules**: M5-R-G7
- **Preconditions**: S-021's world; the department-month CLOSED through phase 5's two-step close (M7) so `accounting_period.status = closed`; the API booted with the payroll module (so `setPeriodLock(accountingPeriodLock)` ran)
- **Fixture**: `PUT /attendance/{id}` +1 h on a May record; `POST /classification/run` for May
- **Actions**: each; read the runs and the row
- **Expected UI**: T-1 shows «مقفل» on the cells (DS-59) and the old buckets
- **Expected calculation**: unchanged buckets
- **Expected API**: the write 200 with a run `{locked_skipped 1, changed 0}`; the manual run `locked_skipped 4`; `decide` on the crossing's item 409 (S-024)
- **Expected DB**: no new `day_classification` write, no trace
- **Oracle**: none — spec-derived (spec §2.9 L281: the change routes through فروقات)
- **Variants**: boot the API WITHOUT the payroll module (classification alone) ⇒ `NeverLocked` ⇒ the closed month is re-written — the seam is process-level (`setPeriodLock`), so the falsifier is the boot order, not the lock
- **Cross-module**: D6 (`close/lock.ts`, `payroll-period.module.ts`; the reopen runbook)

### M5-S-085 · PD-351: a v2 activated on the 16th governs the 16th onward; records on the 1st–15th resolve v1 (superseded); a mixed month's run is filed against the window start
- **Rules**: M5-R-E11, M5-R-G16, M5-R-M4, M5-R-E12
- **Preconditions**: `FX-SYS` (v1, effective 2026-01-01); `FX-CLOCK` at 2026-09-16 09:00 for the activation; September records on the 10th and the 20th
- **Fixture**: a fork changing `rest_day_multiplier` to `'1.7500'`, activated by `qa.super` on the 16th
- **Actions**: run 2026-09 (department scope); read both days' `rule_set_id` / `rule_set_version` and `resolved_multipliers.rest_day`
- **Expected UI**: —
- **Expected calculation**: the 10th: v1, `rest_day.value '1.5000'`; the 20th: v2, `'1.7500'`
- **Expected API**: one run whose `rule_set_id` = v1 (the window start); `POST /classification/run` for 2026-05 also succeeds (v1 governs May)
- **Expected DB**: `rule_set.effective_to` on v1 = `2026-09-16`; the EXCLUDE `rule_set_system_windows_disjoint` refuses an overlapping UPDATE
- **Oracle**: none — spec-derived (PD-351; AD-2)
- **Variants**: a record dated 2025-12-31 (before the first window) resolves nothing — S-087
- **Cross-module**: D0 (M1's activation law)

### M5-S-086 · The seed's system set is effective for May AND July 2026 through a real activation plus ONE audited window normalisation — a re-seed is a no-op
- **Rules**: M5-R-N5, M5-R-M8
- **Preconditions**: a fresh `pnpm db:reset && pnpm db:seed`
- **Fixture**: `SELECT effective_from, effective_to, status FROM rule_set WHERE kind='system'`; the audit events for it
- **Actions**: read; re-seed; read again
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: `effective_from 2026-01-01`, `effective_to NULL`, `status active`; audit: one `activate` (actor `system`, `after.effective_from = today()`) then exactly ONE `update` (actor `system`, `before` = that `after`) — and no second `update` after the re-seed; `classification_run` count 0; gate `2026-01-01`
- **Oracle**: none — spec-derived (P4-FIX-11)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D0 (`QA-54`: the reserved `system` actor)

### M5-S-087 · A record dated before the first activated set: the write succeeds and opens NO run; a manual run for that period answers a 500 with no domain code
- **Rules**: M5-R-G11, M5-R-I12
- **Preconditions**: `FX-SYS` (first window 2026-01-01); session `qa.sup` / `qa.pay`
- **Fixture**: a manual 8 h record dated 2025-12-15 (a December 2025 contract exists — owner SQL); `POST /classification/run?…&period=2025-12`
- **Actions**: write; read the record's classification (none); run
- **Expected UI**: T-1 December: the cell exists, no classification (footer «غير متاح»)
- **Expected calculation**: n/a
- **Expected API**: the write `201` with NO run (`NoActiveRuleSetError` swallowed by design); the manual run: the sources say nothing — CONVENTIONS §4 requires a clean envelope with a domain code
- **Expected DB**: no row
- **Oracle**: none — spec-derived (PD-351: "the truthful answer, not a defect")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D0
- **Predicted at baseline**: `500` «no active system rule set … on 2025-12-01» (measured for 2026-09 at the gate re-run before PD-351; the class survives for pre-window dates) — record under `QA-80`

### M5-S-088 · A range trigger that crosses a month boundary opens one run per (scope × period) — never one run that straddles two months
- **Rules**: M5-R-G14, M5-R-G3
- **Preconditions**: S-079's contract with records in September and October
- **Fixture**: `PUT /assignments` effective 2026-09-25 open-ended (touches both months' pairs)
- **Actions**: send; count the runs
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: two `roster_change` runs (`2026-09`, `2026-10`), each with only its month's records
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §2.9: "opens one run per affected scope × period")
- **Variants**: the 31-Aug→1-Sep night (S-011) belongs to August's run only
- **Cross-module**: D3

### M5-S-089 · `runInTransaction(query, rule_snapshot_id)` resolves an explicit SUPERSEDED snapshot inside the caller's transaction, refuses a draft/foreign/non-system id — and has no production caller: payroll reads the stored rows
- **Rules**: M5-R-G8, M5-R-L1
- **Preconditions**: S-085's world (v1 superseded, v2 active); a payroll run for 2026-09 (M6's `POST /payroll/runs`, `rule_snapshot_id` = v1 by phase-5 spec §2.1's window test)
- **Fixture**: (UNIT/DB) `withTransaction(tx => runner.runInTransaction({scope department, ref, period '2026-09'}, v1.id, ctx))`; (API) the payroll run after S-085's 20th record was classified under v2
- **Actions**: call; then run payroll; read the payslip's OT/rest lines for the 20th
- **Expected UI**: P-4's trace shows the classification steps the PAYROLL resolved (v1 for a September run whose decision date resolves v1)
- **Expected calculation**: per spec §2.9: the payroll prices the IN-RUN result (v1's 1.5) and reports `classification_stale` where the stored row (v2's 1.75) differs
- **Expected API**: `runInTransaction` with `'RS-DRAFT'`/a foreign id/a `site_profile` id ⇒ refused (`details.rule_snapshot_id`); without an ambient transaction ⇒ refused
- **Expected DB**: `trigger_kind payroll_run` runs exist after a payroll run
- **Oracle**: none — spec-derived (spec §2.9 L278, L282; STATUS «Phase 4 → phase 5»)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (the whole point)
- **Predicted at baseline**: the unit half passes (`payroll-snapshot-rerun.spec.ts`); the API half does NOT: `readRollup` (`inputs.ts` L508–560) prices the STORED row (v2's 1.75) and no `payroll_run` classification run is ever opened; `classification_stale` does not exist — `QA-121`, P10

### M5-S-090 · The run row's vocabulary: eight `trigger_kind`s, six `scope_kind`s, three statuses; `finished_at` iff not `running`; `period` must match `YYYY-MM`
- **Rules**: M5-R-G1, M5-R-H5
- **Preconditions**: owner SQL
- **Fixture**: INSERTs with `trigger_kind 'import'`, `scope_kind 'client'`, `status 'halted'`, `period '2026-9'`, `status 'complete'` with `finished_at NULL`, `locked_skipped -1`
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: `GET /classification/runs/{id}` parses only rows within the vocabulary (`classificationRunRowSchema` strict)
- **Expected DB**: every INSERT refused by its named CHECK
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: —

### M5-S-091 · The API exposes four run scopes (`department | site | person | contract`); `record` and `legal_entity` are internal and refused with 422
- **Rules**: M5-R-G1, M5-R-I5
- **Preconditions**: `FX-SYS`
- **Fixture**: `POST /classification/run?scope=record&ref=…&period=2026-05`; `scope=legal_entity`; `scope=` (missing)
- **Actions**: send each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: all `422 ValidationFailed` in the envelope; no run row
- **Expected DB**: —
- **Oracle**: none — spec-derived (`RUN_API_SCOPE_KINDS`)
- **Variants**: `scope=person` with a person of `FX-LE2` ⇒ a run with `record_count 0` (scoped by the caller's entity) — or 404? the sources do not say; record it
- **Cross-module**: —

## H. Schema and storage invariants

### M5-S-093 · The three `day_classification` CHECKs and the UNIQUE are attempted at the schema: non-summing buckets, non-summing OT halves, and a second row for one record are refused by name
- **Rules**: M5-R-H2, M5-R-A2
- **Preconditions**: owner SQL; a classified record
- **Fixture**: `UPDATE … SET basic_seconds = basic_seconds + 1`; `UPDATE … SET authorised_overtime_seconds = authorised_overtime_seconds + 1`; a second `INSERT` with the same `attendance_record_id`; an `INSERT` with `holiday_seconds = -1`
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: `day_classification_continuity`, `day_classification_authorisation`, `day_classification_record_unique`, and the per-column `>= 0` CHECK respectively; the application role has no DELETE
- **Oracle**: none — spec-derived (PRD INV-1; `inv-01.spec.ts`)
- **Variants**: the code guard refuses the same shapes BEFORE any write (a fake source returning `basic + 1`) with `ContinuityViolation` — S-109
- **Cross-module**: DX

### M5-S-094 · `person_day_classification`: the statutory continuity CHECK, `contract_count ≥ 1`, the paired supersession CHECK, the partial UNIQUE on current rows
- **Rules**: M5-R-H3
- **Preconditions**: owner SQL
- **Fixture**: INSERTs violating each in turn
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: each refused by its named constraint; two current rows for one (entity, person, date) refused by `person_day_classification_current`
- **Oracle**: none — spec-derived (PD-347)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: —

### M5-S-095 · `midnight_ph_decision` grants: the application role may SELECT, INSERT, and UPDATE only `superseded_at, superseded_by`; every decided field is immutable
- **Rules**: M5-R-H4
- **Preconditions**: the application role
- **Fixture**: S-037's statements
- **Actions**: run
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: as S-037 (this scenario is the grant half; S-037 the lifecycle half)
- **Oracle**: none — spec-derived (0402 L196–204)
- **Variants**: `TRUNCATE` refused
- **Cross-module**: DX (INV-10)

### M5-S-096 · Migrations 0403 (comment-only), 0405 (the classification refresh consumer) and 0406 (the window EXCLUDE) are applied, not merely committed
- **Rules**: M5-R-H6, M5-R-H7
- **Preconditions**: a migrated database
- **Fixture**: `SELECT col_description(...)` on `day_classification.roster_seconds`; `SELECT * FROM rostering_refresh_consumer WHERE consumer='classification'`; `\d rule_set` for the EXCLUDE
- **Actions**: read
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: the comment states «positive for work/PH, zero for rest, NULL only for unassigned» and names PD-349/PRD-INV-22; the consumer row exists with consumption backfilled for every pair on file; the EXCLUDE `rule_set_system_windows_disjoint` exists; `0400`'s checksum unchanged
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (0405), D0 (0406)

### M5-S-097 · The `classification_source` template upgrade: v1 row unmutated, v2 beside it with `supersedes_template_id`, profile rules on v2, the ACTIVE system set still on v1, re-seed idempotent
- **Rules**: M5-R-H8
- **Preconditions**: a pre-P4 database upgraded in place (or the seed's own two versions)
- **Fixture**: `SELECT * FROM rule_template WHERE kind='classification_source'`; the rules referencing each
- **Actions**: read; re-seed; read
- **Expected UI**: A-9 shows the active set's `classification_source` rule on template v1 (no `standard_day_hours` key — the runner fills `null`)
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: two template rows, four profile rules → v2, the system rule → v1; identical after the re-seed
- **Oracle**: none — spec-derived (P4-T02; PD-358's by-version evolution)
- **Variants**: a v1 rule's parameters parse through `classificationSourceParameters` with `standard_day_hours: null` defaulted
- **Cross-module**: D0

### M5-S-098 · The trace of a classified record has the six step kinds in order with seven `rule` steps, source-row references, one winner per step, and no JOD; the module imports nothing from `money/*`
- **Rules**: M5-R-H9, M5-R-H10
- **Preconditions**: S-021's world (a split + an authorisation)
- **Fixture**: the trace; `pnpm test -- gates/p4/dependency-law`
- **Actions**: `GET /traces/{id}`; run the scan
- **Expected UI**: T-1 popover: مدخل · استهداف ×7 · قالب ×3 (formula, split, authorisation) · ناتج (twelve steps for the seeded witness, close-out item 2)
- **Expected calculation**: n/a
- **Expected API**: steps `[input, rule×7, formula, split, authorisation, output]`; `input.from` names `attendance_record#…` and `pattern_day#…`; `authorisation.from` names `overtime_authorization#…` when cover applied; `output` carries seconds AND `hours` strings; no key named `jod`/`money`/`amount`
- **Expected DB**: append-only (a second trace after S-021's decision)
- **Oracle**: none — spec-derived (spec §2.10)
- **Variants**: `packages/contracts/src/classification` exports no `Money` type (the second scan)
- **Cross-module**: D0 (`GET /traces`), CI (`QA-102`: the only import-direction check)

## I. API, permissions, tenancy and envelope

### M5-S-100 · The permission grid on the seven routes: `qa.super`, `qa.pm`, `qa.pay` execute; `qa.hr` decides only; every other role 403 on everything; the external rep 403 on everything
- **Rules**: M5-R-I2, M5-R-I3
- **Preconditions**: `FX-ACC`; S-020's world (a record, an item, a run)
- **Fixture**: for each of the ten sessions: `POST /run`, `POST /reclassify`, `GET /summary`, `GET /day`, `GET /person-day`, `GET /runs/{id}`, `POST /midnight-ph/{item}/decide`
- **Actions**: send the 70 calls
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: allowed exactly per `matrix.ts` L1474–1486 — `run.execute` six routes: super/pm/pay 2xx, the rest **403** (`PermissionDenied`); `decide`: super/pm/hr/pay 2xx (or 409/422 on state), the rest 403
- **Expected DB**: no write on a 403
- **Oracle**: none — build-authored grid (`QA-90`); the consequences are S-104
- **Variants**: `qa.rep` (external realm) 403 on all seven — no classification route is `@SelfService`
- **Cross-module**: D0 (M1-S-093's grid method)

### M5-S-101 · Tenancy: a record, run, item or person of `FX-LE2` answers the same 404 as a missing id; list-shaped reads answer empty
- **Rules**: M5-R-I4
- **Preconditions**: `FX-LE2`; session `qa.pay` of LE-1
- **Fixture**: `GET /day?record=<LE2 record>`, `GET /day?record=NOPE`, `GET /runs/<LE2 run>`, `POST /midnight-ph/<LE2 item>/decide`, `GET /person-day?person=<LE2 person>&period=`, `GET /summary?contract=<LE2 contract>&period=`
- **Actions**: send each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: the first four: **404** with identical envelopes for the foreign and the missing id; the two lists: `200 {rows: [], total_row_count: 0}` (summary `totals` all zero)
- **Expected DB**: no write on the decide
- **Oracle**: none — spec-derived (CONVENTIONS §5)
- **Variants**: `POST /run?scope=department&ref=<LE2 department>` — unstated (S-091 variant)
- **Cross-module**: DX (`QA-44`: data scope is "a claim, not a fact")

### M5-S-102 · The summary: exactly one of `department | contract | site`, totals server-side over the FULL set, `total_row_count` = classified DAYS, each bucket `{seconds, hours}`
- **Rules**: M5-R-I6
- **Preconditions**: `FX-WIT-MAY` after a run (4 records, 2 contracts)
- **Fixture**: `GET /classification/summary?department=CEM-D05&period=2026-05`; `?contract=<A>`; `?department=&contract=` (both); none
- **Actions**: send each
- **Expected UI**: T-1 totals row = the department response; footer «محسوب عن 4 يوم مصنّف»
- **Expected calculation**: `totals.actual.seconds` = Σ over the 4 rows (129,600 s = 36 h measured), `basic` 28.08 h, `overtime_unauthorised` 1.92 h, `holiday` 6 h, `ph_allowance` 0, `qualifying_days` 4; `total_row_count 4`; per-contract rows 2
- **Expected API**: both/none ⇒ 422; `hours` strings equal `Hours.toDecimalHours(seconds)`
- **Expected DB**: —
- **Oracle**: none — measured (close-out item 2: «36 · — · 28.08 · 0 · 1.92 · 0 · 6»); INV-9 is the rule
- **Variants**: a department with 500 classified days: `total_row_count 500` and totals equal the SQL sum (no page)
- **Cross-module**: DX (INV-9)

### M5-S-103 · Positive control: every classification GET validates its query through the shared pipe — a malformed `record`, an unknown parameter, both/neither `date`+`period`, a bad `include_superseded` all answer 422 in the envelope, never a raw 500
- **Rules**: M5-R-I5
- **Preconditions**: `FX-SYS`
- **Fixture**: `GET /day` (no record), `GET /day?record=&x=1`, `GET /person-day?person=P` (neither), `?person=P&date=2026-05-01&period=2026-05` (both), `?person=P&period=2026-05&include_superseded=maybe`, `GET /summary?department=D&period=2026-5`
- **Actions**: send each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: all **422 `ValidationFailed`** with `details` naming the field
- **Expected DB**: —
- **Oracle**: none — spec-derived (CONVENTIONS §4)
- **Variants**: contrast M3-S-139 (`QA-110`): the rostering GET-lists reach Postgres — the classification routes do not
- **Cross-module**: DX

### M5-S-104 · The screen/route mismatch: a site supervisor opens T-1 and gets no totals, no day detail, no trace; an HR user can decide by API but cannot open T-7; a site manager sees the midnight item in T-7 and cannot decide it
- **Rules**: M5-R-I3, M5-R-J4, M5-R-J5, M5-R-C16
- **Preconditions**: S-020's world; browsers as `qa.sup`, `qa.hr`, `qa.sitemgr`
- **Fixture**: T-1 for the department-month; T-7; the decide route
- **Actions**: `qa.sup`: open T-1, select the crossing cell, click «لماذا هذا الرقم؟»; `qa.hr`: open T-7 (expect the shell to hide it), `POST …/decide` by API; `qa.sitemgr`: open T-7, the item, click decide
- **Expected UI**: PRD §5.4.3's "an authorized user" and the T-1/T-4 audiences imply: the supervisor SEES the totals and day buckets of his own grid; the roles that see the item can decide it, and the roles that decide can see it
- **Expected calculation**: n/a
- **Expected API**: as the sources imply — a consistent grid (there is no customer source: `QA-90`)
- **Expected DB**: —
- **Oracle**: none — build-authored grid; the SCREENS' permissions (`screens.ts` L101–107) are the sources' own statement of who uses them
- **Variants**: `qa.audit` (read-only all) on T-4: the per-contract strips render (attendance permission), the person-day card does not
- **Cross-module**: D0 (M1's `QA-90`, `QA-14`)
- **Predicted at baseline**: `qa.sup`: `GET /summary` and `GET /day` **403** ⇒ totals «—», footer «غير متاح», no day detail, no trace (`t01-totals` «renders «—», never a computed 0, when the summary is unavailable» is this state); `qa.hr`: no T-7 (`attendance.queue.manage` denied) but decide **200**; `qa.sitemgr`: the item renders, decide **403** — `QA-119`, P8

### M5-S-105 · The day read returns the current row, `resolved_multipliers`, only UNRESOLVED classification-kind queue refs, and the `trace_id`
- **Rules**: M5-R-I7
- **Preconditions**: S-020's world before and after S-021
- **Fixture**: `GET /classification/day?record=`
- **Actions**: read before the decision (item open) and after (resolved); also with an open `unauthorised_overtime` on the same record
- **Expected UI**: T-1 day detail lists the open items as links to T-7
- **Expected calculation**: n/a
- **Expected API**: before: `open_queue_items [{id, kind midnight_ph_choice}, {id, kind unauthorised_overtime}]`; after the decision: only the OT item; never a phase-3 kind (`over_16h_person_day` is person-keyed, not record-keyed)
- **Expected DB**: —
- **Oracle**: none — spec-derived (P4-FIX-08)
- **Variants**: a record with no classification (S-083's imported month) ⇒ 404 (no row)
- **Cross-module**: D4 (queue infrastructure)

### M5-S-106 · `GET /classification/runs?scope=&period=` lists a period's runs with `total_row_count`; `GET /runs/{id}` returns one
- **Rules**: M5-R-I1, M5-R-G1
- **Preconditions**: S-075's world (several runs for 2026-05)
- **Fixture**: `GET /classification/runs?period=2026-05`; `GET /classification/runs?scope=department`; `GET /classification/runs/{id}`
- **Actions**: send each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: the list `{rows: [...], total_row_count}` (`classificationRunsResponseSchema`); the by-id row
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §4 L332)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: —
- **Predicted at baseline**: the list answers **404** (unknown route — the envelope code for a 404 is `QA-95`'s open question); only `/runs/:runId` is served — `QA-130`, P19

### M5-S-107 · `POST /run` publishes `classification.run.started` / `completed` on `/api/events` and holds the request for the run's duration; no screen consumes the events
- **Rules**: M5-R-G9, M5-R-I11, M5-R-N4
- **Preconditions**: `FX-AUG`'s largest department (or the 456×31 perf dataset); an SSE client on `/api/events` (M1-S-092's method — the route declares no permission, `QA-15`)
- **Fixture**: a department-month run
- **Actions**: subscribe; run; time the request; watch T-1's status bar in a browser
- **Expected UI**: the status bar reflects the run (gate §3 item 1's claim)
- **Expected calculation**: n/a
- **Expected API**: two events with `{phase, scopeKind, scopeRef, period}` then `{phase completed, runId, summary incl. locked_skipped}`; the POST returns after `completed`
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §4 L326 says "pg-boss job")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: DX (`QA-15`, `QA-51`, `QA-92`)
- **Predicted at baseline**: synchronous (4.5 s quiet / 32 s loaded for 14,136 records); no `EventSource` in `app/src` — the status bar shows nothing — P21

### M5-S-108 · `decide` is a sensitive permission: the guard demands a reason at the HTTP layer (M1's `SENSITIVE_PERMISSIONS`), the service demands `reason_code_id`, and the audit event carries actor, role, reason, note and both distributions
- **Rules**: M5-R-C9, M5-R-I9
- **Preconditions**: S-020's world; `qa.pm`
- **Fixture**: the decide body; `GET /audit?entity_type=midnight_ph_decision`
- **Actions**: decide; read the audit
- **Expected UI**: T-7 asks for the reason (S-039's caveat)
- **Expected calculation**: n/a
- **Expected API**: the audit row `{entity_type midnight_ph_decision, action update, actor U-…, actor_role, reason_code_id, note, before/after with computed_overtime_first / computed_basic_first / chosen_source}` (measured shape, gate re-run item 3)
- **Expected DB**: `audit_event.is_sensitive true`
- **Oracle**: none — spec-derived (spec §7; PRD §5.4.3 "enters the audit log")
- **Variants**: the run's per-row `audit_event`s (one per `day_classification` write, `writeAuditedMany`) are NOT sensitive
- **Cross-module**: D0 (M1-R-H*, the audit spine)

### M5-S-109 · The 500 class is a defect, never data: a registered fake source returning non-summing buckets is refused by the guard before any write; the run halts; the record keeps its previous row
- **Rules**: M5-R-I12, M5-R-A2, M5-R-A12
- **Preconditions**: a test harness that registers a `ClassificationSource` under a phase-7 key returning `{basic: A + 1, …}` (`continuity-guard-all-sources.spec.ts`'s method) and a fork resolving that key for one site
- **Fixture**: one classified record, then the fake source activated
- **Actions**: run; `POST /reclassify`
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: `ContinuityViolation` — a **500** in the envelope (`code ContinuityViolation`, `errors.ts` L370); the run row `status failed` (or the subject halted — assert which); the record's previous row and trace untouched
- **Expected DB**: no partial write (the subject SAVEPOINT rolled back)
- **Oracle**: none — spec-derived (spec §4 L335)
- **Variants**: a summing fake source passes through the second and third passes unchanged and the row records `classification_source = <its key>`
- **Cross-module**: D9 (phase 7 registers real sources)

## J. Screens (T-7, T-1, T-4, the trace adapter)

### M5-S-110 · T-7's kinds rail enables the fifteen phase-3 kinds plus `midnight_ph_choice` and `unauthorised_overtime`; the three unshipped kinds are visible and greyed; twenty in all
- **Rules**: M5-R-J2, M5-R-J1
- **Preconditions**: a browser as `qa.pm`; `GET /api/review-queue`'s `kinds` field
- **Fixture**: the rail
- **Actions**: open T-7; read the `kinds` response
- **Expected UI**: 17 enabled categories incl. «اختيار منتصف الليل / العطلة» and «إضافي غير مفوَّض»; 3 greyed («تكرار عبر الكشوف», «فجوة راحة سالبة», … per `PHASE_3_QUEUE_KINDS` ∪ `CLASSIFICATION_QUEUE_KINDS` complement) with their counts
- **Expected calculation**: n/a
- **Expected API**: `kinds` = twenty entries with a `shipped` split of 17/3
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-146; P4-FIX-07)
- **Variants**: the customer was told «ستة عشر» (`QA-01`/`QA-41`) — a client-relationship note, not a test
- **Cross-module**: D4 (T-7 is phase 3's screen)

### M5-S-111 · T-7's midnight item after a decision: the chosen column carries «مختار», the count for the kind drops, the resolved item shows its decision; a second visit offers no re-decide
- **Rules**: M5-R-C16, M5-R-J8, M5-R-C10
- **Preconditions**: S-021's world; a browser as `qa.pm`
- **Fixture**: T-7 → the resolved item (filter «محلولة»)
- **Actions**: open; look for an action
- **Expected UI**: the two columns, «الأولوية للأساسي» marked «مختار», the reason and actor shown, no decide button (a settled choice cannot be decided again in place — PD-348 promises a NEW item for a correction, S-034)
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: —

### M5-S-112 · T-1's day detail reads the DAY by exact record id (six buckets), a blank cell requests nothing, and «لماذا هذا الرقم؟» opens the classification trace through `WhyThisNumber` placed above the panel
- **Rules**: M5-R-J5, M5-R-M7, M5-R-M11
- **Preconditions**: `FX-WIT-MAY` after a run; a browser as `qa.pm` at 1,000 px height
- **Fixture**: T-1 for `CEM-D05`, أيار 2026
- **Actions**: select عتويل's 05-24 cell; read the network log; open the trace; select a blank cell; double-click a recorded cell (F2 editor)
- **Expected UI**: exactly one `GET /classification/day?record=<that id>`; day detail فعلي 12.0 · أساسي 6.0 · إضافي 0.0 / 0.0 · راحة 0.0 · عطلة 6.0 (the default applied); the popover fully visible above the bottom-pinned panel; blank cell ⇒ no request; F2 still opens the editor
- **Expected calculation**: n/a
- **Expected API**: as above
- **Expected DB**: —
- **Oracle**: none — measured (close-out item 2) / spec-derived (P4-FIX-08/09/16)
- **Variants**: an 8 h ordinary cell must show 8.0 basic — never the contract-MONTH's 191 h (the 15-Sep defect)
- **Cross-module**: D4 (T-1 is phase 3's; `t01-day-detail.spec.tsx`)

### M5-S-113 · T-1's classification footer counts classified DAYS («N يوم مصنّف») beside the grid's contract count («N عقد»), and reads «غير متاح» — never the contract count, never 0 — when the summary is absent
- **Rules**: M5-R-J4, M5-R-M7
- **Preconditions**: `FX-WIT-MAY` after a run; then S-083's unclassified month
- **Fixture**: T-1 for both
- **Actions**: read both footers
- **Expected UI**: «محسوب عن 4 يوم مصنّف» and «محسوب عن 9 عقد» (measured); the unclassified month: «غير متاح» for the classification count, the contract count intact
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (close-out item 2)
- **Variants**: the 403 state (S-104) renders the same «غير متاح»
- **Cross-module**: D4

### M5-S-114 · T-4's per-contract strips carry the five buckets filled server-side; an unclassified strip shows «—» not 0; the person-day card shows the check kind, the per-day statutory split and the day count; no card when the layer is unavailable
- **Rules**: M5-R-F9, M5-R-J7, M5-R-M11
- **Preconditions**: `FX-WIT-MAY` after a run; a browser as `qa.pm`; job number 82401, أيار 2026
- **Fixture**: T-4
- **Actions**: open; read the two strips, the month card, the person-day card
- **Expected UI**: strips عامل عام 13.3 · 0 · 0.6 · 0 · 6 and عامل مهني 14.7 · 0 · 1.2 · 0 · 0 (measured, `hours` strings rounded by the UI); month card أساسي 28 · إض. غ.مفوَّض 1.9 · عطلة 6; person-day card «الفحص المطبَّق: فحص مجموع اليوم فقط — لا أوقات بصمة في هذا الموقع», 24/05 أساسي نظامي 8 · إضافي نظامي 12, 26/05 8 · 8, «عدد الأيام: 2 — من GET /classification/person-day»
- **Expected calculation**: `GET /attendance/person-month` strips 48,096 / 2,304 / 21,600 s and 52,992 / 4,608 / 0 s; person 101,088 / 6,912 / 21,600 s (measured)
- **Expected API**: as calculated (PD-352: filled in ONE grouped aggregate)
- **Expected DB**: —
- **Oracle**: none — measured (close-out item 5); the gate TEXT's «0 overtime each» is the CORPUS shape (S-065), not this witness
- **Variants**: a period with no classification ⇒ every strip field null and no person-day card
- **Cross-module**: D4 (`person-month.service.ts`)

### M5-S-115 · T-1's totals bind to the summary endpoint, never to a client-side re-sum of the rendered rows; a virtualised grid with rows off-screen still totals the whole department
- **Rules**: M5-R-J4, M5-R-I6, M5-R-I10
- **Preconditions**: `FX-AUG`'s largest department after a run (more rows than fit a viewport); a browser as `qa.pm`
- **Fixture**: T-1
- **Actions**: read the totals row; scroll; compare with `GET /classification/summary`
- **Expected UI**: the totals equal the summary's `totals` before and after scrolling; each contract row's classification columns equal the summary row for that contract
- **Expected calculation**: n/a
- **Expected API**: one summary request per (department, period), not per row
- **Expected DB**: —
- **Oracle**: none — spec-derived (INV-9; tasks P4-T12 "never from the rendered rows")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: DX

### M5-S-116 · Labels bind to buckets, never to a corpus header: «عطلة» renders `holiday_seconds`, «راحة» renders `rest_day_seconds` on T-1, T-4 and T-7 — the JPMC/Phosphate header swap must not be inherited
- **Rules**: M5-R-K14
- **Preconditions**: S-002 (a rest-work row) and S-003 (a PH-work row) in one department; a browser
- **Fixture**: T-1 totals, T-4 strips, T-7 midnight columns
- **Actions**: read each label's value against the API field
- **Expected UI**: the rest-work row's hours under «راحة», the PH-work row's under «عطلة»; the T-7 columns «راحة» / «عطلة رسمية» / «بدل عطلة» likewise
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — case L1 (JPMC `AX` «الاجازة الرسمية» holds Over-ph, `AY` «إضافي 1.5 العيد» holds Over_2; Phosphate the reverse — X7 §11.4)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D10 (reports must bind the same way)

### M5-S-117 · The month picker offers all twelve months so the seeded May and July witnesses are reachable on T-1 and T-4
- **Rules**: M5-R-J4, M5-R-M11
- **Preconditions**: a browser as `qa.pm`
- **Fixture**: T-1 and T-4 month pickers
- **Actions**: open each; pick أيار and تموز
- **Expected UI**: twelve options (`MONTH_OPTIONS` 1…12); May's Cementra and July's JPMC data render
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (P4-FIX-16 closed the `[6, 7, 8]` residue)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4

### M5-S-118 · Every hour on the three screens comes through `<Num kind="hours">` from the API's `hours` string; no JOD anywhere in the classification UI; the trace's step LABELS are still the English keys
- **Rules**: M5-R-J9, M5-R-J5, M5-R-J6
- **Preconditions**: S-021's world; a browser
- **Fixture**: T-1 day detail + trace popover, T-4, T-7
- **Actions**: inspect the DOM for digits outside `.num`; search for «د.أ»/JOD
- **Expected UI**: every figure inside `.num` (DS-11); no currency; step labels in Arabic prose (spec §2.10's layer names)
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (DS-11, `app/AGENTS.md`)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: DX (design law)
- **Predicted at baseline**: the popover's step labels read `input`, `formula`, `split` (the close-out's recorded residue — phase-5 polish in `app/src/api/traces.ts`)

### M5-S-119 · The T-1 crossing cell: the MoonStar marker and the BR-5 line on every crossing; the BR-5a line («6 س عطلة + …») only when a split was applied; the grid's `midnight_split.holiday_date` is the next date (forward) or the entry date (reverse)
- **Rules**: M5-R-C14, M5-R-J5
- **Preconditions**: S-020 (forward), S-030 (reverse), S-032 (ordinary night) in one grid
- **Fixture**: `GET /attendance/grid` for the department-month; T-1
- **Actions**: read the three cells' `midnight_split`; hover each
- **Expected UI**: all three carry the marker and «وردية ليلية تعبر منتصف الليل — تُحتسب مرة واحدة في يوم الدخول (BR-5)»; S-020's and S-030's add the BR-5a line; S-032's does not
- **Expected calculation**: n/a
- **Expected API**: `midnight_split {holiday_hours '6', basic_hours '8', holiday_date '2026-05-25'}` / `{…, holiday_date '2026-05-30'}` / `null`
- **Expected DB**: —
- **Oracle**: none — spec-derived (P4-FIX-09)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (the grid contract)
- **Predicted at baseline**: S-032's cell is NOT null (`QA-113`)

## K. Corpus and case-bank oracles

### M5-S-120 · Cementra main May, all 61 rows: every day cell classifies to the workbook's own `expected`; the 22 daily rows carry 2,586 h OT; 38 worked-PH cells carry 512 h holiday; row 88's structural `continuity_flag false` is the extractor's, not the engine's
- **Rules**: M5-R-K12, M5-R-A1, M5-R-D11
- **Preconditions**: `FX-GRID-05-cementra-main`; `FX-SYS` with the gate AFTER May (`2026-06-01`) so the corpus month evaluates with the gate off (PD-13)
- **Fixture**: the grid
- **Actions**: run the department-month; for every row compare `GET /classification/summary?contract=` to `expected_totals` and every day row to `days[].expected`
- **Expected UI**: —
- **Expected calculation**: 61 × 31 cells equal; Σ overtime over `يوميات` rows = 2,586 h; Σ holiday = 512 h over 38 cells; every OT second `authorised` (gate off)
- **Expected API**: run `halted 0`; `queue_items_opened 0` (no OT items with the gate off; no crossings — totals-only)
- **Expected DB**: `continuity` holds on every row (the extractor's row 88 flag describes the WORKBOOK's structural row, not a classification fact)
- **Oracle**: **T1 `grid:05-cementra-main`**
- **Variants**: with the gate BEFORE May: `queue_items_opened` = the number of day cells with `expected.overtime > 0` (count from the grid)
- **Cross-module**: D6 (PRD §8.2 row 3's SS finding is not classification's)

### M5-S-121 · Cementra Other May (`KK`, 31 work days, no rest): 12 daily rows, blank vs `A = R` vs `A > R`, عتويل's two rows and النجار's one
- **Rules**: M5-R-K2, M5-R-K12
- **Preconditions**: `FX-GRID-05-cementra-other`
- **Fixture**: the grid
- **Actions**: run; compare every cell
- **Expected UI**: —
- **Expected calculation**: 372 work cells (133 blank ⇒ no row; 188 `A = R`; 51 `A > R`); rows 32/33 248/0 each; row 35 248 basic / 248 OT
- **Expected API**: `rest_day` and `holiday` totals 0 for every row
- **Expected DB**: —
- **Oracle**: **T1 `grid:05-cementra-other`**
- **Variants**: the same people's July (`07/cementra` unit: `KK` = 26 d / 208 h with 5 rest Fridays, M3-S-023) has NO grid — a July run cannot be checked cell for cell (S-125)
- **Cross-module**: D3 (month-scoped pattern codes)

### M5-S-122 · GAS May: mirrored 12 h crews with PH 25–30 on both; fractional hours as exact seconds; Σ holiday 223.65 h, rest 83.45 h, OT 50.12 h; row 28 = 92.57 basic / 15.47 holiday
- **Rules**: M5-R-K4, M5-R-A3
- **Preconditions**: `FX-GRID-05-gas`
- **Fixture**: the grid (17 rows)
- **Actions**: run; compare
- **Expected UI**: T-1 shows the fractional hours (`8.77`, `3.47`, `11.8`) as `hours` strings
- **Expected calculation**: row 28: days 14/15/16 12 ⇒ 12 basic; 17: 8.77 ⇒ 31,572 s basic; 24: 11.8 ⇒ 42,480 s basic; 25 (PH): 3.47 ⇒ 12,492 s holiday; 30 (PH): 12 ⇒ 43,200 holiday; 31: 12 basic; Σ basic 333,252 s (92.57 h), Σ holiday 55,692 s (15.47 h); department Σ holiday 805,140 s (223.65 h)
- **Expected API**: —
- **Expected DB**: exact seconds (3.47 h = 12,492 s — no float)
- **Oracle**: **T1 `grid:05-gas`** row 28 (`expected_totals {actual 108.04, basic 92.57, holiday 15.47}`, X5 §0.2 L88–89's own recomputation)
- **Variants**: the premium denominator inversion this unit is famous for (D6) is configuration, not classification (S-061)
- **Cross-module**: D6 (PRD §8.2 row 10)

### M5-S-123 · JPMC July: 27 rows over seven patterns incl. the rest-day-diversity M1…M5 (B8); the eight `AR = FALSE` rows classify to the engine's 391.5 h of OT; قصي 6 OT / 27 rest
- **Rules**: M5-R-K5, M5-R-K1
- **Preconditions**: `FX-GRID-07-jpmc-shadeeh`; M3's `FX-JPMC` cycles for the patterns (M3-S-017: `M3` alternates Fri+Sat pairs)
- **Fixture**: the grid
- **Actions**: run; compare; read the eight rows
- **Expected UI**: —
- **Expected calculation**: row 28 240/96; rows 29/34/35/36/37/47/54 OT 78/60/81/81/40.5/3/42 with rest 55/44/44/44/11/0/0; row 48 basic 160 / OT **6** / rest **27** (the sheet's 27/0 is a hand edit the engine cannot reproduce); 21 rest-worked cells across the department
- **Expected API**: with the gate off (`2026-08-01`): all authorised; with it on: 8 items among these rows
- **Expected DB**: —
- **Oracle**: **T1 `grid:07-jpmc-shadeeh`** (`cell_kinds`, `continuity_flag`, `expected_totals`); X7 §2.4
- **Variants**: rest-day POSITION errors (M3-S-141, two employees) change which cells are rest vs work — the grid's `roster_kind` is the workbook's pattern row, so a wrong assignment in the system would show as rest-work where the grid says basic
- **Cross-module**: D3 (patterns), D6 (the +385.5 h delta)

### M5-S-124 · Phosphate July: 40 rows over 13 patterns (8 rotating with 6 h Sundays, `T` 324 h, `MM` 248 h, personal `KK`/`F`); 27 rest-worked cells; 27 written zeros; row 30 the one شهري; every cell equals the workbook
- **Rules**: M5-R-K9, M5-R-K10, M5-R-K12
- **Preconditions**: `FX-GRID-07-phosphate`; M3's `FX-PHOS` + `FX-PERSONAL`
- **Fixture**: the grid
- **Actions**: run; compare all 1,240 cells
- **Expected UI**: —
- **Expected calculation**: e.g. row 29 (A1) 112 basic / 0 OT; row 30 (M, شهري) 208 basic / 67 OT / 52 rest; row 53 all zero over 31 zero rows; the A1 Sundays as S-008
- **Expected API**: `qualifying_days` per contract = days with basic > 0
- **Expected DB**: —
- **Oracle**: **T1 `grid:07-phosphate`** (`workbook_sha256 0dd9cbc1…`); `07/phosphate/تحقق برمجي.md` §1 (15,485 cells, zero difference)
- **Variants**: the personal patterns `KK` (264 h) and `F` (228 h, two 6 h days) — M3-S-027's seeded hosts
- **Cross-module**: D3

### M5-S-125 · Six corpus units have NO extracted grid (Golden, Maint, Tadamon, Cementra-07, AMCO, Shutdown): their classification can be falsified only against the unit reports' totals, and Maint is the strongest PH witness of all
- **Rules**: M5-R-K12, M5-R-K13, M5-R-K6
- **Preconditions**: the unit reports (`verification-scripts/05/{golden,maint}`, `07/{cementra,tadamon}`)
- **Fixture**: per-row totals typed from the reports (Golden: 2,476 basic + 550.17 OT + 354 rest + 0 eid over 14 rows; Maint: 1,289 worked-PH hours; Tadamon: 260 vs 310 h `T`/`TT`)
- **Actions**: load each site's month from the report's per-row hours (a hand-typed fixture, tier `T1 unit`); run; compare the totals
- **Expected UI**: —
- **Expected calculation**: the totals above
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit** — reports only; NOT cell-level (existing `QA-76`: two extraction paths, parity asserted only by `_smoke`)
- **Variants**: extending `tools/corpus/extract-grid.py` to the six is the cheap fix; until then these sites' classification has no per-day oracle in the tree
- **Cross-module**: D6 (the corpus gate uses `tools/corpus/units/*` — a different extraction, `QA-76`)

### M5-S-126 · Golden rows 28–31: the engine classifies 65.5 + 77.5 h of OT and 26.5 h of rest-day work the workbook deleted along with its continuity column; the CHECK cannot be "deleted from four rows"
- **Rules**: M5-R-K6, M5-R-A2
- **Preconditions**: a Golden May world from the unit report (S-125)
- **Fixture**: احمد الجوارنة and محمد السعادنة's May hours
- **Actions**: run; read the two summaries
- **Expected UI**: —
- **Expected calculation**: الجوارنة OT 65.5 h + rest 26.5 h; السعادنة OT 77.5 h (786.96 JOD never paid — D6's number)
- **Expected API**: rows exist with continuity satisfied
- **Expected DB**: —
- **Oracle**: **T1 unit** — `05/golden` report §[9]; VA §10; existing `QA-08` (rule or error — the customer never said)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (the money), D10 (RP-3's exceptions ledger is where a deliberate deletion would live)

### M5-S-127 · The corpus's PH day carries NO roster hours; the system's PH cover carries the converted work day's seconds — the identity is R-blind on a PH so the first pass agrees; only the reverse crossing and `ph_allowance` read the carried R
- **Rules**: M5-R-K3, M5-R-A5, M5-R-A9
- **Preconditions**: `FX-GRID-05-gas` row 28; the seeded 05-25 PH
- **Fixture**: day 25 (3.47 h on a PH)
- **Actions**: run; read the row's `roster_seconds`
- **Expected UI**: —
- **Expected calculation**: holiday 12,492 s either way; `roster_seconds` — the grid says `null`, the design says the converted 43,200
- **Expected API**: `roster_seconds 43200`, `roster_day_kind public_holiday` (the design); a grid-driven expectation would say `null`
- **Expected DB**: —
- **Oracle**: **T1 (negative)** — `grid:*` PH cells `roster_hours: null`; X7 §1.1 «a PH day contributes 0 to المطلوب»
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (M3-S-111: the conversion keeps seconds, the corpus keeps none for المطلوب — both true, different quantities)

### M5-S-128 · The corpus's three roster values map onto the system's four covers: `PH` → public_holiday, `0`/blank → rest, `n` → work — and `unassigned` has no corpus counterpart
- **Rules**: M5-R-A1, M5-R-A5
- **Preconditions**: any grid
- **Fixture**: the `roster_kind` of every cell vs the cover the loaded world produces
- **Actions**: for each grid, assert the loader's `pattern_day` kinds equal `days[].roster_kind` and that no loaded day is `unassigned`
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: no `roster_day_kind unassigned` in any grid-driven run
- **Expected DB**: —
- **Oracle**: **T1** — the grids' `roster_kind` vocabulary (`work | rest | public_holiday`, three values)
- **Variants**: a grid row whose `pattern` is `None` (Cementra main row 88, the structural row) must be EXCLUDED by the loader, not loaded as unassigned
- **Cross-module**: D3

### M5-S-129 · GAS row 28 end to end, the X5 verified recomputation: 108.04 h ⇒ 92.57 basic + 15.47 holiday, and the shifts pay `92.57 × 290/156` is D6's
- **Rules**: M5-R-K4
- **Preconditions**: S-122's world
- **Fixture**: row 28's ten cells
- **Actions**: run; read the ten days and the summary
- **Expected UI**: T-1 row: أساسي 92.57 · عطلة 15.47 (as `hours` strings `92.57`, `15.47`)
- **Expected calculation**: as S-122
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — X5 §0.2 L88–89 (`AK=108.04, Basic=92.57, Over-ph=15.47 … AV=92.57×290/156=172.085 ✓`)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (172.085 JOD basic; the PH pay on ÷248 vs ÷156 is BR-3's whole argument)

### M5-S-130 · D7 on the real grid: the same Phosphate day classified under شفتات and يوميات contracts yields identical buckets; the one شهري row is the identity too — type reaches only the rule subject
- **Rules**: M5-R-A7, M5-R-K9
- **Preconditions**: `FX-GRID-07-phosphate` rows 38 (T, يوميات), 29 (A1, شفتات), 30 (M, شهري) — and a clone of row 38 re-typed شفتات
- **Fixture**: the four contracts
- **Actions**: run; compare the clone to the original cell by cell; read `resolved_multipliers` on each
- **Expected UI**: —
- **Expected calculation**: identical buckets for the clone; the شهري row's buckets per its grid; ONLY `resolved_multipliers` may differ (by attendance-type targeting — none in `FX-SYS`, so identical there too)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 `grid:07-phosphate`** (`cases/d/d7-*`)
- **Variants**: under the PHOSPHATE profile applied, the clone and the original still match (one rule per profile — S-059's finding)
- **Cross-module**: D6 (Phosphate's «يوميات» pays exactly like shifts — X7 §3.3)

## L. Downstream handovers

### M5-S-131 · Classification reads the EMPLOYEE roster and never the client's coverage declaration: Maint's 24-of-39 «12*2» declaration leaves every one of the 42 monthly workers classified on 8 h
- **Rules**: M5-R-L7, M5-R-A4
- **Preconditions**: M3's `FX-DECL` (a) shape: a department with 8 h monthly patterns and a client declaration of `12*2` for 24 of them; a 12 h day for one of the 24
- **Fixture**: the record
- **Actions**: run; read the day; `GET /attendance/mismatch` (D4's T-13)
- **Expected UI**: T-1 أساسي 8.0 · إضافي 4.0; T-13 lists the declaration/pattern variance (D4's)
- **Expected calculation**: 28800 / 14400 / 0 / 0 against the 8 h pattern
- **Expected API**: the trace's `input.roster` names `pattern_day#…`, never a `client_roster_declaration`
- **Expected DB**: —
- **Oracle**: **T1** — `05/maint` report §[10]: «الروستر يعلن 24 من 39 عاملاً على شفت 12*2 بينما كل صفوف الكشف «شهري» بشبكة 8 ساعات والفائض إضافيٌّ ×1.25» (VA §17.9; BR-24)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D3 (M3-S-124/S-141), D4 (T-13), D9 (the variance is a profitability instrument)

### M5-S-132 · An unclassified month reaches payroll as ZERO hours — nothing halts a payroll run on "no classification for this contract-period"
- **Rules**: M5-R-L1, M5-R-G4
- **Preconditions**: S-083's imported, un-run month; phase 5's `POST /payroll/runs` for it (M6)
- **Fixture**: the month
- **Actions**: run payroll without a classification run; read the slips
- **Expected UI**: P-2 lists a halt / blocker («لم يُصنَّف الشهر») — the sources' intent (spec §2.9: payroll re-runs classification itself, so the case cannot arise)
- **Expected calculation**: per spec §2.9 the payroll run classifies inside its transaction ⇒ real hours
- **Expected API**: —
- **Expected DB**: `classification_run` with `trigger_kind payroll_run` after the payroll run
- **Oracle**: none — spec-derived (spec §2.9 L278, L282)
- **Variants**: a HALTED subject's missing row (S-064) — same shape: absent rows price as zero
- **Cross-module**: D6 (M6 owns the falsifier)
- **Predicted at baseline**: `readRollup` finds no rows ⇒ every bucket 0 ⇒ the monthly model pays basic 0 (plus the rest gap — a MONTHLY employee with no classification may be paid the full rest entitlement) and no halt names the cause — `QA-121`

### M5-S-133 · `ph_allowance_seconds` is a dead output: payroll's holiday allowance reads the PH day's pattern seconds; a monthly worker who WORKED the PH still earns the allowance (FR-FRI-7) while the column reads 0
- **Rules**: M5-R-A9, M5-R-L3
- **Preconditions**: S-003's world (X worked 12 h on 05-25, Y unworked) with monthly contracts continuous around the block; phase 5's holiday allowance active (`holiday_allowance roster_hours_of_day`)
- **Fixture**: the two persons' May
- **Actions**: run classification and payroll; read `ph_allowance_seconds` on both rows and the `holiday_allowance` line on both slips
- **Expected UI**: P-4: both slips carry an allowance line of 8 h (× the rate); T-1's «بدل عطلة» column — the sources give it no meaning distinct from the allowance
- **Expected calculation**: allowance 8 h for X (worked, stacks with 12 h × 1.5) and for Y (unworked); `ph_allowance_seconds` X 0 / Y 28800
- **Expected API**: the payroll trace names `pattern_day` seconds as the allowance source, not `day_classification.ph_allowance_seconds`
- **Expected DB**: —
- **Oracle**: **T1** — case E2 Hussam `48 + 14 × 1.5` (req L523; `05/maint` md); PRD §5.5.3 L1663
- **Variants**: a `holiday_allowance` template `fixed_hours_per_day` ignores both
- **Cross-module**: D6 (owns the allowance); `QA-123`
- **Predicted at baseline**: the allowance is right (pattern seconds) and the column is wrong-and-unread — the finding is the column's existence on T-1

### M5-S-134 · `flat_cycle` reads the same `standard_day_hours` classification resolved: with the profile live the shutdown slip divides by 12 while the roster says 10 — two numbers, one worker
- **Rules**: M5-R-B3, M5-R-B4
- **Preconditions**: S-017's world; phase 5's `flat_cycle` pay model on the SHD cohort
- **Fixture**: a 12 h day on the 10 h roster
- **Actions**: run classification (basic 10 / OT 2) and payroll; read the slip's hours and divisor
- **Expected UI**: P-4 trace: `hours × rate ÷ 12`, no premium on the 2 h
- **Expected calculation**: per BR-20/PRD `flat_cycle`: `(rate ÷ 12) × 12 h` — the whole 12 h at plain rate; classification's 2 h OT priced at plain rate (the "how many OT hours we pay at plain rate" figure = 2 h)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — shutdown `(rate ÷ 12) × Σ hours` (`05/README.md` L66); the 10 h roster is the seed's (M3-S-018)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (M7 owns the shutdown cycle), `QA-67`

### M5-S-135 · T-1's `exceptions_only` absence predicate reads the zero-hour ROW, never the missing record
- **Rules**: M5-R-L4, M5-R-A6
- **Preconditions**: S-007's world (row 53's 31 zero rows; row 42's none)
- **Fixture**: `GET /attendance/grid?…&exceptions_only=true`
- **Actions**: read; open T-1 with the filter
- **Expected UI**: row 53's cells listed as absences (زيرو مسجَّل); row 42's blanks NOT listed as absences (no record) — or listed as «لا سجل», distinctly
- **Expected calculation**: n/a
- **Expected API**: the filter's absence predicate sourced from `day_classification` (PD-245)
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-245; INV-7)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D4 (the grid; existing `QA-71`)

### M5-S-136 · Phase 5's SS day count reads CURRENT person-day rows — a zero-hour day is a row but not an attended day
- **Rules**: M5-R-F6, M5-R-A6
- **Preconditions**: S-007's world; phase 5's SS assessment (M7)
- **Fixture**: row 53 (31 zero rows) and a real 20-day worker
- **Actions**: run classification and the SS assessment
- **Expected UI**: P-8: row 53 `days 0`, not 31
- **Expected calculation**: `COUNT(DISTINCT entry_date)` over rows whose classification carries hours (or a `day_kind` predicate) — never a numeric-zero count (INV-7)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — the −59.62 case (X7 §3.4; BR-9e «zero must never decide money»)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (M7 owns the count; M5 hands over the row semantics)

### M5-S-137 · Phase 7's reserved parameters (`checkout_bands`, `weekday_as_holiday`) are inert under `roster_comparison`; a rule with `source: calendar` today halts its subjects — no branch, no silent fallback
- **Rules**: M5-R-A12, M5-R-L6
- **Preconditions**: a fork with `classification_source {source: 'calendar', weekday_as_holiday: [5]}` on site AMCO (Friday = 5); records at AMCO
- **Fixture**: a Friday record and a Monday record
- **Actions**: completeness-check (spec §3: error «source ≠ roster_comparison before phase 7»); force-activate by owner SQL if the check blocks; run
- **Expected UI**: A-12 error naming the AMCO cohort
- **Expected calculation**: n/a (no `calendar` evaluator exists)
- **Expected API**: run `halted_count 2` with an «unregistered source» halt naming `calendar`; no row
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §2.2's three sources); **T1 (phase 7's)** `07/amco-housekeeping`
- **Variants**: `roster_comparison` with a non-empty `weekday_as_holiday` ⇒ ignored (assert Friday classifies by the pattern)
- **Cross-module**: D9

### M5-S-138 · `qualifies_as_worked_day` is what rest proration and allowance proration count: a worked 6 h transition day counts as a full day; a zero day does not
- **Rules**: M5-R-E6, M5-R-L1, M5-R-L2
- **Preconditions**: S-008's world; phase 5's `rest_proration weekly` and `allowance_proration pattern_days` for the contract (M6)
- **Fixture**: the A1 July month with the 6 h Sundays worked
- **Actions**: run classification and payroll; read the proration inputs on the slip's trace
- **Expected UI**: P-4 «أيام مؤهلة» = the count of days with basic > 0
- **Expected calculation**: the 6 h Sundays count 1 each (BR-11: «a worked 6h transition day counts as a full day by the live formula»)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — Cementra `BA = COUNTIF(basic > 0)` (X5 §0.2 L84)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6

### M5-S-139 · An hour-class reclassification (قصي's 27 h rest → 1.25 OT) has no classification-layer override: the only reasoned path is a payslip-line hours override in phase 5
- **Rules**: M5-R-K5, M5-R-A2
- **Preconditions**: S-123's world (row 48: 6 OT / 27 rest); phase 5's override routes (`POST /overrides` propose → approve → apply, M1-S-074/S-075)
- **Fixture**: the row
- **Actions**: look for any classification route that moves seconds between buckets (none); propose an hours override on the OT line (+27 h) and a −27 h on the rest line as `qa.pay`, approve as `qa.pm`, apply
- **Expected UI**: P-4 shows the two overrides with reasons; RP-3 (phase 8) lists them; T-1 still shows 6 / 27 (classification is untouched)
- **Expected calculation**: the slip prices 33 h at 1.25 and 0 h at 1.5 — with the override's money effect per PD-405/PD-411's unit rules
- **Expected API**: no classification write; two `exception_ledger_entry` rows
- **Expected DB**: `day_classification` unchanged
- **Oracle**: **T1** — row 48's hand-typed 27/0 (X7 §2.4); req §8 «reclassifications … become logged decisions with mandatory reason»
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D6 (overrides), D10 (RP-3); `QA-131` — which layer SHOULD own it is the owner's call

## M. Historical defect classes

### M5-S-140 · The sum-check insensitivity class (PD-92's lesson): an implementation that moves the PH tail out of BASIC under both candidate names passes `basic + OT + rest + holiday = A` and fails only a per-bucket assertion of BOTH candidates
- **Rules**: M5-R-M12, M5-R-C3
- **Preconditions**: S-020's UNIT form
- **Fixture**: a mutant `compute` whose `overtime_first` branch draws from basic first (a one-line swap of the two branches)
- **Actions**: run the pure function; assert (a) the sums, (b) the per-bucket values of `overtimeFirst` AND `basicFirst`
- **Expected UI**: —
- **Expected calculation**: (a) passes on the mutant; (b) fails: `overtimeFirst.overtime` must be 0 and `basicFirst.overtime` 7200
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1-authored** (both candidates' buckets)
- **Variants**: every §C scenario asserts (b), never (a) alone
- **Cross-module**: D3 (PD-92)

## N. Performance and operations

### M5-S-141 · Budgets on a quiet machine: single-record reclassification < 300 ms at the route; department-month 456 × 31 < 20 s; summary < 600 ms
- **Rules**: M5-R-N1, M5-R-G5
- **Preconditions**: the P3-T20 / `perf-shutdown-456` dataset; nothing else running (`M5-R-N6`); `pnpm perf`
- **Fixture**: `api/test/perf/classification.perf.ts`
- **Actions**: run the five `it`s; record the four numbers with the machine
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: 43.3 ms / 4,500 ms / 21 ms were the close-out's numbers — drift detectors, not truths
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: the same run under a concurrent vitest lane is meaningless (memory note)
- **Cross-module**: DX

### M5-S-142 · The persist phase's SHAPE: a 2 × 31 run issues fewer statements than records (38 for 62); doubling the records adds ≤ 8 statements; `PERSIST_CHUNK = 1` is the regression that would fail it
- **Rules**: M5-R-N2, M5-R-G15, M5-R-M10
- **Preconditions**: statement logging on a dedicated database
- **Fixture**: `gates/p4/run-statement-count.spec.ts`
- **Actions**: run; then the two documented kills (`PERSIST_CHUNK = 1` → 343 statements; the cache keyed by date → 248)
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: 37 / 38 statements; both kills red
- **Expected DB**: —
- **Oracle**: none — measured (close-out §2)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: DX

### M5-S-143 · The 456 × 31 shutdown department-month: 14,136 rows, `halted 0`, the person-day pass included, and the item counts the dataset implies
- **Rules**: M5-R-N1, M5-R-K11, M5-R-N3
- **Preconditions**: the perf dataset loaded (SHD contracts on the 10 h roster; the standard day NOT live on the seed)
- **Fixture**: one run
- **Actions**: run; read the run row; `GET /classification/summary?department=`
- **Expected UI**: —
- **Expected calculation**: `record_count 14136`; `queue_items_opened` = the records with OT (12 h days on a 10 h roster ⇒ 2 h OT each ⇒ one item per such record with the gate on) — a large number the dataset determines; `total_row_count 14136`
- **Expected API**: —
- **Expected DB**: 14,136 `day_classification` + 14,136 traces + the person-day rows
- **Oracle**: none — measured
- **Variants**: with the SHUTDOWN profile live and the roster removed (S-014(b)): `standard_day_applied true` on every row
- **Cross-module**: D6 (the 456-worker delta of PRD §8.2 row 7 is SS, not classification)

### M5-S-144 · Process facts for whoever runs these: one vitest at a time across sessions; the a09 `ECONNRESET` keeps root `pnpm gate` red; every seed-based scenario starts from `pnpm db:reset && pnpm db:seed` and an explicit run
- **Rules**: M5-R-N5, M5-R-N6
- **Preconditions**: —
- **Fixture**: —
- **Actions**: before any API scenario: reset + seed; verify `SELECT count(*) FROM classification_run = 0`; clone the DB per lane by TEMPLATE (memory note)
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: 0 runs, 0 classification items, 6,074 records, system set effective 2026-01-01, gate 2026-01-01
- **Oracle**: none — measured (gate re-run's automated table)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: DX (`QA-MASTER.md` §6 risk 13)

---

## Candidates recorded in `OPEN-QUESTIONS.md` §J (minted here)

| Id | One line | Primary scenario | Secondary |
|---|---|---|---|
| `QA-113` | forward split fires on every work-cover night | S-032 | S-011, S-119 |
| `QA-114` | PH blocks, rest covers and standard-day nights are outside the second pass | S-031 | S-016, S-033 |
| `QA-115` | `midnight_ph` and `qualifying_day` admit only their defaults | S-028 | S-060 |
| `QA-116` | multipliers per profile, not per attendance type; the MAINT profile described three ways | S-059 | S-130 |
| `QA-117` | an undecided midnight choice does not block the close | S-029 | S-049 |
| `QA-118` | no operator path to supersede a decision; `DatedRowStarted` | S-034 | S-024, S-111 |
| `QA-119` | classification GETs denied to T-1/T-4/T-7's own roles | S-104 | S-100, S-113 |
| `QA-120` | `tags: []` on every engine's rule subject | S-063 | S-057 |
| `QA-121` | payroll prices stored rows; no re-run; no pricer; no `classification_stale` | S-089 | S-132, S-036 |
| `QA-122` | recognition is not a classification input; spec §2.1 / M3-S-143 stale | S-009 | S-081 |
| `QA-123` | `ph_allowance_seconds` dead and 0 on a worked PH | S-133 | S-003 |
| `QA-124` | T-7 auto-reason, no note, unreachable locked state | S-039 | S-023 |
| `QA-125` | the weighted-hours delta is under-specified | S-036 | S-022 |
| `QA-126` | unaccepted out-of-roster classifies with 0 seconds | S-010 | S-074 |
| `QA-127` | authorisation policy resolves on department only; ineligible = authorised | S-051 | S-046 |
| `QA-128` | statutory bound a constant; no 48 h week; halted rows drop from the person-day | S-072 | S-073 |
| `QA-129` | `+03:00` hard-coded; wall-clock vs payable partition skips | S-038 | S-025 |
| `QA-130` | `GET /classification/runs` absent; synchronous run | S-106 | S-107 |
| `QA-131` | where an hour-class override lives | S-139 | S-123 |

**Predicted-failing at the baseline (run first, in this order):** M5-S-032 · S-031 · S-028 · S-060 · S-059 · S-029 · S-034 · S-104 · S-063 · S-089 · S-009 · S-133 · S-039 · S-036 · S-010 · S-051 · S-072 · S-073 · S-038 · S-106 · S-014 · S-107 · S-024 · S-087 · S-015 · S-016 · S-033 · S-083 · S-118 · S-119 · S-132 — thirty-one scenarios whose *Predicted at baseline* line differs from their expected result (the twenty-one predictions P1…P21 of `RULES.md`, several shared); a thirty-second, M5-S-046, carries a *Predicted at baseline* line that AGREES with its expected buckets and only names the `QA-127` label ambiguity.
