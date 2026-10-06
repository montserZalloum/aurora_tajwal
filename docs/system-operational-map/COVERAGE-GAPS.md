# COVERAGE-GAPS — evidence coverage per screen and per workflow

Commit `cc909cb0`, 28 Sep 2026. Built from **L5** (`_work/L5-evidence-coverage.md`), with the `VERIFIER-NOTES.md` provenance correction applied. Five clearly separated evidence sections, each with a per-screen table and a per-workflow table: **(1) verified in code**, **(2) verified through automated tests**, **(3) verified through live E2E/QA**, **(4) verified against real customer data**, **(5) not yet operationally verified (incl. seed-data-only)**. Then the open QA findings affecting flows and the QA-vs-code contradictions.

**Evidence tier vocabulary (L5 §2):**
- **(a)** code only — implementation exists, no automated test found.
- **(b)** automated tests — api specs and/or app page specs.
- **(c)** live E2E / QA run — browser walk or full-lifecycle run (with stage ids).
- **(d)** real customer data — corpus unit or workbook replay exercising the screen's engine.
- **(c(+d))** a (c) screen whose *engine* is additionally corpus-diffed; it still counts as **(c)** in the roll-up.
- **(e)** not operationally verified — prototype/no QA, or seed-only.

## Provenance warning (applies to every untracked-source claim in this file)

`qa/rules-engine-runs/**`, `qa/gap-retests/**`, `qa/screen-coverage-before-run-02.md`, `qa/run-02-scope-selection.md`, `qa/full-lifecycle-runs/2026-09-27-run-02/**` and `qa/full-lifecycle-runs/2026-09-25-run-01/verification-2026-09-26/**` are **untracked QA material in the owner's working tree, 26–28 Sep 2026**. They were copied into this worktree but are `??` in `git status` at `cc909cb0` (`VERIFIER-NOTES.md:26`; L5 §1.7). A clean clone of the commit cannot see them. Run-02 has **no `REPORT.md`** (only `journey-log.md`); `E2E-R02-014/015` are named as candidates but have no issue files (L5 §1.7).

---

## 1. Verified in code

Exactly one thing is proven by code alone for every screen/task: **the implementation exists at `cc909cb0`**. No registered screen is tier **(a)** — every registry screen except the four (e) screens has an app page spec, and all have API specs (L5 §2 roll-up). The provenance of each screen's *purpose and behaviour* in this map is a page → `app/src/api/*` → controller → `@RequirePermission`/service → migration trace (the lanes' method).

**Per-screen (all 88 user-facing surfaces).** Full code-artifact detail is in `SCREEN-INVENTORY.md`; the code verdict is uniform:

| Screen | Code artifact exists? | Route | Registry row |
|---|---|---|---|
| A-1…A-21 | yes | `/admin/*` | `screens.ts:68-96` |
| E-1…E-10 | yes | `/employee/*` | `screens.ts:99-108` |
| R-1…R-11 | yes | `/roster/*` | `screens.ts:111-121` |
| T-1…T-15 | yes | `/attendance/*` | `screens.ts:124-138` |
| P-1…P-13 | yes | `/payroll/*` | `screens.ts:141-153` |
| B-1…B-7 | yes | `/billing/*` | `screens.ts:156-162` |
| C-1, C-2, S-1, N-1, RP-1…RP-4 | yes | `/portal/*`, `/reports/*` | `screens.ts:165-172` |
| Home, Login, AcceptInvitation | yes | `/`, AuthBoundary, `/accept-invitation` | not in registry (L1 §2) |

**Per-workflow (code exists):** every workflow `WF-01`…`WF-53` has a code path, except **WF-39 (coverage exception), which has no code path at all** at this commit (R-12/PD-579 is branch-only). Two workflows are prototypes with **no API** and therefore no operational code path: WF-23 (E-6 reads empty until P5) and the RP-1/RP-2/RP-3 screens inside WF-53 (no server; `api/src/surfaces/reporting/index.ts:1` is a one-line P8 stub).

**Caveat:** "code exists" is not "code works". The remaining four sections are the evidence that it does.

---

## 2. Verified through automated tests

**Test inventory (L5 §1.1):** **572** api spec files (per `rtk` inventory; `qa/SOURCE-MAP.md:18` recorded 364 at the older `500fff6`); **132** app test files, of which `app/test/pages/*` = 115 page/component specs; `api/test/authz/{matrix.ts,matrix.*.spec.ts,screen-permissions.spec.ts}`; `api/test/invariants/inv-*.spec.ts` (29 files for INV-1…INV-22); `api/test/corpus/**`; `api/test/perf/*.perf.ts` (17, **not** in CI); `tools/e2e/**` (a playwright-core *harness*, not a suite — `qa/COVERAGE-PLAN.md:15` says "no Playwright suite exists"); `tools/corpus/units/*.py`; `tools/fixtures/money/**`.

**Per-screen automated evidence (L5 §2, app spec + api-spec dirs):**

| Screen | App spec | API specs (dir → examples) |
|---|---|---|
| A-1 | `a01.spec.tsx` (+`a01-billing-params`) | `p1`, `authz` |
| A-2 | `a02.spec.tsx` | `p1`, `p2` |
| A-3 | `a03.spec.tsx` | `p1` |
| A-4 | `a04.spec.tsx` | `p1` |
| A-5 | `a05.spec.tsx` | `p1` |
| A-6 | `a06.spec.tsx` | `p1` |
| A-7 | `a07.spec.tsx` | `p5` |
| A-8 | `a08.spec.tsx` | `p2`, `gates/a8/holiday-block-confirmation` |
| A-9 | `a09.spec.tsx` | `p0` |
| A-10 | `a10.spec.tsx` (+`a10-bands`) | `p0` |
| A-11 | `a11.spec.tsx` | `p0`, `p1` |
| A-12 | `a12.spec.tsx` | `p0` |
| A-13 | `a13.spec.tsx` (+`a13-ess-link`, `a13-grants`) | `authz`, `p0`, `p1`, `p6` |
| A-14 | `a14.spec.tsx` | `p6` |
| A-15 | `a15.spec.tsx` | `p3` |
| A-16 | `a16.spec.tsx` | `p0` |
| A-17 | `a17.spec.tsx` | `p3`, `p4` |
| A-18 | `a18.spec.tsx` (+`a18-delegations`, `a18-reverify-state`) | `p1`, `p6` |
| A-19 | `a19.spec.tsx` | `p6`, `cases/m/m9-sla-escalation`, `p3` |
| A-20 | `a20.spec.tsx` | `p3` |
| A-21 | `a21.spec.tsx` | `host`/`p0` reason-code tenancy, `pd571-reason-reference-lists` |
| E-1 | `e01.spec.tsx` | `p1`, `cases/a` |
| E-2 | `e02.spec.tsx` (+`e02-logic`) | `p1`, `gates/e2/person-ss-registration` |
| E-3 | `e03.spec.tsx` (+`e03-logic`) | `p1` |
| E-4 | `e04.spec.tsx` | `p3`, `inv-18` |
| E-5 | `e05.spec.tsx` | `p1`, `inv-08` |
| E-6 | `e06.spec.tsx` | `p5` |
| E-7 | `e07.spec.tsx` | `p1`, `cases/a` |
| E-8 | `e08.spec.tsx` | `p1`, `cases/a` |
| E-9 | **NONE** | none (`surfaces/migration` is a P8 stub) |
| E-10 | `e10.spec.tsx` | `p5` |
| R-1 | `r01.spec.tsx` | `p2` |
| R-2 | `r02.spec.tsx` | `p2` |
| R-3 | `r03.spec.tsx` | `p2`, `host` |
| R-4 | `r04.spec.tsx` | `p2`, `cases/b/b3` |
| R-5 | `r05.spec.tsx` | `p2`, `host` |
| R-6 | `r06.spec.tsx` | `p2`, `cases/b/b5` |
| R-7 | `r07.spec.tsx` + `app/test/r07-has-no-mutations.spec.ts` | `p2`, `inv-02*`, `inv-22` |
| R-8 | `r08.spec.tsx` | `p2` |
| R-9 | `r09.spec.tsx` (+`r09-declaration-editor`) | `p2`, `host` |
| R-10 | `r10.spec.tsx` | `p2`, `host` |
| R-11 | `r11.spec.tsx` | `p2`, `cases/b/b5` |
| T-1 | `t01.spec.tsx` (+`t01-logic`, `t01-day-detail`, `t01-totals`, `t01-classification-footer`, `t01-t04-month-picker`) | `p3`, `p4`, `inv-09` |
| T-2 | `t02.spec.tsx` (+`t02-logic`) | `p3` |
| T-3 | `t03.spec.tsx` | `p3` |
| T-4 | `t04.spec.tsx` (+`t04-coverage`, `t04-split`) | `p4`, `p3` |
| T-5 | `t05.spec.tsx` | `p3` |
| T-15 | `t15.spec.tsx` | `p3` |
| T-6 | `t06.spec.tsx` | `p3` |
| T-7 | `t07.spec.tsx` (+`t07-logic`, `t07-classification-kinds`) | `p3`, `p4`, `operations/classification-coverage/*` |
| T-8 | `t08.spec.tsx` | `p3` |
| T-9 | `t09.spec.tsx` | `p3` |
| T-10 | `t10.spec.tsx` | `p3`, `app/test/pwa/*` |
| T-11 | `t11.spec.tsx` | `p3` |
| T-12 | `t12.spec.tsx` | `p3` |
| T-13 | `t13.spec.tsx` | `p3` |
| T-14 | `t14.spec.tsx` | `p3` |
| P-1 | `p01.spec.tsx` (+`p01-period-nav`, `p01-workflow-counts`) | `p5` |
| P-2 | `p02.spec.tsx` (+`p02-period-nav`, `p02-classification-refusal`) | `p5` |
| P-3 | `p03.spec.tsx` | `p5` |
| P-4 | `p04.spec.tsx` (+`p04-group-slip-lines`) | `p5`, `host` |
| P-5 | `p05.spec.tsx` | `p5` |
| P-6 | `p06.spec.tsx` | `p5`, `cases/h` |
| P-7 | `p07.spec.tsx` | `p5` |
| P-8 | `p08.spec.tsx` | `p5` |
| P-9 | `p09.spec.tsx` | `p5`, `cases/j` |
| P-10 | `p10.spec.tsx` | `p5`, `cases/i` |
| P-11 | `p11.spec.tsx` (+`p11-readiness`, `p11-two-step`) | `p5`, `gates/e2/close-withdraw` |
| P-12 | `p12.spec.tsx` | `p5` |
| P-13 | `p13.spec.tsx` | `p5` |
| B-1 | `b01.spec.tsx` | `p7` |
| B-2 | `b02.spec.tsx` | `p7` |
| B-3 | `b03.spec.tsx` | `p7` |
| B-4 | `b04.spec.tsx` | `p7` |
| B-5 | `b05.spec.tsx` | `p7` |
| B-6 | `b06.spec.tsx` | `p7`, `inv-19` |
| B-7 | `b07.spec.tsx` | `p7` |
| C-1 | `c01.spec.tsx` | `p6`, `cases/m/m5-*`, `inv-14-portal` |
| C-2 | `c02.spec.tsx` | `p6`, `cases/m/m5-*` |
| S-1 | `s01.spec.tsx` | `p6`, `cases/m/m12-employee-portal-own-data-only` |
| N-1 | `n01.spec.tsx` + `app/test/sse-bell.spec.tsx` | `p6` |
| RP-1 | **NONE** | none |
| RP-2 | **NONE** | none |
| RP-3 | **NONE** | none found |
| RP-4 | `rp4-audit-explorer.spec.tsx` | `p0`, `inv-10` |

**Screens with NO app page spec and NO api spec:** E-9, RP-1, RP-2, RP-3 (all tier e; verified: no `e09*`/`rp1-3*` file in `app/test/pages/`). RP-4 has an app spec (`app/test/pages/rp4-audit-explorer.spec.tsx`); P8 reporting is not started but the audit read API exists (tier c).

**Per-workflow automated evidence (L5 §3, test citations):**

| Workflow | Test evidence |
|---|---|
| Org/client setup | `gates/p1/org-crud-dated`, `client-archive-lifecycle`; `a01.spec.tsx` |
| Sites/departments | `gates/p1/site-create`, `site-profile-apply`; `a02.spec.tsx` |
| Job titles/rates | `gates/p1/title-rate-not-in-money-path`, `job-titles-list-query`; `a05.spec.tsx` |
| Commercial contracts & price lists | `gates/p1/price-list-preview-diff`; `a03/a04.spec.tsx` |
| Shifts | `gates/p2/generator-handover-split`, `transition-rules`; `r01.spec.tsx` |
| Cycles | `gates/p2/generate-idempotent`, `seed-phosphate-plan-matches-fixture`; `r02.spec.tsx`; `cases/b/b3` |
| Work patterns | `gates/p2` + `host/pattern-*`, `dedup-finder`; `r03.spec.tsx` |
| Yearly/monthly planning | `gates/p2/phosphate-plan-fixture`, `projection-ph-difference`; `r04/r07.spec.tsx`; `inv-02*`, `inv-22` |
| Roster assignment | `gates/p2/assignment-split-and-open-ended`; `r05.spec.tsx` |
| Roster changes | `gates/p2/g4-single-employee-midmonth-flip`; `cases/b/b5` |
| Roster flip | `gates/p2/flip-forward-only-and-role`, `flip-preview-stale`, `transition-rules`; `r06/r11.spec.tsx` |
| Client roster declaration | `gates/p2`; `r09.spec.tsx` |
| Fingerprint devices | `gates/p3/device-*`, `device-silence-reconcile`; `a15.spec.tsx` |
| Badge/device mapping | `gates/p3/e4-badge-mapping`, `badge-map-reprocess`, `unknown-badge-sighting-flow`; `inv-18` |
| Attendance import | `gates/p3/import-*`, `biotime-export-ooxml`, `filo-upload-end-to-end`, `filo-verification-unit`; `t05.spec.tsx` |
| Attendance inspection | `gates/p3/punch-day-reads`; `t06.spec.tsx` |
| Manual attendance corrections | `gates/p3/manual-from-to`, `grace-vs-discretion`, `t08-falsifiers`; `t08.spec.tsx` |
| Pairing | `gates/p3/pairing-rate`, `filo-verification-unit`; `cases/c` |
| Daily review / queues | `gates/p3/queue-*`, `roster-mismatch-*`; `t07.spec.tsx`; `cases/m/m9` |
| Daily sheet signing | `gates/p3/daily-sheet-sign/print`; `t09.spec.tsx` |
| Monthly employee review | `gates/p4/person-month-buckets`; `t04.spec.tsx` |
| Overtime | `gates/p4/authorised-split`, `unauthorised-overtime-reconciliation`; `a17.spec.tsx`; `inv-21` |
| Rest-day work | `gates/p2/projection-*`, `gates/p4` rest semantics; `cases/b/b8` |
| Public holidays | `gates/p2/holiday-*`; `a08.spec.tsx`; `cases/e/e9` |
| Absence | `gates/p2/projection-*`; `inv-02-absence-reduction-scope` |
| Exceptions/overrides ledger | `gates/p0/override-ledger`; `gates/p5/override-*`, `applied-override-*`; `inv-12` |
| Classification | `gates/p4` (37), `cases/d` (7) |
| Rules engine | `gates/p0` (32), `cases/m` |
| Payroll preparation | `gates/p5/run-appends-*`, `run-picks-up-general-allowance`, `allowance-proration`, `advance-*` |
| Payroll run | all 10 `corpus-*` specs; `gates/p5/run-*`, `pay-model-witnesses` |
| Overrides → ledger | `gates/p5/override-apply-blocked-after-close`, `override-writes-ledger`; `inv-12` |
| Approvals | `gates/p6/close-*`, `submit-enters-the-chain`; `cases/m/m1..m4` |
| Negative net | `gates/p5/negative-net-decisions`, `applied-override-inv12-final-net`; `inv-12` |
| Rerun / withdraw | `gates/p5/run-reentrant-new-row`, `reopen-*`; `gates/e2/close-withdraw` |
| Month close | `gates/p5/close-two-actors`, `frozen-payment-run-immutable`, `reopen-with-reason`; `p11.spec.tsx` |
| Post-close | `gates/e2/closed-month-controls`, `gates/p5/override-apply-blocked-after-close` |
| Billing | `gates/p7` (37), `money/billing` (7), `cases/k` (6) |
| Reports | `surfaces/reporting` stub; RP-4 has `rp4-audit-explorer.spec.tsx` + `gates/p0` audit |
| Notifications | `gates/p6/notification-router`, `events-route-authorised`; `n01.spec.tsx`, `sse-bell.spec.tsx` |
| Portals | `gates/p6/portal-*`; `cases/m/m5-portal-scope-matrix` (700 rows), `m12` |

**Test caveats (L5 §1.1, §1.2):** `api/test/perf/*.perf.ts` is **not** CI/gate; `tools/e2e/**` is a harness with **no committed proof it was run** (`smoke.ts` pinned to run-01; package committed `6a92a8e6` on 2026-09-28 after run-01, no `.e2e-artifacts/`); `qa/modules/M1…M5` (823 scenarios) were **designed, never run** (each SELF-REVIEW says so, e.g. `M4-attendance/SELF-REVIEW.md:5`); `docs/operations-guide/PROGRESS.md:266` records **zero browser walks**.

---

## 3. Verified through live E2E / QA

**Live sources (L5 §1.2-§1.3):** the phase gate walks (`docs/phases/STATUS.md`, `docs/phases/phase-N-*/gate.md`); run-01 (Phosphate July 2026, FAIL, close blocked) and its verification (26 Sep, closed July); **untracked** rules-engine runs 01/02, full-lifecycle run-02 (May 2026 Maint/ATR, closed May) and gap-retests (26–28 Sep) — see the provenance warning.

**Phase gate verdicts (L5 §1.3):** P0 done component-only (`STATUS.md:1649`); P1 GREEN (12 §3 items walked, `gate.md:78-93`); P2 GREEN (9/11 + 3 corrected; 5 visual claims unsettleable — no browser automation); P3 RED (P3-T22) → AMBER (18 Sep, 12/12 manual walk); P4 GREEN (browser items 2/3/5); P5 GREEN (12/12 manual); P6 GREEN (10/10 browser); P7 GREEN (HTTP + browser 125/127 + 24/26); P8 **not started**.

**Per-screen live evidence (L5 §2, QA/live column):**

| Screens with a gate-walk/open | Screens with a full-lifecycle run step (run-01 / run-02 or verification) | Screens with no live walk found |
|---|---|---|
| P1 walk: A-1,A-2,A-3,A-4,A-5,A-6,A-7,A-8,A-9(deep),A-11,A-13,A-14,A-15,A-16,A-17,A-18,A-19,A-20,E-1,E-2,E-3,E-4,E-5,E-7,E-8 | run-01: A-1(B02/B10), A-2, A-5, A-6, A-14(C04), A-15(B06), A-17(B09), A-18, E-1(B03), E-2(B03/B04/C01), E-3(B04), E-4(B06), E-7(B03), N-1(B03), T-1(B08/B11), T-2(B09), T-4(B08/B11), T-5(B07), T-6(B09/B11), T-7(B09/C04), T-12(B06), P-2(C01), P-4(C02), P-11(C04), P-1(C04-adjacent) | **E-9, RP-1, RP-2, RP-3** (no live walk) |
| P2 walk: R-1…R-11, A-8 | run-01 verification: E-2(V1), E-7(V1), T-4(V2), P-4(V2), P-11(closed July) | — |
| P3 walk: T-1,T-2,T-3,T-5,T-6,T-7,T-8,T-9,T-10,T-11,T-12,T-13,T-14,A-15,A-17,A-20 | run-02: A-8(B01), A-9(B03/B06/B08), A-10(B04), A-11(B02), A-12(B05/B08), A-13(B15), A-17(C08), A-21(B13), E-2(B11/B14/D02/D03), E-3(B11/D03), E-7(B09/B10/D01), R-1(B12), R-2(B12), R-3(B12), R-5(B12/D04), T-1(C03/D06), T-2(C12/D07), T-7(C15/D09/D302), P-1(D201/D401), P-2(D203…), P-3(D205), P-4(D205…), P-6(C16 blocked), P-7, P-8(D206), P-9, P-10(D209…), P-11(D411), P-12(D210) | — |
| P4 browser: T-1,T-4,T-7,A-12 | rules-engine run-01/02: A-9,A-10,A-11,A-12,A-16 | — |
| P5 walk: A-7,P-1,P-2,P-4,P-5,P-6,P-7,P-8,P-10,P-11,P-12,P-13,E-10 | gap-retests #001: A-11; #003: E-3; #004: A-13 | — |
| P6 browser: A-14,A-18,A-19,C-1,C-2,N-1,S-1 | rules-engine run-02 R2-002: RP-4 | — |
| P7 walk: B-1…B-7,A-4,A-10,E-3 | — | — |

**Per-workflow live evidence (L5 §3, tier c/+d with QA step):** every workflow in `WORKFLOWS.md` except the prototype ones has a live step; the strongest live runs are run-01/verification (July lifecycle: import → classification → payroll → close), run-02 (May lifecycle incl. A-8 holiday and P-11 close), rules-engine runs 01/02 (A-9/A-10 fork→edit→completeness→dry-run→activate), and gap-retests #001/#003/#004 (A-11 clone/apply, E-3 allowances, A-13 ESS link). The Coverage-exceptions workflow has **no** live step (screen absent).

**Live caveats (L5 §1.3, §5):** P2 has five visual claims not settleable; P3 was RED then AMBER; P7's item breakdown is **outside the repo** (`tajwal-p7-work/runs/walk3/`); run-01 ended **FAIL, close BLOCKED**, fixed only in the 26 Sep verification; run-02 has no REPORT; several run-02 issues remain open at the run's build (see §6-§7).

---

## 4. Verified against real customer data

**Data sources (L5 §1.5, §4):** `docs/files-sent-from-them/` (15 files); the corpus harness replayed 12 units (`tools/corpus/units/__init__.py:68-171`; `api/test/gates/p5/corpus-*.spec.ts`). Latest committed corpus reports all show **(d) defects = 0**, but the committed gate only asserts `d == 0` (`corpus-05-maint.spec.ts:45`), so this means "no unexplained difference", not full reproduction (L5 §4.1). Run-01 proves real Phosphate July data line-for-line (`data/attendance-checkpoint.md`, `data/payroll-comparison.md:180`); run-02 proves real May Maint/ATR data (`data/D2-payroll-vs-oracle.md:14-17`).

**Screen tier (d)/c(+d) (L5 §2):**
- **(d), engine cell-vs-oracle:** **A-8, T-1, T-4, T-5, P-2, P-4** (six).
- **(c(+d)), screen (c) but engine corpus-diffed:** A-15, E-1, E-3, E-4, E-5, E-8, R-2, R-3, R-4, R-7, R-9, R-10, R-11, T-2, T-6, T-7, T-9, T-12, T-14, P-6, P-8, P-9, P-12, B-1, B-4, B-5.
- **Real-data content with no screen run:** A-4 (price/rate indirect), A-6 (bank/currency columns), A-7 (leave rules in 7 files), A-17 (OT in source, not paid), A-20 (Shidiya travel authored), E-10 (no EOS evidence), R-8 (Ramadan meeting-voice only), T-13 (—), P-3 (—), P-5 (leave in 7 files), P-13 (نقل/على راتبه), B-5 (AMCO checkout-time).

**Corpus units (L5 §4.1, `(a)/(b)/(c)/(d)`):**

| Unit | Workbook | Sheet(s) | Comparison | Latest |
|---|---|---|---|---|
| 05/cementra-main | `Cementra Salary_5_2026.xlsx` | SALARY, Friday, سلف, Sick, Sheet1 | payroll cell-level | 1/55/73/**0** |
| 05/cementra-other | `Cementra Other Salary_5_2026.xlsx` | SALARY, 5_2026 | payroll | 3/12/0/**0** |
| 05/gas | `GAS_Salary_5_2026.xlsx` | SALARY | payroll | 0/36/4/**0** |
| 05/golden | `Golden Salry_5_2026.xlsx` | SALARY, Annual, Sick, Friday!AV | payroll | 9/14/17/**0** |
| 05/maint | `Maint_Salary_5_2026.xlsx` | SALARY | payroll | 86/84/7/**0** |
| 05/shutdown | `Shutdown Salray 4_5 2026.xlsx` | All (Salary), DATA, المباشرات, السلف… | payroll | 0/0/**152**/**0** (all accepted-difference) |
| 07/amco-housekeeping | `AMCO Housekeeping 7-2026.xlsx` | 7-2026 | hours-only REG/OT/OTH | 0/0/0/**0** (empty cohort) |
| 07/cementra | `Cementra Other Salary_7_2026.xlsx` | SALARY, 7_2026 | payroll | 6/12/0/**0** |
| 07/jpmc-shadeeh | `JPMC & Shadeeh Salary_7_2026.xlsx` | SALARY, الدوام, Friday, Sick, سلف, Roster, Sheet1, Sheet1 (2) | payroll | 2/44/22/**0** |
| 07/phosphate | `Phosphate_Salary_7_2026.xlsx` | SALARY, Friday, البدلات, Sick, Annual, السلف, الدوام, Roster, نقدي, بنك | payroll | 1/70/11/**0** |
| 07/tadamon | `Tadamon_Salary 7 2026.xlsx` | SALARY, Friday, البدلات, Sick, Annual, السلف, الدوام, SITE | payroll | 0/4/4/**0** |
| 07/transaction-fingerprint | `Transaction_July_2026.xlsx` | 20260804 | classification/presence-only | 0/0/0/**0** (no money, empty cohort) |

**Per-workflow real-data evidence (L5 §3, tier d/+d):** Payroll run (d); Classification (d); Public holidays (d); Attendance import (d); Pairing (d); plus c(+d) for shifts, cycles, patterns, planning, declarations, devices, badge mapping, monthly review, overtime, rest-day, absence.

**What the real files contain with NO feature evidence (L5 §4.2):** true «مقطوع»; Tadamon's unused `A` pattern; shift OT in money; Phosphate's `يوميات` branch; the `شهري` PH ×1.25 branch; income tax; 14.25% SSC; EOS/settlement computation; disbursement execution (shutdown zero IBANs); payroll versions/diff/close; transfers «نقل»; manual from-to; punch inspector; review queues; OT authorisation; travel matrix; signed-sheet approval; offline PWA; device management; a punch→grid rounding rule (positively disproven); FILO merge/dedup; platform/rules (no workbook expresses rule sets); no invoice/credit-note/coverage/profitability file; no approval chains/SLAs/delegations/notifications.

**Seed-only (L5 §4.3):** all clients, sites, departments, devices, holiday calendars, rule sets/templates, close policy, OT gate and four site profiles are seeded (`packages/seed-data/**`, `api/db/seed/**`; run-01 `REPORT.md:34-37`, counts `scope-and-environment.md:55-63`); the pilot site captures default to `DEFAULT_SITE_ID='JPMC'` (`qa/OPEN-QUESTIONS.md:279`); identity/attendance/payroll tests predominantly build worlds from fixtures. `07/amco-housekeeping` and `07/transaction-fingerprint` have empty cohorts (0/0/0/0), so they prove presence only (`qa/QA-MASTER.md:55-56`). Run-02's salaries are sourced but IBANs, `QA-OT-01`, `QA-R02-*` codes and the A-CLOCK operator date are **synthetic/derived** (`data/synthetic-data.md:7-58`); May 26's «وقفة عرفة» is an assumption.

---

## 5. Not yet operationally verified (incl. seed-data-only)

**Tier (e) screens (L5 §2):** E-9, RP-1, RP-2, RP-3.

| Screen | Why unverified | Doc/evidence |
|---|---|---|
| E-9 Opening balances | P8 prototype; no table/API; permission unbacked; screen reads `@tajwal/seed-data` only | `E09OpeningBalances.tsx:13`; `api/src/surfaces/migration/index.ts:1`; `screen-permissions.spec.ts:74-79` |
| RP-1 Report designer | no API; seed-only; unbacked code | `RP1ReportDesigner.tsx:15,40-75`; `api/src/surfaces/reporting/index.ts:1` |
| RP-2 Report runner | no API; exports are toasts; unbacked code | `RP2ReportRunner.tsx:166-169`; `screen-permissions.spec.ts:71` |
| RP-3 Exceptions ledger | no API; seed + 150 synthetic rows; real tables not queried | `RP3Exceptions.tsx:14,39-103` |

**Tier (b) screens (automated tests only, no live walk found):** A-16 (tag-targeted rules never match — QA-120), E-6 (returns literals despite P5 — QA-17), E-10 (EOS; DD-6 unconfirmed, QA-157), T-15 (import-template management; API spec only). Roll-up per the L5 §2 rows: (d) 6 / (c) 71 / (b) 4 / (e) 4 = 85.

**Tier (c) screens whose visual claims were never settled (L5 §1.3):** P2 (five visual claims, "no browser automation"); R-4/R-11 visual claims unconfirmed; T-14 axis unverified.

**Seed-only functionality (L5 §4.3):** all default-DB clients/sites/departments/devices/holiday calendars/rule sets/site profiles; `DEFAULT_SITE_ID='JPMC'`; most identity/attendance/payroll tests; empty-cohort corpus units (07/amco-housekeeping, 07/transaction-fingerprint).

**Prototype / branch-only (not in this commit):** R-12/PD-579 coverage exception (`b6f10c8d`); manual-attendance programme (`cc38bb3a`); the three RP report screens (no server); E-9 (no server). See README §10.

**Per-workflow unverified / seed-only:**

| Workflow | Status |
|---|---|
| WF-23 Employee financial-account read | tier b; empty until P5; E-6 returns literals (QA-17) |
| WF-53 Reports and control screens — RP-1/RP-2/RP-3 half | tier e; no server (P8 not started). The RP-4/P-1/A-12 half of WF-53 is tier c. |
| WF-39 Temporary coverage exceptions | tier e; screen absent at this commit (R-12/PD-579 branch-only) |
| WF-22 End of service | tier b; no EOS evidence in any file; DD-6 unconfirmed; QA-157 |
| Workflows exercised only against seed | all Phase 1-4 setup workflows rely on seeded prerequisites in the default DB (L5 §4.3); only the corpus units and run-01/02 reach real data |

---

## 6. Open QA findings affecting operational flows

The QA registers are explicit: «Nothing here is resolved» (`qa/OPEN-QUESTIONS.md:3`), ~170 items (`qa/STATE.md:12`). L5 §5 lists the operationally dangerous ones. `superseded in code` = the current worktree already fixes it.

### 6.1 Run-01 (Phosphate July 2026) — E2E-001…008

| ID | Finding | Severity | Code status at `cc909cb0` |
|---|---|---|---|
| E2E-007 | No UI path for `ss_registered_wage`; SS-covered slips halt | Critical P0 | **superseded in code** (`E02EmployeeFile.tsx:781`; `gates/e2/person-ss-registration`) |
| E2E-004 | Midnight second pass invents holiday hours every night shift (23 crossings, 135 h) | High P1 | **superseded in code** (`runner.ts:1304`) |
| E2E-006 | شفتات rate stored "JOD/hour" but priced monthly | High P1 | **partly fixed** (new شفتات locked to «JOD/شهر»; legacy hourly cannot be amended — E2E-011) |
| E2E-001 | In-progress E-7 draft unreachable after reload | Medium P2 | **fixed** (`E07FieldOnboarding.tsx:208`) |
| E2E-008 | P-11 mislabels SS halt «صافي سالب» | Medium P2 | **fixed** (`P11Close.tsx:132`) |
| E2E-005 | Duplicate-name onboarding no disambiguation | Low P3 | **STILL REPRODUCES** (`VERIFICATION-REPORT.md:30`) |
| E2E-003 | Duplicate client code → generic server error | Low P3 | **fixed** (`client.service.ts:19`) |
| E2E-002 | Project-manager sees all clients | — | requirements question, not a defect |

### 6.2 Rules-engine runs 01/02 — findings

**Untracked QA material in the owner's working tree, 26–28 Sep 2026.** Run-01 `REPORT.md:63-80` (14 defects); run-02 `REPORT.md:85-113` (retest + R2-001…010); run-02 verdict GREEN with one open item, `:177-208` lists still-unresolved areas (OT reason vocabulary, `ss`/`advance` unseeded, tax unverified DD-5, T-2 closed-month queue UNVERIFIED, holiday-kind rules untested). Fixed per the runs / `DECISIONS.md:851-871`: E2E-R02-001/002/003/004/006/007/008/010/011/012/013; E2E-009; R2-005/R2-008/R2-010; RE-008/010/011/012/013/014/005. (Full mappings in L5 §5.2.)

### 6.3 Baseline QA questions still open (no fix cited)

- **Attendance/classification:** QA-113 (spurious holiday every night), QA-121 (payroll prices *stored* classification; unclassified month prices as zero), QA-137 (rounded payable defeats the >24h flag), QA-133 (`department_string_mismatch` on every resolved FILO punch), QA-134 (correction above device seconds unbounded), QA-138 (FILO night repairer no production caller), QA-147 (machine pair onto manual key double-counts), QA-150 (device alerts no lifecycle), QA-142 (`roster_mismatch` detector no route/scheduler).
- **Identity/payroll:** QA-155 (superseded contract prices nothing), QA-156 (unknown badge unreachable via UI), QA-157 (`ss_enrolled_from` NULL ⇒ EOS 0), QA-158 (person lifecycle stops at probation; archive needs no reason), QA-162 (amend/close never check last closed period), QA-163 (department close bare UPDATE), QA-165 (`PUT /persons` edits SS wage with no reason), QA-168 (job-number `MAX+1` race).
- **Process/infrastructure:** QA-92 (no pg-boss instance ever constructed — partition maintenance, re-verification lapse and contract-expiry jobs never fire), QA-23 items 1–8 (P3 RED set incl. A-09 `ECONNRESET` and 184.6 s import), QA-29 (tablet enrolment/offline), QA-117 (undecided midnight choice does not block close).
- **Open owner blockers:** Q-P2-1 (`PUT /assignments` on a segment's own start), Q-P3-1 (`c10-checkout-time-kept` deferred vs PD-142), Q-P4-2 (resolved).
- **Unconfirmed business decisions (built on defaults):** DD-3…DD-7, DD-9, DD-10, DD-14…DD-18; س48 is the only open customer requirement question.

### 6.4 Run-01 fix verification (26 Sep) — E2E-009…016

| ID | Finding | Severity | Status |
|---|---|---|---|
| E2E-009 | Propose accepts a month with no completed payment run; no withdraw → stuck | High P1 | base fix PD-547; current close prerequisite superseded by PD-689…691 (`docs/handoffs/pf-freeze-decisions.md`) |
| E2E-010 | P-4/portal/P-12 sum every run version's slip and open the oldest, halted one | High P1 | fixed |
| E2E-011 | Legacy hourly شفتات contracts not migrated and cannot be amended | Medium P2 | **open** |
| E2E-012 | Orphaned `midnight_ph_choice` items stay open; T-1/T-4 stale until payroll reclassifies | Low P3 | **open** |
| E2E-013 | Contract amendment has no closed-month check | Medium P2 | **open** |
| E2E-014 | T-7 offers live decisions on a closed month's items | Low–Med P3 | **open** |
| E2E-015 | T-1/T-4 never show a closed month as locked (`locked_days: []` hardcoded) | Low P3 | **open** |
| E2E-016 | P-4 offers per-line overrides on the frozen close snapshot | Medium P2 | **open** |

### 6.5 Full-lifecycle Run 02 (May 2026 Maint/ATR) — E2E-R02-001…013

**Untracked QA material in the owner's working tree, 27–28 Sep 2026.** Statuses as filed; the run's build predates several fixes. Open at the run: 001 (fixed `accb08f0`; gap-retest confirms), 003 (fixed `eaa4a399`), 004 (fixed `67111843`), 006/PD-580 (owner question), 007 (fixed `214d4531`), 009/012 (fixed `efa132b2`), 010 (**still failing at `journey-log.md:658-661,703-705`**), 011 (fixed `db965c1d`), 013 (fixed `e1bb5106`); fixed in-run: 002, 005, 008. **Run 02 ended with May closed** (`journey-log.md:719`).

### 6.6 Gap-retests (28 Sep)

**Untracked QA material.** #001 A-11 clone (one FAIL then clone PASS + apply PASS), #003 E-3 recurring allowance add/amend/end/overlap-refusal all PASS, #004 A-13 ESS invite person-link PASS but a **duplicate ESS invite for the same person FAILs** («لم تُقبل الدعوة» instead of a message naming the existing login) — a defect not in any run-02 issue file. #003's closed/proposed-month check was N/A.

---

## 7. QA-vs-code contradictions

L5 §6, with both sides cited. Contradictions are recorded, not resolved here.

1. **E2E-004 / QA-113 phantom holiday — report open vs code fixed.** Report: run-01 `REPORT.md:107-110` + `qa/OPEN-QUESTIONS.md:252`. Code: `runner.ts:1304-1317` splits only a PH-touching crossing. The report was never updated.
2. **E2E-007 SS wage — report open vs code fixed.** Report: `REPORT.md:109`; `coverage.md:30`. Code: `E02EmployeeFile.tsx:781,789-804` + `E02/logic.ts:42` + `person.service.ts:136` + a spec.
3. **E2E-008 P-11 label — report open vs code fixed.** Report: `REPORT.md:113`. Code: `P11Close.tsx:132,250`.
4. **E2E-001 / E2E-003 — report open vs code fixed.** Report: `REPORT.md:112,115`. Code: `E07FieldOnboarding.tsx:208`, `client.service.ts:19`.
5. **Close over a halted run (E2E-009) — a verification gap not in `REPORT.md`'s set, now a decision.** Code/decisions: PD-547 (`DECISIONS.md:851`; `periods.service.ts:116-121,233-294`; `gates/e2/close-withdraw`).
6. **Corpus bucket (d): registers say 512, committed reports say 0.** Registers: `qa/QA-MASTER.md:57`, `qa/discovery/L6-debt-and-risk.md:226-239`. Committed: every `out/<unit>-<ulid>.md` reads "(d) defects: 0"; the P5 gate closed GREEN with "(d)=0 on all twelve units" (`STATUS.md:12,250`). **Caveat:** the gate only asserts `d==0`, and `05/shutdown` is entirely bucket (c)=152 with "(b) verified against 0 derived".
7. **Screen count: registry 85 vs docs 82/81.** `screens.ts`=85; `docs/screens.md:5,18`=82; `docs/screens-ar.md`=81; PD-570 "84→85"; R-12/PD-579 branch-only.
8. **"No Playwright, no test code, no runs" vs later browser walks.** `qa/STATE.md:15` and `qa/COVERAGE-PLAN.md:15` superseded by P4 browser (17 Sep), P6 10/10 (19 Sep), P7 "125/127 + 24/26" (24 Sep), run-01 scripts; `PROGRESS.md:266` still says "none Verified".
9. **Phase-3 gate RED vs AMBER vs code fixes.** `M4-attendance/README.md:5` says RED/PARTIAL; `STATUS.md:10` records AMBER (18 Sep) with 12/12; specs now exist for the previously-red paths (`biotime-export-ooxml.spec.ts`, `sync-enrolment.spec.ts`, `offline-week.spec.ts`).
10. **The newest QA runs are untracked, not committed.** `qa/rules-engine-runs/**`, `qa/gap-retests/**`, `qa/screen-coverage-before-run-02.md`, `qa/run-02-scope-selection.md`, the run-02 folder and the run-01 verification folder are all `??` at `cc909cb0`; `DECISIONS.md:851-871` rests on evidence a clean clone cannot audit.
11. **Run-02's own filed issues contradict the fix programme's "fixed" verdicts.** (a) **E2E-R02-010** — PD-574 says P-10's export now streams the stored file, but run-02's retest logs #010 **still failing** (`journey-log.md:658-661,703-705`); (b) **E2E-R02-001** — issue file says Open, `accb08f0` says fixed, gap-retests #001 sees FAIL then PASS. Rules-engine run-01 says its fixes were "not pushed or merged to `main`" (`REPORT.md:9`), while run-02 confirms they landed on `issues/rules-engine-fixes` (`REPORT.md:37-38`). Each claim needs its build/commit pinned.
12. **Q-P3-1 register conflict (already documented by QA).** `STATUS.md` keeps Q-P3-1 open while phase-3 task rows record it closed 4 Sep (`qa/OPEN-QUESTIONS.md:155`; `L6-debt-and-risk.md:324`).
13. **Run-01 verification supersedes Run-01 `REPORT.md`.** `REPORT.md:107-115` lists E2E-001/003/004/007/008 as open; `verification-2026-09-26/VERIFICATION-REPORT.md:4-8` marks all five fixed, only E2E-005 reproducing. The report was never updated.
14. **Gap-retest #004 vs the E2E-R02-004 fix.** `accb08f0`/`67111843` record A-13 person-link fixed; gap-retests confirms the ESS person-link PASS but finds a second ESS invite FAILs — a defect not in any run-02 issue file.
15. **Rules-engine "as shipped" vs "fixed".** Run-01 `REPORT.md:9` says the A-9/A-10 editor could not save/activate at `077be05` and fixes were not merged; run-02 `REPORT.md:212-215` says it is "fully working" on `issues/rules-engine-fixes`. Both true of different commits; the P0 gate and `screen-coverage-before-run-02.md:50-51` predate either.

### 7.1 UNRESOLVED items recorded by this synthesis

- **RESOLVED-1 — tier roll-up.** The two synthesis files initially disagreed (L5's first-pass roll-up sentence vs its per-screen rows). Orchestrator ruling: the per-screen rows of L5 §2 are authoritative — (d) 6: A-8, T-1, T-4, T-5, P-2, P-4; (c) 71; (b) 4: A-16, E-6, E-10, T-15; (e) 4: E-9, RP-1, RP-2, RP-3. A-9/A-10/A-21 are (c) via rules-engine runs and full-lifecycle run 02; RP-4 is (c).
- **UNRESOLVED-2 — write-coded screen gates.** A-7, A-10, A-12, A-15, A-17, A-20, A-21, E-9, P-2, P-7, P-13, B-3, RP-1…RP-3 gate on write/manage/run codes, contradicting the registry's own read-code rule (`screens.ts:12-15`). L1 §8.8 asks which convention is intended; unresolved in code.
