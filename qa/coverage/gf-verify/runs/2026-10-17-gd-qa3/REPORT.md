# G-93 sick leave vs attendance — QA lane 3

**Run:** 17 Oct 2026 · Asia/Amman
**Branch:** `qa/gd-verify-3` · **Build under test:** `5cbb96dc` (`issues/gd-integration`)
**Stack:** API `3753`, app `4953`
**Overall verdict:** **FAILED — product**. Attendance-first approval refusal and sick-first payroll protection passed. The approved-leave conflict could not be resolved through the available audited correction screens.

## Environment

All three lane databases were cloned from read-only Maint May snapshots and migrated to version 1295. The substantive sick-first import ran on `tajwal_qa_gdv3_attfirst`; the separate `tajwal_qa_gdv3_late` clone came from `snap_computed_r2`, where the target dates were client-final, so it was not used for the substantive case. `tajwal_qa_gdv3_t1_smoke` was used only by the reusable T-1 action smoke.

| Lane database | Clone source | Use |
|---|---|---|
| `tajwal_qa_gdv3_attfirst` | `tajwal_qa_maint05_202605_snap_world2` | Cases 1–6 and substantive import |
| `tajwal_qa_gdv3_late` | `tajwal_qa_maint05_202605_snap_computed_r2` | Initial date-eligibility check; target dates were client-final |
| `tajwal_qa_gdv3_t1_smoke` | `tajwal_qa_maint05_202605_snap_world2` | `t1.adjustHours` smoke |
| `tajwal_qa_gdv3_attfirst_after_g93` | `tajwal_qa_gdv3_attfirst` | Final replay snapshot after the G-93 browser run |

The browser used owning HR, attendance manager, supervisor and payroll personas. N25 and N12 are pseudonymous fixture aliases. No customer names, personal identifiers, saved browser sessions or seed credentials are retained in the run folder.

## Case results and independent oracle

| Case | Verdict / class | Expected from the owner rule and written oracle | Observed |
|---|---|---|---|
| 1. Attendance first | **VERIFIED** | Refuse approval while positive payable attendance overlaps; list only the sorted attended dates, keep request pending and balance unchanged. After each audited zero-hour correction, retry; approve once no positive attendance remains and consume entitlement once. | P-5 refused on 3 and 4 May with actionable Arabic naming «شبكة الدوام الشهرية», no screen codes. After correcting 3 May it named only 4 May. Both requests remained requested at refusal. T-1 recorded zero payable seconds on both days; approval then consumed 3.00 days from the 14-day entitlement (11.00 available). See [case 1 result](data/g93-case1.json), [screenshots](screenshots/g93-case1-first-refusal.png), [second refusal](screenshots/g93-case1-second-refusal.png), [final approval](screenshots/g93-case1-approved-and-balance.png), and [SQL read-back](sql/1792235523222-g93-case1-attendance-first-readback.txt). |
| 2. Sick first, late fingerprint import | **FAILED — product**. Freeze/close subchecks **BLOCKED — environment**. | Keep imported attendance, raise one conflict per date, halt that person at zero while other employees compute, and permit an audited human correction. After correction, close the items, remove basic attendance from sick dates, pay the sick tier once, recompute and permit freeze. | T-5 kept all 4 imported punches and made 2 pairs. T-6 attributed an 8-hour pair to N12 on each sick date. T-7 showed exactly one open conflict per date and no manual resolve/discard controls. P-2 halted N12 at gross/net 0 with no lines; SQL showed 19 other employees computed. P-4 showed a zero-line halted slip. T-1 correctly routed device-origin records to T-6; T-6’s audited zero-duration replacement returned HTTP 422 `ValidationFailed` on both dates. Attendance remained at 8 hours, both queue items remained open, and the subsequent run still halted N12 at zero. Expected sick pay after correction, independently calculated from BR-10b and PD-760, is `2 × 8h × ($400 ÷ (31 × 8h)) × 100% = $25.80645`; it was not reached because the approved correction could not be made. Payment start was already blocked before import by one unrelated open blocker (409, `BlockingItems`), so no payment version existed to freeze. P-11 showed no G-93 close item and no payment run; close proposal was disabled. See [case 2 result](data/g93-case2-world2.json), [imported attendance](screenshots/g93-case2-world2-t1-imported-day.png), [T-7 conflicts](screenshots/g93-case2-world2-t7-conflict-1.png), [P-2 halt](screenshots/g93-case2-world2-p2-audit-conflict-halt.png), [P-4 halt](screenshots/g93-case2-world2-p4-audit-halted.png), [T-6 correction refusal](screenshots/g93-case2-world2-t1-zero-hour-20.png), [payment blocker](screenshots/g93-case2-world2-payment-start-after-conflict.png), [SQL read-back](sql/1792239634278-g93-case2-world2-late-import-readback.txt), and the eight sanitized `g93-case2-world2-*.zip` traces. |
| 3. Payroll rerun before and after resolution | **VERIFIED** for the sick/attendance pricing rule; payment start **BLOCKED — environment**. | Every pre-resolution version keeps the person at zero with no payslip lines. After T-1 correction, the conflict auto-closes with an audit row; a fresh P-4 slip has no basic attendance on sick dates and prices sick leave once per BR-10b/PD-760. | All pre-resolution audit and post-audit versions halted N25 at zero with no lines. The zero-hour attendance correction auto-closed the conflict as `condition_cleared` with one audit row. SQL shows zero payable attendance seconds on the sick dates, and P-4 showed a sick-leave line of **$38.7096** with a zero-seconds basic quantity. Independent oracle: `24h × ($400 ÷ 248h) × 100% = $38.70968` (**$38.71** to cents). A later payment-start attempt hit the same unrelated baseline blocker, so freeze was not reached. See [case 3 result](data/g93-case3.json), [halted P-4](screenshots/g93-case3-p4-halted.png), [clean P-4](screenshots/g93-case3-post-correction-clean-p4.png), [SQL read-back](sql/1792236195368-g93-case3-rerun-readback.txt), and the five sanitized `g93-case3-*.zip` traces. |
| 4. Fixed-pay exempt control | **N/A — fixture** | Exercise overlap without a halt if a fixed-pay exempt person exists. | The May world has no monthly fingerprint-exempt aliases (`count: 0`); no eligible control person was available. See [case 4 read-back](sql/1792243000001-g93-case4-exempt-control-readback.txt). |
| 5. Closed-month protection | **N/A — fixture** | A late import in an existing closed/proposed month must be evidence-only and must not reopen the period. | No closed or proposed accounting period exists in the tested clone, so there was no safe existing period to exercise. No snapshot was reopened or changed. See [case 5 read-back](sql/1792243000002-g93-case5-closed-period-control-readback.txt). |
| 6. Permissions and entity visibility | **Permission VERIFIED**; cross-entity check **N/A — fixture** | A role without `payroll.leave.decide` cannot approve; a T-7 conflict is not visible across entities. | The supervisor had no approval control and could not decide the request; see [permission screenshot](screenshots/g93-case1-no-decision-permission.png). Only one active entity exists, so cross-entity visibility could not be tested; see [case 6 read-back](sql/1792243000003-g93-case6-entity-control-readback.txt). |

## Failure classification and proposed gap

The product failure is specifically the missing audited resolution path for imported device attendance after sick leave has become final under PD-698. T-7 intentionally has no manual resolution control. T-1 does not expose the hours-only editor for device-origin records and directs the operator to T-6. T-6’s available pair replacement cannot represent zero duration and rejected the attempted zero-hour replacement with HTTP 422; no exclusion action was available. This left the person safely halted but permanently unresolved through the tested screens.

The payment/freeze and close observations are environment-limited, not G-93 defects: payment start was blocked by the same pre-existing open blocker before and after the import, leaving no payment run to freeze; P-11 had no payment run and no G-93 close item. The earlier `computed_r2` attempt was also environment-limited because both target dates were client-final. An early strict-mode failure in the shared P-2 conflict reader was a harness issue: it assumed one T-7 link. The action now returns all links, and its two-link smoke passes.

Proposed `GAPS.md` row text (not applied):

```text
G-93 | FAILED | Sick-first import retained fingerprint attendance and P-2 halted the person-window while other employees computed, but an attendance manager could not reduce or exclude both device-origin records through the approved correction flow. Add an audited correction or exclusion for imported device attendance; verify automatic conflict closure, a clean recompute, and freeze after resolution.
```

## Shared action changes

- Added `t1.adjustHours` with a reason, note, audited API wait and zero-hour read-back smoke; the T-1 smoke seeds a typed day with the supervisor and corrects it with the attendance manager.
- Extended `p4.readPayslip` to return a halted zero-line slip from the visible status; added the `p4-empty-halted` smoke.
- Extended P-2 `readRuns` with an exact run ID and `freezeRun` with optional month/scope filters. `readSickLeaveAttendanceConflict` now returns every T-7 queue link while keeping `queueHref` as its first-link compatibility field.
- Extended T-5 `readCleaningReport` to select a unique visible batch by source filename when no batch ID is supplied and to return warning codes. The G-93 import/report path exercised this action.
- Added the QA attendance-manager persona without broadening the supervisor’s attendance permissions.
- Updated `tools/e2e/ACTIONS.md` and smoke registration. Passing smokes: `gd-sick-conflict-copy`, `p2-read-runs`, `p4-empty-halted`, and `t1-adjust-hours`. `pnpm -C tools/e2e typecheck` (exit 0), `NO_COLOR=1 pnpm -C api typecheck` (exit 0), and `pnpm exec tsc -b` (exit 0) passed. The app and contracts were not changed; no broader product test suite was run. The G-93 T-5 import and cleaning-report action passed in the browser scenario.

## Graph impact review

GitNexus upstream impact was LOW for P-2 `readRuns` (one direct smoke caller), P-2 `freezeRun` (two smoke branches), P-2 and T-7 sick-conflict readers (three affected symbols each), T-5 `readCleaningReport` (two direct readers), and the P-2 multi-link smoke (two affected files). P-4 `readPayslip` was MEDIUM: five direct callers, seven affected symbols total, including the `runP7AdjustmentSmoke` process; the new empty-halted P-4 smoke and G-93 P-4 reads passed. No HIGH or CRITICAL risk was reported.

GitNexus returned `UNKNOWN` for the new T-1 `adjustHours` action (no graph callers) and did not index `seedQaUsers`. Text search confirmed the dynamic `t1.adjustHours` call sites in the G-93 scenarios and its smoke, and confirmed `seedQaUsers` is imported/called by the QA seed entry point and used by the lane seed script. These remain graph-UNKNOWN findings; they are not recorded as LOW.

## Lane metrics

The lane has no relay `result.json`, so model and wall time are unavailable. The final `lane-metrics.mjs` capture recorded 743 shell commands, 124 non-zero exits and 68 script reruns, including setup, diagnostics, expected refusals and harness retries; these are not failed business cases. It counted 14 scenario scripts created in lane events, 7 retained G-93 scripts in the run folder, 10 edited-after-create scripts, 10 shared action files touched and 28 shared actions used. The run folder has zero direct selector calls, 48 screenshots, 13 traces and 5 G-93 data files across six cases (124 commands per case). Raw metrics are in [lane-metrics.json](data/lane-metrics.json); the benchmark row is in `qa/QA-PERFORMANCE-BENCHMARK.md`. `git diff --check` passed before commit.
