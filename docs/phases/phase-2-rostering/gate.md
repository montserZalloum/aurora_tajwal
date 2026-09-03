# Phase 2 — exit gate

## 1. PRD §9 gate, verbatim

> Case group **B** green; the Phosphate 403-day plan regenerates A1 = 168/174/186/192/198/204 across the year **exactly**; 58/58 boundary Sundays; `INV-2`, `INV-3`, **`INV-22`** green; a single-employee mid-month flip executes end to end (**G4**) **and the transition day's outgoing hours appear in المطلوب**

G4 as defined in PRD §1.4: *"Mid-month flip for a single employee, including a 6-hour boundary day, executes end-to-end with correct المطلوب and re-approval of touched days."* Re-approval needs approvals (phases 3 and 6); this phase proves everything up to and including the re-open hook being called with the touched range, and records that in the acceptance note.

## 2. Automated — `pnpm gate:phase 2` (plus `pnpm gate` green, plus `pnpm perf -- p2`)

The corpus fixture `api/test/fixtures/p2/phosphate-roster-2026.json` is produced once by `api/test/fixtures/p2/extract_roster.py` from the Roster sheet of `Phosphate_Salary_7_2026.xlsx` (403 dated columns, 2026-01-01 → 2027-02-07). The extraction needs a venv with `openpyxl`; the JSON and its sha256 are committed, the workbook is not. Every golden number below comes from that fixture or from `requirements.md` §10 / `analysis/excel-07-analysis.md` §3 — never from the implementation.

### Invariants

| Test file | Proves |
|---|---|
| `api/test/invariants/inv-02-no-write-path.spec.ts` | the OpenAPI document has no `PUT`/`POST`/`PATCH`/`DELETE` under `/required-hours`, `/roster-hours`, `/transition-days`; a reflection scan of `api/src` finds no exported function or method whose parameter type is `RequiredHours`/`RosterHours` or whose name matches the forbidden words outside `operations/rostering/projections/`; an `INSERT`/`UPDATE` on `rostering_projection` as the application role outside `refresh_rostering_projection()` raises |
| `api/test/invariants/inv-02-refresh-requires-tx.spec.ts` | `refresh_rostering_projection()` called without a transaction handle throws `TransactionRequired`; inside a transaction it replaces rows atomically; a concurrent reader inside another transaction never sees a half-refreshed month |
| `api/test/invariants/inv-02-ci-grep.spec.ts` | the repo-wide grep for `required_hours\|matloob\|target_hours\|mandatory_hours` returns hits only in the allowlisted namespace and this test; a fixture migration adding `target_hours` to `employment_contract` fails `pnpm lint:money` |
| `api/test/invariants/inv-03.spec.ts` | inserting a second segment overlapping an existing one for the same contract raises the `EXCLUDE` violation; the API returns `409 AssignmentOverlap` with the conflicting segment; an open-ended segment (`valid_to NULL`) blocks every later start; adjacent segments (`[1st, 16th)` + `[16th, ∞)`) are accepted |
| `api/test/invariants/inv-22.spec.ts` | `RequiredHours` and `RosterHours` are distinct branded types (assigning one to the other fails `pnpm typecheck` in a fixture and `lint:money`); for a July 2026 monthly pattern with one PH the two endpoints differ by exactly the PH day's pattern seconds; the projection row stores both and the API never returns one under the other's key |

### Generator and the 403-day plan

| Test file | Proves |
|---|---|
| `api/test/gates/p2/generator-handover-split.spec.ts` | 06:00–18:00 @ 12:00 ⇒ 6 h + 6 h with `boundary_split = true`; 18:00–06:00 @ 18:00 ⇒ whole 12 h, no split; 06:00–18:00 @ 10:00 ⇒ 4 h + 8 h with no code path specific to it; a shift with `handover_moment NULL` never splits; closure: one morning block = `6 + 6×12 + 6 = 84 h` over 8 calendar days, one evening block = `7 × 12 = 84 h` over 7 days |
| `api/test/cases/b/b3-phosphate-403-day-plan.spec.ts` | regenerating the Phosphate cycle for 2026-01-01 → 2027-02-07 equals the fixture **cell for cell** for A1, A2, A3, A4, B1, B2, B3, B4; A1's monthly المطلوب for 2026 is exactly `168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168` (Jan → Dec); six-hour Sundays across the 403 days: A1 **58/58**, B1 **58/58**, A2 **0/58**, B2 **0/58**, A3 30, A4 28, B3 29, B4 29; every 6-hour day is a Sunday; B1 = 204 in Jan/Jul/Dec and 168 in Apr/Sep/Oct |
| `api/test/gates/p2/generate-idempotent.spec.ts` | generating the same cycle/range/version twice leaves the same `pattern_day` rows (no duplicates, no churn in `audit_event`); bumping `generator_version` produces a new pattern row, never mutates the old one |
| `api/test/cases/b/b9-sixteen-hour-shifts.spec.ts` | Golden S1 = 16 × 16 h = 256 h and S2 = 15 × 16 h = 240 h for May 2026; a 16-hour `pattern_day` is accepted; the 12h×27d daily K = 324 h |

### Patterns, assignments, holidays, special periods, declarations

| Test file | Proves |
|---|---|
| `api/test/cases/b/b1-pattern-scoped-by-site.spec.ts` | `M` at GAS = 200 h and `M` at Cementra/Maint = 168 h coexist; `K` = 8×31 at JPMC and 12×27 at Golden coexist; a lookup by bare code without site + period is rejected (`422 PatternScopeRequired`) |
| `api/test/cases/b/b2-pattern-scoped-by-month.spec.ts` | `KK` at Cementra Other: 31 d / 248 h in May 2026 and 26 d / 208 h in July 2026 are two pattern rows; the May row has no rest days (Friday is a workday) |
| `api/test/cases/b/b4-personal-patterns.spec.ts` | `KK/ناجح` (264 h July) and `F/طاعي` (228 h July, 6 h on the 5th and 19th) exist with `person_id` set; `BB = 10 h × 21` for one Tadamon person; a personal pattern is assignable only to its person |
| `api/test/cases/b/b5-month-boundary-reassignment.spec.ts` | GAS1 (13 × 12 = 156 h, PH 25–30 carried) in May and GAS2 (12 × 12 = 144 h) from 1 June are two segments meeting at the 1st; المطلوب for May and June follow their own segment; `roster_hours` for May includes the PH days' 12 h each |
| `api/test/cases/b/b6-client-roster-translation.spec.ts` | a Maint-style import (D/N/OFF calendar + `"12*2"`, `"6*1"`) parses to declarations; the preview lists unmapped codes before writing; mapping `"12*2"` → an internal 12×2 pattern; the variance for that department reads **declared 24 heads on 12×2 vs 39 employed** with declared and roster seconds; nothing in payroll-side tables changed |
| `api/test/cases/b/b7-ph-marking-conventions.spec.ts` | one calendar: Eid al-Adha 2026-05-27 block of 4; Golden's contract has `recognised = false` and Maint's `recognised = true`; the pattern days are `public_holiday` for both (payroll effect is binding); the billing treatment differs per contract; a missing recognition row resolves to the DD-8 default with a `warning` |
| `api/test/cases/b/b8-rest-day-diversity.spec.ts` | JPMC July: `M1` (Fri + Sat off) = 176 h, `M2`…`M5` (one non-Friday rest day) = 216 h, `K` (no rest) = 248 h — generated from cycle definitions, not typed |
| `api/test/gates/p2/assignment-split-and-open-ended.spec.ts` | `PUT /assignments` on a date inside an open-ended segment returns two segments, the first closed at the split date (exclusive), the second open-ended; `department_id` mismatching the contract's department is rejected; closing never deletes |
| `api/test/gates/p2/special-period-window.spec.ts` | a window 2026-02-18 → 2026-03-19 at ratio 0.75 on the 12-hour pattern gives 9-hour days inside the window and 12-hour days outside, in **both** February and March; `explicit_hours = 6` on an 8-hour pattern; a window that *increases* hours works; overlapping windows for the same scope + pattern → 409; billing face: `bill_original` contract sees the unadjusted number on `face=billing` and the adjusted on `face=payroll`; the row-level `billing_*` override wins over the contract setting |
| `api/test/gates/p2/holiday-change-regenerates-day-kind.spec.ts` | adding a holiday flips the affected `pattern_day.day_kind` to `public_holiday` and leaves `seconds` unchanged; المطلوب drops by that day's seconds, `roster_hours` does not change; removing it (archival) restores |
| `api/test/gates/p2/dedup-finder.spec.ts` | two patterns identical cell for cell in the same scope + period are listed; marking one as duplicate sets `dedup_of_pattern_id` and changes no assignment |
| `api/test/gates/p2/roster-variance-hours.spec.ts` | heads and seconds per department/period as specified; the response has no `priced` field (phase 7 adds it) |

### Projections and the flip

| Test file | Proves |
|---|---|
| `api/test/gates/p2/projection-ph-difference.spec.ts` | for a contract on Phosphate A1 in May 2026 with the two Eid days inside a work block: المطلوب = fixture value minus the PH days' seconds; `roster_hours` = fixture value; both restricted to `employed_days` for a contract starting on the 20th |
| `api/test/gates/p2/required-hours-faces.spec.ts` | `face=payroll` vs `face=billing` differ exactly by the special-period rule of the contract; the `breakdown` names the window on every affected day |
| `api/test/gates/p2/projection-reads-override-first.spec.ts` | with a `transition_day_override` of 12 h (6 + 6) on a date whose covering segment's `pattern_day` says 0 h (rest) and another whose segment says 12 h, المطلوب uses the override on both; swapping the read order in a test double makes the test fail (the order is asserted, not assumed) |
| `api/test/gates/p2/g4-single-employee-midmonth-flip.spec.ts` | one contract on A1 (morning, 06:00–18:00 @ 12:00) flipped to A2 (evening) effective Sunday 2026-06-14 with `split_at_handover`: preview returns cut-over `2026-06-14 12:00`, transition day `6 h outgoing + 6 h incoming = 12 h`, Δالمطلوب per month, Δ`roster_hours`, an indicative pay delta labelled `indicative`, an empty re-open list with `source = NoApprovals`; confirm closes the A1 segment at the 14th (exclusive), opens A2 from the 14th, writes exactly one `transition_day_override` row with `outgoing_seconds = 21600`, records the `flip_event` with `preview_report`; **المطلوب for June includes the outgoing 21,600 s** (asserted as: June المطلوب = walk without the override + 21,600); R-11's endpoint returns the row; the `ApprovalReopenSource` double was called with the contract and the range from the 14th; running the same confirm twice with the same idempotency key is a no-op |
| `api/test/gates/p2/transition-rules.spec.ts` | `double_shift` → 18 h day (`outgoing 12 + incoming 6`, or as generated), `day_kind = work`, an `over_16h` signal emitted for phase 3 and nothing blocked; `enforced_rest` → 0 h, `day_kind = rest`; `split_at_handover` on an edge handover (18:00) → whole transfer, `boundary_split = false`; the per-event rule overrides the cycle default and the resolved `transition_day` rule, and the event records which was applied |
| `api/test/gates/p2/flip-forward-only-and-role.spec.ts` | `effective_from < today` (Asia/Amman) → 409 `BackdatedFlip`; an actor without the configured flip role → 403; the role is read from configuration (changing it in the seed changes the outcome) |
| `api/test/gates/p2/flip-preview-stale.spec.ts` | a preview whose inputs hash changed (a new holiday inserted after the preview) is rejected on confirm with 409 `StalePreview` |
| `api/test/gates/p2/seed-idempotent.spec.ts` · `seed-phosphate-plan-matches-fixture.spec.ts` | `pnpm db:seed` twice → identical counts; the seeded Phosphate yearly plan equals the fixture cell for cell; every `unconfirmed` tag present (holidays, س7 windows) |
| `app/test/pages/*.spec.tsx` · `app/test/r07-has-no-mutations.spec.ts` | the twelve wired pages against msw with OpenAPI examples; R-7 imports no mutation hook and renders no button that posts |

## 2a. Corrections to §2, found by writing the tests (P2-T03)

Thirty specs were written against §2 before any implementation existed. Nine of its clauses do not describe this repository or this corpus, and every one is recorded with its evidence in `../DECISIONS.md`. The specs assert the CORRECTED versions and say so in their own headers; the rows below are left as they were written so the change is visible rather than silent.

| §2 row | What it says | What is asserted instead, and why |
|---|---|---|
| `inv-02-no-write-path` | «the OpenAPI document has no `PUT`/`POST`/`PATCH`/`DELETE` under …» | **There is no OpenAPI document.** `openapi.controller.ts` returns a stub whose `paths` is `{}` and `SwaggerModule` is called nowhere, so the clause is vacuously true and would stay green beside a `PUT /api/required-hours`. Asserted against the REAL EXPRESS ROUTER, the mechanism `gates/p1/wired-routes-exist.spec.ts` established — plus a tripwire that fails the day the document becomes real, so the check can be added back ALONGSIDE it |
| `inv-02-no-write-path` | «a reflection scan of `api/src`» | A **source** scan. TypeScript types are erased at runtime; there is nothing to reflect on |
| `inv-22`, `flip-preview-stale` | «`StalePreview`» | The code is `PreviewStale` (PD-82) — phase 1 defined it for exactly this refusal |
| `b7` | «Eid al-Adha 2026-05-27 block of 4» | **One contiguous SIX-day block, 2026-05-25…30**, marked `PH` in every PH-marking pattern of every May workbook. `HOLIDAYS_2026` covers five of the six — 2026-05-26 has no entry at all — and neither can produce `FR-FRI-7`'s 48 h Eid lump, which is six eight-hour days |
| `b7` | «two recognition conventions» | **Three.** PH-marked (Maint, Cementra, Cementra Other, GAS); plain rest with no PH (Golden's `M`); and holiday-blind — every daily-wage pattern, including Golden's `S1`, whose guard worked 16 h on each of 25–30 May. The phase-2 model makes the internal effect binding on all of them, which diverges from Golden and is carried forward as a phase-4/5 risk |
| `b8` | «M2…M5 (one non-Friday rest day)» | **M3 is not.** It rests on alternate Friday+Saturday PAIRS (10–11 and 24–25 July) and works three of July's five Fridays. All four still total 27 d / 216 h, which is why the error survived — in `gate.md`, in `requirements.md` line 488 and in `spec.md` §6 |
| `b4` | «Sabreen's personal roster at Golden» (via `requirements.md`) | **It does not exist.** Golden's pattern block is `M`/`K`/`S1`/`S2` and صابرين is on the shared `M` with nine others. What is individual about her is a per-person deviation plus a leave plug, not a pattern. The spec asserts `person_id IS NULL` on all four Golden patterns instead |
| `b5` | «GAS2 … from 1 June» | **The corpus does not date the re-assignment.** SALARY rows 91–105 are fifteen rows of hard constants with no month, no dates and no day grid; «June 2026» is an inference the analysis marks INFERRED, and one verification doc reads the block in the opposite direction. `144 h` is a MAY slice. May's four numbers are asserted from the corpus; June is asserted STRUCTURALLY — which pattern each day came from, and that the two segments meet with no gap and no overlap |
| `g4` | «June المطلوب = walk without the override + 21,600» | The outgoing half is 21,600 s and the **full difference is 43,200 s**: confirm gives the 14th to the NEW segment and A2 rests that day, so a segment-only walk loses BOTH halves (162 h against 174 h). Both numbers are asserted, and the outgoing 21,600 is named in the day's breakdown — PD-71 |

`§4`'s third budget also needs its command corrected: `pnpm perf -- p2` matches nothing (`pnpm perf` is `vitest run --config vitest.perf.config.ts` with no filter plumbing). A bare `pnpm perf` picks the file up by its `.perf.ts` suffix, which is the actual mechanism — the `@perf` tag CONVENTIONS §5 mentions appears in no test file in this repository.

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. **R-4**: open Phosphate A1; day 1 is leftmost and days ascend rightwards while the page, sidebar and the name column stay RTL; boundary Sundays show as half-cells reading `6`; the month strip reads 168 · 168 · 198 · 192 · 198 · 168 · 168 · 186 · 192 · 204 · 174 · 168 for 2026.
2. **R-1**: set a copy of the morning shift's handover to 10:00; the live hint reads `4 + 8`; set it to 06:00 (edge) and the hint reads «تحويل كامل».
3. **R-2**: generate a monthly slice for the Cementra 6×1 cycle; the dialog shows the per-month المطلوب before closing; R-3 lists it as `مولَّد` with the period.
4. **R-3**: the duplicates drawer lists `A3 ≡ A1`; mark it; assignments are unchanged.
5. **R-5**: drag a segment boundary to the 16th on one employee; two segments appear; drag another segment to overlap; the 409 message names the conflicting segment and nothing moved.
6. **R-6** on a tablet viewport (≥ 44 px targets): flip that employee from A1 to A2 effective next Sunday; the preview shows the cut-over `Sunday hh:mm`, the transition row `6 + 6`, المطلوب before/after for the month, `roster_hours` before/after, the indicative pay delta marked «تقديري», and an empty re-open list with its note; confirm.
7. **R-11**: the new override row is there (date, A1 → A2, 6 + 6, rule, flip id); no edit control exists.
8. **R-7**: that employee's month shows المطلوب and `roster_hours` side by side; the breakdown lists the override day as «يوم انتقال» with 6 + 6; switching the face changes only special-period days; no edit control exists.
9. **R-8**: add a Ramadan window crossing two months; R-7 for a 12-hour employee shows 9-hour days inside the window in both months.
10. **A-8**: toggle a client's recognition of one holiday; R-7 for that client's employee on the billing face changes; the payroll face does not.
11. **R-9 / R-10**: import the Maint-style sample; unmapped codes are listed before confirm; R-10 shows 24 declared vs 39 employed for that department, priced column disabled.

## 4. Performance (PRD §7.1)

| Target | Dataset | Budget | How |
|---|---|---|---|
| المطلوب recomputation after a flip | 456-person cohort on the shutdown cycle, one month | **< 2 s** | `api/test/perf/matloob-recompute.perf.ts` (`@perf`) — flip the whole department and time `refresh_rostering_projection` for the month |
| 403-day plan generation, 8 crews | Phosphate cycle | < 3 s | same file |
| Monthly slices for a year, one yearly plan | Phosphate A1 | < 1 s | same file |

## 5. Evidence to record in `STATUS.md`

Test counts per group (invariants, generator, cases B1–B9, projections/flip, app); the three timings above; the fixture sha256 and the commit that added it; the G4 note ("re-approval hook called; approvals exist from phase 3/6"); the `unconfirmed` tags left in the seed (holiday calendar, س7 windows); the commit hash of the gate run.
