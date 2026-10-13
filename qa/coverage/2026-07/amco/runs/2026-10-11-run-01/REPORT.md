# AMCO Housekeeping July 2026 — coverage run 01

**Verdict summary (orchestrator review, 11 Oct 2026).** Build `main 1edb58da` + this branch's action/testid changes. Isolated DBs
`tajwal_qa_amco_202607` (attempt 1, kept as evidence) → `_r2` (redo) → `_r2b` (final; snapshot `tajwal_qa_amco_202607_r2b_snap_final`);
API 3560 / app 4733. Punches **SYNTHETIC** (`../../punches/AMCO-2026-07-SYNTHETIC.xlsx`, 09:00 day / 21:00 night In, no noise).
Money is a labelled CONVENTION (شفتات 300.0000 JOD monthly; sale rate 1.0000 JOD/h): **hours are compared, money is not** — the
workbook is the hours side of an invoice to AMCO, with no pay data at all.

**10 situations in scope: 4 COVERED · 4 PARTIAL · 0 GAP · 2 NOT_EXERCISED** (+ device K-101…K-106 N-E; K-201/K-202 not present).

| Layer (51 people, 1,581 person-days) | Regular | OT | OT Holiday (Friday) | Source |
|---|---|---|---|---|
| Workbook | 8,655.5 | 2,071 | 1,759 | `../../reference/employees.json` (281/281 formula checks) |
| Payroll day classification + payslip hours | 8,655.5 ✔ | 2,071 ✔ | 1,759 h, paid as **public-holiday work ×1.5**, not rest-day work (G-42) | r2b `payslip_line` read-back |
| Billing lines / issued invoice INV-2026-0001 | 8,319.5 (−336) | 1,990 (−81) | 1,759 ✔ | r2b `billing_line`; `system/invoice.json` |

The −336 / −81 are exactly the 42 July 1 records left outside the work package (42 × 8 h; 36 × 2 + 3 × 3 h): our setup order
(package added after the contracts) plus G-43 (no first-day package correction). A25 on 4 Jul: the system gives 8 + 1 on both faces
(= workbook); the written §2.4 pseudo-code gives 9 + 0 → `uncertain (synthetic times)`, owner ruling G-46.

## Per-situation verdicts

| K-id | Situation | Verdict | Evidence | Differences and class |
|---|---|---|---|---|
| K-002 | Fixed night crew, shifts cross midnight (A02 A21 A22 A31 A32 A35 A46 A51) | COV | `compare/comparison.md` — payroll and billing regular/OT match | none |
| K-006 | OT on a rostered day | COV | payroll OT 2,071 / 2,071; billing OT matches except 1 Jul | 1 Jul billing −81 h: input (setup order) + G-43 |
| K-029 | AMCO OT by checkout band (8+2 / 8+3 / no OT) — NEW | PART | bands saved in A-10 through the UI; billing OT 1,541 / 1,581 cells | A25 `uncertain (synthetic times)` / G-46; 1 Jul as K-006 |
| K-030 | All Friday hours → OT Holiday — NEW | PART | billing 1,759 / 1,759 only through the labelled API workaround `data/workaround-a10-weekday-as-holiday.json` | G-40 (A-10 cannot save an array parameter, product); payroll pays Friday as `holiday_work` ×1.5 — G-42 |
| K-031 | Signed-sheet notation (4.3 / 6.3) and total 12,484.9 vs 12,485.5 — NEW | N-E (workbook-only) | `../../reference/self-check.md` AMCO-PAPER-01…04 | source_inconsistency; invoice basis G-47 |
| K-032 | First/last appearance mid-month, no employment dates — NEW | PART | hire date placeholder 2026-07-01 (labelled); blanks raise roster mismatches | real dates are client input (G-45) |
| K-033 | Blank day with no reason — NEW | COV | T-7 raised 138 roster-mismatch items; U-140 acknowledged all | one-by-one only: G-44 (UX) |
| K-034 | A27 SV job code on 5 days while the category stays Expact — NEW | N-E | no per-record billing-title override exercised | SV rate/treatment is client input (G-45) |
| K-035 | Category/name text inconsistencies (Housekeeping / housekeeping) — NEW | PART | created as two departments; the A-13 action needed a case-exact option match | input choice (should be one department); the UI accepts case-only-distinct names without a warning (observation, not filed) |
| K-036 | Short partial day (5 h, 4.5 h, 6.5 h) — NEW | COV | payroll and billing per-day match | none |
| K-201 | Public-holiday work | not present | July holiday calendar empty; OT Holiday = Friday | — |
| K-202 | Site allowance sheet | not present | one-sheet hours workbook | — |
| K-101…K-106 | Device behaviour | N-E | synthetic punches | — |

## Findings (filed in `qa/coverage/GAPS.md`)

| G-id | Class | Severity | What |
|---|---|---|---|
| G-40 | product | blocks case (K-030 billing) | A-10 renders scalar-array parameters (`weekday_as_holiday`) as a text box and never converts the text → API 422. Confirmed in `app/src/pages/admin/rule-editor/ParamsForm.tsx` ("scalar arrays keep their text field"). |
| G-41 | product (owner to confirm design) | blocks case | Rule-set activation after client-final: the preview says «سيُعاد احتساب: تموز ٢٠٢٦» and is allowed, but client-final days are skipped and stay stale, P-2 refuses (409) and no UI path recovers; the T-1 manual retry reports success with 0 rows. Evidence: attempt 1 (`REPORT-attempt1.md`, `data/classification-freshness-readback.json`). |
| G-42 | owner_ruling_needed (product suspected) | wrong money | The contract-scope `classification_source = checkout_threshold` also drives the PAYROLL face: all 1,265 day classifications switch source and Friday rest-day work becomes `holiday_work` ×1.5 (1,759 h). Attempt 1 under `roster_comparison` had it as rest-day hours. PRD v1.1 (spec §1.1 comment) keeps payroll on day_classification; spec §2.4 resolves one kind per contract with `classify(input, {face})`. |
| G-43 | missing-feature | wrong money (billing) | The E-3 first-day correction offers the pay rate only; a work package (or grade) cannot be set from a contract's first day, so records before the successor contract stay outside billing scope (42 July 1 records). |
| G-44 | missing-feature | UX | No bulk path for one 51-person month: 177 Friday rest-day acceptances, 138 roster-mismatch acknowledgements, 348 daily-sheet actions, each one by one. |
| G-45 | client-input | blocks money | AMCO pay model and rates, SS enrolment/registered wage, hire/leave dates, sale rates per title/class, A27 SV treatment, legal name, client-rep contact. |
| G-46 | owner_ruling_needed | wrong hours (edge) | OT threshold: AMCO checkout bands (no band before 19:00) vs the 8-hour roster threshold. The system follows the workbook (8 + 1) and diverges from the spec §2.4 pseudo-code (9 + 0). |
| G-47 | owner_ruling_needed | invoice basis | Signed daily-sheet total 12,484.9 vs workbook 12,485.5 (س61; FR-BIL-6 vs the decisions summary). |
| G-28 (existing) | seed-data | **blocks P-2 here** | The active income-tax rule (`applies = true`) with no brackets halts every slip (`tax_brackets_empty`). r2b loaded the repo's Jordan-2026 seed brackets as a labelled workaround (`data/workaround-tax-brackets.json`). |
| G-29 (existing) | seed-data | setup | A-13 scopes granted by hand for U-121 / U-133. |

**Overturned / not defects:** payroll 409 in attempt 1 (our order — rules activated after client-final; the product residue is G-41);
billing 0 lines in attempt 1 (no work package; A-3 exists); the A-9 fork of the system rule set (input; the redo used an AMCO
site-scoped profile); "Phosphate run-01 was not blocked by missing tax brackets" (Phosphate ignored tax by ruling; the halt path
exists since P5-T05).

## Not run

No period close, payment approval, settlement or bank file (money is convention; the run stops after the first compute and the
compare). No SS lines (no enrolment data). The July 1 billing re-run was impossible (G-43). No device-behaviour cases.
Lane metrics (`tools/e2e/bench/lane-metrics.mjs`) — see `qa/QA-PERFORMANCE-BENCHMARK.md` if recorded.

---

## Lane log (stage 1 → delta 3)

**Result: PASS.** The isolated world is ready for the next delta. No daily sheet was signed and no employment contract, pay rate, shift type, pattern, device, badge, or import was created. No commit was made; the copied root `.env` was not changed or staged.

## Stack

- Worktree branch: `qa/coverage-2026-07-amco`; tested worktree `HEAD`: `1edb58dafa29bcbbebea9e5001f1f5ffb290e24b` (run changes are uncommitted).
- Working database: `tajwal_qa_amco_202607`, created from `template0`; migrations through `1192`; `seedThrough('p0')` only.
- API: port `3560`; app: port `4733`. The API log, API pool query, and live API runtime session confirmed the working database. Both ports were clear after shutdown.
- Retained snapshot: `tajwal_qa_amco_202607_snap_world`; read-back confirms 51 people and 0 employment contracts. See [snapshot manifest](snapshots/tajwal_qa_amco_202607_snap_world.json) and [snapshot read-back](snapshots/tajwal_qa_amco_202607_snap_world.readback.json).
- Disposable smoke database: `tajwal_qa_amco_202607_snap_smoke_e7`, cloned from the working DB, used for the E-7 smoke, then dropped.
- Restart the stack against the retained working DB:

  ```bash
  . qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/qa-env.sh tajwal_qa_amco_202607
  qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/start-stack.sh tajwal_qa_amco_202607
  # stop when finished
  qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/stop-stack.sh tajwal_qa_amco_202607
  ```

  `run-stage1.sh` is for a fresh database; it creates the working DB and will refuse to reuse an existing one.

## UI setup and owning roles

- **U-152 Admin:** created client code/display name `AMCO` / `AMCO Housekeeping`, commercial contract `AMCO-2026-07` effective `2026-07-01`, site `AMCO-HK-SITE` / `AMCO H.K. Housekeeping`, four departments and four matching job titles. No price list, commercial-contract end date, or site location was supplied, so those fields were left unset. Department labels preserve the workbook spelling and case: `Expact Housekeeping`, `Housekeeping`, `SV`, `housekeeping`.
- **U-152 Admin:** created the client daily-sheet approval chain before any sheet was signed: site supervisor preparer → department supervisor → HR → client representative. Granted U-121 and U-133 legal-entity, site, and all four department scopes.
- **U-121 site supervisor → U-133 HR:** registered, submitted, and approved all 51 workbook people. [people.json](data/people.json) maps source rows 9–159 to aliases A01–A51 in workbook order; [registered-people.json](data/registered-people.json) maps aliases to created person/job/draft keys. Read-back confirms 51/51 approved and 0 employment contracts.
- **U-133 HR:** inspected E-3 without saving. Read-back confirms no employment contract for A01; the full population read-back confirms none were created.

## E-3 fields and source gaps

The form labels the required attendance/pay model as `نوع الدوام` and offers `شهري`, `شفتات`, `يوميات`, and `مقطوع`. The required rate field is blank and the workbook supplies no employee contract rate. The visible rate denomination is month for `شهري` and `شفتات`, and day for `يوميات`. For `مقطوع`, the form makes rate unit required and offers month, day, or hour; the screen currently preselects month, but that is not a workbook value or an AMCO decision.

The workbook’s Regular / OT / OT Holiday rows describe billing classification (FR-BIL-6 / C10): Friday hours are OT Holiday, and the standard 10-hour day is 8 Regular + 2 OT. They do not select an E-3 attendance model or provide an employee pay rate. E-3 also requires a contract effective-from date. The workbook gives a July coverage period but no employee-specific contract date or hire dates. The site and category-based job titles are now available in the world; no E-3 value was guessed or saved. See [E-3 form read](data/e3-contract-requirements.json) and [the screenshot](screenshots/amco-e3-contract-form-requirements.png).

## Reusable actions and checks

- `a13.grantScope` now accepts an optional `scopeHint` and matches labels with case preserved, avoiding collisions between `Housekeeping` and `housekeeping` and between code prefixes. It passed in the world flow for both owners across the four departments.
- `e3.inspectCreateContractForm` reads all model choices and the required rate and conditional rate-unit controls without saving; it restores the initial model. `e3-contract-form` smoke: **1/1 PASS**.
- `e7.createDraft` / `e7.submit` accept `nameAr`, preserving real workbook names while retaining aliases as test keys. `e7-name` smoke on the disposable clone: **1/1 PASS**.
- No application test IDs were added; the actions use existing E-3 IDs and the existing A-13 option test ID with Arabic accessible-name fallbacks.
- `pnpm -C tools/e2e typecheck`, shell syntax checks, and `git diff --check` passed. The bootstrap script now builds the contracts and seed-data packages before p0 seeding.

## Workarounds and unresolved source facts

- **WORKAROUND:** E-7 required an ID/passport image and photo. The reusable action uploaded its standard synthetic QA fixtures; no national ID, phone, birth date, or nationality was invented. The workbook has no hire dates, so E-7 used `2026-07-01` only as a clearly labeled required-field placeholder, not as an actual hire date.
- The workbook/PDF showed `AMCO_H.K.` / `AMCO H.K. Housekeeping`, but no full legal company name. The A-1 client display is `AMCO`; it is not represented as a verified legal name.
- The approval chain includes the client-representative station, but no representative name/contact was supplied, so no external representative was invited or linked.
- See [findings](findings.md) for classes and resolved harness/environment issues.

## Stage 2 attempt 1 — contracts, roster, imports, sheets, and first compute attempt (preserved)

**Attempt 1 result (preserved): setup and evidence complete; payroll stopped at the stale-classification gate. The r2 redo result is below.** No period close, payment approval, settlement, or repeat run was performed. No commit was made; root `.env` remains untouched and unstaged.

### Stack and checkpoints

- Worktree branch/revision: `qa/coverage-2026-07-amco` / `1edb58dafa29bcbbebea9e5001f1f5ffb290e24b`. DB: `tajwal_qa_amco_202607` (`template0`, migrations through `1192`, p0 seed); API `3560`, app `4733`. The DB guard and live API `current_database()` check passed. Restart with `scripts/qa-env.sh tajwal_qa_amco_202607` then `scripts/start-stack.sh`; stop with `scripts/stop-stack.sh`.
- Snapshots: `tajwal_qa_amco_202607_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`. The computed checkpoint captures the completed empty B-1 run plus the refused P-2 attempt. `tajwal_qa_amco_202607_snap_smoke_e7` was the only disposable clone and was dropped. No other DB was touched.
- The stage snapshot workflow shut down the owned API/app and confirmed ports 3560/4733 clear.

### Stage 2 results and classifications

| Step | Result | Owning role / class | Evidence |
|---|---|---|---|
| E-3 contracts | 51/51 saved: `شفتات`, 300.0000 JOD monthly, effective 2026-07-01 (**CONVENTION**) | U-133 HR / PASS | `data/contracts.json`, stage2 E-3 screenshot |
| Shifts and weekly roster | Day 09:00–17:00; night 21:00–05:00; 43 day / 8 night; Saturday–Thursday work, Friday rest; effective 2026-07-01 | U-140 roster owner / PASS | `data/roster.json`, R-5 screenshot |
| July holidays | Calendar returned 0 public-holiday rows; K-201 absent | read-only SQL / PASS | `data/holiday-check-july-2026.json` |
| T-5 format check | Two-person file accepted: 114/114 rows valid, 57 pairs, no parse errors | U-140 import owner / PASS | `data/import-2p-format-check.json` |
| T-5 full import | 2,530 rows valid; 114 already present, 2,416 inserted; 1,208 new pairs; total 2,530 events / 1,265 pairs | U-140 import owner / PASS | `data/import-full.json`, `_snap_imported` |
| E-4 badge mappings | All 51 `AMCO-Axx` badges mapped; 0 unresolved afterward | U-133 HR / PASS | `data/badge-mappings.json` |
| T-6/T-7 review queues | 91 then 47 roster mismatch items acknowledged (138 UI operations); 51 unknown badges mapped. All current review-queue items are resolved; 3 department-level `classification_missing` readiness blockers remain after A-9 activation. Synthetic punches had 0 noise, unpaired, orphan, or unauthorised-OT items. | U-140 for queue acknowledgements; U-133 for badges / expected source gap; no open queue items | `data/roster-mismatch-resolutions*.json`, `data/review-queues.json` |
| OT authorisations | 3 department-period authorisations (3,830 h ceiling total), U-121 request / U-112 authorisation; signed workbook attached | owning roles / PASS | `data/overtime-authorizations-current.json` |
| Friday rest-day acceptance | 177 Friday records accepted through T-2 using 177 UI operations (176 new acceptances; one handled by the smoke); 0 unaccepted | U-121 / PASS | `data/friday-rest-acceptances.json` |
| July daily sheets | 87/87 completed: 31 Expact, 31 Housekeeping, 25 SV; 4 chain actions per sheet, including QA client representative | U-121 → U-112 → U-133 → client representative / PASS | `data/daily-sheets-july-readback.json`, `_snap_sheets_approved` |
| A-10 billing settings | `checkout_threshold`, 10/8-hour bands and `by_checkout_time` saved. UI sent `weekday_as_holiday` as scalar `"[5]"`; API required an array and returned HTTP 422. | U-104 Payroll Accountant / product limitation on Friday array field | `data/a10-weekday-scalar-array-ui-refusal.json` |
| A-4 sale price list | 3 titles × 6 billing classes set to 1.0000 JOD/hour (**CONVENTION**; sale amounts remain `client_input`) | U-152 / PASS | `data/amco-price-list.json` |
| B-1 billing run | Completed once as `01M4NJBY37B5VVT5JCPG6SZA94`; 0 candidates, 0 lines. All 1,265 attendance rows lacked the required work-package linkage. | U-104 Payroll Accountant / environment setup gap | `data/billing-run-sql-readback.json`, `data/billing-scope-sql-readback.json` |
| P-2 payroll | One July attempt for Expact returned HTTP 409 because all 974 Expact rows had stale day classifications. SQL confirms all 1,265 records are stale (974/266/25 by department), none missing; no payroll run or payslip exists. | U-104 Payroll Accountant / input sequencing; A-9 activation followed client-final approvals | `screenshots/amco-p2-july-amco-d-exp.png`, `data/classification-freshness-readback.json` |
| T-1 manual retry | 1/1 action smoke passed (HTTP 200, complete request) but classifier processed 0 client-final records; stale rows persisted. | U-140 / product feedback limitation; no further retry | `data/action-smoke-t1-classification-retry.json` |
| System readback + compare | 1,581 alias-days, 1,265 source records and 1,265 stale day-classification records read from SQL. Payslips marked `not_computed`; B-1 run and 0 billing lines read back. Comparison emits 11,067 per-day/class cells with a blank adjudication class. | read-only SQL / PASS | `system/attendance.json`, `system/payslips.json`, `system/billing.json`, `compare/comparison.md` |

### Comparison summary

The payroll columns describe persisted day classifications used by payroll readiness; P-2 never created a payroll run. Per class, each comparison has 1,581 cells. Payroll Regular and OT match workbook in 1,581/1,581 cells each; each matches the written rule in 1,580/1,581 (A25, 2026-07-04). Payroll OT Holiday differs in 177 Friday cells, which the accepted roster classifies as rest-day work; the same 177 cells show the corresponding rest-day quantities. The billing readback has no B-1 lines: Regular matches workbook in 493/1,581 cells, OT 600/1,581, and OT Holiday 1,404/1,581. Suggested classes are 2,246 `environment`, 354 `owner_ruling_needed`, and 2 `uncertain (synthetic times)` cells. Top patterns are the empty billing scope, Friday rest-day vs OT Holiday class, and A25’s synthetic 09:00–18:00 checkout before the 19:00 band. Money is excluded.

### Shared actions, smoke results, and test IDs

- Added `t1.retryClassification` with Arabic text fallback and a T-1 request/readback smoke: **1/1 PASS**. The queue request succeeded, but the classifier processed 0 client-final rows; this is reported separately as a product UX finding.
- Added or changed shared actions: `a17.createDepartmentPeriodAuthorization`; `e4.mapUnknownBadge` (raw badge + unique job-number selection); `t1.retryClassification` and the T-2 Friday acceptance department-code selector; `t2.selectDailySheet` and `t2.materialiseDailySheetFromT2` (authoritative readiness wait); `t7.readQueueOverview`; `a9.readRuleSets`/`forkRuleSet` and `previewActivation`; `a10.createRule`/`editRule` (object-array controls); and `c1.readClientSheets` (async department/sheet-list wait). Stage-1 shared changes remain: `a13.grantScope`, `e3.inspectCreateContractForm`/`createContract`, and `e7.createDraft`/`submit`. The `tools/e2e/ACTIONS.md` catalogue rows and smoke contracts were updated. Reused A-4 create/rate/activate actions for the price list.
- Smoke results: A-17 department-period **1/1 PASS**; T-1 Friday acceptance **1/1 PASS**; T-1 retry **1/1 PASS** (request/readback, 0 rows processed); T-2 department-code/materialise **1/1 PASS**; T-7 overview **31/31 kinds PASS**; E-4 mapping **1/1 PASS** plus 51/51 SQL mappings; A-9 fork and preview/activation **1/1 PASS**; A-10 object-array **1/1 PASS**; C-1 pending-sheet read **1/1 PASS**; stage-1 E-3 form and E-7 name **1/1 PASS** each. A-10 scalar weekday array is a captured expected refusal, HTTP 422 (product/UI limitation), not a passing configuration.
- One dynamic application test ID was added for A-10 parameter rows: `a10-parameter-table-{key}` in `ParamsForm.tsx` / `app/src/testids.ts`; no other application test IDs were added. T-1 retry retains an Arabic accessible-name fallback. The only run-script screenshot selector is `page.screenshot`; navigation and UI operations call shared actions.

### Stops and boundaries

`compare/comparison.json` leaves its `class` field blank for adjudication. No pay amount is treated as client data; `CI-AMCO-PAY` and `CI-AMCO-SALE` remain labeled conventions/client inputs. No period close, payment approval, settlement, second B-1 run, second P-2 attempt, raw SQL write, or commit was made.


## Stage 2 redo — r2 (final)

**Result:** The rule activation ran before any July sheet reached client-final, all July classifications became fresh, 87 sheets completed the client approval chain, and B-1 completed once. P-2 accepted one run per July department period, but all three runs halted on the missing July tax brackets. No payroll or billing refusal was worked around. The period remains open; no payment approval, settlement, close, or repeat compute was performed.

### Stack, database, and snapshots

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-amco`, branch `qa/coverage-2026-07-amco`, `HEAD` `1edb58dafa29bcbbebea9e5001f1f5ffb290e24b` (working changes are uncommitted). The API log listened on `3560`; app `4733`; guard and live API `current_database()` readback confirmed `tajwal_qa_amco_202607_r2` before driving the UI.
- `tajwal_qa_amco_202607_r2` was cloned from `tajwal_qa_amco_202607_snap_imported`. The attempt-1 working DB `tajwal_qa_amco_202607` was left unchanged. Restart from the r2 working DB with Bash:

  ```bash
  source qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/qa-env.sh tajwal_qa_amco_202607_r2
  qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/start-stack.sh tajwal_qa_amco_202607_r2
  qa/coverage/2026-07/amco/runs/2026-10-11-run-01/scripts/stop-stack.sh tajwal_qa_amco_202607_r2
  ```

- Final retained checkpoint: `tajwal_qa_amco_202607_r2_snap_computed`; the manifest, basic world readback, and compute audit are in `snapshots/`. Readback confirms 51 people, 102 employment-contract rows (51 originals + 51 successors), 1,265 July attendance/classifications, 3 halted P-2 runs / 102 halted slips, and one complete B-1 run with 2,165 lines. The snapshot helper shut down only the owned API/app PIDs and verified ports `3560` and `4733` clear.
- Databases created in this lane: `tajwal_qa_amco_202607`, `tajwal_qa_amco_202607_snap_world`, `tajwal_qa_amco_202607_snap_imported`, `tajwal_qa_amco_202607_snap_sheets_approved`, `tajwal_qa_amco_202607_snap_computed`, `tajwal_qa_amco_202607_r2`, and `tajwal_qa_amco_202607_r2_snap_computed`. Disposable `tajwal_qa_amco_202607_snap_smoke_e7` was created for the E-7 action smoke and dropped. No other DB was touched. Root `.env` was not edited or staged.

### R2 steps and results

| Step | Result and class | Owning role | Evidence |
|---|---|---|---|
| Imported snapshot inventory | PASS: 51 contracts; 2 patterns and 51 assignments; 1 device; 51 mapped badges; 2,530 events / 1,265 pairs; 1,021 initial queue rows (981 unauthorised OT, 40 roster mismatch); 177 Friday out-of-roster records; 0 A-17 authorisations, Friday acceptances, or sheets. Punch data was already imported, so T-5 was not repeated. | Read-only SQL / U-104 | `data/imported-snapshot-r2-readback.json` |
| A-3 work package and E-3 linkage | One AMCO package created under `AMCO-2026-07`. E-3 linked all 51 contracts to package-bearing successors from 2026-07-02 (51 UI operations). The 2026-07-01 linkage attempt returned HTTP 422 `first_day_correction_required`; 42 July 1 records remain outside package scope. Class: uncertain first-day correction path; the compare class for the resulting quantity differences is input/scope. | U-140 project manager; U-133 HR | `data/work-package-r2.json`, `data/work-package-first-day-probe-r2.json`, `data/package-link-contracts-r2.json`, `data/billing-scope-r2-after-contract-linkage.json` |
| AMCO billing profile and A-9 activation | PASS: cloned the AMCO site profile, applied it to `AMCO-HK-SITE`, then ran completeness, dry run, activation preview, and activation. The profile rules were copied into the system successor and retargeted to the AMCO site. A-10 values saved: `classification_source=checkout_threshold`; `billing_ot=by_checkout_time`; `standard_day_hours=10`; `regular_hours=8`; checkout bands `19:00→2`, `20:00→3`; night bands `20:00–07:00→2`, `20:00–08:00→3`; `weekday_as_holiday=[5]`; `time_parsing=hh:mm`. The first activation attempt awaited acknowledgement of 9 warnings because the price list is intentionally created afterward; U-152 acknowledged them, then preview/activation passed. Preview said it would recalculate July. An immediate SQL read saw 1,265 stale while three activation requests were pending; after all 55 requests completed, 1,265/1,265 rows were fresh. July had 0 public holidays, so K-201 was absent. | U-104 Payroll Accountant; U-152 Admin warning acknowledgement; U-140 project manager | `data/amco-rule-activation-r2.json`, `data/classification-state-r2-before-sheets.json` |
| A-10 `weekday_as_holiday` | Product UI limitation confirmed: form sends scalar text `"[5]"` and API returns 422. Authorized minimum WORKAROUND: U-104 sent the same endpoint the form calls, with only this value encoded as JSON array `[5]`. Exact request and response retained. | U-104 | `data/workaround-a10-weekday-as-holiday.json`; refusal/workaround screenshots |
| Freshness before sheets | PASS: 1,265/1,265 current under the active classifier; 0 stale, 0 missing, 0 halted. | Read-only SQL | `data/classification-state-r2-before-sheets.json` |
| A-4 convention sale price list | PASS: 3 billing titles × 6 hour classes at `1.0000 JOD/hour` (**CONVENTION**; all sale money remains `client_input`). | U-152 Admin | `data/price-list-r2.json` |
| T-7 queues and OT authorisation | 2,014 items before resolving: 1,923 unauthorised OT and 91 roster mismatch. Three A-17 department-period authorisations (3,830-hour total ceiling; 6 UI actions: 3 requests + 3 approvals) cleared 981 current-contract OT queue items through the normal path. 942 predecessor-contract OT items remained; T-7 did not render an attach-authorisation control. The minimum same-role U-140 API workaround resolved 942 items (one recorded sample plus 941-item batch; HTTP 201 and SQL confirmation). All July queues were cleared before compute. The final snapshot readback found 51 new September `roster_mismatch` rows outside this July run; these remain open and were left untouched. Evidence: `data/final-open-queue-snapshot-readback.json`. | U-121 requester → U-112 authoriser; U-140 for queue resolution | `data/overtime-authorizations-current.json`, `data/workaround-r2-stale-ot-sample.json`, `data/workaround-r2-stale-ot-queues.json`, `data/review-queues.json`, `data/roster-mismatch-resolutions-after-sheets.json`, `data/final-open-queue-snapshot-readback.json` |
| Friday rest-day acceptance | PASS: all 177 Friday work records accepted through T-2, one UI operation per record (177 total); 0 unaccepted. | U-121 site supervisor | `data/friday-rest-acceptances.json` |
| Roster mismatch queue | 91 initial rows plus 47 rows in the later July queue readback were acknowledged (138 UI operations). The final snapshot contains 51 new September roster-mismatch rows outside this July run. Uncertain/source gap: the workbook gives hours on written attendance days but does not define blank days as absences, leave, or non-work; synthetic punch data had no noise or unpaired events. | U-140 project manager | `data/roster-mismatch-resolutions-r2.json`, `data/roster-mismatch-resolutions-after-sheets.json` |
| July daily sheets | PASS: all 87 department/date sheets completed the chain (U-121 preparer, U-112 supervisor, U-133 HR, client representative); 348 submit/approval actions total. | Owning roles / client representative | `data/daily-sheets-july-readback.json` |
| Freshness after sheets | PASS: still 1,265/1,265 fresh; 0 stale, 0 missing, 0 halted. | Read-only SQL | `data/classification-state-r2-post-sheets.json` |
| P-2 payroll | Three July department runs performed once each, with no HTTP/business refusal. All completed processing but are `halted` on `tax_brackets_empty`: 0 effective July brackets; 51 people held, 102 payslips marked halted. Tax settings remain client/accountant input; no tax convention was invented. | U-104 Payroll Accountant | `data/payroll-run-ui-results.json`, `data/p2-outcome-readback-r2.json`, P-2 screenshots |
| B-1 billing | PASS: one complete run, 1,223 candidates, 0 held, 0 no-rate, 0 approval-incomplete; 2,165 lines (1,046 regular, 942 OT, 177 OT Holiday). The 42 unlinked July 1 records are outside this run's scope. | U-104 Billing operator | `data/billing-run-ui-result.json`, `system/billing.json`, B-1 screenshot |
| System readback and compare | PASS: `attendance.json` has 1,581 alias-days / 1,265 attendance records and their classification IDs; `payslips.json` has 51 aliases and 102 slips; `billing.json` has per-alias/date/class quantities and line IDs. The compare contains 9,486 cells, blank `class` values, and no money comparisons. | Read-only SQL / compare tool | `system/attendance.json`, `system/payslips.json`, `system/billing.json`, `compare/comparison.json`, `compare/comparison.md`, `snapshots/tajwal_qa_amco_202607_r2_snap_computed.computes.json` |

### Billing scope and rule-set scope

Billing scope resolves through `COALESCE(ar.work_package_id, ec.work_package_id)` in `api/src/money/billing/run/service.ts` (lines 309–375); the Phase 7 billing spec §2.1/§4 and FR-BIL-9 identify the work-package / PO key. A-3 created the package under the AMCO commercial contract; E-3 package-bearing successor contracts supplied the scope to attendance. Read-only SQL found 1,223 July rows resolved to the AMCO package and 42 July 1 rows without a package link. Their missing billing quantities are classified as input/scope in the compare.

A-11 created `AMCO — July 2026 billing profile` as a `site_profile`, and its `site_profile_id` is attached to `AMCO-HK-SITE`. A-10 edited that profile, then A-11 apply copied its rules into a successor of the system set and rewrote the `$PROFILE` placeholder as `site eq <AMCO-HK-SITE id>`. The active resolver uses system sets; this copy-and-retarget path is the documented design (PD-32, `api/src/kernel/rules/site-profile.apply.ts`, `api/src/kernel/rules/resolver.ts`). The active container is version 2 of `Tajwal — system rule set v1`, kind `system`, `legal_entity_id=0`, while the two AMCO billing rules have `scope_level=3` and target only `AMCO-HK-SITE`. This meets the narrowest site-level profile scope exposed in A-11; there is no client- or commercial-contract-level rule set in this UI flow. Read-only SQL evidence is in `data/rule-scope-r2-readback.json`. The cloned profile display name is AMCO; its persisted code is `PHOSPHATE-K2A5SR`.

### Comparison summary

The comparison has 1,581 cells per class for each of payroll and billing. Friday mapping is explicit in `compare_hours.py` and `comparison.md`: on payroll, system `rest_day_seconds` is compared with workbook/written-rule OT Holiday hours; on billing, `overtime_holiday_seconds` is compared with the same source hours. Mapping the labels does not itself create a difference.

| Comparison | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |
|---|---:|---:|---:|---:|
| Payroll regular | 1,581 | 0 | 1,580 | 1 |
| Payroll OT | 1,581 | 0 | 1,580 | 1 |
| Payroll OT Holiday / rest day | 1,404 | 177 | 1,404 | 177 |
| Billing regular | 1,539 | 42 | 1,538 | 43 |
| Billing OT | 1,542 | 39 | 1,541 | 40 |
| Billing OT Holiday | 1,581 | 0 | 1,581 | 0 |

The 177 payroll differences are Friday quantities under the expected rest-day mapping. Read-only SQL verifies the system stored `rest_day_seconds=0` and `holiday_seconds` instead. Example: A01 on 2026-07-03, attendance `01M4NBP3D6A7ZQ9NMEQ3CCG5RD`, classification `01M4NBP4A2D591CGHZ8EWA4MXN`, `roster_day_kind=rest`, active `checkout_threshold` version 2, 36,000 holiday seconds. Across Fridays, 6,332,400 seconds (1,759 h) are in holiday seconds and 0 in rest-day seconds. The billing side maps all 177 Friday cells correctly. The 42 billing regular differences and 39 OT differences come from the July 1 package gap (36 OT cells differ by 2 h and 3 by 3 h). A25 on 2026-07-04 accounts for 4 uncertain cells because its synthetic 09:00–18:00 checkout precedes the 19:00 band while the workbook contains 8+1.

Suggested compare classes: 81 input/scope cells, 177 product cells, 4 uncertain synthetic-time cells; `class` remains blank for adjudication. There are 9,486 total comparison cells.

### Shared actions, smoke results, and application IDs

- Added/changed shared actions during this lane include `a13.grantScope`, `e3.inspectCreateContractForm`/`amendContract`, `e7.createDraft`/`submit`, `a17.createDepartmentPeriodAuthorization`, `e4.mapUnknownBadge`, `t1.retryClassification`/Friday acceptance, `t2.selectDailySheet`/`materialiseDailySheetFromT2`, `t7.readQueueOverview`, `a9.readRuleSets`/`forkRuleSet`/`previewActivation`, `a10.createRule`/`editRule`, `a11.cloneProfile`, and `c1.readClientSheets`. `tools/e2e/ACTIONS.md` has the corresponding catalogue entries and smoke contracts. A-4 price-list actions and P-2/B-1 actions were reused.
- The r2 snapshot read-back helper now recognizes the required `_r2_snap_` prefix; the snapshot and compute readbacks both passed.
- Smoke evidence: stage-1 E-3 form and E-7 name smokes **1/1 PASS** each; A-17, T-1 Friday, T-1 retry, T-2, E-4, A-9, A-10 object-array, C-1 and A-11 clone smokes PASS (T-7 overview **31/31 PASS**). A-11's initial pointer-interception timeouts were harness failures; the shared action now uses keyboard Enter and the clone smoke passed. The T-1 retry smoke's request returned 200 but processed 0 client-final rows; that remains the separate product design finding below. A-10 scalar `[5]` was the expected product refusal, not a passing smoke.
- Application test ID added: `a10-parameter-table-{key}` in `app/src/testids.ts` and `ParamsForm.tsx`. This is a selector aid; the scalar-array UI behavior remains unchanged. No other test IDs were added. Run scripts delegate UI interactions to shared business actions; there are no one-off selector chains in the run folder, and direct page access is limited to screenshot capture.

### Open questions / stop state

- Can the accountant supply July 2026 tax brackets? The UI accepted all three P-2 requests but held all 51 people on the empty bracket input. No payroll rerun was made.
- Please decide whether to provide an E-3 first-day correction for the 42 July 1 billing rows or accept the missing July 1 scope for this comparison.
- The P-2 HTTP 409 from attempt 1 was caused by our rule/sheet sequencing and is classified as input. Its separate product design finding is in `findings.md`.
- The r2 snapshot preserves the halted tax state, one complete B-1 run, and 51 out-of-period September queue rows. The stack is stopped. No period close, payment approval, settlement, or second P-2/B-1 run was performed.

## Delta 3 — r2b final: July 1 package, payslip lines, and invoice

### Stack and clone

- Working DB: `tajwal_qa_amco_202607_r2b`, cloned from `tajwal_qa_amco_202607_r2_snap_computed`; r2 and its snapshot were not changed. Branch/revision remain `qa/coverage-2026-07-amco` / `1edb58dafa29bcbbebea9e5001f1f5ffb290e24b` (working changes uncommitted). API/app ports were 3560/4733 and the guard/live API DB check passed. The stack is stopped; final snapshot is `tajwal_qa_amco_202607_r2b_snap_final`.
- Restart from Bash by sourcing `scripts/qa-env.sh tajwal_qa_amco_202607_r2b`, then running `scripts/start-stack.sh tajwal_qa_amco_202607_r2b`; stop with `scripts/stop-stack.sh tajwal_qa_amco_202607_r2b`. The stack scripts are under `qa/coverage/2026-07/amco/runs/2026-10-11-run-01/` and always use API 3560 / app 4733.
- Clone inventory: 51 approved people, 102 contracts, 2 shift types / cycles / patterns and 51 assignments; 1 device and 51 mapped badges; 2,530 imported events / 1,265 punch pairs; 1,265 classifications; 42 July 1 records without work-package scope; 3 existing department-period OT authorisations; 177 Friday acceptances; and 87 completed sheets. The clone already had the completed B-1 run (1,223 candidates / 2,165 lines), 3 halted P-2 runs, and 0 invoices. Queue state was 51 open out-of-period September roster mismatches, 1,923 resolved OT, 149 resolved roster mismatch, and 51 resolved unknown badge rows. Readbacks: `data/r2b-clone-inventory.json`, `data/roster.json`, `data/badge-mappings.json`, `data/friday-rest-acceptances.json`, `data/overtime-authorizations-current.json`.
- Classification freshness remained 1,265 fresh / 0 stale / 0 missing / 0 halted-missing after the sheet approvals and at final r2b readback. The before/after sheet checkpoints from r2 are `data/classification-state-r2-before-sheets.json` and `data/classification-state-r2-post-sheets.json`; r2b is in `system/attendance.json`.

### E-3 first-day correction

- U-133 HR selected the explicit `تصحيح الأجر من اليوم الأول للعقد` option for A01 and confirmed the effective date stayed 2026-07-01. The form shows pay rate but no work-package or grade control; its text describes a salary correction from the original contract start and directs sale rates to the commercial contract/price list. The shared action reported `not_available_in_first_day_form`; before/after readback confirms no contract change. Class: **harness/input**. The 42 July 1 attendance rows remain outside package scope, so B-1 was not run again. Evidence: `data/e3-first-day-correction-package-smoke.json`, `screenshots/e3-first-day-correction-package-controls.png`.

### Tax halt and payroll lines

- The trigger is `income_tax.applies=true` with no effective tax-bracket rows. `calculator.ts` returns early only for `applies=false`; otherwise it loads brackets and throws on an empty list before using taxable base or exemption. P-2 catches that error as `tax_brackets_empty` and halts that person's slips. The active system and AMCO-site income-tax rules both explicitly have `applies=true` (`data/tax-configuration-r2b.json`), so this is not pay-level dependent.
- There is no tax halt code change since 4 Oct: `api/src/money/payroll/run/compute.ts` at base commit `314f2517` contains the same `TaxBracketsMissing` halt path. Phosphate run-01 F-08 says its owner ruling was to ignore income tax, so the bracket absence was nonblocking there. The difference is the AMCO active tax setup, not a code change. Class: **input/setup**. Sources: `api/src/money/payroll/tax/calculator.ts`, `api/src/money/payroll/run/compute.ts`, `packages/contracts/src/rules/templates/income_tax.ts`, Phosphate run-01 `findings.md` F-08.
- Authorized **WORKAROUND on r2b only**: `loadTaxBrackets()` from the repository's P5 seed inserted six unconfirmed Jordan-2026 brackets effective 2026-01-01 plus the taxable-base definition; no values were hand-entered. Exact rows and source are in `data/workaround-tax-brackets.json`. The normal P-2 UI recompute completed once for each department: Expact `01M4NTQ64W7F2Q5K9W5DM74NNS`, Housekeeping `01M4NTQ8AY0KJQZQG9JCKWG8ZQ`, SV `01M4NTQ9NNM2A1HE4VQEVVWFB6`. Total: 102 computed slips / 489 lines. `system/payslips-halted.json` preserves all 102 pre-seed halted slips.
- The payslip lines show Friday paid as **public-holiday work**: 1,759 hours in `holiday_work` / `holiday`, multiplier 1.5; `rest_day_work` is 0. OT is 2,071 hours at observed multiplier 1.25; basic is 8,655.5 hours at 1.0. Unit rates and multipliers for every source line and alias are in `system/payslips.json` and the alias/code rollups in `compare/comparison.json`. All money remains convention/client input and is not compared.

### Invoice and comparison

- B-2 preview returned 0 blockers and 2,165 source lines. There is no standalone draft-only control: confirmation creates a draft and immediately issues it. U-104's issue button was disabled because payroll_accountant does not own `billing.invoice.issue`; that first attempt created no invoice (environment/role probe). U-140 project_manager owns issue and completed the shared B-2 action. The flow required no client legal name, tax ID, or other additional client fields; it used the configured display label `AMCO Housekeeping`. SQL confirms invoice `INV-2026-0001`, issued, 8 aggregated invoice rows / 2,165 source lines. B-2 preview and issue screenshots are `screenshots/amco-b2-july-invoice-preview-r2b.png` and `screenshots/amco-b2-july-invoice-issued-r2b.png`; readback is `system/invoice.json`.

| Invoice class | Preview hours | Workbook hours | Difference | Source lines |
|---|---:|---:|---:|---:|
| Regular | 8,319.5 | 8,655.5 | -336.0 | 1,046 |
| OT | 1,990.0 | 2,071.0 | -81.0 | 942 |
| OT Holiday | 1,759.0 | 1,759.0 | 0.0 | 177 |

Workbook line counts are not supplied. The Regular/OT shortfall is the 42 July 1 records with no package linkage (**harness/input**). No B-1 rerun was made.

`compare_hours.py` now adds per-alias payslip-line-code comparisons and B-2 invoice class totals. It preserves the 9,486 alias × date × class rows, keeps the adjudication `class` blank, and maps Friday payroll expectations to `rest_day_seconds` and billing expectations to `overtime_holiday_seconds`.

| Comparison | Matches workbook | Differs from workbook | Matches written rule | Differs from written rule |
|---|---:|---:|---:|---:|
| Payroll regular | 1,581 | 0 | 1,580 | 1 |
| Payroll OT | 1,581 | 0 | 1,580 | 1 |
| Payroll OT Holiday / rest day | 1,404 | 177 | 1,404 | 177 |
| Billing regular | 1,539 | 42 | 1,538 | 43 |
| Billing OT | 1,542 | 39 | 1,541 | 40 |
| Billing OT Holiday | 1,581 | 0 | 1,581 | 0 |

Suggested classes on the differing daily cells: 177 product (suspected) / owner_ruling_needed Friday cells, 81 harness/input package-gap cells, and 4 uncertain synthetic-time cells for A25. A25's system is 8+1, matching the workbook, while §2.4 pseudo-code gives 9+0; its exact note is in `compare/comparison.md`. The payslip comparison has 51 aliases per line code: basic and OT match workbook hours for all 51, while the 44 Friday-working aliases show hours on `holiday_work` instead of expected `rest_day_work`.

### Actions and final stop

- Shared action changed earlier in this lane: `e3.amendContract` now drives the explicit first-day correction option and refuses a package request when the screen has no package control. Its `e3-first-day-package` smoke passed 1/1 as a negative capability check (no save; before/after contract unchanged). B-2 `previewInvoice` and `issueInvoice` were reused; no shared action or catalogue row changed in delta 3. No test IDs were added in delta 3.
- The final readbacks are `system/attendance.json`, `system/payslips.json`, `system/payslips-halted.json`, `system/billing.json`, and `system/invoice.json`; updated comparison is `compare/comparison.json` and `compare/comparison.md`. `snapshots/tajwal_qa_amco_202607_r2b_snap_final.business.readback.json` independently confirms the snapshot contains 6 effective July brackets, all 3 completed payroll runs / 102 slips / 489 lines, 2,165 invoiced billing lines, and issued invoice `INV-2026-0001`. No period close, payment approval, or settlement; no second P-2 or B-1.
- Databases created in this lane since stage 1: `tajwal_qa_amco_202607`; `tajwal_qa_amco_202607_snap_world`; disposable `tajwal_qa_amco_202607_snap_smoke_e7` (dropped); `tajwal_qa_amco_202607_snap_imported`; `tajwal_qa_amco_202607_snap_sheets_approved`; `tajwal_qa_amco_202607_snap_computed`; `tajwal_qa_amco_202607_r2`; `tajwal_qa_amco_202607_r2_snap_computed`; `tajwal_qa_amco_202607_r2b`; `tajwal_qa_amco_202607_r2b_snap_final`.
