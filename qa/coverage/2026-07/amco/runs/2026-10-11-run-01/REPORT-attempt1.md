# AMCO Housekeeping July 2026 — stage 1 report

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

## Stage 2 — contracts, roster, imports, sheets, and one compute attempt

**Result: setup and evidence complete; payroll blocked by the stale-classification gate.** No period close, payment approval, settlement, or repeat run was performed. No commit was made; root `.env` remains untouched and unstaged.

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
| P-2 payroll | One July attempt for Expact returned HTTP 409 because all 974 Expact rows had stale day classifications. SQL confirms all 1,265 records are stale (974/266/25 by department), none missing; no payroll run or payslip exists. | U-104 Payroll Accountant / harness sequencing; A-9 activation followed client-final approvals | `screenshots/amco-p2-july-amco-d-exp.png`, `data/classification-freshness-readback.json` |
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
