# Cementra Other May 2026 — final report

Run `2026-10-14-run-01` · attempt 2 is the verdict basis. Attempt 1 remains preserved as [`REPORT-attempt1.md`](REPORT-attempt1.md), [`findings-attempt1.md`](findings-attempt1.md), [`coverage-matrix-attempt1.csv`](coverage-matrix-attempt1.csv), [`needs-register-attempt1.md`](needs-register-attempt1.md), and [`compare-attempt1/`](compare-attempt1/). Attempt 2 restored the exact `_snap_imported` checkpoint, approved all May sheets, ran one audit P-2, and stopped without close or payment.

## Verdict recount

| Verdict | Cases |
|---|---:|
| COV | 10 |
| PART | 2 |
| GAP | 0 |
| N-E | 12 |
| **Total** | **24** |

**Orchestrator review (14 Oct):** K-007 changed COV → PART for consistency with Cementra Other July (G-62 workaround; the work code cannot be set from a screen). Recounted from the 24 case rows in [`coverage-matrix.csv`](coverage-matrix.csv). Attempt 1's 9 COV / 3 PART / 0 GAP / 12 N-E counts remain in its renamed report. K-006 and K-047 moved to COV after attempt 2; K-048 remains PART pending the BA29/BA31/BA38 allowance override decision. No `COVERAGE.md`, `GAPS.md`, or `CASE-CATALOGUE.md` was edited.

| Case | Verdict | Class / result | Evidence |
|---|---|---|---|
| K-006 — rostered overtime | COV | Product finding G-75 affects the department-head requester path; attempt 2 used the entity-scoped project manager workaround and authorized/paid all 402 workbook OT hours at each contract rate ×1.0. | [`authorizations`](data/stage3-cemo05-overtime-authorizations.json), [`queue dispositions`](data/stage3-cemo05-queue-dispositions.csv), [`payslips`](system/payslips-r2.json), [`G-75 finding`](findings.md) |
| K-007 — concurrent second contract / double shift | PART | Product workaround (G-62): the engine attributes correctly — all 104 O02/O04 segments used attribution step 1 `work_code`, none held or on the wrong contract — but no screen sets the contract work code, so it was set through the API at creation (WC-API), as in July (PART). Input; all 104 O02/O04 segments used attribution step 1 `work_code`, with no held or wrong-contract segment. | [`two-person import`](data/stage2-cemo05-import-2p.json), [`segment read-back`](sql/1791970246488-stage2-cemo05-t5-two-person-segment-readback.txt) |
| K-009 — roster shortfall / blank KK dates | COV | Input; May period-level mismatches retained; no absence reason or end date was inferred. | [`queue dispositions`](data/stage3-cemo05-queue-dispositions.csv), [`attendance`](system/attendance-r2.json), [`punches`](../../punches/README.md) |
| K-014 — current-month advance recovery | COV | Input; O02/O04/O06 current recovery totals are included in the person-level 500 JOD May recovery. | [`payslips`](system/payslips-r2.json), [`advance read-back`](sql/1791974409841-stage3-cemo05-payslip-ss-advance-readback.txt) |
| K-015 — older advance recovery | COV | Input; O02/O04 old-principal plans and the five May installments were read back; total recovery is 500 JOD. | [`payslips`](system/payslips-r2.json), [`preflight`](data/stage3-cemo05-p2-preflight.json), [`advance read-back`](sql/1791974409841-stage3-cemo05-payslip-ss-advance-readback.txt) |
| K-017 — person-level social security | COV | Input; O02/O04/O06 each have registered wage 290 and exactly one 21.75 JOD employee share, on primary P. G-48 was not reproduced. | [`payslips`](system/payslips-r2.json), [`SS read-back`](sql/1791974409841-stage3-cemo05-payslip-ss-advance-readback.txt) |
| K-047 — personal-hourly daily wage, no premium | COV | Source inconsistency; actual hours price at the selected contract rate, including OT ×1.0. SALARY AV folds OT into its basic presentation; the written-rule split matches system pay. | [`comparison`](compare/comparison.md), [`attendance`](system/attendance-r2.json), [`payslips`](system/payslips-r2.json) |
| K-048 — general allowance proration | PART | Owner ruling needed; system's `worked_days ÷ pattern_days` uses denominator 31 and matches the selected formula within four-decimal storage, while BA29/BA31/BA38 differ from it. | [`comparison`](compare/comparison.md), [`money classifications`](data/stage3-cemo05-money-line-classifications.csv), [`needs register`](needs-register.md) |
| K-049 — manual SS list vs 16-day default | COV | Input; O01/O05/O09/O10 are not enrolled under the SS-LIST ruling despite 16+ attendance days. | [`payslips`](system/payslips-r2.json), [`P-2 preflight`](data/stage3-cemo05-p2-preflight.json) |
| K-051 — company ledger without person/voucher key | N-E | Input; workbook-only ledger amounts without a SALARY repayment were not loaded as deductions. | [`setup inputs`](../../reference/setup-inputs.md), [`needs register`](needs-register.md) |
| K-052 — daily-sheet rows without a SALARY person | N-E | Source inconsistency; five ghost rows / 320 h remain workbook-only. | [`self-check`](../../reference/self-check.md), [`cases`](../../reference/cases.md) |
| K-053 — daily source rate/allowance conflicts | N-E | Source inconsistency; SALARY remains the payroll source. | [`self-check`](../../reference/self-check.md), [`cases`](../../reference/cases.md) |
| K-054 — exact allowance fractions and manual/formula exceptions | N-E | Owner ruling needed; the case preserves workbook-only cached/formula conflicts without importing them as separate payroll inputs. | [`self-check`](../../reference/self-check.md), [`needs register`](needs-register.md) |
| K-032 — first/last appearance is not employment date | COV | Input; explicit placeholder hire dates were used and all contracts remain open-ended. | [`world`](system/world.json), [`hire-date read-back`](data/stage1-e2-hire-dates.json) |
| K-033 — blank scheduled day has no reason | COV | Input; missing hours remain shortfalls, with no reason invented. | [`queue dispositions`](data/stage3-cemo05-queue-dispositions.csv), [`attendance`](system/attendance-r2.json) |
| K-035 — raw title/name whitespace and suffix marker | N-E | Source inconsistency; workbook normalization is mapping-only, with raw values retained. | [`world`](system/world.json), [`employees`](../../reference/employees.json) |
| K-201 — work on a public holiday | COV | Input; no site calendar/recognition/PH kind was created; May 1 and 25–30 remain ordinary KK work with zero PH-classified hours. G-64 was not observed. | [`world`](system/world.json), [`attendance`](system/attendance-r2.json), [`comparison`](compare/comparison.md) |
| K-202 — site allowance from `البدلات` | N-E | Input; no site allowance sheet or source value exists. | [`cases`](../../reference/cases.md), [`needs register`](needs-register.md) |
| K-101 — missing/reversed punches | N-E | Input; synthetic files contain paired, ordered events only. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-102 — unknown badge | N-E | Input; all synthetic badges are mapped. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-103 — duplicate device event | N-E | Input; no duplicate-device event is present. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-104 — clock jitter | N-E | Input; no jitter event is present. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-105 — over-20-hour contract segment | N-E | Input; no such segment is present. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |
| K-106 — quarter-hour edge variation | N-E | Input; no quarter-hour boundary variation is present. | [`punch README`](../../punches/README.md), [`manifest`](../../punches/manifest.json) |

## Attempt 1 and attempt 2

| Checkpoint | Attempt 1 (preserved evidence) | Attempt 2 (verdict basis) |
|---|---|---|
| A-17 OT authorization | Department-head requester path stopped before POST; no authorization rows; G-75. | U-140 project manager, entity-scoped, authorized 51 exact rows /402 h requested by `QA-CEMO05-SUPERVISOR`; 51/51 read back as resolved. The idempotent retry created no duplicates. |
| T-7 | 51 OT items stayed open; 22 roster mismatches. | 51 OT items closed; 22 roster mismatches retained. `over_16h_person_day`: overview 1, list 0, SQL 0; uncertain. Aggregate open overview 0 vs 22 UI/DB roster rows also remains uncertain. |
| Daily sheets | 31 open, 0 completed approvals; A-17 readiness blocked the chain. | 31 sheets, 31 completed full-chain approvals, 124 scoped station actions. |
| P-2 | One audit run completed with 402 OT hours unpaid; not a verdict basis. | Restored from `_snap_imported`; one audit run completed with 12 contract slips and no halted people. No close, payment, or recompute. |

The two-person import read-back is unchanged: 208 events, 104 pairs, 104 segments; all 104 use step-1 `work_code`. O02's 30 May S 16:00–31 May 08:00 (16 h) belongs to O02 S with `entry_date=2026-05-30` and touches O02 P's 31 May 08:00 start. O04 P-end/S-start meet at 16:00. The full import read back 478 unique events, 270 newly inserted, zero quarantined, and 239 active pairs. [`2-person import`](data/stage2-cemo05-import-2p.json), [`segment read-back`](sql/1791970246488-stage2-cemo05-t5-two-person-segment-readback.txt), [`full import`](data/stage2-cemo05-import-full.json).

## Rules, queues, sheets, and P-2

- **T-7:** the single post-authorization read-back found 51/51 OT rows resolved with `authorisation_attached`; 22 open `roster_mismatch` rows (10 May, 12 September); no rest-day, PH-date, conflict, overlap, or ambiguous-attribution items. The May items are period-level input variance for K-009/K-006, without a day-specific absence reason. September rows are open-ended-contract noise after May (lesson 24). No queue item was bulk-acknowledged. Every detail row is classified in [`queue dispositions`](data/stage3-cemo05-queue-dispositions.csv).
- **Sheets:** 31 created by T-2 and completed through supervisor → department head → HR → client with scoped owning roles; 124 station actions, zero readiness blocks or failures. [`preparation`](data/stage3-cemo05-daily-sheet-preparation.json), [`approvals`](data/stage3-cemo05-sheet-approvals.json), [`chain SQL`](sql/1791974342459-stage3-cemo05-sheet-chain-final-readback.txt).
- **P-2 readiness:** one read showed six Jordan-2026 tax brackets, the P-8 SS bound, required O02/O04/O06 hire dates, five advance plans, and five May installments totaling 500 JOD; button enabled with no blockers. One May audit run completed as `QA-CEMO05-PAYROLL`, sequence 1, with 12 contract slips and no halts. [`preflight`](data/stage3-cemo05-p2-preflight.json), [`run`](data/stage3-cemo05-p2-run.json).
- **Approval gate:** PRD §1940 / PD-656 allows calculations and audit/post-audit runs before chain completion; the full chain gates department close, payment-run start, and freeze. Attempt 1's audit P-2 with 31 open sheets and no readiness blocker was designed behavior, not a product defect.
- **Rule coverage:** the site uses 31 scoped overrides over the unchanged 29 system rules. The effective rule pays personal hourly rate × hours; OT ×1.0; no rest/Friday or PH premium; no rest proration; nominal day 8; general allowance proration. A-10 exposes `worked_days ÷ pattern_days`, not a positive-basic-days numerator or a fixed-31 field; full-month KK resolves the denominator to 31. A-9 offered the May period selection but no effective-date override; `effective_from=2026-10-14` caused all 12 daily-wage subjects to be skipped in dry-run. This is existing G-63; the activation preview separately accepted 1 May.
- **Calendar:** the p0 national calendar and site application read-back contained no May 2026 PH classification. No client holiday calendar, recognition, or PH kind was created; attendance read-back has 0 holiday hours. G-64 was not observed.

## Attendance and money comparison

Attendance is 2,314 h: 1,912 basic +402 OT, 0 rest-day, 0 holiday. The hours adapter matched all 1,240 person-day cells and all 1,488 contract-day class cells to both workbook and written rule. OT is paid at ×1.0 of each contract rate. Read-backs: [`attendance`](system/attendance-r2.json), [`hours comparison`](compare/comparison.md).

Payslip granularity is one persisted slip per employment contract: 12 slips for 10 people. The person/category comparison has 125/150 matches and 25 differences; the contract/category comparison has 148/180 matches and 32 differences. The 57 difference rows are all classified; labels overlap when a line reflects multiple causes: source_inconsistency 20 rows, owner_ruling_needed 18, product precision 27, environment 6, and input 6. No harness or uncertain money differences remain. Details: [`comparison`](compare/comparison.md), [`payslip adapter`](compare/payslips/comparison.md), [`money classifications`](data/stage3-cemo05-money-line-classifications.csv).

| Alias / contract | Line | Workbook | Written rule | System | Classification |
|---|---|---:|---:|---:|---|
| O06 P | basic / overtime | 558 / 0 | 279 / 279 | 279 / 279 | Source presentation (SALARY AV/AW); total pay matches. |
| O10 P | basic / overtime | 333 / 0 | 207 / 126 | 207 / 126 | Source presentation; total pay matches. |
| O01 P | basic / overtime | 243 / 0 | 216 / 27 | 216 / 27 | Source presentation; total pay matches. |
| O02 P | allowance | 25 | 16.93548 | 16.9354 | BA29 remains owner-ruling-needed; 4 dp precision residual is −0.00008387 JOD. |
| O03 P | allowance | 1.19048 | 0.80645 | 0.8064 | BA31 remains owner-ruling-needed; 4 dp precision residual is −0.00005161 JOD. |
| O09 P | allowance | 25 | 20.96774 | 20.9677 | BA38 remains owner-ruling-needed; 4 dp precision residual is −0.00004194 JOD. |
| O04 P | income tax | 0 | 0 | 8.4000 | Environment; labelled Jordan-2026 workaround G-28. |
| O02 P / S | advance recovery | 150 / 50 | 150 / 50 | 200 / 0 | Input; person-level ADV ruling posts 200 JOD to primary P; person total matches. |

Person-level gross and net were compared to both oracle columns in the [`comparison`](compare/comparison.md). Net totals: O01 243; O02 201.3708 (workbook 209.43548, written rule 201.37097); O03 9.8064 (10.19048 / 9.80645); O04 687.85 (696.25 / 696.25); O05 225; O06 486.25; O07 18; O08 39.2258 (39.225806 / 39.225806); O09 280.9677 (285 / 280.967742); O10 333 JOD. O04's 8.40 tax is the only tax difference. O02 P is −15.8146 JOD, but the O02 person net is +201.3708 JOD; INV-12's person-level floor is met and no payslip halted.

SS is once per enrolled person: O02/O04/O06 each have registered wage/pot 290 JOD and employee share 21.75 JOD on primary P. The system raised `pot_below_actual` for each while retaining the registered-wage pot; G-48's earned-pay assessment with no divergence warning was not reproduced. Five May advance installments recover exactly 500 JOD: O02 200, O04 200, O06 100, all on primary P. G-49 was not retested because P-2 ran once only. [`SS/advance read-back`](sql/1791974409841-stage3-cemo05-payslip-ss-advance-readback.txt).

## Findings, actions, and database state

- **G-75 accepted product finding:** the A-17 requester picker `GET /api/overtime-authorizations/requester-options` (`requester-options.ts`) and POST `requested_by` validation in `assertCreateReferencesResolve` both call `scopedStaffRequesterAccountQuery` → `scopedByLegalEntity(..., 'ua.legal_entity_id')` (`authorisation-support.ts:47-83`). Thus requester eligibility is filtered by legal-entity scope only. `department_head` has `attendance.ot_authorisation.manage`, but a department-scoped head sees no requester and cannot submit through the API. This blocks the department-head OT path; workaround is another permitted role with entity scope. G-29's scoped seed is correct: the department head remains department-only under PD-739. Attempt 1 demonstrates the refusal; attempt 2 used U-140 as entity-scoped project manager. No new G-id is proposed.
- Existing G-ids cited: G-23, G-28, G-29, G-48, G-49, G-50, G-58, G-59, G-62, G-63, G-64, G-75. G-48/G-64 were checked and not reproduced in attempt 2; G-49 was not retested. The T-7 over-16 and aggregate/list count observations remain uncertain, without a new G-id. See [`findings.md`](findings.md).
- **Shared action changes:** none in delta 3. The run used existing `@tajwal/e2e/actions` actions for A-17, T-2, C-1, and P-2. Earlier accepted lane changes were E-3 `createContractWithDeviceWorkCode` (1/1 smoke), A-9 first-visible-row wait, and A-17 requester-option wait (1/1 `a17-department-period` smoke). No stage-3 smoke was needed because no action library action changed. The stage-3 run classifier retry issue was fixed in the run utility; no app/API/contracts code changed.
- **Database inventory:** current exact names are `tajwal_qa_cemo05_202605`, `tajwal_qa_cemo05_202605_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_computed`, `_snap_sheets_approved`, and `_snap_computed_r2`. Across stages these primary/snapshot DBs were created from template0 or the preceding snapshot as recorded in the stage logs. Attempt 2 dropped/recreated only `tajwal_qa_cemo05_202605` from `_snap_imported`; `_snap_imported` and `_snap_computed` remained intact. Delta 3 created `_snap_sheets_approved` and `_snap_computed_r2`. The temporary `tajwal_qa_cemo05_202605_snap_smoke_actions` clone used for earlier shared-action smokes was dropped by exact name; no clone was created in attempt 2. No other CEMO05 DB was created or dropped. [`final inventory`](sql/stage3-database-inventory-final.txt).
- The API and app were stopped cleanly; ports 3610 and 4783 are clear. The stack's API connection had returned `current_database() = tajwal_qa_cemo05_202605` before UI actions. Listener evidence: [`final ports`](sql/stage3-listeners-final.txt). Lane metrics record 24 cases, 119 shell commands, 21 failed command attempts, 4 reruns, 11 shared actions, 8 screenshots, 22 data files, and zero traces: [`stage3-lane-metrics.json`](data/stage3-lane-metrics.json).
