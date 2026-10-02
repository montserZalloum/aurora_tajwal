# QP-1 Lane A — Attendance Exceptions handoff

**Checkpoint:** import-ready for Lane B. The isolated Phosphate setup, pseudonymized import files, 29-row scenario matrix, and independent oracle are ready. The stack is running. Neither import file was uploaded or imported; Lane A did not perform T-6/T-7/T-8 decisions.

## Stage results

| Stage | Verdict | Evidence |
|---|---|---|
| QA00 — source discovery | PASS | `data/source-manifest.md`; private crosswalk/profile under `private-qp1/` |
| QA01 — environment and A-8 | FAIL for login status; A-8 PASS | `data/QA01-health-and-a8.json`; `screenshots/QA01-A8-june-17-confirmed.png`; issue QP1-020 |
| QA02 — A-9/A-10 rule read | PASS after HARNESS-RETRY | `data/QA02-rule-ui-read.json`; `screenshots/QA02-A10-rounding.png` |
| QA03 — A-19 queue/close policy | PASS, with owner ruling open | `data/QA03-a19-ui-read.json`; `screenshots/QA03-A19-queue-slas.png` |
| QA04 — device and import preparation | PASS | `data/QA04-device-ui-setup.json`; `data/QA04-import-preparation.json`; both import workbooks |
| QA05 — holiday recognition and onboarding | PASS; customer policy remains open | `data/QA05-A8-recognition.json`; `data/QA05-onboarding.json` |
| QA06 — contracts and SS | PASS | `data/QA06-contracts-and-ss.json` |
| QA07 — disbursement setup | PASS | `data/QA07-disbursement.json` |
| QA08 — shifts, cycles, patterns, assignments | PASS after correcting the June B4 expectation for the confirmed holiday | `data/QA08-roster-setup.json`; `data/QA08-R5-probe.json` |
| QA09 — E-4 badge mappings | PASS | `data/QA09-e4-badge-mapping.json` |
| QA10 — A-21 OT reason fixture | PASS after HARNESS-RETRY | `data/QA10-A21-overtime-reason.json` |
| QA11 — matrix and oracle | PASS | `scenario-matrix.md`; `data/oracle-qp1.md`; `data/oracle-qp1.json`; `data/QA11-import-and-oracle-checkpoint.json` |
| QA12 — after-setup snapshot and stack recheck | Snapshot/health PASS; login FAIL (QP1-020) | `data/QA12-after-setup-snapshot-readback.txt`; `data/QA12-stack-health.txt`; `data/QA12-health-login.json`; `screenshots/QA12-after-login.png` |

The chronological action log is `journey-log.md`. QA02's first selector did not expose the requested detail and QA10's first dialog selector timed out before saving; both were corrected and rerun. These are harness retries, not product defects. QA08's initial June B4 arithmetic did not account for the June 17 holiday; the final oracle uses the independently holiday-aware R-7 target of 174 hours, rather than the 186 generated-pattern hours.

## Expected versus observed

| Check | Expected | Observed | Result |
|---|---|---|---|
| Direct API health | 200 | 200 | PASS |
| App proxy health / upstream | 200 / port 3700 | 200 / port 3700 | PASS |
| UI login response | HTTP 200, per lane precondition | HTTP 201; session created and `/admin/holidays` opened | FAIL, QP1-020 (P3); usable login does not satisfy the requested status |
| After-setup snapshot | `tajwal_qa_att_r01_after_setup` exists | guarded read-only query returned that exact database name | PASS |
| Punch-import state | no Lane A imports | zero timesheet imports and rows; punch events/pairs unchanged from seed (9,268 / 5,705) | PASS |
| June B4 R-7 denominator | holiday-aware roster hours | 174 hours; generated pattern display is 186 hours | PASS after recalculating from the confirmed June 17 calendar holiday; oracle uses R-7 |

No classification/payslip outcome has been observed in this lane. The rows in the matrix and oracle are Lane B's independent expected values, not product results. All six July aliases have per-day pairing/hour/classification expectations and before/after July payroll lines. Derived June payroll entries are case-only contributions, not complete June payrolls.

## Prepared Lane B coverage

`scenario-matrix.md` has 23 case rows covering T-5 two-batch import/cleaning, E-4 unknown badge and reprocessing, T-6 repair, T-1 validation and correction, T-8 adjustment, T-7 queue kinds/actions, A-17 OT authorization, midnight/holiday classification, automatic reclassification, close readiness, and four denied-role boundaries. `data/oracle-qp1.json` is the machine-readable per-day and payroll target; `data/oracle-qp1.md` gives the readable formulas and source-versus-rule comparison. The customer salary figures are preserved as comparison evidence; they do not replace rule-based expectations.

Four June batch-2 cases change dates only, preserving clock times, event states, source order, synthetic badge, and device: workday→holiday, holiday→workday, holiday on a rest day, and a 36 h 34 min >20-hour pair. June 17 is the closest confirmed recognized holiday to July in the adjacent months. July has no recognized holiday; August 26 exists in the calendar but is unconfirmed. E01–E04 reuse Run 01 sections; E05 and E06 are the two additional real employees selected for unknown-badge and multiple-IN/unpaired situations.

## Cases unavailable from real or minimal-derived data

- **Ambiguous employee/badge attribution:** not exercisable. None of the selected source badges has multiple effective employee mappings, and no source event matches multiple people/contracts. Creating an identity collision would invent arbitrary customer data. E06's multiple-INs exercise punch choice, not person attribution.
- **A real July midnight × public holiday:** not available because the configured calendar has no recognized July holiday. The requested holiday boundary is still prepared in June using the nearest confirmed adjacent-month holiday; no fictional July date is used.
- **Natural >20-hour span:** none survived the source cleaning/pairing rules. A minimal date-only derivation from real E06 rows is supplied in batch 2. If that pair is not selectable after import/cleaning, Lane B should record BLOCKED instead of creating another punch.
- **T-6 E04 OUT selection:** row 1682 is part of the 1683/1682 noise pair and may be removed by T-5 cleaning. Lane B must repair only if the original event remains selectable; otherwise record BLOCKED. No replacement punch was created.
- **T-1 closed-period restriction:** July remains open. Duplicate and pre-contract date checks have expected results, but the closed-month branch is conditional because Lane A did not create a closed payroll period.

## New defects

- **QP1-020 — login returns 201 instead of required 200**, severity P3. Health and UI navigation work; it does not block Lane B setup. Reproduced before and after the setup snapshot. Details/evidence: `issues/QP1-020-login-http-status.md`.
- No other product defect was observed in Lane A. Exception-flow and payroll outcomes remain unverified until Lane B.

## Open owner decisions

- Confirm whether Phosphate/CL-02 treats June 17 and public holidays generally as client-recognized payable holidays. The app already had `billing_treatment=as_holiday`; customer workbook evidence does not establish the policy.
- Resolve the A-19 versus phase-4 spec §2.3 conflict: the active UI says `midnight_ph_choice` does not block close; the written phase-4 rule says undecided midnight choice blocks close.
- Tax bands were absent, so oracle net is before unverified tax. A-19 also requires complete-month classification; Lane A did not create a full June payroll or close a month.
- Lane B should preserve both customer SALARY results and the rule-based oracle where they differ; Run 01 and this source profile show roster-capped/customer-calculated values that do not always match cleaned punches or the configured authorization rules.

## Environment and next action

Environment details, counts, ports/PIDs, roles, data handling, configured rules, and non-UI setup actions are in `scope-and-environment.md`. Continue in Lane B with batch 1, capture its cleaning report, then use batch 2 for the derived June cases. Do not infer product outcomes from this preparation report; compare Lane B results with the oracle.
