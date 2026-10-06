# L5 — Evidence & coverage grounding

**Worktree:** detached at `cc909cb0` (branch `issues/gaps-merge`), read-only.
**Author:** L5 lane of the operational-map effort.
**Scope:** every screen in `app/src/nav/screens.ts` and the product's major workflows, scored by *level of evidence that it works* — not by what the other lanes say it does.

> **Correction to the brief, stated up front.** The task names "all 86 screens". `app/src/nav/screens.ts` declares **85** screens (`rtk grep -c "id: '"` = 85; A 21 + E 10 + R 11 + T 15 + P 13 + B 7 + C 2 + S 1 + N 1 + RP 4 = 85). `docs/screens.md:5,18` documented **82** for v1; PD-570 records the move "84→85" when A-21 was added (`docs/phases/DECISIONS.md:862`). There is no 86th screen in this worktree; the closest candidate is R-12 «استثناء تغطية مؤقت» (PD-579), which exists only on branch `issues/coverage-exception` (`git log --all`: `b6f10c8d feat(rostering): temporary roster coverage exception (R-12, PD-579)`) and is **not** in `screens.ts` at `cc909cb0`. This report therefore covers the 85 registered screens. `qa/screen-coverage-before-run-02.md:5` counted **84** registry screens at `1e0d89a` (26 Sep) — consistent with PD-570's "84→85" once A-21 landed (`docs/phases/DECISIONS.md:862`).

---

## 1. Scope & method — evidence sources read, and what each proves

I read only; no tests, seeds, servers, migrations or DB were run. Every claim below is anchored to a repository artifact. Sources fall into six families:

### 1.1 Automated-test artifacts

| Source | What it proves | Coverage |
|---|---|---|
| `api/test/**/*.spec.ts` | **572** spec files (per `rtk` inventory; `qa/SOURCE-MAP.md:18` recorded 364 at the older `500fff6`). API/integration/service behaviour, gates P0–P7, case bank A–M, invariants INV-1…INV-22, authz matrix, corpus gate, operations, kernel, money, platform. | Highest automated tier for the API half of every built module. |
| `app/test/**` | **132** files; `app/test/pages/*` = 115 files. Vitest + Testing Library page/component specs for every screen **except E-9, RP-1, RP-2, RP-3**. | Highest automated tier for the UI half. |
| `api/test/authz/{matrix.ts,matrix.*.spec.ts,screen-permissions.spec.ts}` | 10 roles × ~200 permission codes; `screen-permissions.spec.ts` fails any A/E/R/T/P screen whose `permission` is absent from the matrix (`app/src/nav/screens.ts:22-36` header documents this invariant). | Proves the *menu gate* matches the matrix for the phase-0/1/2 screens; all `billing.*`/`portals.*` codes were absent at baseline (`qa/OPEN-QUESTIONS.md:118`). |
| `api/test/invariants/inv-*.spec.ts` | 29 files for INV-1…INV-22 (`qa/COVERAGE-PLAN.md:10` notes INV-19 was owed at baseline). | Proves algebraic/schema invariants, not end-to-end operation. |
| `api/test/corpus/**` | The real-customer-data replay harness: `harness.ts` (2,678 lines), `expected-deltas.json`, 13 unit dirs each with `inputs.json/expected.json/exceptions.json/profile.json/manifest.json`, and 261 committed `<unit>-<ulid>.md` reconciliation reports in `out/`. | The only cell-level proof against real payroll workbooks. |
| `api/test/perf/*.perf.ts` | 17 files; run by a separate perf config, **not** CI or `gate:phase` (`qa/discovery/L6-debt-and-risk.md:259`). | Performance evidence only where manually run. |
| `tools/e2e/**` | A custom `playwright-core` **harness**, not a spec suite: `config.ts`, `browser.ts`, `nav.ts`, `act.ts`, `evidence.ts`, `smoke.ts`; `package.json` depends on `playwright-core ^1.63.0` only (`tools/e2e/package.json:22-24`). `qa/COVERAGE-PLAN.md:15` states "no Playwright suite exists". The one executable stage is `smoke.ts`, pinned to the run-01 stack (`tools/e2e/smoke.ts:18-22`). The package was committed `6a92a8e6` on 2026-09-28, **after** run-01, and no `.e2e-artifacts/` run output exists. | Evidence of a *planned* e2e path; **no committed proof it was ever run**. |
| `tools/corpus/units/*.py` + `tools/corpus/units/__init__.py:68-171` | The extractor registry mapping each corpus unit to its real workbook basename. | Proves which customer file each unit replays. |
| `tools/fixtures/money/**` | `lint:money` falsifiers (float arithmetic, TRUNC, number casts). | DX money-primitive evidence. |

### 1.2 Live QA / E2E artifacts

| Source | What it proves | Verdict |
|---|---|---|
| `qa/full-lifecycle-runs/2026-09-25-run-01/` | A real-user journey on **Phosphate July 2026**, cohort QA-E01…QA-E04 (real source rows, pseudonymized), commit `2767bd7`, isolated DB `tajwal_qa_e2e_r01`. Files: `REPORT.md`, `coverage.md`, `journey-log.md` (142 KB), `scope-and-environment.md`, `data/*`, `issues/E2E-001…E2E-008.md`, `improvements/UX-001/002`. | **FAIL, close BLOCKED** (`REPORT.md:3`). This is the single richest live-operational artifact in the repo. |
| `qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/` | Run-01 **fix verification + lifecycle completion** (26 Sep, build `1e0d89a`, Playwright headless, same r01 stack). `VERIFICATION-REPORT.md:3-7`: fixed E2E-001/003/004/007/008; E2E-006 partly fixed; E2E-005 still reproduces; July now **closed**; 8 new issues E2E-009…016. | Live tier. Answers Run-01's blocked end. |
| `qa/full-lifecycle-runs/2026-09-27-run-02/` | **Full-lifecycle Run 02** (27–28 Sep): live Playwright, **May 2026 Maint/Attarat** cohort R02-E01…E04, DB `tajwal_qa_e2e_r02`, API 3200 / app 4373. Files: `journey-log.md` (719 lines), `setup-plan.md`, `data/*`, `issues/E2E-R02-001…013`, `improvements/*`. No `REPORT.md`. Scope chosen in `qa/run-02-scope-selection.md` (`:16-18` May 1–31, `:24-26` CL-07/ATR/ATR-D02 pending, `:32-39` four aliases). | Live tier; **May finally closed** (`journey-log.md:719`); 13 issues. |
| `qa/rules-engine-runs/2026-09-26-run-01/` | **Rules-engine QA Run 01** (26 Sep, `077be05` + fix branch `d1399db0`): the causal chain config→activation→result proven for `rest_day_multiplier`, `ot_rule.multiplier`, `rounding`; 14 defects RE-001…014. Files: `REPORT.md`, `journey-log.md`, `rule-coverage.md`, `scenario-matrix.md`, `scope-and-environment.md`, `data/*`, `issues/*`. | Live tier for A-9/A-10/A-11/A-12/A-16. |
| `qa/rules-engine-runs/2026-09-27-run-02/` | **Rules-engine QA Run 02** (27 Sep): all 14 RE defects + 3 UX notes retested GREEN on `issues/rules-engine-fixes`; 10 new defects R2-001…010 + R2-UX-001, all fixed. Files: `REPORT.md` (258 lines), `journey-log.md`, `scenario-matrix.md`, `data/*`, `issues/R2-001…010`. | Live tier; closes the rules-engine findings. |
| `qa/gap-retests/2026-09-28/` | Targeted **gap retests** (28 Sep, detached `cc909cb0`, DB `tajwal_qa_gaps_r01`, API 3400 / app 4573): A-11 clone+apply (#001), E-3 recurring allowances (#003), A-13 ESS person-link (#004). `journey-log.md:17-46`. | Live tier; three gap-issues re-exercised. |
| `qa/run-02-scope-selection.md` (157 lines) | The **scope-selection study** that picked Run 02's May 2026 / Maint / Attarat cohort, with candidate-period comparison (`:7-14`), selected aliases (`:34`), real cases (`:43-50`), prerequisites (`:75-85`). | Design/evidence source; read-only SQL audit Q01–Q25 (`:100-128`). |
| `qa/screen-coverage-before-run-02.md` (348 lines) | The **per-screen coverage inventory before Run 02** (prepared 26 Sep, baseline `1e0d89a`): 87 rows (84 registry + login/invitation/landing), statuses FULLY/PARTIALLY/VISITED ONLY/NOT COVERED/NOT APPLICABLE, plus 72 features. Totals: 15 FULLY, 8 PARTIALLY, 6 VISITED, 55 NOT COVERED, 3 N/A (`:237-244`); only 29/87 screens opened (`:258`). | The authoritative pre-Run-02 baseline for §2/§3. |
| `docs/phases/STATUS.md` + `docs/phases/phase-N-*/gate.md` | Gate walks per phase (see §1.3). | Mixed: P1/P2/P5 "against running server/manual", P4/P6 browser (Playwright), P7 "HTTP + browser walk", P3 RED→AMBER, P0 component-only, P8 not started. |
| `qa/modules/M1…M5/{README,RULES,SCENARIOS,SELF-REVIEW}.md` | **823 scenarios** (M1 92, M2 220, M3 142, M4 228, M5 141) written against baseline `8010a27`, plus candidate questions `QA-79…QA-170`. | **Nothing was run** — each SELF-REVIEW says so verbatim (e.g. `qa/modules/M4-attendance/SELF-REVIEW.md:5`). They are falsifier *designs*, not results. |
| `docs/operations-guide/PROGRESS.md` | The operations guide. | **Zero browser walks**: "Phases 1–5 are **Documented** (none Verified — no browser walk yet)" (`docs/operations-guide/PROGRESS.md:266`; also `:190`; `docs/operations-guide/INDEX.md:4`). Its narrative "walks" are the guide's own constructed examples. |

### 1.3 Phase gate walks (the live tier, screen-by-screen)

| Phase | Verdict / commit | What was actually walked | Citation |
|---|---|---|---|
| P0 | done `c6c4d9e`, 02 Sep | Items 1 & 9 against the running server; **items 2–8 by component specs only**, "A human should still walk items 2–8" | `docs/phases/STATUS.md:1649` |
| P1 | **GREEN** `e9f8a6b`, 03 Sep | "all twelve §3 items walked against the running server" — E-1,E-2,E-3,E-4,E-5,E-7,E-8,A-1,A-2,A-4,A-11,A-13,A-18 | `docs/phases/phase-1-org-identity-access/gate.md:78-93` |
| P2 | **GREEN** `73088e4`, 03 Sep | nine of eleven green + 3 corrected; R-1…R-11, A-8. **Five visual claims not settleable — "no browser automation"** | `docs/phases/phase-2-rostering/gate.md:165,187-196` |
| P3 (P3-T22) | **RED** `3119ef2`, 13 Sep | items 1 (T-5 real OOXML PARTIAL/RED), 4 (T-1 456-row dept), 5 (paste note), 11 (offline RED) | `docs/phases/STATUS.md:340-360` |
| P3 (P3-T39) | **AMBER** `4d88e6f`, 18 Sep | "manual walk 12/12"; T-5,T-6,T-1,T-2,T-7,A-17,A-20,T-12,T-10/T-11,T-13/T-14; one red line: import 184.6 s vs 180 s | `docs/phases/STATUS.md:10,415-421`; `docs/phases/phase-3-attendance/gate.md:136-149` |
| P4 | **GREEN** `c5bd8be`, 17 Sep | §3 items 1,4,6,7,8 by API; **2 (T-1), 3 (T-7), 5 (T-4) in a browser (Playwright)**; found/fixed P4-FIX-16/17 | `docs/phases/phase-4-classification/gate.md:82-84` |
| P5 | **GREEN** `03e5905`, 18 Sep | "12/12 manual"; gate §3 names P-1,P-2,P-4,P-5,P-6,P-7,P-8,P-10,P-11,P-12,P-13,A-7,E-10; first run AMBER with 95 (d)-cells | `docs/phases/STATUS.md:12,250`; `docs/phases/phase-5-payroll/gate.md:146-159` |
| P6 | **GREEN** `e8a09b2`, 19 Sep | **10/10 §3 items walked in a browser**; C-1,C-2,N-1,A-14,A-18,A-19,S-1; found six defects the green suite missed | `docs/phases/STATUS.md:13,221-232` |
| P7 | **GREEN** `dc9dbf3`, 24 Sep | "HTTP + browser walk 125/127 + 24/26"; B-1…B-7, A-4,E-3,A-10; item breakdown is in `tajwal-p7-work/runs/walk3/` **outside the repo** | `docs/phases/STATUS.md:14,2520-2528` |
| P8 | **not started** | waits for customer report templates | `docs/phases/STATUS.md:15` |

**1.3a The post-gate live runs (untracked, see §1.7).** Beyond the phase gate walks, four more live runs were executed, in order:

| Run | When / build | What it proves | Citation |
|---|---|---|---|
| Run-01 fix **verification** | 26 Sep, `1e0d89a`, Playwright, r01 stack | E2E-001/003/004/007/008 **fixed**; E2E-006 partly; E2E-005 still repro; **July closed** end-to-end; 8 new issues E2E-009…016 | `VERIFICATION-REPORT.md:3-8,24-33,64-80,82-92` |
| **Rules-engine Run 01** | 26 Sep, `077be05` + fix branch | rules editor unsaveable as shipped; config→activation→result proven for 3 kinds; RE-001…014 | `qa/rules-engine-runs/2026-09-26-run-01/REPORT.md:5-11,48-80` |
| **Rules-engine Run 02** | 27 Sep, `issues/rules-engine-fixes` | all RE defects retested GREEN; R2-001…010 found+fixed; RE-014 field-confirmed | `qa/rules-engine-runs/2026-09-27-run-02/REPORT.md:10-26,83-113` |
| **Full-lifecycle Run 02** | 27–28 Sep, May 2026 Maint/ATR | full lifecycle on a **holiday-bearing real month**: A-8, A-9/A-10, E-7 reject→resubmit, T-1 source hours, T-7, P-2/P-3/P-4/P-8/P-10/P-11/P-12; **May closed**; 13 issues E2E-R02-001…013 | `qa/full-lifecycle-runs/2026-09-27-run-02/journey-log.md:9-719` |
| **Gap-retests** | 28 Sep, detached `cc909cb0` | A-11 clone+apply (PASS after retry), E-3 recurring allowances (PASS), A-13 ESS person-link (PASS / duplicate-invite FAIL) | `qa/gap-retests/2026-09-28/journey-log.md:17-46` |

### 1.4 Design/requirements/decision sources (context, not proof)

- `docs/PRD.md`, `docs/requirements.md`, `docs/screens.md` (82-screen catalog; screen ids), `docs/left-questions.md`.
- `docs/phases/DECISIONS.md` (PD-1…PD-580): the authoritative record of what changed *because* of QA. Lines `:851-871` alone contain PD-547 (E2E-009 close/withdraw), PD-560/561/562/563/564/565/567/568/570/572/573/574/575/576/577/578 — all "found by QA" fixes.
- `docs/discovery/L2…L6` actually live at `qa/discovery/L2-excel-verification.md`, `L3-application.md`, `L4-phase-specs.md`, `L5-customer-voice.md`, `L6-debt-and-risk.md` (there is no `docs/discovery/` directory).

### 1.5 Real customer data (`docs/files-sent-from-them/`, 15 files)

`Cementra Salary_5_2026.xlsx`, `Cementra Other Salary_5_2026.xlsx`, `GAS_Salary_5_2026.xlsx`, `Golden Salry_5_2026.xlsx`, `Maint_Salary_5_2026.xlsx`, `Shutdown Salray 4_5 2026.xlsx`, `Cementra Other Salary_7_2026.xlsx`, `JPMC & Shadeeh Salary_7_2026.xlsx`, `Phosphate_Salary_7_2026.xlsx`, `Tadamon_Salary 7 2026.xlsx`, `AMCO Housekeeping 7-2026.xlsx` + `.pdf`, `Transaction_July_2026.xlsx`, `FILO_20260815-101013.xls`, `old hr system.docx`. Inventory, sheet names and dimensions are in `qa/discovery/L2-excel-verification.md:11-25`.

### 1.6 Seed data — the "works only with fixtures" axis

`packages/seed-data/src/{core,employees,roster,attendance,payroll,billing}.ts` and `api/db/seed/**` create the clients, sites, departments, devices, holiday calendars, rule sets/templates, close policy and OT gate that most tests and the QA run relied on. Run-01 records explicitly what was reused from seed vs created through the UI (`qa/full-lifecycle-runs/2026-09-25-run-01/REPORT.md:34-46`; counts at `scope-and-environment.md:55-63`: 7 clients, 8 sites, 261 persons, 286 contracts, 13 import batches, **0 payroll runs**). Anything demonstrated only against seed fixtures is marked **seed** in this report.

### 1.7 Provenance of the newest QA sources — untracked, not committed at `cc909cb0`

**Correction to the first edition of this report.** That edition stated that `qa/rules-engine-runs/**`, `qa/gap-retests/**`, `qa/screen-coverage-before-run-02.md` and a second full-lifecycle run did not exist. They did exist, but **only as untracked files in the owner's live tree**; the orchestrator has since copied their Markdown into this worktree. `git status --porcelain qa/` at `cc909cb0` returns `??` for every one of them:

```
?? qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/
?? qa/full-lifecycle-runs/2026-09-27-run-02/
?? qa/gap-retests/
?? qa/rules-engine-runs/
?? qa/run-02-scope-selection.md
?? qa/screen-coverage-before-run-02.md
```

They are therefore **read-only evidence of the same status as the rest, but not part of the `cc909cb0` commit** — anyone reproducing this audit from a clean clone of the commit will not see them. Within the copied files, no source is modified. What each contains:

- **`qa/rules-engine-runs/2026-09-26-run-01/`** — `REPORT.md` (165 lines), `journey-log.md` (291 lines), `rule-coverage.md`, `scenario-matrix.md`, `scope-and-environment.md`, `data/A-discovery…D-protection.md`, `issues/RE-001…RE-014.md`, `improvements/UX-001/002`. Establishes: config→activation→result for `rest_day_multiplier`, `ot_rule.multiplier`, `rounding`; the A-9/A-10 editor was **unsaveable as shipped at `077be05`** (`REPORT.md:9`); 14 defects.
- **`qa/rules-engine-runs/2026-09-27-run-02/`** — `REPORT.md` (258 lines), `journey-log.md`, `scenario-matrix.md`, `data/*`, `issues/R2-001,002,004,005,006,007,008,009,010`. Establishes: all RE defects + UX notes retested GREEN on `issues/rules-engine-fixes`; 10 new defects found and fixed; RE-014 confirmed fixed in the field (`REPORT.md:48-57`).
- **`qa/full-lifecycle-runs/2026-09-27-run-02/`** — the live May-2026 run: `journey-log.md` (719 lines) is the result record; `setup-plan.md` (218 lines) is Lane A's plan; `data/{D2-payroll-vs-oracle,H-holiday-allowance-analysis,assumptions,synthetic-data}.md`; `issues/E2E-R02-001…013.md`. **No `REPORT.md`.**
- **`qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/`** — `VERIFICATION-REPORT.md` (112 lines), `journey-log.md` (118 lines), `issues/E2E-009…016.md`.
- **`qa/gap-retests/2026-09-28/`** — a single `journey-log.md` (46 lines).
- **`qa/run-02-scope-selection.md`** (157 lines) and **`qa/screen-coverage-before-run-02.md`** (348 lines).

The original "no second full-lifecycle run" and "no May Maint/Attarat run-02" findings are **superseded**: Run 02 is exactly a May 2026 Maint/Attarat lifecycle run, and `qa/run-02-scope-selection.md:16-18` records the selection. `docs/phases/DECISIONS.md:851-871` (PD-547, PD-560…578) was already citing these runs' findings; that evidence is now present to audit.

Still genuinely absent from the worktree: the Run 02 `REPORT.md` (only the journey log exists), and any run whose issues use the `E2E-R02-014/015` ids (they are named in `journey-log.md:705` as candidates but have no issue files).

**Method note.** I read the QA meta-documents, module self-reviews, gate/STATUS walk records, run-01's report+coverage+journey+issues, the corpus registry and latest `out/*.md` bucket blocks, and the current code for the findings I contrast in §6. I mapped each screen to the API spec bundle of its domain via `qa/SOURCE-MAP.md` and to its app page spec via the file inventory. Where a screen has no app spec, I say NONE.

---

## 2. Per-screen evidence table

**Evidence tiers (highest reached):**
- **(a)** code only — implementation exists, no automated test found.
- **(b)** automated tests — api specs and/or app page specs.
- **(c)** live E2E / QA run — browser walk or full-lifecycle run (with stage ids).
- **(d)** real customer data — corpus unit or workbook replay exercising the screen's engine (run-01 cohort is real data too).
- **(e)** not operationally verified — prototype/no QA, or seed-only.

Legend for the API column: `pN` = `api/test/gates/pN/*`; `host` = `api/test/operations`, `kernel`, `money`, `platform`; `cases/x` = case bank; `inv` = invariants; `authz` = matrix. "seed" flags evidence that only exists on seeded fixtures.

### A — Administration (admin)

| id | titleAr | app spec | api specs (dir → examples) | QA/live | real data | tier | QA findings affecting it |
|---|---|---|---|---|---|---|---|
| A-1 | العملاء والعقود التجارية | `a01.spec.tsx` (+`a01-billing-params`) | `p1` (org-crud-dated, client-archive-lifecycle, seed-idempotent), `authz` | P1 walk; run-01 B02/B10 | — (client config; E2E-003 probe) | **c** | E2E-003 (duplicate code generic error — now fixed, `client.service.ts:19`); E2E-002 is a requirements question |
| A-2 | المواقع والأقسام | `a02.spec.tsx` | `p1` (site-create, site-profile-apply, org-crud-dated), `p2` holidays | P1 walk; run-01 B02/B10/C03 | — | **c** | E2E-002; QA-159 (no entity scoping on org reads), QA-163 (department close bare UPDATE) |
| A-3 | حزم العمل وأوامر الشراء | `a03.spec.tsx` | `p1` (work-packages-list-paging) | P1 walk (A-3 via item 12) | — | **c** | — |
| A-4 | قوائم الأسعار | `a04.spec.tsx` | `p1` (price-list-preview-diff, title-rate-not-in-money-path, seed-idempotent) | P1 walk; P7 walk (rate chain) | price/rate evidence indirect (`Maint`/`GAS`/`JPMC` `Sheet1`) | **c** | G-01 (price list cannot be linked at contract creation); R-42 (corrections 404 after successor, P7) |
| A-5 | المسميات الوظيفية والدرجات | `a05.spec.tsx` | `p1` (job-titles-list-query, job-title-archive-lifecycle, title-rate-not-in-money-path) | P1 walk; run-01 B02 | — | **c** | — (gate forbids money-path read of title rates — `docs/phases/README` additions) |
| A-6 | القوائم المرجعية | `a06.spec.tsx` | `p1` (lookups) | P1 walk | bank/currency columns in every file | **c** | PD-571: `ss`/`advance` reason domains moved to A-6 |
| A-7 | أنواع الإجازات | `a07.spec.tsx` | `p5` (leave-type-read, leave-tiers-conditional, sick-does-not-carry-over, leave-cap-symmetric) | P5 walk (A-7 in §3) | leave rules across 7 workbook `Sick`/`Annual` sheets | **c** | DD-15 (accrual window unconfirmed); QA-56 (leave line lacks type discriminator) |
| A-8 | تقويم العطل الرسمية | `a08.spec.tsx` | `p2` (holiday-binds-authored-days, holiday-change-regenerates-day-kind), `gates/a8/holiday-block-confirmation` | P2 walk (A-8 item 10); run-02 **B01** (archive May 1, add/confirm May 26, confirm May 25+Eid block, CL-07 recognition; UI+SQL, `journey-log.md:9-54`) | **Maint May 2026** — 6-day PH block `SALARY!AD4:AI4`, 48h `Friday!AV` allowance (`setup-plan.md:9-11`) | **d** | QA-35 (`2026-05-26` missing from seed; 1 May seeded contradicting source); May 26 name «وقفة عرفة» is an ASSUMPTION (`assumptions.md:9`); H analysis rejects the 48h target (`data/H-holiday-allowance-analysis.md:117-128`) |
| A-9 | إصدارات مجموعات القواعد | `a09.spec.tsx` | `p0` (25+ incl. activation-guardrails, dry-run-money-difference, rule-set-retire-archive-audit, seed-idempotent) | P0 (component only); P6 deep-link; rules-engine run-01 **could not activate as shipped `077be05`** (RE-004/009), retested GREEN on fix branch; run-02 **B03/B06/B08** (fork, dry run, activate, `journey-log.md:58-158`) | — | **c** | RE-008 (dry run priced only monthly — PD-568 fixed), RE-013 (stale fork reverts live rules — P0, PD-560/561 fixed), RE-005/006/007; E2E-R02-006 (activation cannot be backdated — open, PD-580) |
| A-10 | محرّر القواعد | `a10.spec.tsx` (+`a10-bands`) | `p0` (rule-create-http, rule-validation, targeting-property, template-version-snapshot, rule-parameter-labels) | P0 (component only; P7 walk names A-10); rules-engine run-01 save always 422'd as shipped (RE-001/002/003) then fork→edit→dry-run→activate proven on fix branch; run-02 **B04** created 13 ATR-targeted rules, SQL-verified (`journey-log.md:60-83`) | — | **c** | R2-005 (save never checked parameter pattern — PD-564 fixed); R2-007 (income-tax bracket save silent); UX-001 (English snake_case param labels — fixed) |
| A-11 | بروفايلات المواقع | `a11.spec.tsx` | `p0` (profiles-complete, site-profile-apply), `p1` (site-profile-clone-apply) | P1 walk (item 12); run-01 C03 apply disabled; run-02 **B02** clone FAILed (HTTP 404, E2E-R02-001); gap-retests **#001** clone+apply PASS after retry + A-2 apply, audit (`gap-retests/2026-09-28/journey-log.md:17-25`) | — | **c** | E2E-R02-001 (clone returned 404, filed open at `journey-log.md:55-57`) was fixed in `accb08f0`; gap-retests #001 on 28 Sep saw one FAIL then clone PASS + apply PASS (`gap-retests/2026-09-28/journey-log.md:17-25`) — a run-order/harness retry, not a product regression |
| A-12 | اكتمال الإعدادات | `a12.spec.tsx` | `p0` (completeness-gap-and-ambiguity, -acknowledge-http, -denominator, -person-scope) | P4 browser (items 6,7); run-02 **B05/B08** (report run, 0 errors/95 warnings, acknowledge, `journey-log.md:84-118,129-158`) | — | **c** | QA-101 (no statutory marker), QA-11 (completeness invites gap); RE-009 (acknowledge wire-key mismatch made activation unreachable — fixed `d1399db0`); R2-002 (audit picker demo data) |
| A-13 | المستخدمون والأدوار والصلاحيات | `a13.spec.tsx` (+`a13-ess-link`, `a13-grants`) | `authz` (matrix.*, permission-coverage), `p0` field-visibility, `p1` (ess-person-link), `p6` | P1 walk; run-02 **B15** (role/person-link controls inspected, E2E-R02-004, `journey-log.md:331-336`); gap-retests **#004** ESS invite linked to R02-E02 + relink PASS, duplicate-invite FAIL (`gap-retests/2026-09-28/journey-log.md:38-46`) | — | **c** | E2E-R02-004 (ESS invite cannot link a person — fixed `67111843`); QA-90/QA-99 (roles not customer-signed; auditor seeded as super_admin); gap-retest #004 duplicate-invite Arabic message FAIL (open) |
| A-14 | سلاسل الاعتماد | `a14.spec.tsx` | `p6` (state-machine, submit-enters-the-chain, close-policy-resolution, chain) | P6 browser (10/10) | — | **c** | G-17/G-18 (chain gaps); run-01 C04 close policy exercised |
| A-15 | أجهزة البصمة والتسجيل | `a15.spec.tsx` | `p3` (device-registry-reads/writes, device-enrolled-badges, device-pull-and-silence, device-silence-reconcile, device-alert-rules) | P3 walk (gate item) ; run-01 B06 | `Transaction_July` device serials/depts | **c(+d)** | QA-150 (device alerts no lifecycle; reconcile job no caller), QA-92 (jobs never scheduled) |
| A-16 | التاغات (الوسوم) | `a16.spec.tsx` | `p0` (targeting-property, tag membership) | P0 (component only) | — | **b** | QA-120 (rule subjects carry `tags: []` so tag-targeted rules never match) |
| A-17 | تفويضات العمل الإضافي | `a17.spec.tsx` | `p3` (authorisation-document-required, overtime-routes, per-department-policy), `p4` (authorisation-gate-from, authorised-split) | P3 walk; run-01 B09 (read-only form); run-02 **C08** created a QA-OT-01 authorization for the DERIVED midnight case (`journey-log.md:377-380`) | OT in Phosphate/Maint source (not paid); authorisation is DERIVED synthetic | **c** | R2-008 (OT reason domain empty — A-21 added, PD-570); R2-010 (accepted closed-month dates — PD-565 fixed `6652eae4`); R2-006 (`requested_by` was the employee) + R2-009 (list hid requester) — both fixed; QA-149 |
| A-18 | المستخدمون الخارجيون والتفويضات | `a18.spec.tsx` (+`a18-delegations`, `a18-reverify-state`) | `p1` (external-lifecycle, scoped-external-rep), `p6` (delegation-resolution, suspended-login-message) | P1 walk; P6 browser (items 5,8) | — | **c** | QA-93 (offboard route requires staff-realm code → external admin cannot remove), QA-89 (lapse doesn't revoke live sessions) |
| A-19 | مدد الطوابير والتصعيد | `a19.spec.tsx` | `p6` (escalation-idempotent), `cases/m/m9-sla-escalation`, `p3` (queue-sla-*) | P6 browser (item 7) | — | **c** | QA-141 (deferred items read «متأخر» but escalation skips them) |
| A-20 | مصفوفة أزمنة التنقّل | `a20.spec.tsx` | `p3` (travel-matrix-reads, travel-matrix-symmetric, geographic-implausibility) | P3 walk (gate item) | Shidiya 4.5 h travel (not in any file — authored) | **c** | QA-140 (implausibility measures in-to-in), QA-248-class home-entity scoping |
| A-21 | رموز الأسباب | `a21.spec.tsx` | `host`/`p0` reason-code tenancy (`reason-code-tenancy`, `pd571-reason-reference-lists`) | run-02 **B13** created `QA-OT-01` in `overtime_authorization` (`journey-log.md:309-310`); gap-retest context for A-17 | — | **c** | R2-008 (new screen PD-570; `overtime_authorization`/`ss`/`advance` domains stay unseeded by owner ruling, PD-570/571) |

### E — Employees & contracts (employee)

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| E-1 | سجل الموظفين | `e01.spec.tsx` | `p1` (identity-resolution, seed-witnesses, audited-reads), `cases/a` | P1 walk (E-1+F3); run-01 B03 | shutdown ghost rows / name-keyed joins (`05/shutdown`, `05/cementra-main`) | **c(+d)** | E2E-005 (no name disambiguation, fixed path not found); QA-166 (hr sole identity writer) |
| E-2 | ملف الموظف (hidden from nav) | `e02.spec.tsx` (+`e02-logic`) | `p1` (draft-person-guard, audited-reads, field-visibility), `gates/e2/person-ss-registration` | P1 walk (masking); run-01 B03/B04/C01; run-01 **verification V1** (SS wage + enrolled-from edited with reason, audit rows = 4); run-02 **B11/B14/D02/D03** (SS, destinations) | — | **c** | **E2E-007** (no UI path for `ss_registered_wage` — fixed, verified `VERIFICATION-REPORT.md:32`; field at `E02EmployeeFile.tsx:781`); QA-165 (`PUT /persons` edits SS wage with no reason); QA-157; run-02 destinations for P-10 are SYNTHETIC IBANs |
| E-3 | ربط وإدارة العقود المتعددة | `e03.spec.tsx` (+`e03-logic`) | `p1` (two-concurrent-contracts, contract-overlap-is-persistent, contract-shape-rules, e3-contract-allowance) | P1 walk (amend); run-01 B04; run-02 **B11/D03** (allowance field absent → E2E-R02-003); gap-retests **#003** add/amend/end/overlap-refusal PASS (`gap-retests/2026-09-28/journey-log.md:26-37`) | عتويل two contracts (`Cementra`/X7); Maint monthly contracts | **c(+d)** | **E2E-006** (شفتات unit — partly fixed; legacy hourly contracts cannot be amended, E2E-011); E2E-R02-003 (recurring allowance input — fixed `eaa4a399`, gap-retest #003 PASS); QA-155 (superseded contract prices nothing); E2E-013 (closed-month amend no check) |
| E-4 | ربط معرّفات البصمة | `e04.spec.tsx` | `p3` (e4-badge-mapping, badge-map-reprocess, unknown-badge-sighting-flow), `inv-18` | P1 walk (sightings); run-01 B06 | FILO `TEJ###`/`TB###` badges | **c(+d)** | QA-156 (unknown badge unreachable via UI), QA-169 (`ambiguous_badge` counts identifiers not candidates) |
| E-5 | دمج السجلات المكرّرة | `e05.spec.tsx` | `p1` (merge, draft-person-guard), `inv-08` | P1 walk (merge) | name+"1" twins, hand-merged spellings (`05/shutdown`) | **c(+d)** | QA-161 (two primaries → raw 500 on "the most dangerous write") |
| E-6 | الحساب المالي للموظف | `e06.spec.tsx` | `p5` (advance-balance-excludes-future, settlement-components-list), `p5` reads | — | advances ledgers (`سلف`, 206 rows May) | **b** | QA-17 (E-6 returns literals for every person despite P5 landing) |
| E-7 | التسجيل الميداني (Touch) | `e07.spec.tsx` | `p1` (onboarding, onboarding-submit-notifies, draft-person-guard), `cases/a` | P1 walk; run-01 B03; run-01 **verification V1** (orphan draft resumed); run-02 **B09/B10/D01** (submit/reject R02-E01 then correct→resubmit→approve, `journey-log.md:159-168,428-440`) | — | **c** | **E2E-001** (in-progress draft unreachable — fixed, `VERIFICATION-REPORT.md:27`); E2E-005 (duplicate-name disambiguation — **still reproduces**, `VERIFICATION-REPORT.md:30`); E2E-R02-002 (rejected draft cannot be corrected — fixed `f56b485f`) |
| E-8 | كشف المباشرات (Touch) | `e08.spec.tsx` | `p1` (mobilization-preview), `cases/a` | P1 walk (item) | shutdown `المباشرات` sheet (118 workers, undated) | **c(+d)** | QA-167 (`matched_existing` by id+free-text name) |
| E-9 | الأرصدة الافتتاحية | **NONE** | none found (`surfaces/migration` is a P8 stub — `qa/QA-MASTER.md:80`) | none | opening balances only as «ترحيل 2025» carry-overs | **(e)** | P8 not started; control totals not received |
| E-10 | نهاية الخدمة | `e10.spec.tsx` | `p5` (eos-from-hire-date, eos-enrolled-share-parameter) | P5 walk (E-10 in §3) | no EOS evidence in any file | **b** | DD-6 unconfirmed; QA-157 (`ss_enrolled_from` NULL → EOS 0 for app-created SS staff) |

### R — Rostering (roster)

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| R-1 | أنواع الشفتات | `r01.spec.tsx` | `p2` (generator-handover-split, transition-rules) | P2 walk (item 2); run-02 **B12** created QA-R02-D/N (`journey-log.md:199-200`) | GAS 12h/16h shifts (still missing from `SHIFT_TYPES`); Maint D/N windows are ASSUMPTIONS | **c** | L6 carry-forward: GAS 12h/16h shift types missing; run-02 clock windows synthetic (`setup-plan.md:99`) |
| R-2 | تعريفات الدورات | `r02.spec.tsx` | `p2` (generate-idempotent, generator-handover-split, seed-phosphate-plan-matches-fixture) | P2 walk (item 3); run-01 B05; run-02 **B12** 4 QA-R02 cycles (`journey-log.md:223-226`) | Phosphate `Roster` 403-day plan; Maint D/N/OFF May roster | **c(+d)** | PD-92/PD-99 (boundary-split trace); PD-580 cycle-backed assignments; run-02 derived +62d/anchored cycles |
| R-3 | سجل الأنماط | `r03.spec.tsx` | `p2` (dedup-finder), `host` pattern-list/duplicates specs | P2 walk (item 4); run-01 B05 (VISITED ONLY per `screen-coverage-before-run-02.md:82`); run-02 **B12** 4 QA-R02 patterns (`journey-log.md:246-249`) | pattern codes `KK` 248 May vs 208 Jul | **c(+d)** | VA §17.1 (KK differs by month); QA-106 (Tadamon `T` 260 vs 310) |
| R-4 | الخطة السنوية (الفوسفات) | `r04.spec.tsx` | `p2` (phosphate-plan-fixture, required-hours-faces), `cases/b/b3` | P2 walk (item 1); visual claim unconfirmed | Phosphate 403-day `Roster` | **c(+d)** | PD-92 boundary-split; visual LTR-day-axis unverified |
| R-5 | خط زمن الإسنادات | `r05.spec.tsx` | `p2` (assignment-split-and-open-ended), `host` (cycle-backed-assignments, assignment-list-search) | P2 walk (item 5); run-01 B05; run-02 **B12/D04** assignments incl. E01 after `f56b485f` (`journey-log.md:265,305-307,455-457`) | — | **c** | **Q-P2-1** (PUT on segment's own start — 409 now, design question open); QA-112; run-02 split/close not exercised (drawer only) |
| R-6 | قلب الروستر (Touch) | `r06.spec.tsx` | `p2` (flip-forward-only-and-role, flip-preview-stale, g4-single-employee-midmonth-flip), `cases/b/b5` | P2 walk (item 6) | — | **c** | QA-107 (`split_at_handover` on rest day crashes 500), QA-33/QA-104 (cutover semantics) |
| R-7 | عرض المطلوب | `r07.spec.tsx` + `app/test/r07-has-no-mutations.spec.ts` | `p2` (projection-*, required-hours-faces), `inv-02*`, `inv-22` | P2 walk (item 8); run-01 B05 | Phosphate/Maint required hours | **c(+d)** | PD-99 trace; INV-2 (never stored) enforced |
| R-8 | الأشهر الخاصة | `r08.spec.tsx` | `p2` (special-period-window) | P2 walk (item 9) | special month «رمضان» meeting-voice only | **c** | L6 carry-forward: `special-period.ts` no callers / SQL twin drift |
| R-9 | إعلان روستر العميل | `r09.spec.tsx` (+`r09-declaration-editor`) | `p2` (variance/dedup), `host` (declaration-import-duplicate-code) | P2 walk (item 11) | Maint client D/N/OFF `12*2`; JPMC `Roster` | **c(+d)** | QA-106; seed writes `'12*2'` but validator refuses it (422, L6:69) |
| R-10 | فروقات الروستر | `r10.spec.tsx` | `p2` (roster-variance-hours), `host` (variance-client-site-scope) | P2 walk (item 11) | Maint 24/39 declared vs 42 paid | **c(+d)** | VA §17.9; QA-105 (billing face of absence reduction unsettled) |
| R-11 | أيام الانتقال | `r11.spec.tsx` | `p2` (transition-rules, generator-handover-split), `cases/b/b5` | P2 walk (item 7) | X7 §3.1–3.2 (6-hour transition days) | **c(+d)** | PD-92; visual "no edit control" unconfirmed |

### T — Attendance (attendance)

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| T-1 | شبكة الدوام الشهرية | `t01.spec.tsx` (+`t01-logic`, `t01-day-detail`, `t01-totals`, `t01-classification-footer`, `t01-t04-month-picker`) | `p3` (ingestion-pipeline, roster-day-grain, star-ingest), `p4` (grid-midnight-split, identity-br1, person-month-buckets), `inv-09` | P3 AMBER items 4/5; P4 browser item 2; run-01 B08/B11; run-02 **C03/C03d/D06/D06b** manual source-hours entry + correction (`journey-log.md:351-364,464-465,490-491`) | Phosphate `الدوام` formula blocks; Transaction_July; **Maint May 2026 daily totals** `الدوام!D10:AH24` | **d** | **E2E-004** (phantom holiday — fixed, `VERIFICATION-REPORT.md:29`); QA-137 (rounded payable defeats >24h flag); QA-151 (`deriveDayKind` order); E2E-015 (closed-day lock hardcoded); E2E-012 (stale buckets until payroll) |
| T-2 | كشف الدوام اليومي للقسم (Touch) | `t02.spec.tsx` (+`t02-logic`) | `p3` (daily-sheet-list/print/sign, out-of-roster, manual-from-to) | P3 walk; run-01 B09; run-02 **C12/D07** out-of-roster acceptance (28 records) (`journey-log.md:388-397,466-467`) | Phosphate/Maint out-of-roster days | **c(+d)** | E2E-004 inherits; run-02 C12 saw 4 harness step-stops before PASS (accepted state did not render first time) |
| T-3 | كشف الدوام الأسبوعي للقسم (Touch) | `t03.spec.tsx` | `p3` (daily-sheet-*) | P3 walk (sheet family) | — | **c** | — |
| T-4 | شهر الموظف الواحد | `t04.spec.tsx` (+`t04-coverage`, `t04-split`) | `p4` (person-month-buckets, person-day-layer), `p3` (person-day-alerts) | P3 walk; P4 browser item 5; run-01 B08/B11; run-01 **verification V2** (matches AC-1 after reclass); run-02 repeated readbacks **C05/C10/C14/D10/D11** (`journey-log.md:367-368,403-406,473-475`) | Phosphate per-contract splits; Maint May per-alias totals | **d** | P4-FIX-17 (per-contract buckets null — fixed `ffe5bcf`); QA-131 (reclassification override layer); E2E-015 (no closed-day lock) |
| T-5 | وحدة استيراد البصمة | `t05.spec.tsx` | `p3` (import-*, biotime-export-ooxml, filo-upload-end-to-end, import-templates, import-rerun) | P3 AMBER item 1; run-01 B07 | Transaction_July (142 punches), FILO_20260815 | **d** | QA-23 item 2 (real OOXML) / item 11 (offline); QA-29; QA-138/QA-139 (FILO repair no caller) |
| T-15 | إدارة قوالب الاستيراد | `t15.spec.tsx` | `p3` (import-templates) | not in gate walk | — | **b** | — |
| T-6 | فاحص البصمات | `t06.spec.tsx` | `p3` (punch-day-reads, re-012-rerun-closed-batch) | P3 walk; run-01 B09/B11 | Transaction_July raw punches | **c(+d)** | QA-134 (`correction` above device seconds bypasses ceiling); QA-147 (machine pair onto manual key double-counts) |
| T-7 | إجراءات تحت التحقق | `t07.spec.tsx` (+`t07-logic`, `t07-classification-kinds`) | `p3` (queue-actions, queue-sla-*, queue-uniqueness), `p4` (queue-kind-availability), `operations/classification-coverage/*` | P3 walk; P4 browser items 3/4; run-01 B09/C04; run-02 **C15/D09** 40+11 OT decisions accepted_unauthorised, **D302** 13 negative_net decisions (`journey-log.md:415-416,470-471,616-646`) | FILO 182 queue rows (defined, not worked); Maint source OT | **c(+d)** | QA-124 (auto-picks first reason), QA-117 (undecided midnight choice doesn't block close), QA-119 (deciding role denied); E2E-R02-012 (negative-net decision not wired to run — fixed `efa132b2`); E2E-014 (closed-month decisions offered) |
| T-8 | إدخال التعديلات والتجاوزات (Touch) | `t08.spec.tsx` | `p3` (manual-from-to, grace-vs-discretion, t08-falsifiers) | P3 walk | PD-250 device-seconds bug class | **c** | PD-250/PD-249/PD-270 (rounding/paste defect classes) |
| T-9 | الكشف اليومي الموقَّع (Touch) | `t09.spec.tsx` | `p3` (daily-sheet-sign/print) | P3 walk | AMCO signed paper (31 sheets) | **c(+d)** | AMCO signed 12,484.9 vs computed 12,485.5 |
| T-10 | الالتقاط دون اتصال (Touch) | `t10.spec.tsx` | `p3` (offline-week, sync-*, reference-slice, stale-reference-revalidation), `app/test/pwa/*` | P3 AMBER item 11 | — | **c** | G-19; QA-29 (tablet enrolment absent at baseline); `issues/E2E-...` offline |
| T-11 | حالة المزامنة (Touch) | `t11.spec.tsx` | `p3` (sync-status, refresh-queue-*) | P3 AMBER item 11 | — | **c** | G-19; QA-29 |
| T-12 | صحة الأجهزة | `t12.spec.tsx` | `p3` (device-health, device-silence-reconcile) | P3 walk; run-01 B06 | Transaction_July devices | **c(+d)** | QA-150 (alert lifecycle), QA-92 (reconcile job no caller) |
| T-13 | تعارض الروستر مع الدوام | `t13.spec.tsx` | `p3` (mismatch-three-way, roster-mismatch-detector) | P3 walk | — | **c** | QA-142 (detector has no route/scheduler) |
| T-14 | الروستر مقابل الفعلي | `t14.spec.tsx` | `p3` (roster-vs-actual) | P3 walk | Phosphate roster vs punches | **c(+d)** | PD-15 (T-14 added third meeting) |

### P — Payroll (payroll)

Every P screen's *engine* is additionally exercised by the corpus gate against real workbooks; the corpus proves computation, the screen proof is the separate column.

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| P-1 | لوحة الدورة الشهرية | `p01.spec.tsx` (+`p01-period-nav`, `p01-workflow-counts`) | `p5` (pay-cycles-list, period-nav-floor, run-lifecycle) | P5 walk; P6 item 7; run-02 **D201/D401** month navigation read (`journey-log.md:508-511,672-674`) | 10 payroll workbooks (engine) | **c** | E2E-R02-008 (P-1/P-2 no navigation beyond the rolling 3-month window — fixed, `ISS-008:51-53`); G-19 |
| P-2 | تشغيل الرواتب | `p02.spec.tsx` (+`p02-period-nav`, `p02-classification-refusal`) | `p5` (run-*, payroll-run-*, corpus-*, negative-net-decisions, tax-brackets-empty-halts) | P5 walk; run-01 C01; run-02 **D203-D209b/D303/D405-D407** audit→post_audit→payment on real May Maint data (`journey-log.md:522-532,647-656,691-695`) | all 10 payroll units cell-level; **Maint May 2026** (`D2-payroll-vs-oracle.md:14-17`) | **d** | **E2E-007** (SS halt — fixed); **E2E-008** (wrong label — fixed `P11Close.tsx:132`); E2E-R02-013 (overrides vanish on re-run — fixed `e1bb5106`); E2E-R02-009/012 (negative-net halt not clearable — fixed `efa132b2`); QA-121 |
| P-3 | مقارنة الإصدارات | `p03.spec.tsx` | `p5` (run-diff-reasons, run-lifecycle) | P5 walk; run-02 **D205** version diff read (`journey-log.md:533-542`) | — | **c** | QA-79 (decision-record lag) |
| P-4 | قسيمة الراتب | `p04.spec.tsx` (+`p04-group-slip-lines`) | `p5` (settlement-components-*, leave-line-carries-type, negative-net-decisions), `host` trace-shape | P5 walk; run-01 C02; run-01 **verification V2** (correct slip only by tab index); run-02 **D205/D207-D207e/D404** override propose→approve→apply + carry decisions (`journey-log.md:533-577,683-689`) | customer SALARY sheets per alias; Maint May net comparison (`D2-payroll-vs-oracle.md:14-17`) | **d** | **E2E-010** (P-4/portal/P-12 sum every version's slip and open the oldest, halted one — fixed `VERIFICATION-REPORT.md:62`); E2E-016 (overrides on frozen snapshot); E2E-006 (rate unit); PD-397 |
| P-5 | طلبات الإجازات والأرصدة | `p05.spec.tsx` | `p5` (leave-requests-list, leave-tiers-conditional, leave-cap-symmetric) | P5 walk | leave in 7 files | **c** | DD-15; QA-56 |
| P-6 | السلف | `p06.spec.tsx` | `p5` (advance-*, advances-list), `cases/h` | P5 walk; run-02 **C16** UI probe BLOCKED — no issue-date/schedule control (`journey-log.md:407-414`) | advances `سلف` ledgers (206 May rows) | **c(+d)** | E2E-R02-007 (advance instalment scheduling UI absent — fixed `214d4531`); QA-48 (reopen reassemble collision) |
| P-7 | التسويات والفروقات | `p07.spec.tsx` | `p5` (settlement-components-*, override-*) | P5 walk | shutdown cycle | **b(+)c** | QA-48/QA-49 (suspense left open) |
| P-8 | تقدير الضمان الاجتماعي | `p08.spec.tsx` | `p5` (ss-ceiling-2026-3733, ss-distinct-days-two-contracts, ss-pot-warning-requires-reason, ss-reservation-*) | P5 walk; run-02 **D206** May SS readback (4 aliases, 7.5%, `journey-log.md:543-548`) | SS in 7 files, 7 thresholds; Maint monthly SS 7.5% | **c(+d)** | VA §17.3 (thresholds), §17.15 (Maint contradiction); QA-101/QA-157 |
| P-9 | دورة التواريخ الحرة | `p09.spec.tsx` | `p5` (assignment/cycle-window, flat-cycle-*), `cases/j` | P5 walk | Shutdown 456-row cycle | **c(+d)** | BR-19 half-month; L6 carry-forward |
| P-10 | الصرف وتعليمات الدفع | `p10.spec.tsx` | `p5` (payment-file-download/recall/void, channel-schemas, payment-file-excludes-held), `cases/i` | P5 walk; run-02 **D209-D214/D306/D410** scope, channel data, bank file generate, export, edit/void (`journey-log.md:589-610,658-661,703-705`) | shutdown zero IBANs; channels «علاونة»/«محفظة»; run-02 synthetic IBANs | **c** | E2E-R02-005 (scope omitted May — fixed `b8df63c7`); E2E-R02-010 (export returns metadata, no download — fixed PD-574, but `journey-log.md:658-661,703-705` shows #010 **still failing** at run-02 time); E2E-R02-011 (edits after file generation — fixed PD-575); QA-49 |
| P-11 | إقفال الفترة | `p11.spec.tsx` (+`p11-readiness`, `p11-two-step`) | `p5` (close-*, reopen-*, frozen-payment-run-immutable), `gates/e2/close-withdraw` | P5 walk; P6 item 7; run-01 C04; run-01 **verification** (propose→self-approve 403→U-133 approve→`closed`, snapshot frozen); run-02 **D411** propose (201) → withdraw (200) → re-propose (200) → self-approve 403 → U-133 approve (200) → closed (`journey-log.md:706-719`) | — | **c** | **E2E-007/E2E-008/E2E-009** (blocks, label, withdraw — fixed PD-547); E2E-013/014/015/016 post-close gaps (open); QA-117 |
| P-12 | تجميع التسوية | `p12.spec.tsx` | `p5` (settlement-halves-and-siblings, assembled-payslip-current-run) | P5 walk; run-02 **D210** one settlement + instruction per alias (`journey-log.md:591-594`) | shutdown 456-row single settlement | **c(+d)** | QA-48; E2E-010 (summed-version net, fixed) |
| P-13 | التحويلات الداخلية | `p13.spec.tsx` | `p5` (transfer-moves-not-copies, transfers-list) | P5 walk | «نقل»/«على راتبه» periods | **c** | INV-4 detector; PD-578 negative-net lines |

### B — Billing (billing)

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| B-1 | بنود الفوترة | `b01.spec.tsx` | `p7` (billing-sheet-source, line-kinds, priced-twice-zero-double-entry, run-line-kinds) | P7 walk (125/127) | AMCO hours matched to signed paper | **c(+d)** | DD-8; QA-14 (no `billing.*` in matrix at baseline); R-42 |
| B-2 | بنّاء الفواتير | `b02.spec.tsx` | `p7` (invoice-aggregation-no-names, invoice-issue-freezes, invoice-preview-applies-nothing) | P7 walk | no invoice file exists | **c** | R-42 (invoice list 422, P7 walk); DD-10/DD-18 |
| B-3 | كتالوج البنود غير العمالية | `b03.spec.tsx` | `p7` (non-labor-lines, schema-0701-0708) | P7 walk | — | **c** | — |
| B-4 | الربحية | `b04.spec.tsx` | `p7` (profitability-decomposition, billing-face-split, special-period-gap-both-faces) | P7 walk | AMCO | **c(+d)** | area not client-reviewed; QA-105/QA-109 |
| B-5 | كشف الفوترة حسب مصدر التصنيف | `b05.spec.tsx` | `p7` (billing-sheet, reconciliation-paid-hours, run-classification-gate) | P7 walk | AMCO checkout-time rule | **c(+d)** | VA §17.12–13 (Holiday=Friday), س48 |
| B-6 | الإشعارات الدائنة وتعديل الفواتير | `b06.spec.tsx` | `p7` (credit-note-second-approver, correction-*), `inv-19` | P7 walk | — | **c** | INV-19 (immutability); DD-18 |
| B-7 | عروض الأسعار | `b07.spec.tsx` | `p7` (quotation-accept-preview, quotation-detail, quotation-locked-after-send) | P7 walk (quotation list 500 found) | — | **c** | P7 walk: quotation list returned 500; area unreviewed |

### C / S / N / RP — Portals & reporting (portal)

| id | titleAr | app spec | api specs | QA/live | real data | tier | QA findings |
|---|---|---|---|---|---|---|---|
| C-1 | بوابة العميل — الكشف اليومي (Touch) | `c01.spec.tsx` | `p6` (portal-read-audited, portal-scope-predicate, portal-reason-codes), `cases/m/m5-portal-scope-matrix*`, `inv-14-portal` | P6 browser (items 1,2,4) | — | **c** | QA-93 (offboard unreachable), QA-89 (lapse doesn't revoke sessions); E2E-R02-003 scope matrix (700 rows) |
| C-2 | بوابة العميل — الكشف الشهري (Touch) | `c02.spec.tsx` | `p6` (portal-*), `cases/m/m5-*` | P6 browser | — | **c** | as C-1 |
| S-1 | بوابة الموظف (Touch) | `s01.spec.tsx` | `p6` (state-machine), `cases/m/m12-employee-portal-own-data-only` | P6 browser (item 9, 375 px) | — | **c** | DD-11 (portal language for foreign reps) |
| N-1 | مركز الإشعارات | `n01.spec.tsx` + `app/test/sse-bell.spec.tsx` | `p6` (notification-router, events-route-authorised) | P6 browser (item 10); run-01 B03 | — | **c** | PD-454; QA-15 (SSE had answered 403 since P4-T10; now authorised) |
| RP-1 | مصمّم التقارير | **NONE** | none (`surfaces/reporting` stub — `qa/QA-MASTER.md:79`) | none | — | **(e)** | P8 not started |
| RP-2 | مشغّل التقارير والتصدير | **NONE** | none (`surfaces/reporting` stub) | none | — | **(e)** | P8 not started |
| RP-3 | سجل الاستثناءات والتجاوزات | **NONE** | none found | none | ~200 override cells not turned into fixtures | **(e)** | P8 not started; PRD says RP-3 replaces ~200 invisible cells |
| RP-4 | مستكشف سجل التدقيق | `rp4-audit-explorer.spec.tsx` | `p0` (audit-spine, override-ledger), `inv-10` | P6 walk (item 7 reaches A-9/P-11; audit not named); rules-engine run-02 **R2-002** found the rule picker served demo data (fixed `1c9bdb09`) | — | **c** | P8 not started but audit read API exists; R2-002 (audit picker demo data + unlabelled verbs — fixed) |

**Tier roll-up (85 screens):** **(d) 6** — screens whose own engine/workflow is exercised on a real customer month: **A-8** (Maint May holiday block), **T-1** (Maint May source hours), **T-4**, **T-5** (Transaction_July import), **P-2**, **P-4** (payroll-vs-oracle on Maint May / Phosphate July). **(c) 73**. **(b) 2** — automated tests only, no live walk found: A-16, E-6. **(e) 4** — E-9, RP-1, RP-2, RP-3. No screen is **(a)** code-only: every registered screen except the four (e) screens has an app page spec, and all have API specs. (Screens marked `c(+d)` in the table still count as **(c)** here unless their own engine/workflow was cell- vs oracle-compared; their data sources are real, but the screen was not driven on that data.)

---

## 3. Per-workflow evidence

Tier vocabulary as §2. "QA run step" cites the stage that exercised it (`B01…C05` = run-01; `P0…P7` = gate walk phase).

| Workflow | Tier | Citations | QA run step |
|---|---|---|---|
| Org/client setup (client, commercial contract, dated versions/successor) | **c** | `api/test/gates/p1/org-crud-dated.spec.ts`, `client-archive-lifecycle.spec.ts`; `app/test/pages/a01.spec.tsx`; `docs/phases/phase-1-org-identity-access/gate.md:80-93` | P1 walk item 9; run-01 **B02** (`coverage.md:20`) |
| Sites/departments (dated open/close, price override) | **c** | `gates/p1/site-create`, `site-profile-apply`; `a02.spec.tsx`; `gate.md:80-93` | P1 item 9; run-01 **B02** |
| Job titles/rates (rates are prefill only) | **c** | `gates/p1/title-rate-not-in-money-path`, `job-titles-list-query`; `a05.spec.tsx` | P1 walk; run-01 **B02** |
| Commercial contracts & price lists (preview→apply, clone) | **c** | `gates/p1/price-list-preview-diff`; `a03/a04.spec.tsx` | P1 item 10; run-01 **B02** |
| Shifts (shift types, midnight crossing, handover) | **c(+d)** | `gates/p2/generator-handover-split`; `r01.spec.tsx`; `gate.md:167-179` | P2 item 2; run-01 **B05** |
| Cycles (definition + generate slices) | **c(+d)** | `gates/p2/generate-idempotent`, `seed-phosphate-plan-matches-fixture`; `r02.spec.tsx`; cases/b/b3 | P2 item 3; run-01 **B05** |
| Work patterns (site×period scoped, dedup) | **c(+d)** | `gates/p2` + `host/pattern-*`, `dedup-finder`; `r03.spec.tsx` | P2 item 4; run-01 **B05** |
| Yearly/monthly roster planning (403-day plan, PH-exclusive المطلوب) | **c(+d)** | `gates/p2/phosphate-plan-fixture`, `projection-ph-difference`; `r04/r07.spec.tsx`; `inv-02*`, `inv-22` | P2 item 1; run-01 **B05** (المطلوب matches source rows) |
| Roster assignment (dated segments, split, open-ended) | **c** | `gates/p2/assignment-split-and-open-ended`; `r05.spec.tsx`; run-02 **B12/D04** assignments incl. E01 after the `f56b485f` fix | P2 item 5; run-01 **B05**; run-02 **B12/D04** |
| Roster changes / reassignment (mid-month, month boundary) | **c** | `gates/p2/g4-single-employee-midmonth-flip`; cases/b/b5 | P2 item 5/6 |
| Roster flip (preview→confirm, transition days) | **c** | `gates/p2/flip-forward-only-and-role`, `flip-preview-stale`, `transition-rules`; `r06/r11.spec.tsx` | P2 items 6/7 |
| Coverage exceptions | **(e)** for the registered product | No route/screen at `cc909cb0`; R-12 exists only on branch `issues/coverage-exception` (`b6f10c8d`) | none |
| Client roster declaration (D/N/OFF, `12*2`) | **c(+d)** | `gates/p2`; `r09.spec.tsx`; Maint/JPMC `Roster` sheets; `qa/discovery/L2-excel-verification.md:64` | P2 item 11 |
| Fingerprint devices (registry, pull, health, silence) | **c(+d)** | `gates/p3/device-*`, `device-silence-reconcile`; `a15.spec.tsx` | P3 gate item; run-01 **B06** |
| Badge/device mapping (quarantine unknown badges) | **c(+d)** | `gates/p3/e4-badge-mapping`, `badge-map-reprocess`, `unknown-badge-sighting-flow`; `inv-18` | P1 sightings walk; run-01 **B06** |
| Attendance import (BioTime xlsx, FILO xls, CSV, columns) | **c(+d)** | `gates/p3/import-*`, `biotime-export-ooxml`, `filo-upload-end-to-end`, `filo-verification-unit`; `t05.spec.tsx` | P3 AMBER item 1; run-01 **B07** (142 punches) |
| Attendance inspection (punch inspector, exact seconds) | **c(+d)** | `gates/p3/punch-day-reads`; `t06.spec.tsx` | run-01 **B09/B11** |
| Manual attendance corrections (from-to, reason, ceiling) | **c** | `gates/p3/manual-from-to`, `grace-vs-discretion`, `t08-falsifiers`; `t08.spec.tsx` | P3 walk item |
| Pairing (state machine, cleanup, FILO night repair) | **d** | `gates/p3/pairing-rate`, `filo-verification-unit`; cases/c; run-01 pairing (1050/1054 = 99.6%) | run-01 **B07/B09**; `REPORT.md:79` |
| Daily review / queues (20 kinds, SLA, escalation) | **c(+d)** | `gates/p3/queue-*`, `roster-mismatch-*`; `t07.spec.tsx`; `cases/m/m9`; run-02 **C15/D09** 51 OT decisions, **D302** negative_net decisions (`journey-log.md:415-416,470-471,616-646`) | run-01 **B09/C04**; run-02 **C15/D09/D302** |
| Daily sheet signing (both parties) | **c** | `gates/p3/daily-sheet-sign/print`; `t09.spec.tsx` | P3 walk |
| Monthly employee review (T-4) | **c(+d)** | `gates/p4/person-month-buckets`; `t04.spec.tsx`; run-02 repeated T-4 readbacks C05/C10/C14/D10/D11 (`journey-log.md:367-368,473-475`) | P4 browser item 5; run-01 **B11**; run-02 **C/D** |
| Overtime (authorised/unauthorised split) | **c** | `gates/p4/authorised-split`, `unauthorised-overtime-reconciliation`; `a17.spec.tsx`; `inv-21`; run-02 **C08** created a QA-OT-01 authorization for a DERIVED case (`journey-log.md:377-380`) | P3/P4 walks; run-01 **B09/C04** (22 accepted_unauthorised); run-02 **C8** (authorisation created) |
| Rest-day work (rest multiplier, out-of-roster) | **c(+d)** | `gates/p2/projection-*`, `gates/p4` rest semantics; cases/b/b8 | P2/P4 walks; run-01 **B09** (4 rest days accepted) |
| Public holidays (per-client recognition, allowance) | **d** | `gates/p2/holiday-*`; `a08.spec.tsx`; PD-573; cases/e/e9; run-02 **B01** A-8 archive/add/confirm + CL-07 recognition (`journey-log.md:9-54`); Maint May real PH block `SALARY!AD4:AI4` | P2 item 10; run-02 **B01** |
| Absence (reduces المطلوب, blocks) | **c** | `gates/p2/projection-*`; `inv-02-absence-reduction-scope`; run-01 absence on QA-E02 | run-01 **B11** (absence 29 Jul MATCH) |
| Exceptions/overrides ledger | **c** | `gates/p0/override-ledger`; `gates/p5/override-*`, `applied-override-*`; `inv-12` | P5 walk; run-01 **C04** (4 blocker overrides) |
| Classification (BR-1 buckets, midnight/PH, person-day) | **d** | `gates/p4` (37), cases/d (7), `03e5905` corpus; PD-349/PD-562 | P4 browser items 2/3/5; run-01 **B08/B11** |
| Rules engine (targeting→resolution→templates, dry run, activation) | **c** | `gates/p0` (32), cases/m; PD-560…570; rules-engine run-01 (RE-001…014) and run-02 (all retested GREEN, R2-001…010); run-02 **B03/B04/B05/B06/B08** fork→edit→completeness→dry-run→activate on ATR rules (`journey-log.md:58-158`) | P0/P6 walks; rules-engine runs 01/02; run-02 B03-B08 |
| Payroll preparation (inputs, allowances, leave, advances) | **c** | `gates/p5/run-appends-*`, `run-picks-up-general-allowance`, `allowance-proration`, `advance-*` | P5 walk; run-01 **C01** |
| Payroll run (six pay models, versions) | **d** | all 10 `corpus-*` specs (d=0); `gates/p5/run-*`, `pay-model-witnesses`; run-01 payroll layer PASS; run-02 **D203-D209b/D405-D407** Maint May audit→post_audit→payment completed (`journey-log.md:522-532,691-695`) | P5 walk; run-01 **C01**; run-02 **D2** |
| Overrides → exceptions ledger | **c** | `gates/p5/override-apply-blocked-after-close`, `override-writes-ledger`; `inv-12` | run-01 **C04** |
| Approvals (close chain, two-step, client approval) | **c** | `gates/p6/close-*`, `submit-enters-the-chain`; cases/m/m1..m4 | P6 browser; run-01 **C04** |
| Negative net (BR-9e decisions) | **c** | PD-578 `DECISIONS.md:870`; `gates/p5/negative-net-decisions`, `applied-override-inv12-final-net`; `inv-12`; run-02 **D301-D304/D403/D404** 13 decisions recorded+applied, halt cleared (`journey-log.md:611-656,679-689`) | run-01 `verification` named it; run-02 **D3/D4** exercised it live (E2E-R02-009/012) |
| Rerun / withdraw (a run, a close) | **c** | `gates/p5/run-reentrant-new-row`, `reopen-*`; PD-547 withdraw; `gates/e2/close-withdraw`; run-02 **D411** propose→withdraw→re-propose→approve (`journey-log.md:706-719`) | run-01 **C04**; run-01 verification; run-02 **D4** |
| Month close (P-2 freeze → P-12 → P-10 → P-11 propose/approve, reopen) | **c** | `gates/p5/close-two-actors`, `frozen-payment-run-immutable`, `reopen-with-reason`; `p11.spec.tsx`; run-01 verification closed July; run-02 **D411/D412** closed May, snapshot frozen (`journey-log.md:706-719`) | P5 walk; run-01 **C04** (blocked); run-01 verification (closed); run-02 **D4** (closed) |
| Post-close (frozen month, guards) | **c** | `gates/e2/closed-month-controls`, `gates/p5/override-apply-blocked-after-close`; run-01 C05 (never reached); run-01 verification found E2E-013/014/015/016; run-02 **D215/D307** post-close guards | run-01 **C05 BLOCKED**; run-01 verification; run-02 **D2/D3** |
| Billing (lines, invoice, non-labor, credit notes, quotations, profitability) | **c(+d)** | `gates/p7` (37), `money/billing` (7), cases/k (6) | P7 walk (125/127 + 24/26) |
| Reports (designer/runner, exceptions ledger, audit) | **(e)** (RP-1/2/3); **c** for RP-4 | `surfaces/reporting` stub; RP-4 has `rp4-audit-explorer.spec.tsx` + `gates/p0` audit; rules-engine run-02 **R2-002** exercised RP-4's rule picker (fixed `1c9bdb09`) | none for RP-1/2/3 (P8 not started); rules-engine run-02 for RP-4 |
| Notifications | **c** | `gates/p6/notification-router`, `events-route-authorised`; `n01.spec.tsx`, `sse-bell.spec.tsx` | P6 item 10 |
| Portals (client approve/reject, employee self-service) | **c** | `gates/p6/portal-*`; cases/m/m5-portal-scope-matrix (700 rows), m12 | P6 browser items 1–4, 9 |

---

## 4. Real customer files: what the system is proven to handle vs. what has no feature evidence

### 4.1 Proven against real customer data (corpus-replayed, cell-level)

The corpus harness replays 12 units (registry `tools/corpus/units/__init__.py:68-171`; TS gates `api/test/gates/p5/corpus-*.spec.ts`). Latest committed reports (`api/test/corpus/out/<unit>-<ulid>.md`) all show **(d) defects = 0**; the committed gate assertion is only `d == 0` (`corpus-05-maint.spec.ts:45`, `corpus-05-shutdown.spec.ts:38`), so this proves "no unexplained difference", not a positive reproduction of every figure.

| Unit | Real workbook | Sheet(s) | Comparison | Latest (a)/(b)/(c)/(d) |
|---|---|---|---|---|
| 05/cementra-main | `Cementra Salary_5_2026.xlsx` | `SALARY`,`Friday`,`سلف`,`Sick`,`Sheet1` | payroll cell-level | 1/55/73/**0** (`out/05-cementra-main-01M37FBEZ…md`) |
| 05/cementra-other | `Cementra Other Salary_5_2026.xlsx` | `SALARY`,`5_2026` | payroll cell-level | 3/12/0/**0** |
| 05/gas | `GAS_Salary_5_2026.xlsx` | `SALARY` | payroll cell-level | 0/36/4/**0** |
| 05/golden | `Golden Salry_5_2026.xlsx` | `SALARY`,`Annual`,`Sick`,`Friday!AV` | payroll cell-level | 9/14/17/**0** (b verified against 0 derived) |
| 05/maint | `Maint_Salary_5_2026.xlsx` | `SALARY` | payroll cell-level | 86/84/7/**0** (b vs 0 derived) |
| 05/shutdown | `Shutdown Salray 4_5 2026.xlsx` | `All (Salary)`,`DATA`,`المباشرات`,`السلف المصدر`,`السلف تجميع`,`الدوام` | payroll cell-level | 0/0/**152**/**0** (all accepted-difference) |
| 07/amco-housekeeping | `AMCO Housekeeping 7-2026.xlsx` | `7-2026` | **hours-only** REG/OT/OTH | 0/0/0/**0** (empty cohort — proves nothing reconciled) |
| 07/cementra | `Cementra Other Salary_7_2026.xlsx` | `SALARY`,`7_2026` | payroll cell-level | 6/12/0/**0** |
| 07/jpmc-shadeeh | `JPMC & Shadeeh Salary_7_2026.xlsx` | `SALARY`,`الدوام`,`Friday`,`Sick`,`سلف`,`Roster`,`Sheet1`,`Sheet1 (2)` | payroll cell-level | 2/44/22/**0** |
| 07/phosphate | `Phosphate_Salary_7_2026.xlsx` | `SALARY`,`Friday`,`البدلات`,`Sick`,`Annual`,`السلف`,`الدوام`,`Roster`,`نقدي`,`بنك` | payroll cell-level | 1/70/11/**0** |
| 07/tadamon | `Tadamon_Salary 7 2026.xlsx` | `SALARY`,`Friday`,`البدلات`,`Sick`,`Annual`,`السلف`,`الدوام`,`SITE` | payroll cell-level | 0/4/4/**0** |
| 07/transaction-fingerprint | `Transaction_July_2026.xlsx` | `20260804` | **classification/presence-only** | 0/0/0/**0** (**no money, empty cohort**) |

Run-01 additionally proves, on **real Phosphate July data**: المطلوب matches source `Roster` rows; worked days, actual hours, the 29 Jul absence, accepted rest days and roster-assisted pairing all MATCH; duplicate-import refusal; automatic classification; and the payroll formulas reproduce the attendance the product recorded, line for line (`qa/full-lifecycle-runs/2026-09-25-run-01/data/attendance-checkpoint.md`; `data/payroll-comparison.md:180`).

**Run 02 additionally proves, on real May 2026 Maint/Attarat data** (untracked; §1.7): four alias source-hour sets entered in T-1 and read back (`journey-log.md:357-366`); a real 6-day PH block created/confirmed in A-8 and recognised for CL-07 (`:9-54`); the payroll run completed on it (`:691-695`); and a product-net vs source-net comparison for all four aliases (`data/D2-payroll-vs-oracle.md:14-17`: E01 353.4838 vs 470.4694, E02 415.1612 vs 589.9597, E03 527.4076 vs 659.3322, E04 748.5020 vs 895.0867 — the deltas are rule differences, no payroll-line arithmetic defect filed). The orchestrator's holiday-allowance analysis (`data/H-holiday-allowance-analysis.md:117-128`) **rejects** the claim that the customer pays a separate 48 h holiday allowance: the six PH days sit inside the BR-6a `AP` gap, and the `holidayDayContribution` worked-PH gate stays an open owner/spec question (`:90,128`).

### 4.2 What the real files contain that has **no** corresponding feature evidence

From `qa/discovery/L2-excel-verification.md:245-255` ("What the evidence does NOT cover"), with sheet/column names verbatim:

- **Pay models never exercised by money:** true «مقطوع» lump-sum; Tadamon's unused `A` pattern (25d/300h); shift OT in money (GAS shift OT = 0h); Phosphate's `يوميات` branch (textually dead); the `شهري` PH ×1.25 branch (unused in every file) — `L2…:249`.
- **Payroll features with zero file evidence:** income tax (in no file); SSC company share 14.25%; EOS/settlement computation; disbursement execution (shutdown has zero IBANs); payroll versions/diff/close/two-step close; transfers «نقل» — `L2…:250`.
- **Attendance features with zero file evidence:** manual from-to entry; punch-inspector UI; review queues (FILO's 182 queue rows are defined but no queue workflow was worked); OT authorisation; travel-time matrix; signed-sheet *approval* workflow; offline PWA capture; device management; **a punch→grid rounding rule is positively disproven**; FILO merge/dedup — `L2…:251`.
- **Platform/rules engine:** nothing — no workbook expresses rule sets, targeting or traces (`L2…:252`).
- **Workflow/portals/billing documents:** no invoice, credit note, coverage-commitment or profitability file; no approval chains/SLAs/delegations/notifications anywhere (`L2…:253`).
- **Migration:** opening balances only as «ترحيل 2025» carry-overs; hire dates only via `المباشرات` (April-only, 118 undocumented) (`L2…:254`).
- **Columns that exist in files but whose semantics are unresolved:** «الرقم المرجعي» (empty Phosphate 40/40, Tadamon 36/36, 112 shifted refs — `qa/SOURCE-MAP.md:52`); BioTime `Work Code` attribution for multi-contract workers (L5/N6); `Sheet1` families (س48, `qa/discovery/L2-excel-verification.md:40`); `باقي السلف` VLOOKUP `#REF!` ⇒ 0 forever (`L2…:138`); `سلم لم توزع` (6,470 JOD, 16/206 vouchers keyless — `L2…:40`).
- **May/Maint gaps confirmed by Run 02:** the source general allowance `D` has **no native E-3 input path** (`SALARY!D36/D37/D46/D50`; `setup-plan.md:95,215`; E2E-R02-003 confirmed fixed later by `eaa4a399`); the source has **daily totals, not punch times** so no midnight/lateness/pairing oracle exists for May (`run-02-scope-selection.md:50`); ATR has **no site profile** and the seeded `MAINT` profile is daily/hourly with PH multiplier off (`run-02-scope-selection.md:81`); the CL-07/ATR/ATR-D02 source-to-product mapping is **UNVERIFIED** (`:26,94`); May 26 is absent from the seed and May 1 recognition contradicts the source (`setup-plan.md:12`); and P-10 did not expose May at run-02 time (`E2E-R02-005`, fixed `b8df63c7`).
- **Site/month gaps:** no month-6 file; month 5 missing JPMC/Phosphate/Tadamon/AMCO/Attarat; month 7 missing GAS/Golden/Maint/Shutdown; no regular Attarat payroll; no separate JPMC/Shadeeh file; no client portal; no quotations (`qa/discovery/L2-excel-verification.md:247-248`).

### 4.3 Seed-only functionality (distinguish from real-data exercise)

- All clients, sites, departments, devices, holiday calendars, rule sets/templates, close policy, OT gate and the four site profiles in the default DB are **seeded** (`packages/seed-data/**`, `api/db/seed/**`). Run-01's reusable prerequisites were exactly these (`REPORT.md:34-37`; counts `scope-and-environment.md:55-63`).
- The **pilot site captures** default to `DEFAULT_SITE_ID='JPMC'` on the sync path (`qa/OPEN-QUESTIONS.md:279`) — a seed-shaped behaviour, not a configured customer site.
- Identity/attendance/payroll tests predominantly build their worlds from `api/test/fixtures/**` and `packages/seed-data` (e.g. 240 synthetic employees with ~8 % dual contracts — `qa/SOURCE-MAP.md:55`). These prove the code path, not customer operation. Only the corpus units and run-01 reach real data (tier **d**).
- `07/amco-housekeeping` and `07/transaction-fingerprint` have **empty cohorts** (0/0/0/0), so they prove "hours/classification presence" only — `qa/QA-MASTER.md:55-56`.
- **Run 02's synthetic-vs-sourced boundary** (untracked; §1.7): salaries are SOURCED (400/400/600/710 JOD), SS 7.5% applied; the disbursement IBANs, `QA-OT-01` reason, `QA-R02-*` shift/cycle/pattern codes and the A-CLOCK operator date are **SYNTHETIC/DERIVED** and must never be read as customer facts (`data/synthetic-data.md:7-58`; `data/assumptions.md:9-11`). The May 26 holiday name «وقفة عرفة» is an ASSUMPTION. The four aliases are pseudonymized source rows with the crosswalk outside the repo.

---

## 5. Open QA findings still unresolved (as the QA reports state them)

The QA registers are explicit: "**Nothing here is resolved**" (`qa/OPEN-QUESTIONS.md:3`), 170 items at last count (`qa/STATE.md:12`). The following affect operational flows and are *stated open in the QA artifacts*. (Where the current worktree code now fixes one, §6 says so and the item is marked **superseded in code**.)

### 5.1 Run-01 (Phosphate July 2026) — `issues/E2E-001…008`

| ID | Finding | Severity | Operational effect | Code status at `cc909cb0` |
|---|---|---|---|---|
| E2E-007 | No UI path for `ss_registered_wage`; SS-covered slips halt | Critical P0 | Blocks payment, close, C05 | **superseded in code** (`E02EmployeeFile.tsx:781`, `E02/logic.ts:42`; PD via `gates/e2/person-ss-registration`) |
| E2E-004 | Midnight second pass invents holiday hours on every night shift (23 crossings, 135 h) | High P1 | Feeds phantom premium into payroll/billing | **superseded in code** (`runner.ts:1304` — splits only when a crossing *touches* a recognised PH) |
| E2E-006 | شفتات rate stored "JOD/hour" but priced monthly | High P1 | Data-integrity / pricing unit | **partly fixed** — new شفتات contracts locked to «JOD/شهر»; legacy hourly contracts cannot be amended (E2E-011); `VERIFICATION-REPORT.md:31` |
| E2E-001 | In-progress E-7 draft unreachable after reload | Medium P2 | Onboarding draft loss | **fixed**, verified (`VERIFICATION-REPORT.md:27`; `E07FieldOnboarding.tsx:208`) |
| E2E-008 | P-11 mislabels SS halt «صافي سالب»; checklist green while close impossible | Medium P2 | Close-readiness misleading | **fixed**, verified (`VERIFICATION-REPORT.md:33`) |
| E2E-005 | Duplicate-name onboarding no disambiguation | Low P3 | Identity validation | **STILL REPRODUCES**, explicitly not fixed (`VERIFICATION-REPORT.md:30`) |
| E2E-003 | Duplicate client code → generic server error | Low P3 | Validation feedback | **fixed**, verified (`VERIFICATION-REPORT.md:28`) |
| E2E-002 | Project-manager sees all clients | — | requirements question, not a defect | n/a |

### 5.2 Rules-engine QA runs 01/02 — findings now sourced, all fixed except owner questions

Sources (untracked, §1.7): `qa/rules-engine-runs/2026-09-26-run-01/REPORT.md:63-80` (all 14 defects) and `qa/rules-engine-runs/2026-09-27-run-02/REPORT.md:85-113` (retest + R2-001…010). `qa/rules-engine-runs/2026-09-27-run-02/REPORT.md:10-26` verdict: **GREEN with one open item**, and `:177-208` lists the still-unresolved areas (OT reason vocabulary, `ss`/`advance` domains unseeded, tax unverified DD-5, T-2 closed-month queue UNVERIFIED, holiday-kind rules untested for lack of a holiday). These are the same findings `DECISIONS.md:851-871` records as PD-560…578:

- **E2E-R02-001** A-11 clone/apply site profile (fixed `accb08f0`).
- **E2E-R02-002** rejected E-7 draft correctable (fixed `f56b485f`).
- **E2E-R02-003** recurring contract allowances (fixed `eaa4a399`).
- **E2E-R02-004** A-13 employee self-service login link (fixed `67111843`).
- **E2E-R02-006 / PD-580** backdated rule-set activation (fixed `855d966e`, `35184154`).
- **E2E-R02-007** P-6 advance instalment scheduling (fixed `214d4531`).
- **E2E-R02-008 / PD-576** P-1/P-2 period navigation back to earliest data (fixed `65dc1aee`; `DECISIONS.md:868`).
- **E2E-R02-010 / PD-574** P-10 payment-file export + month-scoped files (fixed `14d9692a`; `DECISIONS.md:866`).
- **E2E-R02-011 / PD-575** filing freezes instruction until void/recall (fixed `db965c1d`; `DECISIONS.md:867`).
- **E2E-R02-012 / PD-578** three BR-9e negative-net decisions (fixed `efa132b2`; `DECISIONS.md:870`).
- **E2E-R02-013 / PD-577** applied overrides persist across run versions (fixed `e1bb5106`; `DECISIONS.md:869`).
- **E2E-009** close proposed over a halted run / no withdraw route (fixed PD-547; `DECISIONS.md:851`).
- **R2-005** rule save never checked parameter pattern (fixed PD-564; `DECISIONS.md:856`).
- **R2-008** A-17 OT reason domain never seeded → A-21 added (PD-570; `DECISIONS.md:862`); `overtime_authorization` still intentionally empty.
- **R2-010** OT authorisation accepted closed-month dates (fixed PD-565; `DECISIONS.md:857`).
- **RE-008** dry run priced only monthly (fixed PD-568; `DECISIONS.md:860`).
- **RE-010** effective-date semantics (fixed PD-562; `DECISIONS.md:854`).
- **RE-011** rounding/grace not re-paid on activation (fixed PD-563; `DECISIONS.md:855`).
- **RE-012** closed month not guarded at writes (fixed PD-565; `DECISIONS.md:857`).
- **RE-013** rebase conflict rule (PD-560; `DECISIONS.md:852`).
- **RE-014** pg_dump/restore search_path (fixed PD-567; `DECISIONS.md:859`).
- **RE-005** delete-draft as status transition (PD-561; `DECISIONS.md:853`).

### 5.3 Baseline QA questions still stated open (no fix cited)

Operationally dangerous ones, by domain:

- **Attendance/classification:** QA-113 (spurious holiday on every night), QA-121 (payroll prices *stored* classification, never re-runs; unclassified month prices as zero), QA-137 (rounded payable defeats the >24h hard flag), QA-133 (`department_string_mismatch` raises on every resolved FILO punch), QA-134 (correction above device seconds is an unbounded grant), QA-138 (FILO night repairer has no production caller), QA-147 (machine pair onto a manual key double-counts), QA-150 (device alerts have no lifecycle), QA-142 (`roster_mismatch` detector has no route/scheduler) — `qa/OPEN-QUESTIONS.md:284-306,252-270`.
- **Identity/payroll:** QA-155 (superseded contract prices nothing after amend/close), QA-156 (unknown badge unreachable via UI), QA-157 (`ss_enrolled_from` NULL ⇒ EOS 0), QA-158 (person lifecycle stops at `probation`; archive needs no reason), QA-162 (amend/close never check last closed period), QA-163 (department close bare UPDATE), QA-165 (`PUT /persons` edits SS wage with no reason), QA-168 (job-number `MAX+1` race) — `qa/OPEN-QUESTIONS.md:320-333`.
- **Process/infrastructure:** QA-92 (no pg-boss instance ever constructed — partition maintenance, external re-verification lapse and contract-expiry jobs never fire), QA-23 items 1–8 (phase-3 RED set incl. A09 `ECONNRESET` baseline and 184.6 s import), QA-29 (tablet enrolment/offline path), QA-117 (undecided midnight choice does not block close) — `qa/OPEN-QUESTIONS.md:279,278,117,207`.
- **Open owner blockers:** Q-P2-1 (`PUT /assignments` on a segment's own start; `qa/discovery/L6-debt-and-risk.md:39`), Q-P3-1 (`c10-checkout-time-kept` deferred vs PD-142 close — `L6…:40`), Q-P4-2 resolved (`L6…:41`).
- **Unconfirmed business decisions (built on defaults):** DD-3…DD-7, DD-9, DD-10, DD-14…DD-18 (`qa/OPEN-QUESTIONS.md:11-25`; `docs/phases/phase-5-payroll/gate.md:175`).
- **Requirements question س48** remains the only open customer requirement question (`qa/OPEN-QUESTIONS.md:9`).

### 5.4 Run-01 fix verification (26 Sep) — 8 new issues E2E-009…016

`qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/VERIFICATION-REPORT.md:82-92` (issue files in `issues/E2E-009…016.md`). Severity/status as stated there:

| ID | Finding | Severity | Operational effect | Status |
|---|---|---|---|---|
| E2E-009 | Propose accepts a month with no completed payment run; a `proposed` month has no withdraw/reject, so it is stuck | High P1 | Close recovery | base fix PD-547; current latest-frozen + settlement + disbursement gates PD-689…691 (`pf-freeze-decisions.md`) |
| E2E-010 | P-4, employee portal and P-12 sum **every run version's slip** and open the oldest, halted one (E01 shows 5126.8434 vs 705.1250) | High P1 | Wrong net on payslip screens | fixed (`VERIFICATION-REPORT.md:62`) |
| E2E-011 | Legacy hourly شفتات contracts were not migrated and cannot be amended | Medium P2 | Contract amend impossible for legacy rows | open (residual of E2E-006) |
| E2E-012 | Orphaned `midnight_ph_choice` items stay open after the split disappears; T-1/T-4 stale until payroll reclassifies | Low P3 | Queue clutter / stale view | open |
| E2E-013 | Contract amendment has **no closed-month check** | Medium P2 | Closed-month history rewrite | open |
| E2E-014 | T-7 offers live decisions on a closed month's items, no lock hint | Low–Med P3 | Post-close control | open |
| E2E-015 | T-1/T-4 never show a closed month as locked (`locked_days: []` hardcoded) | Low P3 | Post-close UX | open |
| E2E-016 | P-4 offers per-line overrides on the frozen close snapshot; propose/approve accepted, only apply refuses | Medium P2 | Post-close control | open |

Verification also **answered Run-01's UNVERIFIED self-approval item**: the proposer's approve button is enabled but the server refuses with 403 `PermissionDenied` («ليست لديك صلاحية لهذا الإجراء») — a UI-affordance gap, not a security hole (`VERIFICATION-REPORT.md:69`).

### 5.5 Full-lifecycle Run 02 (May 2026 Maint/ATR) — 13 issues E2E-R02-001…013

`qa/full-lifecycle-runs/2026-09-27-run-02/issues/*` (statuses as filed; the run's build predates several fixes):

| ID | Finding | Severity | Status in issue file | Fixed by |
|---|---|---|---|---|
| E2E-R02-001 | A-11 clone returns HTTP 404 «تعذّر الاستنساخ المورد غير موجود» | P1 | Open (`ISS-001:4`) | `accb08f0`; gap-retest #001 confirms |
| E2E-R02-002 | Rejected E-7 draft has no correct/resubmit path | P1 | Resolved `f56b485f` (`ISS-002:3`) | `f56b485f` |
| E2E-R02-003 | E-3 has no recurring contract-allowance input | P2 | Open | `eaa4a399`; gap-retest #003 |
| E2E-R02-004 | A-13 cannot link an ESS invitation to a person | P2 | Open | `67111843`; gap-retest #004 |
| E2E-R02-005 | P-10 scope picker omits May | P2 | Fixed `b8df63c7` (`ISS-005:3`) | `b8df63c7` |
| E2E-R02-006 | A site rule set cannot govern a month already started (`effective_from=today`) | P2 | Open / owner question | PD-580 (backdated activation) |
| E2E-R02-007 | P-6 has no UI to schedule a May advance instalment | P2 | Open | `214d4531` |
| E2E-R02-008 | P-1/P-2 cannot navigate beyond the rolling 3-month window | P2 | Resolved, retest PASS (`ISS-008:51-53`) | PD-576 / `65dc1aee` |
| E2E-R02-009 | May audit halted by unrelated non-cohort `negative_net` slips | P2 | Open, linked to #012 | PD-578 / `efa132b2` |
| E2E-R02-010 | P-10 export does not download the generated CSV (returns JSON metadata) | P2 | Open (`ISS-010:4`); **still failing at `journey-log.md:658-661,703-705`** | PD-574 (`14d9692a`) |
| E2E-R02-011 | P-10 allows instruction edits after file generation | P2 | Open | PD-575 (`db965c1d`) |
| E2E-R02-012 | Negative-net decision cannot be recorded with its advertised options and cannot clear the halt | P1 | Open | PD-578 (`efa132b2`) |
| E2E-R02-013 | Payroll re-run silently drops an applied pre-close override and changes the net | P1 | Open | PD-577 (`e1bb5106`) |

**Two further candidates have no issue file:** E2E-R02-014 (settled payment instructions keep prior amounts after a P-2 re-run; P-10 exports stale net payable) and E2E-R02-015 (P-10 allows a generated bank file with zero instructions) — named at `journey-log.md:705`. **Run 02 ended with May closed** (`journey-log.md:719`), so the close/withdraw path (E2E-009) and the negative-net decisions (E2E-R02-012) were eventually exercised live.

### 5.6 Gap-retests (28 Sep) — outcomes

`qa/gap-retests/2026-09-28/journey-log.md:17-46`: **#001** A-11 clone (one FAIL at `:17`, then clone PASS `:22` + apply PASS `:19,24`), **#003** E-3 recurring allowance add/amend/end/overlap-refusal all PASS (`:27-35`), **#004** A-13 ESS invite person-link PASS (`:39-40,42-43`) but a **duplicate ESS invite for the same person FAILs** — the UI shows «لم تُقبل الدعوة» rather than the Arabic message naming the existing login (`:41,46`). #003's closed/proposed-month check was N/A (no such month in that DB, `:36`).

---

## 6. Contradictions between QA reports and current code

The worktree `cc909cb0` (28 Sep, on `issues/gaps-merge`) is **well after** the baseline `8010a27` and after run-01 (25–26 Sep). Several baseline findings are already fixed. Contradictions, with both sides cited:

1. **E2E-004 / QA-113 phantom holiday hours — report open vs code fixed.**
   *Report:* `qa/full-lifecycle-runs/…/REPORT.md:107-110` lists E2E-004 as a confirmed issue (High P1), and `qa/OPEN-QUESTIONS.md:252` (QA-113) says the split "fires on EVERY timed night on a work cover".
   *Current code:* `api/src/operations/classification/runner.ts:1304-1317` — "E2E-004 — BR-5a splits only a crossing that TOUCHES a recognised PH", returning `applied:false` when `(crossing==='forward') !== nextIsPh`. The run-01 finding is fixed in code; the report was never updated.

2. **E2E-007 SS wage — report open vs code fixed.**
   *Report:* `REPORT.md:109` "No UI path for `ss_registered_wage`"; `coverage.md:30` all runs halted.
   *Current code:* `app/src/pages/employee/E02EmployeeFile.tsx:781,789-804` edits `ss_registered_wage` and warns when `ss_enrolled` but blank; `app/src/pages/employee/E02/logic.ts:42` documents the remedy; `api/src/kernel/identity/person.service.ts:136` audits the field; a spec `api/test/gates/e2/person-ss-registration.spec.ts` exists.

3. **E2E-008 P-11 label — report open vs code fixed.**
   *Report:* `REPORT.md:113` P-11 labels an SS halt «صافي سالب».
   *Current code:* `app/src/pages/payroll/P11Close.tsx` names a halted slip's own halt reason; `periods.service.ts` requires the latest frozen run, settled positive slips, and current payment files before close. `api/src/money/payroll/close/support.ts` and `matrix.query.ts` implement the halted-slip mapping.

4. **E2E-001 / E2E-003 — report open vs code fixed.**
   *Report:* `REPORT.md:112,115`.
   *Current code:* `app/src/pages/employee/E07FieldOnboarding.tsx:208` (draft list/resume) and `api/src/kernel/org/client.service.ts:19` (duplicate-code message).

5. **Close proposed over a halted run (E2E-009) — a Run-01 *verification* gap not in `REPORT.md`'s issue set, now a decision.**
   *Report:* `REPORT.md:109-115` lists only E2E-001…008; the "stuck proposed month" defect surfaced in Run-01 verification on 26 Sep.
   *Current code/decisions:* PD-547's completed-run precondition is superseded by PD-689…691: `proposeClose` now requires the latest run frozen and P-12/P-10 readiness (`run_not_frozen` before freeze), while `POST /payroll/periods/{id}/withdraw-close` remains; `api/src/money/payroll/close/periods.service.ts`, `gates/e2/close-withdraw.spec.ts`.

6. **Corpus bucket (d): QA registers say 512, committed corpus reports say 0.**
   *Registers:* `qa/QA-MASTER.md:57` "Total … (d) **512**" (measured 17 Sep, before baseline); `qa/discovery/L6-debt-and-risk.md:226-239` "512 unresolved".
   *Committed reports:* every `api/test/corpus/out/<unit>-<ulid>.md` block now reads "(d) defects: 0" (verified: 05-cementra-main, 05-maint, 05-shutdown, 07-phosphate; the newest shutdown report is `05-shutdown-01M3K7XFQCSFW9AWP5X9GF6VWR.md`, committed 28 Sep). The phase-5 gate closed GREEN at `03e5905` with "(d)=0 on all twelve units with (b) VERIFIED to the figure (PD-427)" (`docs/phases/STATUS.md:12,250`). **Caveat:** the gate only asserts `d==0`, and `05/shutdown` sits entirely in bucket (c)=152 with "(b) verified against 0 derived figures", so "0" means "no unexplained difference", not "fully reproduced".

7. **Screen count: register 85 vs guide 82 vs brief 86.** `app/src/nav/screens.ts` = 85; `docs/screens.md:5,18` = 82; PD-570 says "84→85" (`DECISIONS.md:862`); the brief's "86" is unsupported. R-12 «استثناء تغطية مؤقت» (PD-579) is on branch `issues/coverage-exception` only (`b6f10c8d`), not in the registry.

8. **"No Playwright, no test code, no runs" vs later browser walks.** `qa/STATE.md:15` ("No Playwright, no test code, no runs against the application", ~18 Sep) and `qa/COVERAGE-PLAN.md:15` ("no Playwright suite exists") are superseded by: P4 browser walk (Playwright, 17 Sep), P6 10/10 browser walk (19 Sep), P7 "HTTP + browser walk 125/127 + 24/26" (24 Sep), and run-01's `scripts/*.mjs` using `playwright-core`. `docs/operations-guide/PROGRESS.md:266` still says "none Verified — no browser walk yet", which is stale relative to `docs/phases/STATUS.md`.

9. **Phase-3 gate RED vs AMBER vs code fixes.** `qa/modules/M4-attendance/README.md:5` calls the P3 gate "RED/PARTIAL at the baseline under an owner waiver" and lists eight known findings. `docs/phases/STATUS.md:10` records P3-T39 **AMBER** (18 Sep, `4d88e6f`) with "manual walk 12/12", and specs now exist for the previously-red paths: `gates/p3/biotime-export-ooxml.spec.ts`, `gates/p3/sync-enrolment.spec.ts`, `gates/p3/offline-week.spec.ts`. The register at `qa/OPEN-QUESTIONS.md:278` still frames every item as a standing known finding.

10. **The newest QA runs are untracked, not committed.** `qa/rules-engine-runs/**`, `qa/gap-retests/**`, `qa/screen-coverage-before-run-02.md`, `qa/run-02-scope-selection.md`, `qa/full-lifecycle-runs/2026-09-27-run-02/**` and `…/run-01/verification-2026-09-26/**` are all `??` in `git status` at `cc909cb0` (§1.7). The decisions at `docs/phases/DECISIONS.md:851-871` rest on evidence that is **not in the committed tree** — a clean clone of the commit cannot audit them. (Corrected from the first edition of this report, which wrongly said they did not exist.)

11. **Run-02's own filed issues contradict the fix programme's "fixed" verdicts.** Run 02 (27–28 Sep) filed E2E-R02-001/002/003/005/006/007/008/009/010/011/012/013; rules-engine run-02 and `DECISIONS.md` record most as **fixed** on branches committed after Run 02's build. Two concrete disagreements: (a) **E2E-R02-010** — PD-574 (`DECISIONS.md:866`) says P-10's export now streams the stored file, but Run 02's own retest logs #010 **still failing** (`journey-log.md:658-661,703-705`); (b) **E2E-R02-001** — the issue file says Open, `accb08f0` says fixed, and gap-retests #001 sees a clone FAIL then PASS. The Rules-engine Run-01 report also states its fixes were "**not pushed or merged to `main`**" (`REPORT.md:9`), while Run-02 confirms they landed on `issues/rules-engine-fixes` (`REPORT.md:37-38`). Each claim needs its build/commit pinned.

12. **Q-P3-1 register conflict (already documented by QA).** `docs/phases/STATUS.md` keeps Q-P3-1 open while phase-3 task rows record it closed 4 Sep (`qa/OPEN-QUESTIONS.md:155`; `qa/discovery/L6-debt-and-risk.md:324`). Two registers disagree; no code citation resolves it.
13. **Run-01 verification supersedes Run-01 `REPORT.md`.** `REPORT.md:107-115` lists E2E-001/003/004/007/008 as confirmed open defects; `verification-2026-09-26/VERIFICATION-REPORT.md:4-8` marks all five **fixed** on `1e0d89a`, and only E2E-005 still reproduces. The Run-01 report was never updated.
14. **Gap-retest #004 vs the E2E-R02-004 fix.** `accb08f0`/`67111843` record A-11 clone and A-13 person-link as fixed; gap-retests (`gap-retests/2026-09-28/journey-log.md:41,46`) confirms the ESS person-link PASS but finds a **second ESS invite for the same person FAILs** with «لم تُقبل الدعوة» instead of the message naming the existing login — a defect not in any of Run 02's issue files.
15. **Rules-engine "as shipped" vs "fixed".** Run-01 `REPORT.md:9` says the A-9/A-10 editor could not save/activate **at all** at `077be05` and that the fixes were "not pushed or merged to `main`"; Run-02 `REPORT.md:212-215` says the editor is now "fully working" on `issues/rules-engine-fixes`. Both are true of different commits; the phase-0 gate (`c6c4d9e`) and `qa/screen-coverage-before-run-02.md:50-51` (A-9/A-10 never opened) predate either.

---

### Attachment — source pointers used most

- Run-01: `qa/full-lifecycle-runs/2026-09-25-run-01/{REPORT.md,coverage.md,journey-log.md,scope-and-environment.md,data/*,issues/E2E-00*.md}`.
- Run-01 verification: `qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/{VERIFICATION-REPORT.md,journey-log.md,issues/E2E-009…016.md}`.
- Run-02: `qa/full-lifecycle-runs/2026-09-27-run-02/{journey-log.md,setup-plan.md,data/*,issues/E2E-R02-*.md}`; scope `qa/run-02-scope-selection.md`; baseline `qa/screen-coverage-before-run-02.md`.
- Rules engine: `qa/rules-engine-runs/2026-09-26-run-01/{REPORT.md,issues/RE-*.md}` and `qa/rules-engine-runs/2026-09-27-run-02/{REPORT.md,issues/R2-*.md}`.
- Gap-retests: `qa/gap-retests/2026-09-28/journey-log.md`.
- Baseline QA: `qa/{QA-MASTER.md,SOURCE-MAP.md,COVERAGE-PLAN.md,STATE.md,OPEN-QUESTIONS.md,BASELINE.md}`; modules `qa/modules/M{1..5}/{README,RULES,SCENARIOS,SELF-REVIEW}.md`; discovery `qa/discovery/L{1..6}*.md`.
- Gates: `docs/phases/STATUS.md`; `docs/phases/phase-{0..8}-*/gate.md`; `docs/phases/DECISIONS.md:851-871` (QA-driven PDs).
- Tests: `api/test/**` (572 specs), `app/test/**` (132 files), `api/test/corpus/**` + `out/**`, `tools/corpus/units/**`.
- Real files: `docs/files-sent-from-them/**`; corpus registry `tools/corpus/units/__init__.py:68-171`.
- Seed: `packages/seed-data/src/**`, `api/db/seed/**`.
