# M4 — self-review against every mapped source

Baseline: **`QA-BASELINE-1`** (`8010a27`, see `qa/BASELINE.md`). Drift measured at the start of this module (18 Sep 2026): HEAD `9182f11`, 13 commits past the baseline; `git diff 8010a27 9182f11 --stat` over every attendance path (`api/src/operations/attendance`, `api/src/surfaces/sync`, `packages/contracts/src/attendance`, `api/db/migrations`, `api/test/gates/p3`, `api/test/cases/c`, `api/test/cases/l`, `inv-07/18/21`, `docs/phases/phase-3-attendance`, `app/src/pages/attendance`, `app/src/pwa`, `app/src/api/attendance*`, the T page specs, `app/test/pwa`, `docs/requirements.md`, `docs/PRD.md`, `api/db/seed/p3`, `packages/seed-data/src/attendance.ts`, A-15/A-17/A-20, the three ops docs, `matrix.ts`) shows **two files, neither an attendance rule**: `api/test/authz/matrix.ts` (+11/−1, `payroll.override.read`, PD-425) and `api/test/gates/p3/seed-idempotent.spec.ts` (+9/−3, `seedAll({walk:false})` from P5-T30a). Every pointer in this module was read in a detached worktree at `8010a27`; they hold at HEAD, but the baseline of record does not move. The working tree at the close carried the concurrent payroll session's uncommitted changes (`all-or-prorate.ts`, `pay_model.ts`, corpus units/out) — none under an attendance path; M4 read the committed baseline only.

**6 Oct 2026 addendum (OD-6 / PD-697 and PD-619):** baseline predictions below remain historical. The current attendance/payroll default uses exact integer seconds, so the C5 person-day alerts retain their corpus margins (`QA-137` closed). Payroll `priceWindowRollups` now consumes explicitly configured `per_month_total` rounding (`QA-135` closed); quarter-hour rounding remains an explicit policy.

Method: one session (Opus 5), no relay lanes — as M5. The orchestrator read every D4 source itself (requirements §4.3/§7/§8/§10 C+L, PRD §3.2.4/§3.5/§4.3/§5.3/§5.4.5/§6.4/§6.4.1/§7.1/§7.2, v3 ثالثاً, the third meeting's attendance sections, the review-queues answer, the T-2 mockup, the phase-3 spec and gate in full incl. §2a/§3a, 241 phase-3 PDs as one-liners with ~60 in full, the STATUS gate run and every wave's «recorded, not fixed» paragraph, carried-forward 31–51, the three ops docs, the two fingerprint units' docs and their pairing functions, X7 §7–§8), then read the ENGINE directly (the pairing state machine and the pairing service in full, the cleaning engine's rule walk, resolution, attribution, record-upsert, the payable fold, the alert branches, the manual-entry refusals, the paste verdicts, `deriveDayKind`, the grid's group builder, the offline composition, the sync replay predicates, the queue actions and the escalation job, the pull/health branches, every controller's decorators, the enums, the CHECK/INDEX/TRIGGER list of 0300–0310, the matrix block, the seeds' gate date and estate) — per M5's lesson that a spec clause with no implementing branch is visible only by reading the function. Nothing was run: no vitest, no seed, no browser, no workbook.

Mechanical checks (script over the two files, run after the repairs in §0):

| # | Check | Method | Result |
|---|---|---|---|
| (a) | Every `M4-R-` id in `RULES.md` appears in ≥ 1 `**Rules**:` line of `SCENARIOS.md` | 181 ids extracted from the rule tables; the union of every `- **Rules**:` line's ids (228 lines, `M4-R-T1…T13` expanded) diffed against it | **0 orphans** after one repair (`M4-R-H6` attached to S-215) — A 14, B 7, C 7, D 9, E 5, F 12, G 11, H 6, I 8, J 8, K 6, L 4, M 8, N 3, O 14, P 8, Q 7, R 14, S 10, T 14, U 6 |
| (b) | Every `M4-R-` id cited in `SCENARIOS.md` exists in `RULES.md` | same two sets, opposite direction | **0 dangling** |
| (c) | Every scenario has the eleven always-present labels (`Rules`, `Preconditions`, `Fixture`, `Actions`, `Expected UI`, `Expected calculation`, `Expected API`, `Expected DB`, `Oracle`, `Variants`, `Cross-module`) | regex on the exact label text per scenario block | **228 / 228** complete |
| (d) | Scenario ids unique and ascending | 228 `### M4-S-nnn ·` headings | unique, strictly ascending; the decade scheme §0 states — A 001–014 (14) · B 015–024 (10) · C 025–030 (6; 031–034 unused) · D 035–050 (16) · E 051–060 (10) · F 061–078 (18) · G 079–094 (16) · H 095–106 (12) · I 107–118 (12) · J 119–125 (7) · K 126–133 (8) · L 134–139 (6) · M 140–157 (18) · N 158–165 (8) · O 166–182 (17) · P 183–190 (8) · Q 191–200 (10) · R 201–212 (12) · S 213–222 (10) · T 223 (1) · U 224–232 (9) |
| (e) | No `Expected *` line blends a prediction | grep `\*\*Expected[^*]*\*\*:.*[Pp]redicted` | **0** — every prediction sits under its own `Predicted at baseline` line (35 scenarios carry one — 26 this module's own, 2 recording two readings, 7 restating the known RED items) |
| (f) | Every `M4-S-` / short `S-nnn` id referenced in either file exists | all tokens | **0 dangling** after two repairs (§0) |
| (g) | Every M3/M5 cross-reference resolves | `M3-S-`, `M5-S-`, `M3-R-`, `M5-R-` tokens against those modules' files | **0 missing** (M3-S-140/141/142; M5-S-010/041/042/046/047/051/053/065/069/071/073/074/077/089/119/135/136; M5-R-C5/F3/G3/L4/L8) |
| (h) | Every T1 oracle `RULES.md` names appears in ≥ 1 scenario's Oracle field | the four corpus fixtures, the two units' ledgers, the Phosphate cells, the Tadamon rows, the workbook facts (عتويل, the 24 h loops, row 53/42), the AMCO C10 cells | **0 missing** — `transaction-july`: S-001/002/004/005/008/016/020/022/025/026/030/036/038/039/040/043/097/170/175/202/204; `filo-aug`: S-005/007/010/017/026/114/203; `phosphate-july-cells`: S-045/061/183/205/208; `tadamon`: S-021/206; unit ledgers: S-027/035/041/050/207/210/211; workbook: S-052/166/173/183 |

**Oracle tally over the 228 scenarios**: 31 `T1 corpus` (a committed fixture's own ledger) · 10 `T1 unit` · 4 `T1 workbook` · 15 `T1 other` (a corpus fact cited through X7/VA/the ladder) · 8 `T1-negative` (the corpus proves the rule does not exist — rounding, grace, the two-site day) · 6 measured (gate-walk numbers, drift detectors) · 17 meeting-derived · 5 build-authored (the permission grid) · 2 computed (the travel matrix) · 1 design · **129 spec-derived**. The proportion is the domain's: the verification units are evidence EXTRACTORS for punches and pairs; every layer above the pair (rounding, grace, discretion, authorisation, queues, sync, screens) has no customer number at all (VA §19 — س1/س2 «never exercised by any script»).

## 0. Repairs made before this review

1. **One orphan rule** (`M4-R-H6`, the phase-3-vs-phase-4 alert handover) attached to `M4-S-215`, which already stated the seam — no rule deleted, no scenario invented.
2. **The coverage checklist's C range** named the decade's last number as its upper bound; the section holds six scenarios (025–030) and the check flagged the unused number as a dangling reference; corrected to `S-025…S-030` (the §0 numbering keeps the decade `025–034` and says unused numbers are allowed).
3. **`RULES.md` §T's PD-284 row** pointed at `M4-S-018` (the department-string scenario); the staged-bootstrap scenario is `M4-S-019` — corrected.
4. **Four scenarios whose closing line named them predicted-failing carried no `Predicted at baseline` line** (S-041, S-055, S-081, S-085) — the line was added to each with its file:line, and the closing count corrected from «thirty-four» to thirty-five with the three sub-groups stated.
5. **Two verification-unit line pointers** (`Transaction_July_2026.py` L416/L418 for the `0 <` gap and the `pending[-1]` fallback) were off by three lines against the baseline file (the real lines are L421/L422) — corrected in `M4-R-D1` and the `QA-132` row; the spec pointer for `pending[0]` corrected from L290 to L289. Found by the 24-pointer spot-check below; 23 of 24 reproduced exactly on the first pass.

## 1. Coverage by source

Rows follow `qa/SOURCE-MAP.md` §D4 and `RULES.md`'s own «Sources read»; each source was re-opened at the baseline and at least one statement traced independently against the rule and scenario that cite it.

| Source | What it states about M4 | Rules | Scenarios | Status |
|---|---|---|---|---|
| req §4.3 FR-ATT-1…14 (L144–163) | the two ingestion interfaces, cleaning, the entry day, the four keys + geography, out-of-roster, sheets, cadence, alerts, devices, the source flag, the two layers, rounding/grace/discretion, mixed sources | A4, A8, A9, B7, C1–C7, D2, D7, F1–F5, F11, H1, H4, K1, L1, G2, G6 | S-001…S-014, S-021, S-025…S-027, S-038, S-061…S-076, S-079, S-093, S-095…S-100, S-128, S-134, S-139 | covered; **verified directly** — FR-ATT-14's «Grace and discretion are separated … first-day-back-from-leave allowance (its own reason code)» L162 is the clause `QA-136` turns on; FR-ATT-9's «Add a >24h/day hard flag — today nothing catches physically impossible entries» L158 is what `QA-137` measures against |
| req FR-EMP-11/15/16 (L110–119), BR-5/BR-5a/BR-16/BR-21 (L186–188, L295–332) | the four-step chain «individually switchable per site»; the person-day layer; the entry day; the override doctrine | E1–E5, D2, F5, H1 | S-051…S-060, S-038, S-065, S-071 | covered; **verified directly** — L110's «(1) an explicit work code … (2) non-overlapping roster windows … (3) only one contract active … (4) otherwise a review queue» matches `attribution.service.ts`'s order exactly; the «switchable per site» phrase has no implementing branch (`QA-143`) |
| req §7 validations 2/3/4/5/6/11/13/14 (L358–369), §8 (L373–383) | concurrency degrade, day-hours alerts, zero-vs-blank, totals integrity, mismatch surfacing, import filters, punch-state sanity; unpairable punches never dropped; rejected records one worker-day | H1, H3, P1, O4, N1, B3, C4, C6, S9 | S-098, S-095, S-183, S-169, S-158, S-017, S-027, S-036, S-221 | covered; §7-14's «1,318 correct vs 14 breaches» is one leg of `QA-146` |
| req §10 C1–C10 (L491–504), L1–L10 (L605–618) | the ten attendance cases and the ten validators | R2–R11, R13, A10 | S-202…S-209, S-006 | covered; **verified directly** — L495 still reads «172 unpaired; 49 same-state duplicates» (`QA-152`); L504's C10 is the row `Q-P3-1` leaves open |
| PRD §3.2.4 (L426–510) | the schema with its v1.1 comments (foreign candidate as evidence; `document_key NOT NULL`; `due_at` as schema) | A1, B3, J1, I2, P4–P7 | S-017, S-119, S-108, S-186…S-189 | covered; **verified directly** — the `foreign_candidate` correction comment L440–449 is quoted in M4-R-B3 |
| PRD §3.5 (L969–991) | resolution on the entry date; the two v1.1 cases; badge uniqueness per (kind, scope, period) | B1, B2, B6 | S-015, S-016, S-022 | covered; **verified directly** — «validity is evaluated on `entry_date`, not on `punched_at`» L985 |
| PRD §4.3 attendance rows (L1050–1073) | `ot_authorization`, `rounding` (+ the `applied_at` note), `grace_policy`, `fingerprint_exempt_policy`, `queue_sla` | J5, F2, F3, F4, I2 | S-123, S-061, S-067, S-063, S-108 | covered; **verified directly** — L1073's note «Rounding each day and summing is not rounding the month's total … ±3.25 h» is `QA-135`'s claim of a consumer that does not exist |
| PRD §5.3 whole (L1385–1490) | the six methods, both interfaces, the cleaning table, rounding/grace/discretion, alerts + geography, mixed sources, idempotency, §5.3.8's two halves and three properties | A1–A14, B7, C1–C7, F1–F5, H1–H5, G3, J1, J8, S1 | §A, §C, §F, §H, §J | covered; **verified directly** — §5.3.5's «A pair whose separation is shorter than the minimum travel time» L1436 names no endpoints (`QA-140`); §5.3.8 (1)'s «it does not become payable hours until a station accepts it» is the gate M4-R-F8 states |
| PRD §5.4.5 (L1585–1595) | the honest limit on concurrency; the three-way check | H3, H4 | S-098, S-099 | covered |
| PRD §6.4 + §6.4.1 (L2142–2183) | the fourteen screens; the T-1 contract (row = contract, four facts, editing, totals, the night render, scale) | O1–O14 | §O | covered; **verified directly** — §6.4.1's «which is also where the >16 h and >24 h person-level alerts (§5.3.5) surface» is the clause `alerts: []` breaks (`QA-138`); the cell table's «PH amber-50» is `QA-151`'s |
| PRD §7.1 (L2233–2265), §7.2 (L2267–2293) | the budgets and their datasets; offline scope, outbox, conflicts, degrade-never-refuse, the two operational realities | U1, U2, M1–M8 | S-224, S-225, §M | covered; **verified directly** — «Last-writer-wins is prohibited on money-bearing data» and «the outbox is sacred» are M4-R-M2/M4 |
| PRD INV-7/9/10/18/21 | the invariants this module enforces | P1–P3, Q6, J1 | S-183…S-185, S-169, S-119 | covered |
| v3 ثالثاً 1–10 (L59–82); third meeting §1.2, §1.3, §1.4, §2.1, §3, §4.1, §5.1; `docs/answers/2026-09-01-review-queues.md`; the T-2 mockup | the customer's own words: the two sources, the night split, the daily pathologies, the entry day, the four keys, out-of-roster, both-party sheets, cadence, the 16 h alert, enrollment; the authorisation design; SLAs; from-to; the rename; T-14; the gate date; «ستة عشر» | A9, D7, C6, D2, H4, F8, L1, L2, H1, K1, J1–J8, I1–I2, G5, O10, N3, J6 | S-010, S-038, S-088, S-074, S-135, S-139, S-095, S-119…S-125, S-107, S-176, S-160, S-124 | covered; **verified directly** — the third meeting's «لأ، هو من دخول إلى خروج، زي البايوتايم» (§2.1) and «بسكّر عليك الإقفال … ممكن أرفضها أو ممكن أقبلها» (§1.2) reproduced verbatim; the answers file's «ستة عشر نوع» is `QA-01`'s |
| phase-3 `spec.md` (532 lines, in full) | the whole design incl. §2a-corrected numbers, the two write paths, PD-174's own paragraph, §3's parameters, §4's routes, §8's deviations | nearly every rule | nearly every scenario | covered; **verified directly** — §2.6's `pair(in = pending[0], out = p, …) + flag(over_20h_span)` L289 (the oldest fallback), §2.3's `pairing_method = filo_night_repair; cleaning_action(rule = filo_night_repair)` L235–236 (`QA-138`), §2.8's «two write paths» amendment, §2.11's `out_at < in_at` (vs the code's `<=`, `QA-148`), §2.13's fifteen detectors incl. `punch_state_breach` (`QA-146`), §4's `GET /api/attendance/{id}` row (`QA-153`) |
| phase-3 `gate.md` (176 lines, in full — §2, §2a's 31 rows, §3, §3a, §4, §5) | the gate as written and as corrected: 48/45/148/263/265/37/1,054/99.62/270/184/2026-08-01/no totals-only site/PD-136's men/TEJ465's row pair/C10 split/1,708/inclusive window/deferred-not-escalated/awaiting_credentials/four idempotency mechanisms/twenty kinds/no msw/no T14 spec/perf response-first/JPMC≠SHD | R2–R12, A5, A6, C2, D1, D7, H5, K2, I4, I1, U1 | §R, S-004, S-005, S-025, S-041, S-102, S-126, S-111, S-107, S-224 | covered; **verified directly, extensively** — every §2a row's corrected number reproduced in a rule or scenario; §3's twelve manual items mapped (items 1, 4, 5, 11 → the known RED scenarios S-009/S-085/S-081/S-142) |
| `DECISIONS.md` PD-105…PD-345 (241 rows as one-liners in `scratchpad/p3-pds.txt`; ~60 read in full: 105, 106–120, 121–127, 128–164, 165–177, 178–190, 192–254, 255–263, 264–275, 276–285, 286–301, 302–345) | every ruling this module cites — the corpus corrections, the schema facts, the four templates, the harness rules, PD-134/174, PD-168/172, PD-193/195/197–203, PD-206–213, PD-226–252, PD-264–275, PD-276–285, PD-295–301, PD-302–345 | throughout — every Notes column | throughout | covered; **verified directly** — PD-197's «reads the stored `attendance_record.payable_seconds`» (the root of `QA-137`), PD-204's deferred re-attribution (`QA-144`), PD-248's home-entity scoping, PD-257's no-adjustment-row correction, PD-270's per-cell kind (the PASTE half of `QA-134`), PD-296's `DEFAULT_SITE_ID`, PD-306's `issued_to null`, PD-337's «no HTTP route or scheduler» (`QA-142`) each re-read at their row |
| `STATUS.md` P3-T22 gate run (L252–291), T20/T21/T23/T25/T28/T34, waves 2–3 (T14…T33, T24d, T31, T27, T32, T30, T26, FIX-10) with every «Recorded, not fixed» paragraph, open blockers (L1672–1728), carried-forward 31–51 | the eight blockers; the measured numbers; the ~60 recorded debts; CF-34/35/36/37/38/39/42/43/44/49/50 | U1, U5, U6, and the Notes of A12, B5, D8, E4, F9, G11, I4, K4, L2, M3, M6, N3, O3, O10, O11, P8, Q3, Q4, Q7 | S-224, S-228, S-229 and the Variants of ~40 scenarios | covered; **verified directly** — L269–272's four item verdicts (OOXML fails; no 456 department/no `Ctrl+D`; `note: null`; login/enrollment/`issued_to`) each carried into a scenario as a KNOWN finding; L274's FILO «not a defect» observation is `QA-138`'s counter-reading; L446/L471/L497/L522/L536's debt lists were mined rule by rule |
| `docs/ops/attendance-evidence-ladder.md`, `tablet-provisioning.md`, `runbooks/02-*` | the per-site tiers; the tablet workflow and T-11 semantics; the dark-device recovery | R1, U3, U4, M2, M5, M8 | S-201, S-226, S-227, S-141, S-150, S-157 | covered; **verified directly** — the ladder's «`source_flag` يصف سجل النظام الجديد، لا يرقّي بيّنة الماضي» and the runbook's «لا توسم أي إدخال يدوي `آلي` أبداً» are M4-R-R1 and M4-R-G2 |
| `07/transaction-fingerprint/تحقق برمجي.md` (full), `.py` L130–150 + `build_shifts` L394–427; `08-filo/تحقق برمجي.md` (full), `repair_nights` L232–292; X7 §7–§8 | the pairing rule and its two counter-examples; the four Phosphate differences; the 24 h loops; the export anomalies; the FILO ledger and its three customer questions | D1, D7, C7, R6, R7, R12, B6 | S-035, S-037, S-041, S-050, S-045, S-204, S-210, S-211, S-010, S-017 | covered; **verified directly** — `build_shifts`'s `start = ok[0] if ok else pending[-1]` (L422) and `0 <` (L421) are the two clauses `QA-132` names against the spec's `pending[0]`/`≤`; the FILO doc's `2 × 15 + 1 + 97 + 85 = 213` reproduced |
| the four corpus fixtures (by their documented ledgers) | `expected` / `FILO_AUG` / the cells / the rows | the legend of `RULES.md` | §R and every `T1 corpus` oracle | covered as ledgers — the JSON files themselves were not opened by this lane; every number is the one the specs and the units pin (`c1`/`c3`/`c5` headers, `08-filo`) |
| `api/test/authz/matrix.ts` L282–295, L1355–1470; `app/src/nav/screens.ts` L68–114 | the fourteen codes and their cells; the seventeen screen rows | Q1, Q2, O1–O14 | S-191…S-193, S-117, S-125 | covered; **verified directly** — the deny cells quoted in M4-R-Q2 (`data_entry` D on all fourteen; `site_supervisor` D on `adjustment.create`/`import.run`/`ot_authorisation.manage`; `hr` D on `manage`) |
| the engine, contracts, migrations, seeds, screens (see `RULES.md` «Sources read») | the baseline's actual behaviour | every `Predicted at baseline` | the 35 predicted scenarios | covered; each prediction names a file:line that was read, not inferred — and the four the tester should treat as most consequential (`QA-137`, `QA-133`, `QA-134`, `QA-138`) were each re-read a second time from the code before being written up; 24 pointers spot-checked against the baseline worktree, 23 exact on the first pass, the 24th corrected (§0.5) |
| tests (`scratchpad/p3-test-titles.md`, 544 `it`s + the app specs) | what already asserts each rule | the «Existing coverage» column | every scenario names its spec or «—» | covered as intent; **three things this pass established about them that the gate did not**: `c5` bypasses `payable()` to keep its over-24h margins alive (its own header L130–142 says so); `filo-verification-unit` proves the repairer in isolation while the upload path never calls it; `inv-09-grid-totals`'s vacuous `groups_with_alerts` is structural (`alerts: []`), not a fixture gap |

**One completeness note this pass adds, not a defect in either artefact**: `docs/samples/كشف تسجيل الدوام اليومي.html` (the T-2 mockup) shows a sign-off PIN modal and a «سماح (Grace Period 15m)» state; neither is a customer statement (the samples are new-system mockups, `SOURCE-MAP.md`'s note) and the landed sign is a session POST with no PIN. Recorded in M4-R-O6 and S-172's variant so an owner reviewing the mockup against the screen is not surprised; not promoted to a question.

## 2. Rules the sources state that the baseline is predicted not to satisfy

`RULES.md`'s closing table (`P1`…`P23`), restated with where each is recorded:

| Id | Why | Recorded as |
|---|---|---|
| P1 | Historical at 18 Sep: the default rounded the three corpus >24 h days to 86,400. OD-6 / PD-697 now leaves exact seconds and C5 verifies the alerts through `PayableService` (`QA-137` closed). | S-097 (`QA-137`) |
| P2 | the FILO repairer has no production caller | S-010 (`QA-138`) |
| P3 | department-string «agreement» is exact equality with `name_ar` | S-018 (`QA-133`) |
| P4 | `PUT` `kind: correction` above device seconds has no ceiling | S-071 (`QA-134`) |
| P5 | Historical at 18 Sep: `per_month_total` had no consumer. PD-619 now applies the explicit mode in payroll `priceWindowRollups` (`QA-135` closed). | S-067 (`QA-135`) |
| P6 | `first_day_back_allowance_enabled` is dead | S-075 (`QA-136`) |
| P7 | T-1's group `alerts: []`, buckets null | S-166 (`QA-138`) |
| P8 | a worked PH tints violet; `غياب`/`إجازة معتمدة` never | S-159, S-167 (`QA-151`) |
| P9 | the mismatch detector has no trigger | S-163 (`QA-142`) |
| P10 | no scheduler for escalation / silence | S-112, S-127 (`QA-92` update, `QA-150`) |
| P11 | geographic separation in-to-in | S-100 (`QA-140`) |
| P12 | re-attribution deferred | S-056 (`QA-144`) |
| P13 | the chain not switchable per site | S-059 (`QA-143`) |
| P14 | `GET /attendance/{id}` absent | S-177 (`QA-153`) |
| P15 | `requested_by` a free string | S-120 (`QA-149`) |
| P16 | `issued_to NULL` vs `= device`; no enrollment; login on cold start | S-140, S-142, S-143, S-151, S-227 (`QA-29` update) |
| P17 | the text-only BioTime parser vs the real `.xlsx` | S-009 (`QA-23`) |
| P18 | the paste dialog's `note: null` | S-081 (`QA-23`) |
| P19 | `pair()`'s `runNo: 1` on a rerun | S-013 (`QA-139`) |
| P20 | a deferred item «متأخر» on T-7 | S-111 (`QA-141`) |
| P21 | `requirements.md` C1's 49/172 | S-202 (`QA-152`) |
| P22 | `punch_state_breach` 14 vs 81, no raiser | S-027, S-115 (`QA-146`) |
| P23 | the supervisor cannot adjust from T-1; `data_entry` enters nothing | S-193 (`QA-154`) |

Plus twelve predictions that ride existing ids or record two readings without a P-row: S-041 (the unit vs the spec on the over-window fallback — `QA-132`), S-055 (the empty-candidate ambiguity — `QA-145`), S-057 (manual + machine on one key — `QA-147`), S-073 (a from-to correction writes no adjustment row; a repeated one collides — PD-257/CF-44), S-085 (`Ctrl+D` unexercisable on the seed — blocker 5), S-182 (the footer's audience — `QA-119`), S-142/S-143/S-227 (the offline RED — `QA-29`), S-167 (the display tints), S-140/S-151 (`issued_to`).

## 3. Evidence gaps (what no source answers)

1. **No customer number exists above the pair for the remaining open configuration values.** OD-6 / PD-697 settles the system default as no rounding at exact integer-second precision; customer-specific rounding is still explicit configuration, and the corpus proves no universal rounding rule (C7). The 15-minute grace, 1.0 h discretion ceiling, 3/5-minute cleaning windows, 20 h span/window, 48 h SLA, 4 h mismatch tolerance (`QA-52`), and 7-day staleness window are PRD/build defaults; the corpus never exercised س1/س2 (VA §19). 129 of 228 scenarios are therefore spec-derived by construction.
2. **No corpus instance of**: a badge reassigned mid-month, a person punching at two sites in one day (the geographic check), a sync conflict, a stale slice, an authorisation (2,586 + 385.5 h ungated), a grace or discretion cell as such (every workbook cell is an undifferentiated hand-typed number), a `department_string_mismatch` AGREEMENT — the design's whole authorisation/offline/geography layer has no customer witness and will meet its first real case at go-live.
3. **The FILO export is two days wide** (14–15 Aug) with no payslip counterpart; 182 of 213 rows are cut at the window; whether the client exports daily (the unit's question 1), what `TEJ` vs `TB` mean (question 2, `QA-11`) and which of the six departments are Tajwal's (question 3) are unanswered — the mismatch detector's semantics (`QA-133`) cannot be settled without the third.
4. **Cementra and JPMC have no attendance evidence at all** (R4; the ladder) — every multi-contract person the attribution chain was designed for is at Cementra, totals-only; step 2 (roster windows) has never met a real punch.
5. **The 24 h-loop badges** (`QA-10`): the workbook's flat 18 h/day has no source; the system stores the exact 24 h and flags — what the customer will PAY them is a payroll question nobody has asked.
6. **The four named Phosphate differences** (فادي day 15, نزية day 26, ايمن day 27, علي day 30) are «عملٌ خارج الموقع أم إدخال يدوي؟» — the customer's answer decides whether a `يدوي` entry follows the import; unasked since 16 Aug.
7. **How a client cost-centre label maps to a Tajwal department** is stated nowhere; without it `department_string_mismatch` has no definable «agreement» (`QA-133`).
8. **The precedence between a manual entry and a later machine pair on one key** is unstated (`QA-147`); so is what happens to a pair whose contract answer changes (`QA-144`) and to a punch nobody can hold (`QA-145`).
9. **Whether an unprovisioned tablet should capture at all** (PD-296's `DEFAULT_SITE_ID = 'JPMC'`) and whether a tablet may sign another site's department (PD-326) are the owner's, unruled.
10. **The cadence rule** («daily, at most weekly; monthly batching excluded», FR-ATT-8) has no enforcement point and no source says whether it should have one (S-139).
11. **The 14-vs-81 punch-state breach** is two definitions with no adjudicator (`QA-146`); and whether the kind should raise items at all is unstated (the PRD lists it on T-7).
12. **Resolved (PD-619 / PD-697):** payroll `priceWindowRollups` rounds the dated class subtotal when a `per_month_total` rule is explicitly configured; attendance days remain exact.
13. **The T-2 mockup's PIN sign-off and «سماح» state** have no customer source and no landed counterpart (§1's completeness note).

## 4. Contradictions

The twenty-three new ids `QA-132`…`QA-154` are tabulated in `RULES.md` (the closing candidates table, both pointers each) and appended to `qa/OPEN-QUESTIONS.md` §K; six existing ids carry an `(update)` row there (`QA-23`, `QA-29`, `QA-64`, `QA-69`, `QA-71`, `QA-92`). The four this review ranks highest for the owner:

- **`QA-137` (closed by OD-6 / PD-697)** — the 18 Sep nearest-quarter default hid the three >24 h margins. Exact seconds now reach alerts by default, and C5 asserts 86,460 / 86,580 / 86,460 through `PayableService`.
- **`QA-134`** — a `correction` above device seconds is an unbounded hours grant with a reason code; PD-270 closed the paste door and left the `PUT` door open. BR-16's whole point.
- **`QA-133`** — on a real Attarat estate every resolved FILO punch raises `department_string_mismatch`; the detector has no definable «agreement». Not money, but a queue nobody can clear.
- **`QA-138`** together with `QA-142`, `QA-92`'s update and `QA-150` — the present-green-dead set now has six named members in this module: the FILO repairer, the escalation job, the mismatch detector, the silence reconcile, `first_day_back`, `per_month_total`. Each is proved by a spec that calls it directly and reached by nothing in production.

**Existing ids this module confirms without sharpening** (cross-referenced, no update row): `QA-01` (sixteen vs twenty — S-107), `QA-03` (T-11 inferred Touch — S-179), `QA-10` (the 18 h — S-204/S-210), `QA-11` (TEJ/TB — S-219), `QA-15`/`QA-51` (no SSE consumer — S-011), `QA-41` (the method count — S-093), `QA-44` (data scope a claim — S-197/S-198), `QA-45` (audit granularity — S-200), `QA-47` (the AA failures on T-4/T-9 — S-173/S-178), `QA-50` (the API stub — S-014/S-226), `QA-52` (the 4 h constant — S-164), `QA-57` (the LTR walk — S-181), `QA-65` (the gate's two homes — S-124), `QA-72` (the suspended uploader — S-174), `QA-75` (the flakes — S-229), `QA-78` (L ownership — S-209), `QA-80` (unnamed codes — S-194's variant list), `QA-83` (activation from today — S-078), `QA-90` (no customer source for the grid — S-191/S-192), `QA-94` (`+03:00` — S-076), `QA-95` (the 404 code — S-194), `QA-106` (Tadamon 260/310 — S-021/S-158), `QA-119`/`QA-124`/`QA-126`/`QA-127`/`QA-128`/`QA-129` (M5's seams — §S).

**A finding about an existing MODULE's row, flagged rather than silently accepted**: M3-S-140's third clause («`out_of_roster`'s `payable_seconds` stays withheld to 0 until a station `accept`s it») is confirmed by the code (M4-R-F8) — but M3 called it «a positive decision, not a silent default» and the consequence M5 found (`QA-126`: the classified row and the person-day alert both read 0) means the «evidence» is invisible to every reader above the record until acceptance; M4's S-074/S-096/S-165 make the invisibility explicit. Not a correction of M3 — a sharpening for the owner's reading of `QA-126`.

**A finding about the build's own record**: `STATUS.md` L274 files the FILO observation («production labels them `state_machine` … `filo_night_repairs: 0`») as «not a defect»; spec §2.3 L235–236 requires the method and the action row. One of the two documents is wrong about what the spec asks; `QA-138` keeps both pointers.

## 5. Predicted-failing at the baseline (run first)

The thirty-five scenarios `SCENARIOS.md`'s closing line names, in the order to run them:

| Scenario | Prediction | Root pointer |
|---|---|---|
| M4-S-097 | at the 18 Sep baseline, the corpus's three >24 h days raised nothing under the then-universal `nearest_quarter` default; OD-6 / PD-697 closed this | `alerts.service.ts` L162; historical payable default; current C5 |
| M4-S-010 | FILO upload pairs as `state_machine`; `filo_night_repairs: 0`; no repair action | `filo.factories.ts`; `import.service.ts` (no call) |
| M4-S-018 | every resolved FILO punch raises `department_string_mismatch` | `resolution.service.ts` L106–140 |
| M4-S-071 | a `correction` +5 h writes with no ceiling | `manual-entry.service.ts` L435; `record.ts` L424 |
| M4-S-067 | at the 18 Sep baseline, payroll did not consume `per_month_total`; PD-619 / PD-697 closed this with the explicit payroll consumer | historical payroll code; current `inputs.ts` |
| M4-S-166 | group `alerts: []`, buckets null on T-1 | `grid.service.ts` L654–662 |
| M4-S-143 | a real tablet's replay 404s (`issued_to`) | `sync.service.ts` L296 vs L1399 |
| M4-S-142 | a cold offline start lands on login | gate walk item 11 |
| M4-S-009 | the real `.xlsx` fails loudly | `biotime-export.parser.ts` L181 |
| M4-S-163 | T-13's item id always null; no detector trigger | PD-337 |
| M4-S-112 | nothing escalates in production | `escalation.job.ts` (no caller) |
| M4-S-127 | `silent` never fires; `no_credentials` never clears | `silence.job.ts`; T31 debts |
| M4-S-100 | an impossible hop after a long first shift passes | `alerts.service.ts` L343 |
| M4-S-056 | the old record keeps its seconds after re-attribution | `record-upsert.ts` L37–43 |
| M4-S-159 | a worked PH tints `خارج الروستر` | `grid-support.ts` L167 |
| M4-S-057 | manual + machine pairs sum on one key | `record-upsert.ts` L53–58 |
| M4-S-013 | a rerun's pair-only itemisation is skipped | `pairing.service.ts` L285–331; `import.service.ts` L1694 |
| M4-S-111 | a deferred item counts «متأخر» | `queue.service.ts` L75/L131 vs `escalation.job.ts` L36 |
| M4-S-115 | no `punch_state_breach` item is ever raised | the `raiseQueueItems` callers |
| M4-S-027 | 81 breaches, not 14 | `cleaning.engine.ts` L152; PD-175 |
| M4-S-055 | an empty-candidate `attribution_ambiguous` | `attribution.service.ts` L191–204 |
| M4-S-059 | no per-site switch on the chain | `attribution.service.ts` L170–208 |
| M4-S-075 | `first_day_back` changes nothing | `grace_policy.ts` L59 |
| M4-S-120 | any non-self `requested_by` passes | `0303` L80; PD-190 |
| M4-S-177 | `GET /attendance/{id}` 404 | the controller listing |
| M4-S-193 | the supervisor's F2 on an existing cell is 403 | `matrix.ts` L1376–1383 |
| M4-S-041 | the code closes the oldest; the unit the newest | `state-machine.ts` L194 vs `.py` L422 |
| M4-S-140 | the route's slice has `issued_to NULL` | `sync.service.ts` L1399 |
| M4-S-151 | `latest_reference_slice` null on a real tablet | PD-306/PD-327 |
| M4-S-073 | no adjustment row for a from-to correction; the repeat collides | PD-257; CF-44 |
| M4-S-081 | the T-1 paste dialog cannot apply above device | `T01MonthlyGrid.tsx` L1026 |
| M4-S-085 | `Ctrl+D` unexercisable on the seed | gate walk item 4 |
| M4-S-182 | the footer is 403 for the site roles | `matrix.ts` L1474–1486 (M5's `QA-119`) |
| M4-S-227 | the tablet guide's §3/§6 have no server half | `QA-29` |
| M4-S-167 | `غياب`/`إجازة معتمدة` never render | `grid-support.ts` L162–171; PD-245 |

## 6. Cross-module scenarios deferred explicitly

| What M4 hands over | Consumer | Scenario | What the consumer must assert |
|---|---|---|---|
| Seam 1 — the withheld out-of-roster payable (0 until acceptance, released whole) | M5 (D5) | S-213, S-074, S-096, S-165 | the classified row follows `payable_seconds` in the acceptance transaction; which reading of «evidence» the owner wants (`QA-126`) |
| Seam 2 — the pair instants (`MIN(in_at)/MAX(out_at)` per day-pairs, manual times, none for `times_unknown`) | M5 (D5) | S-214, S-038, S-088, S-090 | the midnight partition reads these; a split shift's envelope spans both pairs — decide pairs vs envelope (`QA-129` sits on top) |
| Seam 3 — the phase-3 person-day items from Σ payable over every status | M5 (D5) | S-215, S-095, S-103 | the re-evaluation must not close a real item on a halted contract-day's disappearance (`QA-128`); exact payable seconds reach alerts by default, while explicitly configured rounding still flows through both layers (`QA-137` closed) |
| Seam 4 — the authorisation entity, modes and gate date; the reader's department-only subject | M5 (D5) | S-216, S-123, S-124 | `cover()`'s consumption and the split (M5-S-042/S-051); PD-189's whole-vs-excess |
| every writer classifies in its own transaction; the absence predicate is phase 4's | M5 (D5) | S-217 | `computed_by_run_id` per write; `exceptions_only` reads the zero row (M5-S-135) |
| `blocks_close` stored here, read at the close; `per_month_total` consumed by the rollup; `payable_seconds` the only hours figure; the per-day gate | M6/M7 (D6) | S-218, S-067, S-118, S-232 | test payroll consumption only when the explicit monthly-total rule is selected; OD-6 settles the no-rounding default; the blockers list on P-11 |
| badge ↔ person mapping, scopes, validity, merge, `device_work_code`; the 24 missing ids; `TEJ`/`TB` | M2 (D2) | S-219, S-015, S-016, S-022 | E-4's map/mark-foreign/dismiss; the identifier CHECKs; the customer questions |
| the roster walk at day grain; the drain hook; T-13/T-14's roster hours; M3's three rows | M3 (D3) | S-220, S-079, S-087, S-158 | nothing owed back — accounted for |
| `status`/`current_station_id`; the client's signature; notifications; A-19; approve-all; rejected records; the re-open hook | phase 6 (D7/D8) | S-221 | the six absences |
| the FILO department string and the check-out clock; AMCO's paper; C10's second half | phase 7 (D9) | S-222, S-207 | `by_checkout_time`; `Q-P3-1` |
| the SSE hole (no consumer), the 404 code, `+03:00`, the `scoped()` regex, idempotency replay, audit attribution | M1 (D0/DX) | S-011, S-194, S-076, S-197, S-196, S-060 | existing `QA-15`/`QA-51`/`QA-95`/`QA-94`/`QA-44`/`QA-25` |

## 7. What this module deliberately did not do

- Did not run `pnpm test`, `pnpm gate:phase 3`, `pnpm perf`, `pnpm db:seed`, any vitest, any browser, any tablet, or any workbook — every «Expected API/DB» line and every prediction is a reading of source text and static code at `8010a27`. Whether the 64 phase-3 gate files are presently green is unestablished by this lane (the gate run says they were at `3119ef2`; the api baseline at `722db90` is `4,407 / 1 (a09)`).
- Did not open a single `.xlsx`/`.xls` or the four corpus JSON files themselves — every T1 number comes from the fixtures' DOCUMENTED ledgers (`expected`, `FILO_AUG`), the units' reports/docs, `analysis/*.md`, the gate's §2a and the specs' headers.
- Did not read `import.service.ts` (2,192 lines), `sync.service.ts` (1,661), `comparison.service.ts`, `daily-sheet.service.ts`, `person-month.service.ts`, `metrics.ts`, `registry.ts`, `alert-rules.ts`, the two parsers' bodies, `roster-window.ts`, `shift-window.ts` or the T pages in full — the regions read are listed in `RULES.md` «Sources read»; the rest was grepped for the facts cited.
- Did not verify the July corpus's `punch_state_breach` count under either definition (14 vs 81) — both are read from documents (`QA-146`); nor re-run the unit's `build_shifts` against the fixture to prove the 706/148 counts are insensitive to the oldest/newest fallback (S-041 asks the tester to).
- Did not compute which seeded August night crews cross the >24 h alert threshold — OD-6 makes the seed's `roundPayable()` exact by default; the corpus's three days are the production-path witness for `QA-137`.
- Did not resolve any of `QA-132`…`QA-154`, the six updates, the STATUS-vs-spec FILO disagreement, or the T-2 mockup's PIN — all recorded, none adjudicated.
- Did not touch `qa/modules/M1-*`, `M3-*`, `M5-*`, `qa/QA-MASTER.md`, `qa/SOURCE-MAP.md`, `qa/COVERAGE-PLAN.md`, or any file outside this module's directory, `qa/OPEN-QUESTIONS.md` §K (+ the six update rows), `qa/STATE.md` §0/§10 and the drift row in `qa/BASELINE.md`.
- Did not modify product code, tests, docs, seeds, or the baseline worktree (`scratchpad/baseline`, detached at `8010a27`, left in place for the next module).
