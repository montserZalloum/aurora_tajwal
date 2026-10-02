# Tajwal Full Lifecycle E2E Run 03 — final report

**Run date:** 2026-09-30  
**Code under test:** detached worktree `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03`, commit `d2ee4f27d770e75661488abf9cb2f115d2f2d09a` (HEAD verified unchanged).  
**Original Lane C verdict:** **FAIL — R03-002 and R03-003 were reproduced.**  
**Targeted retest verdict (1 Oct 2026):** **UNVERIFIED overall.** R03-002's pairing allegation is withdrawn as an oracle error and its residual queue fix is verified. R03-003's pre-fix failure remains proven, but the merged guard remains unverified: the first closed clone had no open July item, and the follow-up open clone could not reach proposed/closed state because P-11 was blocked by 67 attendance days without completed approval. R03-004's `grid.service.ts:349` type mismatch is classified environment/pre-existing on main, not a Run 03 regression. See [`retest-2026-10-01.md`](retest-2026-10-01.md). The original lifecycle reached AC-1, payroll, settlement/disbursement, close, and post-close. No product code was modified during either the run or retest.

## Environment, isolation and data

- Fresh PostgreSQL DB: `tajwal_qa_e2e_r03`, created from `template0`, migrated and seeded from the pinned worktree with `TAJWAL_SEED_SKIP_WALK=1`. No Run 01/02/rules/QP-1 DB was reused.
- API: port `3300`, PID `5878` after the final guarded restart and health check, PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3300.pid`.
- App: port `4473`, PID `17522`, PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4473.pid`.
- The 1 Oct targeted retest used separate migrated clones `tajwal_qa_e2e_r03rt_closed` and `tajwal_qa_e2e_r03rt_open`; the RTD lifecycle ran only against `_open`. API `3301` (PID `69964`) and app `4474` (PID `70007`) were stopped after the retest. The original 3300/4473 Run 03 stack remains running.
- `scripts/qa-run.sh` wrapped all service, migration/seed, UI, and database commands and enforced the exact database. Its negative proof refused a `tajwal_dev` URL before any connection (`connection_made=false`). The final guarded health/read-back passed. [`data/zero-state.json`](data/zero-state.json) records the clean-install seed baseline and zero Run 03 business selectors before setup.
- Snapshots: `tajwal_qa_e2e_r03_snap_setup`, `tajwal_qa_e2e_r03_snap_import`, `tajwal_qa_e2e_r03_snap_ac1b`. **Evidence gap:** `snap_setup` was taken after import, not before it. The AC-1b snapshot was taken before C1 payroll; close and post-close evidence is separately recorded.
- The seed’s September TAD-D03 close fixture was reopened through P-11 with a reason and distinct approver, and remains reopened. It is a seed-only environment observation. **PD-582 is entity-wide, so a closed month in ANY department blocks a backdate for every site — record as an improvement/observation, not a defect.** See [R03-001](issues/R03-001.md) and [the PD-582 observation](improvements/pd582-seed-closed-period-observation.md).
- Source names, original badges/source identifiers and raw extracts stay in `private-r03`. RUN artifacts use QA-E01..QA-E04, fictional names, remapped badges and a remapped device. No source personal names/IDs, passwords, tokens or real payment coordinates are in the RUN folder; generated QA database identifiers are test artifacts.

## Targeted retest delta — R03-003 state acquisition

The RTD open-period inventory found **42 open July QA-cohort T-7 items**: 40 `unauthorised_overtime`, one QA-E02 `orphan_out` with no department on the queue row, and one QA-E03 `roster_mismatch`. There was **no** open `unpaired_punch` item and no departmentless `unpaired_punch` shape. The orphan and roster-mismatch items were selected and left open.

The three payroll stages (`audit` → `post_audit` → `payment`) completed with no halts. P-11 proposal by `QA-R03-SOD` first returned 409 `BlockingItems` for the 40 unauthorized-OT items plus one aggregate `unapproved_days` blocker (67 captured days). The owning T-7 reviewer resolved only the 40 other OT items as `accepted_unauthorised`, consistent with the lack of source authorization documents. A second P-11 proposal returned 409 with only the `unapproved_days` blocker: 67 days remained `captured` and not submitted for approval. The selected orphan and roster-mismatch items were not listed as blockers and remain open per final SQL read-back.

The current T-2 action library has daily-sheet read and out-of-roster acceptance, but no internal approval queue/approver UI; the attendance-routing plan remains design-only. July therefore stayed `open` (`proposed_by=null`, `approved_by=null`). The distinct P-11 approver was not invoked, no `PeriodProposed` or `PeriodClosed` detail/decision was exercised in this delta, and no direct browser-session decision attempt was made. Settlement/disbursement was not started because the P-11 close gate had not been passed. The proposed/closed server guard remains **UNVERIFIED**; the blocker is a known product workflow prerequisite gap, not evidence for or against R03-003. Evidence and the full case table are in [`retest-2026-10-01.md`](retest-2026-10-01.md); final state is [`data/RTD-final-state-readback.json`](data/RTD-final-state-readback.json).

## Period and scenario choice

The selected cohort is **Phosphate, July 2026, four source employees**. The source family joins BioTime transactions, SALARY totals, daily hours, and a dated roster for the same people and month. This preserves device import through payroll comparison, three roster patterns, real overnight shifts, rest-day work, OT, missing punches and cleaning cases. Other candidate periods and the selection rationale are in [`scope-and-environment.md`](scope-and-environment.md).

**REAL:** 142 BioTime source rows; 28/37/40/37 events across the four aliases; A1/A2/B4 rosters; 14 QA-E01 overnight pairs; QA-E03 rest work Jul 13/14/27/28; real unauthorized OT; QA-E02 orphan OUT and Jul 29 absence; QA-E04 duplicate/noise/stray-IN cases; source SS/payroll values. Source allowance and advance amounts are zero; no supported contract change or negative-net case exists.

**DERIVED attendance cases (one variable each):** synthetic PH on Jul 10; QA-E03 A-17 authorization for 6.25 h on Jul 25; QA-E02 T-1 correction +0.25 h on Jul 4. **DERIVED payroll workflow case:** QA-E02 P-4 basic-hours override +0.25 h solely to test proposer/approver/application and persistence; it is excluded from the oracle baseline. Synthetic P-10 cash coordinates were visibly labelled synthetic and never transmitted. Full source pointers and REAL/DERIVED matrix: [`scenario-matrix.md`](scenario-matrix.md).

E2E-006 is settled by the 26 Sep owner ruling: a Shifts E-3 rate is the **monthly salary**. E-3 and the oracle use the monthly source amounts; basic hourly price is monthly salary divided by required hours. DD-5 (tax) and DD-7 (Shifts SS treatment) remain open. Therefore all comparisons below use **net before income tax**; SS is conditional on the stated monthly-salaried assumption.

## Stage results

| Stage | Result | Class / evidence |
|---|---|---|
| Fresh isolated stack, guard and zero-state baseline | **PASS** | Environment/harness controls; [`data/guard-proof.txt`](data/guard-proof.txt), [`data/zero-state.json`](data/zero-state.json). No connection to `tajwal_dev`. |
| Candidate/source selection and independent oracle | **PASS** | Lane A; source facts and rule calculations in [`data/oracle-expected.md`](data/oracle-expected.md). |
| ENV-REOPEN for September seed fixture | **PASS — resolved for run** | Environment/seed, not product; P-11 UI reason and distinct actor; [`data/env-reopen-postcheck.json`](data/env-reopen-postcheck.json). |
| A-9 July effective date | **PASS** | UI preview allowed Jul 1 after reopening; activation and A-9/read-only state show active from Jul 1; July classification and P-4 reflect the active Shifts profile. **Post-activation dry-run sub-check UNVERIFIED:** active detail has no dry-run control. Improvement/UI surface gap; see [`data/a9-active-readback.json`](data/a9-active-readback.json). |
| A-13 roles, onboarding, E-2/E-3 | **PASS** | Owning requester/approver roles used. SS enrollment and registered monthly wage were entered through the normal UI; monthly Shifts contracts match source. No allowance rows were invented. [`data/a13-role-users.json`](data/a13-role-users.json), [`data/e7-onboarding.json`](data/e7-onboarding.json), [`data/e2-e3-setup.json`](data/e2-e3-setup.json). |
| R-2/R-5 daily roster mapping | **PASS after setup correction** | Setup/harness issue resolved through UI. Re-entered the correct cycle/pattern windows, split assignments in R-5, reran reclassification, and matched **403/403 employee-date assignments** to source. [`data/c0-roster-correction.json`](data/c0-roster-correction.json), [`data/c0-source-roster-403days.json`](data/c0-source-roster-403days.json). |
| T-5 import / duplicate guard | **PASS** | 142 rows; 138 kept; two duplicates collapsed; two noise punches discarded; one batch. Post-close duplicate confirmation reused that batch; no second batch was created. [`data/t5-import.json`](data/t5-import.json), [`data/c-postclose-readback.json`](data/c-postclose-readback.json). |
| T-6 pairing / used-punch protection | **PASS under PD-342 oracle correction; residual queue retested** | The source daily-hours tab credits E04 Jul 22 12 h and the roster-aware rescue meets PD-342; no pairing defect. The paired-but-open queue defect was fixed by T-5 rerun on the merged build; [`data/RT2-final-readback.json`](data/RT2-final-readback.json). T-6 still has no manual unpair/replace control. |
| T-1 / T-8 / reclassification | **PASS / improvement** | T-1 E02 +0.25 h applied through UI and classified. T-8 history was rechecked: UI showed a history heading and explicit empty state; SQL showed no T-8 adjustment row. `docs/screens.md`/PRD do not define the history list contract, so recorded as a documentation gap, not uncertain. [`data/t1-t8-readback.json`](data/t1-t8-readback.json), [`improvements/t8-history-contract-gap.md`](improvements/t8-history-contract-gap.md). |
| T-7 July queues and decisions | **PASS at AC-1** | Owning reviewer resolved July unauthorized OT as unauthorized where no source authorization existed, discarded E02 Jul 15 orphan OUT without inventing a time, and acknowledged corrected-roster mismatches. Duplicate/stale T-7 submission was refused. Aug 1 and four August roster items were left for August. AC-1 evidence is in [`data/c0-t7-review.json`](data/c0-t7-review.json) and [`data/ac1-checkpoint.md`](data/ac1-checkpoint.md). |
| P-1/P-2/P-3/P-4 payroll and version chain | **PASS after oracle correction; existing payment remains frozen** | P2 audit#1, post_audit#1, payment#1 completed; P3 diff rows were zero. RT-3 recomputation makes E04 combined oracle gross equal frozen P-4 gross at JOD 1,326.2509; pre-tax net differs by JOD 0.0059 due to the oracle's 2 dp truncation. [`data/RT3-p4-readback.json`](data/RT3-p4-readback.json). |
| P-12 settlement | **PASS — one person** | QA-E01 settled; no second settlement. [`data/c-p12-settlement.json`](data/c-p12-settlement.json). |
| P-10 synthetic disbursement | **PASS — safe test path** | One synthetic cash file generated/downloaded and voided; one synthetic instruction held then released by different owning actors. No transmission or real coordinates. [`data/c-p10-hold-release-smoke.json`](data/c-p10-hold-release-smoke.json). |
| P-11 close and SoD | **PASS** | Same-person close approval returned HTTP 409 `SameActor`; proposer withdrew and re-proposed; distinct HR approver closed July and froze payment#1. Role-only disabled-button probe was corrected through A-13 and was not mislabeled as a SoD result. [`data/c-p11-close-sod-valid.json`](data/c-p11-close-sod-valid.json). |
| Post-close P-2/T-1/E-3/P-4/A-17/T-5 | **PASS for guards/idempotency** | P2/P4 controls disabled, T1 displayed closed-month lock, E3/A17 returned HTTP 409, T5 reused original batch. P2/T1/P4 shared-action timeouts are harness observations after the disabled/locked UI state. [`data/c-postclose-probes.json`](data/c-postclose-probes.json). |
| Post-close T-7 | **UNVERIFIED on merged fix** | Lane C reproduced HTTP 201 after close on the pre-fix build. RT-1's closed clone had zero open July items; detail lock was visible on a resolved item, and direct POST returned `DatedRowStarted`, so `PeriodClosed` was not exercised. Environment/fixture limitation; [`data/RT1-ui-retest.json`](data/RT1-ui-retest.json). |

## AC-1 attendance: expected vs observed

`Worked` is exact/payable. E04 expected hours below are corrected under PD-342 using source daily hours and the source-backed roster-window rescue. Lane C had already resolved the E04 queue item; RT-2 verified T-5 rerun system-resolves it consistently with the active pair.

| Alias | Expected h | Observed h | Main comparison | Verdict |
|---|---:|---:|---|---|
| QA-E01 | 178.7500 / 179.2500 | 178.7500 / 179.2500 | 14 overnight pairs; basic 157.1333, unauthorized OT 9.25, derived PH 12.8667; no unmatched events. | **PASS** |
| QA-E02 | 204.4667 / 204.5000 | 204.4667 / 204.5000 | 17 pairs; basic 191.50, unauthorized OT 13.00; one manual correction; Jul 29 absence; Jul 15 OUT remains unmatched and unpaid after queue discard. | **PASS** |
| QA-E03 | 235.2833 / 235.5000 | 235.2833 / 235.5000 | 20 pairs; basic 155.25, authorized OT 6.25, unauthorized OT 13.50, rest 48.50, derived PH 12.00. | **PASS** |
| QA-E04 | 181.7000 / 182.0000 | 181.7000 / 182.0000 | 17 active pairs, including PD-342 roster-window rescue (11.95 exact / 12.00 payable h) on Jul 22; 167.25 basic and 14.75 unauthorized OT; no absence; zero paired-but-open unpaired queue items after rerun. | **PASS — oracle corrected; residual queue reconciliation verified** |

Per-person detail is in [`data/ac1-checkpoint.md`](data/ac1-checkpoint.md) (v2), [`data/ac1-sql-readback.json`](data/ac1-sql-readback.json), and the RT-2 readback. The open-month retest resolved the paired-but-open E04 queue item by the product's T-5 rerun path and kept attendance totals unchanged.

## Payroll three-way comparison (JOD)

The source column is the customer workbook’s source-only July totals. The oracle column is the combined C1 expected result, including the three attendance-derived cases but excluding the separate P-4 override. Tajwal is P-4 in the frozen payment version. Baseline source-vs-oracle differences and every line attribution are in [`data/oracle-expected.md`](data/oracle-expected.md).

| Alias | Customer source gross / pre-tax net | C1 oracle gross / pre-tax net | Tajwal gross / pre-tax net | Tajwal − oracle (gross / pre-tax net) | Attribution |
|---|---:|---:|---:|---:|---|
| QA-E01 | 763.0000 / 705.7750 | 862.9398 / 805.7148 | 862.9398 / 805.7148 | 0 / 0 | Derived PH line 94.3967 and daily-rounded basic pay explain the difference from source. Unauthenticated OT premium remains zero. |
| QA-E02 | 948.1127 / 872.3627 | 948.1127 / 872.3627 | 949.3504 / 873.6004 | +1.2377 / +1.2377 | The T-1 derived correction brings oracle basic to the customer 191.50 h. Tajwal’s extra +0.25 h is the approved derived override, not a product variance. |
| QA-E03 | 1761.4457 / 1657.1132 | 2155.2016 / 2050.8691 | 2155.2016 / 2050.8691 | 0 / 0 | Source baseline oracle is +125.4406 gross; net displays +125.4368 after truncation. Source pays 6 h unauthorized OT at 1.25 and labels 48 rest hours as Eid 1.5. C1 adds authorized OT 69.6664 and derived PH 160.5115; rest pay is 48.5 h × 1.25. |
| QA-E04 | 1272.4490 / 1182.8840 | 1326.2509 / 1236.6800 | 1326.2509 / 1236.6859 | 0 / +0.0059 | PD-342 rescue credits 11.95 exact / 12 payable Jul 22 hours (source daily total: 12). Corrected baseline oracle is JOD 1,188.8687 gross, −83.5803 vs source: basic is 0.75 h below full-source basic (−5.3313), and source pays 13 h OT 1.25 without A-17 while oracle pays no unauthorized premium (−78.2490). Derived PH adds 137.7923. RT-3 gross matches the frozen payslip; the net delta is only 2 dp oracle truncation. |

Tajwal P-4 line details: E01 basic 768.5431 / PH 94.3967 / employee SS 57.2250; E02 basic 949.3504 including override / employee SS 75.7500; E03 basic 1384.4120 / authorized OT 69.6664 / rest 540.6117 / PH 160.5115 / employee SS 104.3325; E04 basic 1188.4586 / PH 137.7923 / employee SS 89.5650. Allowances, advances and other deductions are zero. P-4 shows income-tax lines, but they are excluded because DD-5 remains unresolved. DD-7 assumption: Shifts treated as monthly salaried; employee SS 7.5%, employer SS 14.25%, cap JOD 3,733; source SS matches this conditional calculation.

## Settlement, disbursement, close and post-close

- **P-12:** QA-E01 only: gross JOD 862.9398; deductions JOD 62.8719; net JOD 800.0679; net payable and cash instruction JOD 800.06. No other employee was settled.
- **P-10:** generated and downloaded a synthetic cash payment file, voided it, and exercised hold → release with `QA-R03-PAYMENT-HOLD` and `QA-R03-PAYMENT-RELEASE`. Synthetic voucher/cashier/signature values are test-only. No real IBAN, transmission or settlement was made.
- **P-11:** readiness had zero blockers and payment#1 ready. The correct default policy was payroll-accountant proposer → HR approver. After granting roles through A-13, QA-R03-SOD proposed; same-person approve reached the server and returned HTTP 409 `SameActor`; proposer withdrew and re-proposed; distinct HR actor approved. July ended closed with payment#1 frozen. The reopened September seed period remains open. UI evidence: [`closed snapshot`](screenshots/c-p11-final-closed-snapshot.png), [`same-person refusal`](screenshots/c-p11-sod-self-approval-valid.png), [`independent HR approval`](screenshots/c-p11-independent-hr-approval.png), and [`P-11 reopen`](screenshots/c-p11-july-reopened-for-sod.png).
- **Post-close:** P2 new-run control disabled; T1 closed-month lock visible; E3 amendment effective Jul 31 returned 409; P4 override control disabled against frozen payment#1; A17 authorization for July returned 409; T5 same-workbook attempt returned 200 and reused the one existing batch. P2/T1/P4 action waits timed out after read-only UI checks showed the controls disabled/locked; those are harness timeouts, not product failures.
- **Post-close exception (pre-fix Lane C build):** T7 did not enforce the period guard. Discarding QA-E04's Jul 22 item returned HTTP 201; the T-7 detail still said `period_closed=false`. SQL confirms July stayed closed and `payment#1` frozen, the item resolved/discarded, and the roster-window pair remained. This is product finding [R03-003](issues/R03-003.md); RT-1's merged-fix server check is unverified because no open July item remained in `_closed`. P-11 reopen with reason and distinct approval was exercised as the intended correction path during the close SoD cycle; the September seed fixture was left reopened.

## Separation of duties

| Flow | Actors / evidence | Result |
|---|---|---|
| Onboarding requester / approver | A-13 owned roles; E-7 setup files | **PASS**, distinct workflow actors. |
| OT requester / authorizer | QA-E03 Jul 25 A-17 | **PASS**, requester differs from authorizer. |
| Payroll override proposer / approver | QA-R03-SOD proposes; QA-R03-PAYROLL-APP approves; proposer applies | **PASS**, same-person approve HTTP 409; +JOD 1.2377 persists in payment output. |
| Close proposer / approver | QA-R03-SOD proposes; same actor receives HTTP 409 `SameActor`; QA-R03-CLOSE-APP approves after withdraw/re-propose | **PASS**, independent close actor. |
| Payment hold / release | QA-R03-PAYMENT-HOLD / QA-R03-PAYMENT-RELEASE | **PASS**, distinct actors on a synthetic instruction. |
| User with both capabilities | QA-R03-SOD holds both capabilities for override and close pairs | **PASS**, true same-person refusal was observed for both override approval and close approval. |

Negative-net review was not exercised: no negative-net employee exists in the real cohort. No substitute test person or fabricated deduction was created.

## Regression review against earlier findings

These outcomes use fresh Run 03 evidence. Findings not reached by this cohort are marked unverified rather than copied as fixed or still failing.

### Run 01 findings

| Finding | Run 03 verification | Result |
|---|---|---|
| E2E-004 phantom holiday hours | July classifier and P-4 contain holiday pay only for the QA-recognized derived Jul 10; other July crossings retain ordinary/rest buckets matching the corrected oracle. | **PARTIAL PASS** for the zero-holiday regression; this run used one recognized derived holiday and did not replay the exact original condition. |
| E2E-006 Shifts rate unit | E-3 UI stored each source monthly salary; P-4 basic uses monthly salary ÷ required hours. | **PASS under 26 Sep owner ruling**; no hourly-rate expectation was used. |
| E2E-007 SS enrolled person halts payment | E-2 UI set enrollment and registered monthly wage; all three P2 versions completed, P-4 SS values rendered, and P-11 closed. | **PASS for this cohort**; DD-7 remains an open rule assumption. |
| E2E-009 withdraw/re-propose close | P-11 withdraw → re-propose → same-person 409 → distinct HR approval. | **PASS**. |

### Run 02 findings

| Finding | Fresh Run 03 check | Result / class |
|---|---|---|
| #001 A-11 profile clone | Created the QA Shifts profile, applied it to the QA site and used it for July payroll. | **PASS** for clone/apply/effect. |
| #002 rejected onboarding draft resubmit | Normal E-7 onboarding used; no rejected draft was corrected/resubmitted. | **UNVERIFIED — uncertain, not exercised.** |
| #003 E-3 contract/allowance input | Monthly contract input retested; source allowance is zero, so recurring allowance entry was not. | **PARTIAL — allowance path uncertain.** |
| #004 A-13 person-linked ESS invite | Staff role invitations/grants retested; no ESS invitation tied to an employee was used. | **UNVERIFIED — uncertain.** |
| #005 P-10 Aug/Sep scope hardcoding | July instruction was selectable; July synthetic file generated and downloaded. | **PASS for July.** |
| #006 A-9 backdate blocked | After P-11 reopen, UI preview allowed Jul 1; July rules activated and read back active. | **PASS for activation**; post-activation dry-run unavailable in active view. |
| #007 P-6 installment UI | No source advances; P-6 installment entry was not exercised. | **UNVERIFIED — uncertain.** |
| #008 P-2 historical month navigation | Historical July selected and processed from the September run date; May itself was not selected. | **PARTIAL — May-specific behavior uncertain.** |
| #009 seeded negative-net blockers | Selected QA cohort completed payroll with no negative-net row; natural negative-net case absent. | **PARTIAL — negative-net behavior uncertain.** |
| #010 P-10 file download | Synthetic cash file generated; browser download contained one row. | **PASS**. |
| #011 edit instruction after file generation | A file was generated and voided; post-generation edit was not attempted. | **UNVERIFIED — uncertain.** |
| #012 negative-net decision not wired | No negative-net employee or decision existed. | **UNVERIFIED — uncertain.** |
| #013 override dropped on rerun | Approved/applied override was present through post_audit/payment and read on P-4. | **PASS for persistence into later run versions.** |
| #014 stale settlement after payroll rerun | One settlement after payment#1; no later payroll rerun followed it. | **UNVERIFIED — uncertain.** |
| #015 empty payment file | One real cohort instruction was present; empty-file path not reached. | **UNVERIFIED — uncertain.** |
| #016 month-start contract amendment | No open-period contract amendment; closed July amendment was refused. | **UNVERIFIED — uncertain.** |
| #017 void stale file returns 500 | Normal P-10 void succeeded; stale-file invalidation after payroll rerun not induced. | **PARTIAL — stale case uncertain.** |
| #018 zero-net recall failure | No zero-net instruction existed to recall. | **UNVERIFIED — uncertain.** |
| #019 recall guard after settlement refresh | No recall followed by refreshed settlement. | **UNVERIFIED — uncertain.** |
| #020 mid-month amendment drops predecessor days | No valid in-month amendment; post-close July amendment was refused with 409. | **UNVERIFIED — uncertain.** |
| #021 recurring allowance dropped | Source allowances are zero; no fabricated allowance was added. | **UNVERIFIED — uncertain.** |

### QP-1 findings

| Finding | Fresh Run 03 check | Result / class |
|---|---|---|
| QP1-091 PH/rest overnight split | Real overnight punches crossed the derived Jul 10 PH; T-7 midnight choice and P-4 PH line were exercised. The exact recognised-PH-on-rest-day orientation was not present in source data. | **PARTIAL PASS** for this cohort; original orientation uncertain. |
| QP1-092 T-6 cross-date repair / undo automatic pair | Natural overnight pairs and used-punch protection checked. The source-supported R03-002 roster-window rescue was left unchanged; no manual cross-date fixture was created. | **UNVERIFIED** for QP1-092's specific manual-repair path. |
| QP1-093 paired OUT candidate leak | No cross-date manual repair was performed. | **UNVERIFIED — uncertain.** |
| QP1-094 T-1 automatic overnight self-overlap | Same-day +0.25 h T-1 correction passed; post-close T-1 lock displayed. No automatic overnight from-to correction was attempted. | **UNVERIFIED — uncertain.** |
| QP1-095 equal-rate PH/rest 0.0001 drift | July E03 rest and derived PH P-4 lines summed to the combined oracle at four decimals. The original midnight-split fixture was not recreated. | **PARTIAL PASS** on this cohort; original penny edge uncertain. |

## Defects, improvements and counts

| Class | Count / state | Result |
|---|---:|---|
| Product | **R03-002 residual fixed; R03-003 fix unverified** | Original R03-002 pairing finding withdrawn as an oracle error; its paired-but-open queue residual is fixed/verified. R03-003 was reproduced pre-fix; RT-1 lacked an eligible item in the closed clone, and RTD could not reach proposed/closed due the approval-workflow prerequisite. |
| Environment / pre-existing baseline | **R03-004** | The `grid.service.ts:349` TypeScript mismatch is present on main from another session and was reported by both fix lanes; it is not attributed to Run 03. See [R03-004](issues/R03-004.md). |
| Environment / seed | **1 resolved observation** | R03-001, PD-582 entity-wide closed September fixture; fixed for this run through P-11 UI. |
| Harness | **9 material harness events** | P1 dashboard over-collection, P3 version-selector ambiguity, P4 initial read timeout, incorrect fractional-hours override input (whole-second validation), E-3 alias selector retry, seed-account credential-source retry for A-13 close-role grant, and P2/T1/P4 post-close waits after lock controls were observed. None is filed as a product defect. |
| Uncertain coverage | **15 Run 02/QP-1 checks unverified; 6 partial** | These are regression cases not naturally exercised, listed above; they are not claims of product failure or pass. |
| Improvement / documentation | **3 open** | A-9 active-view dry-run control is unavailable; T-8 history list is not specified by the current screen/PRD text; the current attendance approval workflow has no internal approver UI to clear captured-day P-11 blockers. The latter is covered by the design-only routing plan and [the RTD gate finding](improvements/attendance-approval-routing-gate.md). See [`improvements/`](improvements/). |

T-8 was classified as a documentation gap after a second UI and SQL check, not left UNCERTAIN. The exact one-line PD-582 observation is recorded in the improvements folder. Missing/stale data-testids are in [`improvements/testids-needed.md`](improvements/testids-needed.md). The A-9 active-view dry-run gap is in [`improvements/a9-active-dry-run-gap.md`](improvements/a9-active-dry-run-gap.md).

## Action library work

All business mutations were executed through `@tajwal/e2e/actions`; run-folder scripts called the library and performed only read-only UI/SQL inspection around it. The cumulative Run 03 worktree library additions are:

- Added modules/actions: `a1` client/commercial-contract; `a2` site/department; `a4` price-list; `a5` job-title/grade/default-rate; `a6` lookups; `a12` completeness; `a13` invitation/role/scope; `a15` devices; `p3` version comparison.
- Changed actions/catalogue: `a8`, `a9`, `a11`, `e2`, `e3`, `e7`, `p10`, `p11`, `r1`, `r2`, `r5`, `t1`, `t5`, `t7`, `index.ts`, `smoke.ts`, and `tools/e2e/ACTIONS.md`.
- Smoke/real use: setup action smoke paths passed; P3 comparison, P10 synthetic hold/release, and P11 reopen/close paths were also exercised through the shared actions in this run. No `api/`, `app/`, or `packages/` files changed.

Still missing or unavailable:

- A-9 active-rule detail has no post-activation dry-run control; the active-from read-back and real July output establish effective behavior, but the requested post-activation dry run remains unverified.
- T-6 has no manual unpair/replace control. The R03-002 pair is expected under PD-342 and the source daily-hours total; no unpair was needed or attempted in the retest.
- T-8 does not render an adjustment-history list; the screen/PRD documentation does not define the expected list contract.
- Negative-net decisions, advances, recurring allowances, stale settlement/file after rerun, and E-3 amendment/allowance carry-forward remain untested because source-backed cases were absent or the prerequisite rerun was not present.

## Coverage, benchmark and next programme

[`coverage.md`](coverage.md) records the screen-level delta from [`qa/screen-coverage-after-run-02.md`](../../screen-coverage-after-run-02.md). Lane C strengthened P1/P2/P3/P4, P10/P11/P12, and post-close UI evidence; Lane B added the punch-driven July chain through T-5/T-8/T-7.

Lane metrics command:

```text
node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/lane-c-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03 --prefix C --cases 4 --json
```

Output: `models=unavailable`, `wallMinutes=unavailable`, event-derived `shellCommands=0`, `failedCommands=0`, `scriptReruns=0`, `runScriptFilesInFolder=25`, `runSqlFilesInFolder=0`, `sharedActionsUsed=26`, `evidence=20 screenshots / 0 traces / 0 data files`, `businessCases=4`, `commandsPerCase=0`. `events.jsonl` was empty because this lane was driven interactively; zeros are not total shell/time/work counts. Exact JSON is [`data/lane-c-metrics.json`](data/lane-c-metrics.json). The Run 03 Lane B and C rows are in [`qa/QA-PERFORMANCE-BENCHMARK.md`](../../QA-PERFORMANCE-BENCHMARK.md).

Targeted retest delta metrics: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/lane-rt-metrics --run /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03 --prefix RT --cases 4 --json` (through `qa-run-rt.sh --db open`). Output: `models=unavailable`, `wallMinutes=unavailable`, `shellCommands=0`, `failedCommands=0`, `scriptReruns=0`, `runScriptFilesInFolder=11`, `runSqlFilesInFolder=1`, `sharedActionsUsed=11`, `evidence=7 screenshots / 0 traces / 16 data files`, `businessCases=4`, `commandsPerCase=0`. Exact delta JSON is [`data/lane-rtd-metrics.json`](data/lane-rtd-metrics.json); the RT benchmark row is updated in [`qa/QA-PERFORMANCE-BENCHMARK.md`](../../QA-PERFORMANCE-BENCHMARK.md). Event-derived zero counts are not total shell/work counts.

**Next focused QA programme:** after the attendance approval-routing UI and chain are implemented, complete the daily-sheet approval path with distinct owning actors, then re-run T-7 against retained open July items while the month is proposed and closed to verify `PeriodProposed` and `PeriodClosed`. Track the `grid.service.ts:349` type mismatch as a pre-existing main build baseline with its owning implementation lane. Then retest T-6 used-punch protections, T-1 overnight correction, and the exact QP1-091 recognized-holiday/rest orientation. Use a cohort with real advances/allowances, a natural negative-net edge, and a post-payment rerun to verify P-10 stale-file and P-12 stale-settlement protections; include E-3 amendment carry-forward.

The in-flight attendance-approval-routing plan [`docs/plans/attendance-approval-routing-gap-analysis.md`](../../../docs/plans/attendance-approval-routing-gap-analysis.md) will make T-2 approval → payment/close gate stages stale; run a focused retest after it lands.

## Run artifacts

- [Scope and environment](scope-and-environment.md)
- [Scenario matrix](scenario-matrix.md)
- [Journey log](journey-log.md)
- [Independent oracle and three-way comparison](data/oracle-expected.md)
- [UI setup plan](data/setup-plan.md)
- [AC-1 v2 checkpoint](data/ac1-checkpoint.md)
- [Issues](issues/)
- [Improvements](improvements/)

> **1 Oct 2026 (owner):** R03-003 = fixed in code, UI verification pending → folded into the attendance-approval-routing retest. R03-002 residual = fixed and UI-verified; original pairing claim withdrawn (oracle error).
