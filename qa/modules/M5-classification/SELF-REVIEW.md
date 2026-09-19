# M5 — self-review against every mapped source

Baseline: **`QA-BASELINE-1`** (`8010a27`, see `qa/BASELINE.md`). Drift measured at the start of this module: HEAD `9182f11` is 13 commits past the baseline and **no classification file differs** (`git diff 8010a27 9182f11 --stat` over `api/src/operations/classification`, `packages/contracts/src/classification`, `api/db/migrations`, `api/test/gates/p4`, `api/test/cases/d`, `api/test/operations/classification`, `inv-01`/`inv-16`, `docs/phases/phase-4-classification`, `docs/requirements.md`, `docs/PRD.md`, the T-1/T-4/T-7 pages and specs, `api/src/money/payroll/run/inputs.ts`: only `docs/phases/DECISIONS.md` +7 lines, PD-420…PD-426, none a classification decision). Every pointer in this module was read in a detached worktree at `8010a27`; they hold at HEAD too, but the baseline of record does not move.

Method: one session (Opus 5) did the reading, the rule inventory, the scenarios and this review itself — no relay lanes were dispatched (the Kimi/Sonnet lane machinery M3 used was not needed for a module whose code surface is one directory of 25 files and whose T1 oracle is five already-extracted JSON grids). Every source `qa/SOURCE-MAP.md` §D5 lists was opened at the baseline; the code was read directly (the runner in its critical regions, the six engine files in full, the controller, the contracts, the seven templates, the seven migrations' constraints, the seeds, the three screens' classification parts, the coverage reader, the payable gate, payroll's rollup and holiday allowance) rather than through a sibling lane's code-surface document. The five corpus grids were profiled by script (157 rows, the `(R, A)` shape counts in `RULES.md`'s legend) and the D1/D2/D3/D4/D5/D7/GAS/Phosphate oracle numbers were re-derived from the JSON by this lane, not copied from the case specs. Nothing was run: no vitest, no seed, no browser, no workbook opened (`openpyxl` is absent from every system python here — memory note).

Mechanical checks (script over the two files, run after the repairs in §0):

| # | Check | Method | Result |
|---|---|---|---|
| (a) | Every `M5-R-` id in `RULES.md` appears in ≥ 1 `**Rules**:` line of `SCENARIOS.md` | 166 ids extracted from the rule tables; the union of every `- **Rules**:` line's ids (141 lines) diffed against it | **0 orphans** after the repair in §0 (14 before it) — A 14, B 6, C 18, D 14, E 13, F 12, G 16, H 10, I 12, J 9, K 14, L 10, M 12, N 6 |
| (b) | Every `M5-R-` id cited in `SCENARIOS.md` exists in `RULES.md` | same two sets, opposite direction | **0 dangling** |
| (c) | Every scenario has the eleven always-present labels (`Rules`, `Preconditions`, `Fixture`, `Actions`, `Expected UI`, `Expected calculation`, `Expected API`, `Expected DB`, `Oracle`, `Variants`, `Cross-module`) | regex on the exact label text per scenario block | **141 / 141** complete |
| (d) | Scenario ids unique and ascending | 141 `### M5-S-nnn ·` headings | unique, strictly ascending; the decade scheme §0 states (A 001–012 … N 141–144), with §G ending at 091 (092 unused — §0's text corrected in §0 below) |
| (e) | No `Expected *` line blends a prediction | grep `\*\*Expected[^*]*\*\*:.*(PREDICTED|Predicted)` | **0** — every prediction sits under its own `Predicted at baseline` line (32 scenarios carry one; 31 differ from their expectation, M5-S-046's agrees) |
| (f) | Every `M5-S-` id referenced anywhere in the two files exists | all `M5-S-\d{3}` and short `S-\d{3}` tokens | **0 dangling** after two repairs (§0) |
| (g) | Every M1/M3 cross-reference resolves | `M1-S-`, `M3-S-`, `M1-R-`, `M3-R-` tokens against those modules' files | **0 missing**; one wrong M1 section letter fixed (§0) |
| (h) | Every T1 oracle `RULES.md` names appears in ≥ 1 scenario's Oracle field | the five grids, the two units without grids (Golden, Maint), the five authored fixtures, X5 §0.2's GAS recomputation, the JPMC eight rows, the Phosphate Sundays, the shutdown's empty grid | **0 missing** — grid: S-001/002/003/005/007/008/031/046/050/058/065/120–124/130; unit: S-125/126; authored: S-014/020/021/022/030/040/041/042/043/066/068/140; GAS X5: S-122/129; JPMC: S-046/123; Sundays: S-008; shutdown: S-014/143 |

## 0. Repairs made before this review

1. **Fourteen orphan rules** (D13, E8, E12, F8, F10, G5, I10, J1, L2, L8, L9, L10, N3, N4) were attached to the scenarios that already exercised them by adding the id to those scenarios' `Rules:` lines (S-041, S-036/S-057, S-085, S-065, S-076/S-141, S-115, S-110, S-138, S-010/S-077, S-064, S-038, S-143, S-107) — no rule was deleted and no scenario invented to absorb one.
2. **Scenario ids in `RULES.md`** were renumbered once, before the catalog was written, from a draft scheme to the final decade scheme (a placeholder pass: `M5-S-047→069`, `067…070→079…082`, `071→083`, `074→084`, `079→085`, `080→086`, `081→087`, `085→103`, `088→116`, `089→135`, `090→112`, `091→113`, `093→114`, `100→142`) so the two files never disagreed.
3. **Two stale ranges** in `SCENARIOS.md` §0 and the checklist said §G ran to 092; corrected to 091.
4. **Seven PRD §4.3 row pointers** (`ot_authorization`, `rest_day_multiplier`, `qualifying_day`, `midnight_ph`, `billing_ot`, the `bucket_source` note) and one runner line (`L936→L938`) were re-verified by grep and corrected — the first draft had derived them from a grep with a one-line offset.
5. **One M1 section letter**: `M5-R-L9` cited `M1-R-C*` (templates) for the permission law; corrected to `M1-R-J*` (authorisation).
6. **M5-S-036**'s variant sentence on a person-scope PH multiplier was rewritten — the draft contradicted itself mid-sentence.
7. **M5-S-041**'s NULL-gate variant was rewritten to state the reader's actual predicate (`gate !== null AND entry_date < gate`) instead of paraphrasing its comment.

## 1. Coverage by source

Rows follow `qa/SOURCE-MAP.md` §D5 and `RULES.md`'s own `## Sources read` table; each source was re-opened at the baseline and at least one of its statements traced independently against the rule and scenario that cite it.

| Source | What it states about M5 | Rules | Scenarios | Status |
|---|---|---|---|---|
| req §4.4 L165–188 (BR-1 identity, multiplier table, BR-5a) | The identity; the per-type matrix; the mandatory per-occurrence choice; the reverse orientation | A1, A2, C1, C7, E1 | S-001, S-020, S-022, S-030, S-056 | covered; **verified directly** — the table's five rows (monthly 1.00/1.25/1.50/1.50/allowance; shifts …/1.25/1.50/—; daily hourly/per-site/plain/—) are quoted in M5-R-E1 exactly; «A choice is mandatory at every occurrence» L186 verbatim in M5-R-C7 |
| req §5 BR-1, BR-2, BR-3, BR-5, BR-5a, BR-20, BR-21, BR-25 (L291–332) | the eight rules this module owns | A1, E1, E7, A14, C1, B1, D6, E8 | S-001, S-056, S-061, S-011, S-020, S-014, S-046, S-036 | covered; **verified directly** — BR-20 is at L332 (after BR-25, L331), exactly as `RULES.md` cites; BR-21's «classification still records the hours» is M5-R-D6's text |
| req §7-1 continuity hard block L356; §8 «reclassifications … logged decisions» L376 | the block; the override doctrine's reach into classification | A2, K5 | S-093, S-139 | covered; the override question is `QA-131` |
| req §9.1 parameter matrix L390–417 | «1.5/1.5 monthly; 1.25/1.5 shifts; 1/— daily»; «site default + mandatory per-occurrence choice»; the qualifying-day threshold | E1, E4, C13, E6 | S-059, S-028, S-060 | covered; **verified directly** — L397's exact string reproduced in M5-R-E4 |
| req §10 Group D D1–D7 (L510–516) | the seven case-bank rows | K1, K2, K5, K7, K8, K9 | S-050, S-065, S-123, S-057, S-058, S-061, S-130 | covered; **verified directly** — D2's «never customer-confirmed» is quoted in M5-R-K2/S-065; D7's «a dead branch ⇒ type semantics are per-site» underlies A7 |
| req §10 C3, C5, C6 (L497–500), E2/E12 (L523, L533), L1 (L609) | the month-end crossings; the 24 h loops; Hussam's stacking; GAS's no-lump; the header swap | A14, C17, F3, A9, K13, K14 | S-011, S-012, S-032, S-133, S-116 | covered |
| req FR-EMP-15/16 (L110–111), FR-EMP-11 (L119), FR-ATT-4/6/9/12/14 (L153–162), FR-FRI-4/7/11 (L197–204) | the person-day layer; the exempt cohort; entry day; authorisation; alerts; rounding at pay time; qualifying day; allowance stacking; two-level holidays | F1, E13, A14, D1, F3, A3, E6, A9, A10 | S-065, S-062, S-011, S-040, S-066, S-001, S-060, S-133, S-009 | covered; **verified directly** — FR-FRI-11's «internal payroll effect (binding) and per-client billing recognition» is what settles `QA-122` against the phase-4 spec |
| PRD §3.2.4 attendance aggregates L426–510 | `attendance_record.out_of_roster`, `payable_seconds`, `overtime_authorization` with `document_key NOT NULL`, the queue kinds | A8, D4, L8 | S-010, S-042, S-077 | covered |
| PRD §3.2.5 L511–545 | the two tables and their comments | H1, H3, F1 | S-093, S-094, S-065 | covered; **verified directly** — the comment «UNIQUE(attendance_record_id)» and «midnight_split_source ∈ {overtime_first, basic_first}» match 0400's constraints |
| PRD §3.3 INV-1/4/7/9/16/21/22 | the invariants this module enforces or consumes | A2, A6, I6, E7, D1, A5 | S-093, S-007, S-102, S-061, S-040, S-127 | covered; **verified directly** — INV-16's narrowing note (the flat 1.00 vs 1.75 warning) is M5-R-E7's text |
| PRD §4.3 template rows L1040–1073 | the seven kinds' defaults and vocabularies | B2, C13, D3, E1, E6, C8, L6, E13 | S-028, S-043, S-060, S-029, S-137, S-062 | covered; **verified directly after repair** — every row pointer re-grepped (`ot_authorization` L1050, `rest_day_multiplier` L1052, `qualifying_day` L1056, `midnight_ph` L1062, `billing_ot` L1064, `queue_sla` L1067, the `bucket_source` note L1073) |
| PRD §5.3.4 rounding, §5.3.5 alerts, §5.3.8 OT authorisation | classification reads rounded seconds; the person-total alerts; the split pseudocode and its three properties | A3, F3, D1, D9 | S-001, S-066, S-040, S-049 | covered |
| PRD §5.4 whole L1492–1596 | the identity, the matrix, BR-5a both orientations, the two layers, concurrency | A1, E1, C1–C8, F1–F5 | §A, §C, §E, §F | covered; **verified directly** — L1541–1555's worked example (8/0/6 vs 6/2/6) and L1557–1568's reverse (8/0/0/6) reproduced in S-020/S-030; L1570 «before close» is the half of `QA-117` the code does not satisfy |
| PRD §5.5.3 holiday allowance L1659–1702 | the allowance reads the PH day's own pattern hours; stacks with worked PH | A9, L3 | S-003, S-133 | covered as a handover; the `ph_allowance` contradiction is `QA-123` |
| PRD §8.2 corpus gate L2375–2417 | row 1 (+385.5 h), row 10 (GAS denominator) as expected deltas | K5, K8, D11 | S-046, S-061, S-050 | covered as framing (the deltas are M6's) |
| v3 ثالثاً 4/6/9, رابعاً (L59–109), appendix L255–272 | the entry-day rule and its PH exception «قيد التثبيت»; out-of-roster not auto-counted; the >16 h alert; the customer's own matrix; «إضافي الشفتات … ÷248» | A14, A8, F3, E1, E7 | S-011, S-010, S-066, S-056, S-061 | covered; **verified directly** — رابعاً item 2's «الراتب ÷ 248» (the customer document still states the ÷248 premium BR-3 overrules) is recorded in M5-R-E7's Notes as the standing contradiction |
| third meeting §1.2 (L23–33), §2.2 (L69–91), §5.1 (L189–194) | the authorisation design incl. the department switch and «على مستوى الموظف والقسم»; the three classification sources; the gate-from date | D1, D3, D9, A12, L6, D2 | S-040, S-043, S-051, S-137, S-041 | covered; **verified directly** — §1.2's «صلاحية الاعتراف: تُعرَّف صلاحية التفويض على مستوى الموظف والقسم» is the source `QA-127` is built on |
| `docs/answers/2026-09-01-review-queues.md` L135–146 | the four profiles as told to the customer (Maint = «شفت ١٢×٢ … عقود شهرية بإضافي»; profiles set «قواعد التقسيم عند منتصف الليل») | E5, C13 | S-059, S-028 | covered; the Maint description is one leg of `QA-116` |
| phase-4 `README.md` (88), `spec.md` (375), `gate.md` (96), `tasks.md` (70), `references.md` skimmed | the whole design and its build record | nearly every rule | nearly every scenario | covered; **verified directly, extensively** — spec §2.3 L180's «**and** one side of local midnight is a recognised PH» (the clause `QA-113` turns on), §2.9 L282's `classification_stale`, §3 L308's «`uniform_by_entry_day` skips §2.3», §3 L311's «each profile carries a value per attendance type», §4 L332's runs list, §2.1 L137's recognition clause — each re-read at its line before being named a prediction |
| `DECISIONS.md` PD-11, PD-13, PD-346…PD-352 (+ PD-12, 121, 122, 126, 146, 165, 183, 185–189, 197, 229, 245, 250, 252, 270, 276, 314, 335, 353) | the phase-4 rulings and the phase-3 rulings classification consumes | B2, D2, F7, C10, C4, D3, E11, F9, … | §M throughout | covered; **verified directly** — PD-348's «a later decision INSERTs a new row carrying a NEW `review_item_id`» is the promise `QA-118` finds unreachable; PD-349's text reproduced in M5-R-C4 |
| `STATUS.md` phase-4 sections (L202–251), P4-T01 (L293–299), open blockers (L1672–1728), carried-forward 35/36/43, «Phase 4 → phase 5» (L2314–2367) | the close-out, Q-P4-2, the seams, the handoff | G8, D2, D4, L1 | S-089, S-041, S-042, S-132 | covered; **verified directly** — the handoff paragraph's «Payroll re-runs classification inside its own transaction with an explicit `rule_snapshot_id`» is what `readRollup` contradicts (`QA-121`) |
| the three phase-4 handoffs (15 Sep, 16 Sep re-run, 16 Sep close-out) | the measured numbers (1.92 h, ±3, 36 · 28.08 · 1.92 · 6, 13.3/14.7 strips, 4,500 ms) and the residues | D13, C12, I6, F9, N1, J5 | S-045, S-036, S-102, S-114, S-141, S-118 | covered; every such number is labelled «measured», never a customer fact |
| X5 §0 (L20–96), X7 §1.1–1.2, §2.2–2.4, §3.3–3.4, §4.1–4.3, §11–§12, VA §10, §13, §19, `05/README.md` «ما ثبت», `07/phosphate/تحقق برمجي.md` §1, the two `.py` classification loops | the ten-times-confirmed identity; the per-site formulas; the JPMC deletion; Golden's deletions; the PH day contributing 0; س1 never exercised | A1, K1–K14, C1, C17 | §K | covered; **verified directly** — X5 §0.2 L88–89's GAS r28 recomputation (`AK=108.04, Basic=92.57, Over-ph=15.47`) matches `grid:05-gas` row 28 exactly; `05/README.md` L44's «1,289 ساعة عُملت فعلاً في أيام PH» and «38 من الـ39 نالوا الاثنين معاً» underlie S-133 |
| the five corpus grids + the five authored fixtures | the T1 and T1-authored oracles | K12, A1, C3, C4, D1, F1 | 17 grid-backed + 12 authored-backed scenarios | covered; **re-derived by script**: shape counts, D1 240/96, D2 248/0 ×2 and النجار 248/248, D3 385.5 (+6), GAS Σ 223.65/83.45/50.12 and r28, Phosphate A1 Sundays 6/6, 6/4, row 30 208/67/52, row 53 zeros — all equal the numbers `RULES.md` §K states |
| `api/test/authz/matrix.ts` L296–301, L412–414, L1355–1404, L1470–1486; `app/src/nav/screens.ts` L101–107 | the two codes, their holders, the three screens' codes | I2, I3, J* | S-100, S-104 | covered; **verified directly** — the deny lists on `run.execute` and the grants on T-1/T-4/T-7 are quoted cell for cell |
| the engine, contracts, migrations, seeds, screens (see `RULES.md` «Sources read») | the baseline's actual behaviour | every `Predicted at baseline` | the 31 predicted-failing scenarios | covered; each prediction names a file:line that was read, not inferred — and the three the tester should treat as most consequential (`QA-113`, `QA-114`, `QA-121`) were each re-read a second time from the code before being written up |
| tests (`scratchpad/p4-test-titles.md`, 192 api `it`s + the six app specs) | what already asserts each rule | the «Existing coverage» column | every scenario names its spec or «—» | covered as intent; **the one thing this pass established about them that the gate did not**: the only runner-level negative control for an ordinary crossing inserts its row directly (`grid-midnight-split.spec.ts` L253–272), so no test would have caught `QA-113` |

## 2. Rules the sources state that the baseline is predicted not to satisfy

`RULES.md`'s closing table (`P1`…`P21`), restated with where each is recorded:

| Id | Why | Recorded as |
|---|---|---|
| P1 | the forward split ignores whether the next day is a PH | S-032 (`QA-113`) |
| P2 | consecutive PH days / rest covers / standard-day nights are outside the second pass | S-031, S-016, S-033 (`QA-114`) |
| P3 | `midnight_ph` admits only its defaults | S-028 (`QA-115`) |
| P4 | `qualifying_day.min_hours_threshold` unrepresentable | S-060 (`QA-115`) |
| P5 | one multiplier per profile; MAINT/GOLDEN PH disabled | S-059 (`QA-116`) |
| P6 | the midnight choice does not block the close | S-029 (`QA-117`) |
| P7 | no HTTP supersession; `DatedRowStarted` | S-034, S-024 (`QA-118`) |
| P8 | classification GETs 403 for T-1/T-4/T-7's roles | S-104 (`QA-119`) |
| P9 | `tags: []` | S-063 (`QA-120`) |
| P10 | payroll reads stored rows; no pricer; no `classification_stale` | S-089, S-132, S-036 (`QA-121`) |
| P11 | recognition is not a classification input | S-009 (`QA-122`) |
| P12 | `ph_allowance_seconds` dead and 0 on a worked PH | S-133 (`QA-123`) |
| P13 | T-7 auto-reason, no note, unreachable lock | S-039 (`QA-124`) |
| P14 | the delta against `basic_hourly` | S-036 (`QA-125`) |
| P15 | withheld out-of-roster classifies with 0 | S-010 (`QA-126`) |
| P16 | authorisation policy on department only | S-051 (`QA-127`) |
| P17 | statutory bound constant; no week; halted rows drop | S-072, S-073 (`QA-128`) |
| P18 | `+03:00`; wall-clock vs payable | S-038 (`QA-129`) |
| P19 | runs list absent | S-106 (`QA-130`) |
| P20 | SHD standard day only in the draft profile | S-014 (`QA-67` update) |
| P21 | synchronous run; no SSE consumer | S-107 (`QA-130`, `QA-92`/`QA-51`) |

Plus five predictions that ride existing ids without a P-row: S-083 (no run action on T-1), S-087 (the un-enveloped 500, `QA-80`), S-015 (`RangeError` on a fractional standard day, `QA-80`), S-118 (English trace labels — the close-out's own residue), S-119 (the grid's `midnight_split` on an ordinary night, a consequence of P1).

## 3. Evidence gaps (what no source answers)

1. **The midnight/PH case has no customer instance at all** — every number in §C is the PRD's own arithmetic (`origin: authored`, the build's word); the population where it will occur (24/7 mirrored crews) has machine evidence only for Phosphate July, a month without a PH. The first real PH-eve night at Phosphate will be the first observation.
2. **Consecutive PH days, rest-cover nights and standard-day nights** are unstated by every source (`QA-114`); the six-day May block is the only corpus PH run, and its GAS/Maint nights are totals-only.
3. **The weighted-hours delta** has three candidate definitions and no customer number (`QA-125`).
4. **A PH day's carried roster hours** are a design fact (PD-349/PRD-INV-22) with neither a workbook witness nor a counter-witness — every corpus PH cell is `roster_hours: null` (M5-R-K3, S-127).
5. **The person-day statutory layer** (248 h for عتويل) is design, «never customer-confirmed» (req D2); the weekly 48 h bound Art. 57 names is computed nowhere (`QA-128`).
6. **Six corpus units have no extracted grid** (Golden, Maint, Tadamon, Cementra-07, AMCO, Shutdown) — Maint, the strongest PH witness, can be falsified only against report totals (S-125); the shutdown has no classification to compare with at all.
7. **The ordinary-night negative control was never run through the runner** by any test (S-032's whole point) — the 15-Sep walk's «0 opened items» on 237 August records is the only observation that could refute P1, and its department's shift mix is unrecorded.
8. **Which reading of the JPMC seven** (policy: `overtime_eligible = false`, or error: eligible) the corpus gate uses is M6's; both readings classify identically (S-046).
9. **What "authorised" means on an ineligible contract's OT** (`contract_not_eligible` yields authorised = ot) — unstated (`QA-127`).
10. **The MAINT profile's identity** — three incompatible descriptions (`QA-116`), and the customer never signed any profile's values (M1's `QA-90` extends to every multiplier here).
11. **Who runs the classification for an imported month, and when** — no screen, no job, no runbook (S-083; the T-1 action gate §3 item 1 assumes does not exist).
12. **`rounding.applied_at = per_month_total`** (DD-16's alternative) would make per-day `payable_seconds` and the month's classified total disagree by up to ±3.25 h — how classification (per day) and a month-total rounding coexist is unstated by any source; M4 owns DD-16, M5 records the seam (`M5-R-A3`).
13. **The `holiday_change` trigger for a calendar edit** (create/archive) is routed through the rostering refresh queue; a recognition edit through its own hook — whether a holiday's `billing_treatment` edit fires anything is unstated (it changes no classification input either way).

## 4. Contradictions

The nineteen new ids `QA-113`…`QA-131` are tabulated in `RULES.md` (the closing candidates table, both pointers each) and appended to `qa/OPEN-QUESTIONS.md` §J; the five existing ids sharpened (`QA-15`/`QA-51`, `QA-67`, `QA-80`, `QA-92`, `QA-94`) carry an `(update)` row there. The three this review ranks highest for the owner:

- **`QA-113`** — a spurious holiday bucket and a critical queue item on every ordinary night shift. Money at every 24/7 site once payroll prices the stored rows (which it does, `QA-121`).
- **`QA-121`** — payroll prices whatever `day_classification` holds, never re-classifying under its snapshot; an unclassified or half-halted month prices as zero hours with no halt naming the cause.
- **`QA-119`** — the people T-1 and T-7 were built for cannot read the classification those screens show, and the one role that can decide the midnight choice cannot open the screen where it is decided.

**Existing ids this module confirms without sharpening** (cross-referenced, no update row): `QA-14` (the P6–P8 codes absent from the matrix — classification's two codes ARE in it), `QA-35`/`QA-63` (the seeded May calendar lacks 05-26 — S-031 has to build its block on 27–30 or a corrected calendar), `QA-65` (the gate date's two homes — the per-day reading is what classification implements, S-041), `QA-69` (no overlap constraint on authorisations — S-042's ceiling clamp is the classification half), `QA-71` (the vacuous `inv-09-grid-totals` — S-135's absence predicate is the row it needs), `QA-76` (two extraction paths — S-125), `QA-90` (no customer source for the grid — S-100/S-104), `QA-95` (the 404 envelope code — S-101/S-106), `QA-102` (the dependency law's single check — S-098).

**A finding about an existing MODULE's row, flagged rather than silently accepted**: M3-S-143's third clause («`client_holiday_recognition` decides whether a PH is a PH FOR THAT CONTRACT before classification runs») is contradicted by the code's own comment, by FR-FRI-11 and by `holiday.ts`'s header, and — more tellingly — by M3's own M3-S-112 («recognition changes NEITHER projection face»). The clause came from phase-4 spec §2.1 L137, which is the stale text; `QA-122` records it. M3's row is not edited here (outside this module's files); the M3 owner should strike the clause when the baseline is re-frozen.

## 5. Predicted-failing at the baseline (run first)

The thirty-one scenarios `SCENARIOS.md`'s closing line names, in the order to run them:

| Scenario | Prediction | Root pointer |
|---|---|---|
| M5-S-032 | an ordinary night is split 6 h into holiday with a critical choice item | `runner.ts` L1252–1275 |
| M5-S-031 | a night inside the PH block classifies 6 h as basic | `runner.ts` L1252–1256; `second-pass-midnight-ph.ts` L105–113 |
| M5-S-028 | `basic_first` / `uniform_by_entry_day` refused at rule save | `midnight_ph.ts` L11–12 |
| M5-S-060 | `min_hours_threshold` refused at rule save | `qualifying_day.ts` L10 |
| M5-S-059 | a monthly worker at Phosphate resolves rest 1.25; Maint's PH disabled | `rule-parameters.ts` L161–170 |
| M5-S-029 | the close proceeds over an undecided midnight choice | `queue_sla.ts` L87–93 |
| M5-S-034 | a settled decision cannot be corrected over HTTP | `midnight-decision.service.ts` L230–239; `runner.ts` L1314 |
| M5-S-104 | 403s for the site roles on T-1's reads; hr decides without T-7 | `matrix.ts` L1474–1486 vs `screens.ts` L101–107 |
| M5-S-063 | a tag-targeted rule never matches | `runner.ts` L1477 |
| M5-S-089 | payroll prices the stored (v2) row; no `payroll_run` classification run | `inputs.ts` L508–560 |
| M5-S-009 | recognition changes nothing (the spec's clause is stale) | `classification.module.ts` L154–160 |
| M5-S-133 | `ph_allowance_seconds` 0 on a worked PH; unread by payroll | `roster-comparison.ts` L64; `holiday-allowance.ts` L149 |
| M5-S-039 | the first reason code posted unchosen; `note: null` | `MidnightPhChoice.tsx` L111, L131 |
| M5-S-036 | delta ±3, not 1.5 | `second-pass-midnight-ph.ts` L204; `multipliers.ts` L141 |
| M5-S-010 | an unaccepted out-of-roster row carries 0 s | `payable.service.ts` L360 |
| M5-S-051 | a person-scope authorisation policy never resolves | `overtime-coverage-reader.ts` L131–141 |
| M5-S-072 | no statutory parameter; no weekly bound | `runner.ts` L157 |
| M5-S-073 | a halted contract's hours vanish from the person-day; the alert closes | `person-day.ts` L563–590 |
| M5-S-038 | a payable below the in-PH segment skips the split silently; `+03:00` | `runner.ts` L1264–1275 |
| M5-S-106 | `GET /classification/runs` 404 | `classification.controller.ts` L145–160 |
| M5-S-014 | an unassigned SHD day is rest-day work on the seed | `p1/org.ts` L60–64; `site-profiles.ts` header |
| M5-S-107 | synchronous; no status-bar consumer | `classification.controller.ts` L63–92 |
| M5-S-024 | 409 `DatedRowStarted` ×3 | `midnight-decision.service.ts` L223, L234, L258 |
| M5-S-087 | a pre-window manual run is an un-enveloped 500 | gate re-run L54–57; `runner.ts` L1774–1780 |
| M5-S-015 | `RangeError` on a four-decimal standard day | `runner.ts` L938 |
| M5-S-016 | a standard-day night into a PH is never split | `runner.ts` L1239 |
| M5-S-033 | a rest-cover night into a PH is never split | `runner.ts` L1252–1256 |
| M5-S-083 | no run action on T-1 for an imported month | 15-Sep review item 1 |
| M5-S-118 | English trace step labels | close-out item 2 (a) |
| M5-S-119 | an ordinary night's grid cell carries a `midnight_split` | consequence of P1 |
| M5-S-132 | an unclassified month prices as zero hours, no halt | `inputs.ts` L508–560 |

## 6. Cross-module scenarios deferred explicitly

| What M5 hands over | Consumer | Scenario | What the consumer must assert |
|---|---|---|---|
| Six buckets per contract-day in seconds, the authorised/unauthorised halves, `qualifies_as_worked_day`, `roster_day_kind` — as STORED rows | M6/M7 Payroll (D6) | S-089, S-132, S-138 | Either re-run classification under the snapshot (spec §2.9) or state that stored rows are the contract; halt on an unclassified contract-period; count the 6 h Sunday as a qualifying day |
| `ph_allowance_seconds` is not the allowance | M6 (D6) | S-133 | The allowance reads pattern seconds and stacks on worked PH; decide whether the column stays on T-1 |
| The person-day current rows for SS day counting and INV-12 | M7 (D6) | S-136, S-070 | `COUNT(DISTINCT entry_date)` over rows with hours / a day-kind predicate, never a numeric zero; current rows only |
| `flat_cycle` reads `classification_source.standard_day_hours` | M7 (D6) | S-134, S-017 | ÷12 vs the 10 h roster — which number the shutdown pays by |
| Close-blocking kinds: `unauthorised_overtime` yes, `midnight_ph_choice` no | M7 / M8 (D6/D7) | S-029, S-049 | The blocking list P-11 shows; whether the owner wants the midnight choice blocking |
| Hour-class overrides live on payslip lines | M6 (D6) | S-139 | An hours override on the OT line with the correct unit (PD-405/PD-411) |
| The absence predicate for `exceptions_only` reads the zero row | M4 Attendance (D4) | S-135 | The grid filter's source (PD-245) |
| Withheld out-of-roster payable, the pairing instants, `times_unknown`, PD-276's rejected records, the phase-3 alerts | M4 (D4) | S-010, S-074, S-071, S-077 | The payable gate's semantics; that every writer's hook fires |
| The gate date on `legal_entity` per day, not per period | M4/M7 | S-041 | Phase 5's per-period reading is dead (`QA-65`) |
| The employee roster is the only roster classification reads; the declaration is D4's variance | M3/M4 | S-131 | T-13/T-14's comparison; BR-24's gap priced by phase 7 |
| The PH day carries its converted seconds; recognition is billing-only | M3 (D3) | S-127, S-009 | M3-S-143's recognition clause struck at the re-freeze |
| Tags on the rule subject | M1 (D0) | S-063 | Every engine's subject builder loads dated memberships |
| The permission grid vs the screens' audiences | M1 (D0) | S-100, S-104 | A read-only classification code, or the screens' codes widened — the owner's grid decision (`QA-90`) |
| The classification sources phase 7 registers; `billing_ot` mirrors the output | Billing, phase 7 (D9) | S-137 | AMCO's checkout bands and Friday-as-holiday as rows, the guard common to all |
| `+03:00` vs IANA; the envelope for Nest-native 404s; SSE without a consumer | M1 (DX) | S-038, S-101, S-107 | `QA-94`, `QA-95`, `QA-15`/`QA-51` |

## 7. What this module deliberately did not do

- Did not run `pnpm test`, `pnpm gate:phase 4`, `pnpm perf`, `pnpm db:seed`, any vitest, any browser, or any workbook — every «Expected API/DB» line and every prediction is a reading of source text and static code at `8010a27`. Whether the 45 phase-4 spec files are presently green is unestablished by this lane (the close-out says they were at `c5bd8be`).
- Did not open a single `.xlsx`; every T1 number comes from the five committed grids (re-derived by script), the verification units' reports, `analysis/*.md`, or the authored fixtures — the workbooks are not committed and `openpyxl` is unavailable here.
- Did not read `runner.ts` in full (2,236 lines): the regions read are listed in `RULES.md` «Sources read»; the rest (persist plumbing, preload, statement batching) was grepped for the facts cited. The three consequential predictions (`QA-113`, `QA-114`, `QA-121`) were each read twice at their lines.
- Did not read `trace-builder.ts`, `summary.query.ts`, `day.query.ts`, `triggers.ts`, `roster-refresh-drain.ts` beyond grep — the trace shape and summary rules rest on the spec, the contracts and the specs' titles.
- Did not verify the 15-Sep walk's August department composition — the one observation that could refute P1 (S-032's variant (b)) is recorded as such, not resolved.
- Did not resolve any of `QA-113`…`QA-131`, the M3-S-143 clause, or the profile-identity question — all recorded, none adjudicated.
- Did not touch `qa/modules/M1-*`, `qa/modules/M3-*`, `qa/QA-MASTER.md`, `qa/SOURCE-MAP.md`, `qa/COVERAGE-PLAN.md`, or any file outside this module's directory, `qa/OPEN-QUESTIONS.md` §J, `qa/STATE.md` §0/§9 and the drift row in `qa/BASELINE.md`.
- Did not modify product code, tests, docs, or the baseline worktree.
