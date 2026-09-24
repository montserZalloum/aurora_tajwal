# M3 — Rostering & «المطلوب» · scenario catalog

Baseline **`QA-BASELINE-1`** (`8010a27`). Rules are `M3-R-*` in `RULES.md` (196 rules, sections A–N). Open items are `QA-nn` in `qa/OPEN-QUESTIONS.md`; this module's own candidates are `QA-103`…`QA-112` (raised in `RULES.md` and this file, numbered by `OPEN-QUESTIONS.md` §I).

**Expected results come from the sources named in each scenario's rule rows — never from the running application.** Where reading the code at the baseline predicts a different outcome, the scenario says so under *Predicted at baseline*; that prediction is a hypothesis for the tester, not an expected result. Numbers on the wire are **integer seconds** (`43200`=12h, `21600`=6h); screens render hours — both are stated wherever a screen participates.

## 0. Conventions

- **Levels**: `API` (HTTP through the phase-2 test harness or curl) · `DB` (owner-role SQL) · `UNIT` (`@tajwal/contracts` functions/schemas) · `UI` (browser — this is the first QA module with a live browser walk available, `qa/discovery`'s `browser-walk-mechanics`; manual/Playwright where noted) · `OPS` (seed/perf scripts, clock).
- **Envelope**: every non-2xx response carries exactly `{code, message_ar, message_en, details, trace_id}` (M1-R-O1, cross-module) — stated once here, implied everywhere below.
- **Clock**: `FX-CLOCK` unless a scenario says otherwise. Business "today" is Asia/Amman (`platform/time.ts` `today()`), never SQL `CURRENT_DATE` — a request at 23:30 UTC on day N is day N+1 in Amman.
- **Tenancy**: every by-id rostering route carries a tenancy variant — a session `asStaffOf(LE-2)` (M1's `FX-LE2`) against an LE-1-scoped id → **404**, not 403 (`M3-R-J10`; CONVENTIONS §5, itself marked "a claim, not a fact" tree-wide as of 6 Sep — the tenancy probe is what actually enforces it). Stated once here; repeated only where a scenario's own numbering needs it spelled out.
- **List envelope**: `{rows, total_row_count, totals}` on every list route (`INV-9`); `totals` is `{}` on every rostering list except `GET /roster-variance`, which computes a real footer (`M3-R-F12`, `M3-R-I4`).
- **Numbering**: sections mirror `RULES.md`'s letters A–N. Each letter starts at a round decade; where a letter's own rule count exceeds ten (most of them do — this module has 196 rules against M1's 115), its scenario ids simply run past `x9` and the *next* letter starts at the next free decade rather than colliding. The mapping actually used: A 001–009 · B 010–019 · C 020–034 · D 040–050 · E 060–079 · F 080–095 · G 100–109 · H 110–117 · I 120–127 · J 130–139 · K 140–148 · L 150–164 · M 170 (§M's own rows are regression cross-references to a fuller scenario elsewhere in this file, per `RULES.md`'s own convention for that section — one dedicated scenario, S-170, covers the class `RULES.md` §M itself calls out as needing its own falsifier). §N's seven rows all cross-reference a fuller row in B/E/F and are folded into those scenarios' own `Rules:` lines rather than restated.

## 1. Shared fixtures (`FX-*`)

Built on the seed at `8010a27` unless marked "in-file fixture only" (a test-time factory the real seed loader never runs) or "owner SQL / factory" (no seed row exists; a lane must construct it).

| Id | Content | Built by |
|---|---|---|
| `FX-PHOS` | The seeded Phosphate world at JPMC: shift types `SH-D12` (06:00–18:00, handover **12:00**, strictly inside) and `SH-N12` (18:00–06:00, handover **18:00**, the window's own start — never splits); cycles `fixed_morning` (14d, boundary 7/Sunday, anchor **2026-01-04**, `[SH-D12×7, rest×7]`), `fixed_evening` (same shape on `SH-N12`), `flipping` (28d, `[SH-D12×7, rest×7, SH-N12×7, rest×7]`); eight crews at offsets `A1`=fixed_morning/0, `B1`=fixed_morning/7, `A2`=fixed_evening/0, `B2`=fixed_evening/7, `A3`=flipping/0, `A4`=flipping/14, `B3`=flipping/21, `B4`=flipping/7; the yearly plan `2026-01-01 → 2027-02-07` (403 days, 58 Sundays) plus twelve `A1` monthly slices for 2026 | `pnpm db:seed` (`api/db/seed/p2/{shift-types,cycles,patterns}.ts`) |
| `FX-GOLD` | The T1 oracle: `api/test/fixtures/p2/phosphate-roster-2026.json` (= `Phosphate_Salary_7_2026.xlsx!Roster`, `workbook_sha256 0dd9cbc1…`). Per pattern, `monthly_hours_2026` (Jan→Dec) / `six_hour_day_count` / `total_seconds`: **A1** 168,168,198,192,198,168,168,186,192,204,174,168 / 58 / 8,769,600 · **A2** 168,168,204,192,192,168,168,192,192,204,168,168 / 0 / 8,769,600 · **A3** 168,168,198,192,198,168,168,192,192,204,168,168 / 30 / 8,769,600 · **A4** 168,168,204,192,192,168,168,186,192,204,174,168 / 28 / 8,769,600 · **B1** 204,168,174,168,174,192,204,186,168,168,186,204 / 58 / 8,640,000 · **B2** 204,168,168,168,180,192,204,180,168,168,192,204 / 0 / 8,640,000 · **B3** 204,168,174,168,180,192,204,180,168,168,186,204 / 29 / 8,661,600 · **B4** 204,168,168,168,174,192,204,186,168,168,192,204 / 29 / 8,618,400. Quote numbers **from this fixture**, never from a `b3…spec.ts` restatement of it | `extract_roster.py` (workbook not committed) |
| `FX-CEM-6X1` | Cementra `CEM-6X1` cycle: 6 work (`SH-D8`, 8h, `site_id NULL`) + 1 rest, 7-day length, **`boundary_day: NULL`** (a 6+1 rest segment does not start on a multiple of 7 from the anchor), anchor `2026-01-01`; site-authored pattern `CEM-D8-A` (`date_range` 2026-01-01→2026-12-31, Friday rest) | `pnpm db:seed` (`api/db/seed/p2/cycles.ts:107-115`, `patterns.ts:287`) |
| `FX-GAS` | GAS1 (13×12h=156h May 2026) / GAS2 (12×12h=144h), mirrored — one's work days are the other's rest days, PH 25–30 carried on both. **No GAS-scoped 12h shift type and no GAS cycle exist in the seed** (§A9/§B16) — this fixture is `b5-month-boundary-reassignment.spec.ts`'s own isolated in-file build (`seedCycleFixture`'s `dailyId`), never the real seed | in-file fixture only |
| `FX-GOLDEN-16H` | Golden's S1/S2 16-hour guard rotation (case B9). **No 16h shift type exists anywhere in the seed** — this fixture is `b9-sixteen-hour-shifts.spec.ts`'s own isolated build (`seedCycleFixture`'s `guardId`) | in-file fixture only |
| `FX-JPMC` | The seeded JPMC rest-day-diversity cycles (case B8): `JPMC-K` (no rest, 31d/248h July), `JPMC-M1` (Fri+Sat off, 22d/176h), `JPMC-M2`…`JPMC-M5` (one rest day each, 27d/216h) — **except `JPMC-M3`, which alternates Fri+Sat PAIRS** (10–11 and 24–25 July 2026), still 27d/216h | `pnpm db:seed` (`api/db/seed/p2/cycles.ts:125-178`) |
| `FX-KK` | Cementra Other's `KK` pattern: May 2026 = 31d/248h (zero rest days — Friday is a workday that May); July 2026 = 26d/208h (5 rest Fridays), substantially the same crew. **Not seeded** — the real DB seed's only Cementra site-authored pattern is `CEM-D8-A`; `KK` lives only in `b2-pattern-scoped-by-month.spec.ts`'s own fixture | in-file fixture only |
| `FX-PERSONAL` | The seeded personal patterns (case B4) at JPMC: `KK`/«ناجح» (22×12h = 264h July, works 1–7/12–20/26–31) and `F`/«طاعي» (18×12h + 2×6h = 228h July, six-hour days on the 5th and 19th) — both `person_id`-keyed, hosted on the first two JPMC employees by job number (a REPORTED substitution, since the corpus-named men are not in `EMPLOYEES`). A third, case-bank-only personal pattern «عودة» = 210h exists in test fixtures, not the seed | `pnpm db:seed` (`api/db/seed/p2/patterns.ts:323-397`) for `KK`/`F`; in-file fixture only for «عودة» |
| `FX-CONTRACTS` | Four named contracts for §D scenarios: (a) one seeded contract routed to `A1` (`stableHash(contract.id) % 8`), open-ended from its own hire date; (b) one contract whose segment starts on the 20th of a month; (c) one person with **two concurrent contracts in two departments** — the «عتويل» shape cited as M2's canonical case (not independently verified by this lane, which has not read M2's own rule inventory); (d) one contract closed mid-month (`POST /assignments/{id}/close`) | (a) `pnpm db:seed`; (b)–(d) owner SQL / factory |
| `FX-HOL` | The seeded `HOLIDAYS_2026` (9 entries → 15 day rows): 2026-01-01 رأس السنة الميلادية(1) · 01-16 الإسراء والمعراج(1) · **03-20 عيد الفطر(4, block)** · 05-01 عيد العمال(1) · 05-25 عيد الاستقلال(1) · **05-27 عيد الأضحى(4, block)** · 06-17 رأس السنة الهجرية(1) · 08-26 المولد النبوي(1) · 12-25 عيد الميلاد المجيد(1). **`2026-05-26` has NO row** — the seed's Eid block is 27–30, four days, union with 05-25 = `{25,27,28,29,30}`. Contrast the **T1 corpus truth**: one contiguous **six**-day block `2026-05-25…30` (`FR-FRI-7`'s "48h for the 6-day May Eid", 6×8=48, only a 6-day block can produce it) — the fixture constant `MAY_PH_BLOCK` (`api/test/fixtures/p2/index.ts:89-96`) carries all six dates, disagreeing with the seeded calendar by exactly one day. Whole calendar + every row seeded `unconfirmed: true` | `pnpm db:seed` (`packages/seed-data/src/core.ts:168-178`) for the seeded half; `api/test/fixtures/p2/index.ts:89-96` for `MAY_PH_BLOCK` |
| `FX-RAMADAN` | The seeded Ramadan window(s), half-open `[2026-02-18, 2026-03-20)` (19 March inclusive), ratio **0.7500**: `ramadan-2026-jpmc-a1` (JPMC A1, 12h pattern, payroll ratio 0.75 [12→9h], **billing override ratio 1.0000** — bills the original hours, `bill_original`-style); `ramadan-2026-cem-d8a` (CEM `CEM-D8-A`, 8h pattern, payroll ratio 0.75 [8→6h], no billing override). Both `unconfirmed: false` (12h/8h are the two corpus-confirmed lengths) | `pnpm db:seed` (`api/db/seed/p2/calendar.ts:294-320`) |
| `FX-DECL` | Two declaration worlds, never to be conflated: **(a) the corpus shape** — a Maint-style D/N/OFF file, duty strings `12*2`×24 and `6*1`×15, for one department with 39 employed contracts (T1, `Maint_Salary_5_2026`'s own verification report) — build via `b6-client-roster-translation.spec.ts`'s own synthetic-Cementra-department pattern, not the seed; **(b) the seed's own reality** — Cementra «الإنتاج», period 2026-08, four rows `D`(15,→`CEM-D8-A`) / `N`(8,unmapped) / `OFF`(6,unmapped) / `12*2`(24,→`CEM-D8-A`, written by **raw SQL**, a value the real import endpoint's own validator would 422 on) — sum **53** declared, **0** employed (the department's `pattern_day` rows cover January 2026 only; the declaration is filed for August) | (a) in-file fixture only; (b) `pnpm db:seed` (`api/db/seed/p2/declarations.ts:43-117`) |
| `FX-ACC` | One staff session per role, login `qa.<role>` — mirrors M1's `FX-ACC` exactly (`qa.super`, `qa.pm`, `qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.hr`, `qa.pay`, `qa.audit`, `qa.entry`, plus external `qa.rep`). Rostering-relevant holders (§J's grid, `api/test/authz/matrix.ts:1154-1331`): `qa.pm` holds `rostering.flip.confirm` (with `qa.super`, the only two); `qa.sitemgr`/`qa.sup` hold `assignment.write`/`.close`; `qa.hr` holds `holiday.write` but not `.set_recognition`/`declaration.read`/`variance.read`/`flip.preview`; `qa.entry` holds only `declaration.import` | owner SQL / `seedUser()` |
| `FX-CLOCK` | Fake clock pinned to `2026-09-17T09:00:00+03:00` unless a scenario says otherwise. A flip preview must target a period beginning **on or after the seeded system rule set's `effective_from`** (the seed date) to reach the «تقديري» branch rather than «غير محتسب» (`M3-R-E17`) | harness |

### Coverage checklist — every item visibly covered

| # | Item | Scenario(s) |
|---|---|---|
| 1 | Roster patterns (authored/generated/personal, read-only generated days, personal-pattern-only-assignable, Phosphate code table, `period_seconds` period-relative) | S-020, S-024, S-025, S-027, S-031 |
| 2 | Site/month scoping (B1 M 200/168/208; B2 KK 248/208; `period` mandatory; identity index; bare code refused) | S-021, S-022, S-023 |
| 3 | Employee assignment (open-ended, split, adjacent, overlap+nothing-moved, dept mismatch, close≠delete, two departments, before/after contract, wrong-scope pattern) | S-040, S-041, S-042, S-045, S-047, S-048 |
| 4 | Effective dates/cut-over (forward-only, Amman midnight edge, cut-over shown pre-confirm, 6+1→12+2 mid-month, own-start-date, scope, month boundary, boundary-Sunday transition) | S-060, S-063, S-069, S-073, S-074, S-079, S-044 |
| 5 | D/N/OFF and MHD mappings (unmapped-before-write, `confirm=true`, `12*2`→422 on the validated path, re-import shape, MHD naming, `data_entry` neither imports nor maps) | S-120, S-121, S-122, S-034 |
| 6 | Template vs generated (per-month summary pre-close, `unchanged`, version bump, yearly→slices, `date_range`, crew offsets) | S-012, S-014, S-015 |
| 7 | Edits after generation (409 on generated days, refresh on authored edit, cycle/shift-type edit after patterns exist, retiring a referenced shift type, holiday archive restores) | S-024, S-006, S-011, S-111 |
| 8 | Overlapping assignments (EXCLUDE + API, open blocks every later start, tenancy variant) | S-041 |
| 9 | Missing/invalid patterns (`المطلوب`=0/`source:none`, January-only pattern walked in August, cross-entity pattern, 0-second day, 16h accepted/25h bound, 7+6 misaligned cycle) | S-085, S-015, S-011, S-005 |
| 10 | Cross-month boundaries (A1 Jan→Dec, B1 204/168, year-end 2027-02-07, GAS1→GAS2, Ramadan Feb/Mar, flip on the 1st, `employed_days` from the 20th) | S-083, S-105, S-015, S-046, S-063 |
| 11 | Entry-day rules (`crosses_midnight` credits the entry date, boundary Sunday one row, BR-5 is M4) | S-002, S-013 |
| 12 | Friday/rest days (rest=0 both projections, B8 Fri+Sat pairs, KK May no rest, `roster_hours` as BR-6a input, PH-on-rest stays rest) | S-013, S-017, S-023, S-106 |
| 13 | Public holidays (work→PH keeping seconds, المطلوب drop/roster_hours unchanged, six-day block vs seed, recognition toggle moves neither face, DD-8 default, three conventions) | S-111, S-083, S-114, S-112, S-113, S-117 |
| 14 | Contract/site changes (close mid-month, department amendment, person merge, mobilisation) | S-045, S-042 |
| 15 | Imports (declaration only; BioTime/FILO are M4) | S-120, S-121, S-127 |
| 16 | Permissions (10 roles × verb groups, preview≠confirm, `hr` denied `assignment.write` vs FR-ROS-6, tenancy) | S-130…S-139 |
| 17 | Activation/status lifecycle (retire, cycle edit, `generator_version`, `dedup_of_pattern_id`, holiday archive, special-period overlap, preview expiry, `flip_event` immutable, close≠delete) | S-006, S-011, S-014, S-026, S-111, S-104, S-078, S-071, S-045 |
| 18 | Downstream dependencies (D4/D5/D6/D9/D7) | S-140…S-148 |
| 19 | Historical defects (PD-92/99/71/73/103/124, CF-21/22/26/27/28/29/30, gate's own wrong numbers) | S-002, S-072, S-073, S-013, S-044, S-088, S-015, S-108, S-016, S-077, S-126, S-026, S-142, S-170 |
| 20 | Performance/ops (456-cohort <2s, 403-day <3s, slices <1s, regeneration path, reporter flag, seed idempotency, pre-drain R-7) | S-016, S-095, S-094, S-107, S-115 |

---

## A. Shift types

### M3-S-001 · Creating a shift type derives `crosses_midnight`/`nominal_seconds` from the window — never accepted as free fields
- **Rules**: M3-R-A1
- **Preconditions**: session `qa.pm` (`rostering.shift_type.write`); site JPMC
- **Fixture**: `POST /shift-types {site_id:null, code:'SH-TEST12', name_ar:'اختبار', window_start:'06:00', window_end:'18:00', handover_moment:'12:00'}`
- **Actions**: send; `GET /shift-types/{id}`
- **Expected UI**: R-1's create form shows the live split hint (`boundarySplit()`, shared with the generator, PD-92) before submit
- **Expected calculation**: `nominal_seconds = 43200`; `crosses_midnight = false` (window_end 18:00 > window_start 06:00)
- **Expected API**: `201`; row carries `nominal_seconds:43200, crosses_midnight:false` regardless of what else the client posted
- **Expected DB**: row satisfies `shift_type_nominal_matches_window` and `shift_type_crosses_midnight_agrees` (migration `0200_rostering.sql:L117-125`)
- **Oracle**: none — spec-derived (phase-2 spec §1.1 L7–23)
- **Variants**: (a) `window_start:'18:00', window_end:'06:00'` → `crosses_midnight:true, nominal:43200`; (b) `handover_moment` outside `[window_start, window_end]` unrolled across midnight → 422 (`shift-type.ts:L49-60`)
- **Cross-module**: none

### M3-S-002 · The boundary-day split is proportional inside the window, and the two edges are MIRROR IMAGES — PD-92
- **Rules**: M3-R-A2, M3-R-M1
- **Preconditions**: `FX-PHOS` shift types `SH-D12` (06:00–18:00, handover 12:00 — strictly inside) and `SH-N12` (18:00–06:00, handover 18:00 — the window's own **start**); a third, constructed shift `06:00–18:00` handover `18:00` (the window's own **end**)
- **Fixture**: `boundarySplit({window_start, window_end, handover_moment})` (UNIT) for each of the three, and the equivalent generated boundary day for `SH-D12`/`SH-N12` via `FX-PHOS`'s cycles
- **Actions**: call the function for all three cases; generate `A1`/`A2` across a block boundary and read the boundary day's `pattern_day` row
- **Expected UI**: R-1's `SplitHint` renders "٦ ساعات خارجة + ٦ ساعات داخلة" for the strictly-inside case; a «تحويل كامل» badge for both edge cases
- **Expected calculation**: strictly inside → `{outgoing:21600, incoming:21600, splits:true}`; handover on the window's own **start** → `{outgoing:0, incoming:43200, splits:false}` (the **incoming/arriving** crew takes the whole day); handover on the window's own **end** → `{outgoing:43200, incoming:0, splits:false}` (the **outgoing/leaving** crew keeps it) — NOT the same case as the start-edge despite both being "whole transfers"
- **Expected API**: n/a at unit level; on the generator, the boundary day's `pattern_day.seconds` is unaffected (still the shift's nominal), `boundary_split=true` only for the strictly-inside case
- **Expected DB**: `pattern_day.boundary_split`/`boundary_role` set accordingly
- **Oracle**: `FX-GOLD` — A1/B1 58 six-hour Sundays all year (the strictly-inside mechanic's closure proof); A2/B2 **zero** six-hour days all year (SH-N12's handover sits on its own window start — the mirror-image mechanic's closure proof)
- **Variants**: (a) a **positive control** asserting WHICH crew is credited at each edge, not merely that `outgoing+incoming=nominal` — a collapsed-edges implementation (PD-92's original defect) passes a sum-only check and fails this one; (b) handover at `10:00` on a D12-shaped shift → `4h+8h`, no code path specific to `12:00`
- **Cross-module**: none

### M3-S-003 · A 24-hour window computes `86,400s` through `boundarySplit()` even though the API refuses one at creation
- **Rules**: M3-R-A3
- **Preconditions**: UNIT level, `@tajwal/contracts`
- **Fixture**: `boundarySplit({window_start:'06:00', window_end:'06:00', handover_moment:'12:00'})` called directly, bypassing `createShiftTypeSchema`
- **Actions**: call the function; separately `POST /shift-types` with the identical window
- **Expected UI**: n/a — unit level
- **Expected calculation**: `boundarySplit()` returns `nominal:86400` (not the naive `0` a bare `offsetSeconds` call would report)
- **Expected API**: the `POST` is refused `422 ValidationFailed` — "a shift window of exactly 24 hours is a pattern, not a shift" (`shift-type.ts:L41-48`); the unit function is strictly MORE permissive than the schema that gates it
- **Expected DB**: n/a (refused write)
- **Oracle**: none — spec-derived
- **Variants**: the same 24h window with `handover_moment:null` — still `nominal:86400`, `splits:false` (the NULL branch is checked before the 24h special-case, so state which order the two rules apply in if a scenario probes it)
- **Cross-module**: none

### M3-S-004 · `handover_moment: NULL` never splits — modelled as the incoming side
- **Rules**: M3-R-A4
- **Preconditions**: session `qa.pm`; none of the seven seeded shift types carries a NULL handover (each has one on an edge or strictly inside) — this scenario constructs its own
- **Fixture**: `POST /shift-types {window_start:'09:00', window_end:'17:00', handover_moment:null}` — "an 8-hour office day, no handover concept at all"
- **Actions**: create; generate a cycle using it across what would be a boundary day
- **Expected UI**: R-1's `SplitHint` shows «تحويل كامل» for every day
- **Expected calculation**: `boundarySplit()` → `{outgoing:0, incoming:28800, splits:false}`
- **Expected API**: `201`; row.`handover_moment:null`
- **Expected DB**: no `pattern_day` row generated from this shift ever carries `boundary_split:true`
- **Oracle**: none — spec-derived (phase-2 spec §1.1 L18)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-005 · A shift type's site scope — catalog-wide (`site_id:null`) vs one site, `UNIQUE` per `(legal_entity, site, code)`
- **Rules**: M3-R-A5
- **Preconditions**: session `qa.pm`
- **Fixture**: `SH-D8`-shaped `{site_id:null, code:'SH-D8'}` (catalog-wide) and `SH-D12`-shaped `{site_id:'JPMC', code:'SH-D12'}` (JPMC-scoped) — both already exist in the seed as the live example of the mix
- **Actions**: `POST` a second `site_id:null` row with an already-used catalog-wide code; `POST` a JPMC-scoped row reusing an existing JPMC-scoped code
- **Expected UI**: R-1 lists both scopes together
- **Expected calculation**: n/a
- **Expected API**: both duplicates refused (the partial `UNIQUE` index backs it; record the exact code/status observed since `RULES.md` does not name the translation for this specific violation)
- **Expected DB**: `shift_type_code_live` partial UNIQUE `(legal_entity_id, COALESCE(site_id,''), code) WHERE retired_at IS NULL` (migration `0200:L133-134`)
- **Oracle**: none — spec-derived
- **Variants**: (a) a retired row's code IS reusable (the index is `WHERE retired_at IS NULL`); (b) a shift with a 25-hour window or an out-of-range value — no upper bound beyond `nominal ≤ 86400` (`shift_type_nominal_positive`, `0200:L117`) is stated anywhere else in the sources; a 16-hour day is accepted (`FX-GOLDEN-16H`'s own premise) — record the exact refusal boundary if a falsifier finds one above 86,400s
- **Cross-module**: none

### M3-S-006 · Retiring a shift type sets `retired_at`, never deletes — `INV-10`; a cycle that already references it is unaffected by the retire itself
- **Rules**: M3-R-A6
- **Preconditions**: session `qa.pm`; an existing, unreferenced shift type
- **Fixture**: `POST /shift-types/{id}/retire`
- **Actions**: retire; `GET` the row; attempt a raw `DELETE` at the DB level as the app role; separately, attempt to reference the now-retired shift type in a NEW cycle's `shift_sequence`
- **Expected UI**: R-1's retire action removes it from the active picker; still visible with `include_retired=true`
- **Expected calculation**: n/a
- **Expected API**: `201`; row.`retired_at` set; audited `action=archive` (`shift-type.service.ts:L100`)
- **Expected DB**: row still present; a `DELETE` from the app role raises `insufficient_privilege` (`INV-10`, cross-module M1-R-P1/P3)
- **Oracle**: none — spec-derived
- **Variants**: whether a NEW cycle may still reference a retired shift type is **unstated** in the sources read by this lane — record what is found, do not assume a refusal; retiring an already-retired shift type (idempotent, or 404/409 — record)
- **Cross-module**: none

### M3-S-007 · Predicted at baseline: v1.0's named shift-time anchors do not survive as seed data
- **Rules**: M3-R-A7
- **Preconditions**: seeded DB at `QA-BASELINE-1`
- **Fixture**: none beyond the seed
- **Actions**: `GET /shift-types` across all sites; compare `window_start`/`window_end` against v1.0's claimed anchors (flexible-entry morning 06:00–08:00; evening starts 18:00 or 20:00)
- **Expected UI**: R-1 lists the seeded catalog
- **Expected calculation**: n/a
- **Expected API**: `200`, seven rows: `SH-D8`(07:00–15:00) `SH-D12`(06:00–18:00) `SH-N12`(18:00–06:00) `SH-A8`(15:00–23:00) `SH-N8`(23:00–07:00) `SH-D10`(06:30–16:30) `SH-HK`(05:30–13:30)
- **Expected DB**: same seven rows (`packages/seed-data/src/roster.ts:17-23`)
- **Predicted at baseline**: none of v1.0's claimed exact times appear anywhere in the seeded catalog (P1) — `packages/seed-data/src/roster.ts:17-23` vs `docs/requirements.md:128`
- **Oracle**: none — meeting-derived (first-meeting ROS-001 L51)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-008 · Predicted at baseline: no field represents a "flexible entry window" distinct from the shift's own window
- **Rules**: M3-R-A8
- **Preconditions**: UNIT level
- **Fixture**: `createShiftTypeSchema`'s field list (`shift-type.ts:L25-39`)
- **Actions**: inspect the schema for an entry-flexibility field; inspect R-1's create form
- **Expected UI**: R-1 has no such control
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Predicted at baseline**: exactly `site_id, code, name_ar, name_en, window_start, window_end, handover_moment` — no flexibility field of any kind (P2) — `shift-type.ts:L25-39` vs `docs/requirements.md:128`
- **Oracle**: none — spec-derived; candidate for `OPEN-QUESTIONS.md` if a future module needs true entry flexibility (RULES.md A8's own note)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-009 · Predicted at baseline: GAS's 12h and Golden's 16h shift types are missing from the catalogue — reported, not silently substituted
- **Rules**: M3-R-A9, M3-R-M8
- **Preconditions**: seeded DB
- **Fixture**: `FX-GAS`, `FX-GOLDEN-16H` (in-file test fixtures only)
- **Actions**: `GET /shift-types?site=GAS`; `GET /shift-types` filtered for any 16h `nominal_seconds` at any site
- **Expected UI**: R-1/R-2/R-3/R-4 on the seeded/demo database show neither
- **Expected calculation**: n/a
- **Expected API**: `200`, `rows:[]` for both
- **Expected DB**: n/a — not queried directly; the `rows:[]` above is read off `shift_type`, which the seed's own header confirms carries no GAS-scoped 12h row and no 16h row at any site (`api/db/seed/p2/cycles.ts:17-26`)
- **Predicted at baseline**: no GAS-scoped 12h shift type and no 16h shift type anywhere in the seed (P3) — the loader's own header names both gaps explicitly rather than seeding a plausible-but-wrong substitute (`api/db/seed/p2/cycles.ts:17-26`, CF-18) vs `docs/phases/phase-2-rostering/spec.md:379`
- **Oracle**: none — spec-derived
- **Variants**: contrast the TEST fixture builder (`api/test/fixtures/p2/index.ts:312-322`), which DOES carry a `guardId` (16h) and `dailyId` (12h, no handover) — a scenario built on `FX-GAS`/`FX-GOLDEN-16H` WILL find these; one built on the seed will not — state which world is walked
- **Cross-module**: none

---

## B. Cycles and the generator

### M3-S-010 · A cycle's `shift_sequence` must sum exactly to `cycle_length_days`, and `anchor_date` pins WHICH occurrence a boundary weekday means
- **Rules**: M3-R-B1, M3-R-B2
- **Preconditions**: session `qa.pm`
- **Fixture**: `POST /cycles` mirroring `FX-PHOS`'s `fixed_morning` (`cycle_length_days:14, boundary_day:7, anchor_date:'2026-01-04', shift_sequence:[{shift_type_id:SH-D12,days:7},{shift_type_id:null,days:7}]}`)
- **Actions**: send; resend with a sequence summing to 13
- **Expected UI**: R-2's sequence editor
- **Expected calculation**: n/a
- **Expected API**: 1st → `201`; 2nd → `422` (`cycle_sequence_days(shift_sequence) ≠ cycle_length_days`)
- **Expected DB**: `cycle_definition_sequence_covers_cycle` CHECK (migration `0200:L176-177`)
- **Oracle**: `FX-GOLD` (14-day Phosphate cycles)
- **Variants**: `2026-01-04` sits OUTSIDE the range ever generated (`2026-01-01…03` is the tail of a block that began `2025-12-28`) — a scenario asserting the plan's first few days must derive them from the anchor, never assume day 1 of the plan = day 1 of a block
- **Cross-module**: none

### M3-S-011 · `boundary_day` is validated against `anchor_date` and segment lengths — `cycle_boundaries_aligned()`; `NULL` when no such claim holds (PD-59)
- **Rules**: M3-R-B3, M3-R-B14
- **Preconditions**: session `qa.pm`
- **Fixture**: (a) `FX-PHOS`'s `fixed_morning` (`boundary_day:7`, anchor `2026-01-04`, both Sundays — aligned); (b) `FX-CEM-6X1` (`boundary_day:null`, anchor `2026-01-01`, a Thursday)
- **Actions**: `POST` both; attempt (c) the same 6+1 sequence WITH `boundary_day:7` set; separately, attempt `PUT /cycles/{id}` to change an existing generated cycle's `boundary_day` or a shift type's `handover_moment` after patterns already exist from it
- **Expected UI**: R-2
- **Expected calculation**: n/a
- **Expected API**: (a) `201`; (b) `201`, `boundary_day:null`; (c) `422` — a 6+1's rest segment does not start on a multiple of 7 from the anchor
- **Expected DB**: `cycle_definition_boundary_day` (NULL or 1–7), `cycle_definition_anchor_on_boundary` (`ISODOW(anchor_date)=boundary_day`), `cycle_definition_boundaries_aligned` (migration `0200:L171-179`)
- **Oracle**: `FX-GOLD` (58/58 A1/B1 six-hour Sundays — a schema property, not a data coincidence, per B3); `FX-CEM-6X1` seeded exactly this way (`api/db/seed/p2/cycles.ts:L112`, "6+1 does not start its rest segment on a multiple of 7")
- **Variants**: (a) a cycle whose segments are 7 and 6 days with `boundary_day` set → refused by `cycle_boundaries_aligned()` (coverage item 9); (b) **whether editing a cycle definition (or a shift type's `handover_moment`) after patterns exist changes already-generated patterns is unstated** by any source this lane read (PRD §5.2.1 calls it "a configuration change, not a data migration"; phase-2 spec §2.1 speaks only of per-`generator_version` idempotency) — record the actual behaviour rather than assume regeneration is automatic or blocked
- **Cross-module**: none

### M3-S-012 · There is no `flipping` boolean — a flipping cycle is two work shifts in one doubled-length sequence, read at different crew offsets (PD-60/PD-61)
- **Rules**: M3-R-B4, M3-R-B5
- **Preconditions**: session `qa.pm`; `FX-PHOS`'s `flipping` cycle (28d, `[SH-D12×7, rest×7, SH-N12×7, rest×7]`, anchor `2026-01-04`, boundary 7)
- **Fixture**: `POST /cycles/{flipping}/generate {from,to, period_kind:'yearly_plan', crew_offsets:[0,14,21,7], pattern_codes:['A3','A4','B3','B4']}`
- **Actions**: send; inspect the request/response bodies for a `flipping` field
- **Expected UI**: R-2's "flipping toggle" is a UI affordance that WRITES the doubled sequence — it posts no `flipping` field itself
- **Expected calculation**: crew `A3` at offset 0 starts on the MORNING shift (`SH-D12`) even though the fixture names A3 «مسائي متقلب», evening-flipping — a naming-vs-offset question, not itself falsified here; six-hour day counts per crew: A3=30, A4=28, B3=29, B4=29
- **Expected API**: `201`; generated patterns carry `crew_offset` (0/14/21/7); no `flipping` key anywhere in `createCycleSchema`/`CycleRow`
- **Expected DB**: pattern rows' `crew_offset` persisted; generation idempotent per `(cycle, range, generator_version, crew_offset)`
- **Oracle**: `FX-GOLD` (A3=30, A4=28, B3=29, B4=29 six-hour days)
- **Variants**: the prototype seed-data type `Cycle.flipping: boolean` still exists (`packages/seed-data/src/roster.ts:L32`) — a UI-only artefact, not a schema column; a scenario reading that file alone would wrongly expect a `flipping` field on the real API
- **Cross-module**: none

### M3-S-013 · Generation day-by-day: rest emits 0, a holiday converts `work`→`public_holiday` keeping seconds (rest stays rest, PD-66) — and the block's OUTGOING half is booked on the FIRST DAY OF THE FOLLOWING REST SEGMENT, against a literal reading of the pseudocode (PD-73)
- **Rules**: M3-R-B6, M3-R-B7, M3-R-B8, M3-R-M5
- **Preconditions**: `FX-PHOS` A1 (`fixed_morning`, offset 0); `FX-HOL`
- **Fixture**: `POST /cycles/{fixed_morning}/generate` for 2026, `pattern_codes:['A1']`
- **Actions**: generate; `GET /patterns/{A1}/days`; inspect `2026-01-11` (the day after A1's first 7-day morning block)
- **Expected UI**: R-4's day table
- **Expected calculation**: `2026-01-11` = `21,600s` for A1 — the block's outgoing half, booked on the first rest day of the FOLLOWING segment, not zeroed by a literal "if slot is rest: emit 0, tested before the boundary branch" reading of spec §2.1's own pseudocode
- **Expected API**: `200`; `pattern_day` for `2026-01-11` carries `seconds:21600, boundary_split:true, day_kind:'work'`
- **Expected DB**: rows produced by `generator/boundary.ts`'s `exitDay()`/`entryDay()` (named exactly for this PD-73 shape)
- **Oracle**: `FX-GOLD` (`2026-01-11` = 21,600s for A1); `gate.md`'s own numbers agree
- **Variants**: (a) a holiday on a WORK day converts it to `public_holiday`, seconds unchanged — Cementra's `M`: `21×8=168` with 5 rest Fridays + 5 PH days out of 31 (`FX-HOL`, T1 X7 §3.1); (b) a holiday on a REST day changes nothing at all (PD-66) — assert the day stays `seconds:0, day_kind:'rest'`; (c) the boundary Sunday's own 6+6 is ONE `pattern_day` row, not two (coverage item 11) — BR-5's *attribution* of those seconds into an actual worked shift is M4's, recorded here only as the dependency
- **Cross-module**: D4/D5 (BR-5 attribution)

### M3-S-014 · Generation is idempotent per `(cycle, range, generator_version)`: an unchanged regenerate reports `unchanged:true` with no audit churn; a version bump makes a NEW pattern row, the old one untouched byte-for-byte
- **Rules**: M3-R-B9
- **Preconditions**: `FX-PHOS` A1 already generated once
- **Fixture**: `POST /cycles/{fixed_morning}/generate` — identical body twice, then a third time with `generator_version` bumped
- **Actions**: send all three; compare `pattern_day` rows' `xmin` between call 1 and 2; count `audit_event` rows after call 2; check the pattern id after call 3
- **Expected UI**: R-2's generate dialog shows the `GenerateSummary` preview (per-month المطلوب) **before the dialog closes** — the preview-before-bulk law (CONVENTIONS §4) applied to generation specifically
- **Expected calculation**: n/a
- **Expected API**: call 1 → `201, unchanged:false`; call 2 → `200, unchanged:true`, SAME `roster_pattern_id`; call 3 → `201`, a NEW pattern id, old pattern's `pattern_day` rows untouched
- **Expected DB**: rows COMPARED not replaced between call 1/2 (`xmin` unchanged); zero new `audit_event` rows after call 2
- **Oracle**: `gate.md` §6 item 3 (measured: re-posting the same generate call returns `unchanged:true`, same `roster_pattern_id`; `POST /cycles/{CEM-6X1}/generate` → `777,600s = 216h` in the response body before the dialog closes); `FX-GOLD`
- **Variants**: two crews of the same cycle at different offsets (0 vs 7) give the two DIFFERENT vectors the corpus holds — this is not a single cross-crew idempotency check
- **Cross-module**: none

### M3-S-015 · Yearly plan / monthly slice / `date_range` — `period_kind` joins the pattern's own identity (PD-84), so a yearly A1 and its January slice A1 coexist in the same scope; PD-124's non-Phosphate sites are seeded `date_range`, not January-only slices
- **Rules**: M3-R-B10, M3-R-B11, M3-R-M6
- **Preconditions**: `FX-PHOS` (yearly plan, 403 days) plus its twelve `A1` monthly slices; the six non-Phosphate site-authored `date_range` patterns (`CEM-D8-A` etc.)
- **Fixture**: `POST /patterns/{A1-yearly}/slices {months:['2026-01',…,'2026-12']}`; `GET /patterns?site=JPMC&period=2026-01&…` for A1
- **Actions**: cut the slices; read the January slice; separately, call `rostering_day()` (via `GET /required-hours`) for a non-Phosphate contract in **August 2026**
- **Expected UI**: R-4's «توليد الشرائح» action; R-3's period-scoped list
- **Expected calculation**: January slice A1 = 168h, matching the yearly plan's own January cell for cell
- **Expected API**: `201` on slice creation; a period-scoped list `GET` returns the SLICE row (`period_kind:'monthly_slice'`), not the yearly row; the August walk on a non-Phosphate contract returns a real answer (not NULL) because the site-authored pattern is `date_range` 2026-01-01→2026-12-31 (Shutdown from 2026-08-01), not January-only
- **Expected DB**: `roster_pattern_identity_live` UNIQUE INDEX keyed on `(legal_entity, site, department, code, period_start, period_kind)` — WITHOUT `period_kind` this would raise `23505` on this exact seed step (code-surface C3-H3/PD-84)
- **Oracle**: `FX-GOLD` (twelve monthly totals matching the yearly plan's own months)
- **Variants**: **regression class M6/PD-124** — the EARLIER shape (site-authored patterns as January-only `monthly_slice`) left `rostering_day()` NULL for 208 of 286 contracts in August 2026, the month `CURRENT_PERIOD` names and T-1 opens on; any FUTURE site's seed data should be checked against this shape, not merely the fixed historical instance
- **Cross-module**: T-1, T-13, T-14 (D4)

### M3-S-016 · Perf: first generation of the 403-day plan for 8 crews < 3s; monthly slices for a year < 1s; regeneration is a SEPARATE, larger, superseded budget; the default reporter swallows the numbers
- **Rules**: M3-R-B12, M3-R-M16, M3-R-N2, M3-R-N3, M3-R-N4, M3-R-N7
- **Preconditions**: `FX-PHOS`
- **Fixture**: none beyond the cycle definitions
- **Actions**: `pnpm -C api exec vitest run --config vitest.perf.config.ts --reporter=verbose` (NOT the `pnpm perf -- p2` form `gate.md` §4 originally named — that filter plumbing does not exist); run with no concurrent vitest/DB load on the same database (cross-module M1-R-R3 test-discipline convention)
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: first generation < 3,000ms (measured `59ms`, 3 Sep 2026); monthly slices < 1,000ms (measured `21ms`)
- **Expected DB**: n/a
- **Oracle**: measured server response, 3 Sep 2026 — **superseded as a baseline, existing `QA-74`** (measured before PD-124, when six of eight sites had no real roster in the walked month); re-run owed on the corrected seed
- **Variants**: (a) a bare `pnpm perf` prints "Tests 6 passed" and LOOKS like it measured nothing — a falsifier reporting "no numbers" has found a tooling fact (N4), not a performance regression; (b) the REGENERATION path (R-2's dialog on an EXISTING plan) was measured once at `4,151ms` against the SAME 3,000ms budget (CF-26) — a one-time refresh-queue toll the recompute test ahead of it never pays (`mayHaveDirtiedLiveAssignments`'s own comment) — do not cite the `59ms` figure for a regeneration scenario
- **Cross-module**: none

### M3-S-017 · JPMC's rest-day-diversity cycles (case B8): `K` no rest (248h); `M1` Fri+Sat off (176h); `M2`/`M4`/`M5` one non-Friday rest (216h); `M3` alternates Fri+Sat PAIRS (216h) — `gate.md`'s own text is wrong about `M3`
- **Rules**: M3-R-B13
- **Preconditions**: `FX-JPMC`
- **Fixture**: `POST /cycles/{JPMC-M3}/generate` for July 2026
- **Actions**: generate; `GET /patterns/{M3-july}/days`; list rest dates
- **Expected UI**: R-2/R-4
- **Expected calculation**: `M3` rests `10–11` and `24–25` July 2026 (two Fri+Sat pairs), works three of July's five Fridays, totals `27d/216h` like its siblings despite the different SHAPE of its rest days
- **Expected API**: `200`; `pattern_day` rows show `day_kind:'rest'` on exactly `{10,11,24,25}` July for M3
- **Expected DB**: `JPMC-M3`'s sequence `[work×2, rest×1, work×4]` starting the Sunday anchor (`api/db/seed/p2/cycles.ts:134-178`)
- **Oracle**: VA §2 (T1, "patterns M 26/208, K 31/248, M1 22/176, M2–M5 27/216")
- **Variants**: (a) `K` — no rest at all, `31d/248h`; (b) `M1` — Fri+Sat off, `22d/176h`, nine rest days (5 Fri + 4 Sat); (c) a NEGATIVE assertion that `gate.md` §2's own row ("`M2`…`M5`: one non-Friday rest day") is WRONG for `M3` specifically — assert the CORRECTED reading so nobody re-imports the gate text as truth (ties S-170)
- **Cross-module**: none

### M3-S-018 · Predicted at baseline: Shutdown's cycle runs the real 10h shift; BR-20's "declared 12-hour day" has no column to live in at the roster layer
- **Rules**: M3-R-B15, M3-R-M9
- **Preconditions**: seeded DB; the Shutdown cycle `SHD-7X0`
- **Fixture**: none beyond seed
- **Actions**: `GET /cycles/{SHD-7X0}`; `GET /patterns?site=SHD&period=2026-08` (Shutdown's own `date_range` starts 2026-08-01)
- **Expected UI**: R-2
- **Expected calculation**: n/a
- **Expected API**: `200`; the cycle's `shift_sequence` names `SH-D10` (10h), seven days, no rest
- **Expected DB**: n/a — not queried directly; `GET /cycles/{SHD-7X0}` reads `cycle_definition` and `GET /patterns?site=SHD&period=2026-08` reads `roster_pattern`/`pattern_day`, neither of which carries a column for a declared length separate from the shift actually run
- **Predicted at baseline**: `cycle_definition` has no column for a DECLARED length distinct from the shift actually run; the seeded cycle runs the real 10h shift — the "declared 12h" half of BR-20 (phase 4's `classification_source.standard_day_hours=12`) is unmet at the ROSTER level (P4) — `api/db/seed/p2/cycles.ts:29-35,116-124` vs `docs/requirements.md:332` (existing `QA-67`)
- **Oracle**: none — spec-derived
- **Variants**: the PERF fixture independently builds its OWN 12h `SHD-12` pattern (`perf-shutdown-456.ts:33-48`) — the perf path and the DB-seed path disagree with EACH OTHER on Shutdown's hours, not only with BR-20's declared figure; state which world a Shutdown scenario walks
- **Cross-module**: T-1 (D4/D5 — see S-143)

### M3-S-019 · Predicted at baseline: GAS's mirrored cycles and Golden's 16-hour guards could not be seeded at all, for want of the missing shift types — reported, not faked
- **Rules**: M3-R-B16
- **Preconditions**: seeded DB
- **Fixture**: none beyond seed
- **Actions**: `GET /cycles?site=GAS`; `GET /cycles?site=<Golden's site code>`
- **Expected UI**: R-2 shows no GAS/Golden cycle on the demo database
- **Expected calculation**: n/a
- **Expected API**: `200`, `rows:[]` for both `GET /cycles?site=GAS` and `GET /cycles?site=<Golden's site code>`
- **Expected DB**: n/a — not queried directly; `rows:[]` is read off `cycle_definition`, which the seed's own header confirms carries no GAS or Golden row (`api/db/seed/p2/cycles.ts:17-26`)
- **Predicted at baseline**: `rows:[]` for both; the loader's own header names the gap explicitly (`api/db/seed/p2/cycles.ts:17-26`) rather than seeding a plausible-but-wrong substitute (P3, same finding as S-009 restated at the cycle level)
- **Oracle**: none — spec-derived
- **Variants**: `b5-month-boundary-reassignment.spec.ts`/`b9-sixteen-hour-shifts.spec.ts` build their OWN isolated in-file fixtures (`FX-GAS`, `FX-GOLDEN-16H`) — a scenario run against those WILL find a GAS 4-on/4-off and a Golden 16h guard rotation; state which world
- **Cross-module**: none

---

## C. Patterns — identity and scoping

### M3-S-020 · `BR-14` pattern identity is `(legal_entity, site/department, code, period_start, period_kind)` — a cross-file join on a bare code is invalid
- **Rules**: M3-R-C1
- **Preconditions**: `FX-PHOS`
- **Fixture**: five legal rows sharing the code `M` at different scopes/periods (see S-022)
- **Actions**: `POST` a second `M` at the same site/period (must be refused); `POST` the same `M` at a different `period_start` (must be accepted); `POST` the same `M` at the same site/period but a different department (must be accepted)
- **Expected UI**: R-3's registry
- **Expected calculation**: n/a
- **Expected API**: 2nd-same-scope → `409`/`422` (state the observed code); different-period → `201`; different-department → `201`
- **Expected DB**: `roster_pattern_identity_live` UNIQUE INDEX
- **Oracle**: `FX-GOLD`; X5/X7 (T1, per S-022)
- **Variants**: none beyond those in S-021/S-022
- **Cross-module**: none

### M3-S-021 · `period` is mandatory on `GET /patterns` — a bare-code lookup is refused `422 PatternScopeRequired`
- **Rules**: M3-R-C2
- **Preconditions**: `FX-PHOS`
- **Fixture**: `GET /patterns?site=JPMC&code=A1` (no `period`)
- **Actions**: send; resend with `site` but no `period`; resend with `period` added
- **Expected UI**: R-3's «الفترة» control is the mandatory first field
- **Expected calculation**: n/a
- **Expected API**: bare code → `422 PatternScopeRequired` (`pattern-support.ts:L181`, message «يجب تحديد الفترة (period) عند طلب الأنماط — رمز النمط وحده ليس مفتاحاً (BR-14)»); with site only → same refusal; with `period` → `200`
- **Expected DB**: n/a (read path)
- **Oracle**: none — spec-derived (phase-2 spec §4 L337)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-022 · Case B1 — the code `M` means three different things by site: 200h at GAS, 168h at Cementra/Maint, 208h at Phosphate (a three-way collision, not the two the case bank text names)
- **Rules**: M3-R-C3
- **Preconditions**: seeded DB across GAS/Cementra/Maint/Phosphate
- **Fixture**: `GET /patterns?site=<each>&period=2026-05&code=M` (GAS/Cementra/Maint) and `…period=2026-07&code=M` (Phosphate's own `M`, §C13)
- **Actions**: read each; also `K` at JPMC/Attarat (8h×31=248) vs Golden (12h×27=324)
- **Expected UI**: R-3/`app/test/pages/r03.spec.tsx` reproduces B1's `M=200h/168h` at the UI layer
- **Expected calculation**: GAS `M`=200h; Cementra/Maint `M`=168h; Phosphate `M`=208h; `K`=248h (JPMC/Attarat) vs 324h (Golden)
- **Expected API**: `200` for each, `required.seconds` matching the hours above ×3600
- **Expected DB**: five distinct `roster_pattern` rows, same code `M`, five different `(site, period)` scopes
- **Oracle**: analysis/excel-05-analysis.md (GAS `M`=200h, T1); analysis/excel-07-analysis.md §3.1 L176 (Phosphate `M`=208h, T1)
- **Variants**: the requirements glossary and case-bank text both state only a TWO-way `M` collision (GAS/Cementra-Maint) — the Phosphate workbook's own `M`=208h makes it three-way; record the third value when falsifying B1 (not itself carried by `b1-pattern-scoped-by-site.spec.ts`'s own fixture — new work, not a re-run)
- **Cross-module**: none

### M3-S-023 · Case B2 — the code `KK` means different things by MONTH at the same site: Cementra Other's `KK` = 31d/248h May (zero rest days) vs 26d/208h July (5 rest Fridays), substantially the same crew
- **Rules**: M3-R-C4
- **Preconditions**: `FX-KK` (in-file fixture — not seeded)
- **Fixture**: two `roster_pattern` rows, same `code:'KK'`, same site/department, `period_start` May and July 2026 respectively
- **Actions**: `POST` both; `GET /patterns?period=2026-05&code=KK` and `…2026-07&code=KK`; attempt a third row at May's own `period_start`
- **Expected UI**: R-3
- **Expected calculation**: May — 31 work days, zero rest (Friday is a workday that May), 248h; July — 26 work days, 5 rest Fridays, 208h; المطلوب for one man across both months — `892,800s` May / `748,800s` July, same code, `roster_hours` identical (no PH in either month)
- **Expected API**: `201` ×2; 3rd (same May `period_start`) → refused
- **Expected DB**: `roster_pattern_identity_live` distinguishes the two by `period_start`
- **Oracle**: `05/cementra-other` + `07/…` (T1, KK May 31d/248h; KK July 26d/208h)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-024 · A GENERATED pattern's days are read-only (`409 GeneratedPattern`); an AUTHORED pattern's days may be replaced wholesale — `authored` is a GENERATED (computed) column
- **Rules**: M3-R-C5
- **Preconditions**: `FX-PHOS` A1 (generated, `generated_from_cycle_id` set); `FX-CEM-6X1`'s `CEM-D8-A` (authored, `generated_from_cycle_id:null`)
- **Fixture**: `PUT /patterns/{A1}/days {days:[…]}`; `PUT /patterns/{CEM-D8-A}/days {days:[…]}`
- **Actions**: send both
- **Expected UI**: R-3/R-4 carry a generated/authored badge; no edit affordance on a generated pattern's day table
- **Expected calculation**: n/a
- **Expected API**: generated → `409 GeneratedPattern` (`pattern.service.ts:L272`, in `putDays` at `:268`); authored → `200`, days replaced, every assigned contract's projection refreshed for that month
- **Expected DB**: `authored BOOLEAN GENERATED ALWAYS AS (generated_from_cycle_id IS NULL) STORED`; the paired-nullability CHECK (`0200:L238`)
- **Oracle**: none — spec-derived; this is a genuine coverage gap at the baseline (no gate/case-bank spec exercises `409 GeneratedPattern` directly) — QA owes the first falsifier
- **Variants**: editing an authored pattern's days triggers a projection refresh for EVERY assigned contract × month (coverage item 7) — assert the refresh queue is enqueued (`pattern_day` triggers, `M3-R-F13`), not merely that the row changed
- **Cross-module**: none

### M3-S-025 · `period_seconds` has TWO definitions that legitimately disagree: the LIST endpoint aggregates the QUERIED month; a SINGLE-ROW `GET` aggregates the pattern's WHOLE `period_start…period_end` range
- **Rules**: M3-R-C6
- **Preconditions**: `FX-PHOS` A1 (yearly plan, 403 days)
- **Fixture**: `GET /patterns?site=JPMC&period=2026-01` (list) and `GET /patterns/{A1-yearly-id}` (single row)
- **Actions**: send both; compare `period_seconds`
- **Expected UI**: R-4's month-strip is sourced from the LIST endpoint's per-month totals, never recomputed client-side
- **Expected calculation**: list → A1=168h/B1=204h for January (from the slice or the queried window); single-row → the FULL yearly total (403 days' worth), NOT one month's
- **Expected API**: both `200`; the two numbers legitimately disagree for the SAME yearly pattern — a scenario must state which definition it asserts
- **Expected DB**: list aggregation at `pattern.service.ts:L70-79`; single-row aggregation at `pattern-support.ts:L101-110`
- **Oracle**: `gate.md` §6 item 1 (measured: `GET /patterns?site=JPMC&period=2026-01` reads A1=168h/B1=204h directly, per `pattern.service.ts:52-56`)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-026 · Pattern deduplication proposes cell-identical pairs, `mark-duplicate-of` sets `dedup_of_pattern_id` and merges NOTHING; the finder's cell is narrower than the full `pattern_day` row
- **Rules**: M3-R-C7, M3-R-C8, M3-R-M19
- **Preconditions**: session `qa.pm`; Maint's seeded May 2026 grids
- **Fixture**: `GET /api/patterns/duplicates?site=Maint&period=2026-05`; `POST /patterns/{M}/mark-duplicate-of/{MHD4}`
- **Actions**: list duplicates; mark one pair; attempt to mark a pattern as a duplicate of itself; count `pattern_assignment` before/after
- **Expected UI**: R-3's duplicates drawer, «mark as duplicate of» action
- **Expected calculation**: 21 work/4 rest/6 PH days at 168h المطلوب for the Maint May grid; `M ≡ MHD4` and `MHD1 ≡ MHD12` identical cell-for-cell (the two pairs are different); near-misses differ by at least one cell
- **Expected API**: `200` on the duplicates list, `assignment_count` carried per candidate; `200` on mark (explicit `@HttpCode(200)`); self-reference → `422 ValidationFailed`
- **Expected DB**: `dedup_of_pattern_id` set; `pattern_assignment` count UNCHANGED before/after (gate.md §6 item 4: `A3 ≡ A1` found and marked, 297 before and after); a direct-INSERT self-reference also refused by the CHECK
- **Oracle**: VA §11 (T1, `M ≡ MHD4`, `MHD1 ≡ MHD12` cell-for-cell today)
- **Variants**: the finder's signature is `(date, day_kind, seconds)` — narrower than the full row spec §315 names; `shift_type_id`/`boundary_role` are NOT part of it (CF-29) — a scenario should assert that two patterns differing ONLY in shift attribution or boundary role are STILL reported as duplicates under this narrowed signature (no falsifier currently distinguishes this from a genuine cell-for-cell match)
- **Cross-module**: none

### M3-S-027 · Personal patterns (case B4) carry `person_id` and are assignable only to that person — `KK`/«ناجح» (264h) and `F`/«طاعي» (228h), seeded exactly
- **Rules**: M3-R-C9
- **Preconditions**: `FX-PERSONAL`
- **Fixture**: `GET /patterns?site=JPMC&period=2026-07&person=<ناجح's id>`
- **Actions**: read `KK`/`F`; attempt to assign `KK` to a different person via `PUT /assignments`
- **Expected UI**: R-3, R-5
- **Expected calculation**: `KK`=22×12h=264h; `F`=18×12h+2×12h(6h days on the 5th/19th, i.e. `18×12+2×6`)=228h; `roster_hours`=المطلوب, no PH in July
- **Expected API**: reading both → `200`; assigning `KK` to a crewmate → `409 PersonalPatternMismatch`
- **Expected DB**: `person_id` is the KEY, not a label; a direct-INSERT mismatch also raises `restrict_violation` (the `pattern_assignment_contract_guard` trigger)
- **Oracle**: analysis/excel-07-analysis.md §3.1 L179–180 (T1, `KK`=264h, `F`=228h)
- **Variants**: a third personal pattern «عودة»=210h exists in case-bank fixtures/the requirements glossary («عودة الذنيبات», `BB`-style custom) but is NOT among the seeded three
- **Cross-module**: none

### M3-S-028 · Predicted at baseline: Golden's «Sabreen's personal roster» does not exist — a deviation plus a leave plug, not a pattern; `requirements.md` still states the claim uncorrected
- **Rules**: M3-R-C10
- **Preconditions**: seeded DB, Golden's site
- **Fixture**: `GET /patterns?site=<Golden>&period=2026-05&person=<صابرين's id>`
- **Actions**: send; separately read Golden's `M` pattern's assignee list
- **Expected UI**: R-3
- **Expected calculation**: n/a
- **Expected API**: `person=صابرين` → `rows:[]`; Golden's block is four generic codes (`M`/`K`/`S1`/`S2`), no `person_id` set on any of them; صابرين sits on the shared `M` with nine others
- **Expected DB**: n/a — not queried directly; `roster_pattern.person_id` is NULL on all four of Golden's rows, confirmed only through the API response above
- **Predicted at baseline**: `requirements.md` §10 B4 L484 still states the personal-roster claim; the corrected reading ("an individual TREATMENT is not an individual PATTERN" — her missed `2026-05-02` topped up with 8h annual leave to reach exactly 500) lives only in `DECISIONS.md`'s corpus-findings table — a falsifier working from `requirements.md` alone would look for a pattern that is not there
- **Oracle**: `Golden Salry_5_2026.xlsx!SALARY` rows 4–7, 27 (T1)
- **Variants**: contrast Phosphate, which DOES populate `person_id` on the same endpoint (S-027)
- **Cross-module**: none

### M3-S-029 · `roster_pattern.name_en` — a create without it validates a field with nowhere to land unless the column exists; the column's own history is a class of risk worth probing elsewhere
- **Rules**: M3-R-C11
- **Preconditions**: session `qa.pm`
- **Fixture**: `POST /patterns {…, name_en:'Test Pattern'}`
- **Actions**: send; `GET` the row
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: `201`; `name_en` persisted
- **Expected DB**: `roster_pattern.name_en` (added `0202_flip_preview.sql:L199`)
- **Oracle**: none — spec-derived (PD-85)
- **Variants**: PD-93's own history is that `0202`'s comment claimed `cycle_definition.name_en` existed ONE MIGRATION before it actually did (`0203_cycle_name_en.sql:L18`) — at any commit between the two, a posted `name_en` on a cycle was accepted and silently dropped; not reproducible at THIS baseline (fixed), recorded as a class of risk to probe on other newly-added columns
- **Cross-module**: none

### M3-S-030 · Four phase-2 write routes are reachable from no screen and exercised by no test at any layer — `POST /patterns`, `PUT /patterns/{id}`, `PUT /patterns/{id}/days`, `PUT /holidays/{id}`
- **Rules**: M3-R-C12, M3-R-M13
- **Preconditions**: seeded DB
- **Fixture**: none
- **Actions**: grep `app/src/pages` for each hook's importer; run `wired-routes-exist.spec.ts`
- **Expected UI**: no screen imports `useCreatePattern`, `useUpdatePattern`, `usePutPatternDays`, or `useUpdateHoliday`
- **Expected calculation**: n/a
- **Expected API**: all four routes registered and reachable by direct call (router registration only — `wired-routes-exist.spec.ts` proves registration, not use)
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: `STATUS.md` carried-forward item 23's own route list over-reaches by one — `POST /holidays` (no `{id}`) IS imported by A-8's `useCreateHoliday`; only `PUT /holidays/{id}` is genuinely screenless among the holiday writes. Ten of `app/src/api/rostering.ts`'s 45 hooks have no importing page, four of them mutations (`useShiftType`, `useCycle`, `usePattern`, `useFlip`, `useHoliday`, `useSpecialPeriod` — queries; `useCreatePattern`, `useUpdatePattern`, `usePutPatternDays`, `useUpdateHoliday` — mutations)
- **Cross-module**: none

### M3-S-031 · The Phosphate code table — 13 codes, each with its own المطلوب; `M`/`T`/`MM` are T1-attested but untested at baseline
- **Rules**: M3-R-C13
- **Preconditions**: seeded DB (A1–B4) plus `FX-PERSONAL` (`KK`/`F`)
- **Fixture**: analysis/excel-07-analysis.md §3.1 L164-180 (`Phosphate_Salary_7_2026.xlsx!SALARY` helper rows 4–16)
- **Actions**: `GET /patterns` for each of the 13 codes at Phosphate, period 2026-07
- **Expected UI**: R-3/R-4
- **Expected calculation**: A1–A4=168h; B1–B4=204h; `M` (شهري, 8h×26, Fri off)=208h; `T` (مقطوع, 12h×27)=324h; `MM` (مقطوع 2, 8h×31)=248h; `KK`/«ناجح»=264h; `F`/«طاعي»=228h
- **Expected API**: A1–B4/`KK`/`F` → `200` with the numbers above; `M`/`T`/`MM` → NOT in the seeded catalogue at all (`rows:[]`)
- **Expected DB**: only A1–A4/B1–B4 (yearly plan) and `KK`/`F` (personal) are built at the baseline
- **Oracle**: analysis/excel-07-analysis.md §3.1 L164–180 (T1, via `Phosphate_Salary_7_2026.xlsx!SALARY`)
- **Variants**: `M`/`T`/`MM` are T1-attested but currently untested by any case-bank spec — QA owes the first falsifier if a future module needs them
- **Cross-module**: none

### M3-S-032 · GAS's mirror — `GAS1` (13×12h=156h) and `GAS2` (12×12h=144h) are patterns where one's work days are the other's rest days, PH 25–30 carried on both — in-file fixture only, never the seed
- **Rules**: M3-R-C14
- **Preconditions**: `FX-GAS`
- **Fixture**: `b5-month-boundary-reassignment.spec.ts`'s isolated build for May 2026
- **Actions**: build the two mirrored rosters; assert 25 of 31 days are demanded by EXACTLY one roster; run a negative control (a day both would try to claim)
- **Expected UI**: n/a — the real seed has no GAS cycle to show on R-2/R-3
- **Expected calculation**: `GAS1`=156h, `GAS2`=144h, mirror-complete over 25 of May's 31 days
- **Expected API**: n/a (in-file fixture, not a live route)
- **Expected DB**: n/a
- **Oracle**: `GAS_Salary_5_2026.xlsx` (T1, exact mirror rosters)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-033 · Candidate `QA-106` — Tadamon's `T` pattern is 260h by one client source and 310h by another, for the SAME code; the build resolves it as two DIFFERENT codes rather than adjudicating
- **Rules**: M3-R-C15
- **Preconditions**: none — this scenario is a documentation/design-intent probe, not a live-data walk (no rostering gate/case-bank file seeds a Tadamon `T`/`TT` pattern)
- **Fixture**: analysis/verification-analysis.md §11 L111 ("patterns T 26d/260h, TT 31/310h…"), §17 item 6 L420 ("Tadamon SALARY vs SITE — pattern T = 260 (SALARY) vs 310 (SITE)")
- **Actions**: compare `analysis/verification-analysis.md`'s reading (one code, two disagreeing sources) against phase-5 spec.md L425's reading (`T`260/`TT`310, two REAL codes)
- **Expected UI**: n/a
- **Expected calculation**: n/a — this IS the contradiction; no single expected value exists
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: analysis/verification-analysis.md §11 L111, §17 item 6 L420 (T1)
- **Note**: unresolved, not a code-vs-source prediction — whether the build's two-code resolution matches what the corpus contradiction is actually about is simply unverified by this lane
- **Variants**: downstream — if the corpus's contradiction is genuinely about ONE pattern's hours, `all_or_prorate.threshold_hours`'s divergence warning (S-093) would fire against the wrong baseline for 14 Tadamon employees
- **Cross-module**: D4/D6 (pattern identity feeding the pay model)

### M3-S-034 · MHD1–MHD19 naming — Maint's internal pattern registry, 21 defined/19 used; the seed's own declaration example uses a synthetic Cementra department, not the real MHD set
- **Rules**: M3-R-C16
- **Preconditions**: seeded DB
- **Fixture**: `Maint_Salary_5_2026.xlsx` (T1)
- **Actions**: `GET /patterns?site=Maint&period=2026-05` and count distinct codes matching `MHD\d+`
- **Expected UI**: R-3
- **Expected calculation**: n/a — the real 21-pattern MHD registry is T1-attested but NOT itself seeded or case-bank tested by name
- **Expected API**: the seed's declaration/mapping example (§I) uses a synthetic Cementra department instead
- **Expected DB**: n/a
- **Oracle**: VA §11 L281 (T1, "42 employees, ALL شهري, 21 defined patterns / 19 used")
- **Variants**: `M ≡ MHD4` and `MHD1 ≡ MHD12` are the known duplicate pairs motivating FR-ROS-9 (cross-ref S-026)
- **Cross-module**: none

---

## D. Assignments

### M3-S-040 · An employee's month is the SUM of dated segments; `valid_to:NULL` is the default (open-ended) and blocks every later start
- **Rules**: M3-R-D1, M3-R-D3
- **Preconditions**: `FX-CONTRACTS`(a) — a contract open-ended from hire date
- **Fixture**: `GET /assignments?contract=<id>`
- **Actions**: read; attempt `PUT /assignments` with a later `valid_from` on the same contract
- **Expected UI**: R-5's per-employee calendar strip
- **Expected calculation**: the segment's `valid_to` is `NULL` — «الموظف بعرّف له روستر بيضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1) — unbounded above
- **Expected API**: `200`; the later `PUT` is refused (S-041 covers the exact code)
- **Expected DB**: `daterange(valid_from, valid_to, '[)')` unbounded above (migration `0200`)
- **Oracle**: none — meeting-derived (third meeting §3.1 L135, verbatim quote); CONVENTIONS §3 L59
- **Variants**: the corpus month-boundary measure (2026-06-15/16): A1 resting/B1 working both days; 168h A1 / 192h B1 over June, pricing the half-open boundary at 180/168/192h
- **Cross-module**: none

### M3-S-041 · `PRD-INV-3`: no two segments overlap for one contract — `409 AssignmentOverlap` naming the conflicting segment, and NOTHING moves; the DB EXCLUDE refuses the same shape on a direct insert
- **Rules**: M3-R-D2
- **Preconditions**: `FX-CONTRACTS`(a), a standing open-ended segment
- **Fixture**: `PUT /assignments` with a `valid_from` that lands INSIDE the standing segment's range but is not its own start date
- **Actions**: send; also attempt a raw INSERT of the same shape as the app role; separately probe the tenancy variant (`asStaffOf(LE-2)` against an LE-1 contract id)
- **Expected UI**: R-5 shows the 409's conflicting segment INLINE
- **Expected calculation**: n/a
- **Expected API**: `409 AssignmentOverlap`, `details.conflicting_segment` naming the standing segment in BOTH languages; the raw insert raises `23P01`; the tenancy probe → `404`
- **Expected DB**: `pattern_assignment_no_overlap EXCLUDE USING gist (employment_contract_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&)` (`0200:L375-379`); nothing written on the refused API call
- **Oracle**: `gate.md` §6 item 5 (measured: a straddling `PUT` on an open segment → 409 naming "B4 (#…, 2026-10-16 → ∞)" in both languages, nothing moved)
- **Variants**: (a) accepts `[1st,16th)` + `[16th,∞)` (adjacent, not overlapping); (b) refuses one day earlier than an adjacent boundary; (c) `inv-03.spec.ts`'s own header note ("RED UNTIL P2-T06 … 404") is STALE at baseline — `PUT /assignments` exists and the file's own last describe block exercises it; do not be misled by the header alone
- **Cross-module**: none

### M3-S-042 · A segment's `department_id` must equal the contract's own department (trigger-enforced on every write path); the same person in two departments is TWO contracts, two segments, two independent computations (BR-23)
- **Rules**: M3-R-D4
- **Preconditions**: `FX-CONTRACTS`(c) — the «عتويل» two-concurrent-contracts-two-departments shape
- **Fixture**: `PUT /assignments {employment_contract_id, department_id: <a department NOT the contract's own>, …}`
- **Actions**: send; resend with the contract's own department; attempt a direct-INSERT mismatch; read both of «عتويل»'s concurrent contracts' projections independently
- **Expected UI**: R-5
- **Expected calculation**: two segments, two independent المطلوب/`roster_hours` computations for the same person, one per contract/department
- **Expected API**: mismatch → `422 ValidationFailed` naming `department_id`, writes nothing; own department → `201`
- **Expected DB**: `pattern_assignment_contract_guard` trigger (`0200:L519-522`, fn `pattern_assignment_matches_contract` `L476-517`) refuses the direct insert too — every write path; translation at `assignment-support.ts:withAssignmentWrite` (`23001` → `422`, "one contract, one department, one roster")
- **Oracle**: none — meeting-derived (third meeting §3.1 L136, verbatim quote); req BR-23 L329
- **Variants**: (a) a contract mobilised to another site produces a NEW contract and a NEW segment (M2's territory — assert only that the OLD segment closes and a new one opens under the new contract, not the merge mechanics themselves); (b) person-merge (PD-68, M2-owned) — assert the surviving person's segments follow the merge and the EXCLUDE still holds, without asserting the merge operation's own correctness
- **Cross-module**: M2 (contract/person lifecycle)

### M3-S-043 · `PUT /assignments` with a date INSIDE an existing open-ended segment SPLITS it — returns BOTH rows, one transaction, one `audit_event` per row
- **Rules**: M3-R-D5
- **Preconditions**: `FX-CONTRACTS`(a), standing open-ended segment on pattern B3
- **Fixture**: `PUT /assignments {employment_contract_id, roster_pattern_id:<B4>, valid_from:'2026-10-16', valid_to:null}`
- **Actions**: send; inspect the response and the audit log; separately, force a collision mid-split (e.g. concurrent write) to assert the split is genuinely atomic
- **Expected UI**: R-5's "drag to split" — a click/drag pre-fills the split date
- **Expected calculation**: n/a
- **Expected API**: `200`, `outcome:'split'`, BOTH segments returned — the standing one closed exclusive at the split date, a new open-ended one from that date
- **Expected DB**: ONE transaction, ONE `audit_event` per row (two total); a collision writes NEITHER segment nor audit row
- **Oracle**: `gate.md` §6 item 5 (measured: split at 2026-10-16 → `B3 [2016-08-01…, 2026-10-16)` + `B4 [2026-10-16, ∞)`)
- **Variants**: `app/test/pages/r05.spec.tsx`'s drag-splits-via-`PUT` group covers the UI half
- **Cross-module**: none

### M3-S-044 · `PUT /assignments` on a date EQUAL to the standing segment's own `valid_from` is `409 AssignmentOverlap`, never a split — an untranslated `500` would be the regression (PD-90); the replace-in-place-vs-split question is an OPEN blocker (Q-P2-1), not resolved here
- **Rules**: M3-R-D6, M3-R-M3
- **Preconditions**: `FX-CONTRACTS`(a), standing segment `[2026-08-01, ∞)`
- **Fixture**: `PUT /assignments {…, valid_from:'2026-08-01', …}` (the segment's own first day)
- **Actions**: send
- **Expected UI**: R-5, dragging a boundary onto the segment's own start day, or re-assigning the same day a segment began
- **Expected calculation**: n/a
- **Expected API**: `409 AssignmentOverlap` — never a `500`, never an empty range
- **Expected DB**: the split-that-would-empty-the-range is refused before it reaches `pattern_assignment_valid_range` CHECK (`valid_to IS NULL OR valid_from < valid_to`, `0200:L372`); guarded in `put()` per `assignment.service.ts:L165-178`'s own comment ("NOT IN ANY SPEC OR TEST … recorded … as an open question for the project owner" — two other shapes, replace-in-place and a bare 422, were weighed and set aside in the same comment)
- **Oracle**: none — spec-derived
- **Variants**: **Q-P2-1 remains OPEN** — record BOTH outcomes as candidates, do not assert either as correct: (a) the shipped `409` (current behaviour); (b) the owner's possibly-preferred replace-in-place (edit the standing segment's pattern, one row, losing the fact the first pattern was ever assigned)
- **Cross-module**: none

### M3-S-045 · Closing never deletes — `POST /assignments/{id}/close {valid_to, reason}`; adjacent segments are accepted, not merged
- **Rules**: M3-R-D7
- **Preconditions**: `FX-CONTRACTS`(d) — a contract to be closed mid-month
- **Fixture**: `POST /assignments/{id}/close {valid_to:'2026-06-16', reason:'…'}`
- **Actions**: close; `GET` the row; attempt a raw `DELETE` as the app role; open a NEW segment starting exactly `valid_to`; separately close a segment at a date INSIDE another segment
- **Expected UI**: R-5's close action
- **Expected calculation**: employed_days and both projections restrict to the closed range (cross-ref S-085/S-086)
- **Expected API**: close → `201`, `valid_to` set, row otherwise unchanged; `DELETE` → raises (no grant, `INV-10`); a new segment starting exactly at `valid_to` → accepted (adjacent, not merged); close at a date inside ANOTHER segment → refused by the EXCLUDE on the UPDATE too, and refused through `POST …/close`, moving nothing
- **Expected DB**: no `DELETE` grant on `pattern_assignment`; EXCLUDE also guards UPDATE
- **Oracle**: none — spec-derived
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-046 · Case B5 — GAS1→GAS2's "1 June" boundary is an INFERENCE, not a corpus date; the corpus's own SALARY block carries no dates at all, and one verification doc reads it in the OPPOSITE direction
- **Rules**: M3-R-D8
- **Preconditions**: `FX-GAS`
- **Fixture**: `b5-month-boundary-reassignment.spec.ts`'s two-segment build meeting at `2026-06-01`
- **Actions**: build both segments; assert half-open ranges touch without overlapping; a genuinely overlapping segment still refused; 31 May/1 June resolve to different rosters; June points at its own pattern row; المطلوب/`roster_hours` follow the segment that covered the days
- **Expected UI**: n/a — GAS has no seeded cycle (S-032)
- **Expected calculation**: `144h` is provably a MAY slice (GAS2's own monthly total); the "1 June" date itself is NOT in the corpus
- **Expected API**: recorded through `PUT /assignments` as an OPEN not a split
- **Expected DB**: n/a — in-file fixture
- **Predicted at baseline**: a falsifier expecting a literal "2026-06-01" cell in the corpus will not find one
- **Oracle**: `GAS_Salary_5_2026.xlsx` SALARY rows 91–105 (T1, 15 rows of hard constants, no month/dates/day grid)
- **Variants**: requirements.md L485 states "1 June" as if settled; `DECISIONS.md`'s corpus-findings table row 3 is the correction; `analysis/verification-analysis.md` reads the block in the OPPOSITE direction — record both readings, resolve neither (ties S-170's B5-undated clause)
- **Cross-module**: none

### M3-S-047 · An assignment to a personal pattern (case B4) is refused for anyone other than that person
- **Rules**: M3-R-D9
- **Preconditions**: `FX-PERSONAL`
- **Fixture**: `PUT /assignments {roster_pattern_id:<KK's id>, employment_contract_id:<a crewmate's contract>}`
- **Actions**: send; resend with ناجح's own contract
- **Expected UI**: R-5
- **Expected calculation**: n/a
- **Expected API**: crewmate → `409 PersonalPatternMismatch`; ناجح's own → `201`
- **Expected DB**: same trigger as S-042/S-027
- **Oracle**: phase-2 spec §1.2 L45-49 ("assignable only to him")
- **Variants**: cross-ref S-027 (the read-side of the same case)
- **Cross-module**: none

### M3-S-048 · Unstated in the sources: whether an assignment before a contract's start date or after its end date is refused, and by what mechanism
- **Rules**: M3-R-D10
- **Preconditions**: `FX-CONTRACTS`(a), a contract with a known `effective_from`/`effective_to`
- **Fixture**: `PUT /assignments {valid_from: <a date before the contract's effective_from>}`; a second attempt after `effective_to`
- **Actions**: send both; record the actual observed behaviour (accepted, refused, or silently truncated by المطلوب/`roster_hours`'s own `employed_days` restriction)
- **Expected UI**: R-5
- **Expected calculation**: n/a — this IS the open question
- **Expected API**: unstated — test both directions and report what is FOUND as a fact, not an assumption
- **Expected DB**: n/a
- **Oracle**: none — the sources are silent (phase-2 spec §1.3, §2.2)
- **Variants**: separately, an assignment to a pattern scoped to another site/department — also unstated; record if found
- **Cross-module**: none

### M3-S-049 · The seed's flip-created second segments (~30% of JPMC): the count is NOT hardcoded — a deterministic hash selection, computed 12, documented as "eleven" (PD-102)
- **Rules**: M3-R-D11
- **Preconditions**: seeded DB
- **Fixture**: none — read-only over the seed's own logic
- **Actions**: `SELECT` every `pattern_assignment` row with `flip_event_id IS NOT NULL`; cross-check against `stableHash(job_number) % 10 < 3` over JPMC's 37 contracts (`assignments.ts:200-217`)
- **Expected UI**: R-11 shows these transition days
- **Expected calculation**: every such row starts `2026-06-16` (`FLIP_SEGMENT_START`); `split_at_handover` for patterns working that day (B1/B2/B3/B4), `enforced_rest` for the rest
- **Expected API**: `GET /assignments?…` shows the second segments; `GET /flips` shows the confirming events
- **Expected DB**: a from-source replication computes **12** hash-selected candidates, 0 forced top-ups = **12 flip confirms**; `DECISIONS.md` PD-102 states "the **eleven** flip confirms' in-transaction refreshes" — an 11-vs-12 discrepancy unresolved without an actual `pnpm db:seed` run
- **Oracle**: none — spec-derived; the replication was NOT executed against a real database (read-only baseline) — treat 12 as computed-from-source, "eleven" as the documented number
- **Variants**: every `FLIP_SEGMENT_START` row carries a non-null `flip_event_id`; at least one seeded transition day is a REAL split (both halves non-zero), not merely a whole transfer
- **Cross-module**: none

### M3-S-050 · Candidate `QA-103` (the assignment-write half) — `FR-ROS-6`/v3 item 6 name "project manager / HR / payroll team" as roster-editing authorities; the matrix denies `hr` and `payroll_accountant` on `rostering.assignment.write`
- **Rules**: M3-R-D12
- **Preconditions**: `FX-ACC` (`qa.hr`, `qa.pay`)
- **Fixture**: `PUT /assignments {…}` as `qa.hr`, then as `qa.pay`
- **Actions**: send both
- **Expected UI**: R-5 is not reachable from either session's sidebar (M3-R-J12)
- **Expected calculation**: n/a
- **Expected API**: both → `403 PermissionDenied` naming `rostering.assignment.write`
- **Expected DB**: `matrix.ts:L1228-1232` grants only `super_admin, project_manager, site_manager, site_supervisor`
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Candidates for OPEN-QUESTIONS**: `QA-103` is the SINGLE canonical statement of this contradiction, written fully at **S-137**; this scenario and S-061 (E2) cross-reference it rather than restate it — `docs/requirements.md:137` (FR-ROS-6), `docs/requirements.md:138` (FR-ROS-6a) vs `docs/second-meeting/…v3.md:53` (item 6) and `api/test/authz/matrix.ts:1228-1260`
- **Variants**: none beyond S-137's own
- **Cross-module**: none

---

## E. Flip and transition days

### M3-S-060 · A flip is forward-only from TODAY in Asia/Amman — `platform/time.ts` `today()`, never SQL `CURRENT_DATE`; the Amman midnight edge
- **Rules**: M3-R-E1
- **Preconditions**: `FX-CLOCK` pinned `2026-09-17T09:00:00+03:00`; `FX-ACC` `qa.pm`
- **Fixture**: `POST /flips?preview=true {effective_from:'2026-09-16', …}` (yesterday); a second with `effective_from:'2026-09-17'` (today)
- **Actions**: send both; separately move the clock to `2026-09-16T23:30:00Z` (= `2026-09-17T02:30` Amman, the NEXT day) and preview `effective_from:'2026-09-17'`
- **Expected UI**: R-6's effective-date picker has `min = today`
- **Expected calculation**: n/a
- **Expected API**: yesterday → `409 BackdatedFlip`; today → `201`; the 23:30 UTC probe → accepted, because Amman's "today" is already the 17th
- **Expected DB**: n/a (preview writes only `flip_preview`)
- **Oracle**: none — spec-derived
- **Variants**: `assertForwardOnly(effectiveFrom, asOf?)` lives in `flip/preview.ts`; `asOf` defaults to the clock for every HTTP caller — only `pnpm db:seed` passes an explicit date (PD-101)
- **Cross-module**: none

### M3-S-061 · Flip authority is CONFIGURED, not hard-coded — the matrix's `rostering.flip.confirm` row IS the configuration; `hr`/`payroll_accountant`/every site role are denied
- **Rules**: M3-R-E2
- **Preconditions**: `FX-ACC` (`qa.hr`, `qa.pm`, `qa.sitemgr`)
- **Fixture**: `POST /flips {preview_id, reason}` as `qa.hr`
- **Actions**: send; resend as `qa.sitemgr`; resend as `qa.pm`; then GRANT `rostering.flip.confirm` to `site_manager` in the matrix (owner-role SQL) and repeat `qa.sitemgr`'s confirm; REVOKE it again and repeat once more
- **Expected UI**: R-6's confirm button is visible regardless of permission (server-side is the real boundary, M3-R-J6/H8) but the sidebar hides R-6 entirely for sessions lacking `flip.preview`
- **Expected calculation**: n/a
- **Expected API**: `qa.hr`/`qa.sitemgr` → `403` naming `rostering.flip.confirm`; `qa.pm` → `201`; after the grant, `qa.sitemgr` → `201`; after the revoke, `403` again — one row of the grid decides
- **Expected DB**: `matrix.ts:L1256-1260`; the seed writes `role_permission` from this table
- **Oracle**: `gate.md` §6 item 6 (measured HR → `403` naming `rostering.flip.preview, rostering.flip.confirm`)
- **Candidates for OPEN-QUESTIONS**: cross-refs `QA-103` (S-137) for the flip-confirm half of the same three-party contradiction
- **Variants**: none beyond those stated
- **Cross-module**: none

### M3-S-062 · Every flip is dated and reasoned — an empty confirm reason is `422 ReasonRequired` (the sensitive-action code), NOT `422 ValidationFailed` one layer earlier under the wrong name
- **Rules**: M3-R-E3
- **Preconditions**: `FX-ACC` `qa.pm`; a valid preview id
- **Fixture**: `POST /flips {preview_id, reason:''}`; a second with `reason:'  '` (whitespace only)
- **Actions**: send both
- **Expected UI**: R-6's confirm dialog demands a reason
- **Expected calculation**: n/a
- **Expected API**: both → `422 ReasonRequired`, NOT `ValidationFailed` — `confirmFlipSchema.reason` is a PLAIN `z.string()` (deliberately not `reasonText`, which has its own `.min(3)`), so an empty/whitespace reason reaches the SERVICE layer's own check, not the Zod pipe
- **Expected DB**: nothing written
- **Oracle**: none — spec-derived; PD-44 (M1, referenced), PD-72
- **Variants**: thrown at `flip/confirm.ts:L248-249`, trimmed length ≥ 3
- **Cross-module**: none

### M3-S-063 · Preview → confirm: preview is a STORED `flip_preview` ROW (not an in-process map), 30-minute validity, writes nothing else
- **Rules**: M3-R-E4
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-CLOCK`
- **Fixture**: `POST /flips?preview=true {scope_kind:'contract', scope_ref:<id>, effective_from, new_pattern_id, reason}`
- **Actions**: preview; read the `flip_preview` row directly from a SECOND connection/process; confirm using the `preview_id`
- **Expected UI**: R-6 shows cut-over, the transition-day row, Δالمطلوب/Δ`roster_hours` per month, the pay-impact branch, and the re-open list before confirm is enabled
- **Expected calculation**: n/a
- **Expected API**: preview → `201`, `preview_id` + full report, no domain table written; the SAME preview is readable and confirmable from a different process — it outlives the request
- **Expected DB**: `flip_preview` row persisted (`inputs_hash`, `expires_at` = 30 minutes out); the before/after walk inside `computeFlipPreview()` runs on a SCRATCH connection inside a transaction that is ALWAYS rolled back — "a preview is a computation, not a write"
- **Oracle**: `gate.md` §6 item 6 (measured: `inputs_hash`, `expires_at` both present)
- **Variants**: CONVENTIONS §4's "no bulk change without a preview" law, applied specifically to the flip
- **Cross-module**: none

### M3-S-064 · `409 PreviewStale` (never `gate.md`'s literal "`StalePreview`") when the inputs hash moves between preview and confirm — from EITHER of two independent sources; an unknown or another actor's preview is refused separately
- **Rules**: M3-R-E5
- **Preconditions**: `FX-ACC` `qa.pm`; a taken preview
- **Fixture**: (a) insert a holiday between preview and confirm, then confirm the STALE preview; (b) move the underlying assignment between preview and confirm, then confirm; (c) confirm an unknown `preview_id`; (d) confirm another actor's own preview
- **Actions**: run all four
- **Expected UI**: R-6 surfaces the staleness as a refusal, not a stale success
- **Expected calculation**: n/a
- **Expected API**: (a)/(b) → `409 PreviewStale`, naming BOTH hashes, writing nothing at all — isolate the holiday-insertion case by ALSO confirming a preview taken AFTER the holiday (must succeed, isolating staleness from the holiday itself); (c) → `404`; (d) → refused (a preview is a promise to the actor who took it)
- **Expected DB**: no domain write on any of the four
- **Oracle**: none — spec-derived; PD-82 (the naming correction — `errors.ts:132-134` says `gate.md`'s spelling is the wrong one, already corrected in `gate.md` §2a)
- **Variants**: consumed AND expired previews are BOTH folded into the SAME `PreviewStale` code (`flip/confirm.ts:L258-266`) — a scenario keyed on "expired" specifically must still match `PreviewStale`, not a distinct code
- **Cross-module**: none

### M3-S-065 · Candidate `QA-104` — `split_at_handover` splits ONE nominal day of the OUTGOING shift at that shift's OWN handover moment (PD-69), contradicting the PRD's pseudocode, the spec's identical pseudocode AND prose, and the shipped contract's own TSDoc comment — all three still say "incoming"
- **Rules**: M3-R-E6
- **Preconditions**: `FX-PHOS`; a contract on A1 (morning, handover 12:00) flipping to A2 (evening, handover 18:00)
- **Fixture**: `POST /flips?preview=true {…, new_pattern_id:<A2>, transition_day_rule:'split_at_handover', effective_from:'2026-06-14'}` (a Sunday A1 already works six-hour)
- **Actions**: preview; read `cutover_moment` and the transition day's `outgoing_seconds`/`incoming_seconds`
- **Expected UI**: R-6 shows the cut-over point explicitly before confirm
- **Expected calculation**: only the OUTGOING reading (A1's own handover, `12:00`) produces `cutover_moment:"12:00"`, `outgoing:21600, incoming:21600` — the physically true reading, since the shift IN PROGRESS on the flip day is the one being handed over
- **Expected API**: `201`; `cutover_moment:"12:00"`
- **Expected DB**: `generate_boundary_day` applied to the OUTGOING shift
- **Oracle**: `gate.md` §1 L5, §2 row `g4` L64, §6 item 6 (measured `cutover_moment "12:00"`)
- **Candidates for OPEN-QUESTIONS**: `QA-104` — `docs/PRD.md:1272-1273`; `docs/phases/phase-2-rostering/spec.md:177` (pseudocode) and `:232` (prose, "`cutover_moment := the incoming shift's handover_moment`"); `packages/contracts/src/rostering/flip.ts:124-126` (TSDoc, "The incoming shift's handover for `split_at_handover`") — ALL THREE still say "incoming", uncorrected at baseline, against `docs/phases/DECISIONS.md:150` (PD-69, explicit resolution "in favour of `gate.md`… so that a later phase reading §2.3 does not fix this back") and `gate.md:174`'s measured evidence. A maintainer reading any of the three uncorrected sources would implement or verify the WRONG moment; feeds D6's pay-impact timing once phase 5 reads `cutover_moment` for anything beyond display. Purely a documentation gap on the spec side — recorded so a future reader does not "correct" the code back to the stale text
- **Variants**: none beyond S-067's second half
- **Cross-module**: D6 (pay-impact timing, once phase 5 reads `cutover_moment`)

### M3-S-066 · Candidate `QA-107` — a `split_at_handover` flip effective on a REST day of the outgoing pattern (the ORDINARY case, since `split_at_handover` is the default rule) crashes `500`, leaking an internal pattern id
- **Rules**: M3-R-E6 (extends), M3-R-E10
- **Preconditions**: `FX-ACC` `qa.pm`; a contract on a pattern whose `pattern_day` for the chosen `effective_from` has NO `shift_type_id` (a rest day, or an authored day with no shift attribution)
- **Fixture**: `POST /flips?preview=true {…, transition_day_rule:'split_at_handover' (or omitted, since it is the default), effective_from:<a rest day of the outgoing pattern>}`
- **Actions**: send
- **Expected UI**: R-6 would need a clean refusal message; none currently exists for this branch
- **Expected calculation**: n/a — this IS the defect
- **Expected API**: a `4xx` refusal in the standard envelope (`{code, message_ar, message_en, details, trace_id}`, CONVENTIONS §4 L78) naming a domain code — a flip onto a day the outgoing crew has no shift on is a foreseeable business state, not a bug (contrast `errors.ts`'s own `MissingScopeContext`, reserved for `500` precisely because that one names an actual bug — `packages/contracts/src/errors.ts:34`); every other foreseeable rostering refusal already has a named entry in `DOMAIN_ERROR_CODES`, but none exists for this one at baseline — record whichever code, if any, the running system actually returns; do not assert one (QA-80's rule)
- **Expected DB**: n/a (the throw happens before any write)
- **Predicted at baseline**: `computeTransitionDay()`'s `split_at_handover` branch reads the outgoing pattern's `pattern_day` row on the flip date; finding no `shift_type_id`, it throws a bare `new Error(...)` (`flip/transition.ts:222-229`), caught only by the global filter's FINAL fallback branch (`error-envelope.filter.ts:104-115`) — P11
- **Oracle**: none — spec-derived; phase-2 spec §2.3 is silent on this case entirely
- **Candidates for OPEN-QUESTIONS**: `QA-107` — is a rest-day/authored-day flip target a business error the contracts should name (a NEW `errors.ts` code, since the DEFAULT rule makes this the everyday case for a flip on a day off), or meant to be unreachable in practice — and if so, what stops a caller reaching it?
- **Variants**: reached by BOTH preview and confirm's staleness recompute (`flip/preview.ts:211` is the one caller)
- **Cross-module**: none

### M3-S-067 · `double_shift` = outgoing PATTERN's day + incoming PATTERN's day (each its own `pattern_day`, not two nominal shifts); `enforced_rest` = 0s/rest; BOTH set `cutover_moment: NULL` — the second half of `QA-104`, also uncorrected against spec §2.3's `00:00` claim
- **Rules**: M3-R-E7, M3-R-E8
- **Preconditions**: `FX-PHOS`; a contract flipping under each of the two rules
- **Fixture**: `POST /flips?preview=true {…, transition_day_rule:'double_shift'}`; a second `{…, transition_day_rule:'enforced_rest'}`
- **Actions**: preview both
- **Expected UI**: R-6's transition-day row shows `18h`/`0h` respectively, with no cut-over time displayed
- **Expected calculation**: `double_shift` → outgoing pattern's day (e.g. 12h) + incoming pattern's day (e.g. 6h) = 18h "or as generated" (`gate.md`'s own hedge — whatever the two rosters actually demanded); raises `over_16h` (FR-ATT-9, phase 3) but does NOT block; `enforced_rest` → `0` seconds, `day_kind:rest`
- **Expected API**: both → `cutover_moment: null` — neither shift's handover stands for a day that is either two whole patterns stacked, or no shift at all
- **Expected DB**: `flip/transition.ts:L194` (`double_shift`), `:L213` (`enforced_rest`) — both explicit, not merely unimplemented
- **Oracle**: none — spec-derived; PD-70 (`double_shift`)
- **Candidates for OPEN-QUESTIONS**: `QA-104` (second half) — `docs/phases/phase-2-rostering/spec.md:232` claims `cutover_moment := … 00:00 (enforced_rest, double_shift)`; the shipped code's own header explains why `00:00` is a FABRICATED moment its authors consider WRONG, not merely unimplemented (`transition.ts:56-58`) — the spec text is unfixed
- **Variants**: `double_shift` raises the `>16h` signal on the 18h day and on nothing else, and confirms anyway (non-blocking)
- **Cross-module**: none

### M3-S-068 · An edge handover under `split_at_handover` transfers whole — the same mirror-image edge logic as generation (§A2)
- **Rules**: M3-R-E9
- **Preconditions**: `FX-PHOS`; a contract flipping onto/off A2 (`SH-N12`, handover on its own window start)
- **Fixture**: `POST /flips?preview=true {…, new_pattern_id:<A2>, transition_day_rule:'split_at_handover'}`
- **Actions**: preview
- **Expected UI**: R-6 shows «تحويل كامل» for this transition day, no split
- **Expected calculation**: `outgoing:0, incoming:43200` (or the mirror), `boundary_split:false`
- **Expected API**: `201`
- **Expected DB**: n/a
- **Oracle**: `FX-GOLD` (A2/B2's zero six-hour days all year)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-069 · The DEFAULT transition-day rule comes from the OUTGOING pattern's own cycle (PD-80), not the incoming one; an authored pattern with no cycle falls back to `split_at_handover`
- **Rules**: M3-R-E10
- **Preconditions**: `FX-PHOS`; `FX-CEM-6X1`'s authored `CEM-D8-A`
- **Fixture**: `POST /flips?preview=true` omitting `transition_day_rule`, flipping FROM A1 (whose cycle's default is `split_at_handover`) and separately FROM an authored pattern (no cycle)
- **Actions**: preview both; read `flip_event.transition_day_rule_applied`
- **Expected UI**: R-6 shows which rule was applied
- **Expected calculation**: n/a
- **Expected API**: the first resolves the OUTGOING pattern's cycle's own configured default; the second resolves `'no_cycle_default'` → `split_at_handover`
- **Expected DB**: `cycleDefaultFor` reads `roster_pattern.generated_from_cycle_id` of the OUTGOING pattern specifically (`flip/transition.ts:85-100`)
- **Oracle**: none — spec-derived; PD-80 ("the day being decided is the day the OUTGOING shift is handed over, and its rule is the one the people working it were rostered under")
- **Variants**: an explicit `transition_day_rule` in the request OVERRIDES the cycle default (cross-ref S-070)
- **Cross-module**: none

### M3-S-070 · A per-event rule may override the resolved default; the event records WHICH rule was actually applied — and a MULTI-CONTRACT flip whose touched contracts resolve to DIFFERENT rules reports only the FIRST touched contract's rule/cutover as the headline
- **Rules**: M3-R-E11
- **Preconditions**: `FX-JPMC`; a department-scoped flip touching contracts on DIFFERENT outgoing cycles
- **Fixture**: `POST /flips?preview=true {scope_kind:'department', scope_ref:<dept>, transition_day_rule:<explicit override>}`
- **Actions**: preview; compare the headline `transition_day_rule_applied`/`cutover_moment` against the PER-CONTRACT `transition_days` array
- **Expected UI**: R-6's headline vs the per-contract detail rows
- **Expected calculation**: three-level precedence: ① per-event rule ② a `transition_day` rule through `kernel/rules` ③ the cycle default (`resolveTransitionDayRule`)
- **Expected API**: `201`; the headline field may DISAGREE with individual `transition_days[]` entries when the cohort is mixed
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; `preview.ts` itself admits "a real open question this phase does not have a gate for" (`preview.ts:518-522`)
- **Variants**: no falsifier currently exercises this mixed-cohort disagreement — QA owes the first one
- **Cross-module**: none

### M3-S-071 · `transition_day_override` is written ONLY by the flip — a transaction-local setting plus a `BEFORE INSERT` trigger guard, deliberately NOT `SECURITY DEFINER` (PD-65); no API route writes it — only `GET /transition-days` exists
- **Rules**: M3-R-E12
- **Preconditions**: DB level, app role
- **Fixture**: a raw `INSERT INTO transition_day_override` as the app role WITHOUT the `tajwal.flip_confirm` transaction setting
- **Actions**: attempt the insert; separately confirm a flip normally and inspect the row it writes
- **Expected UI**: R-11 (read-only)
- **Expected calculation**: n/a
- **Expected API**: no `PUT`/`POST` exists for this table at all
- **Expected DB**: the raw insert raises (guarded by `transition_day_override_flip_guard`, `0200:L460-462`, fn `transition_day_override_only_by_flip` `L445-458`); `UNIQUE(employment_contract_id, date)`; `CHECK(outgoing_seconds + incoming_seconds = seconds)`; a normal flip confirm writes exactly one row per confirmed flip with `setFlipConfirmFlag(tx, on)` set ONLY inside `flip/transition.ts`
- **Oracle**: none — spec-derived; `inv-10.spec.ts` (M1) forbids `SECURITY DEFINER` tree-wide
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-072 · `boundary_split` is read off the STORED halves (`outgoing_seconds > 0 AND incoming_seconds > 0`), never the rule's name (PD-99) — the first implementation hard-coded it `false` and silently lost a genuine two-crew day
- **Rules**: M3-R-E13, M3-R-M2
- **Preconditions**: `FX-PHOS`; a confirmed `split_at_handover` flip whose transition day genuinely splits (both halves > 0)
- **Fixture**: `GET /transition-days?contract=<id>`
- **Actions**: read the row; separately assert a transition day whose halves do NOT sum to `seconds` is refused at the schema level (positive control — a hard-coded-`false` implementation would pass THAT check and fail this one)
- **Expected UI**: R-4/R-7/R-11 all render `boundary_split` correctly for a genuine two-crew day
- **Expected calculation**: gets all four transition-rule cases right, including `double_shift` (`43200+21600` → both rosters worked it) and `enforced_rest` (`0+0` → nobody did)
- **Expected API**: `boundary_split:true` exactly when both halves are positive
- **Expected DB**: `transition_day_override_halves_sum` CHECK (`0200:L426-427`) backs the positive control; migration `0207` is where the read itself was corrected
- **Oracle**: none — spec-derived; PD-99 ("found by the positive control… whose own comment names the trap it was written against")
- **Variants**: المطلوب itself was NEVER wrong even under the old hard-coded-`false` bug — it reads `seconds`, not the flag; only the RENDERED explanation (R-4/R-7/R-11) was wrong
- **Cross-module**: none

### M3-S-073 · The G4 numbers — a single-employee mid-month flip (A1→A2, effective Sunday 2026-06-14, `split_at_handover`): June's المطلوب difference is `43,200s` (BOTH halves), not the `21,600s` `gate.md`'s own §2 row states (PD-71)
- **Rules**: M3-R-E14, M3-R-M4
- **Preconditions**: `FX-PHOS`; `g4-single-employee-midmonth-flip.spec.ts`'s own fixture
- **Fixture**: confirm the flip; `GET /required-hours?contract=<id>&period=2026-06`
- **Actions**: confirm; read June's المطلوب with and without the transition-day override applied
- **Expected UI**: R-6/R-7
- **Expected calculation**: `outgoing 21,600s + incoming 21,600s = 43,200s`; a segment-only walk (ignoring the override) gives `583,200s` (162.0h); the CORRECT walk (reading the override first) gives `626,400s` (174.0h) — confirm gives 14 June to the NEW segment (A2), and A2's `pattern_day` for that date is a REST day (A2 has no six-hour days all year), so a segment-only walk loses BOTH halves, not just the outgoing one
- **Expected API**: `200`, `required.seconds:626400`
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (the arithmetic is derived from the fixture, not itself a workbook cell); PD-71 corrects `gate.md`'s own row ("names the OUTGOING half only; the full difference is 43,200s") — cite PD-71 and the test's own 626,400/583,200 seconds, never the literal gate row
- **Variants**: none beyond those stated
- **Cross-module**: none

### M3-S-074 · A second, independently-walked flip example: JPMC A1, `split_at_handover`, effective Sunday 2026-09-06 (a day A1 already works as a six-hour boundary Sunday) — Δالمطلوب `691,200 → 734,400`
- **Rules**: M3-R-E15
- **Preconditions**: `FX-PHOS`; a live server walk (not the case-bank fixture)
- **Fixture**: `POST /flips?preview=true {…, effective_from:'2026-09-06', transition_day_rule:'split_at_handover'}`
- **Actions**: preview against the real seeded server
- **Expected UI**: R-6
- **Expected calculation**: `cutover_moment "12:00"`, transition `outgoing 21,600 + incoming 21,600 = 43,200`, `over_16h:false`, Δالمطلوب `691,200 → 734,400`, Δ`roster_hours` the same
- **Expected API**: `201`
- **Expected DB**: n/a (preview)
- **Oracle**: `gate.md` §6 item 6 (measured server response, 3 Sep 2026 — NOT a workbook cell, no T1 oracle for this specific number)
- **Variants**: this is a manual server walk per `gate.md` §6 — the 2026-06-14 case (S-073) is the case-bank/gate spec's own committed fixture; this one is not reproduced in any committed spec file
- **Cross-module**: none

### M3-S-075 · The flip's re-open hook is an HONEST no-op: `reopen_days:[]`, `reopen_source:"NoApprovals"` — an empty list that SAYS SO, since approvals do not exist until phases 3/6
- **Rules**: M3-R-E16, M3-R-K15
- **Preconditions**: `FX-PHOS`; any confirmed flip
- **Fixture**: `POST /flips?preview=true {…}`
- **Actions**: preview; read `reopen_source`
- **Expected UI**: R-6's re-open list section, empty, labelled
- **Expected calculation**: n/a
- **Expected API**: `reopen_days:[]`, `reopen_source:"NoApprovals"` — never a bare empty array that could be misread as "nothing will re-open"
- **Expected DB**: `createApprovalReopenSource()`'s named no-op; `confirm.ts` calls `approvals.reopen(contractId, effective_from, flipEventId)` per contract in the SAME transaction — the seam is wired for phases 3/6 to fill
- **Predicted at baseline**: `PRD §5.2.2`'s "touched approved days re-enter approval" is a no-op at this baseline (P6)
- **Oracle**: none — spec-derived
- **Variants**: this is ALSO D7's only workflow-facing event from this module (K15's cross-reference)
- **Cross-module**: D7 (approvals — no implementation exists yet)

### M3-S-076 · The pay-impact field is `status: 'indicative' | 'not_computed'`, NEVER a silent zero; «تقديري» requires a period on/after the seed date, contrary to `gate.md`'s own (corrected) text
- **Rules**: M3-R-E17
- **Preconditions**: `FX-CLOCK`; a fresh-seeded database (system rule set `effective_from = today()` = the seed date)
- **Fixture**: `POST /flips?preview=true {…, effective_from: <the SEEDING month>}` (should read `not_computed`); a second with `effective_from` in a period beginning ON OR AFTER the seed date (should read `indicative`)
- **Actions**: preview both
- **Expected UI**: R-6 renders «غير محتسب» for the first (NOT «تقديري», contra `gate.md` §3's own manual-checklist text), «تقديري» for the second — `R06Flip.tsx:308-320`'s fallthrough branches on `not_computed` vs everything else
- **Expected calculation**: `indicative` is produced HONESTLY with a zero delta when before/after resolve the SAME subject (no `rest_proration` template exists yet — not a bug); `not_computed` on no active rule set / `NoRuleResolves` / `AmbiguousRuleResolution`
- **Expected API**: `pay_impact.status` ∈ `{indicative, not_computed}` — the ONLY two-outcome acceptance in the whole test inventory (`g4-single-employee-midmonth-flip.spec.ts:L698-701`)
- **Expected DB**: n/a
- **Predicted at baseline**: `PRD §5.2.2`'s "instant recalculation of pay impact" (L1313) is read by v1.1 as meaning the EXACT figure; at this baseline the flip returns only an `indicative` estimate (where the phase-0 `pay_model.monthly` template applies) or `not_computed` — NEVER an exact recalculation, until phase 5 (P5) — `packages/contracts/src/rostering/flip.ts:94-113` (`FlipPayImpact.status`) vs `docs/PRD.md:1313`
- **Oracle**: `gate.md` §3a item 6 (the WALKED correction — §3's own checklist item states the wrong label, corrected after walking a real server)
- **Variants**: the phase-0 `DryRunEvaluator` supplies an indicative figure only where `pay_model.monthly` applies — no other template exists yet
- **Cross-module**: none

### M3-S-077 · `compensation_allowance_rule_id` is plumbed through FIVE layers — request, preview hash, `flip_preview`, `flip_event`, report, R-6's screen — and is NEVER once given a non-null value anywhere in the tree (CF-27)
- **Rules**: M3-R-E18, M3-R-M17
- **Preconditions**: `FX-ACC` `qa.pm`
- **Fixture**: `POST /flips?preview=true {…, compensation_allowance_rule_id:'<some-rule-id>'}` — a NON-null id, posted directly (bypassing R-6, which hardcodes `null`)
- **Actions**: preview with a non-null id; confirm; `GET /flips/{id}` and read the field back
- **Expected UI**: R-6's `buildPreviewInput()` hardcodes the literal `null` with NO form control for it at all (`R06Flip.tsx:140-150`)
- **Expected calculation**: n/a
- **Expected API**: the round trip SHOULD preserve the posted id through all five layers — assert it does; if a confirm silently drops the column on the way through, nothing currently catches it (that IS the finding CF-27 names)
- **Expected DB**: `flip_event.compensation_allowance_rule_id`
- **Oracle**: none — spec-derived
- **Variants**: `req FR-ROS-6a` mentions the allowance only in passing; `PRD §5.2.2 L1316-1322` describes it fully; phase 5 owns the actual grant mechanics
- **Cross-module**: none

### M3-S-078 · Flip scope is `site | department | contract`; confirm is IDEMPOTENT by key; `flip_preview` rows accumulate with NO pruning despite the stated 30-minute TTL
- **Rules**: M3-R-E19, M3-R-M10, M3-R-N6
- **Preconditions**: `FX-ACC` `qa.pm`; an idempotency key
- **Fixture**: `POST /flips {preview_id, reason}` with `Idempotency-Key: K` twice, identical body
- **Actions**: send twice; count `flip_preview` rows before/after several preview calls over time; check for any pruning job
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: both confirms return the SAME response — the same flip event, one override, two segments (replayed, not re-executed)
- **Expected DB**: `flip_preview` accumulates a fresh `ulid()` on EVERY preview call, including the seed's own — the table is NOT one of the twelve `seed-idempotent` fingerprints, and nothing enforces the 30-minute TTL
- **Oracle**: none — spec-derived
- **Variants**: a re-seed accumulates preview rows rather than reusing them — worth a look when a future phase next touches the flip
- **Cross-module**: none

### M3-S-079 · س6 is still OPEN even after the mechanics were decoded — the customer's own example (6+1 → 12+2 mid-month) asked "where does it stop, where does the new one start", and «لم يجب النموذج»
- **Rules**: M3-R-E20
- **Preconditions**: `FX-ACC` `qa.pm`; a flip from a 6+1-shaped cycle to a 12+2-shaped one, effective mid-month
- **Fixture**: `POST /flips?preview=true {…}` reproducing the customer's own example
- **Actions**: preview; read the cut-over display
- **Expected UI**: R-6 NOW shows the cut-over point explicitly before confirm — a PARTIAL answer; the first week's pattern, the second week's pattern, and the swapped rest day are all shown
- **Expected calculation**: n/a
- **Expected API**: `201`, cut-over shown
- **Expected DB**: n/a
- **Oracle**: none — meeting-derived; third meeting §5.6 L238-246 (T4, verbatim quote, 1 Sep — AFTER the 16 Aug "closure" round)
- **Variants**: this is **existing `QA-33`**, not a new candidate — cross-reference it directly; the system's cut-over display narrows but does not CLOSE the customer's open-ended "any pattern pair" framing
- **Cross-module**: none

---

## F. «المطلوب» and `roster_hours` (the projections)

### M3-S-080 · `PRD-INV-2`: المطلوب is NEVER persisted — three independent mechanisms, not one
- **Rules**: M3-R-F1
- **Preconditions**: `FX-PHOS`
- **Fixture**: a repo-wide grep for `required_hours|matloob|target_hours|mandatory_hours` outside the projection namespace, over `api/src`, `packages` AND `app/src`
- **Actions**: (1) confirm no `PUT`/`POST` exists on `/required-hours` and no service method accepts it as an argument; (2) confirm `refreshProjection(tx, scope)` never opens its own transaction — call it without a transaction handle; (3) run the CI grep
- **Expected UI**: R-7 has no write control (S-157)
- **Expected calculation**: n/a
- **Expected API**: no mutating route exists on `/required-hours` or `/roster-hours` (verified against the REAL Express router, not "the OpenAPI document" — no OpenAPI document exists at baseline, `gate.md` §2's clause corrected in §2a)
- **Expected DB**: `refreshProjection` without a transaction → `500 TransactionRequired`, no handle; an atomic replace; a rollback leaves no rows; a second connection never sees a mixed month
- **Oracle**: none — spec-derived; this is the anti-regression rule for the failure that ended the previous vendor's engagement
- **Variants**: mechanism 2 protects only the CACHED month-grain table `rostering_projection`, not payroll's own correctness — every `money/payroll` reader bypasses this cache entirely via `rostering_day()`/`rosterDay()` (cross-ref S-092); a grep for `refreshRosteringProjection|drainRefreshQueue` under `api/src/money` returns ZERO matches
- **Cross-module**: D4/D5/D6 (the CI grep is repo-wide, reaches every consumer)

### M3-S-081 · The CI grep (mechanism 3) does NOT pin its own target list — `DEFAULT_TARGETS` is unexported and untested; a narrowing regression would be silent (CF-25)
- **Rules**: M3-R-F2, M3-R-M15
- **Preconditions**: UNIT/CI level
- **Fixture**: `inv-02-ci-grep.spec.ts`
- **Actions**: run the file's own positive controls — "still reports the committed bad fixture"; "fails `gate.md`'s own example: `target_hours` on `employment_contract`"; separately, attempt to remove `app/src` from `DEFAULT_TARGETS` and re-run
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: the two positive controls stay red-on-purpose (they ARE the assertion); the file is "GREEN TODAY BY DESIGN with no service code at all" — satisfied by migrations `0200`/`0201` alone
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: `app/src` was added to `DEFAULT_TARGETS` by PD-78 and IS walked today (mechanism 3 is live), but no `.tsx` file is currently scanned at all — deleting the `app/src` entry turns NOTHING red; a falsifier removing it and re-running the suite should find exactly this
- **Cross-module**: none

### M3-S-082 · `RequiredHours`/`RosterHours` are distinct BRANDED types over the same `Hours` — assigning one to the other is a compile error; `lint:money`'s `hours-brand-cast` rule refuses the only workaround outside the two mint functions
- **Rules**: M3-R-F3
- **Preconditions**: UNIT level, `@tajwal/contracts`
- **Fixture**: `hours.ts:L30-60` (`asRequiredHours`, `asRosterHours`, `unbrand`)
- **Actions**: attempt `const x: RequiredHours = someRosterHours` (should fail `tsc`); attempt a type assertion `as RequiredHours` OUTSIDE the two mint functions (should fail `lint:money`); compile the correctly-named walk (positive control)
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: they cross the wire under DIFFERENT keys (`required` vs `roster`) — the endpoint returning one never returns it under the other's name
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; v1.0's defect: one word ("roster hours") for two quantities, "cost 3.2% of a salary per public holiday" (§5.5.3 dependency, D6)
- **Variants**: the mint-file path itself is exempt BY PATH from `lint:money`'s rule (positive control confirming the exemption is scoped correctly)
- **Cross-module**: none

### M3-S-083 · The two projections differ by EXACTLY the sum of PH days' own pattern seconds — measured March 133.5h vs 163.5h (30.0h/3 PH days), May 126.0h vs 198.0h (72.0h/6 PH days, the corpus's six-day Eid block)
- **Rules**: M3-R-F4
- **Preconditions**: `FX-PHOS`, `FX-HOL`
- **Fixture**: `GET /required-hours?contract=<id>&period=2026-07&face=payroll` and `GET /roster-hours?contract=<id>&period=2026-07` — gate.md's own July month (one PH); separately a March 2026 walk (3 PH days) and a May 2026 walk (6 PH days, per the CORPUS six-day block, not the seed's five-day one — state which calendar)
- **Actions**: read both endpoints for each period
- **Expected UI**: R-7 shows both side by side
- **Expected calculation**: July — المطلوب 200h / `roster_hours` 208h (26 pattern days, one PH); March — 133.5h/163.5h (diff 30.0h/3 days); May — 126.0h/198.0h (diff 72.0h/6 days)
- **Expected API**: `200` both; `roster_seconds - required_seconds` = exactly the PH days' own pattern seconds; المطلوب contributes `0` on every PH day
- **Expected DB**: one `rostering_projection` row per `(contract, period, face)` carries BOTH columns
- **Oracle**: `gate.md` §6 "PRD-INV-22, measured rather than asserted" (T5, measured server response, 3 Sep 2026); `inv-22.spec.ts`'s golden numbers (200h/208h, one PH) are a DIFFERENT month/contract from `projection-ph-difference.spec.ts`'s (126h/198h, six PH days) — both real, independently seeded worlds, not restatements of the same figure
- **Variants**: state explicitly which May calendar (seeded five-day block vs corpus six-day block) a falsifier is walking (cross-ref S-114)
- **Cross-module**: none

### M3-S-084 · The walk reads `transition_day_override` FIRST, falling back to the covering segment's `pattern_day` only when no override exists — asserted directly (a test double swapping the order is made to fail), not merely assumed
- **Rules**: M3-R-F5
- **Preconditions**: `FX-PHOS`; a contract with one transition-override date and several ordinary dates in the same period
- **Fixture**: `GET /required-hours?…`, `GET /roster-hours?…`, `GET /transition-days?…` for the same contract/period
- **Actions**: read all three; confirm the override date's numbers come from `transition_day_override`, every other date from the segment's `pattern_day`
- **Expected UI**: R-7's per-day breakdown labels each date with the table its answer came from
- **Expected calculation**: an employed date with NO segment and NO override still returns a real answer (`source:'none'`), not a zero-by-omission
- **Expected API**: `200`; `breakdown[].source ∈ {override, segment, none}`
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; the file's own header explains there is no test double because spec §7 requires one set-oriented SQL pass — the read order is asserted against the REAL walk
- **Variants**: `roster_hours` reads the override first too — both projections or neither; `GET /transition-days` itself returns both rows with their outgoing/incoming halves
- **Cross-module**: none

### M3-S-085 · The core walk: المطلوب excludes PH days, rest days contribute 0, a special-period window scales the day, restricted to `period ∩ [contract.effective_from, effective_to)`; `roster_hours` is the SAME walk but PH days contribute their own pattern seconds and the absence reduction is not applied; `employed_days` restricts both to days the contract was actually live
- **Rules**: M3-R-F6, M3-R-F7
- **Preconditions**: `FX-PHOS` A1, May 2026; `FX-CONTRACTS`(b) — a contract hired on the 20th of a month
- **Fixture**: `GET /required-hours?contract=<hired-20th>&period=<that month>`; `GET /roster-hours?…`; separately a contract with NO segment covering the period at all
- **Actions**: read both endpoints for the mid-month hire; read both for the no-segment contract
- **Expected UI**: R-7
- **Expected calculation**: mid-month hire — both quantities restrict to the ~12 days the contract was actually live, taken from the CONTRACT's own effective range, not a segment that happens to run all month (closes the v1.0 defect where a monthly employee hired on the 20th scored a full month's rest allowance for ten days' work); no-segment contract — المطلوب `0`, `breakdown[].source:'none'`, `employed_days` STILL counted
- **Expected API**: `200` for both
- **Expected DB**: n/a
- **Oracle**: `FX-GOLD`; PRD §5.5.2 v1.1 correction (1)
- **Variants**: a pattern whose `pattern_day` rows do not cover the period at all (a January-only pattern walked in August, pre-PD-124's shape — cross-ref S-015/M6) — assert what `rostering_day()` returns now that the fix is in place
- **Cross-module**: D6 (BR-6a's dependency, §K10)

### M3-S-086 · Candidate `QA-108` — the FR-ROS-4/case-E10 PH-adjacent absence reduction (168→160) cannot be OBSERVED through either projection endpoint at this baseline, and has NO PATH into money even once phase 3 supplies real data — two independent gaps
- **Rules**: M3-R-F8
- **Preconditions**: `FX-PHOS`, a PH-adjacent absence (no real absence data exists at baseline — this scenario documents the structural gap, not a live reduction)
- **Fixture**: `GET /required-hours?…` for a contract absent the day before/after a PH
- **Actions**: read; inspect `absence_source` in the response; grep `api/src` for every `AbsenceSource` implementation
- **Expected UI**: R-7
- **Expected calculation**: n/a
- **Expected API**: `absence_source:"NoAbsences"`, reduction `0` — `NoAbsences` is the ONLY implementation anywhere in `api/src` (`operations/rostering/index.ts:133-139`)
- **Expected DB**: n/a
- **Predicted at baseline**: the `168→160` reduction cannot be observed through EITHER endpoint at baseline regardless of what leave/absence data exists elsewhere (P12, gap 1); separately, `money/payroll` never reads the absence-adjusted `required_seconds` at all — it reads `rostering_day()`, whose migration `0299_rostering_day_grain.sql:29-32` gives that function NO `p_absence_reductions` parameter at all (gap 2, architecturally independent of gap 1)
- **Oracle**: none — spec-derived
- **Candidates for OPEN-QUESTIONS**: `QA-108` — confirm with the project owner that BOTH gaps are understood as phase-3-*and*-phase-5 dependencies, not an accidental omission, before any M3 or M6 scenario expects the reduction to reach a payslip — `api/src/operations/rostering/index.ts:81,133-139`; `api/db/migrations/0299_rostering_day_grain.sql:34-76`; `api/src/money/payroll/run/inputs.ts:571-590`, `leave/pay.calculator.ts:77-104`
- **Variants**: `inv-02-absence-reduction-scope.spec.ts` tests the KEY SHAPE the mechanism will use, not the reduction itself
- **Cross-module**: D6 (see S-148 for the D6-facing half)

### M3-S-087 · Candidate `QA-105` — the absence-reduction seam is keyed by `(contract, period)` only; `RefreshScopeInvalid` guards (vacuously today) a non-zero reduction spanning more than one period; whether the reduction belongs on the BILLING face is unsettled
- **Rules**: M3-R-F9, M3-R-M7
- **Preconditions**: `FX-PHOS`
- **Fixture**: a `RefreshScope` carrying a non-zero absence reduction keyed to a period OUTSIDE the scope; a malformed key; an all-zero map over several periods; several periods with no map at all
- **Actions**: attempt the refresh for each case
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: non-zero + out-of-scope period → refused, nothing written; malformed key → refused, nothing written; all-zero over several periods → LEGAL; several periods with no map → LEGAL (the drain path); a ZERO under a malformed key → still legal (the guard is on non-zero, not on shape)
- **Expected DB**: the KEY is `<employment_contract_id>:<period>`, built and parsed only in `projections/absence-source.ts`
- **Oracle**: none — spec-derived; PD-103 ("A `RefreshScope` carrying a NON-ZERO absence reduction over more than one period is refused")
- **Candidates for OPEN-QUESTIONS**: `QA-105` — the pseudocode subtracts the reduction once, after the per-day loop, with NO `face` branch (implying both faces); `PD-103`'s own text says today's SQL "subtracts it from both", but no source states this is the INTENDED design rather than an artefact of phase 2 never having a real absence source to test against — distinct from `QA-108`: this asks WHICH FACE once the reduction exists; `QA-108` asks whether it can reach money AT ALL — `docs/requirements.md:134`, `docs/phases/phase-2-rostering/spec.md:276` vs `docs/phases/STATUS.md:1776-1791`, `docs/phases/DECISIONS.md:235`
- **Variants**: guarded, not fixed — phase 3 owns the re-key (regression class M7)
- **Cross-module**: D9 (billing variance, once phase 7 reads the billing-face المطلوب for pricing)

### M3-S-088 · Both projections expose a `face` (payroll/billing) dimension — differing only where a special-period window's billing override or the contract's `special_period_billing_face` diverges from the payroll adjustment; `roster_hours` is NOT face-split at all
- **Rules**: M3-R-F10
- **Preconditions**: `FX-RAMADAN` (JPMC A1's billing override, ratio 1.0000 — `bill_original`-shaped)
- **Fixture**: `GET /required-hours?contract=<id>&period=2026-02&face=payroll` and `…&face=billing`; `GET /roster-hours?…` (no `face` parameter exists)
- **Actions**: read both faces of `required-hours`; attempt `face` on `roster-hours` (should be silently ignored/absent from the schema)
- **Expected UI**: R-7's face switch toggles `required-hours` only
- **Expected calculation**: payroll face answers 315h for BOTH clients (never asks what the client agreed to); billing face answers per-contract — 315h accepted / 372h billed original; a row-level billing override beats the contract setting, on the billing face only
- **Expected API**: `200` both faces; `roster-hours` response carries no `face` field at all — BR-6a asks what the pattern demanded of the man, not what any client agreed to
- **Expected DB**: `RequiredHoursResponse.face` vs `RosterHoursResponse` (no face field), `projection.ts:L69` vs `L82-93`
- **Oracle**: `gate.md` §6 item 9 (measured: Feb 154.5h payroll / 168.0h billing on a `bill_original` contract)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-089 · `breakdown` carries ONE entry per employed date with BOTH `required_seconds` and `roster_seconds` on the same row — because a PH day must say "0 to the employee, full seconds to the pattern" at once; `source` is the load-bearing field
- **Rules**: M3-R-F11
- **Preconditions**: `FX-PHOS`, `FX-HOL`
- **Fixture**: `GET /required-hours?contract=<id>&period=2026-07` (gate.md's own PH month)
- **Actions**: read; inspect the PH day's breakdown entry
- **Expected UI**: R-7's «لماذا هذا الرقم» renders this exact structure
- **Expected calculation**: the PH day's entry names both `required_seconds:0` and its full pattern seconds under `roster_seconds`; `breakdown` sums to the top-level number; exactly one entry per EMPLOYED date, no more
- **Expected API**: `200`; `breakdown[].source ∈ {override, segment, none}`
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 8 (measured: an override day's entry reads `{"source":"override","day_kind":"work","boundary_split":true,"required_seconds":43200}`); PD-76
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-090 · The projection endpoints answer in the LIST envelope `{rows, total_row_count, totals}` (`INV-9`) — a caller must unwrap `rows[0]`; two phase-2 specs were initially wrong about this (PD-94)
- **Rules**: M3-R-F12
- **Preconditions**: `FX-PHOS`
- **Fixture**: `GET /required-hours?contract=<id>&period=2026-07`
- **Actions**: read the raw response shape
- **Expected UI**: n/a — R-7 already unwraps correctly
- **Expected calculation**: n/a
- **Expected API**: `{rows:[{…}], total_row_count:1, totals:{}}` — NOT the flat object two initial spec drafts assumed
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; CONVENTIONS §4 L77; PD-94
- **Variants**: `totals:{}` on all three projection reads — only `/roster-variance` computes a real footer (cross-ref S-123)
- **Cross-module**: none

### M3-S-091 · The projection is a materialised cache refreshed via Postgres trigger→queue; the queue carries a CONSUMER dimension (`rostering_refresh_consumer`/`consumption`) so phase 3's `out_of_roster` and phase 4's classification can drain independently without hiding the row from each other (PD-117); the drain hands the FULL cross-product of contracts × periods, not the pair list (CF-21)
- **Rules**: M3-R-F13, M3-R-M11
- **Preconditions**: `FX-PHOS`
- **Fixture**: dirty two contracts × two periods (four distinct pairs); drain the queue
- **Actions**: run `drainRefreshQueue`; count how many `(contract, period)` refresh calls actually happen
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: n/a (internal mechanism)
- **Expected DB**: the drain refreshes the CROSS-PRODUCT (2×2=4 calls), not the 2 dirtied pairs — harmless TODAY only because `absenceReductionSeconds` is always empty at this phase (CF-21, "now merely WASTEFUL rather than wrong"); `rostering_refresh_consumer` seeded with `rostering_projection`, `attendance_out_of_roster`, and (per `0405`) `classification`
- **Oracle**: none — spec-derived; PD-117
- **Variants**: the interactive path (`GET /required-hours`) exercises the refresh INLINE, per-request — no dedicated spec exercises the multi-consumer DRAIN itself at this baseline (that is phase 3/4's own registration, `attendance/grid/out-of-roster-drain.ts`, `classification/roster-refresh-drain.ts`)
- **Cross-module**: D4, D5 (both drain the same queue independently)

### M3-S-092 · `rostering_day(contract_ids, from, to, face)` is `rostering_projection_walk()`'s `breakdown` expanded to day grain — NOT a fourth implementation of the override-first precedence; it is the SAME function every `money/payroll` reader calls
- **Rules**: M3-R-F14
- **Preconditions**: `FX-PHOS`
- **Fixture**: `SELECT * FROM rostering_day(ARRAY[<contract_id>], '2026-07-01', '2026-07-31', 'payroll')`
- **Actions**: run directly; compare row-for-row against `GET /required-hours`'s `breakdown`
- **Expected UI**: n/a — DB/SQL level, consumed by D4's suggested-fill/out-of-roster and D6's every payroll read
- **Expected calculation**: identical per-day facts to the HTTP breakdown, for the months it covers
- **Expected API**: n/a
- **Expected DB**: `rostering_out_of_roster()` and `rostering_suggested_seconds()` are derivations ON TOP of `rostering_day()`, not separate walks
- **Oracle**: none — spec-derived; PD-118
- **Variants**: this IS the mechanism that closes S-080's mechanism-2 restatement — D3's own month-grain cache (`rostering_projection`) is in NEITHER D4's nor D6's read path; both read this day-grain function instead
- **Cross-module**: D4 (S-140), D6 (S-144)

### M3-S-093 · Candidate `QA-109` — `all_or_prorate.threshold_hours`'s dry-run divergence warning `threshold_diverges` is CONFIRMED ABSENT from all code, even after phase 5 landed the very pay-model template the warning is about
- **Rules**: M3-R-F15
- **Preconditions**: none — a repo-wide grep, not a live walk
- **Fixture**: `grep -r "threshold_diverges" .` over the ENTIRE baseline tree
- **Actions**: run the grep; separately confirm `money/payroll/templates/pay-model/all-or-prorate.ts` exists and reads `threshold_hours`
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: no dry-run divergence warning is produced anywhere in the system at this baseline
- **Expected DB**: n/a
- **Predicted at baseline**: exactly three hits, all documentation (`STATUS.md:162`, `phase-2-rostering/tasks.md:27`, `phase-2-rostering/spec.md:323`); ZERO in any `.ts`/`.sql` file (P13) — `STATUS.md`'s own stated blocker ("exist in no rule kind… until phase 5") has been resolved by phase 5 landing, yet the warning was never subsequently added
- **Oracle**: none — spec-derived
- **Candidates for OPEN-QUESTIONS**: `QA-109` — is this warning still wanted, and if so does it belong to `operations/rostering` (which would need to query resolved rule-set parameters, an import direction CONVENTIONS §1 currently forbids) or to `money/payroll` (which already resolves `threshold_hours` at run time and could compare it to `readPattern()`'s `requiredSeconds` without inverting the arrow)? — `docs/phases/phase-2-rostering/spec.md:323`, `tasks.md:27` vs `docs/phases/STATUS.md:162`, `api/src/money/payroll/templates/pay-model/all-or-prorate.ts`
- **Variants**: consumer is Tadamon's `T`/`TT` (S-033) — the divergence warning would fire for 14 employees if it existed
- **Cross-module**: D6

### M3-S-094 · `pnpm db:seed` computes NO projection of its own — it marks the whole refresh queue CONSUMED and relies on the seeded flip confirms' in-transaction refreshes for the only rows that exist after seeding; every READ refreshes first (PD-102)
- **Rules**: M3-R-F16, M3-R-N5
- **Preconditions**: a freshly-seeded database, before any `GET` has been made against it
- **Fixture**: `SELECT count(*) FROM rostering_projection` immediately post-seed; then `GET /required-hours?…` once; re-check the count
- **Actions**: query before and after the first read
- **Expected UI**: R-7 shows the identical numbers whether the cache is cold or warm — opening R-7 is what COMPUTES them
- **Expected calculation**: n/a
- **Expected API**: the count grows only after the first `GET`, not at seed time (beyond whatever the seeded flip confirms wrote)
- **Expected DB**: the FIRST implementation computed a "meaningful" 2026-01…2027-02 slice eagerly and left the rest queued — measured 7,705 pending rows, 0 consumed, before the fix; the current one line of code makes correctness (not merely speed) hold
- **Oracle**: none — spec-derived; PD-102 ("One line of landed code makes this correct rather than merely fast")
- **Variants**: measured `2.0s` fresh / `1.2s` repeat seed, after the fix (perf note, not a budget)
- **Cross-module**: none

### M3-S-095 · Perf: المطلوب recompute after a flip, 456-person cohort, one month, < 2s — measured `673ms`, superseded as a baseline
- **Rules**: M3-R-F17, M3-R-N1
- **Preconditions**: the 456-person Shutdown perf cohort (`perf-shutdown-456.ts` — NOTE its 12h `SHD-12` pattern disagrees with the DB seed's 10h `SH-D10`, S-018)
- **Fixture**: `api/test/perf/matloob-recompute.perf.ts`
- **Actions**: run with `--reporter=verbose`, no concurrent vitest/DB load
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: < 2,000ms (measured `673ms`, 3 Sep 2026)
- **Expected DB**: n/a
- **Oracle**: measured server response, 3 Sep 2026 — SUPERSEDED as a baseline (existing `QA-74`): measured BEFORE PD-124, when `rostering_day()` was NULL for 208 of 286 contracts in the walked month (six of eight sites had no real roster yet) — re-run owed before this number is cited again
- **Variants**: `STATUS.md:162` independently records a PRIOR measured run (`626/56/20ms`) as a historical snapshot the perf file itself does not re-assert
- **Cross-module**: none

---

## G. Special periods

### M3-S-100 · Special treatment is a dated window `[valid_from, valid_to)`, not a calendar month — a month may carry TWO regimes, derived day by day
- **Rules**: M3-R-G1
- **Preconditions**: `FX-RAMADAN` (`[2026-02-18, 2026-03-20)`)
- **Fixture**: `GET /required-hours?contract=<id>&period=2026-03`
- **Actions**: read; inspect the per-day breakdown around the window's boundary
- **Expected UI**: R-8's window editor; R-7's breakdown
- **Expected calculation**: the window covers 19 March inclusive (half-open exclusive end); March's own breakdown shows 17/18 Feb-adjacent and 19/20 March as the four boundary days, the window in force on each covered day and no other
- **Expected API**: `200`
- **Expected DB**: `special_period_adjustment` EXCLUDE, half-open
- **Oracle**: none — meeting-derived (third meeting §3.2 L138-144, verbatim quote, "رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-101 · A window applies to ONE named pattern, or (`roster_pattern_id:null`) to every pattern in a scope — `legal_entity | client | site | department`
- **Rules**: M3-R-G2
- **Preconditions**: `FX-RAMADAN`
- **Fixture**: `POST /special-periods {scope_kind:'site', scope_ref:<JPMC>, roster_pattern_id:<A1>, …}`; a second with `roster_pattern_id:null` over the same scope/days but a DIFFERENT pattern
- **Actions**: send both
- **Expected UI**: R-8's pattern picker (or "all patterns")
- **Expected calculation**: n/a
- **Expected API**: both `201` — the same days on a DIFFERENT pattern are accepted (implying per-pattern scoping)
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: `app/test/pages/r08.spec.tsx`'s register-from-`GET /special-periods` group
- **Cross-module**: none

### M3-S-102 · An adjustment is an explicit-hours value OR a ratio, and may INCREASE as well as decrease; `explicit_hours` must be a WHOLE number of seconds (PD-95); a ratio of exactly ZERO is refused — that is a flip's `enforced_rest`, not a special period
- **Rules**: M3-R-G3, M3-R-G4
- **Preconditions**: session `qa.pm`
- **Fixture**: `POST /special-periods {adjust_kind:'explicit_hours', adjust_value:'6.5001'}`; a second `{adjust_kind:'ratio', adjust_value:'1.2500'}` (an INCREASE, ten-hour days on an 8h pattern); a third `{adjust_kind:'ratio', adjust_value:'0'}`; a fourth `{adjust_kind:'ratio', adjust_value:'0.0000'}`
- **Actions**: send all four
- **Expected UI**: R-8's value/ratio toggle
- **Expected calculation**: `explicit_hours=6` on an 8h pattern → six-hour days; `ratio=1.2500` → ten-hour days
- **Expected API**: `6.5001` → refused — `Hours.fromDecimalHours` throws, enforced by the very function whose contract it protects (closing a gap where the SQL side used to silently round what TypeScript would reject); `1.2500` → `201`; `0` and `0.0000` → BOTH refused ("a ratio of zero is an enforced rest, which is a roster change, not an adjustment") — tested as a STRING, since `adjustValue` never becomes a JS number (`INV-5`)
- **Expected DB**: `adjust_value NUMERIC(10,4)`; the Zod `superRefine` at `special-period.ts:L74-115`
- **Oracle**: none — spec-derived; PD-95 (the `6.5001` case used to parse, store and project as `23,400s` while throwing a `RangeError` the moment any TypeScript caller touched the row — the exact defect PD-95 closes)
- **Variants**: `billing_adjust_kind`/`billing_adjust_value` must be set TOGETHER or NEITHER
- **Cross-module**: none

### M3-S-103 · The ×0.75 ratio is a SUGGESTED Ramadan default R-8 pre-fills, not a rule — freely overwritten, never silently generalised
- **Rules**: M3-R-G5
- **Preconditions**: session `qa.pm`
- **Fixture**: open R-8's create form with no data
- **Actions**: observe the pre-filled value; overwrite it; separately open an EXISTING row for edit
- **Expected UI**: `emptyWindowForm.value = '0.75'` (`R08SpecialMonths.tsx:94-98`) on a NEW window; editing an EXISTING row takes the row's own `adjust_value` instead
- **Expected calculation**: n/a
- **Expected API**: n/a — this is a client-side default only
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (phase-2 spec §1.4 L121, "suggested value for Ramadan, not a rule")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-104 · At most ONE window per day per `(scope, pattern)` is enforced by a `BEFORE INSERT OR UPDATE` TRIGGER — NOT the `EXCLUDE` alone, since an all-patterns row and a per-pattern row have DIFFERENT exclusion keys (PD-83)
- **Rules**: M3-R-G6
- **Preconditions**: session `qa.pm`; an existing per-pattern window
- **Fixture**: `POST /special-periods` — a second window, same scope/pattern, overlapping days; a third, an ALL-PATTERNS window (`roster_pattern_id:null`) over days a per-pattern window already claims
- **Actions**: send both; also `POST` a window beginning on the first EXCLUDED (i.e. non-overlapping) day of another; archive one of two overlapping windows and confirm the second can now be created
- **Expected UI**: R-8
- **Expected calculation**: n/a
- **Expected API**: same scope/pattern overlap → `409 SpecialPeriodOverlap`; a DIFFERENT pattern → `201` (accepted); the all-patterns-vs-per-pattern collision → `409` too (the trigger catches what the EXCLUDE alone would miss); a window on the exclusive boundary day of another → `201`
- **Expected DB**: `special_period_adjustment_one_per_day` trigger (`0202:L123-162`) maps to `409 SpecialPeriodOverlap`; the EXCLUDE alone (`COALESCE(roster_pattern_id,'')`) would let an all-patterns row and a per-pattern row coexist with NO tie-break — the trigger is what actually closes this
- **Oracle**: none — spec-derived; found by the gate spec attempting the violation rather than trusting the migration's own comment (which is itself wrong about what the EXCLUDE catches, code-surface C4-H3)
- **Variants**: archiving one of two overlapping windows is possible only because the trigger SKIPS `archived_at IS NOT NULL` rows
- **Cross-module**: none

### M3-S-105 · Two independent faces (payroll/billing); day-by-day derivation across a month boundary — the seeded Ramadan window gives February 154.5h payroll / March 133.5h payroll, BOTH months 168.0h billing (`bill_original`)
- **Rules**: M3-R-G7, M3-R-G8
- **Preconditions**: `FX-RAMADAN`
- **Fixture**: `GET /required-hours?contract=<JPMC-A1-id>&period=2026-02&face=payroll` and `…&face=billing`; same for `2026-03`
- **Actions**: read all four combinations
- **Expected UI**: R-7's face switch; R-8's two-face window editor
- **Expected calculation**: Feb payroll 154.5h (5 days inside the window: 12h→9h, boundary Sundays 6h→4.5h); March payroll 133.5h (13 days inside); BOTH months' billing face 168.0h in full (this contract's `billing_adjust_value` is ratio `1.0000`) — only special-period days move between faces
- **Expected API**: `200` all four
- **Expected DB**: billing face resolution order: the window's own `billing_*` override (if both fields set) → else `commercial_contract.special_period_billing_face` (`bill_original` ⇒ no adjustment) → else the window's own payroll pair; «لا دخل لي، أنا أحاسبكم على العشر ساعات»
- **Oracle**: `gate.md` §6 item 9 (measured); `special-period-window.spec.ts`'s own numbers (303h Feb/315h March on a DIFFERENT pattern/ratio/contract) illustrate the same property, not a restatement of the gate's figures — state which world a falsifier reads
- **Variants**: a row-level billing override beats the contract setting, on the billing face ONLY
- **Cross-module**: none

### M3-S-106 · Reduced special-period hours still count as a FULL day for payroll purposes (`FR-ROS-5a`/`BR-17`) — a D6 rule read against `pattern_day` through the projection; recorded here as the roster-side input only
- **Rules**: M3-R-G9
- **Preconditions**: `FX-RAMADAN`
- **Fixture**: none beyond the window
- **Actions**: state the dependency; no independent M3-level assertion
- **Expected UI**: n/a — D6's own screens
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (req BR-17)
- **Variants**: this is a DEPENDENCY row, not falsified by this module — D6 must assert the "credited as if worked in full" behaviour itself
- **Cross-module**: D6

### M3-S-107 · س7 residue — only 12h→9h and 8h→6h are corpus-confirmed; every OTHER pattern length's window is seeded `unconfirmed`
- **Rules**: M3-R-G10
- **Preconditions**: seeded DB (all five special periods, `FX-RAMADAN` plus `sm01`/`sm02`/`sm03`)
- **Fixture**: `GET /special-periods`
- **Actions**: read all five; check `unconfirmed` per row
- **Expected UI**: R-8's `unconfirmed` warning
- **Expected calculation**: `unconfirmed` is computed MECHANICALLY — `true` iff the target pattern's max work-day length is neither 12h nor 8h (`calendar.ts:242-252`), a RULE, not a per-row hand flag
- **Expected API**: `ramadan-2026-jpmc-a1` (12h) and `ramadan-2026-cem-d8a` (8h) → `unconfirmed:false`; `sm01-jpmc-a2` (12h) → `false`; `sm02-cem-d8a` (8h) → `false`; `sm03-shd-d10a` (10h, Shutdown) → `unconfirmed:true`
- **Expected DB**: `seed-idempotent.spec.ts`'s own assertion of the split, per length
- **Oracle**: none — meeting-derived (third meeting §3.2 L144, "والبقية بلا جواب") — existing `QA-53`, not a new candidate
- **Variants**: seed idempotency for rostering tables (coverage item 20) — re-run `pnpm db:seed` and assert the five special-period rows and their `unconfirmed` flags are unchanged
- **Cross-module**: none

### M3-S-108 · `special-period.ts`'s five exports have NO callers anywhere in the tree — the orphaned TypeScript "twin" was re-verified branch-for-branch against the LIVE SQL, but nothing would catch a future drift (CF-22)
- **Rules**: M3-R-G11, M3-R-M12
- **Preconditions**: UNIT level
- **Fixture**: `windowCovers`, `windowInForce`, `applySpecialPeriod` (`special-period.ts`)
- **Actions**: grep the specifier `'…special-period.js'` over all of `api/`; separately, write a unit-level scenario comparing `special-period.ts`'s branches to `0297_absence_reduction_per_period.sql`'s SQL walk, branch for branch, on every case (Ramadan ratio, explicit-hours substitution, billing override, `bill_original`)
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: a P2-T07 task-log line claiming "T09's walk imports the face precedence rather than copying it" is NOT true — the orchestrator re-read and confirmed the SQL agrees branch-for-branch with the orphan TODAY, but the file's OWN header still claims "P2-T09's projection walk imports it directly" — a stale self-description; either delete the orphan or give it the unit test that makes it a real source of truth
- **Cross-module**: none

### M3-S-109 · The gap between the two faces posts as its own line in the profitability report — phase 7 work; this module's obligation ends at exposing both faces computable via `?face=`
- **Rules**: M3-R-G12
- **Preconditions**: none
- **Fixture**: none
- **Actions**: state the dependency
- **Expected UI**: n/a — phase 7's own report, B-4
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: DEPENDENCY row, not falsified by this module
- **Cross-module**: D9 (B-4, B-5)

---

## H. Holidays (roster-facing half)

### M3-S-110 · A holiday is DATA not a rule (`BR-22`) — one row per calendar per legal entity per year, one row per DAY, `block_id`/`length_days`/`day_index` group a multi-day run
- **Rules**: M3-R-H1
- **Preconditions**: `FX-HOL`
- **Fixture**: `GET /holidays?year=2026`
- **Actions**: read; inspect the Eid block's four rows
- **Expected UI**: A-8's «اليوم ٢ من ٤» rendering; `app/test/pages/a08.spec.tsx`'s "a block is six ROWS not one row with a length" group
- **Expected calculation**: the Eid block is FOUR rows (per the seed) sharing one `block_id`, each `length_days:4`, `day_index` 1–4
- **Expected API**: `200`
- **Expected DB**: `UNIQUE(legal_entity_id, year)` on the calendar; `UNIQUE(calendar_id, date)` stops two blocks overlapping
- **Oracle**: none — spec-derived (req BR-22)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-111 · Holiday editing mechanics: a holiday converts a `work` day to `public_holiday` KEEPING its seconds; a `rest` day stays `rest`; add/archive regenerates `day_kind` ONLY (never seconds); archive never deletes (`INV-10`)
- **Rules**: M3-R-H2, M3-R-H3
- **Preconditions**: `FX-PHOS` A1, a period with 208h `roster_hours` and no PH yet
- **Fixture**: `POST /holidays {calendar_id, date:<a WORK day of A1>, …}`
- **Actions**: add the holiday; read the period's المطلوب/`roster_hours`; `POST /holidays/{id}/archive`; re-read; attempt to add a holiday on a REST day of A1
- **Expected UI**: A-8's archive-never-delete control
- **Expected calculation**: starts at المطلوب=`roster_hours`=208h; after adding — المطلوب drops by that day's seconds, `roster_hours` UNCHANGED (PH-inclusive by definition); after archiving — BOTH numbers restored; the REST-day holiday changes NOTHING at all (PD-66)
- **Expected API**: `201` on create/archive; the projection refreshes itself — nobody calls the refresh by hand
- **Expected DB**: exactly ONE `pattern_day` row changes in the whole database, in `day_kind` ONLY; the row is still present after archive (`archived_at` set, not deleted)
- **Oracle**: `gate.md` §2 row `holiday-change-regenerates-day-kind`; X7 §3.1 L176 (T1, Cementra `M`=21×8=168 with 5 rest Fridays + 5 PH days out of 31)
- **Variants**: `HolidayService.archive()`/`POST /holidays/{id}/archive` exist specifically so a mis-entered holiday can stop converting days without the calendar losing the fact someone once thought it was one (PD-86)
- **Cross-module**: none

### M3-S-112 · A holiday exists on TWO levels: the internal payroll effect is BINDING on every live pattern regardless of client; per-client billing recognition changes NEITHER projection face — `gate.md`'s own manual checklist claimed the billing face moves; it does not
- **Rules**: M3-R-H4
- **Preconditions**: seeded DB; `CNT-2025-204` (a JPMC commercial contract), `2026-05-27`
- **Fixture**: `PUT /holidays/{id}/recognition {recognitions:[{commercial_contract_id:'CNT-2025-204', recognised:false, billing_treatment:'not_billed'}]}`
- **Actions**: toggle recognition; read the affected contract's May 2026 المطلوب/`roster_hours` on BOTH faces, before and after
- **Expected UI**: A-8's recognition matrix (checkbox + `billing_treatment` select per contract × holiday cell)
- **Expected calculation**: n/a
- **Expected API**: `200` on the toggle; BOTH projection faces read `126.0h` before AND after, with the SAME `inputs_hash` each time
- **Expected DB**: `client_holiday_recognition` is joined NOWHERE in the walk (`holiday.service.ts:L24-33`'s own header says so; confirmed across all three SQL walk versions 0204/0207/0297)
- **Oracle**: `gate.md` §3a item 10 (the WALKED correction of §3's own wrong manual-checklist claim)
- **Variants**: the observable the item SHOULD have asked for is the recognition row and A-8's matrix, not a number on R-7 — Golden (CL-03) is absent from every `recognisedBy` and additionally carries explicit `recognised:false` rows on both Eid blocks
- **Cross-module**: D9 (phase 7 prices `billing_treatment`)

### M3-S-113 · A missing recognition row for `(contract, holiday)` resolves to the DD-8 default WITH a warning — never a silent assumption
- **Rules**: M3-R-H5
- **Preconditions**: seeded DB; a commercial contract with no recognition row for a given holiday
- **Fixture**: `GET /holidays?year=2026`
- **Actions**: read; inspect `warnings[]`
- **Expected UI**: A-8's «فجوات اعتراف غير محسومة» KPI, driven by the SAME `warnings[]`
- **Expected calculation**: n/a
- **Expected API**: `200`; the DD-8 default is reported BY NAME (`HolidayRecognitionMissing`, one per `(holiday, commercial_contract)` with no row); silence is NOT a gap in the warning list — the default is resolved WITHOUT being written
- **Expected DB**: no row is inserted merely by resolving the default
- **Oracle**: none — spec-derived (PRD DD-8, referenced)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-114 · The corpus's actual May PH block is ONE contiguous SIX-day run (2026-05-25…30); the seeded `HOLIDAYS_2026` does NOT match it (missing 05-26); 2026-05-01 is CONTRADICTED, not merely unverified, by the corpus
- **Rules**: M3-R-H6, M3-R-H7, M3-R-H8
- **Preconditions**: `FX-HOL`
- **Fixture**: `GET /holidays?year=2026`; separately, `MAY_PH_BLOCK` (`api/test/fixtures/p2/index.ts:89-96`); GAS's own `M` pattern for May 2026
- **Actions**: compare the seeded calendar's May rows against `MAY_PH_BLOCK` and against GAS's own workbook
- **Expected UI**: A-8's calendar view for May 2026
- **Expected calculation**: corpus truth — one contiguous six-day block `2026-05-25…30` (FR-FRI-7's "48h for the 6-day May Eid" — 6×8=48, only a six-day block produces it), marked PH in EVERY PH-marking pattern of every May workbook (GAS×3, Cementra, Cementra Other, Maint 20/21)
- **Expected API**: `200`; `GET /holidays?year=2026` returns the seeded rows, to be compared against `MAY_PH_BLOCK` (`api/test/fixtures/p2/index.ts:89-96`) and GAS's own May 2026 workbook
- **Predicted at baseline**: (a) the seeded calendar's union is `{25,27,28,29,30}` — `2026-05-26` has NO row (P8); a falsifier regenerating May 2026 from the SEEDED database gets the WRONG المطلوب on that date; one using `MAY_PH_BLOCK` will not — state which source; (b) `2026-05-01` («عيد العمال») IS seeded, `recognisedBy:['CL-01','CL-02','CL-05']`, but is CONTRADICTED by the corpus — GAS's `M` shows a plain 8h on it (`25×8=200`, not `24×8=192`), and Cementra/Maint/Golden treat it as an ordinary rest Friday; seeding it recognised would make GAS's `M` compute `192h` against the corpus's own `200h`
- **Expected DB**: `packages/seed-data/src/core.ts:168-178`; whole calendar + every row `unconfirmed:true`
- **Oracle**: `GAS_Salary_5_2026.xlsx!SALARY!F4` (T1); `gate.md` §2a's own quoted correction; `DECISIONS.md`'s corpus-findings table (rows 1 and 2)
- **Variants**: `2026-05-01` IS flagged `unconfirmed:true` like the whole calendar — a holiday the corpus is ON RECORD as contradicting, correctly flagged, alongside the one-day gap of `2026-05-26` in a block the corpus is on record as showing contiguous; a May-2026 GAS/Phosphate scenario inherits BOTH discrepancies depending on source
- **Cross-module**: none

### M3-S-115 · The customer has never supplied an annual holiday calendar — the whole 2026 calendar and EVERY individual row are seeded `unconfirmed`
- **Rules**: M3-R-H9
- **Preconditions**: `FX-HOL`
- **Fixture**: `GET /holiday-calendars?year=2026`; `GET /holidays?year=2026`
- **Actions**: read both; re-run `pnpm db:seed` and confirm the flags are unchanged (seed idempotency, coverage item 20)
- **Expected UI**: A-8
- **Expected calculation**: n/a
- **Expected API**: `200`; calendar row `unconfirmed:true`; every holiday row `unconfirmed:true` — the two can fail INDEPENDENTLY, both asserted
- **Expected DB**: `holiday.ts:L18-25`'s own citation of third meeting §9 («أنا ما حدّدت العطل بالسنة»)
- **Oracle**: none — meeting-derived — existing `QA-35`, not a new candidate; S-114's two discrepancies are both INSTANCES of this single undelivered-calendar fact — one `OPEN-QUESTIONS.md` entry naming the calendar itself unconfirmed likely covers both, rather than tracking each date separately
- **Variants**: `seed-idempotent.spec.ts`'s own `it` asserts BOTH flags independently
- **Cross-module**: none

### M3-S-116 · `hr` holds `rostering.holiday.write` (the annual calendar is an HR act) but NOT `holiday.set_recognition` (a commercial-contract judgement, narrowly held)
- **Rules**: M3-R-H10
- **Preconditions**: `FX-ACC` `qa.hr`
- **Fixture**: `POST /holidays {…}` as `qa.hr`; `PUT /holidays/{id}/recognition {…}` as `qa.hr`
- **Actions**: send both
- **Expected UI**: A-8 is reachable from `qa.hr`'s sidebar (holds `holiday.read`); the recognition matrix's write action is disabled for this session
- **Expected calculation**: n/a
- **Expected API**: create holiday → `201`; set recognition → `403` naming `rostering.holiday.set_recognition`
- **Expected DB**: `matrix.ts:L1286-1304`; the internal payroll effect is binding on every site at once (why `site_manager` does not hold `holiday.write`); recognition is narrowly held (`super_admin`/`project_manager` only, not even `hr`) because it is a commercial judgement, case B7's Golden-vs-Maint disagreement over the SAME six days
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Variants**: cross-ref S-135 (J7) for the matrix-level restatement of this split
- **Cross-module**: none

### M3-S-117 · Predicted at baseline: three PH conventions coexist in the corpus (marked / plain-rest / holiday-blind), but the model implements only two as binding — Golden diverges
- **Rules**: M3-R-H11
- **Preconditions**: `FX-HOL`; Golden's guard pattern (case B7)
- **Fixture**: `GET /roster-hours?contract=<a Golden guard contract>&period=2026-05`
- **Actions**: read; compare against Golden's own May workbook, which works the guard STRAIGHT THROUGH the Eid block (a full 16h on each of 25–30 May, all basic)
- **Expected UI**: R-7
- **Expected calculation**: three corpus conventions — (a) PH-marked (Maint, Cementra, Cementra Other, GAS); (b) plain rest, no PH mark at all (Golden's `M`); (c) holiday-BLIND — every daily-wage pattern (GAS/Cementra/Maint's `K`, Cementra Other's `KK`, Golden's `K`/`S1`/`S2`) works straight through, all basic
- **Expected API**: `200`; `GET /roster-hours?contract=<a Golden guard contract>&period=2026-05` returns the model's computed number, to be compared against Golden's own workbook
- **Expected DB**: n/a — not queried directly; the response is sourced from `pattern_day` rows the generator marked `public_holiday` uniformly across every pattern in scope, including Golden's holiday-blind ones
- **Predicted at baseline**: forcing `day_kind=public_holiday` at Golden gives `roster_hours=208h` for May where the corpus behaves as `168h` (Golden's own `Over-ph` branch is structurally dead, `AO=0` across all 14 live rows) (P9) — phase 5's `rest_proration` (BR-6a) reads `roster_hours`, so this diverges from Golden's actual May pay once phase 5 exercises it
- **Oracle**: every May workbook (T1); `req` L487/`gate.md` §2's `b7` row both undercount the conventions at two — `DECISIONS.md`'s own corpus-findings table (row 5) is the corrected T5 source
- **Variants**: none beyond those stated
- **Cross-module**: D6 (BR-6a, once phase 5 exercises Golden)

---

## I. Client declaration and variance

### M3-S-120 · Import is preview-before-bulk (CONVENTIONS §4): the first call PARSES and returns rows + unmapped codes, `written:false`; `confirm=true` writes
- **Rules**: M3-R-I1
- **Preconditions**: session `qa.entry` (`rostering.declaration.import`); `FX-DECL`(a)
- **Fixture**: `POST /client-roster-declarations/import {…, rows:[…]}` (no `confirm`); a second identical call `?confirm=true`; a third identical `?confirm=true` call (same batch)
- **Actions**: send all three
- **Expected UI**: R-9's import → preview → confirm flow
- **Expected calculation**: n/a
- **Expected API**: 1st → `201, written:false`, unmapped codes listed FIRST, mapped ones not named; 2nd → `201, written:true`, rows written; 3rd → adds nothing new (same-batch re-confirm)
- **Expected DB**: no rows after call 1; rows present after call 2, unchanged after call 3
- **Oracle**: `gate.md` §6 item 11 (measured: preview → `201, written:false`, unmapped `["D","N","OFF"]` listed first, `declared_headcount_total 38`, 0 rows written; `?confirm=true` → `written:true`, 3 rows)
- **Variants**: `app/test/pages/r09.spec.tsx`'s import-previews-before-writing group (6 `it`s)
- **Cross-module**: none

### M3-S-121 · Two DIFFERENT validated shapes — `declared_shift_code` (no `*` allowed) vs `duty_string` (`"12*2"`-shaped); the SEED bypasses the validator via raw SQL, writing a value the real endpoint would 422 on (`QA-68`)
- **Rules**: M3-R-I2, M3-R-M14
- **Preconditions**: session `qa.entry`; `FX-DECL`(b), the seed's own Cementra row
- **Fixture**: `POST /client-roster-declarations/import {…, rows:[{declared_shift_code:'12*2', …}]}`
- **Actions**: send; separately read the seed's OWN `12*2` row (written by `api/db/seed/p2/declarations.ts:65-117` via raw SQL) and confirm it exists in the DB despite the validator's own shape
- **Expected UI**: R-9
- **Expected calculation**: n/a
- **Expected API**: posting `declared_shift_code:'12*2'` through the REAL endpoint → `422 ValidationFailed` (`code` regex `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`, no `*`); `duty_string:'12*2'` (regex `/^\d{1,2}(\.\d)?\*\d{1,2}$/`) → accepted in its OWN field
- **Expected DB**: the seed's row exists ONLY because it bypasses the endpoint with a raw parameterised `INSERT … ON CONFLICT (id) DO NOTHING` — a value the API's own validator would have refused
- **Oracle**: none — spec-derived; existing `QA-68`, not a new candidate
- **Variants**: `UNIQUE(commercial_contract_id, department_id, period, declared_shift_code)` keys on the CODE column — two writes of `'12*2'` under the validated shape would not even collide with the seed's SQL-inserted row (different column semantics)
- **Cross-module**: none

### M3-S-122 · Mapping a declared code to an internal pattern is a JUDGEMENT — `set_mapping` is denied to `data_entry` (who, since 2026-09-23, holds no declaration permission)
- **Rules**: M3-R-I3
- **Preconditions**: `FX-ACC` `qa.entry`; an imported, unmapped declaration row
- **Fixture**: `PUT /client-roster-declarations/{id}/mapping {mapped_pattern_id:<a pattern>}` as `qa.entry`
- **Actions**: send; resend as `qa.pm`
- **Expected UI**: R-9's mapping table
- **Expected calculation**: n/a
- **Expected API**: `qa.entry` → `403` naming `rostering.declaration.set_mapping`; `qa.pm` → `200`, `mapped_pattern_id` set, the pattern code reappears on the list
- **Expected DB**: `setMapping()` is the ONLY write path onto `mapped_pattern_id` — a re-import never moves a mapping already made
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Variants**: cross-ref S-135 (J8)
- **Cross-module**: none

### M3-S-123 · Variance, per `(department, period)`: `declared_heads`/`employed_heads`/`declared_seconds`/`roster_seconds`, gap = declared MINUS employed/roster (PD-91's orientation correction); NO `priced` field at all
- **Rules**: M3-R-I4
- **Preconditions**: `FX-DECL`(a)-shaped fixture (7 declared/4 employed heads, the gate spec's own world)
- **Fixture**: `GET /roster-variance?department=<id>&period=2026-05`
- **Actions**: read; separately POST a request with a PLANTED `priced` field in the response's expected shape (a positive control — the scanner should find it top-level and buried, confirming NONE exists in the real response)
- **Expected UI**: R-10's «الأثر المسعّر» column, a locked phase-7 placeholder
- **Expected calculation**: 7 declared/4 employed heads and seconds each side; a MOVER between two rosters counted ONCE; a mid-month-opened contract's HALF-month only; sums `roster_hours` over employed contracts, NEVER المطلوب; names the unmapped code; `head_gap`/`seconds_gap` = declared − employed/roster (`8,481,600 − 2,880,000 = 5,601,600`, PD-91's corrected orientation — `b6`'s own spec had it backwards)
- **Expected API**: `200`, `{rows, total_row_count, totals}` with a REAL `totals` footer (the one rostering list where `totals` is not `{}`)
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; PD-91 (three independently-derived gate scenarios, including a negative one, all agree — `b6`'s own spec constant had `HEAD_GAP = EMPLOYED − DECLARED` backwards)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: D9 (phase 7 adds `priced`)

### M3-S-124 · THREE different number-sets exist for "the declared-vs-employed example" — the corpus's 24/39 (Maint), the seed's OWN 53/0 (Cementra, wrong period), and the gate spec's own isolated 7/4 fixture — a scenario must NAME which world
- **Rules**: M3-R-I5, M3-R-I6
- **Preconditions**: `FX-DECL`(b) — the seed's own reality
- **Fixture**: `GET /roster-variance?department=<Cementra الإنتاج>&period=2026-08` (the department's OWN filed period); a SECOND read at `period=<today's month>` (R-10's default)
- **Actions**: read both periods
- **Expected UI**: R-10 defaults its period control to TODAY's month, where the seeded declaration department has no data at all — the walker must set `2026-08` by hand
- **Expected calculation**: Maint's real corpus — DUTY column reads 24 for `'12*2'`, 15 for `'6*1'`, derived into a 39×31 grid with ZERO discrepancies against the client's own file; 39 of 42 payroll employees matched (T1)
- **Expected API**: `200`; `GET /roster-variance?department=<Cementra الإنتاج>&period=2026-08` and a second read at the default (today's) period
- **Expected DB**: n/a — not queried directly; the seed's own Cementra declaration/pattern rows (`FX-DECL`(b)) are what the API response above is sourced from
- **Predicted at baseline**: walking R-10 against the seeded/demo database at `2026-08` shows **53 declared / 0 employed** (P7), not "24 vs 39" — the department's `pattern_day` rows cover January 2026 only while the declaration is filed for August, so the employed side joins to nothing; at TODAY's default month, `rows:[]` entirely
- **Oracle**: `Maint_Salary_5_2026 — تقرير التحقق.txt` §[10] L143-190 (T1, "طُوبق 39 من 42 موظفاً… شبكة كل نمط تُشتقّ حرفياً من رموز D/N/OFF… 39 موظفاً × 31 يوماً بلا فرق واحد"); measured server response (T5, `53/0`)
- **Variants**: the case-bank spec's OWN isolated fixture is a THIRD, different number set again (`7 declared/4 employed`, `FX-DECL`(a)'s own world, S-123) — three numbers now coexist; a scenario must name which
- **Cross-module**: none

### M3-S-125 · `FR-ROS-8`/`BR-24`: the declared-vs-employed gap is a coverage-commitment-vs-employment-agreement gap BY DESIGN, not an error to reconcile — both 24 (declared) and 39 (payroll) are correct; the coverage-commitment REPORT itself is phase 7
- **Rules**: M3-R-I7, M3-R-I8
- **Preconditions**: `FX-DECL`(a)
- **Fixture**: a confirmed import + a mapping
- **Actions**: confirm the import that produced the gap; verify nothing payroll-side moved
- **Expected UI**: R-9/R-10's present-as-intentional framing — never a "discrepancy to be closed"
- **Expected calculation**: Maint's client declares 24 of 39 workers on 12×2 while payroll computes ALL of them as monthly 8h+1.25 OT — BOTH are correct; the variance report exists to show, and PRICE (phase 7), where 12-hour posts are covered with 8h+OT labour
- **Expected API**: a confirmed import leaves roster tables byte-identical; mapping a code writes NOTHING payroll-side; a fingerprint notices ONE `pattern_day` change so "unchanged" means something
- **Expected DB**: n/a
- **Oracle**: analysis/verification-analysis.md §17 item 9 L423 (T1); third meeting §4.5 L172-177 (T4, "روستر العميل ليس روستر عمل بل التزام تغطية")
- **Variants**: the coverage-commitment REPORT (third meeting §4.5, "هل غطّوا اللي مطلوب في الروستر… وأثر الفجوة على الأرباح") is phase 7 work; this module's `roster-variance` supplies the heads-and-seconds half only
- **Cross-module**: D9 (phase 7)

### M3-S-126 · R-10's department filter is SELF-REFERENTIAL — options are built from the (already server-filtered) response rows, so selecting one department collapses the picker to «كل الأقسام» + that department only (CF-28)
- **Rules**: M3-R-I9, M3-R-M18
- **Preconditions**: seeded DB, at least two departments with declaration data
- **Fixture**: `R10Variance.tsx:63-72`
- **Actions**: select a department in R-10; observe the filter's own option list afterward
- **Expected UI**: the option list collapses to the CURRENT department only — a rough edge (one extra click to reach a second department), not a dead control; mid-refetch (`rows:[]`) the controlled value matches NO option
- **Expected calculation**: n/a
- **Expected API**: `department` IS sent server-side (`useRosterVariance({period, department})`) — the picker's problem is purely client-side option derivation
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; fix named in the source itself — build options from `useDepartments()`, which R-9 already does; `R10Variance.tsx:1-11` has no such import
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-127 · A re-import of the same `(contract, department, period)` lands a SECOND declaration row rather than updating the first — through the VALIDATED path this IS idempotent by key; the risk is specific to the seed's raw-SQL row
- **Rules**: M3-R-I10
- **Preconditions**: `FX-DECL`(a); an already-confirmed import
- **Fixture**: re-run the SAME `POST …/import?confirm=true` body a second time
- **Actions**: send; count rows before/after
- **Expected UI**: R-9's «إعادة استيراد» action
- **Expected calculation**: n/a
- **Expected API**: through the validated import path, `declaration.service.ts`'s dedup key `(commercial_contract_id, department_id, period, declared_shift_code)` makes a genuine re-import IDEMPOTENT — `added`/`changed`/`unchanged` per row
- **Expected DB**: contrast `FX-DECL`(b)'s seed-written `12*2` row — a re-import THROUGH THE API of that same code lands a SECOND row (the seed's raw-SQL row keys differently, S-121) — unlike every other "confirm writes" flow in this module (assignments split, flips are idempotent by key)
- **Oracle**: none — spec-derived
- **Variants**: this is the same underlying fact as S-121 (I2), stated as its own operational consequence
- **Cross-module**: none

---

## J. Permissions and scope (M3-specific rows)

### M3-S-130 · Rostering declares 26 permission codes, verbatim in declaration order; `external_client_rep` is denied ALL 26 MECHANICALLY — not a judgement, but a realm-module fact
- **Rules**: M3-R-J1
- **Preconditions**: `FX-ACC` `qa.rep`
- **Fixture**: every rostering route, called once as `qa.rep`
- **Actions**: call each of the 26 permission codes' cheapest route as `qa.rep`
- **Expected UI**: no rostering screen appears in `qa.rep`'s sidebar
- **Expected calculation**: n/a
- **Expected API**: all 26 → `403` — `permissionRealm()` derives the realm from the code's MODULE, and `EXTERNAL_PERMISSION_MODULES = {portals}` means no `rostering.*` code could EVER be satisfied by an external session, however the matrix were written
- **Expected DB**: n/a
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Variants**: the grid's own docstring (`matrix.ts:453`) says "the eight roles of `ROLES`" — `ROLES` actually declares TEN; a stale count, cosmetic, but the file's own description of its shape
- **Cross-module**: none

### M3-S-131 · Only `rostering.flip.confirm` is SENSITIVE among the 26 codes — demands a reason, audited with a DEDICATED verb `action='flip'` (not `update`, PD-75)
- **Rules**: M3-R-J2
- **Preconditions**: `FX-ACC` `qa.pm`
- **Fixture**: a confirmed flip
- **Actions**: confirm; read the resulting `audit_event.action`
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: `audit_event.action = 'flip'` — `audit_event_action_check` closed at 18 verbs by `0107`; `0202` drops and re-adds it with exactly ONE addition, `'flip'` (no other migration alters this CHECK)
- **Oracle**: none — spec-derived; PD-75 (a flip closes one segment, opens another for everyone in scope, writes a transition day both projections read FIRST, and re-opens every approved day it touched — the matrix's own comment repeats this almost verbatim as the sensitivity rationale)
- **Variants**: no other rostering write (assignment, pattern, holiday, special period, declaration mapping) is sensitive
- **Cross-module**: none

### M3-S-132 · Reads are WIDE across the module — except `hr` is denied `declaration.read`/`variance.read`/`flip.preview` specifically, breaking the block's own "READS are wide" header claim with no rationale comment explaining the three exceptions
- **Rules**: M3-R-J3, M3-R-J9
- **Preconditions**: `FX-ACC` (every role)
- **Fixture**: every rostering `.read` code, called once per role
- **Actions**: walk all ten roles against `shift_type.read`, `cycle.read`, `pattern.read`, `assignment.read`, `flip.read`, `projection.read`, `transition_day.read`, `special_period.read`, `holiday.read`, `declaration.read`, `variance.read`
- **Expected UI**: sidebar entries appear/vanish per role
- **Expected calculation**: n/a
- **Expected API**: `super_admin, project_manager, site_manager, site_supervisor, department_head, hr, payroll_accountant, internal_auditor` → `200` on ALL plain reads; `data_entry`/`external_client_rep` → `403` on all; **`hr` is additionally denied `declaration.read` and `variance.read`** (granting `payroll_accountant`/`department_head` instead); **`hr` also denied `flip.preview`** despite holding `flip.read` — no rationale comment anywhere explains the `hr`/`payroll_accountant` exclusion from preview specifically, though its own comment calls preview "how anybody understands a proposal before arguing about it"
- **Expected DB**: `matrix.ts:L1162-1166` (block header), `L1305-1309`/`L1327-1331` (the two read narrowings), `L1246-1250` (preview)
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Variants**: `hr`'s exclusion from BOTH `declaration.read` and `holiday.set_recognition` (S-116/J7) is a CONSISTENT pattern — HR holds the calendar and ordinary roster reads, never the commercial-facing declaration/recognition judgements; worth confirming this is deliberate rather than an oversight when falsifying the grid
- **Cross-module**: none

### M3-S-133 · Estate-configuration writes narrow to `super_admin`/`project_manager`/`site_manager`; `shift_type.retire` narrows FURTHER (no `site_manager`); `assignment.write`/`.close` are the ONE write pair including `site_manager` AND `site_supervisor`
- **Rules**: M3-R-J4, M3-R-J5
- **Preconditions**: `FX-ACC` (`qa.sitemgr`, `qa.sup`, `qa.dept`)
- **Fixture**: `shift_type.write`, `cycle.write`, `cycle.generate`, `pattern.write`, `pattern.mark_duplicate`, `shift_type.retire`, `assignment.write`, `assignment.close` — each called by `qa.sitemgr` and `qa.sup`
- **Actions**: walk both roles against all eight codes
- **Expected UI**: R-1/R-2/R-3's write controls visible only to the granted roles
- **Expected calculation**: n/a
- **Expected API**: `qa.sitemgr` → `200`/`201` on the five estate-config writes AND `assignment.write`/`.close`; `qa.sitemgr` → `403` on `shift_type.retire` (super_admin/project_manager only); `qa.sup` → `403` on all five estate-config writes, `200`/`201` on `assignment.write`/`.close` only; `qa.dept` → `403` everywhere in this group
- **Expected DB**: `matrix.ts:L1167-1237`
- **Oracle**: none — spec-derived; the matrix's own rationale comments — `shift_type.write`: "a decision about a site's operating model, not about a roster"; `cycle.generate`: "generating a yearly plan writes 403 days per crew… what makes the proposal real for everybody assigned"; `assignment.write`: "putting a man on a pattern is the daily act on site — R-5's drag — so the supervisor has it. What stops it reaching another site is the DATA SCOPE, not this row" (cross-ref S-136)
- **Variants**: `pattern.mark_duplicate` shares holders with pattern authoring — "the note is only worth anything from somebody who could have authored either"
- **Cross-module**: none

### M3-S-134 · `flip.preview` and `flip.confirm` are split ON PURPOSE — preview is WIDE (denying only `hr`/`payroll_accountant`/`data_entry`/`external_client_rep`), confirm narrows to `super_admin`/`project_manager` ONLY
- **Rules**: M3-R-J6
- **Preconditions**: `FX-ACC` (`qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.audit`)
- **Fixture**: `POST /flips?preview=true` and `POST /flips` (confirm) by each role
- **Actions**: walk `qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.audit` against both branches
- **Expected UI**: R-6 is reachable (sidebar-gated on `flip.preview`) but the confirm button, though rendered for every session holding `flip.preview`, is enforced server-side only
- **Expected calculation**: n/a
- **Expected API**: all four → `201` on preview; all four → `403` on confirm (only `super_admin`/`project_manager` succeed)
- **Expected DB**: `matrix.ts:L1238-1260`
- **Oracle**: none — spec-derived; "how anybody understands a proposal before arguing about it… the split is what makes «قلب الروستر» a non-event: the people who live with the flip can see it first"
- **Variants**: a session holding ONLY `flip.preview` sees the FULL flip UI including the confirm button (`R06Flip.tsx` renders unconditionally, per the registry's OWN documented convention that a read/preview-gated screen may still render write controls — server is the true boundary); cross-ref S-138
- **Cross-module**: none

### M3-S-135 · "The doer ≠ the judge": `holiday.write` (hr) vs `holiday.set_recognition` (not hr); and `data_entry` holds neither `declaration.import` nor `declaration.set_mapping` (changed 2026-09-23, M3-R-J8)
- **Rules**: M3-R-J7, M3-R-J8
- **Preconditions**: `FX-ACC` (`qa.hr`, `qa.entry`)
- **Fixture**: as S-116 and S-122, walked together
- **Actions**: `qa.hr` against `holiday.write`/`holiday.set_recognition`; `qa.entry` against `declaration.import`/`declaration.set_mapping`
- **Expected UI**: A-8/R-9's write controls split accordingly
- **Expected calculation**: n/a
- **Expected API**: `qa.hr` → `201` create holiday, `403` set recognition; `qa.entry` → `403` import (naming `rostering.declaration.import`, on the preview and on `?confirm=true`), `403` set mapping
- **Expected DB**: `matrix.ts:L1286-1323`
- **Oracle**: none — spec-derived; "the annual calendar is an HR act… binding on every site at once — exactly why `site_manager` does not have it" (holiday.write); "whether a CLIENT recognises a holiday is a commercial-contract option, not an HR one" (set_recognition); import: withdrawn from `data_entry` on 2026-09-23 — PD-36 scopes the role to identity data and one code covers preview AND confirm (matrix row comment; migration 0208); "mapping is the judgement the whole variance report rests on. Not the clerk's" (set_mapping)
- **Variants**: none beyond S-116/S-122's own
- **Cross-module**: none

### M3-S-136 · Data scope is the MANDATORY server-side predicate on every rostering query, never a UI filter; every by-id route answers 404 (not 403) under the tenancy probe
- **Rules**: M3-R-J10
- **Preconditions**: `FX-ACC` `qa.super` at LE-1; a second session `asStaffOf(LE-2)` (M1's `FX-LE2`)
- **Fixture**: `GET /patterns/{an LE-1 pattern id}` as the LE-2 session; a repository call constructed WITHOUT a `ScopeContext`
- **Actions**: send the by-id request; separately attempt the scopeless repository call
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: the tenancy probe → `404`, not `403`; the scopeless call → `500 MissingScopeContext`
- **Expected DB**: n/a
- **Oracle**: CONVENTIONS §4 L79/§5 L91 (cross-module M1 law) — itself marked "a claim, not a fact" tree-wide as of 6 Sep; the tenancy probe is what actually enforces it at this baseline, per M1's own K1 finding
- **Variants**: apply this probe across every by-id rostering route (shift-type, cycle, pattern, assignment, flip, special-period, holiday, declaration) — one shared mechanism, not eight separate ones
- **Cross-module**: M1 (K1)

### M3-S-137 · Candidate `QA-103` — THE canonical statement: `FR-ROS-6`/v3 ثانياً item 6 both name project manager, HR, AND the payroll team as roster-editing/flip authorities; the matrix denies `hr` and `payroll_accountant` on BOTH `assignment.write` and `flip.confirm`
- **Rules**: M3-R-J11
- **Preconditions**: `FX-ACC` (`qa.hr`, `qa.pay`, `qa.pm`)
- **Fixture**: `PUT /assignments {…}` and `POST /flips {preview_id,reason}` by `qa.hr`, `qa.pay`, `qa.pm`
- **Actions**: walk all three roles against both verbs
- **Expected UI**: R-5/R-6 absent from `qa.hr`'s and `qa.pay`'s sidebars
- **Expected calculation**: n/a
- **Expected API**: `qa.hr`/`qa.pay` → `403` on BOTH; `qa.pm` → `201` on both
- **Expected DB**: `matrix.ts:L1228-1260` — `hr`'s ONLY rostering write is `holiday.write`; `payroll_accountant` holds NO rostering write code at all
- **Predicted at baseline**: `FR-ROS-6`/v3 item 6's naming of HR and the payroll team as roster-editing/flip authorities is NOT satisfied by the authorisation matrix, which denies both roles on `rostering.assignment.write` and `rostering.flip.confirm` (P10) — `api/test/authz/matrix.ts:1228-1260` vs `docs/requirements.md:137` and v3 ثانياً item 6
- **Oracle**: none — the matrix has no customer source (existing `QA-90`)
- **Candidates for OPEN-QUESTIONS**: `QA-103` — `docs/requirements.md:137` (FR-ROS-6, "Roster edits by project manager / HR / payroll team; forward-only… instant recalculation offered; touched approved days re-enter approval"); `docs/requirements.md:138` (FR-ROS-6a, "Flip authority = the project manager (a configurable role)… every flip is dated, reasoned"); `docs/second-meeting/…v3.md:53` item 6, verbatim: «تعديل الروستر متاح لثلاث جهات: مدير المشروع، وشؤون العاملين، وفريق الرواتب…» — vs `api/test/authz/matrix.ts:1228-1260`. Go-live risk: an HR or payroll clerk attempting an ordinary roster edit or a flip — both explicitly promised to them by TWO independent customer-facing documents — gets a mechanical 403. Whether the matrix should widen, or the requirement should narrow, needs the owner's ruling. The `assignment.write` rationale comment (`matrix.ts:L1226-1227`) justifies the SUPERVISOR holding it and is SILENT on `hr` — the deny itself carries no counter-rationale anywhere
- **Variants**: (a) P10's predicted-failing framing (FR-ROS-6/v3 item 6's naming is not satisfied by the matrix); (b) if "roster edits" in FR-ROS-6 means only flip authority, FR-ROS-6a narrows it to "the project manager" alone but still does not explain `payroll_accountant` having ZERO write codes anywhere in the module
- **Cross-module**: none

### M3-S-138 · The sidebar shows only held-permission screens (M1's shell law, applied here); a URL-typed screen without permission renders DS-59-locked, not a 403 page; R-6 is the ONE rostering screen on the `Touch` device class
- **Rules**: M3-R-J12, M3-R-J13
- **Preconditions**: `FX-ACC` `qa.hr`
- **Fixture**: navigate directly to `#/roster/flip` (R-6) as `qa.hr` (denied `flip.preview`)
- **Actions**: open the URL directly; separately confirm every OTHER R-screen/A-8 is `device:'desktop'`
- **Expected UI**: R-6 renders the DS-59 locked view, not a raw 403 page; `screens.ts:L88-98` — R-6 alone `device:'touch'`, every other row `desktop`; `gate.md` §3 item 6 exercised R-6 "on a tablet viewport (≥44px targets)"
- **Expected calculation**: n/a
- **Expected API**: n/a (UI-level)
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; M1-R-J8 (cross-module, applied to this module's eleven screens so the M3 walk does not re-derive the shell law)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: M1 (J8)

### M3-S-139 · Candidate `QA-110` — rostering's GET-list endpoints accept a RAW, unvalidated query record on at least two routes; a malformed `period` reaches Postgres and surfaces as an unenveloped `500`, not a clean `422`
- **Rules**: M3-R-J14
- **Preconditions**: `FX-ACC` `qa.pm`
- **Fixture**: `GET /transition-days?period=not-a-period`; `GET /assignments?period=not-a-period`
- **Actions**: send both; separately probe `GET /special-periods`, `GET /holidays`, `GET /client-roster-declarations` with the same malformed `period` (likely-affected by the same controller shape, per the route table, but NOT independently probed at this baseline)
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Predicted at baseline**: both named routes → `500 InternalServerError` (a raw Postgres date-cast driver exception, neither a `ZodError` nor a `DomainError` nor an `HttpException`, falls through the SAME `ErrorEnvelopeFilter` fallback branch as S-066's case), CONTRARY to CONVENTIONS §4's stated law that every failure answers `422 ValidationFailed` (P14) — `transition-day.controller.ts:23-24` (raw query, no pipe, header states it is DELIBERATE, "the same convention `AssignmentController.list()` follows"); `assignment.controller.ts:28-29` (identical shape); `variance.controller.ts:27-31` separately bypasses the pipe with a direct `.parse()` call (a raw `ZodError`, not independently confirmed wrapped)
- **Expected API**: as above
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Candidates for OPEN-QUESTIONS**: `QA-110` — is this an accepted convention for GET filters specifically (degrade to "no match" or a 500, never a 422), or a gap the module should close by wiring the existing-but-unused `listTransitionDaysQuerySchema`/`listAssignmentsQuerySchema` through the same pipe every POST/PUT body already uses? — `api/src/operations/rostering/transition-day.controller.ts:23-24`; `assignment.controller.ts:28-29`; `variance.controller.ts:27-31` vs `docs/phases/CONVENTIONS.md` §4; `packages/contracts/src/rostering/flip.ts:191-195` (the declared-but-unused schema)
- **Variants**: `GET /special-periods`/`/holidays`/`/client-roster-declarations` are LIKELY affected too but unconfirmed at this baseline
- **Cross-module**: none

---

## K. Downstream dependencies (recorded here, not falsified by this module)

### M3-S-140 · D4 reads: suggested fill («المقترح»), roster-aware pairing, `out_of_roster` — all powered by `rostering_day()`, none a separate implementation of the override-first precedence
- **Rules**: M3-R-K1, M3-R-K2, M3-R-K3
- **Preconditions**: `FX-PHOS`
- **Fixture**: none — this scenario states the HANDOVER contract, D4 owns the falsifier
- **Actions**: state what D4 must assert: (1) `rostering_suggested_seconds()` returns a contract's OWN roster hours (a 12h-shift worker suggested 12, not a flat 8) — a derivation over `rostering_day()`, §F14/S-092; (2) `roster_aware_pair`/`roster_window` pairing reads "exactly one active contract whose roster window contains `in_at`" (measured 99.05% cell-match against Phosphate's own cleaning gate, 1,044/1,054); (3) `out_of_roster` is a STORED boolean maintained by two STATEMENT-level triggers over `rostering_out_of_roster()` (a GENERATED column cannot read another table; a row-level trigger would call the roster walk once per inserted record — 14,136 in the perf dataset's single statement), and its `payable_seconds` is WITHHELD to 0 until a station `accept`s it — a positive decision, not a silent default
- **Expected UI**: D4's own screens
- **Expected calculation**: a roster covering NOTHING for a date ⇒ `out_of_roster:true` with `day_kind` effectively unassigned — the "no segment" branch of S-085's walk, read by D4
- **Expected API**: D4's own routes
- **Expected DB**: two triggers over `rostering_out_of_roster()`, D4's own tables
- **Oracle**: X7 §3.2 (T1, the pairing cell-match); DEPENDENCY row otherwise
- **Variants**: none — falsified by D4, not this module
- **Cross-module**: D4 (T-1, T-2, T-3, T-5)

### M3-S-141 · D4's T-13/T-14: a THREE-WAY comparison per contract-month (assigned pattern hours, client-declared coverage, actual worked) with configurable tolerance; the T1 example — two named JPMC employees' rest-day POSITIONS are off by a day, changing which day's hours classify as basic/OT/rest-work
- **Rules**: M3-R-K4, M3-R-K5
- **Preconditions**: `FX-JPMC`
- **Fixture**: أحمد حسن موسى العلي — pattern `M` rest days `[3,10,17,24,31]` vs the client's own Roster sheet `[1,2,15,16,31]`; خالد ابراهيم الداوديه — pattern `M3` rest `[10,11,24,25]` vs Roster `[9,10,23,24]` (a one-day shift)
- **Actions**: state the handover — T-13 asserts this THREE-way comparison and raises `roster_mismatch` beyond a configurable tolerance; T-14 is a pure comparison/deviation view (department and employee modes), independent of the entry grid
- **Expected UI**: D4's own T-13/T-14 screens
- **Expected calculation**: day COUNT matches in both named cases — it is the PATTERN (which specific days) that splits a day's hours into basic/OT/rest-work, so a one-day shift re-classifies two days' hours and changes pay
- **Expected API**: D4's own routes
- **Expected DB**: n/a
- **Oracle**: `verification-scripts/07/jpmc-shadeeh/تحقق برمجي.md` §4 L65-73 (T1) — the report itself flags name-matching as «استرشادية» (indicative only; 5 statement rows and 4 Roster names stayed unmatched)
- **Variants**: none — falsified by D4
- **Cross-module**: D4 (T-13, T-14)

### M3-S-142 · Predicted, and CLOSED before this baseline: D4's phase-2-event assumption — phase-3 spec's own text still describes an unmet expectation ("phase 2 emits an event") the actual mechanism (refresh queue + consumer dimension, PD-117/118) replaced
- **Rules**: M3-R-K6, M3-R-M20
- **Preconditions**: none — a documentation-vs-mechanism check
- **Fixture**: `docs/phases/phase-3-attendance/spec.md:L86-88`
- **Actions**: read phase-3 spec's own text describing the expected event; compare against S-091's actual queue+consumer mechanism
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: n/a — this scenario compares a documentation claim against S-091's mechanism; it makes no live call of its own
- **Expected DB**: n/a — same reason; S-091 exercises the actual refresh-queue/consumer tables
- **Predicted at baseline (as originally written; CLOSED in-tree before this baseline)**: phase 2 emits NO event — five triggers write to a refresh QUEUE (S-091); pre-PD-117, `drainRefreshQueue` marked a single nullable `consumed_at` column, so whichever module drained first hid the row from the other; pre-PD-118, rostering exposed nothing at day grain, so D4's `suggest(contract, date)` would have been a FOURTH implementation of the override-first precedence — BOTH gaps are closed in-tree by PD-117/PD-118
- **Oracle**: none — spec-derived
- **Variants**: a reader of phase-3 spec's own text ALONE (L86-88) would still expect an event that was never built — regression class M20/CF-30: the system must not let a future phase re-introduce this assumption
- **Cross-module**: D4

### M3-S-143 · D5 reads the roster at DAY GRAIN, never المطلوب/`roster_hours` directly (`INV-2`/`INV-22` both apply to D5's own CI grep); BR-20's declared standard day stands in ONLY when no pattern covers the date at all
- **Rules**: M3-R-K7, M3-R-K8
- **Preconditions**: `FX-PHOS`; the Shutdown profile (`standard_day_hours:12`, S-018)
- **Fixture**: none — handover statement; D5 owns the falsifier
- **Actions**: state the handover: classification reads `transition_day_override` first, else the `pattern_day` of the dated `pattern_assignment` covering `entry_date`; `client_holiday_recognition` decides whether a PH is a PH FOR THAT CONTRACT before classification runs; when `roster=null` (no pattern covers the date at all), `classification_source.standard_day_hours` stands in and `standard_day_applied:true`
- **Expected UI**: D5's own screens
- **Expected calculation**: Shutdown's classification-layer `standard_day_hours=12` is a SEPARATE parameter from the roster's own cycle, which still runs the real 10h `SH-D10` shift (S-018) — the gap is NOT closed at the roster side, existing `QA-67`
- **Expected API**: D5's own routes
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (phase-4 spec §1 L137, §2.1 L142, §2.2 L144-161, §6 L350)
- **Variants**: confirms `INV-2`'s CI-grep mechanism reaches D5 too, not only D4/D6 (the forbidden-words check is repo-wide, S-081)
- **Cross-module**: D5

### M3-S-144 · D6's `shifts` pay model denominator IS المطلوب; the BR-6a rest-pay GAP reads `roster_hours`, NEVER المطلوب — using المطلوب there would double-count every PH day (the v1.0 defect)
- **Rules**: M3-R-K9, M3-R-K10
- **Preconditions**: `FX-PHOS`, `FX-GAS`
- **Fixture**: none — handover statement; D6 owns the falsifier
- **Actions**: state the handover: `basic = salary × (worked ÷ المطلوب)`, premiums resolve on a SEPARATE `premium_denominator` (default = the basic denominator, `BR-3`) so a premium hour is never cheaper than a basic one by construction; `gap_hours = MAX(0, nominal_day_hours × employed_days − roster_hours)`; `roster_exceeds_nominal` HALTS the slip into a queue rather than silently absorbing a pattern whose hours exceed the nominal-day product
- **Expected UI**: D6's own screens
- **Expected calculation**: Phosphate (168–204) and GAS (156/144) are the live `shifts` cohorts (BR-3); the exact quantity `PRD-INV-22`/S-082 exists to keep `roster_hours` and المطلوب apart FOR THIS REASON
- **Expected API**: D6's own routes
- **Expected DB**: n/a
- **Oracle**: GAS/Phosphate payroll workbooks (T1)
- **Variants**: none — falsified by D6
- **Cross-module**: D6

### M3-S-145 · D6's holiday allowance reads a PH day's OWN pattern seconds (not a flat 8h); leave-day value is priced on the PAY MODEL's basic denominator, NEVER on the pattern's own المطلوب (PD-393)
- **Rules**: M3-R-K11, M3-R-K12
- **Preconditions**: `FX-HOL`, `FX-PHOS`
- **Fixture**: none — handover statement; D6 owns the falsifier
- **Actions**: state the handover: `allowance = Σ` over PH days in the period of `pattern_day(date).seconds` (the SAME `roster_hours`-sourced breakdown S-089 exposes, restricted to `day_kind=public_holiday`); `leave_pay = pattern_day(date).seconds × basic_hourly_rate × tier_percentage`, and for a MONTHLY contract the basic hourly rate is `8 × salary ÷ (nominal × calendar_days) = salary/31` on an 8h May — NOT `salary/roster_hours`
- **Expected UI**: D6's own screens
- **Expected calculation**: the v1.0 defect this replaced (flat `8h × ph_days`) broke the 248 cap by exactly `n ÷ C`, independent of pattern length, because it read المطلوب-SHAPED `roster_hours` on top of an already-widened gap; Golden's «160+8=168⇒500» identity is the RUN's product (worked + leave = roster hours; BR-6a's gap completes 248) — NOT a separate leave-pricing rule
- **Expected API**: D6's own routes
- **Expected DB**: n/a
- **Oracle**: F1/F4 corpus (Golden, via case bank F); PRD §5.5.3's full v1.1 algebra table
- **Variants**: PD-393 explicitly refuses over-generalising S-144's "reads `roster_hours`" pattern onto leave pricing — stated precisely because it is easy to conflate the two
- **Cross-module**: D6

### M3-S-146 · D6's projection refresh runs INSIDE the payroll run's own transaction — `PRD-INV-2`'s mechanism 2, exercised from the money side
- **Rules**: M3-R-K13
- **Preconditions**: `FX-PHOS`
- **Fixture**: none — handover statement; D6 owns the falsifier
- **Actions**: state the handover: `refresh_rostering_projection(tx, scope)`-shaped call BEFORE the run reads it — a stale المطلوب can never reach a payslip, because every run recomputes from `pattern_assignment` + `transition_day_override` within its OWN snapshot first
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: D6's own routes
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; the same mechanism as S-080, stated from the calling side
- **Variants**: none — falsified by D6
- **Cross-module**: D6

### M3-S-147 · D9 billing consumes THREE roster-owned facts, none priced by this module: the special-period billing-face gap, the client-roster variance, and holiday recognition's `billing_treatment` — all phase 7
- **Rules**: M3-R-K14
- **Preconditions**: `FX-RAMADAN`, `FX-DECL`, `FX-HOL`
- **Fixture**: none — handover statement; D9/phase 7 owns the falsifier
- **Actions**: state the handover: (1) S-105/S-109's face gap posts as a profitability line; (2) S-123/S-125's variance is priced; (3) S-112's `billing_treatment` is priced — this module's obligation ends at exposing the unpriced numbers via `?face=`, `/roster-variance`, and the recognition matrix
- **Expected UI**: n/a — B-4/B-5 (phase 7)
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived
- **Variants**: none — falsified by D9/phase 7
- **Cross-module**: D9 (B-4, B-5)

### M3-S-148 · Candidate `QA-108`, the D6-facing half — `rostering_day()` (payroll's OWN roster read) takes NO `p_absence_reductions` parameter at all; the FR-ROS-4 reduction is architecturally absent from D6's `shifts` denominator unless D6 re-implements the subtraction itself
- **Rules**: M3-R-K16
- **Preconditions**: `FX-PHOS`
- **Fixture**: `0299_rostering_day_grain.sql:L34-76`'s function signature
- **Actions**: compare `rostering_projection_walk()`'s signature (which DOES take `p_absence_reductions`) against `rostering_day()`'s (which does not)
- **Expected UI**: n/a
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: `rostering_day(p_contract_ids, p_from, p_to, p_face)` — four parameters, no fifth for absence
- **Predicted at baseline**: independently of S-086's "no `AbsenceSource` implementation exists" gap, this is an ARCHITECTURAL absence — even a real `AbsenceSource` in a future phase cannot reach D6's `shifts` denominator through `rostering_day()` as currently signed
- **Oracle**: none — spec-derived
- **Candidates for OPEN-QUESTIONS**: `QA-108` (D6-facing half, restated from S-086 per `RULES.md`'s own instruction to state it as its own dependency row) — `api/db/migrations/0299_rostering_day_grain.sql:L34-76` vs `docs/requirements.md:134` (FR-ROS-4)
- **Variants**: none beyond S-086's own
- **Cross-module**: D6

---

## L. Screens (R-1…R-11, A-8 roster half)

### M3-S-150 · Cross-cutting: every rostering calendar strip/grid runs its day axis LTR inside the RTL page — one of five visual claims `gate.md` could not settle
- **Rules**: M3-R-L1
- **Preconditions**: `FX-ACC` `qa.pm`; UI level (manual/Playwright — no browser automation at the baseline)
- **Fixture**: R-4's yearly plan, R-11's transition days
- **Actions**: open R-4; visually confirm day 1 is leftmost, days ascend rightwards, the name column sits on the right; confirm half-shift boundary days render as half-cells reading a bare `6`
- **Expected UI**: PRD §6.0 decision 3
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — visual; no browser automation in this repo at baseline (`render.test.tsx` mounts, does not verify layout) — this is one of the FIVE visual claims S-163/`QA-57` names
- **Variants**: applies equally to R-11, and to T-14 as a dependency (D4)
- **Cross-module**: T-14 (D4)

### M3-S-151 · R-1's live split hint IS `boundarySplit()` from `@tajwal/contracts` — not a UI-side reimplementation (PD-92's fix moves automatically with the form)
- **Rules**: M3-R-L2
- **Preconditions**: `FX-ACC` `qa.pm`
- **Fixture**: R-1's create form, `window_start:'06:00', window_end:'18:00', handover_moment:'12:00'`
- **Actions**: type the window/handover into R-1's form; observe the live hint; separately type an edge handover
- **Expected UI**: "«06:00–18:00 @ 12:00 ⇒ 6 + 6»"; an edge handover shows «تحويل كامل» — `SplitHint` (`R01ShiftTypes.tsx:99-113`) imports `boundarySplit` from `@tajwal/contracts` (`:3`) and calls it directly
- **Expected calculation**: matches S-002's unit-level numbers exactly
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 2 (measured server/client agreement: `@10:00 → 14400+28800`, `@06:00 edge → 0+43200 → «تحويل كامل»`); gate correction §3a item 2 ("the live hint needs no 'copy' of the shift's fields")
- **Variants**: the SAME file separately reimplements nominal-duration arithmetic in `nominalHoursOf` (`R01ShiftTypes.tsx:61-66`) for the NOMINAL-HOURS display only — not the split hint; do not conflate the two
- **Cross-module**: none

### M3-S-152 · R-2's sequence editor: a `flipping` TOGGLE is a UI affordance writing the doubled sequence (no such column, §B4); *generate* shows the per-month المطلوب BEFORE the dialog closes
- **Rules**: M3-R-L3
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-CEM-6X1`
- **Fixture**: R-2's generate dialog for `CEM-6X1`
- **Actions**: toggle "flipping" while authoring a new cycle; observe the sequence it writes; separately click *generate* and observe the dialog BEFORE dismissing it
- **Expected UI**: the toggle writes a doubled `shift_sequence` naming two work shifts (S-012); the generate dialog's `GenerateSummary` preview shows the per-month المطلوব for the range before closing
- **Expected calculation**: `POST /cycles/{CEM-6X1}/generate` → `216h` in the response body, shown before the dialog closes
- **Expected API**: `201`
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 3 (measured: `777,600s = 216h` in the response body before anything closes)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-153 · R-3's pattern registry: scoped by site/department AND period (mandatory), generated/authored badge, duplicates drawer
- **Rules**: M3-R-L4
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-PHOS`
- **Fixture**: R-3's list, no period set
- **Actions**: open R-3 with no period; set a period; open the duplicates drawer
- **Expected UI**: the list is empty/blocked until «الفترة» is set (S-021); a generated/authored badge per row; the drawer's «mark as duplicate of» action (S-026)
- **Expected calculation**: n/a
- **Expected API**: mirrors S-021's `422 PatternScopeRequired`
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 4 (measured: `A3 ≡ A1` listed, marked, `pattern_assignment` count unchanged)
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-154 · Predicted at baseline: R-4's plan-start picker is a HARDCODED two-option list; `boundary_split` renders in FOUR places but never shows the two halves themselves
- **Rules**: M3-R-L5
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-PHOS`
- **Fixture**: R-4's plan-start dropdown
- **Actions**: open the dropdown; count options; separately locate every place `boundary_split` renders
- **Expected UI**: the month strip sourced from `/patterns?period=` totals, never recomputed client-side; the day axis per S-150
- **Expected calculation**: n/a — this is a UI-affordance defect, not a numeric claim; the plan-start restriction and `boundary_split`'s four render sites are structural facts about the screen, not values to compute
- **Predicted at baseline**: the plan-start picker offers exactly TWO options (`2026-01-01`, `2025-10-01`, `R04YearlyPlan.tsx:57-61`) — a yearly plan generated from any OTHER start date is unreachable from this screen, though the API itself has no such restriction; `boundary_split` renders in the pattern-list column, the month-grouping count, a red day-table badge, and the month-strip cell tone — but NEVER the two halves themselves (contrast R-7's «٦+٦» rendering, S-157)
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 1 (measured: `168·168·198·192·198·168·168·186·192·204·174·168` for 2026, 58 six-hour days, all Sundays); `app/test/pages/r04.spec.tsx`'s describe groups (plans never a monthly slice; RTL page LTR axis; boundary-Sunday half-cells + 58/0 counts; month strip states A1/A2's twelve 2026 numbers; slices cut by the server; read-only)
- **Variants**: none beyond those stated
- **Cross-module**: none

### M3-S-155 · R-5's drag-to-split fires `PUT /assignments`; an overlap shows the 409's conflicting segment INLINE, nothing moves — no reason capture on either write (H7)
- **Rules**: M3-R-L6
- **Preconditions**: `FX-ACC` `qa.sitemgr`; `FX-CONTRACTS`(a)
- **Fixture**: R-5's timeline, drag a segment boundary
- **Actions**: drag; confirm the split; attempt an overlapping drag
- **Expected UI**: DS-53 site-colour row-group header; `doSplit()` fires `PUT /assignments` with the pointer-computed date (`splitDateAtPointer` degrades to empty under jsdom — "the real drag belongs to the manual walk"); an overlap's conflicting segment shown inline
- **Expected calculation**: matches S-043's numbers
- **Expected API**: `200`, `outcome:'split'`; both split AND close hardcode `reason:null` — no reason input exists in R-5's state at all
- **Expected DB**: same as S-043
- **Oracle**: `gate.md` §6 item 5 (measured: split + 409, described fully at S-041/S-043)
- **Variants**: if reason-capture is a gate expectation for assignment edits, this screen does not meet it (H7) — the drag GESTURE itself is one of the five unsettled visual claims (S-163); the `PUT` it sends is settled
- **Cross-module**: none

### M3-S-156 · R-6's full flow: scope/date/pattern/rule/reason → preview (cut-over, transition day, Δالمطلوب/Δ`roster_hours`, pay-impact branch, empty re-open list) → confirm enabled ONLY after a preview, posts the preview's id only
- **Rules**: M3-R-L7
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-PHOS`; `FX-CLOCK`
- **Fixture**: R-6's setup form for the G4 case (S-073)
- **Actions**: fill scope/effective-date/new-pattern/rule (pre-filled from the outgoing cycle, S-069)/reason; preview; confirm
- **Expected UI**: the confirm button is DISABLED until a preview exists; confirm posts `{preview_id, reason}` ONLY (`buildPreviewInput`/`R06Flip.tsx:163-167` — no other field travels)
- **Expected calculation**: matches S-073's numbers
- **Expected API**: `201` preview, `201` confirm
- **Expected DB**: as S-063/S-071
- **Oracle**: `gate.md` §6 item 6 (full walk, cross-ref S-061/S-073/S-076)
- **Variants**: ≥44px touch targets on a tablet viewport is one of the five unsettled visual claims (S-163)
- **Cross-module**: none

### M3-S-157 · R-7 renders المطلوب and `roster_hours` SIDE BY SIDE, each with `<WhyThisNumber>`; a face switch; an override day joins `GET /transition-days` for its «٦+٦» halves; NO edit control anywhere — a dedicated test greps for mutation hooks
- **Rules**: M3-R-L8
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-PHOS`
- **Fixture**: R-7 for a contract/period with one transition day
- **Actions**: open R-7; toggle the face switch; inspect the override day's rendering; run `r07-has-no-mutations.spec.ts`
- **Expected UI**: المطلوب/`roster_hours` side by side (S-085); an override day renders «يوم انتقال» with «٦+٦=١٢» READ FROM `GET /transition-days`, because the breakdown's `boundary_split` flag carries no halves of its own (S-072/PD-99)
- **Expected calculation**: matches S-089's breakdown structure
- **Expected API**: R-7 imports EXACTLY `useRequiredHours, useRosterHours, useTransitionDays` — three queries, ZERO mutations; its own docblock: "there is nothing here to save, edit or confirm" (`R07Matloub.tsx:33-34`)
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 items 8–9 (measured)
- **Variants**: the API half of "no edit control" IS settled (both routes are `GET`-only); the RENDERED-fact half is one of the five unsettled visual claims (S-163); a mismatch between the two period-filtered endpoints could silently render «يوم انتقال — جارٍ التحميل…» forever
- **Cross-module**: none

### M3-S-158 · R-8's windows: from/to, scope, pattern (or all), ratio-or-value, both faces; a month strip; the ×0.75 pre-fill
- **Rules**: M3-R-L9
- **Preconditions**: `FX-ACC` `qa.pm`
- **Fixture**: R-8's empty create form (S-103)
- **Actions**: open the form; observe the pre-fill; save a window; observe the month strip
- **Expected UI**: matches S-100/S-101/S-102/S-103/S-105
- **Expected calculation**: n/a
- **Expected API**: `201`
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 9 (measured: Feb 154.5h/Mar 133.5h payroll, both 168.0h billing)
- **Variants**: none beyond S-100…S-105
- **Cross-module**: none

### M3-S-159 · Predicted at baseline: R-9 has NO file-upload or paste control AT ALL — «إعادة استيراد» rebuilds the body from declaration rows ALREADY on the server; the import flow's FIRST MILE (a genuinely new client file) is untestable from the app as wired
- **Rules**: M3-R-L10
- **Preconditions**: `FX-ACC` `qa.entry`
- **Fixture**: R-9's screen DOM
- **Actions**: grep the rendered screen for `type="file"`/`Textarea`/«لصق»
- **Expected UI**: none found; the action button reads «إعادة استيراد»
- **Expected calculation**: n/a — this is a UI-affordance defect (an absent control), not a numeric claim
- **Predicted at baseline**: `importBodyOf()` rebuilds `ImportDeclarationInput` from `current.rows` (already-fetched declaration rows), with `raw_source:{}` — there is no UI path to bring a genuinely NEW client roster file into the system, contrary to spec §4's "(multipart)" claim; the screen exercises preview/confirm as a RE-import of EXISTING data only
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived (`R09ClientDeclaration.tsx:151-175, 271-273`)
- **Variants**: describe groups per `app/test/pages/r09.spec.tsx`: list from `GET /client-roster-declarations`; import previews before writing; mapping is a policy never an inference; the declared-vs-roster gap presented as intentional
- **Cross-module**: none

### M3-S-160 · R-10: declared vs employed per department; the priced column is DISABLED with a phase-7 hint; department filter self-referential (CF-28); default period is today's month, which the seeded department does not have data for
- **Rules**: M3-R-L11
- **Preconditions**: `FX-ACC` `qa.pm`; `FX-DECL`(b)
- **Fixture**: open R-10 with no period set
- **Actions**: observe the default period; set `2026-08` by hand; observe the priced column
- **Expected UI**: matches S-123/S-124/S-126; «الأثر المسعّر» locked with a phase-7 hint (`R10Variance.tsx:117-123, 197-199`)
- **Expected calculation**: n/a
- **Expected API**: as S-124
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 11, §3a item 11
- **Variants**: none beyond S-123/S-124/S-126
- **Cross-module**: none

### M3-S-161 · R-11 is READ-ONLY — only `GET /transition-days` is routed, so there is LITERALLY no edit control to hide (a stronger guarantee than R-7's mutation-hook grep, since no mutation endpoint exists at all)
- **Rules**: M3-R-L12
- **Preconditions**: `FX-ACC` `qa.pm`; a seeded transition day
- **Fixture**: R-11's list
- **Actions**: open R-11; inspect its imports
- **Expected UI**: date, outgoing→incoming, `outgoing+incoming`, rule, flip link; day axis LTR (S-150); R-11 imports EXACTLY `useTransitionDays, TRANSITION_DAY_RULES` — one query, zero mutations; the docblock states no edit/archive/delete control exists because the DB grant does not
- **Expected calculation**: split vs whole-transfer decided from the TWO HALVES, never from `rule_applied` alone (S-072/PD-99)
- **Expected API**: `GET`-only
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 7 (measured: "Only `GET` is routed… there is no edit control to hide")
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: none

### M3-S-162 · A-8's calendar+recognition matrix — never locked at this baseline, since phase 5's accounting-period close does not exist yet
- **Rules**: M3-R-L13
- **Preconditions**: `FX-ACC` `qa.hr`; `FX-HOL`
- **Fixture**: A-8 for 2026
- **Actions**: open A-8; attempt to edit a holiday in a "closed" period (none exists at baseline)
- **Expected UI**: a calendar per year; holiday rows with block/length; the recognition matrix (contracts × holidays) as checkboxes posting `PUT /holidays/{id}/recognition`, `billing_treatment` select per cell; NEVER shown as locked, since no accounting-period close exists at this baseline
- **Expected calculation**: matches S-110…S-117
- **Expected API**: as S-111/S-112/S-113/S-116
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 item 10, §3a item 10
- **Variants**: none beyond S-110…S-117
- **Cross-module**: P-4/P-5 (accounting period close, phase 5)

### M3-S-163 · Five visual claims `gate.md` itself could not settle — this repository has no browser automation at baseline; the FIRST QA module with a live browser walk available should close these (`QA-57`)
- **Rules**: M3-R-L14
- **Preconditions**: UI level (manual or Playwright, per `browser-walk-mechanics`)
- **Fixture**: R-4, R-5, R-6, R-7, R-11
- **Actions**: manually confirm (1) R-4's day axis running LTR inside the RTL page and its boundary Sundays drawn as half-cells; (2) R-5's drag of a segment boundary as a GESTURE (the `PUT` it sends is already settled, S-155); (3) R-6's ≥44px touch targets on a tablet viewport; (4) "no edit control" on R-7 as a RENDERED fact (the API half is settled, S-157); (5) same for R-11 (S-161)
- **Expected UI**: all five confirmed visually
- **Expected calculation**: n/a
- **Expected API**: n/a — these are UI-only claims; `app/test/pages/*.spec.tsx` assert against a STUBBED `fetch` ("the right thing for them to do and not the same statement" per `gate.md`'s own words)
- **Expected DB**: n/a
- **Oracle**: `gate.md` §6 "What the walk could NOT settle" L187-196
- **Variants**: existing `QA-57`, not a new candidate
- **Cross-module**: none

### M3-S-164 · `render.test.tsx` mounts all 81 registered screens bare and stays green — a floor check, not a rostering-specific proof (cross-module M1)
- **Rules**: M3-R-L15
- **Preconditions**: seeded DB
- **Fixture**: `app/test/render.test.tsx`
- **Actions**: run the suite
- **Expected UI**: all 81 screens mount without throwing, including the eleven R-screens and A-8
- **Expected calculation**: n/a
- **Expected API**: n/a
- **Expected DB**: n/a
- **Oracle**: none — spec-derived; M1-R-Q4 (cross-module, referenced) — recorded so the M3 catalog does not re-derive it as if new
- **Variants**: none identified in the sources beyond those stated
- **Cross-module**: M1 (Q4)

---

## M. Historical defects and build-record gaps to regression-test

Each row in `RULES.md` §M is a "the system must not…" regression assertion cross-referencing a fuller rule elsewhere in this file, per `RULES.md`'s own convention for this section. Twenty of the twenty-one rows are satisfied by attaching their id to the `Rules:` line of the scenario that already falsifies the fuller rule (below); only `M21` — the class of "the gate's own wrong golden numbers" — needs its own dedicated falsifier, since no single earlier scenario asserts the CORRECTED reading of all seven corrected clauses together.

| M-id | Fuller rule | Covered by |
|---|---|---|
| M1 | A2 | S-002 |
| M2 | E13 | S-072 |
| M3 | D6 | S-044 |
| M4 | E14 | S-073 |
| M5 | B7/B8 | S-013 |
| M6 | B11 | S-015 |
| M7 | F9 | S-087 |
| M8 | A9/B16 | S-009, S-019 |
| M9 | B15 | S-018 |
| M10 | E19 | S-078 |
| M11 | F13 | S-091 |
| M12 | G11 | S-108 |
| M13 | C12 | S-030 |
| M14 | I2 | S-121 |
| M15 | F2 | S-081 |
| M16 | B12 | S-016 |
| M17 | E18 | S-077 |
| M18 | I9 | S-126 |
| M19 | C8 | S-026 |
| M20 | K6 | S-142 |

### M3-S-170 · Regression class: the gate's own manual/automated checklists contained WRONG golden numbers, corrected in `gate.md` §2a/§3a — a regression-test programme must falsify against the CORRECTED row, never the original claim
- **Rules**: M3-R-M21
- **Preconditions**: `FX-HOL`, `FX-JPMC`, `FX-GAS`, `FX-CLOCK`, `FX-DECL`(b)
- **Fixture**: `gate.md` §2a (L71-87) and §3a (L103-118), all seven corrected rows
- **Actions**: for each of the seven, assert the CORRECTED fact against the current baseline, and separately assert the ORIGINAL claim does NOT hold — a symmetric positive/negative pair per clause
- **Expected UI**: varies per clause (A-8, R-3, R-4, R-6, R-10)
- **Expected calculation**: (1) the May PH block is SIX contiguous days 2026-05-25…30, NOT "2026-05-27 block of 4" (S-114); (2) Golden has NO "Sabreen's personal roster" (S-028); (3) `JPMC-M3` rests on ALTERNATE Fri+Sat PAIRS, not "one non-Friday rest day" (S-017); (4) GAS2's "from 1 June" boundary is UNDATED in the corpus, an inference only (S-046); (5) R-6's pay-impact branch on a freshly-seeded database renders «غير محتسب», NOT «تقديري» (S-076); (6) R-10 against the seed's own department reads `53 declared/0 employed`, NOT "24 declared vs 39 employed" (S-124); (7) toggling A-8's recognition changes NEITHER projection face (S-112)
- **Expected API**: as named in each cross-referenced scenario
- **Expected DB**: as named in each cross-referenced scenario
- **Oracle**: `gate.md` §2a L71-87, §3a L103-118 (T5, all seven rows) — each instance also carries its OWN fuller row elsewhere in this file; this scenario is the single summary assertion for the CLASS of defect, so nobody re-imports the gate's original text as truth
- **Variants**: none — this scenario IS the aggregate of its seven cross-references
- **Cross-module**: none

---

## Index

| Section | Scenarios | Rules covered |
|---|---|---|
| A Shift types | M3-S-001…009 | A1–A9 |
| B Cycles/generator | M3-S-010…019 | B1–B16 (+N2, N3, N4, N7) |
| C Patterns | M3-S-020…034 | C1–C16 |
| D Assignments | M3-S-040…050 | D1–D12 |
| E Flip/transition | M3-S-060…079 | E1–E20 (+N6) |
| F Projections | M3-S-080…095 | F1–F17 (+N1, N5) |
| G Special periods | M3-S-100…109 | G1–G12 |
| H Holidays | M3-S-110…117 | H1–H11 |
| I Declaration/variance | M3-S-120…127 | I1–I10 |
| J Permissions/scope | M3-S-130…139 | J1–J14 |
| K Downstream deps | M3-S-140…148 | K1–K16 |
| L Screens | M3-S-150…164 | L1–L15 |
| M Historical defects | M3-S-170 (+ cross-refs into A–L above) | M1–M21 |

## Candidates for OPEN-QUESTIONS

The eight candidates `RULES.md` raised, each written fully at its primary scenario and cross-referenced from any secondary one:

| Id | One line | Primary scenario | Secondary cross-refs | Pointers |
|---|---|---|---|---|
| `QA-103` | `FR-ROS-6`/v3 item 6 name HR + payroll team as roster/flip authorities; the matrix denies both on `assignment.write` and `flip.confirm` | **S-137** | S-050, S-061 | `docs/requirements.md:137-138`; `docs/second-meeting/…v3.md:53`; `api/test/authz/matrix.ts:1228-1260` |
| `QA-104` | `split_at_handover`'s `cutover_moment` is the OUTGOING shift's own handover (PD-69), against three still-uncorrected sources naming the incoming shift's; `double_shift`/`enforced_rest` set it `NULL` against spec's claimed `00:00` | **S-065** | S-067 | `docs/PRD.md:1272-1273`; `docs/phases/phase-2-rostering/spec.md:177,232`; `packages/contracts/src/rostering/flip.ts:124-126`; `docs/phases/DECISIONS.md:150`; `api/src/operations/rostering/flip/transition.ts:41-45,56-58,194,213` |
| `QA-105` | Whether the PH-adjacent absence reduction applies to the BILLING face of المطلوب is explicitly unsettled | **S-087** | — | `docs/requirements.md:134`; `docs/phases/phase-2-rostering/spec.md:276`; `docs/phases/STATUS.md:1776-1791`; `docs/phases/DECISIONS.md:235` |
| `QA-106` | Tadamon's `T` pattern is 260h (SALARY) or 310h (SITE) for the SAME code; phase 5 resolves it as two DIFFERENT codes (`T`/`TT`) rather than adjudicating | **S-033** | — | `analysis/verification-analysis.md:111,420`; `docs/phases/phase-5-payroll/spec.md:425` |
| `QA-107` | A `split_at_handover` flip onto a rest day of the outgoing pattern (the DEFAULT rule's everyday case) crashes `500`, leaking an internal pattern id | **S-066** | — | `api/src/operations/rostering/flip/transition.ts:222-229`; `flip/preview.ts:211`; `platform/http/error-envelope.filter.ts:104-115` |
| `QA-108` | The FR-ROS-4 absence reduction is structurally unreachable in TWO independent ways — no `AbsenceSource` implementation exists, and `rostering_day()` has no parameter for it even once one does | **S-086** | S-148 | `api/src/operations/rostering/index.ts:81,133-139`; `api/db/migrations/0299_rostering_day_grain.sql:34-76`; `api/src/money/payroll/run/inputs.ts:571-590`; `leave/pay.calculator.ts:77-104` |
| `QA-109` | `threshold_diverges` (the `all_or_prorate` dry-run divergence warning) has no code anywhere, even after phase 5 landed the template it is about | **S-093** | — | `docs/phases/phase-2-rostering/spec.md:323`; `tasks.md:27`; `docs/phases/STATUS.md:162`; `api/src/money/payroll/templates/pay-model/all-or-prorate.ts` |
| `QA-110` | Two GET-list routes accept a raw, unvalidated query record — a malformed `period` surfaces `500`, not `422` | **S-139** | — | `api/src/operations/rostering/transition-day.controller.ts:23-24`; `assignment.controller.ts:28-29`; `variance.controller.ts:27-31`; `docs/phases/CONVENTIONS.md` §4 |

Two new candidates surfaced while writing this catalog, numbered in sequence with the eight above:

| Id | One line | Scenario | Pointers |
|---|---|---|---|
| `QA-111` | Whether editing a cycle definition or a shift type's `handover_moment` AFTER patterns already exist from it changes those already-generated patterns is unstated by any source this lane read — PRD calls a configuration edit "not a data migration" but never says whether it is retroactive | S-011 | `docs/PRD.md` §5.2.1 (the "configuration change, not a data migration" framing); `docs/phases/phase-2-rostering/spec.md` §2.1 (per-`generator_version` idempotency, silent on edit-time behaviour) |
| `QA-112` | Whether `PUT /assignments` is refused, and by what mechanism, for a `valid_from`/`valid_to` outside the employment contract's own `[effective_from, effective_to)` range is unstated — المطلوب/`roster_hours` restrict THEMSELVES to `employed_days`, but the assignment WRITE path's own boundary behaviour is never specified | S-048 | `docs/phases/phase-2-rostering/spec.md` §1.3, §2.2 (silent on this) |

Existing `OPEN-QUESTIONS.md` ids this catalog cross-references without minting new ones: `QA-33` (س6, S-079), `QA-35` (undelivered calendar, S-115), `QA-53` (س7 residue, S-107), `QA-57` (unsettled visual claims, S-163), `QA-67` (BR-20 declared day, S-018/S-143), `QA-68` (seed's raw-SQL declaration row, S-121), `QA-74` (superseded perf baseline, S-095/S-016), `QA-90` (the matrix has no customer source, S-116/S-122/S-130…S-139).

---

**142 scenarios.** Scenarios whose *Predicted at baseline* differs from the expected result (the first ones to run): **M3-S-007, M3-S-008, M3-S-009, M3-S-018, M3-S-019, M3-S-028, M3-S-046, M3-S-066, M3-S-075, M3-S-076, M3-S-086, M3-S-093, M3-S-114, M3-S-117, M3-S-124, M3-S-137, M3-S-139, M3-S-148, M3-S-154, M3-S-159** — plus the candidates `QA-103`…`QA-112` above and the existing unresolved rule questions this lane cross-references (`QA-33`, `QA-35`, `QA-53`, `QA-57`, `QA-67`, `QA-68`, `QA-74`, `QA-90`).
