# Cementra Other — July 2026 (attempt 2)

**Verdict: PARTIAL.** With the labelled WC-API workaround, all 62 C07 punch segments in the two-person gate were attributed to the intended contract and all 19 logical contracts were included in one completed July P-2 run. The remaining K-007 limitation is the UI: no contract screen lets HR set `device_work_code`. This is G-57's re-scoped product finding. There were no P-2 halts, but C02 absence reasons and contract-level advance allocation still need owner/client input. No close or payment was run.

## Run facts

- Worktree/branch: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cemo`, `qa/coverage-2026-07-cementra-other`; run date 2026-10-13.
- Working DB: `tajwal_qa_cemo_202607`, restored from `_snap_world` for attempt 2. API `3590`; app `4763`. The guarded DB identity was checked before UI activity.
- WC-API workaround: as HR U-133, `POST /api/contracts/{id}/amend` with only `changes.device_work_code` and `effective_from=2026-07-02`. The API has no in-place field update; it created one dated successor for each of the 19 logical P/S contracts. The originals ended on Jul 2 and retained Jul 1 attendance. Read-back verified 19 work-code successors, unchanged pay rates, allowance coverage, pattern coverage, SS enrollment/person-primary state, and advance schedules. Codes are `CEMO-P` for primary and `CEMO-S` for second. Evidence: [API workaround read-back](data/stage3-work-code-api.json), [world after workaround](system/world-wc.json), [SQL before/after](sql/1791888685317-stage3-cemo-work-code-after.txt).
- 2-person import first: 158 source events / 79 pairs, zero quarantines; batch `01M4TEDPYA1SANXKQWWNQXNN02`. Full import: 650 source events, 492 new events, 325 pairs total, zero quarantines; batch `01M4TEES1F22Z79D6NN2FXEAW3`. Evidence: [2-person import](data/stage3-import-2p.json), [full import](data/stage3-import-full.json).
- Snapshots: `_snap_world_wc`, `_snap_imported_wc`, `_snap_sheets_approved_wc`, `_snap_computed_wc`. Attempt-1 `_snap_imported`, `_snap_sheets_approved`, `_snap_computed` remain untouched evidence. The working stack was stopped after the computed snapshot.

## C07 attribution and queue outcomes

The gate read-back contains 62 C07 segments with zero misattributed, unattributed, held, or ambiguous segments. For Jul 3 and Jul 10, the four checked segments have the required attribution: 08:00–16:00 `C07:P` at 2.25 JOD/h and 16:00–00:00 `C07:S` at 1.25 JOD/h. Each entry includes its `entry_date`, attendance ID and `attributionStep=step_1_work_code`; FR-EMP-15 step 1 matched the punch `work_code` to exactly one active contract. [C07 gate](data/stage3-c07-attribution-gate.json) · [full segment read-back](data/stage3-c07-full-import-segments.json) · [SQL step read-back](sql/1791888935444-stage3-cemo-c07-work-code-attribution-readback.txt).

U-112 authorized all 53 exact workbook excess-hour rows (420 h); U-121 accepted all 34 Friday contract-day rows (288 h). No queue item was acknowledged in bulk. At the final queue read-back, 56 items remained open: 38 September setup rows (19 logical contracts represented by predecessor and successor versions), 17 July `roster_mismatch` rows, and C06's single 18 h `over_16h_person_day`. The per-item read-back and classification is [here](data/stage3-queue-classification.csv).

- **C02:** the open row points to the Jul-02 successor and shows 144 h against a 200 h roster; the Jul-01 predecessor has 8 h. The logical total is 152 h against 208 h expected. The workbook provides no absence/leave reasons. Classified as input, with the 8 h predecessor/successor split noted as a WC-API setup effect; left open.
- **C06 Jul 1:** the one over-16-hour item combines 2 h on P and 16 h on S (18 h total; threshold 16 h). This is the source schedule as entered and has no reason code; classified as input and left open.
- **September:** attempt 1 exposed 19 out-of-period roster rows. WC-API's dated successor contracts caused the final September read-back to represent those 19 logical rows as 38 physical-version rows. All have zero actual seconds and 208 roster hours, with no September punch source. Classified as our setup input and left open.
- **Stale July counters (G-23):** 12 rows were created with `actual_seconds=0` during the 2-person import before the full import added the remaining July events. Four C01/C07 rows were captured during sequential Friday acceptance at 232 h; final attendance read-back is 248 h per affected contract. These are stale queue evidence, not pay differences, and were left open.
- **C12:** its non-overlapping duplicate SALARY row remains a workbook source inconsistency under the accepted ruling. Its one-contract T-7 item was individually acknowledged as `C12 single contract (input)`; [resolution evidence](data/stage3-cemo-c12-mismatch-resolution.json).

### The five attempt-1 sheets

Attempt 1 failed to complete the approval chain for **Jul 3, 10, 17, 24 and 31**. Its T-2 read-back reported `attribution_ambiguous` and/or `out_of_roster_not_accepted`; these were downstream effects of uncoded contracts and unaccepted Friday work. In attempt 2 the same five dates were all materialized and completed the full chain. No date recurred as blocked: 31/31 sheets eligible, 124/124 approval actions successful, zero action mismatches. The owning roles were U-121 (preparer/submitter), U-112, U-133, and `qa-cemo-clientrep`. [Attempt-1 preparation](data/stage2-cemo-daily-sheet-preparation.json) · [attempt-2 preparation](data/stage3-cemo-daily-sheet-preparation.json) · [attempt-2 approvals](data/stage3-cemo-sheet-approvals.json).

## Payroll and read-backs

P-2 readiness for `سمنترا — الأقسام الأخرى / الراجحي-اقسام` had zero blockers. U-104 ran July audit P-2 exactly once: run `01M4TFAHYZ9MPJ3VNRKMD1DASM`, sequence 1, completed, zero halted slips. There were no close or payment actions. [Preflight](data/stage3-cemo-p2-preflight.json) · [run](data/stage3-cemo-p2-run.json).

The system emits one slip per **physical contract version**: 38 slips (19 Jul-1 predecessors plus 19 Jul-2 successors), representing 19 logical P/S contracts for 14 people. Read-back includes 105 lines and 325 classified attendance records. SS was assessed once per person on five registered wages of 290 JOD (21.75 JOD employee share each); all five assessments are on the person's primary slip. The five advance instalments are also bound to primary slips. [Payslips, SS and schedules](system/payslips.json) · [attendance/classification](system/attendance.json).

C06's person aggregate is 345.9999 JOD (346 JOD at 2 dp): logical P net −25.50 plus logical S net 371.4999, including Jul-1 predecessor slips. The negative primary slip is an observation only. INV-12/BR-9e evaluates the person's summed net last, so the person does not halt. Delta-2's proposed G-58 is withdrawn; no settlement/payment row was verified.

## Comparison

The detailed adjudication is [`compare/comparison.md`](compare/comparison.md). `compare_payslips.py` reports 224 person/category rows (167 match, 57 differ) and 304 per-contract/category rows (223 match, 81 differ). `compare_hours.py` reports all 589 per-contract/date cells matching both workbook and written-rule classes for basic, overtime, rest-day and holiday. In the 434 person-view cells, all match the workbook; 72 basic and 72 overtime comparisons differ from the written-rule person projection because the workbook places hours in different categories than per-contract rules.

Key classifications:

- **Source inconsistency:** the system's per-contract basic/OT/Friday line allocation matches the written rule, while several workbook SALARY category totals put those same hours in basic. Examples: C04:P basic 234 vs workbook 396, plus system OT 153; C01:P basic 234 vs workbook 279, plus system Friday 45; C07:P basic 468 vs workbook 558, plus system Friday 90. C12 remains one P contract: 12 h × 1.125 = 13.50 basic; the workbook's 0.96 + 0.96 allowances sum to 1.92, while the system stores 25 × 2/26 = 1.9230 (1.92 at 2 dp), agreeing with the accepted duplicate-row ruling.
- **Owner ruling needed:** advances are person-level in the accepted input, but slip allocation is not ruled. C06's 150 JOD (100 old + 50 current) and C07's 400 JOD (100 old + 300 current) are both recovered on P; the workbook's contract rows place 50 of C06 and 100 of C07 on S. Person totals match. This is not treated as a product defect; decide later whether advances should stay on the primary slip or follow their source contract.
- **Environment/workaround:** Jordan-2026 tax is an unconfirmed workaround. C07's combined taxable base is 917.9998 JOD; annualization gives `max(0, 917.9998 × 12 − 9,000) = 2,015.9976`, first-bracket tax 100.79988/year ÷ 12 = 8.39999/month, persisted as 8.3999 on C07:P. It is person-level annualization, with the line on the primary slip. Attempt 1's 1.40 was computed before the missing Friday work was recovered.
- **Uncertain (synthetic, sub-cent precision):** fraction-derived allowance lines persist to four decimals (for example C12 1.9230 vs exact 1.923076…); the client-facing 2 dp value is 1.92. C01/C07 duplicated allowances total 24.9999/49.9998 across version slips, within 0.01 of the exact 25/50 inputs.
- **Product:** G-57 is only the UI path limitation described below. No payroll line or attendance attribution failed after WC-API. G-48 was not reproduced; G-49 remains untested because only one P-2 run was authorized. G-54 is not implicated: the configured hourly OT/rest multiplier is 1.0.

## Attempt 1 versus attempt 2

| Evidence | Attempt 1 (no work codes) | Attempt 2 (WC-API) |
|---|---|---|
| C07 segments | 53 correct, 1 misattributed, 8 unattributed; evening segment could not land on S. | 62/62 attributed by clock-aligned contract code and paid on P/S; no held or ambiguous segments. |
| Friday queue | 12/34 rows / 112 h accepted; 22 rows stayed unresolved. | 34/34 rows / 288 h accepted. |
| Daily sheets | Jul 3, 10, 17, 24, 31 did not complete chain. | All five recurred as sheets and completed chain; 31/31 overall complete. |
| C06 person net | 328 JOD (P −34.50 + S 362.50); two missing Friday lines account for 18 JOD. | 345.9999 JOD (P −25.50 + S 371.4999; 346 at 2 dp). Person-level net stays positive. |
| Tax workaround | C07:P 1.40 before missing Friday amounts. | C07:P 8.3999 after recovered work; read-back proves person-level annualization across P+S. |
| P-2 slips | 19 slips for 19 logical contracts. | 38 physical version slips from 19 dated WC-API successor pairs; 19 logical contracts; zero halts. |

The attempt-1 outputs are preserved with the `-attempt1` suffix. Its three snapshots `_snap_imported`, `_snap_sheets_approved` and `_snap_computed` were left untouched; attempt 2 has separate `_wc` snapshots.

## Cases

| Case | K-id | Verdict | Result and evidence |
|---|---|---:|---|
| Personal-hourly daily wage | K-047 (proposed) | COV | 19 logical contracts keep their own SALARY C hourly rates; all payable hours price at rate × hours. [World](system/world-wc.json) · [payslips](system/payslips.json) |
| Rostered excess / long day | K-006 | COV | 53 exact OT authorizations / 420 h; per-contract hours and ×1.0 amounts match the written rule. [OT read-back](data/stage3-cemo-ot-authorizations.json) · [comparison](compare/comparison.md) |
| Concurrent second contract / same-day double shift | K-007 | PART | Engine passed all C07 segment attributions and pay lines after WC-API; UI cannot set `device_work_code` (G-57). [Gate](data/stage3-c07-attribution-gate.json) · [finding](findings.md#f-01--work-code-is-not-settable-from-a-contract-screen) |
| Friday work on KK rest day | K-008 / K-030 | COV | All 34 workbook Friday contract-days / 288 h accepted; per-contract rest-day classes and ×1.0 pay match the written rule. [Acceptances](data/stage3-cemo-rest-day-acceptances.json) · [hours](compare/stage3-hours-per-contract/comparison.json) |
| Short or absent roster day without reason | K-009 / K-036 / K-033 | PART | C02's 152/208 h mismatch and C06's 18 h person-day have no source absence reasons; left open with no inferred leave. [Queue classifications](data/stage3-queue-classification.csv) |
| Allowance proration | K-048 (proposed) | COV | Positive-basic worked days ÷ 26; Friday-only days do not count. C13's one basic day plus Friday work yields 25×1/26=0.9615. C12 is 25×2/26=1.9230. [Payslips](system/payslips.json) · [comparison](compare/comparison.md) |
| Manual social-security list | K-017 / K-049 (proposed) | COV | Five people enrolled once at 290 JOD; 21.75 JOD each on primary slips; G-48 not reproduced. [Payslips](system/payslips.json) |
| Advances / recovery | K-014 / K-015 / K-051 (proposed, workbook-only N-E) | PART | Instalments total 100/150/400 for C01/C06/C07 and post to primary slips. Source-contract allocation for C06/C07 needs owner ruling; G-49 was not tested. [Schedules](system/payslips.json) · [comparison](compare/comparison.md) |
| Sick/annual leave and other deductions | K-012 / K-016 | N-E | No named leave or deduction records. [Expected](calc/expected.json) |
| Hire/employment boundary | K-032 | PART | Orchestrator review: placeholder hire dates (CONVENTION HIRE) are not client facts — PART as in AMCO/Tadamon/JPMC (G-59). Hire-date convention was applied before advances. [World](system/world-wc.json) · [E-2](data/stage1-e2-hire-dates.json) |
| Attendance ghosts | K-052 (proposed) | N-E | Workbook-only unmatched names are excluded from the 14-person oracle. [Self-check](../../reference/self-check.md) |
| Salary/daily-source mirror disagreement | K-053 (proposed) | N-E | Source metadata discrepancy only. [Self-check](../../reference/self-check.md) |
| Allowance precision metadata | K-054 (proposed) | N-E | Workbook-only precision metadata discrepancy. [Self-check](../../reference/self-check.md) |
| Public holiday/site allowance | K-201 / K-202 | N-E | No July holiday marker/hours or site allowance input. [Rules](../../reference/rules.json) |
| Synthetic-only device behaviors | K-101–K-106 | N-E | Generated punches omit device anomalies by construction. [Punch manifest](../../punches/manifest.json) |

**Recount (after orchestrator review, K-032 COV → PART):** COV 5 · PART 4 · GAP 0 · N-E 6 = 15 cases.

**Orchestrator review (13 Oct).** G-ids registered in `qa/coverage/GAPS.md`: **G-57** (no screen sets `device_work_code`; T-7 cannot split a person-day), **G-58** (allowance rounded to 4 dp per contract version — a mid-month successor loses 0.0001 per version, so C01's net is 486.2498 and `TRUNC(net,2)` pays 486.24; read-back on `_snap_computed_wc`), **G-59** (client inputs and rulings). The lane's first G-58 (C06 negative primary slip) is withdrawn: INV-12 is person-level (PD-578). K-050 is withdrawn: the twin rows are K-007.

## Gaps and action changes

- **G-57 re-scoped:** FR-EMP-15 step 1 (`punch work_code` → `employment_contract.device_work_code`) works in the engine, as the PRD §5.1 example عطوه «سلامة عامة صباحي/مسائي» requires. The E-3 screen writes `device_work_code: null`; onboarding does the same; a bounded app search found no other writer. Without a UI input, simultaneous contracts with no roster window reach `attribution_ambiguous`, and person-day T-7 cannot split segments. WC-API proves the engine path; it is a labelled workaround, not a UI pass. Evidence: `app/src/pages/employee/E03/logic.ts:248`, [work-code API read-back](data/stage3-work-code-api.json), [gate](data/stage3-c07-attribution-gate.json).
- **G-58 withdrawn:** person-level summed net is checked last; C06 is positive overall. Keep the negative primary slip as an observation; payment state remains unverified.
- Existing gaps cited: G-23 stale queue evidence recurred; G-48 not reproduced; G-49 not tested; G-54 not implicated. `qa/coverage/GAPS.md` was not edited. No new G-id is proposed.

## Shared actions and smokes

Delta 3 changed no shared action and ran no new action smoke. This attempt reused `t5`, `t2`, `a17`, `t7`, sheet-approval and P-2 actions. Earlier run additions/changes remain: `tools/e2e/actions/e4.ts` (`createManualBadgeIdentifier`), `a11.ts` (`applyProfileToSite`), `r5.ts` (`assign`), `t7.ts` (`assignAttributionCandidate`), `smoke.ts`, the four dedicated one-token smoke files, and `tools/e2e/ACTIONS.md`. E-4, A-11, R-5 and T-7 smokes each passed 1/1; stage-0 T-10 smoke passed 1/1. See the preserved action-smoke evidence under `data/` and [journey log](journey-log.md).

## Databases and shutdown

Retained: `tajwal_qa_cemo_202607`, `_snap_p0`, `_snap_world`, `_snap_world_wc`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_imported_wc`, `_snap_sheets_approved_wc`, `_snap_computed_wc`. Attempt 2 dropped and recreated only the exact working DB name from `_snap_world`; no other database was restored, seeded or dropped. Earlier disposable clones `_snap_smoke_actions` and `_snap_smoke_e4_manual` were created and dropped by exact name. Delta 2 and delta 3 created no smoke clones. The final stack was stopped using the run-local `scripts/stop-stack.sh tajwal_qa_cemo_202607`; final port checks are recorded in [scope and environment](scope-and-environment.md).

Stage-3 metrics: [data/stage3-lane-metrics.json](data/stage3-lane-metrics.json).

## Follow-up 13 Oct (owner decisions on G-58 / G-59)

See [fix-g58-g59/README.md](fix-g58-g59/README.md) (branch `issues/cemo-g58-g59`, not merged). In short:

- **G-58** has been fixed. The split allowance is now cut once. A re-run of this P-2 on a clone of `_snap_sheets_approved_wc` gives C01 486.25, C06 346.00 and C07 496.25 with the workaround tax. All 14 people match the workbook at 2 dp.
- The same per-version cut also hits pay-model lines. That is filed as **G-60**, which stays open.
- **Advances belong to the person.** The product already behaves this way, and witnesses have been added.
- F-06 is corrected. All 400 JOD of C07's advance is on the P row in the workbook. Only C06's 50 JOD sits on the S row, and that row is provenance only.
- Of the September `roster_mismatch` items, the 19 on live open-ended successors are valid warnings. No end dates were invented for them.
- The 19 on the amended predecessors had been orphaned. That was a product defect, now **G-61** and fixed.
