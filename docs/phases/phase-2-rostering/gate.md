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

**One file the gate added to itself.** `api/test/invariants/inv-02-absence-reduction-scope.spec.ts`
(5 cases) was written during the P2-T15 gate run and is required from here on: a `RefreshScope`
carrying a NON-ZERO absence reduction across more than one period is refused
(`RefreshScopeInvalid`), a zero one is not, and a single-period reduction comes off that month and no
other. It exists because `absenceReductionSeconds` is keyed by contract while the walk emits one row
per (contract, period, face) — nothing in this repository could see the difference, because
`NoAbsences` returns zero for everyone. PD-103, `STATUS.md` carried-forward item 21.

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

## 3a. Corrections to §3, found by walking it (P2-T15)

`§2a` did this for the automated table before any implementation existed: thirty specs were written
against §2 and nine of its clauses turned out not to describe this repository or this corpus.
**Nobody had done the same for §3.** Walking it against a real server over a freshly seeded
`tajwal_dev` found four more, all of the same kind — a manual check that asks a person to see
something the running system does not produce. The rows below are left as they were written so the
change is visible rather than silent, and every «measured» number came out of an HTTP response or a
read-only `SELECT`, never out of a test.

| §3 item | What it says | What the running system does, and why |
|---|---|---|
| **6** (R-6) | «the indicative pay delta marked «تقديري»» | R-6 shows **«غير محتسب»** with the reason «no active system rule set — the exact figure arrives in phase 5». `ActivationService.activate()` stamps `effective_from = today()` (`kernel/rules/dry-run/activation.service.ts:205`) and the seed activates through that same real path, so the demo database's system rule set is effective from **the day it was seeded**; `flip/pay-impact.ts` resolves the set at the period's FIRST day, and a flip previewed in the month of seeding therefore resolves to no active set. Nothing is broken: `R06Flip.tsx:308-320` renders both branches honestly, and `g4-single-employee-midmonth-flip.spec.ts:699` accepts `indicative` **or** `not_computed` on purpose. It is the item's wording that assumes a number. **A walker who wants to see the «تقديري» branch must preview a flip in a period beginning on or after the seed date.** |
| **10** (A-8) | «toggle a client's recognition of one holiday; R-7 for that client's employee on the billing face changes; the payroll face does not» | **Neither face changes**, and that is correct. Recognition is a per-client BILLING option that phase 7 prices; the projection's billing face is the SPECIAL-PERIOD face (`commercial_contract.special_period_billing_face`), and `client_holiday_recognition` is joined nowhere in `0207`'s walk. `holiday.service.ts:24-33` says so in its own header: the internal payroll effect is binding for every live pattern «whatever any client thinks of the day». Measured: toggling `CNT-2025-204`'s recognition of 2026-05-27 to `recognised=false, billing_treatment=not_billed` left one JPMC contract's May 2026 at **126.0 h on both faces with the same `inputs_hash` on each, before and after**. The observable the item should ask for is the recognition row and A-8's matrix, not a number on R-7. |
| **11** (R-9/R-10) | «R-10 shows 24 declared vs 39 employed for that department» | The seeded Cementra «الإنتاج» department reads **declared 53 / employed 0** for 2026-08. 53 because R-10 aggregates a department's four declared lines (24 + 15 + 8 + 6) while the «24» is one line's own headcount; **0** because Cementra's `CEM-D8-A` carries `pattern_day` rows for **January 2026 only** while the declaration is filed for August, so the employed side — which joins segments to `pattern_day` day by day — finds nothing. «24 vs 39» is a property of `b6`'s own isolated fixture and of the corpus, never of the demo database, and the seed's docstring already says the gap is deliberate. R-10 also defaults its period control to today's month (`R10Variance.tsx:52-58`), where that department has no declaration at all and no row appears — the walker must set 2026-08 by hand. |
| **11** (R-9) | «import the Maint-style sample» — `gate.md` §2's `b6` row: «D/N/OFF calendar + `"12*2"`, `"6*1"`» | `"12*2"` is a **duty string**, not a shift code, and the endpoint enforces the difference: `declared_shift_code` is validated by `common.ts`'s `code` (`/^[A-Za-z0-9][A-Za-z0-9._-]*$/`, no `*`) and `duty_string` by `declaration.ts:20`'s `dutyString` (`/^\d{1,2}(\.\d)?\*\d{1,2}$/`). Posting `declared_shift_code: "12*2"` returns **422 `ValidationFailed`**. The seed nevertheless stores exactly that row, because it writes SQL directly (`api/db/seed/p2/declarations.ts:66`) — so the demo database holds a declaration line the API could not have produced. Carried forward as a real item; nothing on the read, mapping or variance path is affected. |

Two more §3 details worth fixing in place rather than in a row of their own: item 2's «set a copy of
the morning shift's handover» needs no copy — the live hint is `boundarySplit()` from
`@tajwal/contracts`, the SAME function the generator calls (PD-92), so it moves with the form's own
fields; and `pnpm perf`'s three numbers are printed with `console.log`, which vitest's default
reporter swallows — **`pnpm -C api exec vitest run --config vitest.perf.config.ts --reporter=verbose`
is what shows them**, and §4 should say so or the next session will think the file measures nothing.

## 4. Performance (PRD §7.1)

| Target | Dataset | Budget | How |
|---|---|---|---|
| المطلوب recomputation after a flip | 456-person cohort on the shutdown cycle, one month | **< 2 s** | `api/test/perf/matloob-recompute.perf.ts` (`@perf`) — flip the whole department and time `refresh_rostering_projection` for the month |
| 403-day plan generation, 8 crews | Phosphate cycle | < 3 s | same file |
| Monthly slices for a year, one yearly plan | Phosphate A1 | < 1 s | same file |

**How to see the numbers.** The file `console.log`s all three and vitest's DEFAULT reporter swallows
them, so a bare `pnpm perf` prints only «Tests 6 passed» and looks like it measured nothing. Use
`pnpm -C api exec vitest run --config vitest.perf.config.ts --reporter=verbose`. (§2a already
corrects this section's other command: `pnpm perf -- p2` matches nothing, and the `@perf` tag
CONVENTIONS §5 mentions appears in no test file in this repository.) The generate budget is measured
on FIRST generation only — the regeneration path R-2's dialog takes was measured once at 4,151 ms
against the same 3,000 ms budget (`generator/yearly-plan.ts:317`, PD-96); `STATUS.md` carried-forward
item 26.

**The 3 Sep 2026 measurements (673 / 59 / 21 ms) are superseded as a baseline.** They were taken
before P3-FIX-02 (PD-124), when the six non-Phosphate site patterns covered January only and
`rostering_day()` returned NULL for 208 of 286 contracts in آب 2026 — the very month the
456-contract recompute walks. The budgets may still hold with room to spare, but a baseline taken
against a roster that mostly did not exist cannot catch a later regression. Re-run on the corrected
seed before citing them; `STATUS.md` carried-forward item 44.

## 5. Evidence to record in `STATUS.md`

Test counts per group (invariants, generator, cases B1–B9, projections/flip, app); the three timings above; the fixture sha256 and the commit that added it; the G4 note ("re-approval hook called; approvals exist from phase 3/6"); the `unconfirmed` tags left in the seed (holiday calendar, س7 windows); the commit hash of the gate run.

## 6. Walk record — 3 Sep 2026 (P2-T15)

Walked against the real server (`pnpm -C api dev`, `http://localhost:3000/api`) over a freshly
`db:reset` + `db:migrate` + `db:seed`ed `tajwal_dev`, with cookies from `POST /auth/login`
(`{"login":"U-152","password":…,"realm":"staff"}`; `U-140` for the flip, `U-133` for the refusals).
Every number below is one the server actually returned or one a read-only `SELECT` actually found —
**not one an in-process fixture produced.** That distinction is the whole value of §3 and it earned
its keep again: three of the eleven items turned out to ask for something the running system does
not produce, and they are §3a's rows.

### §3 — nine of eleven green as written, three corrected (§3a), the UI residue named

| # | Item | Evidence |
|---|---|---|
| 1 | R-4 A1 | `GET /patterns/{A1 yearly}/days` returns **403 rows**; grouped by month, 2026 reads **168 · 168 · 198 · 192 · 198 · 168 · 168 · 186 · 192 · 204 · 174 · 168** — PRD §9's vector, off the seeded database. **58** six-hour days, **every one a Sunday**, **58** carrying `boundary_split`. All eight crews walked the same way: A1 58, B1 58, A2 **0**, B2 **0**, A3 30, A4 28, B3 29, B4 29; B1 = 204 in Jan/Jul/Dec and 168 in Apr/Sep/Oct. `period_seconds` on the yearly plan is period-relative (`pattern.service.ts:52-56`, PD-84), so `GET /patterns?site=JPMC&period=2026-01` reads A1 = 168 h and B1 = 204 h directly |
| 2 | R-1 hint | `boundarySplit()` from `@tajwal/contracts` — the one function `generator/boundary.ts:55` also calls — over the four cases §3 and §2 name: `06:00–18:00 @ 12:00` → 21600 + 21600 `splits:true`; `@ 10:00` → **14400 + 28800** (the «4 + 8» hint); `@ 06:00` (edge) → 0 + 43200 `splits:false` → R-1's «تحويل كامل» (`R01ShiftTypes.tsx:110`); `18:00–06:00 @ 18:00` → whole; `handover NULL` → never splits. **One implementation, screen and generator** |
| 3 | R-2 generate | `POST /cycles/{CEM-6X1}/generate` for 2026-08 → **201** with the per-month المطلوب **777,600 s = 216 h** in the response body, before anything is closed — that is what the dialog shows — plus 27 work days / 4 rest / 0 boundary splits. Re-posted: **`unchanged: true`, same `roster_pattern_id`**. `GET /patterns?site=CEM&period=2026-08` then lists it `monthly_slice 2026-08-01 → 2026-08-31 · generated · 216 h` |
| 4 | R-3 duplicates | `GET /patterns/duplicates?site=JPMC&period=2026-01` → **one row, `A3 ≡ A1`** (both authored, department `JPMC-D03`, 31 days, `assignment_count 0`). `POST /patterns/{A3}/mark-duplicate-of/{A1}` → 200, `dedup_of_pattern_id` set, **`pattern_assignment` 297 before and 297 after** |
| 5 | R-5 split + 409 | `PUT /assignments` at 2026-10-16 inside an open-ended B3 segment → **200 with BOTH segments**: `B3 [2016-08-01, 2026-10-16)` closed exclusive and `B4 [2026-10-16, ∞)` open-ended. A straddling `[2026-09-01, 2026-11-01)` → **409 `AssignmentOverlap`**, message naming «B4 (#01M1M93K…, 2026-10-16 → ∞)» in both languages plus `details.conflicting_segment`, and **nothing moved** |
| 6 | R-6 flip | One JPMC contract on A1, `split_at_handover`, effective **Sunday 2026-09-06** — a day A1 already works as a 6-hour boundary Sunday. Preview → **201**: `cutover_moment "12:00"`, transition day `outgoing 21600 + incoming 21600 = 43200`, `over_16h false`, Δالمطلوب `691200 → 734400` and Δ`roster_hours` the same, `reopen_days []` with `reopen_source "NoApprovals"`, `inputs_hash`, `expires_at`. Refusals both right: empty reason → **422 `ReasonRequired`** («إجراء حساس (PD-44)»), HR → **403 `PermissionDenied`** naming `rostering.flip.preview, rostering.flip.confirm`. Confirm → **201**, `authorised_role project_manager`, the whole `preview_report` stored on the event. Pay delta: see §3a |
| 7 | R-11 | `GET /transition-days?contract=…&period=2026-09` → the row: date, `A1 → A2`, `21600 + 21600`, `rule_applied split_at_handover`, `flip_event_id`, `cutover_moment "12:00"`. Segments after confirm: `A1 [2024-07-01, 2026-09-06)` and `A2 [2026-09-06, ∞)` carrying the flip id. **Only `GET` is routed** on `/transition-days` — there is no edit control to hide |
| 8 | R-7 | Both quantities for 2026-09: المطلوب **204.0 h**, `roster_hours` **204.0 h**, `employed_days 30`, `absence_source "NoAbsences"`, reduction 0. The override day is in the breakdown as `{"source":"override","day_kind":"work","boundary_split":true,"required_seconds":43200}` — **PD-99's fix, end to end over HTTP on real data**. R-7 renders «٦ + ٦ = ١٢» by asking `GET /transition-days` for the month (`R07Matloub.tsx:61-67`), because the breakdown carries the flag and not the halves. Face switch: see item 9 |
| 9 | R-8 window across two months | The seeded Ramadan window `2026-02-18 → 2026-03-20` at ratio 0.75 on A1, read through `/required-hours` for one contract: **February payroll 154.5 h** with 5 days carrying the window — `43200 → 32400` (12 h → 9 h) and the boundary Sundays `21600 → 16200` (6 h → 4.5 h) — and **March payroll 133.5 h** with 13. On `face=billing` **both months read 168.0 h**, every day back to 43200/21600, because that window's `billing_adjust_value` is the ratio `1.0000`. **Only special-period days move between the faces** |
| 10 | A-8 recognition | Corrected — §3a |
| 11 | R-9 / R-10 | Import preview (no `confirm`) → **201**, `written: false`, **unmapped codes listed first** (`D`, `N`, `OFF`), `declared_headcount_total 38`, and **0 rows in `client_roster_declaration`**. `?confirm=true` → `written: true`, **3 rows**. `GET /roster-variance?period=2026-09&department=…` → **declared 38 vs employed 18**, `head_gap +20`, `seconds_gap +24,710,400`, `unmapped_codes ["D","N","OFF"]`, an INV-9 `totals` footer, and **no `priced` field**. The seeded department's own numbers are §3a's row |

**PRD-INV-22, measured rather than asserted.** المطلوب and `roster_hours` for the same contract
differ by **exactly** the sum of the public-holiday days' own pattern seconds, and المطلوب
contributes **0** on every one of them: March 2026 → 133.5 h vs 163.5 h, difference **30.0 h** over
**3** PH days summing 30.0 h; May 2026 → 126.0 h vs 198.0 h, difference **72.0 h** over **6** PH days
summing 72.0 h (the corpus's six-day Eid block, §2a's own correction).

**What the walk could NOT settle, stated so nobody reads more into it than is there.** This
repository has no browser automation — no Playwright, no Puppeteer — so five §3 claims are visual and
remain a human's to confirm: R-4's day axis running LTR inside the RTL page and its boundary Sundays
drawn as half-cells (§3.1); R-5's drag of a segment boundary as a gesture rather than as the `PUT` it
sends (§3.5); R-6's ≥ 44 px touch targets on a tablet viewport (§3.6); and «no edit control exists»
on R-7 and R-11 as a rendered fact (§3.7, §3.8) — the API half of that one IS settled, both routes
being `GET`-only, and `app/test/r07-has-no-mutations.spec.ts` holds the import half. Everything else
above is the server's own answer. The thirteen `app/test/pages/*.spec.tsx` files assert the screen
halves against a stubbed `fetch`, which is the right thing for them to do and is not the same
statement.

**Audit alongside the walk.** Eight read-only lanes audited §2 clause by clause, the client–server
seam and the "present, green and dead" class, and an adversarial verifier culled them: **12 findings
raised, 6 confirmed, 6 refuted**, none `blocks-gate`. What survived is in `STATUS.md` → *Carried
forward*, items 21–26. The completeness critic's own finding — that §5's evidence record did not
exist and §1's «acceptance note» appears nowhere in the repository but in §1 itself — is what this
section and `STATUS.md`'s *Phase 2 gate evidence* answer. **§1's acceptance note, in the words §5
asks for: «re-approval hook called; approvals exist from phase 3/6»** — `g4`'s
`ApprovalReopenSource` double is called with the contract and the range from the effective date, and
the live preview returns `reopen_days: []` with `reopen_source: "NoApprovals"`, which is that
sentence as an HTTP response.

**State left behind.** The walk mutated `tajwal_dev`: one segment split (B3 closed at 2026-10-16, B4
opened), one flip confirmed on 2026-09-06 with its `transition_day_override`, `A3` marked a duplicate
of `A1`, one generated `CEM-6X1-AUG` slice, `CNT-2025-204`'s recognition of 2026-05-27 set to
`false`/`not_billed`, and three declaration rows for `2026-09`. Thirteen business `audit_event` rows
carry all of it (2 `pattern_assignment` updates + 2 creates, 1 `roster_pattern` create + 1 update, 1
`client_roster_declaration` import, 1 `holiday` update, 1 `flip_event` create, 4 logins) — every
write through `Repository.writeAudited()`, no second path. `pnpm db:reset && pnpm db:migrate &&
pnpm db:seed` restores the seeded population. **`tajwal_test` was never touched by the walk.**
