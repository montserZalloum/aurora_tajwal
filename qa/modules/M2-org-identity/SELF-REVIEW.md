# M2 — self-review against every mapped source

Baseline: **`QA-BASELINE-1`** (`8010a27`, see `qa/BASELINE.md`). Drift measured at the start of this module (18 Sep 2026): HEAD `4d88e6f`, 21 commits past the baseline; `git diff 8010a27 4d88e6f --stat` over every org/identity path (`api/src/kernel/{org,lookups,identity}`, `api/src/money/payroll/eos`, `packages/contracts/src/{identity,org,lookups,onboarding}.ts`, `packages/contracts/src/payroll/eos.ts`, `api/db/migrations`, `api/db/seed/p1`, `packages/seed-data/src/{employees,core}.ts`, `api/test/gates/p1`, `api/test/cases/a`, `api/test/invariants/inv-08.spec.ts`, `app/src/pages/{admin,employee}`, `app/src/api/{identity,org,onboarding,lookups}.ts`, `docs/phases/phase-1-org-identity-access`, `docs/requirements.md`, `docs/PRD.md`, `api/test/authz/matrix.ts`, `app/src/nav/screens.ts`, the rostering holiday files) shows **two files, neither an org/identity rule**: `api/test/authz/matrix.ts` (+11/−1, `payroll.override.read`, PD-425) and `api/db/migrations/0519_payslip_line_leave_type.sql` (+56, a payroll column, P5-FIX-26). Every pointer in this module was read in the detached worktree at `8010a27` (`scratchpad/baseline`, left in place by M1); they hold at HEAD, but the baseline of record does not move. The eight commits landed between the start of M4 and the start of this module (`99dd23c`…`4d88e6f`: P5-FIX-20…26, the phase-5 gate GREEN at `7ad1799`, P3-T35…T38 and P3-FIX-11) touch payroll, the corpus, the attendance parser, the sync surface and the paste dialog — none under an org/identity path.

Method: one session (Opus 5), no relay lanes — as M5 and M4. The orchestrator read every D1/D2 source itself (requirements §3.1/§3.2/§4.1/§4.8/§4.10/§5/§6/§7/§8/§10 A+L; PRD §3.2.1/§3.2.2/§3.3/§3.4/§3.5/§5.1/§5.4.4–5/§5.5.6/§5.7.5–6/§5.11/§6.1/§6.2; v3 أولاً; the third meeting's §2.4/§3.1/§5.3/§5.4; the fourth meeting's multi-company decision; the phase-1 README/spec/gate/tasks in full including the walk record; 26 phase-1 PDs in full and the later identity-touching PDs; the STATUS gate evidence, T27's debt paragraph and the carried-forward register; the shutdown unit's §[5]–§[7], the Cementra-main «أخطر», `07/README.md`, the two fingerprint units' customer questions, X7 §4.2/§4.4/§5.2) — then read the code DIRECTLY (the resolver in full, the person service in full, the contract service's amend/close/create/set-primary, the contract repository's insert and close, the identifier service in full, the merge service's scan/preview/execute and the mover registry, the mobilization preview's classification, the sighting service's map, the disbursement validator, the org services' refusals, the EOS service's inputs, the three OUTSIDE consumers of `employment_contract.status`, the envelope filter, migrations 0101–0110, every controller's decorators, the whole module grid and field grid extracted by script, the screen rows, the witness/persons/sightings seeds, the page headers) — per M4's lesson that a control's production CALLER, not its spec, decides whether it is alive. Nothing was run: no vitest, no seed, no browser, no workbook.

Mechanical checks (script over the two files, run after the repairs in §0):

| # | Check | Method | Result |
|---|---|---|---|
| (a) | Every `M2-R-` id in `RULES.md` appears in ≥ 1 `**Rules**:` line of `SCENARIOS.md` | 121 ids extracted from the rule tables; the union of every `- **Rules**:` line's ids diffed against it | **0 orphans** — A 11, B 10, C 5, D 6, E 11, F 7, G 4, H 2, I 3, J 4, K 2, L 1, M 10, N 5, O 7, P 7, Q 7, R 14, S 5 |
| (b) | Every `M2-R-` id cited in `SCENARIOS.md` exists in `RULES.md` | same two sets, opposite direction | **0 dangling** |
| (c) | Every scenario has the eleven always-present labels (`Rules`, `Preconditions`, `Fixture`, `Actions`, `Expected UI`, `Expected calculation`, `Expected API`, `Expected DB`, `Oracle`, `Variants`, `Cross-module`) | regex on the exact label text per scenario block | **220 / 220** complete |
| (d) | Scenario ids unique and ascending | 220 `### M2-S-nnn ·` headings | unique, strictly ascending 001–220, no gap; the decade scheme §0 states — A 001–020 · B 021–040 · C 041–050 · D 051–062 · E 063–090 · F 091–108 · G 109–120 · H 121–126 · I 127–134 · J 135–142 · K 143–148 · L 149–151 · M 152–168 · N 169–177 · O 178–192 · P 193–204 · Q 205–212 · R 213 · S 214–220 |
| (e) | No `Expected *` line blends a prediction | grep `\*\*Expected[^*]*\*\*:.*[Pp]redicted` | **0** — every prediction sits under its own `Predicted at baseline` line (34 scenarios carry one — 30 this module's own, 4 sharpening an existing record) |
| (f) | Every `M2-S-` / short `S-nnn` id referenced in either file exists | all tokens | **0 dangling** |
| (g) | Every M1/M3/M4/M5 cross-reference resolves | `M1-S-`, `M3-S-`, `M4-S-`, `M5-S-`, `M*-R-` tokens against those modules' files | **0 missing** (M3-S-042; M4-S-015/016/022/051/055/176/219/223; M5-S-046/069; M4-R-A12/B1/B2/B3/B4/B7/D2/E1/E4/I4; M5-R-F7; M1-R-M2; the `M1-R-K*`/`L*`/`M*`/`E*` and `M3-R-H*`/`D10` families) |
| (h) | Every T1 oracle `RULES.md` names appears in ≥ 1 scenario's Oracle field | the shutdown §[5]/§[6]/§[7] ledgers, the Cementra row 88, the `07/README` reference-number facts, the 24 missing ids / `TEJ`-`TB`, X7 §4.2/§4.4/§5.2, the `a02`/`a03` fixture literals, PD-133's 156 | **0 missing** — 61 scenarios carry a T1 oracle: shutdown §[5]–§[8]: S-010, S-024, S-068, S-069, S-071, S-113, S-114, S-115, S-116, S-198, S-200, S-201, S-203; Cementra row 88: S-014, S-091, S-169, S-197; `07/README` + fingerprint: S-051, S-060, S-128, S-204; X7/X5: S-003, S-007, S-011, S-015, S-023, S-035, S-041, S-042, S-049, S-054, S-064, S-076, S-077, S-088, S-089, S-118, S-121, S-193…S-196, S-199, S-202; fixture literals: S-065, S-137, S-142; corpus-negative: S-076 |

**Oracle tally over the 220 scenarios**: 61 `T1` (13 unit-report ledgers, 4 the Cementra-main «أخطر», 4 the fingerprint units' questions, 36 workbook facts via X5/X7, 3 fixture literals, 1 T1-negative) · 14 measured (the phase-1 walk's numbers — drift detectors) · 4 meeting-derived · 22 build-authored (the grid, PD rationales) · 2 design · **117 spec-derived**. The proportion is the domain's: the corpus witnesses the identity PATHOLOGIES (ghosts, twins, name joins, shifted references, dates in names) with cell-exact precision, and every one of them is a witness for a constraint — never a number the system reproduces; every rule ABOVE the constraint (lifecycle, merge mechanics, scoping, the grid, the queue, EOS's inputs) has no customer number at all.

## 0. Repairs made before this review

1. **Three reserved ids collapsed**: the first draft of `RULES.md` minted `QA-155`…`QA-173` with `QA-157`, `QA-159` and `QA-170` «reserved and folded» into updates of `QA-17`, `QA-155` and `QA-07`; the gaps were closed by renumbering to a contiguous `QA-155`…`QA-170` (a script over both files; every cross-reference re-verified by count — 16 ids, each cited 2–8 times, none dangling).
2. **The closing count of `SCENARIOS.md`** first said «27 carry a *Predicted at baseline*»; the mechanical count is 34 (30 own, 4 sharpening existing records) — corrected, and the list of the thirty written out.
3. **Nineteen line pointers corrected** by the spot-check below: `person.service.ts`'s `UPDATABLE_FIELDS`/`update`/`archive`/`byJobNumber` blocks (L72–86, L217–258, L260–286, L109–141 — the first read was offset by six lines), `identifier.service.ts`'s comment (L21–28), `merge.service.ts`'s `lockPair`/`closeIdentifiersAt` (L315, L335–338), `resolve.ts`'s three header clauses, phase-1 spec §1.3's sighting block (L165–169), `STATUS.md`'s carried-forward 9–16 (L1742–1749), the price-list `superseded` comment (it lives in `packages/contracts/src/org.ts` L464, not the service), and the requirements' FR-EMP/BR/§7/§10 rows (the table header is L105; FR-EMP-1 is L107; A6/A7/A8 are L471–473; §7-5 is L360, §7-7 L362, §7-13 L368; BR-9d L306, BR-16 L319). Of 70 pointers spot-checked, 51 reproduced exactly on the first pass; the 19 corrected are all within ±8 lines and none changes a claim.

## 1. Coverage by source

Rows follow `qa/SOURCE-MAP.md` §D1/§D2 and `RULES.md`'s own «Sources read»; each source was re-opened at the baseline and at least one statement traced independently against the rule and scenario that cite it.

| Source | What it states about M2 | Rules | Scenarios | Status |
|---|---|---|---|---|
| req §3.1 entity model (L65–71) | the four entities; departments dated; one file per person; the contract as the pay-bearing tuple with rates on the contract; the mapping table and the four ID chains | A1, A3, B1, C1, E1, A8 | S-003, S-021, S-041, S-063, S-011 | covered; **verified directly** — L69 «Rates live on the contract, **not** the title («ممكن ميكانيكي يكون فيه أربعة ريتات»)» is the sentence `title-rate-not-in-money-path` enforces |
| req §4.1 FR-EMP-1…16 (L107–122) | one file/one number/the mapping table; concurrent contracts and the linking screen; attribution (M4's); classify per person-day (M5's); mandatory attendance type; merge without losing an hour; lookups with graded, dated rates; the financial account; field onboarding; disbursement data; the SS pot on the person; fingerprint-exempt as a category; the portal (M8); structured dates; no trainee | B1, C1, E1, E2, F1–F5, A7–A9, L1, G1, H1, B6, B2, P5 | S-021, S-041, S-063, S-064, S-091…S-097, S-010, S-013, S-149, S-109, S-121, S-035, S-023, S-015 | covered; **verified directly** — FR-EMP-7's «current advance, old advances, balance» (L115) is what `QA-17`'s stub returns as literals; FR-EMP-13's Tadamon string (L121) is `a10`'s |
| req §4.8 FR-BIL-5/9 (L257, L260) | the mobilization screen's columns and the 364-row live example; the work package as a dimension | G2, A5 | S-111, S-007 | covered |
| req §4.10 (L267–279) | manual migration; the catalogue as NEGATIVE requirements; FR-MIG-2's hire date | B2, P2, K1 | S-023, S-143 | covered; **verified directly** — L275 «the minimum that must be keyed in for every current employee is the hire date» — and `QA-157` is the enrolment date the same paragraph's DD-6 companion needs |
| req §5 BR-9c/9d, BR-16, BR-21, BR-23 (L305–329) | one subscription; wage bounds with a reasoned warning; the override doctrine; OT eligibility per contract; per-contract rest | B6, E8 | S-035, S-027, S-077 | covered; **verified directly** — BR-9d L306's «divergence from actual pay raises a warning requiring a reason» is the clause S-027 measures against |
| req §6 workflows (L346), §7 validations 5/7/13 (L360–368), §8 (L381) | the lifecycle; no name joins; bank as a lookup; unknown badges quarantined; dateless memos flagged | B3, N1, A9, D1, G4 | S-025, S-169, S-014, S-053, S-115 | covered; **verified directly** — L346's «→ active (contracts attach/detach…) → suspension/settlement states → archive» is the lifecycle `QA-158` finds unwritten |
| req §10 Group A A1–A10 (L466–475), Group L (L605–618) | the ten identity cases; the L pathologies as validators | P1–P6, E5, G3 | S-193…S-202 | covered; **verified directly** — A8's «effective day paid at OLD rate» (L473) against the unit's «خطأ منهجي» (`QA-07` update) |
| PRD §3.2.1 (L297–318), §3.2.2 (L320–352) | the org and identity aggregates with the PRD's comments | A1–A7, B1, B6, C1, E1, E7, F1 | §A, §B, §C, §E | covered; **verified directly** — `person.tags[]` moved to the contract (PD-10), `employment_contract.tags[]` not created (PD-33), `person_identifier.scope_device_id` a TEXT serial until 0304 — each deviation is in spec §8's table and in a rule |
| PRD §3.3 INV-4/8/10/18/20 + the v1.1 corrections (L920–953) | no name join, no free-text verdict; nothing deleted; unknown badges quarantined; one SS per person; the multi-contract person representable | N1, N2, D1, B6, E2 | S-169, S-170, S-053, S-035, S-064 | covered; **verified directly** — the INV-4 correction («keyed `(person, contract, entry_date)`») is why two contracts are the normal case |
| PRD §3.4 temporal model (L955–967) | validity time on contracts/departments/price lists; AD-2 recomputation law | E3, A2, A6 | S-065, S-066, S-072 | covered; **verified directly** — AD-2's «re-running May 2026 in 2027 … produces the same numbers» is what `QA-155` breaks with one amendment |
| PRD §3.5 (L969–991) | the resolver verbatim; entry-date validity; uniqueness per (kind, scope, period); foreign candidates as evidence | D1–D5, C2 | S-051…S-058 | covered; **verified directly** — L980–982's «if many → quarantine(ambiguous_badge) # a badge reused across periods» is the «many» `QA-169` reads as candidates |
| PRD §5.1 (L1221–1259) | multi-contract normal; the chain (M4); merge with a redirect forever; lookups; onboarding; structured dates; no trainee; fingerprint-exempt as a rule | E2, F5, A9, G1, B2, P5, B6 | S-064, S-097, S-013, S-109, S-023, S-015, S-034 | covered |
| PRD §5.4.4–§5.4.5, §5.5.6 EOS, §5.7.5–6, §5.11 | the honest limit (M4/M5); EOS from hire date + DD-6; packages; mobilization; opening balances incl. hire/enrolment dates | K1, A5, G2, Q7 | S-143…S-148, S-007, S-111, S-211 | covered; **verified directly** — §5.11's table row «Registered insurance salary · hire date … plus enrolment date if DD-6 says pre-enrolment service matters» is the field `QA-157` finds unwritable |
| PRD §6.1 A-1…A-6, §6.2 E-1…E-10 | the sixteen screens' key content | M1–M10 | §M | covered |
| v3 أولاً 1–14; third meeting §2.4, §3.1, §5.3, §5.4; fourth meeting summary; `2026-08-31-sample.md` | the customer's words: four numbers per man; a linking screen; the merge; graded dated titles; the running account; field onboarding; disbursement fields; the SS pot; the exempt category; one system with the company dimension reserved vs «separate databases»; person-scope rules invisible to the check; tags on the contract, type never a tag; the work code «يحتاج قراراً» | B1, E1, F1, A7, L1, G1, H1, B6, A1, J1, E1, E8 | S-041, S-063, S-091, S-010, S-149, S-109, S-121, S-035, S-083, S-135, S-090, S-076 | covered; **verified directly** — §5.4's «الوسم على مستوى العقد … ونوع الدوام يبقى حقلاً إلزامياً في العقد ولا يُمثَّل وسماً بحال» reproduced verbatim; §2.4's «تُحجز «الشركة» بُعدَ نطاق من الدرجة الأولى» is what `QA-159` finds reserved on paper and defaulted in every INSERT |
| phase-1 `spec.md` (403 lines, in full) | the whole design: every `PLAN:` column, §2.1's resolver, §2.2's rates/amend/primary, §2.3's merge, §2.4's two flows, §2.5's grid, §2.6's cohort, §2.7's audited reads, §4's routes, §8's deviations | nearly every rule | nearly every scenario | covered; **verified directly** — §1.3 L165–169 «Phase 3's importer WRITES these» (`QA-156`), §2.2's «refuses an effective date earlier than the last closed accounting period» (`QA-162`), §4 row 15's «409 on a live duplicate in the same scope» (`QA-160`), §2.4's `PreviewStale` 409 |
| phase-1 `gate.md` (133 lines incl. §6's walk record) | the A1–A10 assertions; the twenty gate files; the twelve manual items and their measured answers (261 rows, 11 candidates, 302 cohorts, 6–20 ms, 21–27 ms, 9 read events, 88180, `422 PreviewStale`) | P1, S1, S2, G2 | S-193…S-202, S-214, S-215, S-112 | covered; **verified directly** — §6 item 6's «stale hash → **422 `PreviewStale`**» against the code's 409 (`QA-164`); item 7's «job number **88180**» inside PD-48's staff band (S-021 asks whether the allocator clears it) |
| phase-1 `tasks.md`, `README.md` | the lanes and their briefs; the scope in/out; the handoffs (phase 3 inherits `resolve()`, `device_work_code`, the sightings table) | Q1–Q3 | S-205…S-212 | covered |
| `DECISIONS.md` PD-10…PD-56 (26 in full), PD-62, PD-67, PD-68, PD-133, PD-372, PD-375, PD-378, PD-391, PD-396, PD-400 | tags on contracts; INV-17 deferred; masking; `not_in` NULL-safe; `$PROFILE`; no `tags[]`; `portals.person.read`; the SS wage masked; the two extra roles; the token on `user_account`; the audit verbs; A7's 07-01; the six codes; the third limb; the unsatisfiable clause; archived lookups; `ReasonRequired`; scopes UNION/INTERSECT; the 88xxx persons; the scope map; the cohort wired everywhere; the merge-candidates path; plural mover columns; DATE strings; `no_pay_rate`; `MergeConflict`; the apply permission; biotime site scope; the enrolment date; the profile as-of; the twelve movers; the primary slip; the SS override path; accounting periods | throughout — every Notes column | throughout | covered; **verified directly** — PD-36's «would have handed both the right to MERGE two people into one — irreversible» (why SA is denied), PD-42's «Found by writing the test rather than by reading the document», PD-55's «a 500 on the most dangerous write in the module» (the promise `QA-161` finds half-kept), PD-372's «The eos split needs a date, not a boolean» (`QA-157`) each re-read at their row |
| `STATUS.md` phase-1 gate evidence (L1517–1558), P3-FIX-10 (L422–431), T27's reviewers' debts (L497), carried-forward 1–17 (L1729–1750) | the suite counts; the tenant-safe search; «never binds `employment_contract.legal_entity_id`»; CF-9…16 | S5, O5, R12, E10, B7, J4, D6, A6, G1 | S-218, S-185, S-083, S-082, S-028, S-020, S-059, S-008, S-110 | covered; **verified directly** — L497's «`contract.repository.ts:383-389` never binds `employment_contract.legal_entity_id` (every contract the app writes takes the default entity)» reproduced at L378–392 and generalised to every insert of the module (`QA-159`) |
| `05/shutdown` report §[5], §[6], §[7] (L74–232) | the name-keyed failures (1 + 6 + 4 ghosts, 26 double-summed cells); المباشرات 364/338/335/118/28 and the rate-per-profession table; the six twins with 0 overlap and the memo-vs-split boundary (+40.00, «خطأ منهجي») | P2, P6, E5, G2, G4, N1 | S-024, S-068, S-069, S-113…S-116, S-198, S-200, S-203 | covered; **verified directly** — §[7]'s closing line «يوم السريان نفسه يُدفع دائماً بالريت القديم … خطأ منهجي لا سهو» is the T1 verdict DD-9 contradicts |
| `05/cementra-main/تحقق برمجي.md` L11–15, L89, L115 | row 88 outside `28:87`; the name MATCH copying a colleague's hours; the free-text bank | N1, A9, P2 | S-014, S-091, S-169, S-197 | covered; **verified directly** — «MATCH ترجع أول ظهور دائماً» |
| `07/README.md` L70–79; `07/transaction-fingerprint/تحقق برمجي.md` L121, L159; `08-filo/تحقق برمجي.md` L111–121 | reference numbers empty/shifted/differing; the 24 missing ids; `TEJ`/`TB`; the six departments | P2, P7 | S-204 | covered |
| X7 §4.2, §4.4, §5.2 (L233–273) | the six «1» twins; عتويل 2.25/2.25 vs 1.25; the four «M»; the dates in names; the three «يوجد بصمه» men at Phosphate | P3, P4, B2 | S-089, S-194, S-202 | covered |
| `api/test/authz/matrix.ts` (the 66 module rows, FIELD_GRID, `SENSITIVE_PERMISSIONS`); `app/src/nav/screens.ts` L54–85 | the cells; the four sensitive codes; the sixteen screen rows | O3, B10, M10, A11 | S-180…S-182, S-032, S-165, S-192 | covered; **verified directly** — every cell quoted in M2-R-O3 read back from `scratchpad/m2-grid.tsv` (SA D on the fourteen identity writes; HR M on `iban`/`wallet_phone`/`billing_rate`; PA D on `unresolved_badge.read`/`onboarding.read`/`mobilization.read`) |
| the engine, contracts, migrations, seeds, screens (see `RULES.md` «Sources read») | the baseline's actual behaviour | every `Predicted at baseline` | the 34 predicted scenarios | covered; each prediction names a file:line that was read, not inferred — and the four the tester should treat as most consequential (`QA-155`, `QA-156`, `QA-17`, `QA-157`) were each re-read a second time from the code before being written up; 70 pointers spot-checked against the baseline worktree, 51 exact on the first pass, 19 corrected (§0.3) |
| tests (`scratchpad/m2-test-titles.md`, 353 `it`s) | what already asserts each rule | the «Existing coverage» column | every scenario names its spec or «—» | covered as intent; **three things this pass established about them**: `a01` proves the one-live-owner constraint at the SQLSTATE, never over HTTP (the 500 hides behind a green DB test); `a09`'s «no route edits a rate in place» is satisfied by a 404 — the absence of the verb IS the refusal, and the tester must not «fix» it; `eos-from-hire-date` is ONE `it` on ONE unenrolled person — the enrolled-share and terminate-after-close paths have never been asserted |

**One completeness note this pass adds, not a defect in either artefact**: `gate.md` §6 item 7 records the walk's E-7 approval assigning job number **88180** — inside the 88xxx band PD-48 reserves for staff persons. Whether `nextMasterJobNumber`'s `MAX + 1` (floor 89999) can land in the band depends on what the seed's maximum numeric job number was on 3 Sep; S-021 asks the tester to record the number a fresh create draws today. Not promoted to a question.

## 2. Rules the sources state that the baseline is predicted not to satisfy

`RULES.md`'s closing table (`P1`…`P15`), restated with where each is recorded:

| Id | Why | Recorded as |
|---|---|---|
| P1 | `status = 'ended'` on supersession/close; payroll, attribution and EOS filter `status = 'active'` | S-066, S-067, S-079, S-145, S-012 (`QA-155`) |
| P2 | the sighting queue has no writer; T-7's mapping writes no identifier; no screen creates one | S-130, S-131, S-132, S-134, S-048 (`QA-156`) |
| P3 | E-6 is a literal envelope after phase 5 | S-149 (`QA-17`) |
| P4 | `ss_enrolled_from` unwritable; EOS 0 for enrolled persons | S-144 (`QA-157`) |
| P5 | no lifecycle past `probation`; archive closes nothing | S-025, S-026 (`QA-158`) |
| P6 | every insert defaults the entity; the org module unscoped | S-083, S-119, S-187, S-001 (`QA-159`) |
| P7 | an identifier duplicate is a raw 500; scope-less kinds; unscoped by-id | S-042, S-043, S-044, S-046 (`QA-160`) |
| P8 | the merge's 23505 escapes `MergeConflict` | S-100 (`QA-161`) |
| P9 | no closed-period check on amend/close | S-072 (`QA-162`) |
| P10 | gate §6's 422 vs the code's 409 | S-112 (`QA-164`) |
| P11 | the SS pot and hire date are free edits | S-027 (`QA-165`) |
| P12 | the job-number allocator's race | S-022, S-217 (`QA-168`) |
| P13 | ambiguity by identifier count | S-058 (`QA-169`) |
| P14 | `/identity/resolve` never asserted over HTTP | S-059 (`QA-170`) |
| P15 | the client admin cannot offboard (M1's) | M1-S-122 (`QA-93`) |

Plus eight predictions that ride an existing id or record a design gap without a P-row: S-004 (department close ignores live contracts — `QA-163`), S-020/S-218 (the CF register — `QA-170`), S-114 (the name-agreement branch — `QA-167`), S-181 (the seeded grid's sole writer — `QA-166`), S-213 (the dead-control probe), S-134 (A-15's dead feed), S-119 (mobilization's entity).

## 3. Evidence gaps (what no source answers)

1. **No customer number exists above the constraint.** The corpus witnesses ghosts, twins, name joins, shifted references and dates-in-names cell-exactly; it says nothing about how a person is suspended, when a badge is closed, who may merge, what a department close does to its contracts, or which entity a man belongs to. 117 of 220 scenarios are spec-derived by construction.
2. **The lifecycle after `probation` is unruled and unbuilt** (`QA-158`): req §6 names `active` and «suspension/settlement states»; no source says what suspending a person does to his contracts, identifiers, payroll or portal access, and nothing writes it.
3. **What archiving a person WITH live contracts should do** — refuse, cascade a close, or nothing — is stated nowhere; the code does nothing (`QA-158`); the same for closing a department with live contracts (`QA-163`).
4. **The company dimension** (`QA-34`): «one system, reserved dimension» (third meeting) vs «separate databases per company» (fourth meeting). Every insert of this module defaults the entity (`QA-159`); under the second design that is harmless, under the first it is a leak. The owner has not chosen.
5. **DD-9's orientation** is now a two-source contradiction: the audited unit calls the observed practice an error (+40.00 over two memos), the PRD ships it as the default (`QA-07` update). The customer has not been asked which day the memo names.
6. **DD-6's enrolment split**: the field exists (0513), no operator can set it, and the shipped share is 0 — EOS is «unconfirmed» AND unreachable for every enrolled person the app creates (`QA-157`). Whether the pre-enrolment slice matters «materially» is counsel's question (PRD §5.5.6).
7. **The 24 missing BioTime ids, `TEJ` vs `TB`, the six FILO departments** (`QA-11`) — customer questions carried from M4; no scenario can answer them.
8. **Whether a name AGREEMENT may let the machine grow a contract** at mobilization (`QA-167`) — PD-41 ruled the disagreement side only.
9. **Whether a dismissed merge candidate is dismissed forever** (S-102) and what happens to third-party candidates naming a merged shell (S-108) — unstated.
10. **The precedence «terminate then close» vs «close then terminate»** at E-10 (S-145) — unstated; only one order works at the baseline.
11. **The permission grid has no customer source** (`QA-90`); its identity consequences (`QA-166`: SA cannot create a person; HR the sole writer; HR masked on what it writes) are concrete UAT items, not tests.
12. **The price-list lifecycle's supersession** (does activating a clone supersede its source? may two active lists overlap?) — the contracts' comment says one thing, no `it` asserts it (S-008).
13. **The identifier kind ↔ scope pairing** (PD-133) is a convention in one PD and a fixture default; no CHECK, no validator, no UI hint enforces it (`QA-160`).

## 4. Contradictions

The sixteen new ids `QA-155`…`QA-170` are tabulated in `RULES.md` (the closing candidates table, both pointers each) and appended to `qa/OPEN-QUESTIONS.md` §L; eight existing ids carry an `(update)` row there (`QA-07`, `QA-11`, `QA-17`, `QA-34`, `QA-44`, `QA-80`, `QA-90`, `QA-99`). The four this review ranks highest for the owner:

- **`QA-155`** — the identity module's own repository forbids «liveness by the status column» and three consumers outside it do exactly that. One amendment (the A2 witness the seed already carries) removes a man's May from any May re-run; a future-dated close removes him from this month's run today; a terminated man cannot be settled on E-10. AD-2 does not survive it. One predicate in three files, or a decision that `ended` means something other than «superseded».
- **`QA-156`** — the badge-mapping path does not exist end to end on the running application: the E-4/A-15 queue is seed-only, T-7's «ربط بطاقة» writes nothing, no screen creates an identifier. The first real unknown badge at go-live is mapped by `curl` or not at all. Joint with M4.
- **`QA-17` (update)** — E-6 returns literals after phase 5 landed every ledger it was waiting for; nothing in the phase-5 record names the screen. A payroll accountant sees zero for a man who owes 666.67.
- **`QA-157`** — the enrolment date EOS splits on has no writer; every enrolled person the app creates accrues zero under an `unconfirmed` badge.

**Existing ids this module confirms without sharpening** (cross-referenced, no update row): `QA-14` (E-9's prototype code — S-168), `QA-45` (read audit granularity — S-220), `QA-57` (the touch/keyboard walk — S-162), `QA-91` (masked-vs-visible for PA — S-032), `QA-95` (the 404 code — S-178), `QA-100` (global tables under a per-entity law — S-017), `QA-101` (no statutory marker — S-027's variant), `QA-112` (assignments outside the contract range — S-205), `QA-120` (the engines' `tags: []` — S-139), `QA-127` (the ineligible contract's label — S-077), `QA-133` (the FILO agreement — S-204), `QA-145` (the empty candidate list — S-067).

**A finding about an existing MODULE's row, flagged rather than silently accepted**: M4-R-E4's Notes say «`employment_contract.legal_entity_id` is never bound by the contract repository (T27 debt) — every contract the app writes takes the default entity». This module confirms it and finds it is not a contract-repository fact but a MODULE-wide one: person, client, site, department, commercial contract, work package, price list and the mobilization commit all default the entity, and the org reads are unscoped (`QA-159`). M4's row is right and narrower than the truth.

**A finding about the build's own record**: `gate.md` §6 item 6 records `422 PreviewStale` for a stale mobilization hash; `mobilization.service.ts` L94, spec §4 and gate §2's own `mobilization-preview` row say 409. The walk record — the document the phase's GREEN rests on — disagrees with the code it walked (`QA-164`).

## 5. Predicted-failing at the baseline (run first)

The thirty-four scenarios `SCENARIOS.md`'s closing line names, in the order to run them:

| Scenario | Prediction | Root pointer |
|---|---|---|
| M2-S-066 | a May payroll run prices ZERO contracts for عتويل after the July amendment | `inputs.ts` L373; `contract.repository.ts` L425–439 |
| M2-S-130 | a real unknown badge never reaches E-4's queue | `import.service.ts` L1619 (a LEFT JOIN, no INSERT) |
| M2-S-149 | E-6 shows zero for a man with an open advance and a held net | `person.controller.ts` L238–256 |
| M2-S-144 | an SS-enrolled person created through the app accrues EOS 0 | `eos/service.ts` L182–190; `identity.ts` L192–203 |
| M2-S-145 | E-10 404s for a man whose contract was closed first | `eos/service.ts` L155–165 |
| M2-S-067 | a late import attributes to an empty candidate list after an amendment | `attribution.service.ts` L88 |
| M2-S-079 | a future-dated close drops the man from this month's run today | `contract.repository.ts` L425–439 |
| M2-S-131 | T-7's `mapped_identifier` writes no identifier | `queue.service.ts` L216–316; `enums.ts` L322 |
| M2-S-048 | no screen calls `POST /persons/{id}/identifiers` | `app/src` (no caller) |
| M2-S-083 | a contract created by LE-2's HR lands in LE-1 | `contract.repository.ts` L378–392 |
| M2-S-187 | LE-2 reads and edits LE-1's org rows | `kernel/org/*` (no `scoped()`) |
| M2-S-119 | mobilised persons land in the default entity | `mobilization.repository.ts` L213 |
| M2-S-042 | a live-duplicate identifier is a 500 | `identifier.service.ts` L21–28; `error-envelope.filter.ts` L109 |
| M2-S-025 | no route moves a person to `active` | `person.service.ts` L72–86 |
| M2-S-026 | archive needs no reason and closes nothing; the badge still resolves | `person.service.ts` L260–286; `resolve.ts` L93–115 |
| M2-S-027 | the SS pot and hire date are free edits | `person.service.ts` L217–258 |
| M2-S-100 | two primaries on a merge → 500, not `MergeConflict` | `merge.service.ts` L86–87, L345; `0106` L50 |
| M2-S-072 | an amendment into a closed month is accepted | `contract.service.ts` L426–470 |
| M2-S-022 / S-217 | concurrent creates collide on the job number | `person.repository.ts` L287–296 |
| M2-S-058 | one man's two rows quarantine his punch | `resolve.ts` L155–161 |
| M2-S-043 | a scope-less badge is accepted and dead | `identity.ts` L231–252 |
| M2-S-044 / S-046 | `PUT /identifiers/{id}` and the identifier POST ignore scope and person | `identifier.service.ts` L37–70, L82 |
| M2-S-004 | a department closes over live contracts silently | `department.service.ts` L141–146 |
| M2-S-012 | headcount drops a future-closed man today | `job-title.service.ts` L49–56 |
| M2-S-112 | `PreviewStale` is 409 (the walk record says 422) | `mobilization.service.ts` L94 |
| M2-S-114 | a name agreement grows a contract without review | `mobilization.preview.ts` L307–325 |
| M2-S-134 | A-15's badge panel never shows a real badge | `A15Devices.tsx` L37–91 |
| M2-S-181 / S-219 | `hr` is the only seeded account that can create a person | `matrix.ts` identity rows; `seed/accounts.ts` |
| M2-S-001 | an LE-2 session edits LE-1's commercial contract | `commercial-contract.service.ts` (unscoped) |
| M2-S-020 / S-218 | CF-11 and the CF-9…16 register still open | `cohort-source.ts` L127; `STATUS.md` L1742–1749 |
| M2-S-213 | zero of seven dead controls has a production caller | `grep` per control |

## 6. Cross-module scenarios deferred explicitly

| What M2 hands over | Consumer | Scenario | What the consumer must assert |
|---|---|---|---|
| contract liveness under the run: the range, never the status; a superseded row is live for its months | M6/M7 (D6) | S-066, S-079, S-209 | `readContracts` by range (or a ruling on what `ended` means); AD-2 on the A2 witness |
| EOS's identity inputs: `hire_date`, `ss_enrolled_from` (unwritable), the last wage from a closed contract, the terminate-then-close order | M6/M7 (D6) | S-143…S-148 | the enrolled share, the settlement of a man already off the books |
| the SS pot and enrolment flag as free edits outside PD-396 | M6/M7 (D6) | S-027 | which write path the assessment trusts |
| the primary contract's mirror and its clearing on close | M6/M7 (D6) | S-039, S-075 | PD-391's fallback when the primary is cleared mid-month |
| the disbursement profile as-of the settlement (PD-375) | M6/M7 (D6) | S-121 | the instruction copies once and never re-reads |
| E-6's ledgers | M6/M7 (D6) | S-149 | who fills the envelope |
| the twelve phase-5 movers and the person-month refusal | M6/M7 (D6) | S-101, S-104 | — |
| `resolve()`'s contract; `device_work_code`; PD-133's scopes; the dead sighting queue and T-7's inert `mapped_identifier` | M4 (D4) | S-051…S-062, S-076, S-130…S-132, S-206 | the importer's use of the result; `QA-156` jointly; a rerun as the only re-resolution |
| the three customer questions | the customer (via M4-S-219) | S-204, S-207 | — |
| segment ↔ contract department; a closed department's segments; assignments outside the contract range | M3 (D3) | S-004, S-205 | `QA-112`; M3-S-042 |
| the classification movers; the cohort's tags the engines never see | M5 (D5) | S-105, S-139, S-208 | M5-S-069; `QA-120` |
| the grid's identity consequences; the scoping law's holes; data scopes; the external projection | M1 (D0/DX) | S-181, S-182, S-187, S-190, S-184, S-210 | `QA-90`/`QA-99` → `QA-166`; `QA-44` → `QA-159` |
| `client_approval_enabled`, delegations, quotations, package consumption, E-9 with the enrolment date, the ~200 flagged overrides | phases 6–8 | S-211 | unbuilt |

## 7. What this module deliberately did not do

- Did not run `pnpm test`, `pnpm gate:phase 1`, `pnpm db:seed`, any vitest, any browser, or any workbook — every «Expected API/DB» line and every prediction is a reading of source text and static code at `8010a27`. Whether the twenty phase-1 gate files are presently green is unestablished by this lane (the phase-1 gate run says they were at `e9f8a6b`; the api baseline at `722db90` is `4,407 / 1 (a09)`).
- Did not open a single `.xlsx`/`.xls` — every T1 number comes from the units' reports/docs, `analysis/excel-0{5,7}-analysis.md` and the fixture literals.
- Did not read `merge.repository.ts`, `identifier.repository.ts`, `onboarding.service.ts`, `document.*`, the lookups' bodies, or the org services beyond their refusals in full — the regions read are listed in `RULES.md` «Sources read»; the rest was grepped for the facts cited.
- Did not verify whether the corpus harness or any phase-5 spec exercises a superseded contract (`grep withSuccessor api/test/corpus api/test/gates/p5` → none is the whole check) — S-066's counter-indication is therefore an absence, not a contradiction.
- Did not compute what `nextMasterJobNumber` draws on today's seed (the walk's 88180 is the only measured number) — S-021 asks the tester.
- Did not resolve any of `QA-155`…`QA-170`, the eight updates, the DD-9 orientation, or the company-dimension question — all recorded, none adjudicated.
- Did not touch `qa/modules/M1-*`, `M3-*`, `M4-*`, `M5-*`, `qa/QA-MASTER.md`, `qa/SOURCE-MAP.md`, `qa/COVERAGE-PLAN.md`, or any file outside this module's directory, `qa/OPEN-QUESTIONS.md` §L (+ the eight update rows), `qa/STATE.md` §0/§11 and the drift row in `qa/BASELINE.md`.
- Did not modify product code, tests, docs, seeds, or the baseline worktree (`scratchpad/baseline`, detached at `8010a27`, left in place for the next module).
